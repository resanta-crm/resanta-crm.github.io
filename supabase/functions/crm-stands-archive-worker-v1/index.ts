import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const REVISION = "branded-shelf-20261130";
const MAX_REQUEST_BYTES = 575_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCES = new Set(["ocr_exact_alias", "joint_visual", "ambiguous_ocr", "unconfirmed_visual"]);
const ERRORS = new Set(["PHOTO_UNAVAILABLE", "INFERENCE_FAILED", "REPORT_INVALID"]);

function reply(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function keyHash(key: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function polygon(value: unknown): value is number[][] {
  return Array.isArray(value) && value.length >= 3 && value.length <= 64 &&
    value.every((point) => Array.isArray(point) && point.length === 2 &&
      point.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1));
}

function label(value: unknown) {
  return value === null || (typeof value === "string" && value.trim().length > 0 && value.length <= 200);
}

async function readBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return body + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_REQUEST_BYTES) return null;
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function modelReport(value: any) {
  const enhanced = value?.evidence_version === 3;
  const hasTextEvidence = enhanced || value?.evidence_version === 2;
  if (!value || value.revision !== REVISION || typeof value.ocr_complete !== "boolean" ||
      (value.evidence_version !== undefined && !hasTextEvidence) ||
      !Number.isInteger(value.width) || value.width < 1 ||
      !Number.isInteger(value.height) || value.height < 1 ||
      value.width * value.height > 60_000_000 ||
      !Array.isArray(value.shelves) || value.shelves.length > 300 ||
      !Array.isArray(value.products) || value.products.length > 1000) return null;
  if (enhanced && (!["vision", "paddle", "unavailable"].includes(value.regional_ocr) ||
      !Number.isInteger(value.regional_tiles) || value.regional_tiles < 0 || value.regional_tiles > 12 ||
      !Number.isInteger(value.processing_ms) || value.processing_ms < 0 || value.processing_ms > 600_000 ||
      !Array.isArray(value.regions) || value.regions.length > 60)) return null;

  const shelfIds = new Set<string>();
  const shelves = [];
  for (const shelf of value.shelves) {
    if (!shelf || typeof shelf.id !== "string" || !/^shelf_\d{3,5}$/.test(shelf.id) ||
        shelfIds.has(shelf.id) || !polygon(shelf.outline)) return null;
    shelfIds.add(shelf.id);
    shelves.push({ id: shelf.id, outline: shelf.outline });
  }
  const productIds = new Set<string>();
  const products = [];
  for (const product of value.products) {
    if (!product || typeof product.id !== "string" || !/^product_\d{3,5}$/.test(product.id) ||
        productIds.has(product.id) || (!shelfIds.has(product.shelf) &&
          !(enhanced && product.origin === "package" && product.shelf === null)) || !polygon(product.outline) ||
        !SOURCES.has(product.source) || !label(product.brand) || !label(product.category) ||
        !label(product.subcategory) ||
        (["ocr_exact_alias", "ambiguous_ocr"].includes(product.source) && !value.ocr_complete) ||
        ((product.brand !== null) !== ["ocr_exact_alias", "joint_visual"].includes(product.source))) return null;
    const lines = product.ocr_lines;
    if (hasTextEvidence && (!Array.isArray(lines) || lines.length > 6 ||
        ((!value.ocr_complete || product.source === "ambiguous_ocr") && lines.length > 0) ||
        lines.some((line: unknown) => typeof line !== "string" || !line.trim() || Array.from(line).length > 64))) return null;
    if (enhanced && (!["segment", "package"].includes(product.origin) ||
        (product.reference_sku !== undefined && (product.origin !== "segment" ||
          typeof product.reference_sku !== "string" || !/^\d{2,6}(?:\/\d{1,6}){1,4}$/.test(product.reference_sku))))) return null;
    productIds.add(product.id);
    products.push({
      id: product.id, shelf: product.shelf, outline: product.outline,
      brand: product.brand, source: product.source,
      category: product.category, subcategory: product.subcategory,
      ...(hasTextEvidence ? { ocr_lines: lines } : {}),
      ...(enhanced ? { origin: product.origin, ...(product.reference_sku ? { reference_sku: product.reference_sku } : {}) } : {}),
    });
  }
  const regions = [];
  const regionIds = new Set<string>();
  for (const region of enhanced ? value.regions : []) {
    if (!region || typeof region.id !== "string" || !/^area_\d{3}$/.test(region.id) ||
        regionIds.has(region.id) || !polygon(region.outline) || !["price", "brand", "marking"].includes(region.kind) ||
        typeof region.text !== "string" || !region.text.trim() || Array.from(region.text).length > 64 ||
        !value.ocr_complete) return null;
    regionIds.add(region.id);
    regions.push({ id: region.id, outline: region.outline, kind: region.kind, text: region.text });
  }
  return {
    revision: REVISION, width: value.width, height: value.height, ocr_complete: value.ocr_complete, shelves, products,
    ...(hasTextEvidence ? { evidence_version: value.evidence_version } : {}),
    ...(enhanced ? { regional_ocr: value.regional_ocr, regional_tiles: value.regional_tiles,
      processing_ms: value.processing_ms, regions } : {}),
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "METHOD_NOT_ALLOWED" });
  const key = req.headers.get("x-stand-worker-key") ?? "";
  if (!/^[0-9a-f]{64}$/.test(key)) return reply(403, { error: "WORKER_ACCESS_DENIED" });
  if (Number(req.headers.get("content-length")) > MAX_REQUEST_BYTES) return reply(413, { error: "REPORT_TOO_LARGE" });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return reply(503, { error: "WORKER_NOT_CONFIGURED" });

  try {
    const raw = await readBody(req);
    if (raw === null) return reply(413, { error: "REPORT_TOO_LARGE" });
    const input = JSON.parse(raw);
    if (!input || !["claim", "heartbeat", "finish"].includes(input.action) ||
        (input.action !== "claim" && (!UUID.test(input.job_id ?? "") || !UUID.test(input.lease ?? "")))) {
      return reply(400, { error: "WORKER_REQUEST_INVALID" });
    }

    let report = null;
    let failure = null;
    if (input.action === "finish") {
      if (ERRORS.has(input.error) && input.report == null) failure = input.error;
      else if (input.error == null) report = modelReport(input.report);
      if (!report && !failure) return reply(400, { error: "REPORT_INVALID" });
    }
    const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const hash = await keyHash(key);
    const args = {
      p_key_hash: hash, p_action: input.action, p_job_id: input.job_id ?? null,
      p_lease: input.lease ?? null, p_report: report, p_error: failure,
    };
    const { data, error } = await admin.rpc("crm_stand_archive_worker_v1", args);
    if (error) {
      const status = error.code === "42501" ? 403 : error.code === "22023" ? 409 : 503;
      return reply(status, { error: status === 403 ? "WORKER_ACCESS_DENIED" : status === 409 ? "LEASE_INVALID" : "WORKER_DB_UNAVAILABLE" });
    }
    if (input.action !== "claim") return reply(200, data);
    if (!data?.job) return reply(200, { job: null });
    const { id, lease, photo_path } = data.job;
    const { data: signed, error: signingError } = await admin.storage.from("stand-files").createSignedUrl(photo_path, 120);
    if (signingError || !signed?.signedUrl) {
      await admin.rpc("crm_stand_archive_worker_v1", {
        p_key_hash: hash, p_action: "finish", p_job_id: id, p_lease: lease, p_error: "PHOTO_UNAVAILABLE",
      });
      return reply(200, { job: null });
    }
    return reply(200, { job: { id, lease, photo_url: signed.signedUrl } });
  } catch (error) {
    return reply(error instanceof SyntaxError ? 400 : 503, { error: "WORKER_REQUEST_FAILED" });
  }
});
