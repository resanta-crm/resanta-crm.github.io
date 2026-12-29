/* Only public, same-origin map packs are read. The viewport stays in this worker. */
'use strict'
importScripts('./roads.js?v=3')
const indexUrl=fetch('./grid.json').then(r=>r.json())
const degreeTiles=new Map(),packs=new Map()
async function unpackJSON(file){
  const res=await fetch('./carto/'+file)
  if(!res.ok)throw Error('Карта недоступна')
  return new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).json()
}
const cartoIndex=fetch('./carto/index.json').then(r=>r.json())
let places,overview,shields
function keep(map,key,value,limit){map.set(key,value);if(map.size>limit)map.delete(map.keys().next().value);return value}
function bounds(flat){
  let west=Infinity,east=-Infinity,north=-Infinity,south=Infinity
  for(let i=0;i<flat.length;i+=2){
    west=Math.min(west,flat[i]);east=Math.max(east,flat[i])
    south=Math.min(south,flat[i+1]);north=Math.max(north,flat[i+1])
  }
  return [west/1e5,south/1e5,east/1e5,north/1e5]
}
const shapes=rows=>rows.map(([kind,zoom,flat])=>({kind,zoom,flat,box:bounds(flat)}))
function pack(key){
  return packs.get(key)||keep(packs,key,unpackJSON(key+'.bin').then(([names,paths])=>({names,paths:shapes(paths)})).catch(e=>{packs.delete(key);throw e}),6)
}
function loadDegree(name){
  if(degreeTiles.has(name))return degreeTiles.get(name)
  const pending=tile(name).then(bytes=>{
    const cells=new Map()
    readEdges(bytes,(x,y,u,v,tag)=>{
      const edge=[x/1e5,y/1e5,u/1e5,v/1e5,tag%55]
      for(let j=Math.floor(Math.min(y,v)/5000);j<=Math.floor(Math.max(y,v)/5000);j++){
        for(let i=Math.floor(Math.min(x,u)/5000);i<=Math.floor(Math.max(x,u)/5000);i++){
          const k=i+','+j
          if(!cells.has(k))cells.set(k,[])
          cells.get(k).push(edge)
        }
      }
    })
    cache.delete(name)
    return cells
  }).catch(e=>{degreeTiles.delete(name);throw e})
  return keep(degreeTiles,name,pending,6)
}
const intersects=(a,v)=>a[0]<=v.east&&a[2]>=v.west&&a[1]<=v.north&&a[3]>=v.south
const degrees=(keys,v)=>keys.filter(key=>{
  const [x,y]=key.split('-').map(Number)
  return intersects([x,y,x+1,y+1],v)
})
const inView=(p,v)=>p[0]>=v.west*1e5&&p[0]<=v.east*1e5&&p[1]>=v.south*1e5&&p[1]<=v.north*1e5
async function names(v){
  const all=await (places ||=unpackJSON('places.bin').catch(e=>{places=null;throw e}))
  const local=all.filter(p=>p[3]<=v.zoom&&inView(p,v))
  const names=[]
  const midX=(v.east+v.west)*50000,midY=(v.south+v.north)*50000
  let nearest=null,best=Infinity
  if(v.zoom>=9)for(const p of all){
    if(p[3]>12||p[3]===12&&!p[4])continue
    const d=Math.hypot((p[0]-midX)*.66,(p[1]-midY)*1.112)
    if(d<best){best=d;nearest=p}
  }
  if(v.zoom===9||v.zoom===10){
    const refs=await(shields ||=unpackJSON('shields.bin').catch(e=>{shields=null;throw e}))
    for(const n of refs)if(n[3]<=v.zoom&&inView(n,v))names.push(n)
  }
  if(v.zoom>=11)for(const key of degrees(await cartoIndex,v)){
    for(const n of (await pack(key)).names)if(n[3]<=v.zoom&&inView(n,v))names.push(n)
  }
  names.sort((a,b)=>a[3]-b[3]||a[2].length-b[2].length)
  return {places:local,names,nearby:nearest&&best<=35000?nearest[2]:null}
}
async function tileData(v){
  const {west,east,south,north,zoom}=v,paths=[]
  if(zoom<=10){
    const national=await(overview ||=unpackJSON('overview.bin').then(shapes).catch(e=>{overview=null;throw e}))
    for(const p of national)if(p.zoom<=zoom&&intersects(p.box,v))paths.push([p.kind,p.flat])
    return {paths,edges:new Float32Array()}
  }
  for(const key of degrees(await cartoIndex,v)){
    for(const p of (await pack(key)).paths)if(p.zoom<=zoom&&intersects(p.box,v))paths.push([p.kind,p.flat])
  }
  const minSpeed=zoom<13?22:0,edges=new Set()
  for(const name of degrees(Object.keys(await indexUrl),{west:west-.01,east:east+.01,south:south-.01,north:north+.01})){
    const cells=await loadDegree(name)
    for(let j=Math.floor(south*20);j<=Math.floor(north*20);j++)
      for(let i=Math.floor(west*20);i<=Math.floor(east*20);i++)
        for(const edge of cells.get(i+','+j)||[]){
          const [x,y,u,v,speed]=edge
          if(speed>=minSpeed&&Math.max(x,u)>=west&&Math.min(x,u)<=east&&Math.max(y,v)>=south&&Math.min(y,v)<=north)edges.add(edge)
        }
  }
  const buffer=new Float32Array(edges.size*5)
  let offset=0
  for(const edge of edges){buffer.set(edge,offset);offset+=5}
  return {paths,edges:buffer}
}
self.onmessage=async({data:v})=>{
  try{
    if(v.names){self.postMessage({id:v.id,labels:await names(v)});return}
    const data=await tileData(v)
    self.postMessage({id:v.id,...data},[data.edges.buffer])
  }catch{self.postMessage({id:v.id,error:true})}
}
