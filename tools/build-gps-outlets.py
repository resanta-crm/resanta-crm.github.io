"""Rebuild the local POI directory from the Belarus PBF. Run from the repository root."""
import argparse
import gzip
import json
import subprocess
from pathlib import Path
from urllib.parse import urlparse

import osmium as osm

args = argparse.ArgumentParser(description=__doc__)
args.add_argument('pbf')
args.add_argument('--audit', type=Path, help='Write a local classification ledger for verification')
options = args.parse_args()
source = options.pbf
directory = Path('assets/territory/shops.bin')
places = json.loads(gzip.decompress(directory.read_bytes()))[1]
proofs = json.loads(Path('tools/gps-outlet-sources.json').read_text())
reader = osm.io.Reader(source)
snapshot = reader.header().get('osmosis_replication_timestamp')[:10]
reader.close()
rows = []
inactive = 0


def record(obj, ref, y, x):
    global inactive
    if not (51.2 < y < 56.2 and 23.1 < x < 32.82):
        return
    t = obj.tags

    def first(*keys):
        return next((t.get(k).strip()[:210] for k in keys if t.get(k)), '')

    tag = first('shop') or ('marketplace' if t.get('amenity') == 'marketplace' else '')
    if not tag:
        return
    if (tag in ('vacant', 'closed', 'no', 'empty', 'disused', 'abandoned', 'construction')
            or any(t.get(k) == 'yes' for k in ('disused', 'abandoned', 'demolished', 'construction'))
            or t.get('access') == 'private' or first('opening_hours').lower() in ('closed', 'off', '24/7 off')):
        inactive += 1
        return
    name = first('name:ru', 'name', 'name:be')
    address = ' '.join(filter(None, [first('addr:city:ru', 'addr:city'), first('addr:street:ru', 'addr:street'), first('addr:housenumber')]))
    goods = ' · '.join(dict.fromkeys(filter(None, [
        first('products:ru', 'products', 'product', 'goods:ru', 'goods'),
        first('trade'), first('description:ru', 'description', 'description:be')])))
    site = first('website', 'contact:website')
    number = first('contact:phone', 'phone')
    verified = None
    proof = proofs.get(ref)
    if proof:
        # Never reuse an earlier retailer's evidence after a premises or identity change.
        domain = urlparse(site.split(';')[0]).hostname or ''
        identity = (proof.get('domain') and domain.lower().removeprefix('www.') == proof['domain']) or (proof.get('osmAddress') and address == proof['osmAddress'])
        nearby = abs(y-proof['lat']) < .0004 and abs(x-proof['lng']) < .0006
        if name == proof['name'] and identity and nearby:
            verified = {k: proof[k] for k in ('goods', 'source', 'branch', 'date', 'address', 'legal') if proof.get(k)}
    rows.append([ref,round(y,6),round(x,6),name,tag,address[:130],first('opening_hours'),number,site,
                 first('ref:vatin','ref:unp'),first('image'),first('brand'),goods[:350],verified])


for n in osm.FileProcessor(source,osm.osm.NODE).with_filter(osm.filter.KeyFilter('shop','amenity')):
    record(n,'n'+str(n.id),n.location.lat,n.location.lon)
ways = osm.FileProcessor(source).with_locations('sparse_mem_array').with_filter(osm.filter.EntityFilter(osm.osm.WAY))
for w in ways.with_filter(osm.filter.KeyFilter('shop','amenity')):
    if not w.tags.get('shop') and w.tags.get('amenity') != 'marketplace':
        continue
    pts = [(n.lat,n.lon) for n in w.nodes if n.location.valid()]
    if pts:
        record(w,'w'+str(w.id),*(sum(k)/len(k) for k in zip(*pts)))

program = """
const fs=require('node:fs'),{profile}=require('./assets/territory/outlet-profile.js')
const rows=JSON.parse(fs.readFileSync(0,'utf8')), detail=[]
let match=0,review=0
const kept=rows.filter(([ref,y,x,name,tag,address,,,,,,brand,goods,verified])=>{
 const p=profile({name,tag,brand,goods,verified})
 const isMatch=!!name&&p.eligible,keep=isMatch||p.review||p.eligible
 if(isMatch)match++
 else if(keep)review++
 if(process.argv[1])detail.push([ref,name,tag,isMatch?'match':keep?'review':'out',p.reason,p.groups.map(g=>g[0]),y,x])
 return keep
})
if(process.argv[1])fs.writeFileSync(process.argv[1],JSON.stringify(detail))
process.stdout.write(JSON.stringify({kept,match,review}))
"""
command = ['node','-e',program]
if options.audit:
    command.append(str(options.audit))
result = json.loads(subprocess.run(command,input=json.dumps(rows),capture_output=True,text=True,check=True).stdout)
for row in result['kept']:
    while row and not row[-1]:
        row.pop()
stats = {'snapshot': snapshot,'examined':len(rows),'inactive':inactive,'matches':result['match'],'review':result['review']}
raw = json.dumps([result['kept'],places,stats],ensure_ascii=False,separators=(',',':')).encode()
out = directory.with_suffix('.tmp')
out.write_bytes(gzip.compress(raw,8,mtime=0))
out.replace(directory)
print(json.dumps(stats),flush=True)
