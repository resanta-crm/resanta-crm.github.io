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
async function tasks(routeIds){
 const actor=actorId();
 if(!actor||!routeIds.length)return [];
 const query=db.rpc('crm_stand_route_tasks_v2',{p_route_ids:[...new Set(routeIds)]});
 const {data,error}=await (typeof query.abortSignal==='function'?query.abortSignal(AbortSignal.timeout(8000)):query);
 if(error)throw error;
 return actorId()===actor&&Array.isArray(data)?data:[];
}
async function mergeTasks(container,stops){
 const actor=actorId();
 if(!actor||!container||!stops.length)return;
 const generation=revision;
 const slots=[...container.querySelectorAll('[data-stand-route-tasks]')];
 try{
  const rows=await tasks(stops.map(stop=>stop.routeId));
  if(actorId()!==actor||generation!==revision)return;
  for(const [i,slot] of slots.entries()){
   if(!slot.isConnected)continue;
   const stop=stops[i];
   if(!stop||slot.dataset.standRouteTasks!==stop.routeId)continue;
   const matched=rows.filter(task=>task.ai_selection_context?.route_id===stop.routeId);
   if(matched.length)slot.innerHTML=routeTaskHtml([...stop.tasks,...matched],stop.taskId);
   const reminder=slot.nextElementSibling;
   if(reminder?.matches('[data-stand-photo-route]'))reminder.standTasks=matched;
  }
 }catch(_){
  if(actorId()!==actor||generation!==revision)return;
  for(const slot of slots)if(slot.isConnected){
   const note=d.createElement('small');
   note.textContent='Не удалось загрузить задачи по стенду.';
   slot.appendChild(note);
  }
 }
}
function withoutDuplicateReminders(rows,tasks){
 return rows.filter(row=>!tasks.some(task=>{
  const ctx=task.ai_selection_context;
  const legacyKey=task.source!=='stand_vision'?'':{
   'Стенд: повторить фото-контроль':'photo',
   'Стенд: исправить выкладку':'display',
  }[task.title];
  return ctx?.placement_id===row.placement_id&&(ctx.advice_key||legacyKey)===(row.advice_key||'photo');
 }));
}
async function routeList(day){
 const actor=actorId(),generation=revision,page=d.getElementById('page-route');
 if(!actor||!page?.classList.contains('active'))return;
 const items=[...page.querySelectorAll('[data-stand-photo-route]')];
 if(!items.length)return;
 const rows=await fetchDay(day,actor);
 if(actorId()!==actor||generation!==revision)return;
 for(const item of items)if(item.isConnected)render(item,item.dataset.standPhotoRoute,withoutDuplicateReminders(rows,item.standTasks||[]));
}
async function visit(day,routeId,standTasks=[]){
 const request=++visibleVisit,actor=actorId(),host=d.getElementById('qv-stand-photo-reminder');
 if(!host)return;
 host.hidden=true;
 host.replaceChildren();
 if(!actor||!routeId||!day)return;
 const rows=await fetchDay(day,actor);
 if(request!==visibleVisit||actorId()!==actor||!host.closest('#modal-quick-visit.open'))return;
 render(host,routeId,withoutDuplicateReminders(rows,standTasks),true);
}
function invalidate(){
 revision++;visibleVisit++;requests.clear();
 d.querySelectorAll('[data-stand-photo-route],#qv-stand-photo-reminder').forEach(host=>{
  host.hidden=true;host.replaceChildren();
 });
}
w.crmStandPhotoReminders=Object.freeze({routeList,visit,invalidate,tasks,mergeTasks});
})(window,document);
