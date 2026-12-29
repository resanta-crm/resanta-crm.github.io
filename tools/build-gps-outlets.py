"""Rebuild the public shop directory from OSM. Run from the repo root, pass the Belarus PBF."""
import gzip
import json
import subprocess
import sys
from pathlib import Path
import osmium as osm

source = sys.argv[1]
directory = Path('assets/territory/shops.bin')
places = json.loads(gzip.decompress(directory.read_bytes()))[1]
rows = []


def row(obj, ref, y, x):
    if not (51.2 < y < 56.2 and 23.1 < x < 32.82):
        return
    t = obj.tags
    def first(*keys):
        return next((t.get(k)[:135] for k in keys if t.get(k)), '')
    tag = t.get('shop') or ('marketplace' if t.get('amenity') == 'marketplace' else '')
    if not tag or tag in ('vacant', 'closed', 'no') or t.get('disused') == 'yes':
        return
    name = first('name:ru', 'name', 'name:be')
    address = ' '.join(filter(None, [t.get('addr:city'),t.get('addr:street'),t.get('addr:housenumber')]))
    goods = ' · '.join(dict.fromkeys(filter(None,[first('products','product'),first('trade'),first('description:ru','description')])))
    rows.append([ref,round(y,6),round(x,6),name,tag,address[:130],first('opening_hours'),
                 first('contact:phone','phone'),first('website','contact:website'),first('ref:vatin','ref:unp'),
                 first('image'),first('brand'),goods[:260]])


for n in osm.FileProcessor(source,osm.osm.NODE).with_filter(osm.filter.KeyFilter('shop','amenity')):
    row(n,'n'+str(n.id),n.location.lat,n.location.lon)
ways = osm.FileProcessor(source).with_locations('sparse_mem_array').with_filter(osm.filter.EntityFilter(osm.osm.WAY))
for w in ways.with_filter(osm.filter.KeyFilter('shop','amenity')):
    if not w.tags.get('shop') and w.tags.get('amenity') != 'marketplace':
        continue
    pts = [(n.lat,n.lon) for n in w.nodes if n.location.valid()]
    if pts:
        row(w,'w'+str(w.id),*(sum(k)/len(k) for k in zip(*pts)))
# Browser and generator share one matching rule. Preserve the same OSM references across updates.
program = """
const {profile}=require('./assets/territory/outlet-profile.js')
const rows=JSON.parse(require('node:fs').readFileSync(0,'utf8'))
process.stdout.write(JSON.stringify(rows.filter(([,y,x,name,tag,,,,,,,brand,goods])=>profile({name,tag,brand,goods}).eligible)))
"""
filtered = json.loads(subprocess.run(['node','-e',program],input=json.dumps(rows),
                      capture_output=True,text=True,check=True).stdout)
for record in filtered:
    while record and not record[-1]:
        record.pop()
raw = json.dumps([filtered,places],ensure_ascii=False,separators=(',',':')).encode()
directory.write_bytes(gzip.compress(raw,8,mtime=0))
print(len(rows),'retail records examined,',len(filtered),'profile matches')
