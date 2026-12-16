"""Read local text regions at source resolution and bind evidence to a visible object."""

import json
import math
import re
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from unicodedata import normalize

import cv2
import numpy as np
from PIL import Image

ARTICLE = re.compile(r"(?<![\w/])\d{2,6}(?:\s*/\s*\d{1,6}){1,4}(?![\w/])")
MODEL = re.compile(r"(?<![\w/])(?:[A-ZА-ЯЁ]{2,}[- ]?|[A-ZА-ЯЁ]-)\d[\dA-ZА-ЯЁ-]{2,}(?![\w/])", re.I)
PRICE = re.compile(r"^\d{1,4}[,.]\d{2}(?:\s*(?:р[.₽]?|BYN|руб[.]?))?$", re.I)
MAX_REGIONS = 12


@dataclass
class Reading:
    text: str
    confidence: float
    box: tuple
    tile: int = 0
    repeats: set = field(default_factory=set)
    conflict: bool = False
    detail: bool = False
    corroborated_logo: bool = False

    def __post_init__(self):
        self.repeats.add(self.tile)

    @property
    def center(self):
        x1, y1, x2, y2 = self.box
        return (x1 + x2) / 2, (y1 + y2) / 2


def bounds(points):
    xs, ys = zip(*points)
    return min(xs), min(ys), max(xs), max(ys)


def box_polygon(box):
    left, top, right, bottom = box
    return [[left, top], [right, top], [right, bottom], [left, bottom]]


def area(box):
    return max(0, box[2] - box[0]) * max(0, box[3] - box[1])


def overlap(left, right):
    section = (max(left[0], right[0]), max(left[1], right[1]),
               min(left[2], right[2]), min(left[3], right[3]))
    return area(section) / max(1, min(area(left), area(right)))


def scan_tiles(size, shelves):
    width, height = size
    if shelves:
        x1, y1, x2, y2 = bounds([p for shelf in shelves for p in shelf["polygon_original"]])
        x1, y1 = max(0, int(x1 - .025 * width)), max(0, int(y1 - .025 * height))
        x2, y2 = min(width, math.ceil(x2 + .025 * width)), min(height, math.ceil(y2 + .025 * height))
    else:
        x1, y1, x2, y2 = 0, 0, width, height

    def split(lo, hi, target, maximum):
        length = hi - lo
        if length <= target:
            return [(lo, hi)]
        count = min(maximum, math.ceil((length - target) / (target * .74)) + 1)
        tile = max(target, math.ceil(length / (1 + (count - 1) * .74)))
        return [(lo + round(i * (length - tile) / (count - 1)),
                 lo + round(i * (length - tile) / (count - 1)) + tile)
                for i in range(count)]

    return [(left, top, right, bottom)
            for top, bottom in split(y1, y2, 720, 4)
            for left, right in split(x1, x2, 760, MAX_REGIONS // 4)]


def read_native(image, scan, scratch, executable, progress, *, detail=False, tile_offset=0):
    source = scratch / "regional-original.png"
    if not source.exists():
        image.save(source, compress_level=1)
    plan = scratch / ("detail-tiles.json" if detail else "regional-tiles.json")
    regions = [{"x": l, "y": t, "width": r - l, "height": b - t,
                "scale": 3 if detail else 2 if max(r - l, b - t) < 950 else 1}
               for l, t, r, b in scan]
    plan.write_text(json.dumps(regions))
    with subprocess.Popen([str(executable), str(source), str(plan)],
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as command:
        for _ in range(12):
            try:
                output, _ = command.communicate(timeout=5)
                break
            except subprocess.TimeoutExpired:
                progress(.96, "Читаю надписи на участках оригинала")
        else:
            command.kill()
            command.communicate()
            raise ValueError("Regional OCR timed out")
    if command.returncode:
        raise ValueError("Regional OCR failed")
    return [Reading(row["text"], row["confidence"], tuple(row["bounds"]), row["tile"] + tile_offset,
                    detail=detail)
            for row in json.loads(output)]


def read_paddle(image, scan, scratch, progress):
    from photo_app.epoch4 import read_epoch4_text

    inputs, scales = [], []
    for index, tile in enumerate(scan):
        crop = image.crop(tile)
        factor = min(2, 1250 / max(crop.size))
        if factor != 1:
            crop = crop.resize(tuple(round(i * factor) for i in crop.size), Image.Resampling.BICUBIC)
        scales.append((crop.width / (tile[2] - tile[0]), crop.height / (tile[3] - tile[1])))
        filename, mask = f"regional-{index}.png", f"regional-{index}-mask.png"
        crop.save(scratch / filename)
        Image.new("L", crop.size, 255).save(scratch / mask)
        inputs.append({"file": filename, "mask_file": mask})
    groups, warning = read_epoch4_text(
        scratch, inputs, timeout=110,
        on_progress=lambda ratio, status: progress(.90 + .09 * ratio, status),
    )
    receipt_path = scratch / "epoch4_receipt.json"
    if warning or not receipt_path.is_file():
        raise ValueError("Regional OCR did not complete")
    receipt = json.loads(receipt_path.read_text())
    if (receipt.get("model_tensors"), receipt.get("ctc_classes"), receipt.get("products")) != (968, 519, len(scan)):
        raise ValueError("Regional OCR receipt is invalid")
    return [Reading(row["text"], row["confidence"], bounds([
                    (x / kx + tile[0], y / ky + tile[1]) for x, y in row["footprint"]
                    ]), index)
            for index, (tile, (kx, ky), rows) in enumerate(zip(scan, scales, groups)) for row in rows]


def text_key(text):
    return re.sub(r"[^\w/]", "", normalize("NFKC", text).casefold())


def deduplicate(rows, brand_of):
    readings = []
    for line in sorted(rows, key=lambda row: row.confidence, reverse=True):
        line.text = " ".join(normalize("NFKC", line.text).split())
        if line.confidence < .3 or not 2 <= len(line.text) <= 64 or area(line.box) < 25:
            continue
        key = text_key(line.text)
        if len(key) < 2:
            continue
        brand = brand_of(line.text)
        neighbors = [other for other in readings if overlap(line.box, other.box) >= .64
                     and .38 < area(line.box) / area(other.box) < 2.6]
        same = next((other for other in neighbors if key == text_key(other.text)
                     or (brand and brand == brand_of(other.text))), None)
        if same is not None:
            if line.confidence >= .45:
                same.repeats.update(line.repeats)
            if brand and line.detail != same.detail:
                same.corroborated_logo = True
            continue
        if neighbors:
            nearby = neighbors[0]
            a, b = ARTICLE.findall(nearby.text), ARTICLE.findall(line.text)
            other_brand = brand_of(nearby.text)
            if (line.confidence >= .82 and nearby.confidence >= .82
                    and ((a and b and a != b) or (other_brand and brand and other_brand != brand))):
                nearby.conflict = True
            if not brand or other_brand:
                continue
        readings.append(line)
    return readings


def detail_tiles(readings, image_size, brand_of, cards):
    """Re-read uncertain logo glyphs against their immediate, full-resolution context."""
    width, height = image_size
    tiles = []
    for row in deduplicate(readings, brand_of):
        if not brand_of(row.text) or row.confidence >= .84:
            continue
        x1, y1, x2, y2 = row.box
        w, h = x2-x1, y2-y1
        if not (8 <= w <= 270 and 5 <= h <= 90):
            continue
        tiles.append((max(0, math.floor(x1-w*.45)), max(0, math.floor(y1-h*1.1)),
                      min(width, math.ceil(x2+w*.45)), min(height, math.ceil(y2+h*1.1))))
        if len(tiles) == 8:
            break
    for x1, y1, x2, y2 in cards[:18]:
        w, h = x2-x1, y2-y1
        tiles.append((max(0, math.floor(x1-w*.12)), max(0, math.floor(y1-h*.12)),
                      min(width, math.ceil(x2+w*.12)), min(height, math.ceil(y2+h*.12))))
    return tiles


def owns_reading(polygon, reading):
    contour = np.asarray(polygon, dtype=np.float32)
    if overlap(bounds(polygon), reading.box) < .75:
        return False
    x1, y1, x2, y2 = reading.box
    w, h = x2 - x1, y2 - y1
    points = [reading.center, (x1 + .18*w, y1 + .25*h), (x2 - .18*w, y1 + .25*h),
              (x1 + .18*w, y2 - .25*h), (x2 - .18*w, y2 - .25*h)]
    return sum(cv2.pointPolygonTest(contour, point, False) >= 0 for point in points) >= 4


def printed_card(gray, reading):
    """Locate a dark, rectangular package header that contains the observed logo."""
    x1, y1, x2, y2 = reading.box
    tw, th = x2 - x1, y2 - y1
    height, width = gray.shape
    x0, y0 = max(0, int(x1 - 1.2*tw)), max(0, int(y1 - 3*th))
    end_x, end_y = min(width, math.ceil(x2 + 1.2*tw)), min(height, math.ceil(y2 + 4*th))
    context = gray[y0:end_y, x0:end_x]
    if context.size < 60 or min(tw, th) < 6:
        return None
    local_x, local_y = reading.center[0] - x0, reading.center[1] - y0
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(3, round(tw*.12)), max(3, round(th*.53))))
    dark = cv2.morphologyEx(cv2.inRange(context, 0, 125), cv2.MORPH_CLOSE, kernel)
    contours = cv2.findContours(dark, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)[0]
    accepted = []
    for contour in contours:
        x, y, w, h = cv2.boundingRect(contour)
        if not (x < local_x < x + w and y < local_y < y + h and
                1.08 <= w/tw <= 3.2 and 1.35 <= h/th <= 6.5 and .60 <= w/h <= 6.0):
            continue
        card = (x + x0, y + y0, x + x0 + w, y + y0 + h)
        if (overlap(card, reading.box) < .83 or cv2.contourArea(contour) / (w*h) < .64
                or min(x, y, context.shape[1] - x - w, context.shape[0] - y - h) <= 1):
            continue
        accepted.append(card)
    return min(accepted, key=area, default=None)


def paired_package(first, second):
    """Group aligned header and body fragments of an elongated package."""
    upper, lower = sorted((first, second), key=lambda box: box[1])
    aw, bw = upper[2]-upper[0], lower[2]-lower[0]
    ah, bh = upper[3]-upper[1], lower[3]-lower[1]
    common = min(upper[2], lower[2])-max(upper[0], lower[0])
    gap = lower[1]-upper[3]
    box = (min(upper[0], lower[0]), upper[1], max(upper[2], lower[2]), lower[3])
    aspect = (box[3]-box[1])/(box[2]-box[0])
    if (common >= .91*min(aw,bw) and min(aw,bw)/max(aw,bw) >= .76
            and abs((upper[0]+upper[2])-(lower[0]+lower[2])) <= .32*min(aw,bw)
            and .30*min(ah,bh) <= gap <= .68*min(ah,bh) and 1.85 <= aspect <= 4.6):
        return box
    return None


def visible_cards(image, shelves):
    """Propose isolated, printed rectangular headers, without assigning identity."""
    gray = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2GRAY)
    height, width = gray.shape
    ratio = min(1., 1250 / width)
    preview = cv2.resize(gray, None, fx=ratio, fy=ratio, interpolation=cv2.INTER_AREA)
    h, w = preview.shape
    shelf_contours = [np.asarray(s["polygon_original"], dtype=np.float32) for s in shelves]
    candidates = []
    minimum_extent, minimum_glyphs, minimum_contrast = (.48, 2, 3) if shelves else (.68, 3, 7)
    for level in (60, 80, 100, 120, 139):
        dark = cv2.inRange(preview, 0, level)
        dark = cv2.morphologyEx(dark, cv2.MORPH_OPEN, np.ones((3, 4), np.uint8))
        dark = cv2.morphologyEx(dark, cv2.MORPH_CLOSE, np.ones((3, 4), np.uint8))
        for contour in cv2.findContours(dark, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)[0]:
            x, y, cw, ch = cv2.boundingRect(contour)
            solidity = cv2.contourArea(contour) / max(1, cw*ch)
            if not (.030 <= cw/w < .17 and .019 <= ch/h < .14 and .28 < cw/ch < 5
                    and solidity >= minimum_extent):
                continue
            center = ((x+cw/2)/ratio, (y+ch/2)/ratio)
            if shelf_contours and not any(cv2.pointPolygonTest(s, center, False) >= 0 for s in shelf_contours):
                continue
            patch = preview[y:y+ch, x:x+cw]
            margin_x, margin_y = max(1, round(cw*.09)), max(1, round(ch*.09))
            interior = patch[margin_y:ch-margin_y, margin_x:cw-margin_x]
            border = preview[max(0, y-3):min(h, y+ch+3):2, max(0, x-3):min(w, x+cw+3):2]
            if abs(float(patch[::2, ::2].mean()) - float(border.mean())) < minimum_contrast:
                continue
            highlights = cv2.inRange(interior, max(129, level+34), 255)
            _, _, measures, centers = cv2.connectedComponentsWithStats(highlights)
            glyphs = [center for (_, _, gw, gh, mass), center in zip(measures[1:], centers[1:])
                      if 1 <= gw <= cw*.34 and 2 <= gh <= ch*.71 and 3 <= mass <= cw*ch*.15]
            if len(glyphs) < minimum_glyphs:
                continue
            spread = max(p[0] for p in glyphs) - min(p[0] for p in glyphs)
            if spread < cw*.22:
                continue
            box = (x/ratio, y/ratio, (x+cw)/ratio, (y+ch)/ratio)
            candidates.append((solidity, spread/cw, len(glyphs), box))
    isolated = []
    for _, _, _, box in sorted(candidates, reverse=True):
        if not any(overlap(box, prior) >= .62 for prior in isolated):
            isolated.append(box)
    isolated = isolated[:48]
    if not shelves:
        return isolated
    combined, used = [], set()
    for i, card in enumerate(isolated):
        if i in used:
            continue
        neighbors = [(j, box) for j in range(i+1, len(isolated)) if j not in used
                     if (box := paired_package(card, isolated[j])) is not None]
        if len(neighbors) == 1:
            j, card = neighbors[0]
            used.add(j)
        combined.append(card)
    return combined


def visual_references(image, report, directory):
    """Use local reference images as corroboration, independent of SKU confirmation."""
    if directory is None or not directory.is_dir():
        return
    product_images = []
    sift = cv2.SIFT_create(nfeatures=650)
    for path in sorted(directory.iterdir()):
        if len(product_images) >= 64:
            break
        if not re.fullmatch(r"\d{2,6}(?:-\d{1,6}){1,4}(?:_\d+)?", path.stem):
            continue
        if path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"} or path.stat().st_size > 5_500_000:
            continue
        source = cv2.imread(str(path), cv2.IMREAD_REDUCED_GRAYSCALE_2)
        if source is None or min(source.shape) < 64:
            continue
        points, vectors = sift.detectAndCompute(source, None)
        if vectors is not None and len(points) >= 12:
            product_images.append((path.stem.split("_")[0].replace("-", "/"), source.shape, points, vectors))
    matcher = cv2.BFMatcher()
    for product in report["products"]:
        if not product_images:
            return
        if product["origin"] != "segment" or product["source"] != "ocr_exact_alias":
            continue
        width, height = image.size
        box = bounds([(round(x*width), round(y*height)) for x, y in product["outline"]])
        crop = image.crop(box).convert("L")
        crop.thumbnail((720, 720))
        points, vectors = sift.detectAndCompute(np.asarray(crop), None)
        if vectors is None or len(points) < 12:
            continue
        supported = set()
        for sku, (rh, rw), ref_points, ref_vectors in product_images:
            matches = [pair[0] for pair in matcher.knnMatch(ref_vectors, vectors, k=2)
                       if len(pair) == 2 and pair[0].distance < .68 * pair[1].distance]
            if len(matches) < 12:
                continue
            src = np.float32([ref_points[m.queryIdx].pt for m in matches])
            dst = np.float32([points[m.trainIdx].pt for m in matches])
            _, mask = cv2.findHomography(src, dst, cv2.RANSAC, 3.0)
            if mask is None:
                continue
            inliers = src[mask[:, 0] == 1]
            if (len(inliers) >= 12 and len(inliers)/len(matches) >= .62
                    and np.ptp(inliers[:, 0]) >= .24*rw and np.ptp(inliers[:, 1]) >= .24*rh):
                supported.add(sku)
        if len(supported) == 1:
            product["reference_sku"] = supported.pop()


def qualifying_text(reading, brand_of):
    if reading.conflict:
        return False
    if ARTICLE.search(reading.text) or MODEL.search(reading.text):
        return reading.confidence >= .9 or (reading.confidence >= .75 and len(reading.repeats) >= 2)
    if brand_of(reading.text):
        return reading.confidence >= .84 or (reading.confidence >= .5 and len(reading.repeats) >= 2)
    return False


def add_region_evidence(report, image, scan, readings, brand_of, cards):
    width, height = image.size

    def original(points):
        return [[x*width, y*height] for x, y in points]

    def normalized(points):
        return [[round(max(0, min(1, x/width)), 5), round(max(0, min(1, y/height)), 5)] for x, y in points]

    sightings = deduplicate(readings, brand_of)
    products = [(p, original(p["outline"])) for p in report["products"]]
    shelves = [(s["id"], np.asarray(original(s["outline"]), dtype=np.float32)) for s in report["shelves"]]
    unresolved, readings_by_product, conflicts = [], {}, set()
    gray = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2GRAY)

    def add_package(card, brand=None, line=None):
        if any(overlap(card, bounds(shape)) >= .55 for _, shape in products):
            return False
        x1, y1, x2, y2 = card
        center = ((x1+x2)/2, (y1+y2)/2)
        shelf_ids = [s for s, contour in shelves if cv2.pointPolygonTest(contour, center, False) >= 0]
        shape = box_polygon(card)
        product = {"id": f"product_{1001+len(report['products']):04d}",
                   "shelf": shelf_ids[0] if len(shelf_ids) == 1 else None,
                   "outline": normalized(shape), "brand": brand,
                   "source": "ocr_exact_alias" if brand else "unconfirmed_visual",
                   "category": None, "subcategory": None, "ocr_lines": [line] if line else [],
                   "origin": "package"}
        report["products"].append(product)
        products.append((product, shape))
        return True

    for card in cards:
        add_package(card)

    for reading in sightings:
        brand = brand_of(reading.text)
        price = PRICE.fullmatch(reading.text) is not None
        high_confidence = qualifying_text(reading, brand_of)
        owners = [p for p, shape in products if owns_reading(shape, reading)] if not price else []
        if len(owners) == 1:
            owner = owners[0]
            if reading.conflict:
                conflicts.add(owner["id"])
            if high_confidence or (brand and reading.corroborated_logo and not reading.conflict
                                   and owner["origin"] == "package"
                                   and not ARTICLE.search(reading.text) and not MODEL.search(reading.text)):
                readings_by_product.setdefault(owner["id"], []).append(reading.text)
                continue
        if not owners and brand and len(report["products"]) < 200 and (
                high_confidence or (reading.corroborated_logo and not reading.conflict)):
            card = printed_card(gray, reading)
            logo_text = reading.text if high_confidence else brand
            if card and add_package(card, brand, logo_text):
                continue
        if (price and reading.confidence >= .5) or high_confidence or (
                brand and reading.corroborated_logo and not reading.conflict):
            unresolved.append({"id": f"area_{1+len(unresolved):03d}",
                               "kind": "price" if price else "brand" if brand else "marking",
                               "outline": normalized(box_polygon(reading.box)), "text": brand or reading.text})

    for product, _ in products:
        if product["id"] in conflicts:
            product.update(brand=None, source="ambiguous_ocr", ocr_lines=[])
        if product["source"] == "ambiguous_ocr":
            continue
        new_lines = readings_by_product.get(product["id"], [])
        if not new_lines:
            continue
        lines = list(dict.fromkeys(product["ocr_lines"] + new_lines))
        brands = {brand for line in lines if (brand := brand_of(line))}
        if product["source"] == "ocr_exact_alias" and product["brand"]:
            brands.add(product["brand"])
        if len(brands) > 1:
            product.update(brand=None, source="ambiguous_ocr", ocr_lines=[])
        else:
            if brands:
                product.update(brand=next(iter(brands)), source="ocr_exact_alias")
            product["ocr_lines"] = lines[:6]
    report["regions"] = sorted(unresolved, key=lambda row: row["kind"] == "price")[:60]
    report["regional_tiles"] = len(scan)
    return report


def analyze_regions(image, result, report, scratch, progress, brand_of, native=None, references=None):
    scratch.mkdir()
    tiles = scan_tiles(image.size, result["shelves"])
    report.update(evidence_version=3, regional_ocr="unavailable", regions=[], regional_tiles=0)
    for product in report["products"]:
        product["origin"] = "segment"
    cards = visible_cards(image, result["shelves"]) if len(report["products"]) < 4 else []
    rows = []
    backend = "unavailable"
    if native is not None:
        try:
            rows = read_native(image, tiles, scratch, native, progress)
            backend = "vision"
            details = detail_tiles(rows, image.size, brand_of, cards)
            if details:
                rows.extend(read_native(image, details, scratch, native, progress,
                                        detail=True, tile_offset=len(tiles)))
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            print(f"Native OCR pass interrupted ({type(error).__name__})", flush=True)
    if backend == "unavailable":
        try:
            rows = read_paddle(image, tiles, scratch, progress)
            backend = "paddle"
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            print(f"Regional OCR unavailable ({type(error).__name__})", flush=True)
    if backend != "unavailable":
        report.update(ocr_complete=True, regional_ocr=backend)
    add_region_evidence(report, image, tiles, rows if report["ocr_complete"] else [], brand_of, cards)
    visual_references(image, report, references)
    return report
