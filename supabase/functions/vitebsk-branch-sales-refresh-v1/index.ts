import { ImapFlow } from "npm:imapflow@2.12.2";
import PostalMime from "npm:postal-mime@4.2.1";
import { readSheet } from "npm:read-excel-file@9.3.25/universal-single-thread";
import { strFromU8, strToU8, unzipSync, zipSync } from "npm:fflate@0.8.4";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { parseBranchRows } from "./parse.mjs";
import { parseUnifiedRows, worksheetIndent } from "./unified.mjs";
import { attachClientIds, missingClients, vipRows } from "./clients.mjs";

const svc = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const subject = "продажи для crm";
const reportSender = "payushin_ar@resanta.ru";

async function readReport(content: ArrayBuffer, source: Date, details: boolean) {
  // Keep the cell values and shared strings. The date-like 1C money formats
  // belong to presentation styles and must not convert amounts to dates.
  let unpackedSize = 0;
  const zip = unzipSync(new Uint8Array(content), {
    filter: entry => {
      if (!/\.(xml|rels)$/i.test(entry.name)) return false;
      if (/^xl\/(drawings|charts|theme|pivotTables|pivotCache)\//.test(entry.name)) return false;
      unpackedSize += entry.originalSize;
      if (unpackedSize > 32 * 1024 * 1024) throw Error("workbook_unpacked_limit");
      return true;
    },
  });
  if (zip["xl/styles.xml"]) {
    const styles = strFromU8(zip["xl/styles.xml"]).replace(
      /(<xf\b[^>]*?\bnumFmtId=")\d+(")/g, (_match, start, end) => start + "0" + end,
    );
    zip["xl/styles.xml"] = strToU8(styles);
  }
  const rows = await readSheet(zipSync(zip, { level: 0 }), 1);
  const cut = parseBranchRows(rows, source);
  let unified = null;
  let detailError = null;
  if (cut && details) {
    try {
      const workbook = strFromU8(zip["xl/workbook.xml"]);
      const firstSheet = workbook.match(/<sheet\b[^>]*\br:id="([^"]+)"[^>]*>/)?.[1];
      const relationships = strFromU8(zip["xl/_rels/workbook.xml.rels"]);
      const relation = [...relationships.matchAll(/<Relationship\b[^>]*>/g)].find(([tag]) => tag.includes('Id="'+firstSheet+'"'))?.[0];
      const target = relation?.match(/\bTarget="([^"]+)"/)?.[1];
      const sheetPath = target?.startsWith('/') ? target.slice(1) : 'xl/' + target;
      if (!target || !zip[sheetPath] || !zip['xl/styles.xml']) throw Error('detail_worksheet_missing');
      const indents = worksheetIndent(strFromU8(zip['xl/styles.xml']),strFromU8(zip[sheetPath]));
      unified = parseUnifiedRows(rows,indents);
      if ((cut.p_field != null && Math.abs(unified.fieldRevenue-cut.p_field)>0.05) || Math.abs(unified.triRevenue-cut.p_triovist)>0.05)
        throw Error('detail_branch_total_mismatch');
    } catch (error) {
      unified=null;
      detailError=error instanceof Error && /^detail_[a-z_]+$/.test(error.message)?error.message:'detail_workbook_parse_error';
    }
  }
  return {cut,unified,detailError};
}

const minskDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',dateStyle:'short'});
const salesSources = ['sales','triovist_sales'];
const stamp = (value: string | null | undefined) => Date.parse(value ?? '') || 0;
async function statuses() {
  const res = await svc.from('crm_import_status').select('source,status,source_message_at,last_check_at,last_check_result').in('source',salesSources);
  if(res.error)throw Error('detail_status_read_failed');
  return res.data ?? [];
}
async function heartbeat(start: string,result: string) {
  // Do not overwrite a newer check from the other importer.
  const res = await svc.from('crm_import_status').update({last_check_at:new Date().toISOString(),last_check_result:result}).in('source',salesSources)
    .or('last_check_at.is.null,last_check_at.lte.'+start);
  if(res.error)console.warn('sales_worker_heartbeat_failed');
}
async function allRows(table: string,columns: string) {
  const rows: any[] = [];
  for(let offset=0;;offset+=1000){
    let query=svc.from(table).select(columns).order(columns.split(',')[0]);
    if(table==='client_aliases')query=query.order('alias_name');
    const result=await query.range(offset,offset+999);
    if(result.error)throw Error('detail_reference_read_failed');
    rows.push(...result.data);
    if(result.data.length<1000)return rows;
  }
}
async function postImport(report: any, sent: string, clients: any[], aliases: any[]) {
  // Preserve the established post-commit recalculations. A failure here never
  // rolls back a successfully verified month.
  const pending: [string,PromiseLike<any>][] = [
    ['revenues',svc.rpc('refresh_client_revenue_totals')],
    ['promotions',svc.rpc('promotion_capture_sales_snapshots_v23654',{p_report_month:report.month,p_source_message_at:sent})],
    ...['aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru'].map(email => ['triovist',svc.rpc('triovist_tasks_reconcile_sales_v23651',{p_month:report.month,p_finalize:false,p_manager_email:email})] as [string,PromiseLike<any>]),
  ];
  try {
    const definitions=await allRows('vip_sales','client_name');
    const rows=vipRows(report.field,clients,aliases,definitions);
    const localDate=minskDay.format(new Date(sent));
    const snapshotDate=localDate.slice(0,7)===report.month.slice(0,7)?localDate:report.end;
    if(rows.length)pending.push(['vip',svc.rpc('replace_vip_yoy_snapshot_safe',{p_snapshot_date:snapshotDate,p_month:report.month,p_rows:rows,p_source_message_at:sent})]);
  } catch { console.warn('sales_worker_vip_reference_failed'); }
  const results=await Promise.allSettled(pending.map(async ([name,promise])=>({name,result:await promise})));
  return results.flatMap((result,i)=>result.status==='rejected'||result.value.result.error?[pending[i][0]]:[]);
}
async function importDetails(report: any, sent: string, filename: string) {
  const now=new Date(),current=minskDay.format(now).slice(0,7)+'-01';
  const previous=new Date(current+'T12:00:00Z');previous.setUTCMonth(previous.getUTCMonth()-1);
  if(![current,previous.toISOString().slice(0,10)].includes(report.month))throw Error('detail_period_stale');
  let [clients,aliases,protectedVip]=await Promise.all([
    allRows('clients','id,name,assortment,is_archived,to_delete'),allRows('client_aliases','client_id,alias_name'),allRows('vip_membership_v236429','client_name,active'),
  ]);
  const missing=missingClients(report.field,clients,aliases,protectedVip);
  if(missing.length){
    const created=await svc.from('clients').insert(missing).select('id,name,assortment,is_archived,to_delete');
    if(created.error)console.warn('sales_worker_client_create_failed');else clients=clients.concat(created.data??[]);
  }
  attachClientIds(report.field,clients,aliases);
  const result=await svc.rpc('crm_replace_sales_snapshot_unified',{
    p_month:report.month,p_field_rows:report.field,p_field_expected_qty:report.fieldQty,p_field_expected_revenue:report.fieldRevenue,
    p_triovist_rows:report.tri,p_triovist_expected_qty:report.triQty,p_triovist_expected_revenue:report.triRevenue,
    p_source_file:'unified-server · email · '+filename+' · '+sent,p_report_period:report.month.slice(0,7),p_report_date:report.end,
    p_source_message_at:sent,p_field_row_count:report.field.length,p_triovist_row_count:report.tri.length,p_details:'1С: срез '+sent+' · серверный импорт, полевые '+report.field.length+' строк, Triovist '+report.tri.length+' SKU',
  });
  if(result.error){console.warn('sales_worker_unified_error',result.error.code);throw Error('detail_commit_failed');}
  if(result.data?.skipped)return {skipped:true,secondary:[]};
  const committed=await statuses();
  const secondary=committed.length===salesSources.length && committed.every(row=>stamp(row.source_message_at)===stamp(sent))?await postImport(report,sent,clients,aliases):[];
  return {skipped:false,secondary};
}

async function refresh(user: string, pass: string, validate = false) {
  const started = new Date().toISOString();
  const client = new ImapFlow({
    host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass },
    logger: false, connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 20000,
    disableAutoIdle: true, disableCompression: true,
  });
  client.on("error", () => {});
  const limit = setTimeout(() => client.close(), 65000);
  try {
    const { data: latest, error } = await svc.from("crm_vitebsk_sales_cuts_v1")
      .select("source_at").order("source_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw Error("latest_cut_read_failed");
    const baseline = stamp(latest?.source_at);
    const imports = await statuses();
    const fullBaseline = Math.min(...salesSources.map(source=>stamp(imports.find(row=>row.source===source)?.source_message_at)));
    const fullNeedsRepair = imports.length !== salesSources.length || imports.some(row=>row.status!=='ok');
    const needsDetails = (when: Date) => +when > fullBaseline || (fullNeedsRepair && +when === fullBaseline);
    const busy = imports.some(row=>row.last_check_result?.startsWith('running:') && Date.now()-stamp(row.last_check_at)<15*60000);
    await client.connect();
    const mailboxes = await client.list();
    const all = mailboxes.find(box => box.specialUse === "\\All")?.path ?? "INBOX";
    await client.mailboxOpen(all, { readOnly: true });
    const uids = await client.search({ gmraw: 'newer_than:3d from:' + reportSender + ' subject:"Продажи для CRM" has:attachment' }, { uid: true });
    if (!uids || !uids.length) throw Error("source_message_missing");
    const metadata = await client.fetchAll(uids.slice(-60), { envelope: true, size: true }, { uid: true });
    const eligible = metadata.flatMap(item => {
      const when = item.envelope?.date;
      if (!(when instanceof Date) || !Number.isFinite(+when) || +when > Date.now() + 120000 ||
          !item.envelope?.subject?.toLowerCase().includes(subject) ||
          !item.envelope.from?.some(from => from.address?.toLowerCase() === reportSender)) return [];
      return [{ uid: item.uid, when, size: item.size ?? 0 }];
    }).sort((a, b) => +b.when - +a.when);
    if (!eligible.length) throw Error("source_metadata_missing");
    const pending = eligible.filter(item => validate || +item.when > baseline || (!busy && needsDetails(item.when)));
    if (!pending.length) {
      if(!busy && !validate && !fullNeedsRepair && +eligible[0].when<=fullBaseline)await heartbeat(started,'no_new_slice: latest matching email '+eligible[0].when.toISOString());
      return { updated: false, source_at: latest?.source_at };
    }
    const rejected: Record<string, number> = {};
    const reject = (kind: string) => { rejected[kind] = (rejected[kind] ?? 0) + 1; };
    for (const item of pending.slice(0, 8)) {
      if (item.size > 20 * 1024 * 1024) {
        reject("oversize");
        continue;
      }
      const message = await client.fetchOne(item.uid, { source: true }, { uid: true });
      if (!message || !message.source) throw Error("source_body_missing");
      const parsed = await PostalMime.parse(message.source);
      const files = parsed.attachments.filter(file => file.filename?.toLowerCase().endsWith(".xlsx"));
      if (files.length !== 1 || !(files[0].content instanceof ArrayBuffer)) {
        reject(files.length !== 1 ? "attachment_count" : "attachment_encoding");
        continue;
      }
      const content = files[0].content;
      const needDetails = validate || (!busy && needsDetails(item.when));
      let report;
      try { report = await readReport(content, item.when, needDetails); }
      catch (e) {
        const message = e instanceof Error ? e.message : "";
        reject(message.startsWith('detail_') ? message : message === "report_bad_amount" ? message : /zip|central directory/i.test(message) ? "invalid_workbook_zip" : "workbook_read_error");
        continue;
      }
      const {cut,unified,detailError}=report;
      if (!cut) { reject("report_scope_or_format"); continue; }
      if(validate && !unified)throw Error(detailError||'detail_workbook_parse_error');
      if(validate) return {validated:true,source_at:cut.p_source_at,field_rows:unified.field.length,field_qty:unified.fieldQty,field_revenue:unified.fieldRevenue,triovist_rows:unified.tri.length,triovist_qty:unified.triQty,triovist_revenue:unified.triRevenue};
      let updated=false;
      if(+item.when>baseline){
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", content));
        const p_source_sha256 = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
        const saved = await svc.rpc("crm_record_vitebsk_sales_cut_v1", {...cut,p_source_sha256});
        if (saved.error) throw Error("cut_write_failed");
        updated=saved.data===true;
      }
      if(detailError)throw Error(detailError);
      let detail = null;
      if(unified){
        detail=await importDetails(unified,item.when.toISOString(),files[0].filename??'Продажи для CRM.xlsx');
        await heartbeat(started,detail.skipped?'no_new_slice: newer committed slice':'imported: '+item.when.toISOString());
      }
      return { updated, detail, source_at: cut.p_source_at, report_day: cut.p_day, rejected };
    }
    console.warn("vitebsk_branch_sales_rejected", JSON.stringify(rejected));
    throw Error("full_branch_report_rejected");
  } catch (error) {
    if(!validate)await heartbeat(started,'error: '+(error instanceof Error && /^[a-z_]+$/.test(error.message)?error.message:'mail_or_workbook_unavailable'));
    throw error;
  } finally {
    clearTimeout(limit);
    client.close();
  }
}

const expectedErrors = new Set([
  "latest_cut_read_failed", "source_message_missing", "source_metadata_missing",
  "source_body_missing", "cut_write_failed", "full_branch_report_rejected",
]);

Deno.serve(async request => {
  if (request.method !== "POST") return Response.json({ error: "method" }, { status: 405 });
  const token = request.headers.get("x-vitebsk-sales-worker") ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) return Response.json({ error: "unauthorized" }, { status: 403 });
  const { data: config, error } = await svc.rpc("crm_vitebsk_sales_worker_config_v1", { p_token: token });
  if (error || !config) return Response.json({ error: "unauthorized" }, { status: 403 });
  try {
    const body=await request.json().catch(()=>({}));
    return Response.json(await refresh(config.user, config.pass, body?.validate===true));
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const code = expectedErrors.has(message) || /^detail_[a-z_]+$/.test(message) ? message : "mail_or_workbook_unavailable";
    console.warn("vitebsk_branch_sales_refresh", code);
    return Response.json({ error: code }, { status: 502 });
  }
});
