"""Process CRM stand photos with the supplied 2026-11-30 model release."""

import argparse
import json
import math
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


MODEL_REVISION = "branded-shelf-20261130"
PHOTO_LIMIT = 5_500_000
SOURCE_KINDS = {"ocr_exact_alias", "joint_visual", "ambiguous_ocr", "unconfirmed_visual"}


def points_on_photo(points, width, height):
    # The model still uses the original full segmentation mask. Bound the number
    # of display points so the report can be sent and painted on a phone.
    stride = max(1, math.ceil(len(points) / 64))
    return [
        [round(min(1, max(0, x / width)), 4), round(min(1, max(0, y / height)), 4)]
        for x, y in points[::stride]
    ]


def make_report(result, ocr_receipt=None):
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
    boxes = []
    for product in result["products"]:
        identity = product["identity"]
        source = identity["brand_source"]
        if source not in SOURCE_KINDS:
            raise ValueError("Unexpected brand evidence source")
        # A partial OCR run must not claim confirmed text evidence.
        if not ocr_ok and source in {"ocr_exact_alias", "ambiguous_ocr"}:
            source = "unconfirmed_visual"
        brand = identity["brand"] if source in {"ocr_exact_alias", "joint_visual"} else None
        boxes.append({
            "id": product["id"],
            "shelf": product["shelf_id"],
            "outline": points_on_photo(product["polygon_original"], width, height),
            "brand": brand,
            "source": source,
            "category": identity["category"],
            "subcategory": identity["subcategory"],
        })
    return {
        "revision": MODEL_REVISION,
        "width": width,
        "height": height,
        "ocr_complete": ocr_ok,
        "shelves": [
            {"id": shelf["id"], "outline": points_on_photo(shelf["polygon_original"], width, height)}
            for shelf in result["shelves"]
        ],
        "products": boxes,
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


def analyze(release, path, scratch, progress=None):
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    os.environ.setdefault("YOLO_CONFIG_DIR", str(release / ".crm-ultralytics"))
    Path(os.environ["YOLO_CONFIG_DIR"]).mkdir(parents=True, exist_ok=True)
    if str(release) not in sys.path:
        sys.path.insert(0, str(release))
    from PIL import Image
    from photo_app.pipeline import PhotoPipeline, Settings

    with Image.open(path) as photo:
        if photo.width * photo.height > 60_000_000:
            raise ValueError("Photo exceeds the recognition size limit")
    settings = Settings(output=scratch / "runs")
    run, result = PhotoPipeline(settings).analyze(path, progress=progress)
    receipt = run / "epoch4_receipt.json"
    return make_report(result, json.loads(receipt.read_text()) if receipt.is_file() else None)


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


def work(release, api):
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
                report = analyze(release, photo, scratch, progress)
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
    args = parser.parse_args()
    release = args.release.resolve()
    if not (release / "photo_app" / "pipeline.py").is_file():
        parser.error("--release must point to the extracted model project")
    if args.photo:
        if not args.report:
            parser.error("--photo requires --report")
        with tempfile.TemporaryDirectory(prefix="crm-stand-sample-") as workdir:
            scratch = Path(workdir)
            report = analyze(release, args.photo.resolve(), scratch,
                             lambda fraction, stage: print(f"{fraction:.0%} {stage}", flush=True))
            args.report.write_text(json.dumps(report, ensure_ascii=False))
            # Keep the original engine report and image overlay for this explicit test.
            run = next((scratch / "runs").iterdir())
            shutil.copyfile(run / "result.jpg", args.report.with_suffix(".jpg"))
    else:
        if not args.endpoint or not args.key_file:
            parser.error("The CRM worker requires --endpoint and --key-file")
        work(release, WorkerAPI(args.endpoint, args.key_file.read_text().strip()))


if __name__ == "__main__":
    main()
