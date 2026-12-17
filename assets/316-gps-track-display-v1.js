/* Display recorded, quality-checked points without filling GPS gaps with estimated travel. */
(function(w){
'use strict';
function between(a,b){
 const rad=Math.PI/180,lat=(b[0]-a[0])*rad,lng=(b[1]-a[1])*rad;
 const half=Math.sin(lat/2)**2+Math.cos(a[0]*rad)*Math.cos(b[0]*rad)*Math.sin(lng/2)**2;
 return 12742000*Math.asin(Math.min(1,Math.sqrt(half)));
}
function segments(payload){
 const rows=Array.isArray(payload.display_route_points)?payload.display_route_points:payload.route_points||[];
 const result={segments:[],gaps:[],valid:[],skipped:0,breaks:0,lowAccuracy:0};
 let line=[],previous=null;
 const finish=()=>{if(line.length>1)result.segments.push(line);line=[];};
 const push=c=>{if(!line.length||between(line.at(-1),c)>=8)line.push(c);};
 for(const point of rows){
  const c=[Number(point.lat),Number(point.lng)],t=Date.parse(point.t||point.recorded_at||'');
  const accuracy=Number(point.accuracy??Infinity);
  if(point.lat==null||point.lng==null||point.valid===false||point.is_mock===true||accuracy<0||accuracy>200||
     Math.abs(c[0])>90||Math.abs(c[1])>180||!c.every(Number.isFinite)||!Number.isFinite(t)){
   result.skipped++;continue;
  }
  const weak=accuracy>60||point.time_repaired===true;
  if(previous){
   const elapsed=(t-previous.t)/1000,distance=between(previous.c,c);
   // Repeated callbacks at the same timestamp are a single measurement.
   if(elapsed<=0){result.skipped++;continue;}
   const plausible=distance<=elapsed*60+previous.accuracy+accuracy;
   const stationary=distance<Math.max(30,Math.min(100,previous.accuracy+accuracy));
   const gap=elapsed>90&&!stationary;
   if(!plausible){result.breaks++;finish();}
   else if(gap||weak||previous.weak){
    // The dashed connector is only the displacement between measured fixes.
    // It never supplies missing road geometry or contributes to the mileage calculation.
    if(gap)result.breaks++;
    if(weak||previous.weak)result.lowAccuracy++;
    finish();
    if(distance>=8)result.gaps.push([previous.c,c]);
   }else if(!line.length)push(previous.c);
  }
  push(c);
  result.valid.push(c);
  previous={c,t,accuracy,weak};
 }
 finish();
 return result;
}
function reportNear(point){
 if(point.state!=='report_nearby')return null;
 return {cls:'st-ok',title:'✅ Визит подтверждён',note:'Отчёт и GPS-отметка · '+Math.round(Number(point.report_distance_to_tt))+' м от торговой точки'};
}
w.crmGpsTrackDisplayV1={segments,reportNear};
})(window);
