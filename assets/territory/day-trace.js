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
// Compare only consecutive, timed stops reached in plan order in one uninterrupted run.
function mileage(track,stops,road){
  const legs=road?.legs||[],runs=track.runs;
  const total=runs.reduce((sum,run)=>sum+run.reduce((m,p,i)=>i?m+metres(run[i-1],p):0,0),0);
  const pairs=[];
  if(!road?.partial&&legs.length===stops.length-1){
    for(let i=0;i<legs.length;i++){
      const a=stops[i],b=stops[i+1],leg=legs[i];
      if(!a.xy||!b.xy||!Number.isFinite(leg?.km)||leg.km<=0)continue;
      if(![a.start,a.end,b.start].every(Number.isFinite)||a.start>=a.end||a.end>=b.start)continue;
      if(stops.some(s=>s.start>a.end&&s.start<b.start))continue;
      const run=runs.find(r=>r[0][2]<=a.end&&r.at(-1)[2]>=b.start);
      if(!run)continue;
      const part=run.filter(p=>p[2]>=a.end&&p[2]<=b.start);
      if(part.length<2||part[0][2]-a.end>30||b.start-part.at(-1)[2]>30||
        metres(part[0],a.xy)>100||metres(part.at(-1),b.xy)>100)continue;
      const km=part.reduce((sum,p,j)=>j?sum+metres(part[j-1],p)/1000:0,0);
      pairs.push({from:i+1,to:i+2,km,plan:leg.km,start:a.end,end:b.start});
    }
  }
  return {km:total/1000,pairs};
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
// Review continuous stationary samples only. A gap cannot establish time spent at a stop.
function reviewStops(day){
  const rows=day.display_route_points?.length?day.display_route_points:day.scopedTrack||[]
  const known=[]
  const add=(start,end,lat,lng)=>{if(start&&end&&Number.isFinite(lat)&&Number.isFinite(lng))known.push({start,end,xy:[lat,lng]})}
  for(const s of day.physical_stops||[]){
    if(['planned_tt','home','start_zone'].includes(s.classification))add(Date.parse(s.start_at),Date.parse(s.end_at),s.lat,s.lng)
  }
  for(const p of day.planned_points||[]){
    if(!p.coordinate_conflict&&!p.gps_warning&&(p.dayFact?.visited&&p.dayFact.evidence||['confirmed','gps_only','gps_and_report'].includes(p.state))){
      const e=p.dayFact?.evidence
      add(Date.parse(p.stop_start_at)||e?.start*1000,Date.parse(p.stop_end_at)||e?.end*1000,p.lat,p.lng)
    }
  }
  const result=[]
  let first,last
  function finish(){
    if(first&&last.t-first.t>1800000){
      const nearby=(day.offplan_gps_stops||[]).find(s=>Date.parse(s.start_at)<=last.t&&Date.parse(s.end_at)>=first.t&&metres(first.xy,[s.lat,s.lng])<=100)
      result.push({...nearby,lat:first.xy[0],lng:first.xy[1],start_at:new Date(first.t).toISOString(),
        end_at:new Date(last.t).toISOString(),minutes:(last.t-first.t)/60000})
    }
    first=last=null
  }
  for(const row of rows){
    const scoped=Array.isArray(row)
    const xy=scoped?row.slice(0,2):[row?.lat,row?.lng],t=scoped?row[2]*1000:Date.parse(row?.t||row?.recorded_at)
    if(!xy.every(Number.isFinite)||!Number.isFinite(t)||Math.abs(xy[0])>90||Math.abs(xy[1])>180||
       !scoped&&(row.valid===false||row.is_mock||row.time_repaired||!Number.isFinite(row.accuracy)||row.accuracy<0||row.accuracy>50)||
       known.some(k=>k.start<=t&&t<=k.end&&metres(xy,k.xy)<=150)){finish();continue}
    if(first&&(t<last.t||t-last.t>180000||metres(xy,first.xy)>50))finish()
    if(!first)first={xy,t}
    last={xy,t}
  }
  finish()
  return result
}
const api={mileage,observations,deviations,metres,reviewStops}
if(typeof module!=='undefined'&&module.exports)module.exports=api
else root.crmDayTrace=api
})(typeof window==='undefined'?globalThis:window)
