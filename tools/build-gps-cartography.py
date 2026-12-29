"""Build the GPS day card's public cartography from a local Belarus OSM PBF.

Usage: python3 tools/build-gps-cartography.py belarus.osm.pbf assets/territory/carto
Requires pyosmium. Coordinates in the packs are longitude, latitude in 1e-5 degrees.
"""
import gzip
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import osmium as osm

source, destination = sys.argv[1:]
out = Path(destination)
out.mkdir(parents=True, exist_ok=True)
places = []
packs = defaultdict(lambda: [[], []])
seen = set()
ranks = {'city': 7, 'town': 9, 'suburb': 12, 'village': 12, 'hamlet': 14,
         'quarter': 14, 'neighbourhood': 14}
road_zoom = {'motorway': 9, 'trunk': 9, 'primary': 11, 'secondary': 12,
             'tertiary': 13, 'residential': 15, 'living_street': 16,
             'unclassified': 15, 'service': 17, 'pedestrian': 15}


def write(name, data):
    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
    (out / (name + '.bin')).write_bytes(gzip.compress(raw, 8, mtime=0))


def name(tags):
    return tags.get('name:ru') or tags.get('name') or tags.get('name:be') or ''


for node in osm.FileProcessor(source, osm.osm.NODE).with_filter(osm.filter.KeyFilter('place')):
    kind = node.tags.get('place')
    title = name(node.tags)
    if kind in ranks and title:
        pop = (node.tags.get('population') or '').replace(' ', '')
        places.append([round(node.location.lon * 100000), round(node.location.lat * 100000),
                       title, ranks[kind], int(pop) if pop.isdecimal() else 0])
places.sort(key=lambda p: (p[3], -p[4], p[2]))
write('places', places)


def simplify(points, tolerance):
    # Douglas–Peucker in local longitude/latitude units.
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        x, y = points[a]
        dx, dy = points[b][0] - x, points[b][1] - y
        length = dx * dx + dy * dy
        best, split = tolerance * tolerance, None
        for i in range(a + 1, b):
            u, v = points[i][0] - x, points[i][1] - y
            t = max(0, min(1, (u * dx + v * dy) / length)) if length else 0
            error = (u - t * dx) ** 2 + (v - t * dy) ** 2
            if error > best:
                best, split = error, i
        if split is not None:
            keep.add(split)
            stack.extend(((a, split), (split, b)))
    return [points[i] for i in sorted(keep)]


keys = ('highway', 'waterway', 'natural', 'leisure', 'landuse', 'railway', 'building')
ways = osm.FileProcessor(source).with_locations('sparse_mem_array')
ways = ways.with_filter(osm.filter.EntityFilter(osm.osm.WAY)).with_filter(osm.filter.KeyFilter(*keys))
for way in ways:
    t, nodes = way.tags, way.nodes
    if len(nodes) < 2:
        continue
    h, river = t.get('highway'), t.get('waterway')
    title = name(t)
    ref = t.get('ref', '').split(';')[0]
    road = h in road_zoom and (title or ref)
    rail = t.get('railway') == 'rail' and not t.get('service')
    building = t.get('building') in ('retail', 'commercial', 'industrial', 'school',
                                     'hospital', 'apartments', 'supermarket', 'train_station')
    closed = nodes[0].ref == nodes[-1].ref
    kind = None
    if river in ('river', 'canal'):
        kind = 'r'
    elif closed and (t.get('natural') == 'water' or river == 'riverbank'):
        kind = 'w'
    elif closed and (t.get('leisure') in ('park', 'garden') or
                     (title and t.get('landuse') in ('forest', 'recreation_ground'))):
        kind = 'p'
    elif rail:
        kind = 't'
    elif building and closed:
        kind = 'b'
    if not (road or kind):
        continue
    pts = [(round(n.lon * 100000), round(n.lat * 100000)) for n in nodes if n.location.valid()]
    if len(pts) < 2:
        continue
    if road or (river == 'river' and title):
        label = (ref if h in ('trunk', 'motorway') else title or ref) if road else title
        z = road_zoom[h] if road else 12
        if road and ref and not title:
            z = max(z, 10)
        spacing = 380 if z >= 14 else 1000
        # Anchor names on actual segments; re-use long intercity names across viewports.
        for a, b in zip(pts, pts[1:]):
            x, y = (a[0]+b[0])//2, (a[1]+b[1])//2
            key = (label, x//spacing, y//(spacing//2))
            if key in seen or a == b:
                continue
            seen.add(key)
            angle = round(math.degrees(math.atan2(a[1]-b[1], (b[0]-a[0])*0.59)))
            if angle > 90:
                angle -= 180
            if angle < -90:
                angle += 180
            packs[(x//100000, y//100000)][0].append(
                [x, y, label, z, angle, 'r' if not road else 's' if label == ref else 'n'])
    if not kind:
        continue
    xs, ys = zip(*pts)
    left, right, bottom, top = min(xs), max(xs), min(ys), max(ys)
    extent = (right-left)*(top-bottom)
    if kind in ('w', 'p') and extent < 500 or kind == 'b' and extent < 2400:
        continue
    pts = simplify(pts, 2 if kind == 'b' else 5)
    if len(pts) < (4 if closed else 2):
        continue
    zoom = 16 if kind == 'b' else 12 if kind == 't' else 10 if kind == 'r' else (
        8 if extent > 4000000 else 11 if extent > 100000 else 14)
    geom = [kind, zoom, [n for xy in pts for n in xy]]
    for x in range(left//100000, right//100000+1):
        for y in range(bottom//100000, top//100000+1):
            packs[(x, y)][1].append(geom)

for (x, y), pack in sorted(packs.items()):
    write(f'{x}-{y}', pack)
(out / 'index.json').write_text(json.dumps(sorted(f'{x}-{y}' for x, y in packs)))
print(len(places), 'places,', sum(len(p[0]) for p in packs.values()), 'street/river labels,',
      sum(len(p[1]) for p in packs.values()), 'context shapes,', len(packs), 'packs', flush=True)
# Compact national overview. A zoomed-out phone never decodes every detailed road tile.
overview = []
for way in (osm.FileProcessor(source).with_locations('sparse_mem_array')
            .with_filter(osm.filter.EntityFilter(osm.osm.WAY))
            .with_filter(osm.filter.KeyFilter('highway', 'waterway', 'natural'))):
    h = way.tags.get('highway')
    river = way.tags.get('waterway') == 'river'
    water = way.tags.get('natural') == 'water' and way.nodes[0].ref == way.nodes[-1].ref
    if h not in ('motorway', 'trunk', 'primary', 'secondary') and not (river or water):
        continue
    pts = [(round(n.lon*100000), round(n.lat*100000)) for n in way.nodes if n.location.valid()]
    if len(pts) < 2:
        continue
    if water:
        xs, ys = zip(*pts)
        if (max(xs)-min(xs))*(max(ys)-min(ys)) < 1000000:
            continue
    pts = simplify(pts, 30)
    if water and len(pts) < 4:
        continue
    kind = 'r' if river else 'w' if water else 'h' if h in ('trunk', 'motorway') else 'm'
    overview.append([kind, 9 if h == 'secondary' else 7, [n for p in pts for n in p]])
write('overview', overview)
# Keep regional road shields available without loading urban detail at overview scales.
shields = []
cells = set()
for file in sorted(out.glob('[0-9]*-[0-9]*.bin')):
    labels, _ = json.loads(gzip.decompress(file.read_bytes()))
    for x, y, title, zoom, angle, kind in labels:
        if kind != 's' or zoom > 12:
            continue
        key = (title, x//8000, y//5000)
        if key in cells:
            continue
        cells.add(key)
        shields.append([x, y, title, max(9,zoom-2), angle, kind])
write('shields', shields)
