"""Process CRM stand photos with the supplied 2026-11-30 model release."""

import argparse
import json
import math
import os
import re
import shutil
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from unicodedata import normalize


MODEL_REVISION = "branded-shelf-20261130"
PHOTO_LIMIT = 5_500_000
SOURCE_KINDS = {"ocr_exact_alias", "joint_visual", "ambiguous_ocr", "unconfirmed_visual"}
BRAND_ALIASES = {
    "Huter": {"huter", "hüter", "хутер", "хютер"},
    "Eurolux": {"eurolux", "евролюкс"},
    "Ресанта": {"ресанта", "resanta"},
    "Вихрь": {"вихрь", "vikhr", "vihr"},
}
LOOKALIKES = str.maketrans("авсенкмортиху", "abcehkmoptnxy")
BRAND_TOKENS = {
    alias.translate(LOOKALIKES): brand
    for brand, aliases in BRAND_ALIASES.items() for alias in aliases
}


def points_on_photo(points, width, height):
    # The model still uses the original full segmentation mask. Bound the number
    # of display points so the report can be sent and painted on a phone.
    stride = max(1, math.ceil(len(points) / 64))
    return [
        [round(min(1, max(0, x / width)), 4), round(min(1, max(0, y / height)), 4)]
        for x, y in points[::stride]
    ]


def owned_text(identity):
    readings = sorted(identity.get("ocr_text", []), key=lambda row: row["confidence"], reverse=True)
    lines = []
    for row in readings:
        if (row["confidence"] < 0.85 or row.get("reader") != "epoch4_selected519"
                or row.get("ownership_min", 0) < 0.95):
            continue
        line = " ".join(normalize("NFKC", row["text"]).split())
        if 2 <= len(line) <= 64 and line not in lines:
            lines.append(line)
        if len(lines) == 6:
            break
    return lines


def brand_evidence(identity, lines, ocr_ok):
    source = identity["brand_source"]
    if source not in SOURCE_KINDS:
        raise ValueError("Unexpected brand evidence source")
    if ocr_ok:
        hits = {
            BRAND_TOKENS[token] for line in lines
            for token in re.findall(r"[^\W_]+", line.casefold().translate(LOOKALIKES))
            if token in BRAND_TOKENS
        }
        if source == "ocr_exact_alias":
            name = identity["brand"]
            hits.add(BRAND_TOKENS.get(name.casefold().translate(LOOKALIKES), name))
        if len(hits) > 1 or source == "ambiguous_ocr":
            return None, "ambiguous_ocr"
        if hits:
            return hits.pop(), "ocr_exact_alias"
    if source == "joint_visual":
        name = identity["brand"]
        return BRAND_TOKENS.get(name.casefold().translate(LOOKALIKES), name), source
    return None, "unconfirmed_visual"


def make_report(result, ocr_receipt=None, overlap=None):
    if result.get("profile") != "photo_yolo26seg_brand_v4":
        raise ValueError("Unexpected recognition profile")
    width, height = result["dimensions"]
    ocr_ok = (
        ocr_receipt is not None
        and ocr_receipt.get("model_tensors") == 968
        and ocr_receipt.get("ctc_classes") == 519
        and ocr_receipt.get("nrtr_classes") == 522
        and ocr_receipt.get("products") == len(result["products"])
        and ocr_receipt.get("torch_imported") is False
    )
    detections = []
    for product in result["products"]:
        identity = product["identity"]
        lines = owned_text(identity) if ocr_ok else []
        brand, source = brand_evidence(identity, lines, ocr_ok)
        detections.append((product, {
            "id": product["id"],
            "shelf": product["shelf_id"],
            "outline": points_on_photo(product["polygon_original"], width, height),
            "brand": brand,
            "source": source,
            "category": identity["category"],
            "subcategory": identity["subcategory"],
            "ocr_lines": [] if source == "ambiguous_ocr" else lines,
        }))

    kept = []
    for product, box in sorted(detections, key=lambda row: row[0]["confidence"], reverse=True):
        duplicate = next((other for geometry, other in kept if overlap and
                          overlap(product["polygon_original"], geometry["polygon_original"]) >= 0.82), None)
        if duplicate is None:
            kept.append((product, box))
            continue
        confirmed = {item["brand"] for item in (duplicate, box) if item["source"] == "ocr_exact_alias"}
        if len(confirmed) > 1 or any(item["source"] == "ambiguous_ocr" for item in (duplicate, box)):
            duplicate.update(brand=None, source="ambiguous_ocr", ocr_lines=[])
        else:
            if confirmed:
                duplicate.update(brand=confirmed.pop(), source="ocr_exact_alias")
            duplicate["ocr_lines"] = list(dict.fromkeys(duplicate["ocr_lines"] + box["ocr_lines"]))[:6]
    return {
        "revision": MODEL_REVISION,
        "evidence_version": 2,
        "width": width,
        "height": height,
        "ocr_complete": ocr_ok,
        "shelves": [
            {"id": shelf["id"], "outline": points_on_photo(shelf["polygon_original"], width, height)}
            for shelf in result["shelves"]
        ],
        "products": [box for _, box in sorted(kept, key=lambda row: row[0]["id"])],
    }


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class WorkerAPI:
    def __init__(self, endpoint, token):
        self.endpoint = urlsplit(endpoint)
        if (self.endpoint.scheme != "https" or not self.endpoint.hostname
                or self.endpoint.username or self.endpoint.query or self.endpoint.fragment
                or not self.endpoint.path.endswith("/functions/v1/crm-stands-archive-worker-v1")):
            raise ValueError("Expected the HTTPS CRM worker endpoint")
        if len(token) != 64 or any(ch not in "0123456789abcdef" for ch in token):
            raise ValueError("Invalid worker key")
        self.token = token
        self.http = build_opener(NoRedirect())

    def call(self, action, **data):
        request = Request(
            self.endpoint.geturl(), json.dumps({"action": action, **data}).encode(),
            {"Content-Type": "application/json", "X-Stand-Worker-Key": self.token}, method="POST",
        )
        with self.http.open(request, timeout=15) as response:
            return json.load(response)

    def download(self, photo_url, target):
        parsed = urlsplit(photo_url)
        if (parsed.scheme != "https" or parsed.netloc != self.endpoint.netloc
                or not parsed.path.startswith("/storage/v1/object/sign/stand-files/")):
            raise ValueError("Unexpected photo URL")
        with self.http.open(photo_url, timeout=25) as response, target.open("wb") as file:
            if int(response.headers.get("Content-Length", 0)) > PHOTO_LIMIT:
                raise ValueError("Photo exceeds the CRM upload limit")
            remaining = PHOTO_LIMIT
            while chunk := response.read(64 * 1024):
                remaining -= len(chunk)
                if remaining < 0:
                    raise ValueError("Photo exceeds the CRM upload limit")
                file.write(chunk)


def analyze(release, path, scratch, progress=None, *, native_ocr=None, references=None):
    started = time.monotonic()
    progress = progress or (lambda _fraction, _stage: None)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    os.environ.setdefault("YOLO_CONFIG_DIR", str(release / ".crm-ultralytics"))
    Path(os.environ["YOLO_CONFIG_DIR"]).mkdir(parents=True, exist_ok=True)
    if str(release) not in sys.path:
        sys.path.insert(0, str(release))
    from PIL import Image, ImageOps
    from photo_app.geometry import polygon_iou
    from photo_app.pipeline import PhotoPipeline, Settings
    from stand_photo_regions import analyze_regions

    with Image.open(path) as photo:
        if photo.width * photo.height > 60_000_000:
            raise ValueError("Photo exceeds the recognition size limit")
    settings = Settings(output=scratch / "runs")
    run, result = PhotoPipeline(settings).analyze(path, progress=lambda ratio, stage: progress(ratio*.9, stage))
    receipt = run / "epoch4_receipt.json"
    report = make_report(result, json.loads(receipt.read_text()) if receipt.is_file() else None, polygon_iou)
    with Image.open(path) as photo:
        original = ImageOps.exif_transpose(photo).convert("RGB")

    def recognized_brand(text):
        hits = {BRAND_TOKENS[word] for word in re.findall(r"[^\W_]+", text.casefold().translate(LOOKALIKES))
                if word in BRAND_TOKENS}
        return next(iter(hits)) if len(hits) == 1 else None

    progress(.90, "Проверяю упаковки, маркировку и ценники на оригинале")
    analyze_regions(original, result, report, scratch / "regional", progress, recognized_brand, native_ocr, references)
    report["processing_ms"] = round((time.monotonic() - started)*1000)
    progress(1., "Сверка фото завершена")
    return report


def finish(api, lease, **result):
    for attempt in range(3):
        try:
            return api.call("finish", **lease, **result)
        except HTTPError as error:
            if error.code == 409:
                return
            if error.code in (400, 413) and "report" in result:
                result = {"error": "REPORT_INVALID"}
            elif error.code < 500 or attempt == 2:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
        time.sleep(2)


def work(release, api, *, native_ocr=None, references=None):
    while True:
        try:
            job = api.call("claim").get("job")
        except (URLError, TimeoutError) as error:
            if isinstance(error, HTTPError) and error.code == 403:
                raise SystemExit("CRM did not accept the worker key") from None
            print(f"CRM connection unavailable ({type(error).__name__})", flush=True)
            time.sleep(30)
            continue
        if not job:
            time.sleep(30)
            continue
        lease = {"job_id": job["id"], "lease": job["lease"]}
        last_contact = time.monotonic()

        def progress(_fraction, _stage):
            nonlocal last_contact
            if time.monotonic() - last_contact >= 25:
                last_contact = time.monotonic()
                try:
                    api.call("heartbeat", **lease)
                except (URLError, TimeoutError):
                    pass

        failure = "PHOTO_UNAVAILABLE"
        try:
            with tempfile.TemporaryDirectory(prefix="crm-stand-photo-") as workdir:
                scratch = Path(workdir)
                photo = scratch / "source-image"
                api.download(job["photo_url"], photo)
                failure = "INFERENCE_FAILED"
                report = analyze(release, photo, scratch, progress, native_ocr=native_ocr, references=references)
        except Exception as error:
            print(f"Recognition interrupted ({type(error).__name__})", flush=True)
            outcome = {"error": failure}
        else:
            outcome = {"report": report}
        try:
            finish(api, lease, **outcome)
        except (URLError, TimeoutError) as error:
            if isinstance(error, HTTPError) and error.code == 403:
                raise SystemExit("CRM did not accept the worker key") from None
            print("CRM could not confirm receipt of the result", flush=True)
            time.sleep(30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", required=True, type=Path)
    parser.add_argument("--photo", type=Path, help="Local smoke test for one photo")
    parser.add_argument("--report", type=Path)
    parser.add_argument("--endpoint")
    parser.add_argument("--key-file", type=Path)
    parser.add_argument("--native-ocr", type=Path, help="Optional compiled offline Vision reader on macOS")
    parser.add_argument("--reference-photos", type=Path, help="Local SKU reference images, e.g. 70-13-53.jpg")
    args = parser.parse_args()
    release = args.release.resolve()
    if not (release / "photo_app" / "pipeline.py").is_file():
        parser.error("--release must point to the extracted model project")
    native = args.native_ocr.resolve() if args.native_ocr else None
    if native is not None and not (native.is_file() and os.access(native, os.X_OK)):
        parser.error("--native-ocr must point to an executable")
    references = args.reference_photos.resolve() if args.reference_photos else None
    if args.photo:
        if not args.report:
            parser.error("--photo requires --report")
        with tempfile.TemporaryDirectory(prefix="crm-stand-sample-") as workdir:
            scratch = Path(workdir)
            report = analyze(release, args.photo.resolve(), scratch,
                             lambda fraction, stage: print(f"{fraction:.0%} {stage}", flush=True),
                             native_ocr=native, references=references)
            args.report.write_text(json.dumps(report, ensure_ascii=False))
            # Keep the original engine report and image overlay for this explicit test.
            run = next((scratch / "runs").iterdir())
            shutil.copyfile(run / "result.jpg", args.report.with_suffix(".jpg"))
    else:
        if not args.endpoint or not args.key_file:
            parser.error("The CRM worker requires --endpoint and --key-file")
        work(release, WorkerAPI(args.endpoint, args.key_file.read_text().strip()),
             native_ocr=native, references=references)


if __name__ == "__main__":
    main()
