/* Offline roads. Coordinates never leave the worker. Source and licence in assets/territory/NOTICE.txt */
'use strict'
const cache = new Map()
const distance = (a,b) => Math.hypot((a[0]-b[0])*111195,(a[1]-b[1])*111195*Math.cos((a[0]+b[0])*Math.PI/360))
const key = (x,y) => y*4000000+x
const pos = id => [Math.floor(id/4000000)/1e5,id%4000000/1e5]

async function tile(name){
  if(cache.has(name))return cache.get(name)
  const response=await fetch('./'+name+'.bin')
  if(!response.ok)throw Error('Карта временно недоступна')
  const bytes=new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  cache.set(name,bytes)
  return bytes
}
function readEdges(bytes,visit){
  let x=0,y=0,i=0
  function delta(){
    let n=0,shift=0,b
    do{
      if(i>=bytes.length||shift>28)throw Error('Ошибка карты')
      b=bytes[i++];n|=(b&127)<<shift;shift+=7
    }while(b&128)
    return (n>>>1)^-(n&1)
  }
  while(i<bytes.length){
    const tag=bytes[i++]
    if(!tag){x+=delta();y+=delta();continue}
    const u=x+delta(),v=y+delta()
    visit(x,y,u,v,tag)
    x=u;y=v
  }
}
function unpack(bytes,graph){
  readEdges(bytes,(x,y,u,v,tag)=>{
    const a=key(x,y),b=key(u,v)
    const metres=distance([y/1e5,x/1e5],[v/1e5,u/1e5]),speed=tag%55
    if(!speed)throw Error('Некорректная скорость')
    if(!graph.has(a))graph.set(a,[])
    if(!graph.has(b))graph.set(b,[])
    const seconds=metres*3.6/speed
    if(tag>=55)graph.get(a).push(b,seconds,metres)
    if(tag<110)graph.get(b).push(a,seconds,metres)
  })
}
function snap(point,graph){
  let best=null,access=350
  for(const node of graph.keys()){
    if(Math.abs(Math.floor(node/4000000)-point[0]*1e5)>320)continue
    const d=distance(point,pos(node))
    if(d<access){best=node;access=d}
  }
  if(!best)throw Error('Дорога дальше 350 м. Уточните въезд к точке.')
  return {node:best,access}
}
function search(graph,from,targets){
  const heap=[],cost=new Map([[from,0]]),path=new Map(),remaining=new Set(targets)
  function add(id,t){
    let i=heap.length
    while(i&&heap[(i-1)>>1][1]>t){heap[i]=heap[(i-1)>>1];i=(i-1)>>1}
    heap[i]=[id,t]
  }
  add(from,0)
  while(heap.length&&remaining.size){
    const [u,t]=heap[0],end=heap.pop()
    if(heap.length){
      let i=0
      while(i*2+1<heap.length){
        let j=i*2+1
        if(j+1<heap.length&&heap[j+1][1]<heap[j][1])j++
        if(end[1]<=heap[j][1])break
        heap[i]=heap[j];i=j
      }
      heap[i]=end
    }
    if(t!==cost.get(u))continue
    remaining.delete(u)
    const edges=graph.get(u)
    for(let i=0;i<edges.length;i+=3){
      const v=edges[i],next=t+edges[i+1]
      if(cost.has(v)&&cost.get(v)<=next)continue
      cost.set(v,next);path.set(v,[u,edges[i+2]]);add(v,next)
    }
  }
  return (a,b)=>{
    if(!cost.has(b.node))return null
    let id=b.node,metres=0,line=[pos(id)]
    while(id!==from){
      const [prev,len]=path.get(id)
      metres+=len;id=prev;line.push(pos(id))
    }
    const walk=a.access+b.access
    return {km:metres/1000,min:Math.ceil(cost.get(b.node)/60+walk/60)+(metres>20?4:0),line:line.reverse()}
  }
}
let graph,box
const routes=new Map()
async function network(points){
  const xs=points.map(p=>p[1]),ys=points.map(p=>p[0])
  const area=[Math.floor(Math.min(...xs)-.32),Math.floor(Math.min(...ys)-.2),Math.floor(Math.max(...xs)+.32),Math.floor(Math.max(...ys)+.2)]
  if(!graph||String(area)!==box){
    graph=null;box='';routes.clear()
    const grid=await fetch('./grid.json').then(r=>r.json())
    const tiles=Object.keys(grid).filter(k=>{const [x,y]=k.split('-').map(Number);return x>=area[0]&&x<=area[2]&&y>=area[1]&&y<=area[3]})
    if(!tiles.length||tiles.reduce((v,k)=>v+grid[k],0)>3400000)throw Error('Слишком большая область или нет карты. Проверьте координаты.')
    const next=new Map()
    for(const k of tiles)unpack(await tile(k),next)
    graph=next;box=String(area)
  }
  const stops=points.map(p=>snap(p,graph))
  return stops.map(a=>{
    const ref=b=>a.node+','+a.access+':'+b.node+','+b.access
    const missing=stops.filter(b=>a!==b&&!routes.has(ref(b)))
    if(missing.length){
      const route=search(graph,a.node,missing.map(b=>b.node))
      for(const b of missing)routes.set(ref(b),route(a,b))
    }
    const row=stops.map(b=>a===b?{km:0,min:0,line:[]}:routes.get(ref(b)))
    while(routes.size>4500)routes.delete(routes.keys().next().value)
    return row
  })
}
function evaluate(order,arcs,stops,c){
  let t=c.start,km=0,drive=0,wait=0,late=0,penalty=0,prev=null
  const legs=[],eta=[]
  let startLeg=null
  if(c.approach){
    const first=c.approach[order[0]]
    if(!first)return null
    const driveIn=Math.ceil(first.min*(1+c.reserve/100))
    startLeg={drive:driveIn,km:first.km,line:first.publicLine||[]};drive+=driveIn;km+=first.km;t+=driveIn
  }
  for(const i of order){
    const p=stops[i]
    if(prev!=null){
      const a=arcs[prev][i]
      if(!a)return null
      const time=Math.ceil(a.min*(1+c.reserve/100))
      drive+=time;km+=a.km;t+=time;legs.push(a)
    }
    wait+=Math.max(0,p.open-t);t=Math.max(t,p.open)
    eta.push(t)
    penalty+=p.priority*(t-c.start)
    t+=p.stay;late+=Math.max(t-p.close,0)
    prev=i
  }
  const over=Math.max(t-c.end,0)
  return {order,km,drive,wait,finish:t,late,over,eta,legs,startLeg,originUnavailable:!!c.originUnavailable,cost:[late+over,t,drive,km,penalty]}
}
function better(x,y){
  if(!x)return false
  if(!y)return true
  const i=x.cost.findIndex((v,k)=>v!==y.cost[k])
  return i>=0&&x.cost[i]<y.cost[i]
}
function solve(stops,arcs,config){
  const sequence=stops.map((_,i)=>i),calc=list=>evaluate(list,arcs,stops,config)
  const original=calc(sequence)
  if(!original)throw Error('Нет связного пути по открытым дорогам. Сверьте адреса.')
  let best=original
  const free=sequence.filter(i=>(config.openEnds||i>0&&i<sequence.length-1)&&!stops[i].fixed)
  function check(list){const test=calc(list);if(better(test,best))best=test}
  if(free.length<=7){
    const list=sequence.slice()
    function step(i,left){
      if(!left.length){check(list.slice());return}
      for(const k of left){list[free[i]]=k;step(i+1,left.filter(j=>k!==j))}
    }
    step(0,free)
  }else{
    // Bounded local search for long days. Keep fixed positions and every obligation.
    for(let pass=0;pass<15;pass++){
      const before=best
      for(const a of free)for(const b of free){
        if(a===b)continue
        const part=free.map(i=>before.order[i]),trial=before.order.slice()
        part.splice(free.indexOf(b),0,...part.splice(free.indexOf(a),1))
        free.forEach((v,j)=>trial[v]=part[j])
        check(trial)
        if(a<b){
          const rev=free.slice(free.indexOf(a),free.indexOf(b)+1)
          rev.forEach((v,j)=>trial[v]=before.order[rev[rev.length-1-j]])
          check(trial)
        }
      }
      if(best===before)break
    }
  }
  return {original,best,exact:free.length<=7}
}
function insert(stops,arcs,config,order){
  let best=null
  const lastDone=order.reduce((last,k,i)=>stops[k].done?i:last,-1)
  for(let i=Math.max(1,lastDone+1);i<(order.length===1?2:order.length);i++){
    const list=order.slice();list.splice(i,0,stops.length-1)
    const test=evaluate(list,arcs,stops,config)
    if(better(test,best))best=test
  }
  return best
}
if(typeof module!=='undefined')module.exports={solve,evaluate,insert,unpack,search,snap,readEdges}
else self.onmessage=async({data})=>{
  try{
    const {stops,config,order}=data
    if(data.knownLegs){
      const legs=[]
      let missing=0
      for(let i=1;i<stops.length;i++){
        const a=stops[i-1].xy,b=stops[i].xy
        if(!a||!b){missing++;continue}
        try{
          const arcs=await network([a,b]),leg=arcs[0][1]
          if(leg)legs.push(leg);else missing++
        }catch{missing++}
      }
      self.postMessage({legs,partial:missing>0});return
    }
    const points=stops.map(p=>p.xy)
    let arcs
    if(config.origin){
      try{
        const networkWithStart=await network([...points,config.origin])
        const approach=networkWithStart[points.length].slice(0,points.length)
        if(approach.every(Boolean)){
          config.approach=approach.map(leg=>{
            const leave=leg.line.findIndex(p=>distance(p,config.origin)>200)
            return {min:leg.min,km:leg.km,publicLine:leave>=0?leg.line.slice(leave):[]}
          });arcs=networkWithStart
        }
        else config.originUnavailable=true
      }catch{config.originUnavailable=true}
    }
    arcs ||=await network(points)
    if(order){self.postMessage({extra:insert(stops,arcs,config,order)});return}
    const result=solve(stops,arcs,config)
    if(data.preference){
      const chosen=evaluate(data.preference,arcs,stops,config)
      if(!chosen)throw Error('Для выбранного порядка нет связной дороги.')
      result.best=chosen
    }
    self.postMessage(result)
  }catch(e){self.postMessage({error:e.message})}
}
