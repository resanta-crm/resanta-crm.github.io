import { ImapFlow } from "npm:imapflow@2.12.2";
import PostalMime from "npm:postal-mime@4.2.1";
import { readSheet } from "npm:read-excel-file@9.3.25/universal-single-thread";
import { strFromU8, strToU8, unzipSync, zipSync } from "npm:fflate@0.8.4";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { parseBranchRows } from "./parse.mjs";

const svc = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const subject = "продажи для crm";
const reportSender = "payushin_ar@resanta.ru";

async function readCut(content: ArrayBuffer, source: Date) {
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
  return parseBranchRows(rows, source);
}

async function refresh(user: string, pass: string) {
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
    const baseline = Date.parse(latest?.source_at ?? "1970-01-01");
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
    const pending = eligible.filter(item => +item.when > baseline);
    if (!pending.length) return { updated: false, source_at: latest?.source_at };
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
      let cut;
      try { cut = await readCut(content, item.when); }
      catch (e) {
        const message = e instanceof Error ? e.message : "";
        reject(message === "report_bad_amount" ? message : /zip|central directory/i.test(message) ? "invalid_workbook_zip" : "workbook_read_error");
        continue;
      }
      if (!cut) { reject("report_scope_or_format"); continue; }

      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", content));
      const p_source_sha256 = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
      const { data: updated, error: saveError } = await svc.rpc("crm_record_vitebsk_sales_cut_v1", {
        ...cut, p_source_sha256,
      });
      if (saveError) throw Error("cut_write_failed");
      return { updated: updated === true, source_at: cut.p_source_at, report_day: cut.p_day, rejected };
    }
    console.warn("vitebsk_branch_sales_rejected", JSON.stringify(rejected));
    throw Error("full_branch_report_rejected");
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
    return Response.json(await refresh(config.user, config.pass));
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const code = expectedErrors.has(message) ? message : "mail_or_workbook_unavailable";
    console.warn("vitebsk_branch_sales_refresh", code);
    return Response.json({ error: code }, { status: 502 });
  }
});
