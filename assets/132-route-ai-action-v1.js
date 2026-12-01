/* RESANTA CRM · On-demand director action dialog for monthly route suggestions.
 * Uses the existing manual route editor; nothing is written on dialog open or cancel.
 */
(function(){
'use strict';
if(window.RESANTA_ROUTE_AI_ACTION_V1)return;
const VERSION='route-ai-action-1.1.0',ID='route-ai-action-dialog-v1',DAY_LIMIT=20;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const key=v=>String(v||'').trim().toLocaleLowerCase('ru-RU').replace(/\s+/g,' ');
const cityKey=value=>key(value).replace(/ё/g,'е')
 .replace(/^(?:г(?:ород)?|гп|аг(?:рогородок)?|п(?:ос[её]лок)?|д(?:еревня)?|с(?:ело)?)(?:\.\s*|\s+)/iu,'').trim();
const boss=()=>{try{return currentProfile?.role==='boss'}catch(_){return false}};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const plusDays=(date,count)=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+count);return d.toISOString().slice(0,10)};
const inMinsk={timeZone:'Europe/Minsk'};
const dayLabel=new Intl.DateTimeFormat('ru-RU',{...inMinsk,weekday:'short',day:'numeric',month:'long'});
const monthLabel=new Intl.DateTimeFormat('ru-RU',{...inMinsk,month:'long',year:'numeric'});
const atNoon=day=>new Date(day+'T12:00:00Z');
const monthEnd=month=>{const [y,m]=month.split('-').map(Number);return new Date(Date.UTC(y,m,0)).toISOString().slice(0,10)};
let busy=false,activeToken=0;
function remove(){document.getElementById(ID)?.remove()}
function routeClientIds(row){
 let linked=row.linked_client_ids;
 if(typeof linked==='string'){try{linked=JSON.parse(linked);}catch(_){linked=[];}}
 return [row.client_id,...(Array.isArray(linked)?linked:[])].filter(Boolean).map(String);
}
async function routeDays(manager,start,end){
 const byDate=new Map();
 for(let offset=0;;offset+=1000){
  const {data,error}=await db.from('route_plans')
   .select('id,visit_date,city,client_id,linked_client_ids,removed,approved,review_status,is_office_day,physical_point_id,physical_point_key')
   .eq('manager_name',manager).gte('visit_date',start).lte('visit_date',end)
   .order('visit_date',{ascending:true}).order('id',{ascending:true}).range(offset,offset+999);
  if(error)throw error;
  for(const row of data||[]){
   if(row.removed)continue;
   if(!byDate.has(row.visit_date))byDate.set(row.visit_date,[]);
   byDate.get(row.visit_date).push(row);
  }
  if((data||[]).length<1000)return byDate;
 }
}
async function absences(manager,start,end){
 const {data,error}=await db.from('manager_absences').select('date_from,date_to,status')
  .eq('manager_name',manager).lte('date_from',end).gte('date_to',start);
 if(error)throw error;
 return (data||[]).filter(row=>!['deleted','cancelled'].includes(row.status));
}
function candidates(client,byDate,start,end,unavailable=[]){
 const routes=[],separate=[],name=cityKey(client.city);
 if(!name)return {routes,separate};
 for(let date=start;date<=end;date=plusDays(date,1)){
  if([0,6].includes(atNoon(date).getUTCDay())||unavailable.some(x=>x.date_from<=date&&x.date_to>=date))continue;
  const day=byDate.get(date)||[];
  if(day.some(r=>r.is_office_day))continue;
  if(!day.length){
   separate.push({date,newDay:true});
   continue;
  }
  const inCity=day.filter(row=>row.review_status!=='rejected'&&cityKey(row.city)===name);
  const already=inCity.some(r=>routeClientIds(r).includes(String(client.id))&&
   (!client.physicalPointId||!r.physical_point_id||String(r.physical_point_id)===client.physicalPointId));
  const count=new Set(day.map(r=>String(r.physical_point_id||r.physical_point_key||r.client_id||r.id))).size;
  if(already||count<DAY_LIMIT&&inCity.length)
   routes.push({date,stopCount:count,already,draft:day.some(r=>r.approved!==true&&r.review_status!=='approved')});
 }
 return {routes,separate};
}
function wrap(f,ym,clients,byDate,start,end,searchEnd,unavailable){
 remove();
 const holder=document.createElement('div');holder.id=ID;
 let client=clients[0],dates=[];
 holder.style.cssText='position:fixed;inset:0;background:rgba(15,23,42,.5);z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box';
 holder.innerHTML='<div role="dialog" aria-modal="true" aria-label="Добавить визит" style="background:var(--card,#fff);width:min(100%,650px);max-height:90vh;overflow:auto;border-radius:14px;padding:18px;border:1px solid var(--border);font-size:14px;line-height:1.5">'
  +'<div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h3>Добавить визит</h3><button type="button" data-ai-close class="btn-secondary">Закрыть</button></div>'
  +'<p>'+esc(f.manager)+' · '+esc(f.reason||'')+'</p>'
  +(clients.length>1?'<label>Торговая точка<select class="form-input" data-ai-point>'+clients.map((row,index)=>
   '<option value="'+index+'">'+esc([row.city,row.address,row.name].filter(Boolean).join(' · '))+'</option>').join('')+'</select></label>':
   '<p><b>'+esc(client.name)+'</b> · '+esc([client.city,client.address].filter(Boolean).join(', '))+'</p>')
  +'<div data-ai-dates style="display:grid;gap:8px;margin:12px 0"></div>'
  +(f.kind==='coverage'?'':'<details><summary>Назначить прозвон</summary><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">'
   +'<label>Срок <input id="route-ai-call-date-v1" class="form-input" type="date" min="'+today()+'"></label><button type="button" data-ai-call class="btn-secondary">Создать задачу</button></div></details>')
  +'<div id="route-ai-action-message-v1" aria-live="polite"></div></div>';
 const dayRoot=holder.querySelector('[data-ai-dates]');
 function showDates(){
  if(!cityKey(client.city)){dayRoot.innerHTML='<p>Укажите город торговой точки в её карточке.</p>';return;}
  const {routes,separate}=candidates(client,byDate,start,end,unavailable);
  const later=routes.length?[]:candidates(client,byDate,plusDays(end,1),searchEnd,unavailable).routes;
  const existing=routes.length?routes:later;
  dates=[...existing,...separate];
  const period=monthLabel.format(atNoon(start));
  const select=(label,items,id)=>'<label>'+esc(label)+'<select id="'+id+'" class="form-input">'+items.map(d=>
   '<option value="'+esc(d.date)+'">'+esc(dayLabel.format(atNoon(d.date)))+' · '+esc(client.city)+
   (d.newDay?'':' · '+(d.already?'Точка уже в маршруте':d.stopCount+' / '+DAY_LIMIT+' ТТ'+(d.draft?' · проект':'')))+
   '</option>').join('')+'</select></label>';
  dayRoot.innerHTML='<p><b>'+esc(f.manager)+' · '+esc(client.city)+'</b> · '+esc(period)+'</p>'+
   (!routes.length?'<p>Подходящих поездок в этот город на '+esc(period)+' нет.</p>':'')+
   (existing.length?select(later.length?'Ближайшие поездки следующего месяца':'Дни поездок в этот город',existing,'route-ai-pick-day-v1')+
    '<button type="button" data-ai-visit="route-ai-pick-day-v1" class="btn-primary">Открыть маршрут</button>':'')+
   (separate.length?'<details><summary>Запланировать отдельный выезд</summary>'+
    '<div style="display:grid;gap:8px;margin-top:8px">'+select('Рабочий день',separate,'route-ai-new-day-v1')+
    '<button type="button" data-ai-visit="route-ai-new-day-v1" class="btn-secondary">Открыть новый день</button></div></details>':'');
 }
 showDates();
 holder.querySelector('[data-ai-point]')?.addEventListener('change',e=>{client=clients[Number(e.target.value)];showDates();});
 holder.addEventListener('click',e=>{if(e.target===holder&&!busy)remove()});
 holder.querySelector('[data-ai-close]').addEventListener('click',()=>{if(!busy)remove()});
 function setMessage(t,bad){const root=holder.querySelector('#route-ai-action-message-v1');root.textContent=t;root.style.color=bad?'#991b1b':'#166534'}
 function setBusy(v){busy=v;holder.querySelectorAll('button,select,input').forEach(el=>el.disabled=v)}
 dayRoot.addEventListener('click',async e=>{
  const button=e.target.closest('[data-ai-visit]');
  if(!button||busy)return;
  const selected=holder.querySelector('#'+button.dataset.aiVisit)?.value||'';
  const option=dates.find(d=>d.date===selected);
  if(!option){setMessage('Выберите дату поездки.',true);return;}
  setBusy(true);
  try{
   if(typeof window.resantaRouteAiPrepareV1!=='function')throw new Error('Ручной редактор маршрута ещё загружается');
   await window.resantaRouteAiPrepareV1({manager:f.manager,date:selected,clientId:client.id,pointKey:client.pointKey,allowNewDay:option.newDay,
    review:f.kind==='coverage'||option.already?null:{...f,audit_month:ym,selectedClientId:client.id}});
   remove();
  }catch(e){setMessage('Не удалось подготовить день: '+(e.message||e),true)}finally{setBusy(false)}
 });
 holder.querySelector('[data-ai-call]')?.addEventListener('click',async()=>{
  const due=holder.querySelector('#route-ai-call-date-v1')?.value||'';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(due)||due<today()){setMessage('Выбери сегодняшнюю или будущую дату срока.',true);return}
  if(!confirm('Поставить '+f.manager+' задачу прозвонить '+client.name+' до '+due+'?'))return;
  setBusy(true);
  try{
   const {data:existing,error:findErr}=await db.from('tasks')
    .select('id,due_date,done').eq('client_id',client.id).eq('manager_name',f.manager)
    .eq('source','route_ai_call_v1').eq('done',false).limit(1);
   if(findErr)throw findErr;
   let task=existing?.[0]||null;
   if(!task){
    const {data,error}=await db.from('tasks').insert({
      client_id:client.id,manager_name:f.manager,source:'route_ai_call_v1',auto_generated:false,done:false,
      title:'Прозвон клиента по рекомендации ИИ-аудита маршрута',
      text:'Связаться с '+client.name+'. Причина: '+f.reason+' Уточнить потребность, причины отклонения и следующий шаг. Доложить ДФ.',
      basis:'ИИ-аудит маршрута '+ym+': '+f.proof,
      expected_result:'Контакт с клиентом, причина изменения закупок/непосещения, конкретная договорённость и следующий шаг',
      due_date:due,priority:'высокий',review_status:'approved'
    }).select('id,due_date,done').single();
    if(error)throw error;task=data;
   }
   const save=await window.resantaRouteAiStoreActionV1?.({...f,audit_month:ym},{kind:'call',audit_month:ym,due_date:task.due_date,task_id:task.id,created_or_reused:existing?.length?'reused':'created'});
   if(!save)throw new Error('Задача сохранена, но решение ДФ не удалось отметить. Повторно задачу не создавайте.');
   try{window.renderTasks?.()}catch(_){}
   remove();
   alert('Задача на прозвон зарегистрирована за '+f.manager+' до '+task.due_date+'. Решение ДФ сохранено в ИИ-аудите.');
  }catch(e){setMessage('Не удалось завершить действие: '+(e.message||e),true)}finally{setBusy(false)}
 });
 holder.addEventListener('keydown',e=>{if(e.key==='Escape'&&!busy)remove();});
 document.body.appendChild(holder);holder.querySelector('[data-ai-close]')?.focus();
}
window.resantaRouteAiActionV1=async function(f,ym){
 if(!boss()||busy||!f?.clientId)return;
 const c=(typeof allClients!=='undefined'?allClients:[]).find(x=>String(x.id)===String(f.clientId));
 if(!c){alert('Карточка клиента не найдена. Обнови данные CRM.');return}
 if(String(c.manager_name||'')!==String(f.manager||'')){alert('Клиент переназначен другому менеджеру. Запусти аудит заново.');return}
 const actor=currentProfile.id,token=++activeToken;
 try{
  const min=today(),start=/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)&&ym>min.slice(0,7)?ym+'-01':min;
  const end=monthEnd(start.slice(0,7)),searchEnd=monthEnd(plusDays(end,1).slice(0,7));
  const related=(window.RESANTA_ROUTE_DIRECTOR_360_V1?.relatedPoints(c)||[c]).filter(row=>row.manager_name===f.manager);
  const [days,unavailable,catalog]=await Promise.all([routeDays(f.manager,start,searchEnd),absences(f.manager,start,searchEnd),
   window.crmRouteCatalogV3?.load?.().catch(()=>null)]);
  if(token!==activeToken||currentProfile?.id!==actor||!boss())return;
  const byId=new Map(related.map(row=>[String(row.id),row]));
  const points=(catalog||[]).flatMap(plan=>{
   if(plan.assigned_manager!==f.manager)return [];
   const attached=plan.linked.map(x=>byId.get(String(x.client.id))).filter(Boolean);
   const row=attached.find(x=>x.id===c.id)||attached[0];
   return row?[{id:row.id,name:row.name,city:plan.route_city,address:plan.route_address,pointKey:plan.route_selection_key,
    physicalPointId:String(plan.physical_point_id||'')}]:[];
  }).sort((a,b)=>Number(b.id===c.id)-Number(a.id===c.id));
  const clients=points.length?points:related.map(row=>({id:row.id,name:row.name,city:String(row.city||'').trim(),address:row.address}));
  wrap(f,ym,clients,days,start,end,searchEnd,unavailable);
 }catch(e){console.error(VERSION,e);alert('Не удалось проверить будущие маршруты: '+(e.message||e))}
};
window.addEventListener('resanta-route-ai-saved',async ev=>{
 if(!boss())return;
 const d=ev.detail||{},f=d.review;
 if(!f||!d.clientId||String(f.selectedClientId||f.clientId)!==String(d.clientId)||f.manager!==d.manager)return;
 try{
  const action={kind:'visit',audit_month:f.audit_month,date:d.date,manager:d.manager,client_id:d.clientId};
  const saved=await window.resantaRouteAiStoreActionV1?.(f,action);
  if(!saved)alert('Визит сохранён в маршруте, но статус ИИ-рекомендации не удалось обновить. Перезапустите аудит.');
 }catch(e){console.warn(VERSION,'review status',e)}
});
window.RESANTA_ROUTE_AI_ACTION_V1=Object.freeze({version:VERSION,directorOnly:true,manualEditorOnly:true,callRequiresConfirm:true,cityKey,candidates,show:window.resantaRouteAiActionV1});
})();
