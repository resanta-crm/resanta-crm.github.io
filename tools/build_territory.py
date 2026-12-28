import osmium as o,json,struct,re,math
from collections import Counter
import gzip
import sys
src=sys.argv[1]
speeds={'primary':38,'secondary':34,'tertiary':30,'unclassified':25,'residential':22,'living_street':12,'service':14,'trunk':46,'primary_link':26,'secondary_link':24,'tertiary_link':22,'trunk_link':30,'motorway':51,'motorway_link':28}
f=open('road-input','wb')
poi=[];pop=[]
def inside(y,x):return 51.2<y<56.2 and 23.1<x<32.82
def record(obj,id,y,x):
 if not inside(y,x):return
 t=obj.tags;name=t.get('name')or t.get('name:ru')or t.get('name:be')or''
 if t.get('place')in ('city','town','village','hamlet','suburb')and name:
  pop.append([name,round(y,5),round(x,5),t.get('population','')])
 tag=t.get('shop') or t.get('craft') or t.get('amenity','')
 if tag not in 'hardware electrical electrical_goods household household_goods building_materials houseware doityourself trade tools garden_centre garden_center garden_machinery outdoor power_tools construction garden_furniture appliances bathroom_furnishing heating lighting marketplace mall department_store power_equipment farm agrarian country_store building_supplies electronics'.split() and not re.search(r'строй|будаўн|гаспадар|тэхнік|хозтов|электротов|садов|креп[её]ж|сварк|сантех|агро|генератор|насос|ресанта|вихр|дачник|павильон|инструмент|рынак|электрик',name,re.I):return
 if tag in ('musical_instrument','restaurant','cafe','hairdresser','bank'):return
 address=' '.join(filter(None,[t.get('addr:city'),t.get('addr:street'),t.get('addr:housenumber')]))
 def get(*keys):
  return next((t.get(k)[:135]for k in keys if t.get(k)),'')
 row=[id,round(y,6),round(x,6),name[:95],tag,address[:130],get('opening_hours'),get('contact:phone','phone'),get('website','contact:website'),get('ref:vatin','ref:unp'),get('image'),get('brand'),get('description','products')]
 while not row[-1]:row.pop()
 poi.append(row)
for n in o.FileProcessor(src,o.osm.NODE).with_filter(o.filter.KeyFilter('shop','craft','amenity','place')):
 record(n,'n'+str(n.id),n.location.lat,n.location.lon)
print(len(poi),len(pop),flush=True)
for w in o.FileProcessor(src).with_locations('sparse_mem_array').with_filter(o.filter.EntityFilter(o.osm.WAY)).with_filter(o.filter.KeyFilter('shop','amenity','highway','craft')):
 ns=w.nodes;t=w.tags
 if len(ns)<2 or not ns[0].location.valid():continue
 if 'shop'in t or t.get('amenity')=='marketplace'or 'craft'in t:
  ps=[(n.lat,n.lon)for n in ns if n.location.valid()]
  record(w,'w'+str(w.id),*(sum(q)/len(q)for q in zip(*ps)))
 h=t.get('highway')
 if h not in speeds or t.get('area')=='yes' or t.get('construction'):continue
 if any(t.get(k)in ('no','private','customers','delivery','forestry','agricultural')for k in ('motor_vehicle','access','motorcar','vehicle')):continue
 speed=speeds[h];mx=t.get('maxspeed','')
 if mx.isdigit():speed=min(speed,int(mx))
 if speed<1:continue
 one=t.get('oneway')or ('yes'if t.get('junction')=='roundabout'else 'no')
 d=-1 if one=='-1'else 1 if one in ('yes','true','1')else 0
 prev=None
 for n in ns:
  if not n.location.valid():prev=None;continue
  pt=(round(n.lon*1e5),round(n.lat*1e5))
  if prev and pt!=prev:f.write(struct.pack('<IIIIbB',*prev,*pt,d,speed))
  prev=pt
f.close()
print('POI',len(poi),flush=True)
json.dump([poi,pop],open('shops.json','w'),ensure_ascii=False,separators=(',',':'))

import struct,os,gzip,collections,json
from pathlib import Path
files=collections.defaultdict(bytearray)
last=collections.defaultdict(lambda:(0,0))
dst=Path('assets/territory')
dst.mkdir(exist_ok=True)
def put(buf,x):
 n=x*2 if x>=0 else -2*x-1
 while n>=128:buf.append((n&127)|128);n>>=7
 buf.append(n)
for x,y,u,v,d,k in struct.iter_unpack('<IIIIbB',open('road-input','rb').read()):
 if not(2230000<x<3330000 and 5100000<y<5650000):continue
 key=str(x//100000)+'-'+str(y//100000)
 b=files[key];a,h=last[key]
 if (x,y)!=(a,h):
  b.append(0);put(b,x-a);put(b,y-h)
 b.append(k+55*(d+1));put(b,u-x);put(b,v-y)
 last[key]=u,v
index={}
for tag,b in files.items():
 compressed=gzip.compress(bytes(b),compresslevel=7,mtime=0)
 (dst/(tag+'.bin')).write_bytes(compressed)
 index[tag]=len(compressed)
print(len(index),sum(index.values()),max(index.values()))
json.dump(index,open(dst/'grid.json','w'))
with open(dst/'shops.bin','wb')as f:f.write(gzip.compress(open('shops.json','rb').read(),mtime=0))

import osmium as o,math,collections,json,gzip
cells=collections.Counter()
for w in o.FileProcessor(src).with_locations('sparse_mem_array').with_filter(o.filter.EntityFilter(o.osm.WAY)).with_filter(o.filter.KeyFilter('building')):
 t=w.tags;kind=t.get('building')
 if kind not in ('residential','house','detached','semidetached_house','terrace','apartments','dormitory')or len(w.nodes)<4 or not w.nodes[0].location.valid():continue
 n=w.nodes[0]
 if not (51<n.lat<57 and 23<n.lon<33):continue
 try:
  coords=[((q.lon-n.lon)*111195*math.cos(n.lat*math.pi/180),(q.lat-n.lat)*111195)for q in w.nodes]
  space=abs(sum(x*v-y*u for (x,y),(u,v)in zip(coords,coords[1:])))/2
  lev=t.get('building:levels','')
  floors=min(int(lev),30)if lev.isdigit()else (4 if kind=='apartments'else 1)
  cells[round(n.lat*200),round(n.lon*125)]+=int(min(space,5500)*floors)
 except (ValueError,RuntimeError):continue
print(len(cells))
open('assets/territory/homes.bin','wb').write(gzip.compress(json.dumps([[y/200,x/125,w]for (y,x),w in sorted(cells.items())if w>0],separators=(',',':')).encode(),mtime=0))

