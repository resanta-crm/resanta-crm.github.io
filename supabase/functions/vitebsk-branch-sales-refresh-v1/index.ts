import { ImapFlow } from "npm:imapflow@2.12.2";
import PostalMime from "npm:postal-mime@4.2.1";
import ExcelJS from "npm:exceljs@4.4.0";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { parseBranchRows } from "./parse.mjs";

const svc = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const subject = "продажи для crm";

function value(cell: ExcelJS.Cell) {
  if (cell.isMerged && cell.master !== cell) return null;
  const raw = cell.value;
  if (raw != null && typeof raw === "object") {
    if ("result" in raw) return raw.result;
    if ("richText" in raw) return raw.richText.map(part => part.text).join("");
    if ("text" in raw) return raw.text;
  }
  return raw;
}

async function readCut(content: ArrayBuffer, source: Date) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(content);
  const sheet = workbook.worksheets[0];
  if (!sheet) return null;
  const width = Math.min(sheet.columnCount, 256);
  const rows = Array.from({ length: sheet.rowCount }, (_, index) => {
    const row = sheet.getRow(index + 1);
    return Array.from({ length: width }, (_, col) => value(row.getCell(col + 1)));
  });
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
    const uids = await client.search({ gmraw: 'newer_than:3d subject:"Продажи для CRM" has:attachment' }, { uid: true });
    if (!uids || !uids.length) throw Error("source_message_missing");
    const metadata = await client.fetchAll(uids.slice(-60), { envelope: true, size: true }, { uid: true });
    const eligible = metadata.flatMap(item => {
      const when = item.envelope?.date;
      if (!(when instanceof Date) || !Number.isFinite(+when) || +when > Date.now() + 120000 ||
          !item.envelope?.subject?.toLowerCase().includes(subject)) return [];
      return [{ uid: item.uid, when, size: item.size ?? 0 }];
    }).sort((a, b) => +b.when - +a.when);
    if (!eligible.length) throw Error("source_metadata_missing");
    const pending = eligible.filter(item => +item.when > baseline);
    if (!pending.length) return { updated: false, source_at: latest?.source_at };
    let rejected = 0;
    for (const item of pending.slice(0, 8)) {
      if (item.size > 20 * 1024 * 1024) {
        rejected++;
        continue;
      }
      const message = await client.fetchOne(item.uid, { source: true }, { uid: true });
      if (!message || !message.source) throw Error("source_body_missing");
      const parsed = await PostalMime.parse(message.source);
      const files = parsed.attachments.filter(file => file.filename?.toLowerCase().endsWith(".xlsx"));
      if (files.length !== 1 || !(files[0].content instanceof ArrayBuffer)) {
        rejected++;
        continue;
      }
      const content = files[0].content;
      let cut;
      try { cut = await readCut(content, item.when); }
      catch { rejected++; continue; }
      if (!cut) { rejected++; continue; }

      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", content));
      const p_source_sha256 = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
      const { data: updated, error: saveError } = await svc.rpc("crm_record_vitebsk_sales_cut_v1", {
        ...cut, p_source_sha256,
      });
      if (saveError) throw Error("cut_write_failed");
      return { updated: updated === true, source_at: cut.p_source_at, report_day: cut.p_day, rejected };
    }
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
