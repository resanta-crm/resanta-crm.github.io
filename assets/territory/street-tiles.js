/* Draw the CRM's own road extract. Tile requests carry only static file names. */
'use strict'
importScripts('./roads.js?v=3')
const indexUrl=fetch('./grid.json').then(r=>r.json())
const degreeTiles=new Map()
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
    return cells
  }).catch(e=>{degreeTiles.delete(name);throw e})
  degreeTiles.set(name,pending)
  if(degreeTiles.size>8){const oldest=degreeTiles.keys().next().value;degreeTiles.delete(oldest);cache.delete(oldest)}
  return pending
}
self.onmessage=async({data:{id,west,east,south,north,zoom}})=>{
  try{
    const index=await indexUrl
    const names=Object.keys(index).filter(k=>{const [x,y]=k.split('-').map(Number);return x<=east+.01&&x+1>=west-.01&&y<=north+.01&&y+1>=south-.01})
    const minSpeed=zoom<9?38:zoom<11?30:zoom<13?22:0
    const edges=new Set()
    for(const name of names){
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
    self.postMessage({id,edges:buffer},[buffer.buffer])
  }catch{self.postMessage({id,error:true})}
}
