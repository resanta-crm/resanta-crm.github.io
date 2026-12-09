/* Stand photo reminders and saved advice are scoped to the approved visit. */
(function(w,d){
'use strict';
const requests=new Map();
let visibleVisit=0,revision=0;
function actorId(){
 try{return currentProfile?.role==='manager'&&currentUser?.id?currentUser.id:'';}catch(_){return '';}
}
function fetchDay(day,actor){
 const key=actor+'|'+day;
 const prior=requests.get(key);
 if(prior&&prior.expires>Date.now())return prior.promise;
 const promise=Promise.resolve().then(async()=>{
  const {data,error}=await db.rpc('crm_stands_route_plan_v1',{p_visit_date:day});
  if(error)throw error;
  return Array.isArray(data)?data:[];
 }).catch(()=>{if(requests.get(key)?.promise===promise)requests.delete(key);return [];});
 // Route rendering, quick visits and returning to the tab share the same day request.
 requests.set(key,{promise,expires:Date.now()+30000});
 return promise;
}
function render(host,routeId,rows,expanded=false){
 const matches=rows.filter(row=>String(row.route_id)===String(routeId));
 host.hidden=!matches.length;
 host.replaceChildren();
 for(const row of matches){
  const line=d.createElement('div');
  const label=[row.stand_brand,row.asset_code].filter(Boolean).join(' · ');
  const title=row.advice_title||'Обновить фото стенда';
  line.textContent=title+(label?' · '+label:'');
  host.appendChild(line);
  if(expanded&&row.advice_instruction){
   const instruction=d.createElement('small');
   instruction.textContent=row.advice_instruction;
   host.appendChild(instruction);
  }
 }
}
async function routeList(day){
 const actor=actorId(),generation=revision,page=d.getElementById('page-route');
 if(!actor||!page?.classList.contains('active'))return;
 const items=[...page.querySelectorAll('[data-stand-photo-route]')];
 if(!items.length)return;
 const rows=await fetchDay(day,actor);
 if(actorId()!==actor||generation!==revision)return;
 for(const item of items)if(item.isConnected)render(item,item.dataset.standPhotoRoute,rows);
}
async function visit(day,routeId){
 const request=++visibleVisit,actor=actorId(),host=d.getElementById('qv-stand-photo-reminder');
 if(!host)return;
 host.hidden=true;
 host.replaceChildren();
 if(!actor||!routeId||!day)return;
 const rows=await fetchDay(day,actor);
 if(request!==visibleVisit||actorId()!==actor||!host.closest('#modal-quick-visit.open'))return;
 render(host,routeId,rows,true);
}
function invalidate(){
 revision++;visibleVisit++;requests.clear();
 d.querySelectorAll('[data-stand-photo-route],#qv-stand-photo-reminder').forEach(host=>{
  host.hidden=true;host.replaceChildren();
 });
}
w.crmStandPhotoReminders=Object.freeze({routeList,visit,invalidate});
})(window,document);
