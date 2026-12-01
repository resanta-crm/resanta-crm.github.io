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
 const result={segments:[],valid:[],skipped:0,breaks:0};
 let line=[],previous=null;
 const finish=()=>{if(line.length>1)result.segments.push(line);line=[];};
 for(const point of rows){
  const c=[Number(point.lat),Number(point.lng)],t=Date.parse(point.t||point.recorded_at||'');
  const accuracy=Number(point.accuracy??Infinity);
  if(point.lat==null||point.lng==null||point.valid===false||point.is_mock===true||accuracy<0||
     accuracy>80||Math.abs(c[0])>90||Math.abs(c[1])>180||!c.every(Number.isFinite)||!Number.isFinite(t)){
   result.skipped++;finish();previous=null;continue;
  }
  if(previous){
   const elapsed=(t-previous.t)/1000,distance=between(previous.c,c);
   if(elapsed<=0||elapsed>55||distance>400||distance/elapsed>45){
    result.breaks++;finish();
   }
  }
  // Ignore sub-8 m drift about a stationary point, but retain its measured time.
  if(!line.length||between(line.at(-1),c)>=8)line.push(c);
  result.valid.push(c);
  previous={c,t};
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
