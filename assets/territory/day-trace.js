/* Compare measured fixes with the road geometry of the saved visit order. */
(function(root){
'use strict'
const metres=(a,b)=>Math.hypot((a[0]-b[0])*111195,(a[1]-b[1])*111195*Math.cos((a[0]+b[0])*Math.PI/360))
function observations(rows){
  const runs=[],points=[]
  let run=[],previous=null,breaks=0
  function cut(){if(run.length)runs.push(run);run=[];previous=null}
  for(const row of rows||[]){
    const scoped=Array.isArray(row)
    if(!row||(!scoped&&(row.valid===false||row.is_mock||row.time_repaired||row.accuracy==null||row.accuracy<0||row.accuracy>50))){
      if(run.length){breaks++;cut()}
      continue
    }
    const p=scoped?row.slice(0,3):[row.lat,row.lng,Date.parse(row.t||row.recorded_at)/1000]
    if(!p.every(Number.isFinite)||p.length!==3||Math.abs(p[0])>85||Math.abs(p[1])>180){if(run.length){breaks++;cut()}continue}
    const elapsed=previous?p[2]-previous[2]:0
    if(previous&&elapsed===0&&metres(previous,p)<8)continue
    if(previous&&(elapsed<=0||elapsed>90||metres(previous,p)>elapsed*42)){breaks++;cut()}
    run.push(p);points.push(p);previous=p
  }
  cut()
  return {runs,points,breaks}
}
function separation(p,a,b){
  const dx=111195*Math.cos(p[0]*Math.PI/180),dy=111195
  const x=(a[1]-p[1])*dx,y=(a[0]-p[0])*dy,u=(b[1]-a[1])*dx,v=(b[0]-a[0])*dy
  const t=Math.max(0,Math.min(1,-(x*u+y*v)/(u*u+v*v||1)))
  return Math.hypot(x+t*u,y+t*v)
}
function deviations(trace,legs){
  // A grid avoids a full route scan per fix. Every segment is indexed across its bounds.
  const cells=new Map(),edges=[],cell=.02
  for(const leg of legs||[]){
    const line=leg.line||[]
    for(let i=1;i<line.length;i++){
      const a=line[i-1],b=line[i],edge=[a,b]
      for(let y=Math.floor(Math.min(a[0],b[0])/cell);y<=Math.floor(Math.max(a[0],b[0])/cell);y++){
        for(let x=Math.floor(Math.min(a[1],b[1])/cell);x<=Math.floor(Math.max(a[1],b[1])/cell);x++){
          const key=x+','+y
          if(!cells.has(key))cells.set(key,[])
          cells.get(key).push(edge)
        }
      }
      edges.push(edge)
    }
  }
  if(!edges.length)return null
  const result=[]
  for(const run of trace.runs){
    let series=[],peak=0
    function finish(){
      if(series.length>=2&&series.at(-1)[2]-series[0][2]>=45)result.push({points:series,start:series[0][2],end:series.at(-1)[2],peak})
      series=[];peak=0
    }
    for(const p of run){
      const x=Math.floor(p[1]/cell),y=Math.floor(p[0]/cell)
      let best=Infinity
      for(let j=y-1;j<=y+1;j++)for(let i=x-1;i<=x+1;i++){
        for(const [a,b] of cells.get(i+','+j)||[]){best=Math.min(best,separation(p,a,b));if(best<=250)break}
      }
      // The nearest excluded grid cell is over 1 km away throughout Belarus.
      // Report a conservative lower bound beyond that radius, including 50 m GPS uncertainty.
      const lower=Math.max(0,Math.min(best,1000)-50)
      if(lower<=200){finish();continue}
      series.push(p);peak=Math.max(peak,lower)
    }
    finish()
  }
  return result
}
const api={observations,deviations,metres}
if(typeof module!=='undefined'&&module.exports)module.exports=api
else root.crmDayTrace=api
})(typeof window==='undefined'?globalThis:window)
