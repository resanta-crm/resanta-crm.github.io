/* Approved route/client task workspace. Daily evidence is separate from monthly sales.
 * All mutations are scoped RPCs; task fulfillment is never a client-side toggle. */
(function(w){
'use strict';
if(w.RESANTA_TASKS_ROUTE_V4)return;
const ID='tasks-route-v4',esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const minskDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'});
const shortDay=new Intl.DateTimeFormat('ru-RU',{weekday:'short',day:'numeric',month:'short'});
const day=()=>minskDay.format(new Date());
const plus=(d,n)=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
const monday=d=>{const n=new Date(d+'T12:00:00Z').getUTCDay();return plus(d,n===0?1:1-n)};
const pretty=d=>d?shortDay.format(new Date(d+'T12:00:00Z')):'Без даты';
const allowed=()=>{try{return ['boss','manager'].includes(currentProfile?.role)&&['Витебск','Все филиалы'].includes(currentProfile?.region)}catch{return false}};
const boss=()=>currentProfile?.role==='boss';
const values=kind=>{try{return kind==='tasks'?allTasks||[]:kind==='clients'?allClients||[]:allRoutePlans||[]}catch{return []}};
const S={uid:'',week:monday(day()),date:'',manager:'',view:'tasks',kind:'',status:'unfinished',range:'week',search:'',assortmentFilter:'',limit:50,rows:[],clientRows:[],revision:0,loadedWeek:'',allLoaded:false,overdueLoaded:false,renderRows:[],events:new Map(),assignments:[],managers:[],selected:'',sub:'shipment',contracts:[],scans:[],shelfPlans:[],feed:null,feedReady:false,error:'',message:'',loaded:false,busy:false,loadingAll:false,overviewError:'',overview:null,mobile:false,brief:'',summaryOpen:false,agendaOpen:false,recording:false,voiceTarget:'shelf',recordBusy:false,pendingClips:[],drafts:new Map()};
let searchTimer=null;
let refreshController=null,refreshToken=0,recorder=null,stream=null,recordTimer=null,queue=Promise.resolve(),recordStarted=0,resumePremium=false;
let overviewFlight=null;
const ownManager=t=>boss()||t.manager_name===currentProfile?.name;
const active=t=>!t.done&&!['pending','stale_review'].includes(t.review_status);
const taskRecords=new WeakMap(),recordsById=new WeakMap();
function indexedRow(indexes,rows,key,id){
 let index=indexes.get(rows);
 if(index?.length!==rows.length){
  const records=new Map();
  rows.forEach((row,position)=>{
   const value=key==='id'?String(row.id):row.task_id;
   if(!records.has(value))records.set(value,position);
  });
  index={length:rows.length,records};
  indexes.set(rows,index);
 }
 const position=index.records.get(id);
 const row=rows[position];
 if(row&&(key==='id'?String(row.id):row.task_id)!==id){
  indexes.delete(rows);
  return indexedRow(indexes,rows,key,id);
 }
 return row;
}
const contract=t=>indexedRow(taskRecords,S.contracts,'task_id',t?.id);
function client(id){
 const key=String(id),loaded=indexedRow(recordsById,S.clientRows,'id',key);
 return (S.overdueLoaded&&loaded)||indexedRow(recordsById,values('clients'),'id',key)||loaded;
}
const route=id=>id==null?undefined:indexedRow(recordsById,values('routes'),'id',String(id));
const commercial=t=>!!t&&(t.source==='must_list'||Array.isArray(t.ai_stock_items)&&t.ai_stock_items.length>0)&&!/^markdown|triovist|уценк/i.test(String(t.source||''));
const work=t=>client(t?.client_id)?.client_status==='Рабочий'&&commercial(t);
function button(text,action,primary=false,more=''){return '<button type="button" data-tr="'+action+'" class="'+(primary?'tr-primary ':'')+(more.includes('tr-mobile-back')?'tr-mobile-back':'')+'">'+text+'</button>'}
function tag(text,kind=''){return '<span class="tr-tag '+kind+'">'+esc(text)+'</span>'}
const assignment=t=>indexedRow(taskRecords,S.assignments,'task_id',t?.id);
const taskRouteDay=(a,c)=>a?.route_day||(c?.route_id?c.route_day:'')||'';
function visitTaskCutoff(date){
 const today=day();
 return date&&date<today?date:today;
}
function taskVisible(t,today=day(),a=assignment(t),c=contract(t)){
 return boss()||taskRouteDay(a,c)<=today;
}
function visitTaskKind(t){
 const assigned=assignment(t);
 if(assigned?.kind==='potential'||(t?.source==='must_list'&&['Содержательный результат переговоров и конкретный следующий шаг','Результат переговоров и следующий шаг · регламент визита'].includes(t.criteria)))return 'potential';
 if(assigned?.kind==='work'||contract(t)||(t?.source==='must_list'&&work(t)&&client(t.client_id)?.region==='Витебск'))return 'work';
 return '';
}
function visitSkuPlan(t,date,c=contract(t)){
 if(!allowed()||!t||t.done||!['approved',null,undefined].includes(t.review_status)||t.closed_by==='Проверка 1С')return null;
 if(!c?.week_start||['cancelled','verified'].includes(c.state)||(date&&monday(date)!==c.week_start))return null;
 if(!taskVisible(t,visitTaskCutoff(date),assignment(t),c))return null;
 const grouped=c.targets?.some(x=>x.group_key);
 const items=((grouped?t.ai_stock_items:c.targets)||t.ai_stock_items||[]).filter(x=>x?.sku&&Number(x.qty)>0)
  .map(({sku,product,qty})=>({sku,product,qty}));
 return items.length?{taskId:String(t.id),week:c.week_start,items,progress:grouped||c.baseline_ready===false||c.check_issue?[]:c.progress||[]}:null;
}
const network=r=>!!(r.is_network_point||r.network_point_id);
const routeIds=r=>[...new Set([r.client_id,...(r.linked_client_ids||[])].filter(Boolean))];
function currentRoutes(manager=S.manager){const weekEnd=plus(S.week,6);return values('routes').filter(r=>r.visit_date>=S.week&&r.visit_date<=weekEnd&&!r.removed&&!r.is_office_day&&!client(r.client_id)?.is_archived&&(r.approved||r.review_status==='approved')&&ownManager(r)&&(!manager||r.manager_name===manager));}
function routeClient(r){return r.client_id||null;}
function shelfRoute(route, c){return w.crmShelfCount?.eligible(c,route)||false;}
const shelfHost=(r,c)=>'<div data-tr-shelf-host data-route="'+esc(r.id)+'" data-client="'+esc(c.id)+'"></div>';
const shelfFilters={routeId:null,day:'',search:''};
const shelfSearch=value=>String(value??'').toLocaleLowerCase('ru').replace(/ё/g,'е').trim();
const shelfOption=(value,label,selected)=>'<option value="'+esc(value)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>';
function shelfWorkspace(){
 const managers=[...new Set([...S.managers.map(m=>m.name),...currentRoutes('').map(r=>r.manager_name)].filter(Boolean))];
 const days=Array.from({length:7},(_,i)=>plus(S.week,i));
 return '<section class="tr-panel tr-stack tr-shelf-workspace"><h3>Сверка полки</h3><div class="tr-shelf-filters">'+
  (boss()?'<label>Менеджер<select data-tr-shelf-manager><option value="">Все менеджеры</option>'+
   managers.sort((a,b)=>a.localeCompare(b,'ru')).map(name=>shelfOption(name,name,name===S.manager)).join('')+'</select></label>':'')+
  '<label>Дата визита<select data-tr-shelf-day><option value="">Все дни недели</option>'+
  days.map(date=>shelfOption(date,pretty(date),date===shelfFilters.day)).join('')+'</select></label>'+
  '<label>Клиент<input type="search" data-tr-shelf-search autocomplete="off" placeholder="Название или адрес" value="'+esc(shelfFilters.search)+'"></label></div>'+
  '<label>Торговая точка<select data-tr-shelf-route></select></label>'+
  '<p class="tr-sub" data-tr-shelf-status role="status" hidden></p><div data-tr-shelf-result></div></section>';
}
function updateShelfWorkspace(root,previous=root.querySelector('[data-tr-shelf-host]')){
 const query=shelfSearch(shelfFilters.search).split(/\s+/).filter(Boolean);
 const points=currentRoutes().map(route=>({route,c:client(route.client_id)}))
  .filter(({route,c})=>shelfRoute(route,c)&&(!S.kind||kindOf({c})===S.kind)&&
   (!shelfFilters.day||shelfFilters.day===route.visit_date)&&
   query.every(word=>shelfSearch([c.name,route.client_name,route.city,route.address].join(' ')).includes(word)))
  .sort((a,b)=>a.route.visit_date.localeCompare(b.route.visit_date)||(a.route.sort_order||0)-(b.route.sort_order||0));
 let selected=points.find(x=>String(x.route.id)===shelfFilters.routeId);
 if(shelfFilters.routeId===null&&!query.length&&!shelfFilters.day)selected=points.find(x=>x.route.visit_date===day())||points[0];
 if(selected||shelfFilters.routeId!==null)shelfFilters.routeId=String(selected?.route.id??'');
 const scans=new Set(S.scans.map(scan=>scan.route_id+'|'+scan.client_id));
 const select=root.querySelector('[data-tr-shelf-route]');
 select.innerHTML=shelfOption('','Выберите торговую точку',!selected)+points.map(({route,c})=>
  shelfOption(route.id,[pretty(route.visit_date),c.name,route.address,!S.manager&&route.manager_name,
   scans.has(route.id+'|'+c.id)&&'Сверена'].filter(Boolean).join(' · '),String(route.id)===shelfFilters.routeId)).join('');
 select.disabled=!points.length;
 const status=root.querySelector('[data-tr-shelf-status]');
 status.hidden=Boolean(points.length);
 status.textContent=S.busy?'Загружаю торговые точки…':'По выбранным фильтрам торговых точек нет.';
 const result=root.querySelector('[data-tr-shelf-result]');
 const slot=result.firstElementChild;
 if((slot?.dataset.route??'')!==String(selected?.route.id??'')||(slot?.dataset.client??'')!==String(selected?.c.id??'')){
  result.innerHTML=selected?shelfHost(selected.route,selected.c):'';
 }
 mountShelf(root,previous);
}
function mountShelf(root, previous){
 const slot=root.querySelector('[data-tr-shelf-host]');
 const same=slot&&previous&&slot.dataset.route===previous.dataset.route&&slot.dataset.client===previous.dataset.client;
 if(previous&&!same)w.crmShelfCount?.stopRecording(previous);
 if(!slot)return;
 const c=client(slot.dataset.client);
 const r=route(slot.dataset.route);
 const host=same?previous:slot;
 if(same&&slot!==previous)slot.replaceWith(previous);
 w.crmShelfCount?.mount(host,{client:c,route:r,inWorkspace:S.view==='shelf',onSaved:()=>w.dispatchEvent(new w.Event('crm-shelf-saved'))});
}
function scopedTasks(){const source=hasWorkspaceRows()?S.rows:[];return source.filter(t=>ownManager(t)&&(boss()?S.managers.some(m=>m.name===t.manager_name):true));}
function allEntries(){return scopedTasks().filter(t=>!S.manager||t.manager_name===S.manager).map(t=>{const a=assignment(t),c=client(t.client_id)||{id:t.client_id,name:t.client_name||(!t.client_id&&t.source==='markdown_sale'?'Уценка':!t.client_id&&t.source==='context_assignment'?'Поручение из чата':'Карточка клиента недоступна'),manager_name:t.manager_name};return {key:'t:'+t.id,a,t,c,r:route(a?.route_id||contract(t)?.route_id)||null};});}
function kindOf(e){return e.a?.kind||(e.c.client_status==='Потенциальный'?'potential':e.c.client_status==='Рабочий'?'work':'other');}
function inWeek(e,weekEnd){
 const assignedWeek=e.a?.week_start||contract(e.t)?.week_start;
 return assignedWeek?assignedWeek===S.week:e.t.due_date>=S.week&&e.t.due_date<=weekEnd;
}
function taskEntries(all=allEntries()){const weekEnd=plus(S.week,6);return all.filter(e=>inWeek(e,weekEnd));}
const directorClosed=t=>t?.done&&t.closed_by==='Руководитель · без 1С';
function canDirectorClose(e,c=contract(e.t)){
 return boss()&&!!c&&Date.parse(c.control_at)<Date.now()&&!e.c?.is_archived&&awaitingWork(stateOf(e,c));
}
function directorClosure(e,c){
 if(directorClosed(e.t))return '<div class="tr-note"><b>Закрыта руководителем</b><p>'+esc(e.t.done_comment||'')+'</p>'+
  (c?.state==='verified'?'<p>Отгрузка также подтверждена 1С.</p>':'')+'</div>';
 if(!canDirectorClose(e,c))return '';
 return '<details class="tr-sub"><summary>Закрыть задачу руководителем</summary><div class="tr-stack">'+
  '<label>Комментарий для следующих задач<textarea data-tr-field="directorCloseComment" maxlength="2000">'+
  esc(draft(e).directorCloseComment||'')+'</textarea></label>'+
  '<p>Задача уйдёт из просроченных. Факт отгрузки 1С проверяет отдельно.</p>'+
  button('Закрыть задачу','director-close',true)+'</div></details>';
}
function stateOf(e,c=contract(e.t)){
 if(e.t.closed_by==='Архив клиента'||e.a?.cancelled||c?.state==='cancelled')return 'cancelled';
 if(e.t.done&&e.t.closed_by==='CRM'&&/замен[её]н|системно закрыта/i.test([e.t.fact_result,e.t.done_comment].join(' ')))return 'replaced';
 if(c?.state==='verified')return 'done';
 if(directorClosed(e.t))return 'recorded';
 if(e.t.review_status==='stale_review')return 'review';
 if(e.t.review_status==='pending')return 'pending';
 if(e.a?.kind==='potential'){
  if(e.a.completed_at)return 'done';
  return e.t.done?'recorded':'open';
 }
 if(e.t.done)return c?'recorded':'done';
 if(c)return c.check_issue?'check':c.state==='not_achieved'?'failed':Number(c.progress_pct)>0?'partial':'open';
 return 'open';
}
const awaitingWork=state=>!['done','recorded','cancelled','pending','review','replaced'].includes(state);
const deadlineGroups={today:'Сегодня',upcoming:'Предстоят',overdue:'Просрочены'};
function overdue(t){
 const summary=S.overview?.rows.has(t),a=summary?S.overview.assignments.get(t.id):assignment(t),c=summary?S.overview.contracts.get(t.id):contract(t);
 const today=day(),routeDay=taskRouteDay(a,c);
 if(routeDay>today||!taskVisible(t,today,a||null,c||null)||!awaitingWork(stateOf({t,a},c||null)))return false;
 const grace=absenceDeadline(t,a,c);
 if(grace&&(a||c)&&grace>=today)return false;
 if(c)return !c.check_issue&&Date.parse(c.control_at)<Date.now();
 if(a?.week_start)return (grace||assignedControlDay(a))<today;
 try{if(typeof isTaskOverdue==='function')return isTaskOverdue(t);}catch{}
 if(t.source==='context_assignment')return !!t.due_date&&Date.parse(t.ai_selection_context?.due_at||'')<=Date.now();
 return !!t.due_date&&t.due_date<day();
}
function deadlineGroup(e,state=stateOf(e),today=day()){
 if(!awaitingWork(state)||state==='check')return '';
 if(overdue(e.t))return 'overdue';
 const grace=absenceDeadline(e.t,e.a,contract(e.t));
 if(grace&&grace>=today)return grace===today?'today':'upcoming';
 const control=controlDate(e);
 const routeDay=taskRouteDay(e.a,contract(e.t));
 const visit=!boss()||e.a?.kind==='potential'?routeDay:'';
 if(control===today||visit===today)return 'today';
 return (e.a?.kind==='potential'&&visit?visit:control)>today?'upcoming':'';
}
function matchesStatus(e,today){
 if(!S.status)return true;
 const state=stateOf(e);
 if(S.status==='unfinished')return awaitingWork(state);
 if(S.status==='done')return state==='done'||state==='recorded';
 if(Object.hasOwn(deadlineGroups,S.status))return deadlineGroup(e,state,today)===S.status;
 if(S.status==='shelf')return S.shelfPlans.some(p=>p.task_id===e.t.id&&(!w.crmShelfCount||shelfRoute(e.r||{id:p.route_id},e.c)));
 return state===S.status;
}
function entries(all=allEntries()){
 const weekEnd=plus(S.week,6),today=day(),search=S.search.toLowerCase();
 return all.filter(e=>(S.view==='history'||!e.c.is_archived&&e.t.closed_by!=='Архив клиента')&&taskVisible(e.t,today,e.a)&&(S.range!=='week'||inWeek(e,weekEnd))&&(!S.kind||kindOf(e)===S.kind)&&
  (!S.assortmentFilter||String(e.c.assortment||'').toLowerCase().includes(S.assortmentFilter.toLowerCase()))&&matchesStatus(e,today)&&
  (!search||[e.t.id,e.c.name,e.t.title,e.t.text,e.t.manager_name,...(e.t.ai_stock_items||[]).map(x=>[x.sku,x.product].join(' '))].join(' ').toLowerCase().includes(search)))
  .sort((a,b)=>String(b.t.created_at||b.t.due_date||'').localeCompare(String(a.t.created_at||a.t.due_date||''))||String(a.t.id).localeCompare(String(b.t.id)));
}
function taskLabel(e){if(!e.t)return tag('Предложение по визиту');if(directorClosed(e.t))return tag('Закрыта руководителем');const state=stateOf(e),c=contract(e.t),verified=c?.state==='verified';return tag(({done:verified?'Выполнено · подтверждено 1С':e.a?(e.t.closed_by&&e.t.closed_by!==e.t.manager_name?'Завершено · итог разбора':'Выполнено · результат менеджера'):'Выполнено · сохранённая отметка',recorded:'Завершено · сохранённая отметка',partial:'Частично выполнено',check:'Проверить данные',failed:'Отгрузка к сроку не подтверждена 1С',open:e.a?.kind==='potential'&&boss()&&overdue(e.t)?'Ожидает разбора':c?'Ждём подтверждение 1С':overdue(e.t)?'Просрочено':'В работе',cancelled:'Отменено',review:'Требует разбора',replaced:'Заменено другой задачей',pending:'Ожидает утверждения'})[state],state==='done'?'good':['partial','check','failed'].includes(state)?'review':'');}
function label(e){const plan=S.shelfPlans.find(p=>p.route_id===(e.r?.id||assignment(e.t)?.route_id)&&p.client_id===e.c?.id),timing=deadlineGroup(e),grace=absenceDeadline(e.t,e.a,contract(e.t));return taskLabel(e)+
 (timing==='today'||timing==='upcoming'?' '+tag(grace&&grace>=day()?'Отсрочка до '+pretty(grace):timing==='today'?'Сегодня':'Предстоит'):'')+
 (plan&&(!w.crmShelfCount||shelfRoute(e.r||{id:plan.route_id},e.c))?' '+tag(plan.scan_id?'Полка ✓':plan.route_day<=day()?'Пора пересчитать полку':'Пересчёт запланирован',plan.scan_id?'good':''):'');}
function routeAgenda(current,all){if(S.view!=='tasks')return '';const open=!boss()||S.agendaOpen,today=day();const routes=current.filter(r=>!network(r)&&(!S.kind||(client(r.client_id)?.client_status==='Потенциальный'?'potential':'work')===S.kind)).sort((a,b)=>a.visit_date.localeCompare(b.visit_date)||a.manager_name.localeCompare(b.manager_name,'ru')||(a.sort_order||0)-(b.sort_order||0));const byId=new Map(all.map(e=>[e.t.id,e.t]));return '<details class="tr-panel tr-route-agenda"'+(open?' open':'')+'><summary><b>Клиенты маршрута недели · '+routes.length+'</b></summary>'+(open?'<p class="tr-sub">Сохранённые руководителем визиты. Задачи на продажу и их проценты учитываются отдельно после утверждения.</p><div class="tr-table-wrap"><table><thead><tr><th>День / менеджер</th><th>Торговая точка</th><th>Задача</th></tr></thead><tbody>'+routes.map(r=>{const assigned=S.assignments.filter(a=>a.route_id===r.id&&!a.cancelled&&(boss()||a.route_day<=today));return '<tr><td>'+esc(pretty(r.visit_date))+'<br>'+esc(r.manager_name)+'</td><td><b>'+esc(r.client_name)+'</b><div data-stock-compact data-stock-client="'+esc(r.client_id)+'"></div>'+esc(r.city||'')+' · '+esc(r.address||'')+'</td><td>'+(!boss()&&r.visit_date>today?'—':assigned.length?assigned.map(a=>{const t=byId.get(a.task_id);return t?'<button data-tr="route-task" data-value="t:'+esc(t.id)+'">'+esc(t.title||'Открыть задачу')+'</button>':'Задача поставлена';}).join('<br>'):'Задача ещё не поставлена')+'</td></tr>';}).join('')+'</tbody></table></div>'+(!routes.length?'<p>На выбранную неделю нет сохранённых клиентских визитов.</p>':'')+'':'')+'</details>';}
function metrics(es){const work=es.filter(e=>kindOf(e)==='work'),leads=es.filter(e=>kindOf(e)==='potential');const byId=new Map(es.map(e=>[e.t.id,e]));const plans=S.shelfPlans.filter(p=>{const e=byId.get(p.task_id);return e&&(!w.crmShelfCount||shelfRoute(e.r||{id:p.route_id},e.c));});const metric=(name,n,total,kind)=>'<button class="tr-panel" data-tr="metric" data-value="'+kind+'"><div class="tr-sub">'+name+'</div><div class="tr-number">'+(total?Math.round(n/total*100)+'%':'—')+'</div><div>'+n+' из '+total+'</div><div class="tr-meter"><span style="width:'+(total?n/total*100:0)+'%"></span></div></button>';return '<div class="tr-metrics">'+metric('Задачи по рабочим клиентам',work.filter(e=>stateOf(e)==='done').length,work.length,'work')+metric('Задачи по потенциальным клиентам',leads.filter(e=>stateOf(e)==='done').length,leads.length,'potential')+metric('Проверка полки',plans.filter(p=>p.scan_id).length,plans.length,'shelf')+'</div>';}
function managerBars(es){return '<section class="tr-panel tr-stack"><h3>Выполнение задач по менеджерам</h3>'+[...new Set(es.map(e=>e.t.manager_name))].map(name=>'<h4>'+esc(name)+'</h4>'+[['work','Рабочие'],['potential','Потенциальные']].map(([kind,label])=>{const a=es.filter(e=>e.t.manager_name===name&&kindOf(e)===kind),done=a.filter(e=>stateOf(e)==='done').length,partial=a.filter(e=>stateOf(e)==='partial').length;if(!a.length)return '';return '<button class="tr-bar" data-tr="bar-manager" data-kind="'+kind+'" data-value="'+esc(name)+'"><b>'+label+'</b><span class="tr-meter"><span style="width:'+done/a.length*100+'%"></span><span class="tr-partial" style="width:'+partial/a.length*100+'%"></span></span><span>'+Math.round(done/a.length*100)+'% · '+done+'/'+a.length+'</span><span class="tr-sub">'+(kind==='work'?partial+' частично':'Завершённые этапы')+'</span></button>'}).join('')).join('')+'<details class="tr-method"><summary aria-label="Как считаются недельные показатели">✦ Как считаются показатели</summary><p class="tr-sub">Выполненные задачи делятся на поставленные за выбранную неделю. Сверка полки считается отдельно. Синий цвет означает полное выполнение, охра — частичное. Новые отгрузки подтверждает 1С. Старые результаты сохранены как отметки менеджеров.</p></details>'+(es.length?'':'<p>На выбранную неделю задачи пока не поставлены.</p>')+'</section>';}
function createForm(e){const d=draft(e),p=d.plan;return '<div class="tr-stack"><h3>Предложение по визиту</h3><div>'+esc(e.c.name)+' · '+esc(pretty(e.r.visit_date))+'</div>'+button('Лера · подготовить задачу','prepare-plan',true)+(p?'<label>Короткая цель<input data-tr-field="planTitle" value="'+esc(d.planTitle)+'"></label><label>Основание<textarea data-tr-field="planBasis">'+esc(d.planBasis)+'</textarea></label><label>Ожидаемый результат<textarea data-tr-field="planExpected">'+esc(d.planExpected)+'</textarea></label>'+(e.c.client_status==='Потенциальный'?'<label>Этап<select data-tr-field="planStage">'+[['profile','Профиль'],['proposal','Предложение'],['decision','Решение']].map(([v,n])=>'<option value="'+v+'"'+(d.planStage===v?' selected':'')+'>'+n+'</option>').join('')+'</select></label>':p.items.map((x,i)=>'<div class="tr-product"><div><b>'+esc(x.sku)+'</b> · '+esc(x.product)+'<div class="tr-sub">'+esc(x.reason)+'</div></div><label>Количество<input type="number" min="1" data-plan-qty="'+i+'" value="'+esc(x.qty)+'"></label></div>').join(''))+button('Проверить план перед утверждением','validate-plan',true)+(d.agentProposal?button('Утвердить и поставить задачу','confirm-agent-task',true):''):'<div class="tr-sub">Лера проверит карточку, переговоры, покупки, полку и доступный склад. Число позиций и количество подбираются индивидуально.</div>')+'</div>';}
function profileForm(e){
 const d=draft(e),a=assignment(e.t),closed=stateOf(e)==='done';
 const fields=[['category','Категория A/B/C',e.c.role_type],['assortment','Чем торгует клиент',e.c.assortment],
  ['skuCount','Всего разных SKU',e.c.sku_count],['skuOur','Наших SKU',e.c.sku_our]];
 const next=boss()?'Запишите итог разговора и договорённость, затем закройте задачу.':
  'Запишите итог разговора. После обсуждения руководитель закроет задачу.';
 const status=a?.profile_confirmed_at
  ?'<div class="tr-note" role="status"><b>Профиль подтверждён</b>'+(closed?'':'<p>'+next+'</p>')+'</div>'
  :'<p class="tr-sub">Укажите категорию, ассортимент и оба количества. Можно указать 0 наших SKU.</p>';
 return '<div class="tr-stack"><h3>Карточка клиента</h3>'+status+'<div class="tr-fields">'+
  fields.map(([key,label,value])=>'<label>'+label+'<input '+(key.startsWith('sku')?'type="number" min="0" step="1" inputmode="numeric" ':'')+
   'data-tr-field="'+key+'" value="'+esc(d[key]??value??'')+'"></label>').join('')+
  '</div><div class="tr-row">'+button('Подтвердить данные карточки','save-profile',!a?.profile_confirmed_at)+
  (a?.profile_confirmed_at&&!closed?button('Перейти к итогу разговора','report',true):'')+'</div></div>';
}
async function saveProfile(e){
 const d=draft(e),uid=S.uid;
 const role_type=String(d.category??e.c.role_type??'').trim().toUpperCase().replace(/[АВС]/g,c=>({'А':'A','В':'B','С':'C'})[c]);
 const assortment=String(d.assortment??e.c.assortment??'').trim();
 const total=String(d.skuCount??e.c.sku_count??'').trim(),ours=String(d.skuOur??e.c.sku_our??'').trim();
 if(!['A','B','C'].includes(role_type))throw Error('Укажите категорию A, B или C.');
 if(assortment.length<2||assortment.length>1000)throw Error('Укажите, чем торгует клиент, от 2 до 1000 символов.');
 if(!/^\d+$/.test(total)||!/^\d+$/.test(ours)||Number(total)>2147483647||Number(ours)>Number(total)){
  throw Error('Укажите оба количества целыми числами. Наших SKU может быть от 0 до общего количества.');
 }
 const p={role_type,assortment,sku_count:Number(total),sku_our:Number(ours)};
 const saved=await rpc('crm_task_profile_v5',{p_task:e.t.id,p_profile:p});
 if(!saved?.saved)throw Error('CRM не подтвердила сохранение карточки. Обновите задачу и повторите.');
 if(uid!==currentProfile?.id)return;
 Object.assign(e.c,p);
 const a=assignment(e.t);
 if(a){a.profile_confirmed_at=new Date().toISOString();a.profile_evidence=p;}
 S.message='Профиль подтверждён.';
 await refresh();
}
function taskText(t){const text=String(t.text||t.expected_result||'');return text.length>320?'<details class="tr-full-text"><summary>Полный текст задачи</summary><p>'+esc(text)+'</p></details>':'<p>'+esc(text)+'</p>'; }
function taskNavigation(e,rows){const i=rows.findIndex(x=>x.key===e.key);return '<nav class="tr-row tr-between tr-task-nav" aria-label="Переход по задачам"><button data-tr="previous"'+(i<=0?' disabled':'')+'>← Предыдущая</button><span class="tr-sub">'+(i+1)+' из '+rows.length+'</span><button data-tr="next"'+(i>=rows.length-1?' disabled':'')+'>Следующая →</button></nav>';}
function clientEfficiency(e){
 const results=taskEntries(S.renderEntries).filter(row=>row.c.id===e.c?.id&&taskVisible(row.t)).map(stateOf)
   .filter(state=>!['pending','review','replaced','cancelled'].includes(state));
 const done=results.filter(state=>state==='done').length;
 return '<details class="tr-client-efficiency"><summary aria-label="Выполнение задач по клиенту">✦ '+
  (results.length?Math.round(done/results.length*100)+'%':'—')+
  '</summary><small>'+(results.length?'Выполнено '+done+' из '+results.length+' задач за выбранную неделю.':'На выбранную неделю задач нет.')+'</small></details>';
}
function taskTab(label,key){
 const selected=S.sub===key;
 return '<button type="button" data-tr="'+key+'" aria-pressed="'+selected+'" class="'+(selected?'tr-selected':'')+'">'+label+'</button>';
}
const assignedControlDay=a=>plus(a.week_start,4);
function controlDate(e,c=contract(e.t)){
 return c?.control_at?minskDay.format(new Date(c.control_at)):e.a?.week_start?assignedControlDay(e.a):e.t?.due_date;
}
function absenceDeadline(t,a,c){
 if(typeof taskAbsenceGraceDate!=='function'||!t||(!a&&!c&&t.source==='context_assignment'))return null;
 const control=controlDate({t,a},c||null),routeDay=taskRouteDay(a,c);
 const dates=[...new Set([control,routeDay].filter(Boolean))];
 const grace=dates.map(due_date=>taskAbsenceGraceDate({...t,due_date})).filter(Boolean).sort().pop();
 return grace&&(!control||grace>=control)?grace:null;
}
function taskDates(e,c){
 const control=controlDate(e,c),routeDay=e.a?.route_day||e.r?.visit_date;
 const grace=absenceDeadline(e.t,e.a,c);
 const dates=[routeDay?'Маршрут · '+pretty(routeDay):'',
  control?(c?'Проверка отгрузки к ':'Срок · ')+pretty(control):'',
  grace&&grace>=day()&&awaitingWork(stateOf(e,c))?'Отсрочка из-за отсутствия до '+pretty(grace):''];
 return dates.filter(Boolean).concat(e.r?.address||e.c?.address||[]).map(esc).join(' · ');
}
const dueClock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const dueDay=d=>d?d.split('-').reverse().join('.'):'';
function dueMoment(value){
 const time=Date.parse(value||'');
 return Number.isFinite(time)?dueClock.format(new Date(time))+' (Минск)':'';
}
function deadlineText(e,c){
 const control=controlDate(e,c),grace=absenceDeadline(e.t,e.a,c);
 const context=e.t.source==='context_assignment'&&dueMoment(e.t.ai_selection_context?.due_at);
 const planned=c?dueMoment(c.control_at):context||dueDay(control);
 if(grace&&(grace>control||c&&grace===control))return dueDay(grace)+' включительно, отсрочка по отсутствию (исходный контроль '+planned+')';
 return planned||'срок не указан';
}
function profileGaps(card){
 const category=String(card.role_type||'').trim().toUpperCase().replace(/[АВС]/g,c=>({'А':'A','В':'B','С':'C'})[c]);
 const assortment=String(card.assortment||'').trim(),total=String(card.sku_count??''),ours=String(card.sku_our??'');
 return [!['A','B','C'].includes(category)&&'категория', (assortment.length<2||assortment.length>1000)&&'ассортимент',
  !/^\d+$/.test(total)&&'всего SKU', (!/^\d+$/.test(ours)||Number(ours)>Number(total))&&'наших SKU'].filter(Boolean);
}
function prospectStage(a){return ({profile:'Профиль',proposal:'Предложение',decision:'Решение'})[a?.stage]||'Переговоры';}
function overdueReason(e,c){
 if(c){
  if(c.cutoff_state==='partial')return 'К контрольному сроку 1С подтвердила только часть плана отгрузки.';
  if(c.cutoff_state==='not_achieved')return 'К контрольному сроку 1С не подтвердила отгрузку по плану.';
  return 'Истёк срок проверки отгрузки по 1С. План полностью не подтверждён.';
 }
 if(e.a?.kind==='potential')return 'Истёк срок этапа «'+prospectStage(e.a)+'». Итог по задаче открыт.';
 if(e.t.source==='context_assignment')return 'Истёк срок поручения из чата. Результат ещё не отмечен.';
 if(e.t.source==='markdown_sale')return 'Истёк срок назначения на продажу уценённого товара.';
 return 'Истёк срок задачи. Результат ещё не отмечен.';
}
function directorDecision(e,c,f){
 if(c||e.a){
  if(c&&f?.next_week)return 'На неделю с '+dueDay(f.next_week)+' уже есть следующий план по этому юрлицу. Сверьте его и зафиксируйте итог прежнего плана.';
  if(c&&f?.all_refused)return 'В последнем отчёте отказ по всем позициям. Обсудите причину и согласуйте следующий контакт или закрытие с комментарием.';
  if(c&&f?.sent_to_1c)return 'В отчёте отмечена передача заявки в 1С. Сверьте позиции с фактической отгрузкой и согласуйте остаток плана.';
  if(f&&!f.visit_day&&(f.route_removed||f.absent_route)){
   const why=[f.route_removed&&'Точка снята с маршрута',f.absent_route&&'На дату визита оформлено отсутствие'].filter(Boolean).join('. ');
   return why+'. Уточните, кто принял клиента и когда состоится следующий контакт.';
  }
  if(e.a?.kind==='potential'){
   const visit=f?.visit_day?'Визит зарегистрирован '+dueDay(f.visit_day)+'. ':'';
   if(e.a.stage==='profile'){
    if(e.a.profile_confirmed_at)return visit+'Профиль подтверждён. Обсудите следующий шаг и сохраните «Итог разговора».';
    const card=client(e.t.client_id),missing=card&&profileGaps(card);
    if(missing?.length)return visit+'Попросите менеджера уточнить поля ('+missing.join(', ')+') и подтвердить профиль. Затем обсудите итог.';
    if(missing)return visit+'Поля карточки заполнены. Попросите менеджера подтвердить профиль по задаче и запишите «Итог разговора».';
    return visit+'Сверьте с менеджером карточку клиента, подтвердите этап и запишите «Итог разговора».';
   }
   return visit+(e.a.stage==='proposal'?'Уточните, какое предложение получил клиент. ':e.a.stage==='decision'?'Уточните решение клиента. ':'Сверьте результат визита. ')+'Согласуйте следующий шаг и запишите «Итог разговора».';
  }
  if(c)return (f?.visit_day?'Визит зарегистрирован '+dueDay(f.visit_day)+'. ':'')+
   (Number(c.progress_pct)>0?'Сверьте недопоставленные позиции и согласуйте срок остатка.':'Уточните у менеджера решение клиента и дату следующего контакта.');
 }
 if(e.t.source==='markdown_sale'){
  if(f?.stock==='sold')return 'В «Уценке» экземпляр отмечен проданным. Сверьте продажу с этим назначением и зафиксируйте итог.';
  if(f?.stock==='withdrawn')return 'Экземпляр в архиве, остаток 0. Сверьте причину выбытия и оформите итог назначения в «Уценке».';
  if(f?.stock==='available')return 'Экземпляр доступен, остаток '+f.quantity+' шт. Проверьте результат продажи и договоритесь о следующем действии.';
  return 'Сверьте назначение и остаток в «Уценке». Уточните у менеджера результат продажи или причину выбытия.';
 }
 if(e.t.source==='context_assignment')return 'Запросите результат у исполнителя и попросите его обновить статус поручения в исходном чате.';
 return 'Сверьте с исполнителем ожидаемый результат и согласуйте следующее действие и его срок.';
}
let directorFacts=new Map();
function overdueExplanation(e,detail=false){
 const c=contract(e.t);
 const due=deadlineText(e,c);
 const extra=detail&&e.t.due_date&&e.t.due_date!==controlDate(e,c)?' · Дата в карточке '+dueDay(e.t.due_date):'';
 const progress=c&&Number.isFinite(Number(c.progress_pct))&&c.progress_pct!=null?' Сейчас выполнено '+Number(c.progress_pct).toLocaleString('ru-RU')+'%.':'';
 return '<span class="tr-overdue-info"><span><strong>Просрочено</strong> · '+esc(overdueReason(e,c)+progress)+'</span>'+
  '<span>Срок · '+esc(due+extra)+'</span><span>Ответственный · '+esc(e.t.manager_name||'не назначен')+'</span>'+
  (boss()?'<span><strong>Директору</strong> · <span data-tr-director-for="'+esc(e.t.id)+'">'+esc(directorDecision(e,c,directorFacts.get(e.t.id)))+'</span></span>':'')+'</span>';
}
function taskListRow(e){
 const selected=e.key===S.selected;
 return '<button class="tr-client '+(selected?'tr-selected':'')+'" data-tr="select" aria-current="'+selected+'" data-value="'+esc(e.key)+'"><b>'+esc(e.c.name)+'</b>'+
  '<span class="tr-client-title">'+esc(e.t.title||String(e.t.text||'Задача').slice(0,160))+'</span>'+
  (overdue(e.t)?overdueExplanation(e):'<span class="tr-sub">Ответственный · '+esc(e.t.manager_name||'не назначен')+' · '+esc(deadlineText(e,contract(e.t)))+'</span>'+
   (boss()?'<span class="tr-sub">Директору · '+esc(directorGuidance(e))+'</span>':''))+label(e)+'</button>';
}
async function loadDirectorFacts(root,visible){
 if(!boss()||!allowed()||['triovist','payment_executor','service_manager'].includes(currentProfile.access_scope))return;
 const cache=directorFacts,actor=S.uid,rows=new Map();
 for(const e of visible){
  if(e?.t&&!cache.has(e.t.id)&&overdue(e.t)&&(e.a||contract(e.t)||e.t.source==='markdown_sale'&&e.t.ai_selection_context?.markdown_item_id)){
   rows.set(e.t.id,e);
   cache.set(e.t.id,null);
  }
 }
 if(!rows.size)return;
 const isCurrent=()=>cache===directorFacts&&actor===currentProfile?.id&&boss();
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000),signal=controller.signal;
 const apply=(id,facts)=>{
  if(!isCurrent()||!rows.has(id))return;
  cache.set(id,facts);
 };
 const tasks=[...rows.values()].filter(e=>e.a||contract(e.t)).map(e=>e.t.id);
 const requests=[];
 for(let i=0;i<tasks.length;i+=50){
  requests.push((async()=>{
   const {data,error}=await abortable(db.rpc('crm_task_director_facts_v1',{p_tasks:tasks.slice(i,i+50)}),signal);
   if(!error&&Array.isArray(data))for(const fact of data)apply(fact.task_id,fact);
  })());
 }
 for(const e of rows.values()){
  if(e.t.source!=='markdown_sale'||!e.t.ai_selection_context?.markdown_item_id)continue;
  requests.push((async()=>{
   const {data,error}=await abortable(db.rpc('markdown_item_detail_v1',{p_item_id:e.t.ai_selection_context.markdown_item_id}),signal);
   if(error||!data?.assignments?.some(a=>a.task_id===e.t.id&&a.manager_name===e.t.manager_name))return;
   const item=data.item,quantity=item?.quantity==null?null:Number(item.quantity);
   if(item?.status==='sold')apply(e.t.id,{stock:'sold'});
   if(item?.status==='archived'&&quantity===0)apply(e.t.id,{stock:'withdrawn'});
   if(item?.is_active&&item.status==='active'&&quantity>0)apply(e.t.id,{stock:'available',quantity});
  })());
 }
 try{
  await Promise.allSettled(requests);
  if(!isCurrent())return;
  for(const slot of root.querySelectorAll('[data-tr-director-for]')){
   const e=rows.get(slot.dataset.trDirectorFor);
   if(e&&cache.get(e.t.id))slot.textContent=directorDecision(e,contract(e.t),cache.get(e.t.id));
  }
 }finally{clearTimeout(timer);}
}

function directorGuidance(e){
 if(!boss()||!e.t)return '';
 const c=contract(e.t),state=stateOf(e,c);
 if(['done','recorded','replaced','cancelled'].includes(state))return 'Действий по просрочке не требуется. Итог доступен в истории задачи.';
 if(state==='pending')return 'Проверьте предложенную задачу перед утверждением.';
 if(state==='review')return 'Проверьте историю задачи и определите, требуется ли продолжение.';
 if(state==='check')return 'Проверьте сообщение о расхождении и данные отчёта 1С.';
 const grace=absenceDeadline(e.t,e.a,c);
 if(grace&&grace>=day())return 'Действует отсрочка по отсутствию до '+dueDay(grace)+'. При необходимости согласуйте замещение.';
 if(e.a?.kind==='potential')return 'Обсудите результат визита с менеджером и сохраните договорённость в разделе «Итог разговора».';
 if(c)return 'К контрольному сроку сверьте выполнение плана отгрузки по 1С.';
 if(e.t.source==='context_assignment')return 'К указанному времени запросите результат у исполнителя поручения.';
 if(e.t.source==='markdown_sale')return 'Сверьте остаток и результат продажи с назначением в «Уценке».';
 return 'К сроку проверьте с исполнителем ожидаемый результат.';
}
function detail(e,rows){if(!e)return S.loaded&&!S.busy&&!needsData()?'<section class="tr-panel tr-detail-panel">Выберите задачу.</section>':'';const a=assignment(e.t),c=contract(e.t),d=draft(e);return '<section class="tr-panel tr-stack tr-detail-panel">'+taskNavigation(e,rows)+button('← Задачи','back',false,'tr-mobile-back')+'<div class="tr-row tr-between"><h3>'+esc(e.c?.name||'Клиент')+'</h3>'+clientEfficiency(e)+label(e)+'</div><div class="tr-sub">'+esc(e.r?.manager_name||e.t?.manager_name)+' · '+taskDates(e,c)+'</div>'+(S.view==='tasks'?'<div data-stock-client="'+esc(e.c?.id)+'"></div>':'')+'<div class="tr-row">'+button(S.view==='history'?'Лера · по задаче':'Лера · перед визитом','brief',true)+taskTab('Задача','shipment')+(e.r&&(!w.crmShelfCount||shelfRoute(e.r,e.c))?taskTab(w.crmShelfCount?'Сверка полки':'Полка · обязательно','shelf'):'')+(e.t?taskTab('Итог разговора','report'):'')+(a?.kind==='potential'?taskTab('Карточка клиента','profile'):'')+'</div>'+(e.t&&overdue(e.t)?overdueExplanation(e,true):S.sub==='shipment'&&boss()&&e.t?'<p class="tr-note">'+esc(directorGuidance(e))+'</p>':'')+(S.view==='generate'&&!e.t&&S.sub==='shipment'?createForm(e):S.sub==='shelf'?shelf(e):S.sub==='profile'?profileForm(e):S.sub==='report'?(boss()&&w.crmVisitReviewV2?'<div data-tr-visit-review="'+esc(e.t.id)+'"></div>':report(e)):'<h3>'+esc(e.t?.title||String(e.t?.text||'Задача').slice(0,160))+'</h3>'+(a?.kind==='potential'?'<p>'+esc(e.t.expected_result)+'</p>'+(e.t.basis?'<p class="tr-note">'+esc(e.t.basis)+'</p>':'')+button('Проверить карточку клиента','profile'):(a||c?productRows(e.t)+(e.t.basis?'<details><summary>Основание задачи</summary><p>'+esc(e.t.basis)+'</p></details>':''):taskText(e.t)))+(e.t?directorClosure(e,c)+historyDetail(e):'')+(c?'<div class="tr-sub">Контроль: '+esc(new Date(c.control_at).toLocaleString('ru-RU',{timeZone:'Europe/Minsk'}))+'. Отгрузка проверяется по 1С.</div>'+(c.check_issue?'<div class="tr-note">'+esc(c.check_issue)+'</div>':''):'')+(a?.kind==='work'?'<div class="tr-sub">Предложите выбранные позиции, запишите решение и согласуйте отгрузку или самовывоз.</div>':''))+(S.sub==='profile'?'':'<label>Лера · вопрос или поручение<input data-tr-field="question" value="'+esc(d.question||'')+'" placeholder="Подготовь задачу / запиши договорённость…"></label><div class="tr-row">'+button('Спросить Леру','ask-lera')+button(S.recording?'Остановить':'Продиктовать',S.recording?'stop-voice':'question-voice')+'</div>'+(d.agentProposal&&S.view!=='generate'?button('Подтвердить действие Леры','confirm-agent-task',true):'')+(d.agentProposal?button('Отменить предложение','cancel-agent-task'):'')+(d.pending?'<div class="tr-note" role="status">Лера проверяет данные выбранной задачи…</div>':'')+(d.answer?'<div class="tr-note" aria-live="polite">'+esc(d.answer).replace(/\n/g,'<br>')+'</div>':''))+'</section>';}
function mountTaskShell(page){
 page.classList.add('tasksv4-active');
 let root=document.getElementById(ID);
 if(root)return root;
 root=document.createElement('section');
 root.id=ID;
 root.innerHTML='<div class="tr-panel"><h2>Задачи</h2><p role="status">Загружаю задачи…</p></div>';
 page.appendChild(root);
 bind(root);
 return root;
}
function paint(){const page=document.getElementById('page-tasks');if(!page)return;if(!allowed()){page.classList.remove('tasksv4-active');document.getElementById(ID)?.remove();stopRecording();return;}
 resetTaskActor();
 const render=()=>paintWorkspace(page);
 const deadlineIndex=w.RESANTA_ROUTE_TASK_DEADLINE_TRUTH_V2273215?.withIndex;
 if(deadlineIndex)deadlineIndex(render);else render();
}
function paintWorkspace(page){
 const root=mountTaskShell(page);root.classList.toggle('tr-client-open',S.mobile);
 saveWorkspaceFilters();
 const previousShelf=root.querySelector('[data-tr-shelf-host]'),previousReview=root.querySelector('[data-tr-visit-review]');
 const routes=currentRoutes(),dates=[...new Set(routes.map(r=>r.visit_date))].sort();if(!S.date||!dates.includes(S.date))S.date=dates[0]||'';
 const all=allEntries(),rows=entries(all),e=selected(rows);
 if(e&&S.selected!==e.key){S.selected=e.key;S.sub='shipment';}
 S.renderRows=rows;S.renderEntries=all;
 const weekly=taskEntries(all).filter(e=>stateOf(e)!=='pending');
 const overdueOnly=S.view==='tasks'&&S.status==='overdue';
 const summary=S.view==='control'||S.summaryOpen&&!overdueOnly?metrics(weekly)+managerBars(weekly):'';
 const managers=S.managers.map(x=>x.name);
 const batchScroll=root.querySelector('.tr-modal')?.scrollTop||0,listScroll=root.querySelector('.tr-list')?.scrollTop||0;
 const batchFocus=document.activeElement?.dataset?.batchField?{field:document.activeElement.dataset.batchField,row:document.activeElement.dataset.row,item:document.activeElement.dataset.item,caret:document.activeElement.selectionStart}:null;
 const focused=document.activeElement;
 const searchField=['data-tr-search','data-tr-shelf-search'].find(attr=>focused?.hasAttribute?.(attr));
 const caret=searchField?[focused.selectionStart,focused.selectionEnd]:null;
 root.innerHTML='<div class="tr-row tr-between"><h2>Задачи</h2><div class="tr-row">'+(boss()?button('Сформировать из маршрута','generate',true):'')+button('Обновить','refresh')+'</div></div><div class="tr-row"><label>Неделя<input type="date" data-tr-week value="'+S.week+'"></label>'+(boss()&&S.view!=='shelf'?'<label>Менеджер<select data-tr-manager><option value="">Все менеджеры</option>'+managers.map(m=>'<option'+(m===S.manager?' selected':'')+'>'+esc(m)+'</option>').join('')+'</select></label>':'')+'<label>Тип клиента<select data-tr-kind><option value="">Все</option><option value="work"'+(S.kind==='work'?' selected':'')+'>Рабочие</option><option value="potential"'+(S.kind==='potential'?' selected':'')+'>Потенциальные</option></select></label></div><div class="tr-row">'+[['tasks','Задачи'],...(w.crmShelfCount?[['shelf','Сверка полки']]:[]),['control','Контроль'],['history','История']].map(([k,n])=>'<button data-tr="view" data-value="'+k+'" class="'+(S.view===k?'tr-selected':'')+'">'+n+'</button>').join('')+'</div>'+(S.view==='control'?summary:overdueOnly?'':'<details class="tr-summary"'+(S.summaryOpen?' open':'')+'><summary>Выполнение за неделю · графики и проценты</summary>'+summary+'</details>')+
 (S.feedReady&&!S.feed?'<div class="tr-sub">Нет подтверждённых данных отчёта 1С</div>':'')+
 (S.error?'<div class="tr-error" role="alert">'+esc(S.error)+'</div>':'')+(S.message?'<div class="tr-ok" role="status">'+esc(S.message)+'</div>':'')+
 (S.view==='shelf'?shelfWorkspace():(overdueOnly?'':routeAgenda(routes,all))+listFilters()+
 (S.view==='control'?'<section class="tr-panel tr-stack"><h3>Контроль выполнения</h3>'+controlTable(rows)+'</section>':'')+
 '<div class="tr-grid"><section class="tr-panel tr-stack tr-client-panel"><h3>'+esc(S.view==='history'?'История всех задач':(deadlineGroups[S.status]||(S.status==='unfinished'?'Задачи к выполнению':'Задачи')))+' · '+(hasWorkspaceRows()?rows.length:S.error?'данные недоступны':'…')+'</h3><div class="tr-list">'+rows.slice(0,S.limit).map(taskListRow).join('')+(rows.length>S.limit?button('Показать ещё 50','more'):'')+(rows.length?'':'<div class="tr-sub">'+(S.busy||needsData()&&!S.error?'Загружаю задачи…':S.error?'Не удалось загрузить задачи. Нажмите «Обновить».':'По выбранным условиям задач нет. Измените фильтры.')+'</div>')+'</div></section>'+detail(e,rows)+'</div>')+batchHtml();
 if(S.view!=='shelf')void loadDirectorFacts(root,[...rows.slice(0,S.limit),e]);
 if(S.view==='tasks')void w.crmStockAdvice?.mount(root);
 if(S.view==='shelf')updateShelfWorkspace(root,previousShelf);
 else mountShelf(root,previousShelf);
 const slot=root.querySelector('[data-tr-visit-review]');
 if(slot&&previousReview?.dataset.trVisitReview===slot.dataset.trVisitReview)slot.replaceWith(previousReview);
 else if(slot)w.crmVisitReviewV2.mount(slot,{taskId:slot.dataset.trVisitReview});
 const modal=root.querySelector('.tr-modal');if(modal)modal.scrollTop=batchScroll;
 if(batchFocus){const f=[...root.querySelectorAll('[data-batch-field]')].find(x=>x.dataset.batchField===batchFocus.field&&x.dataset.row===batchFocus.row&&x.dataset.item===batchFocus.item);if(f){f.focus({preventScroll:true});try{f.setSelectionRange(batchFocus.caret,batchFocus.caret)}catch{}}}
 const list=root.querySelector('.tr-list');if(list)list.scrollTop=listScroll;
 if(searchField){const input=root.querySelector('['+searchField+']');input?.focus({preventScroll:true});if(caret[0]!=null)input?.setSelectionRange?.(...caret);}
 if(needsData()&&!S.error)void refresh();}
// Route preparation is a separate review window; the task list only contains assigned work.
const emptyBatchCost=()=>({input_tokens:0,output_tokens:0,cached_input_tokens:0,model_calls:0,cost_usd:0,reported:false});
const B={open:false,phase:'',busy:false,stop:false,manager:'',date:'',week:'',rows:[],step:'manager',saved:new Map(),reopen:false,cost:emptyBatchCost(),costEpoch:0,coverage:null,coverageManager:'',coverageWeek:'',coverageError:''};
const batchRequestId=()=>w.crypto?.randomUUID?.()||'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const n=Math.floor(Math.random()*16);return (c==='x'?n:(n&3)|8).toString(16)});
function batchCost(response,epoch){if(epoch!==B.costEpoch)return;const usage=response?.usage;if(!usage)return;B.cost.reported=true;if(response.cache_hit||response.cached)return;for(const key of ['input_tokens','output_tokens','cached_input_tokens','model_calls','cost_usd']){const n=Number(usage[key]);if(Number.isFinite(n)&&n>0)B.cost[key]+=n;}}
const batchWorkspace=(action,e,payload={})=>{const epoch=B.costEpoch;return workspace(action,e,payload,response=>batchCost(response,epoch));};
function batchCostHtml(){return '<details class="tr-sub tr-batch-cost"><summary>Расход этого открытия: '+(B.cost.reported?esc(B.cost.cost_usd.toFixed(6).replace('.',','))+' $':'сведения ещё не получены')+'</summary>Вызовов модели: '+B.cost.model_calls+' · вход: '+B.cost.input_tokens+' · выход: '+B.cost.output_tokens+' · из кеша: '+B.cost.cached_input_tokens+' токенов. Поиск в прайсе и проверка плана не вызывают платную подготовку.</details>';}
function manualBatchPlan(row){row.plan={version:5,operation:'create',client_id:row.e.c.id,route_id:row.e.r.id,manager_name:row.e.r.manager_name,route_day:row.e.r.visit_date,title:'',basis:'',expected_result:'',stage:row.e.c.client_status==='Потенциальный'?'profile':'shipment',items:[]};row.selected=false;row.edit=true;row.error='';row.status='Ручной черновик';}
function reviewedBatchPlan(row,response){if(response?.persistence)row.persistence=response.persistence;row.pending=response?.mode==='pending';if(response?.mode==='existing_draft'){row.draftRef=response.draft_ref;row.selected=false;row.edit=false;row.error='';row.status='Черновик по юрлицу сохранён для другого визита';return false;}if(response?.mode==='existing'){row.done=true;row.selected=false;row.edit=false;row.error='';row.existing=response.existing||{};row.status=row.existing.reason==='legal_week'?'У юрлица уже есть задача на этой неделе':'Задача по этому визиту уже поставлена';return false;}if(row.pending){row.selected=false;row.status='Подготовка уже идёт. Продолжите позже: повторной оплаты не будет.';row.error='';return false;}if(response?.draft&&['prepared','editable'].includes(response.mode)){row.plan={...response.draft,items:Array.isArray(response.draft.items)?response.draft.items:[]};const moved=response.persistence?.scope_changed===true;row.selected=response.mode==='prepared'&&!!response.approval_token&&!moved;row.edit=moved||response.mode==='editable'||!row.selected||row.edit;row.notice=moved?'Визит перенесён. Проверьте сохранённое предложение':response.persistence?.reused?'Восстановлен сохранённый проект'+(response.persistence.created_at?' · '+pretty(String(response.persistence.created_at).slice(0,10)):''):'';row.status=moved?'Проверьте сохранённое предложение':row.selected?'Готово':'Нужно исправить черновик';row.error=row.selected||moved&&response.mode==='prepared'?'':errorText(response.validation_error||response.question||'TASK_TARGETS_INVALID');return row.selected;}row.selected=false;row.edit=!!row.plan;row.status='Нужно уточнение';row.error=errorText(response?.question||response?.validation_error||'Недостаточно данных для предложения');return false;}
const batchSavedKey=(manager,date,week=S.week)=>manager+'|'+(date==='week'?week+'|week':date);
function saveBatch(){if(B.rows.length&&B.manager&&B.date)B.saved.set(batchSavedKey(B.manager,B.date,B.week||S.week),B.rows);}
function batchRoutes(){return values('routes').filter(r=>r.visit_date>=S.week&&r.visit_date<=plus(S.week,6)&&!r.removed&&!r.is_office_day&&(r.approved||r.review_status==='approved')&&S.managers.some(m=>m.name===r.manager_name));}
function batchEntries(manager,date){if(!B.coverage||B.coverageManager!==manager||B.coverageWeek!==S.week)return [];const seen=new Set(),entries=batchRoutes().filter(r=>r.manager_name===manager&&(date==='week'||r.visit_date===date)&&!network(r)).sort((a,b)=>a.visit_date.localeCompare(b.visit_date)||(a.sort_order||0)-(b.sort_order||0)).flatMap(r=>routeIds(r).map(id=>({key:'r:'+r.id+':'+id,c:client(id),r}))).filter(e=>{e.coverage=B.coverage.find(x=>x.route_id===e.r.id&&x.client_id===e.c?.id);if(!e.c||e.c.manager_name!==manager||!['Рабочий','Потенциальный'].includes(e.c.client_status)||seen.has(e.key)||!e.coverage||e.coverage.existing||S.assignments.some(a=>a.route_id===e.r.id&&a.client_id===e.c.id&&!a.cancelled))return false;seen.add(e.key);return true;});const owners=new Map();for(const e of entries){const ref=e.coverage.draft_ref;if(ref&&(ref.route_id!==e.r.id||ref.client_id!==e.c.id))e.draftRef=ref;if(e.c.client_status==='Рабочий'&&e.coverage.legal_key){const key=e.coverage.legal_key,owner=owners.get(key);if(ref){owners.set(key,ref);}else if(!owner)owners.set(key,{route_id:e.r.id,client_id:e.c.id,route_day:e.r.visit_date,manager_name:e.r.manager_name,state:'local'});}}for(const e of entries){const ref=e.c.client_status==='Рабочий'?owners.get(e.coverage.legal_key):null;if(ref&&(ref.route_id!==e.r.id||ref.client_id!==e.c.id))e.draftRef=ref;}return entries;}
async function loadBatchCoverage(manager){B.busy=true;B.phase='coverage';B.coverage=null;B.coverageManager=manager;B.coverageWeek=S.week;B.coverageError='';B.step='coverage';paint();try{const rows=await rpc('crm_task_route_coverage_v1',{p_manager:manager,p_week:S.week});if(!Array.isArray(rows))throw Error('Не удалось проверить уже поставленные задачи.');B.coverage=rows;}catch(e){B.coverageError=errorText(e);}finally{B.busy=false;B.phase='';B.step='day';if(B.reopen){B.reopen=false;openBatch();}paint();}return !!B.coverage;}
function savedBatchRow(e){for(const rows of B.saved.values()){const old=rows.find(x=>x.e.key===e.key&&x.e.r.visit_date===e.r.visit_date&&x.e.r.manager_name===e.r.manager_name);if(old)return old;}return null;}
const batchPeriod=()=>B.date==='week'?pretty(B.week)+' — '+pretty(plus(B.week,6)):pretty(B.date);
function openBatch(){if(!boss())throw Error('TASK_CREATE_FORBIDDEN');stopRecording();if(!B.open){B.cost=emptyBatchCost();B.costEpoch++;}B.open=true;if(B.busy){B.stop=true;B.reopen=true;B.step='waiting';}else{saveBatch();B.rows=[];B.step='manager';B.manager='';B.date='';B.stop=false;}S.view='tasks';}
function batchButton(text,action,value='',disabled=false){return '<button type="button" data-tr="batch-'+action+'" data-value="'+esc(value)+'"'+(disabled?' disabled':'')+'>'+esc(text)+'</button>';}
function batchHtml(){if(!B.open)return '';const routes=batchRoutes(),ready=B.rows.filter(x=>x.plan&&x.selected&&!x.done&&!x.draftRef),done=B.rows.filter(x=>x.done).length;
 let body='';
 if(B.step==='coverage')body='<p role="status">Проверяю уже поставленные задачи и сохранённые черновики. Платной подготовки нет.</p>';
 else if(B.step==='waiting')body='<p>Завершаю текущую операцию. Затем откроется выбор маршрута.</p>';
 else if(B.step==='manager')body='<h3>1. Выберите менеджера</h3><p>'+esc(pretty(S.week))+' — '+esc(pretty(plus(S.week,6)))+'</p>'+S.managers.map(m=>batchButton(m.name,'manager',m.name)).join('');
 else if(B.step==='day'){const rs=routes.filter(r=>r.manager_name===B.manager),dates=[...new Set(rs.map(r=>r.visit_date))].sort(),choice=(d,label)=>{const es=batchEntries(B.manager,d),n=es.filter(e=>!e.draftRef).length,refs=es.length-n;return batchButton(label+' · '+n+' без задачи'+(refs?' · '+refs+' связанных визитов':''),'day',d,!es.length)};body='<h3>2. Выберите день или всю неделю · '+esc(B.manager)+'</h3><p class="tr-note">Только без поставленной задачи. Уже поставленные задачи не готовятся повторно. На одно юрлицо — одна задача недели; остальные визиты сохраняются.</p>'+(B.coverageError?'<p class="tr-error">'+esc(B.coverageError)+'</p>'+batchButton('Повторить бесплатную проверку','coverage'):((dates.length?choice('week','Вся неделя'):'')+dates.map(d=>choice(d,pretty(d))).join('')))+(dates.length?'':'<p>На выбранную неделю нет утверждённых маршрутов.</p>')+batchButton('← Менеджеры','back');}
 else {body='<h3>'+esc(B.manager)+' · '+esc(batchPeriod())+'</h3><div role="status" aria-live="polite">'+(B.busy?'Лера готовит маршрут… ':B.rows.some(x=>(!x.plan||x.pending)&&!x.done&&!x.draftRef)?'Остались неподготовленные клиенты. ':'Подготовка маршрута завершена. ')+'Готово к утверждению: '+ready.length+' · Уже есть задачи: '+done+' · Всего клиентов: '+B.rows.length+'</div><div class="tr-sub">Сохранённые черновики восстанавливаются без повторной оплаты. Продолжение проверяет только неподготовленных клиентов.</div><div class="tr-sub">Пересчёт полки нужен через два месяца после сохранения предыдущей сверки. Рабочие задачи подтверждает 1С; потенциальные — по результату этапа.</div><div class="tr-row">'+batchButton('Утвердить выбранные задачи','approve','',B.busy||B.rows.some(x=>x.busy)||!ready.length)+batchButton('Продолжить неподготовленные','retry','',B.busy||!B.rows.some(x=>(!x.plan||x.pending)&&!x.done&&!x.draftRef))+batchButton('← Выбрать другой маршрут','back','',B.busy)+'</div>'+B.rows.map((x,i)=>'<article class="tr-panel tr-stack"><div class="tr-row tr-between"><b>'+esc(x.e.c.name)+'</b>'+tag(x.e.c.client_status)+'</div><div class="tr-sub">'+esc(pretty(x.e.r.visit_date))+' · '+esc(x.e.r.address||x.e.c.address||'Адрес не указан')+'</div>'+(S.assignments.some(a=>a.route_id===x.e.r.id&&a.client_id!==x.e.c.id&&!a.cancelled)?'<div class="tr-note">По связанной торговой точке уже есть задача. Проверяем связь с этой карточкой.</div>':'')+(w.crmVisitReviewV2?batchButton(x.reviewHistory?'Скрыть историю':'Предыдущие визиты и договорённости','visit-history',i)+(x.reviewHistory||''):'')+(x.notice?'<div class="tr-note" role="status">'+esc(x.notice)+'</div>':'')+(x.pending?'<div class="tr-note">'+esc(x.status)+'</div>':'')+(x.draftRef?'<div class="tr-note">Черновик по юрлицу готовится для визита '+esc(pretty(x.draftRef.route_day))+'. Текущий визит и полка сохранены отдельно.</div>'+batchButton('Открыть исходный черновик','open-draft',i,B.busy||x.busy):x.done?'<div class="tr-ok">'+esc(x.status||'Задача уже поставлена')+(x.existing?.route_day?' · '+esc(pretty(x.existing.route_day)):'')+'</div>':x.plan?'<label class="tr-row"><input type="checkbox" data-batch-field="selected" data-row="'+i+'"'+(x.selected?' checked':'')+(B.phase==='approve'||x.busy?' disabled':'')+'> Включить в утверждение</label><b>'+esc(x.plan.title)+'</b>'+(x.plan.items||[]).map((v,j)=>'<div class="tr-product"><div>'+esc(v.sku)+' · '+esc(v.product)+'<div class="tr-sub">'+esc(v.reason||'')+'</div></div><label>Штук<input type="number" min="1" data-batch-field="qty" data-row="'+i+'" data-item="'+j+'" value="'+esc(v.qty)+'"'+(B.phase==='approve'||x.busy?' disabled':'')+'></label></div>').join('')+(!x.plan.items?.length?'<p>'+esc(x.plan.expected_result)+'</p>':'')+'<details><summary>Обоснование и изменение задачи</summary>'+[['title','Цель'],['basis','Основание'],['expected_result','Ожидаемый результат']].map(([k,n])=>'<label>'+n+'<textarea data-batch-field="'+k+'" data-row="'+i+'"'+(B.phase==='approve'||x.busy?' disabled':'')+'>'+esc(x.plan[k])+'</textarea></label>').join('')+'</details>'+batchButton(x.edit?'Свернуть изменения':'Изменить','edit',i,B.phase==='approve'||x.busy)+batchButton(x.selected?'Не ставить':'Включить в утверждение','toggle',i,B.phase==='approve'||x.busy)+(x.edit?batchEditor(x,i):''):'<div>'+esc(x.status||'Ожидает подготовки')+'</div>'+(x.error&&!x.pending?batchButton('Составить вручную','manual',i,B.busy||x.busy):''))+(x.error?'<div class="tr-error">'+esc(x.error)+'</div>':'')+'</article>').join('');}
 return '<div class="tr-modal-shade"><section class="tr-modal tr-panel tr-stack" role="dialog" aria-modal="true" aria-label="Сформировать задачи из маршрута"><div class="tr-row tr-between"><h2>Сформировать задачи из маршрута</h2>'+batchButton(B.busy?'Остановить и закрыть':'Закрыть','close')+'</div>'+(S.error?'<div class="tr-error">'+esc(S.error)+'</div>':'')+body+batchCostHtml()+'</section></div>';
}
function batchEditor(row,i){return '<section class="tr-stack tr-note"><h3>Изменить задачу</h3>'+[['title','Цель'],['basis','Основание'],['expected_result','Ожидаемый результат']].map(([k,n])=>'<label>'+n+'<textarea data-batch-field="'+k+'" data-row="'+i+'">'+esc(row.plan[k])+'</textarea></label>').join('')+(row.e.c.client_status==='Потенциальный'?'<label>Этап<select data-batch-field="stage" data-row="'+i+'">'+[['profile','Профиль'],['proposal','Предложение'],['decision','Решение']].map(([v,n])=>'<option value="'+v+'"'+(row.plan.stage===v?' selected':'')+'>'+n+'</option>').join('')+'</select></label>':'')+row.plan.items.map((v,j)=>'<div class="tr-row"><span>'+esc(v.sku)+' · '+esc(v.product)+'</span>'+batchButton('Заменить','replace',i+':'+j)+batchButton('Убрать','remove',i+':'+j)+'</div>').join('')+(row.e.c.client_status==='Рабочий'?'<label>Найти товар по артикулу или названию<input data-batch-field="query" data-row="'+i+'" value="'+esc(row.query||'')+'" placeholder="Конвектор, тепловая пушка или SKU"></label><label><input type="checkbox" data-batch-field="onShelf" data-row="'+i+'"'+(row.onShelf?' checked':'')+'> Есть в наличии в ТТ</label>'+batchButton('Найти товары','catalog',i)+(row.replace!=null?'<p>Выберите замену для '+esc(row.plan.items[row.replace]?.sku||'позиции')+'</p>':'')+(row.catalog||[]).map((v,j)=>'<div class="tr-product"><div>'+esc(v.sku)+' · '+esc(v.product)+'<div class="tr-sub">'+(v.on_shelf?'Есть в наличии в ТТ':'На складе: '+esc(v.available)+' шт.')+'</div></div>'+(v.on_shelf?'':batchButton(row.replace!=null?'Заменить':'Добавить','pick',i+':'+j,v.available!=null&&Number(v.available)<=0))+'</div>').join('')+'<label>Основание для несезонного товара, если он нужен<input data-batch-field="exception" data-row="'+i+'" value="'+esc(row.exception||'')+'" placeholder="Например: клиент подтвердил заказ на эту позицию"></label>':'')+batchButton('Проверить товары и план','validate',i)+'<div class="tr-sub">Поиск и проверка не расходуют платные запросы к Лере.</div><label>Поручение Лере по этой задаче<textarea data-batch-field="request" data-row="'+i+'">'+esc(row.request||'')+'</textarea></label>'+'<p class="tr-sub">Пересборка — новый платный запрос только по этому клиенту. Сначала напишите, что изменить. Для исправления товаров используйте бесплатный поиск и проверку выше.</p>'+batchButton('Лера, пересобери предложение','replan',i)+'</section>';}

async function prepareBatch(){B.phase='prepare';B.busy=true;B.stop=false;paint();try{for(const row of B.rows){if(B.stop||!B.open)break;if(row.done||row.draftRef||row.plan&&!row.pending)continue;row.error='';row.status='Лера анализирует клиента…';paint();try{reviewedBatchPlan(row,await batchWorkspace('prepare_plan_v5',row.e,{request_id:row.regeneration?.request_id||(row.prepareRequestId||(row.prepareRequestId=batchRequestId()))}));}catch(e){row.status='Не подготовлено';row.error=errorText(e);}paint();}}finally{B.phase='';B.busy=false;if(B.reopen){B.reopen=false;openBatch();}paint();}}
async function batchAction(action,value){if(!boss())throw Error('TASK_CREATE_FORBIDDEN');if(B.phase==='approve'||B.busy&&!['batch-edit','batch-toggle','batch-remove','batch-replace','batch-catalog','batch-pick','batch-replan','batch-validate','batch-visit-history'].includes(action))return;
 const parts=String(value||'').split(':'),row=B.rows[Number(parts[0])],idx=Number(parts[1]);
 if(row?.busy)return;
 if(action==='batch-visit-history'){
  if(row)row.reviewHistory=row.reviewHistory?'':await w.crmVisitReviewV2.routeHistory(row.e.r.id,row.e.c.id);
 }
 else if(action==='batch-manual'){if(row&&!row.plan&&!row.done)manualBatchPlan(row);}
 else if(action==='batch-edit'){if(row)row.edit=!row.edit;}
 else if(action==='batch-toggle'){if(row)row.selected=!row.selected;}
 else if(action==='batch-remove'){row.plan.items.splice(idx,1);row.replace=null;}
 else if(action==='batch-replace'){row.replace=idx;row.query='';row.catalog=[];}
 else if(action==='batch-catalog'){const r=await batchWorkspace('catalog_search_v5',row.e,{query:row.query||'',on_shelf:row.onShelf===true,season_exception:row.exception||''});row.catalog=r.items||[];if(!row.catalog.length)row.error=row.onShelf?'В последней сверке ТТ подходящих остатков нет.':'Подходящих товаров с доступным остатком не найдено.';else row.error='';}
 else if(action==='batch-pick'){const product=row.catalog[idx];if(!product||product.on_shelf)return;if(row.plan.items.some((v,j)=>v.sku===product.sku&&j!==row.replace))throw Error('Этот артикул уже добавлен');const item={sku:product.sku,product:product.product,qty:1,reason:'Выбран руководителем при проверке предложения'};if(row.replace!=null)row.plan.items.splice(row.replace,1,item);else{if(row.plan.items.length>=10)throw Error('Не более 10 SKU в одной задаче');row.plan.items.push(item);}row.replace=null;row.catalog=[];row.error='';}
 else if(action==='batch-validate'){row.busy=true;paint();try{reviewedBatchPlan(row,await batchWorkspace('validate_plan_v5',row.e,{plan:row.plan,season_exception:row.exception||'',expected_draft_revision:row.persistence?.revision}));}catch(e){row.selected=false;row.edit=true;row.error=errorText(e);}finally{row.busy=false;}}
 else if(action==='batch-replan'){const transcript=String(row.request||'').trim(),season_exception=String(row.exception||'').trim();if(!transcript&&!season_exception){row.error='Напишите, что изменить в предложении, или укажите новое основание сезонного исключения.';return;}if(row.lastRegenerated?.transcript===transcript&&row.lastRegenerated?.season_exception===season_exception){row.error='Поручение не изменилось. Сохранённое предложение уже доступно без новой оплаты.';return;}const same=row.regeneration?.transcript===transcript&&row.regeneration?.season_exception===season_exception&&(row.pending||row.regeneration?.expected_draft_revision===row.persistence?.revision);if(!same)row.regeneration={request_id:batchRequestId(),transcript,season_exception,expected_draft_revision:row.persistence?.revision};row.busy=true;paint();try{const r=await batchWorkspace('prepare_plan_v5',row.e,{...row.regeneration,regenerate:true});reviewedBatchPlan(row,r);if(['prepared','editable'].includes(r.mode))row.lastRegenerated={transcript,season_exception};}catch(e){row.selected=false;row.edit=!!row.plan;row.error=errorText(e);}finally{row.busy=false;}}
 else if(action==='batch-manager'){B.manager=value;await loadBatchCoverage(value);}
 else if(action==='batch-coverage'){await loadBatchCoverage(B.manager);}
 else if(action==='batch-back'){saveBatch();B.rows=[];B.manager='';B.date='';B.step='manager';}
 else if(action==='batch-day'){if(B.coverageManager!==B.manager||B.coverageWeek!==S.week||!B.coverage){if(!await loadBatchCoverage(B.manager))return;}if(!batchRoutes().some(r=>r.manager_name===B.manager&&(value==='week'||r.visit_date===value)&&!network(r)))throw Error('TASK_ROUTE_REQUIRED');saveBatch();B.date=value;B.week=S.week;B.step='review';B.rows=batchEntries(B.manager,value).map(e=>{const old=savedBatchRow(e);return {...(old||{selected:false}),e,draftRef:e.draftRef||old?.draftRef,done:!!old?.done};});void prepareBatch().catch(e=>{S.error=errorText(e);paint();});}
 else if(action==='batch-open-draft'){const ref=row?.draftRef;if(!ref)return;saveBatch();let r=values('routes').find(x=>x.id===ref.route_id),c=client(ref.client_id);if(!r||!c){const [routeResult,clientResult]=await Promise.all([db.from('route_plans').select('*').eq('id',ref.route_id).single(),db.from('clients').select('*').eq('id',ref.client_id).single()]);if(routeResult.error||clientResult.error||!routeResult.data||!clientResult.data)throw Error('Не удалось открыть исходный визит. Обновите раздел задач.');r=routeResult.data;c=clientResult.data;}const e={key:'r:'+r.id+':'+c.id,r,c},old=savedBatchRow(e);B.manager=r.manager_name;B.date=r.visit_date;B.week=monday(r.visit_date);B.step='review';B.rows=[{...(old||{selected:false}),e,draftRef:null,done:!!old?.done}];void prepareBatch().catch(e=>{S.error=errorText(e);paint();});}
 else if(action==='batch-retry')void prepareBatch().catch(e=>{S.error=errorText(e);paint();});
 else if(action==='batch-approve'){B.phase='approve';B.busy=true;B.stop=false;paint();try{for(const row of B.rows){if(B.stop||!B.open)break;if(!row.selected||!row.plan||row.done||row.draftRef)continue;row.error='';try{
 // Revalidate the reviewed content against current stock; refresh the short-lived signature.
 const p=await batchWorkspace('validate_plan_v5',row.e,{plan:row.plan,season_exception:row.exception||'',expected_draft_revision:row.persistence?.revision});
 if(!reviewedBatchPlan(row,p)){paint();continue;}
 const result=await batchWorkspace('commit_workspace_v5',row.e,{draft:p.draft,approval_token:p.approval_token,confirmation:'подтверждаю'});
 if(result.task){const existing=allTasks.find(t=>t.id===result.task.id);if(existing)Object.assign(existing,result.task);else allTasks.push(result.task);}row.done=true;row.selected=false;
 }catch(e){row.selected=false;row.edit=true;row.error=errorText(e);}paint();}await refresh();}finally{B.phase='';B.busy=false;if(B.reopen){B.reopen=false;openBatch();}}S.message='Утверждено задач: '+B.rows.filter(x=>x.done).length+'.';}
}
function abortable(query,signal){
 if(!signal)return query;
 if(signal.aborted)return Promise.reject(signal.reason);
 const request=typeof query.abortSignal==='function'?query.abortSignal(signal):query;
 return new Promise((resolve,reject)=>{
  const abort=()=>reject(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  Promise.resolve(request).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
 });
}
async function pages(table,filter,live=()=>true,signal){
 const rows=[];
 const primary=table==='crm_task_contracts_v4'?'approved_at':'created_at';
 const secondary=['crm_task_assignments_v5','crm_task_contracts_v4'].includes(table)?'task_id':table==='crm_shelf_plans_v4'?'route_id':'id';
 for(let offset=0;live()&&!signal?.aborted;offset+=500){
  const query=filter(db.from(table).select('*')).order(primary,{ascending:true}).order(secondary,{ascending:true}).range(offset,offset+499);
  const r=await abortable(query,signal);
  if(r.error)throw Error(r.error.message);
  rows.push(...r.data);
  if(r.data.length<500)break;
 }
 return rows;
}
const wantsAll=()=>S.view!=='shelf'&&S.range==='all';
const wantsOverdueQueue=()=>S.view==='tasks'&&S.range==='all'&&S.status==='overdue';
const hasWorkspaceRows=()=>S.loaded&&(S.allLoaded||(S.overdueLoaded?wantsOverdueQueue():S.loadedWeek===S.week&&!wantsAll()));
const needsData=()=>!hasWorkspaceRows()||S.loadedWeek!==S.week;
const listStates=new Set(['','unfinished','today','upcoming','overdue','open','partial','done','check','pending','review','cancelled','replaced','shelf']);
const workspaceFilterKey=()=> 'crm-task-workspace-v4:'+S.uid;
function restoreWorkspaceFilters(){
 let saved;
 try{saved=JSON.parse(sessionStorage.getItem(workspaceFilterKey())||'null');}catch{}
 if(!saved||!/^\d{4}-\d{2}-\d{2}$/.test(saved.week)||!Number.isFinite(Date.parse(saved.week+'T12:00:00Z')))return;
 S.week=monday(saved.week);
 if(boss()&&typeof saved.manager==='string')S.manager=saved.manager;
 if(['tasks','control','history','shelf'].includes(saved.view))S.view=saved.view;
 if(['week','all'].includes(saved.range))S.range=saved.range;
 if(listStates.has(saved.status))S.status=saved.status;
 if(['','work','potential'].includes(saved.kind))S.kind=saved.kind;
 if(typeof saved.search==='string')S.search=saved.search;
 if(typeof saved.assortmentFilter==='string')S.assortmentFilter=saved.assortmentFilter;
}
function saveWorkspaceFilters(){
 const {week,manager,view,range,status,kind,search,assortmentFilter}=S;
 try{sessionStorage.setItem(workspaceFilterKey(),JSON.stringify({week,manager,view,range,status,kind,search,assortmentFilter}));}catch{}
}
function resetTaskActor(){
 if(S.uid===currentProfile.id)return;
 refreshController?.controller.abort();overviewFlight?.abort();overviewFlight=null;
 S.busy=false;S.loadingAll=false;stopRecording();
 directorFacts=new Map();
 S.uid=currentProfile.id;S.rows=[];S.clientRows=[];S.events.clear();S.drafts.clear();S.pendingClips=[];
 Object.assign(shelfFilters,{routeId:null,day:'',search:''});
 B.open=false;B.stop=true;B.rows=[];B.saved.clear();
 Object.assign(S,{contracts:[],assignments:[],scans:[],shelfPlans:[],feed:null,feedReady:false,managers:[],assortmentFilter:'',
  loaded:false,selected:'',brief:'',week:monday(day()),date:'',search:'',manager:boss()?'':currentProfile.name,view:'tasks',kind:'',range:'week',status:boss()?'unfinished':'',
  loadedWeek:'',allLoaded:false,overdueLoaded:false,renderRows:[],sub:'shipment',agendaOpen:false,error:'',message:'',overviewError:'',overview:null});
 restoreWorkspaceFilters();
}
async function workspaceSnapshot(week,summary,signal,overdueQueue=false){
 const query=overdueQueue?db.rpc('crm_task_overdue_workspace_v1',{}):db.rpc('crm_task_workspace_snapshot_v1',{p_week:week,p_summary:summary});
 const {data,error}=await abortable(query,signal);
 if(error)throw error;
 if(data?.version!=='tasks.workspace.snapshot.1'||!['tasks','contracts','assignments','managers'].every(key=>Array.isArray(data[key])))
  throw new Error('TASK_WORKSPACE_RESPONSE');
 return data;
}
function ensure(force=false){
 if(!allowed())return;
 resetTaskActor();
 if(overviewFlight||!force&&(S.overviewError||S.overview&&Date.now()-S.overview.at<120000))return;
 const actor=S.uid,controller=new AbortController();
 overviewFlight=controller;
 const timeout=setTimeout(()=>controller.abort(),12000);
 void workspaceSnapshot(null,true,controller.signal).then(data=>{
  if(overviewFlight!==controller||actor!==currentProfile?.id)return;
  S.overview={rows:new Set(data.tasks),at:Date.now(),
   assignments:new Map(data.assignments.map(row=>[row.task_id,row])),contracts:new Map(data.contracts.map(row=>[row.task_id,row]))};
  S.overviewError='';
 }).catch(()=>{
  if(overviewFlight===controller&&actor===currentProfile?.id)S.overviewError='Не удалось обновить задачи. Нажмите «Обновить».';
 }).finally(()=>{
  clearTimeout(timeout);
  if(overviewFlight!==controller)return;
  overviewFlight=null;
  if(actor===currentProfile?.id){S.revision++;w.dispatchEvent?.(new w.Event('crm-tasks-updated'));}
 });
}
async function refresh({all=wantsAll(),reloadClients=false,restart=false}={}){
 if(!allowed())return;
 resetTaskActor();
 const routeWeek=S.week,uid=S.uid,weekEnd=plus(routeWeek,6);
 const overdueQueue=all&&wantsOverdueQueue();
 const previous=refreshController;
 if(!restart&&S.busy&&previous?.week===routeWeek&&previous?.uid===uid&&previous.overdueQueue===overdueQueue&&S.loadingAll===all)return;
 previous?.controller.abort();
 const controller=new AbortController();
 refreshController={controller,week:routeWeek,uid,overdueQueue};S.busy=true;S.loadingAll=all;
 const token=++refreshToken;
 const live=()=>token===refreshToken&&uid===currentProfile?.id&&S.week===routeWeek;
 const signal=controller.signal, read=(table,filter)=>pages(table,filter,live,signal);
 const timeout=setTimeout(()=>controller.abort(),12000);
 try{
  const data=overdueQueue?await workspaceSnapshot(null,false,signal,true):
   all?await workspaceHistory(read,signal):await workspaceSnapshot(routeWeek,false,signal);
  const {tasks,assignments,contracts,managers}=data;
  if(!live()||signal.aborted)return;
  if(S.loadedWeek!==routeWeek){S.shelfPlans=[];S.scans=[];}
  directorFacts=new Map();
  S.rows=tasks;S.assignments=assignments;S.contracts=contracts;S.managers=managers.map(name=>({name}));
  if(boss()&&S.manager&&!managers.includes(S.manager))S.manager='';
  if(overdueQueue){
   S.shelfPlans=data.shelf_plans||[];
   S.clientRows=[...new Map([...S.clientRows,...(data.clients||[])].map(row=>[row.id,row])).values()];
  }
  S.loaded=true;S.loadedWeek=routeWeek;S.allLoaded=all&&!overdueQueue;S.overdueLoaded=overdueQueue;S.revision++;S.error='';S.overview=null;S.overviewError='';
  w.dispatchEvent?.(new w.Event('crm-tasks-updated'));
  schedule();
  if(overdueQueue)return;
  const span=(q,key)=>q.gte(key,routeWeek).lte(key,weekEnd);
  const [plans,feed,routes]=await Promise.allSettled([
   read('crm_shelf_plans_v4',q=>all?q:span(q,'route_day')),
   Promise.resolve(abortable(db.rpc('crm_tasks_feed_status_v4'),signal)),
   managers.length?read('route_plans',q=>span(q.in('manager_name',managers),'visit_date')):[]
  ]);
  if(!live()||signal.aborted)return;
  if(plans.status==='fulfilled')S.shelfPlans=plans.value;
  if(feed.status==='fulfilled'){S.feed=feed.value.data??null;S.feedReady=true;}
  const weekRoutes=routes.status==='fulfilled'?routes.value:[];
  if(routes.status==='fulfilled'){
   const names=new Set(managers);
   allRoutePlans=values('routes').filter(r=>r.visit_date<routeWeek||r.visit_date>weekEnd||!names.has(r.manager_name)).concat(weekRoutes);
  }
  if(plans.status==='rejected'||routes.status==='rejected')S.error='Маршрут или сверка полки не загрузились. Нажмите «Обновить».';

  const clientIds=[...new Set([...tasks.map(t=>t.client_id),...weekRoutes.map(r=>r.client_id)].filter(id=>id&&(reloadClients||!client(id))))];
  const background=new AbortController();
  const reads=[];
  const secondaryTimer=setTimeout(()=>background.abort(),12000);
  for(let i=0;i<clientIds.length;i+=200)reads.push(abortable(db.from('clients').select('*').in('id',clientIds.slice(i,i+200)),background.signal));
  void Promise.allSettled([
   pages('crm_shelf_scans_v4',q=>q.gte('created_at',plus(routeWeek,-35)+'T00:00:00+03:00'),live,background.signal),
   ...reads
  ]).then(([scans,...clients])=>{
   if(!live()||background.signal.aborted)return;
   if(scans.status==='fulfilled')S.scans=scans.value;
   const clientRows=clients.flatMap(r=>r.status==='fulfilled'&&!r.value.error?r.value.data||[]:[]);
   if(clientRows.length){
    S.clientRows=[...new Map([...S.clientRows,...clientRows].map(c=>[c.id,c])).values()];
    S.revision++;
    w.dispatchEvent?.(new w.Event('crm-tasks-updated'));
   }
   schedule();
  }).finally(()=>clearTimeout(secondaryTimer));
 }catch(e){if(live()&&!signal.aborted)S.error='Не удалось обновить задачи. Нажмите «Обновить».';
 }finally{
  clearTimeout(timeout);
  if(token===refreshToken){
   S.busy=false;S.loadingAll=false;
   if(live()&&signal.aborted)S.error='Загрузка задач заняла слишком много времени. Нажмите «Обновить».';
   if(live()&&S.error){
    w.dispatchEvent?.(new w.Event('crm-tasks-updated'));
   }
   if(document.getElementById('page-tasks')?.classList.contains('active'))paint();
  }
 }
}
async function workspaceHistory(read,signal){
 const current=await abortable(db.from('users').select('name').eq('role','manager').eq('region','Витебск'),signal);
 if(current.error)throw current.error;
 const managers=(current.data||[]).map(row=>row.name).filter(name=>boss()||name===currentProfile.name);
 const [tasks,assignments,contracts]=await Promise.all([
  managers.length?read('tasks',q=>q.in('manager_name',managers)):[],
  read('crm_task_assignments_v5',q=>q),read('crm_task_contracts_v4',q=>q)
 ]);
 return {tasks,assignments,contracts,managers};
}
function taskDeadlineFilters(){
 return '<div class="tr-row" role="group" aria-label="Срок задач">'+[['unfinished','К выполнению'],...Object.entries(deadlineGroups)].map(([key,label])=>
  '<button type="button" class="'+(S.status===key?'tr-selected':'')+'" aria-pressed="'+(S.status===key)+'" data-tr="deadline" data-value="'+key+'">'+label+'</button>').join('')+'</div>';
}
function listFilters(){return (S.view==='tasks'?taskDeadlineFilters():'')+'<div class="tr-row tr-list-filters"><label>Период списка<select data-tr-range><option value="all"'+(S.range==='all'?' selected':'')+'>Все даты</option><option value="week"'+(S.range==='week'?' selected':'')+'>Выбранная неделя</option></select></label><label>Состояние<select data-tr-status>'+[['','Все'],['unfinished','К выполнению'],...Object.entries(deadlineGroups),['open','В работе'],['partial','Частично'],['done','Завершённые'],['check','Проверить данные'],['pending','Ожидает утверждения'],['review','Требует разбора'],['cancelled','Отменено'],['replaced','Заменено другой задачей']].map(([v,n])=>'<option value="'+v+'"'+(v===S.status?' selected':'')+'>'+n+'</option>').join('')+'</select></label><label>Поиск по клиенту или задаче<input type="search" placeholder="Клиент, задача или артикул" data-tr-search value="'+esc(S.search)+'"></label><label>Чем торгует клиент<input type="search" data-tr-assortment value="'+esc(S.assortmentFilter)+'"></label>'+button('Сбросить фильтры','clear-filters')+'</div>';}
function controlTable(es){return '<div class="tr-table-wrap"><table><thead><tr><th>Менеджер</th><th>Задач</th><th>Выполнено</th><th>Частично</th><th>Просрочено</th></tr></thead><tbody>'+[...new Set(es.map(e=>e.t.manager_name))].map(name=>{const rows=es.filter(e=>e.t.manager_name===name),done=rows.filter(e=>stateOf(e)==='done').length;return '<tr><td>'+esc(name)+'</td><td>'+rows.length+'</td><td>'+done+' · '+Math.round(done/rows.length*100)+'%</td><td>'+rows.filter(e=>stateOf(e)==='partial').length+'</td><td>'+rows.filter(e=>overdue(e.t)).length+'</td></tr>'}).join('')+'</tbody></table></div><p class="tr-sub">Таблица относится к списку ниже и его фильтрам. Недельные показатели выше — к выбранной неделе.</p>';}
function eventText(p){return [p.author,p.comment,p.fact,p.reason,p.next,p.next_date,p.decision,p.issue,p.from&&p.to?'Изменение результата проверки: '+p.from+' → '+p.to:'',...(p.targets||p.progress||[]).map(x=>x.sku+': план '+(x.target??x.qty??'—')+', факт '+(x.actual??'—'))].filter(Boolean).join(' · ')||'Изменение зарегистрировано';}
function taskEventContent(event){
 const p=event.payload||{};
 if(event.kind!=='visit_sku_results')return esc(eventText(p));
 const fields=w.crmVisitSkuFields;
 return '<b>'+esc(p.visit_date||'')+' · '+esc(p.manager_name||'')+'</b><ul>'
  +(p.items||[]).map(item=>'<li><b>'+esc(item.sku)+' · '+esc(item.product)+'</b> · '+esc(fields?.label(item.result)||item.result)
   +(item.reason?' · '+esc(item.reason):'')+(item.next_date?' · '+esc(item.next_date):'')
   +(item.comment?'<br>'+esc(item.comment):'')+'</li>').join('')+'</ul>';
}
function historyDetail(e){const t=e.t,events=S.events.get(t.id);return '<details'+(S.events.has(t.id)?' open':'')+'><summary>История и результат задачи</summary><p>Поставлена: '+esc(t.created_at?new Date(t.created_at).toLocaleString('ru-RU'):'дата не сохранена')+' · Срок: '+esc(t.due_date||'не задан')+'</p><p>'+esc(t.text||t.title||'')+'</p><p>'+esc(t.expected_result||'')+'</p><p>Основание: '+esc(t.basis||t.ai_reason||'не сохранено')+'</p><p>Результат: '+esc(t.fact_result||t.done_comment||'не записан')+'</p><p>Следующий шаг: '+esc(t.next_action||'не записан')+' '+esc(t.next_contact_date||'')+'</p>'+(t.done_at?'<p>Закрыта: '+esc(t.done_at)+' · '+esc(t.closed_by||'')+'</p>':'')+(!e.a?'<p>Сохранённая история до обновления. Подтверждение 1С задним числом не назначено.</p>':'') +button(contract(t)?'Показать итоги визитов и журнал':'Показать журнал изменений','load-events')+(events?events.map(v=>'<div class="tr-note">'+esc(new Date(v.created_at).toLocaleString('ru-RU'))+' · '+esc(({enrolled:'План утверждён',manager_report:'Отчёт менеджера',verification:'Проверка отгрузки',meeting_decision:'Решение руководителя',director_closed:'Закрыта руководителем',client_archived:'ТТ перенесена в архив',potential_stage_completed:'Результат по потенциальному клиенту',profile_confirmed:'Карточка проверена',baseline_recovered:'Исходный срез 1С восстановлен',visit_sku_results:'Итог визита по артикулам'})[v.kind]||v.kind)+'<br>'+taskEventContent(v)+'</div>').join('')||'<p>Отдельных событий не сохранено. Доступные сведения показаны выше.</p>':'')+'</details>';}

function selected(rows=S.renderRows){return rows.find(x=>x.key===S.selected)||rows[0]||null}
function draft(e){const key=(e?.c?.id||'')+'|'+(e?.r?.id||e?.t?.id||'');if(!S.drafts.has(key)){
 let saved=null;try{saved=JSON.parse(sessionStorage.getItem('crm-task-v4:'+S.uid+':'+key)||'null')}catch{}
 S.drafts.set(key,{transcript:'',items:[],note:'',photos:[],fact:e?.t?.fact_result||'',reason:e?.t?.fail_reason||'',next:e?.t?.next_action||'',nextDate:e?.t?.next_contact_date||'',...saved});
 }return S.drafts.get(key);}
function saveDraft(e){if(!e)return;try{const d=draft(e);sessionStorage.setItem('crm-task-v4:'+S.uid+':'+(e.c?.id||'')+'|'+(e.r?.id||e.t?.id||''),JSON.stringify({...d,photos:[]}));}catch{}}
function productRows(t){const c=contract(t),items=S.view==='control'&&c?.cutoff_progress?.length?c.cutoff_progress:c?.progress?.length?c.progress:(c?.targets||t?.ai_stock_items||[]).map(x=>({...x,target:x.qty,actual:null,remaining:null}));
 return items.length?items.map(x=>'<div class="tr-product"><div><b>'+esc(x.group_key?'Товарная группа':x.sku)+'</b><div>'+esc(x.product)+(x.planned_skus?.length?' · план по '+esc(x.planned_skus.join(', ')):'')+'</div></div><div class="tr-quantity"><b>'+esc(x.target??x.qty)+' шт.</b><div class="tr-sub">План</div><div>Факт: '+(x.actual==null?'—':esc(x.actual))+'</div>'+(x.remaining!=null?'<div class="tr-sub">Осталось: '+esc(x.remaining)+'</div><b>'+Math.round(Math.min(1,Number(x.actual)/Number(x.target))*100)+'%</b>':'')+'</div></div>').join(''):'<div class="tr-note">В задаче нет отдельного плана по SKU. Руководителю нужно уточнить товары и количества перед автоматической проверкой.</div>';}
function taskList(e){const tasks=values('tasks').filter(t=>t.client_id===e.c?.id&&ownManager(t)&&active(t)&&taskVisible(t));return tasks.length>1?'<details><summary>Другие поручения клиента · '+tasks.length+'</summary>'+tasks.map(t=>'<p><b>'+esc(t.title||String(t.text||'').slice(0,120))+'</b> · '+esc(t.due_date||'без срока')+'</p>').join('')+'</details>':'';}
function shelf(e){
 if(w.crmShelfCount&&e.r)return shelfRoute(e.r,e.c)?shelfHost(e.r,e.c):'<div class="tr-note">Клиент исключён из пересчёта полки.</div>';
 const d=draft(e);const history=S.scans.filter(x=>x.client_id===e.c?.id&&(e.r?.physical_point_id?x.physical_point_id===e.r.physical_point_id:x.route_id===e.r?.id));const latest=history[0],previous=history[1];
 return '<div class="tr-stack"><h3>Полка и мерчендайзинг</h3><div class="tr-sub">'+esc(e.r?.address||e.c?.address||'Адрес ТТ')+'</div>'+(!e.r?'<div class="tr-note">Для сохранения выберите клиента в конкретном дне маршрута: сверка привязывается к ТТ.</div>':'')+
 '<div class="tr-row">'+button(S.recording?'■ Остановить запись':'🎙 Продиктовать полку',S.recording?'stop-voice':'shelf-voice',true)+(S.pendingClips.length?button('Повторить распознавание · '+S.pendingClips.length,'retry-voice'):'')+'</div><div class="tr-sub">Говорите артикул и количество. Запас называйте отдельно. Запись обрабатывается короткими фрагментами.</div>'+
 '<label>Распознанная речь<textarea data-tr-field="transcript" placeholder="Здесь появится диктовка. Её можно исправить.">'+esc(d.transcript)+'</textarea></label>'+button('Разобрать артикулы','parse-shelf')+
 (d.items.length?'<div class="tr-shelf-row tr-sub"><span>Артикул / товар</span><span>Полка</span><span>Запас</span></div>'+d.items.map((x,i)=>'<div class="tr-shelf-row"><div><b>'+esc(x.sku)+'</b><div class="tr-sub">'+esc(x.product)+'</div></div><input aria-label="На полке '+esc(x.sku)+'" type="number" min="0" max="100000" data-tr-item="'+i+'" data-tr-qty="shelf_qty" value="'+esc(x.shelf_qty)+'"><input aria-label="В запасе '+esc(x.sku)+'" type="number" min="0" max="100000" data-tr-item="'+i+'" data-tr-qty="reserve_qty" value="'+esc(x.reserve_qty??'')+'" placeholder="—"></div>').join(''):'')+
 '<label>Выкладка, ценники, состояние товара<textarea data-tr-field="note" placeholder="Замечания по мерчендайзингу — можно продиктовать">'+esc(d.note)+'</textarea></label><div class="tr-row">'+button('🎙 Продиктовать замечания','note-voice')+'<label>Фото по желанию<input type="file" accept="image/jpeg,image/png,image/webp" data-tr-photo multiple></label></div><div class="tr-sub">Фото загружено: '+d.photos.length+' · Не названные товары не считаются отсутствующими.</div>'+button('Подтвердить и сохранить сверку','save-shelf',true)+button('Подтверждаю: наших товаров на полке нет','save-empty-shelf')+
 (latest?'<details><summary>Последняя сверка · '+esc(new Date(latest.created_at).toLocaleDateString('ru-RU'))+'</summary>'+latest.items.map(x=>{const p=previous?.items?.find(p=>p.sku===x.sku);return '<p><b>'+esc(x.sku)+'</b>: на полке '+esc(x.shelf_qty)+', запас '+esc(x.reserve_qty??'не указан')+(p&&p.shelf_qty===x.shelf_qty?' · количество на полке одинаковое на двух сверках; проверьте движение':'')+'</p>'}).join('')+'<p>Одинаковый остаток не доказывает отсутствие продаж: могли быть новые поступления. Ротация — после накопления данных и настройки правил по группам.</p></details>':'')+'</div>';
}
function report(e){const d=draft(e);return '<div class="tr-stack"><div class="tr-row">'+button(S.recording?'■ Остановить':'🎙 Записать результат',S.recording?'stop-voice':'report-voice',true)+(e.c?.client_status==='Потенциальный'?button('Лера · отработать возражение','objection'):'')+'</div><label>Что произошло / о чём договорились<textarea data-tr-field="fact">'+esc(d.fact)+'</textarea></label><label>Что мешает / возражение клиента<textarea data-tr-field="reason">'+esc(d.reason)+'</textarea></label><div class="tr-fields"><label>Следующее действие<input data-tr-field="next" value="'+esc(d.next)+'"></label><label>Дата следующего шага<input type="date" data-tr-field="nextDate" value="'+esc(d.nextDate)+'"></label></div>'+button('Сохранить результат и следующий шаг','save-report',true)+'<div class="tr-sub">Запись договорённости не подтверждает отгрузку.</div></div>';}
async function rpc(name,args){const r=await db.rpc(name,args);if(r.error)throw Error(r.error.message);return r.data;}
async function assistant(action,e,text=''){if(!e?.c)throw Error('Выберите клиента');const d=draft(e);d.pending=true;paint();try{const r=await db.functions.invoke('crm-tasks-assistant-v4',{body:{action,client_id:e.c.id,task_id:e.t?.id,route_id:e.r?.id,transcript:text}});if(r.error||r.data?.error){let message=r.data?.error;try{message=message||(await r.error?.context?.json())?.error;}catch{}throw Error(message||r.error?.message||'Не удалось выполнить запрос');}return r.data;}finally{d.pending=false;}}
const recordCommand=text=>/^(?:лера[,\s]+)?(?:сохрани|запиши|обнови|внеси)/iu.test(text);
const taskCommand=text=>/(?:поставь|создай|назначь|добавь|оформи|запланируй).{0,160}(?:задач|поручен)|^(?:отгрузить|отгрузи)\s/iu.test(text);
async function workspace(action,e,payload={},onResponse=null){if(!e?.c)throw Error('Выберите клиента');const r=await db.functions.invoke('crm-tasks-assistant-v4',{body:{action,client_id:e.c.id,route_id:e.r?.id,task_id:e.t?.id,...payload}});let response=r.data;if(r.error){try{response=await r.error.context?.json()||response;}catch{}}if(response)onResponse?.(response);if(r.error||response?.error)throw Error(response?.error||r.error?.message||'Не удалось выполнить запрос');return response;}
const agentPreparations=new Map();
async function routeAgent(kind,payload={}){const e=selected();if(!document.getElementById('page-tasks')?.classList.contains('active'))throw Error('TASK_ROUTE_REQUIRED');if(payload.draft&&(payload.draft.client_id!==e?.c?.id||payload.draft.task_id&&payload.draft.task_id!==e?.t?.id||payload.draft.route_id&&payload.draft.route_id!==e?.r?.id))throw Error('TASK_CONFIRMATION_INVALID');const action=kind==='commit_route_task'?'commit_workspace_v5':recordCommand(payload.transcript||'')?'prepare_record_v5':'prepare_plan_v5';
 const invoke=async()=>{const r=await workspace(action,e,payload);if(r.task){const old=allTasks.find(t=>t.id===r.task.id);if(old)Object.assign(old,r.task);else allTasks.push(r.task);}if(action==='commit_workspace_v5')await refresh();return r;};
 if(action==='commit_workspace_v5')return invoke();
 const key=JSON.stringify([currentProfile?.id,S.revision,e?.c?.id,e?.t?.id,e?.r?.id,e?.r?.visit_date,action,{...payload,transcript:String(payload.transcript||'').trim().replace(/\s+/g,' ')}]);
 if(agentPreparations.has(key))return agentPreparations.get(key);
 const pending=invoke();agentPreparations.set(key,pending);try{return await pending;}finally{if(agentPreparations.get(key)===pending)agentPreparations.delete(key);}
}
const reportValue=d=>({fact:String(d.fact||''),reason:String(d.reason||''),next:String(d.next||''),date:d.nextDate||null});
const reviewPick=(value,keys)=>Object.fromEntries(keys.map(k=>[k,value?.[k]??null]));
function reviewStable(value){if(Array.isArray(value))return value.map(reviewStable);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).filter(k=>!['id','event_id','revision','updated_at','checked_at','verified_at','review_at','cutoff_checked_at'].includes(k)).sort().map(k=>[k,reviewStable(value[k])]));return value;}
const reviewSkuRows=items=>(Array.isArray(items)?items:[]).map(reviewStable).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
function reportReviewFacts(e){
 const c=indexedRow(recordsById,S.clientRows,'id',String(e?.c?.id))||client(e?.c?.id)||e?.c,t=e?.t,plan=contract(t),a=assignment(t),route=e?.r;
 const scans=S.scans.filter(x=>x.client_id===e?.c?.id&&(!route||route.physical_point_id?(!route||x.physical_point_id===route.physical_point_id):x.route_id===route.id)).sort((x,y)=>String(y.created_at||'').localeCompare(String(x.created_at||''))).slice(0,2).map(x=>({day:String(x.created_at||'').slice(0,10),items:reviewSkuRows(x.items),transcript:x.transcript||'',note:x.merchandising_note||'',photos:[...(x.photo_paths||[])].sort()}));
 return {route:reviewPick(route,['visit_date','manager_name','address','city','removed','is_office_day','review_status']),client:reviewPick(c,['name','client_status','manager_name','role_type','assortment','sku_count','sku_our','notes','category','address','city','region','contact_person','status','archived']),task:{...reviewPick(t,['title','text','criteria','expected_result','basis','source','priority','due_date','done','review_status','result_achieved','closed_by','done_comment','ai_check']),items:reviewSkuRows(t?.ai_stock_items)},assignment:{...reviewPick(a,['kind','cancelled','week_start','route_day']),completed:!!a?.completed_at},contract:plan?{...reviewPick(plan,['state','progress_pct','baseline_ready','control_at','route_day','week_start','check_issue','review_decision','cutoff_state']),baseline:reviewStable(plan.baseline),targets:reviewSkuRows(plan.targets),progress:reviewSkuRows(plan.progress),cutoff:reviewSkuRows(plan.cutoff_progress)}:null,scans,day:day(),control_passed:plan?.control_at?Date.now()>=Date.parse(plan.control_at):!!t?.due_date&&day()>t.due_date};
}
const reportReviewKey=(e,value)=>JSON.stringify([currentProfile?.id,e?.c?.id,e?.t?.id,e?.r?.id,value,reportReviewFacts(e)]);
async function reviewSavedReport(e,d,value){const key=reportReviewKey(e,value);if(d.reportReview?.key===key){if(reportReviewKey(e,reportValue(d))===key)d.answer=d.reportReview.answer;S.message+=' Оценка этого результата уже сохранена.';return;}const r=await assistant('question',e,'Оцени записанный результат и следующий шаг менеджера. Что уточнить и что делать дальше? Если есть отказ клиента, предложи отработку конкретного возражения.');const answer=String(r.answer||'');if(answer){d.reportReview={key,answer};if(reportReviewKey(e,reportValue(d))===key)d.answer=answer;saveDraft(e);}}
async function enroll(e){if(!e?.t)throw Error('Выберите задачу');const r=await rpc('crm_task_enroll_v4',{p_task:e.t.id,p_route:e.r?.id||null});S.message=r.baseline_ready===false?'План зафиксирован. Для точной проверки нужен исходный срез на момент утверждения.':'План зафиксирован. Отгрузки будет проверять 1С.';await refresh();}
async function parseShelf(e){const d=draft(e),text=d.transcript,owner=S.uid;d.items=[];d.parsedTranscript=null;const r=await assistant('parse_shelf',e,text);if(owner!==currentProfile?.id||d.transcript!==text)throw Error('Диктовка изменилась во время разбора. Повторите разбор.');d.items=r.items;d.parsedTranscript=text;saveDraft(e);S.message='Проверьте артикулы, названия и количества. Сверка ещё не сохранена.';}
async function uploadPhotos(e,files){if(!e?.c||!e.r)throw Error('Сначала выберите ТТ в маршруте');const d=draft(e);for(const file of files){if(d.photos.length>=6)throw Error('Не более 6 фото');if(file.size>5242880||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Фото: JPEG, PNG или WebP до 5 МБ');const path=S.uid+'/'+e.c.id+'/'+crypto.randomUUID()+'.'+({"image/jpeg":"jpg","image/png":"png","image/webp":"webp"})[file.type];const r=await db.storage.from('crm-shelf-v4').upload(path,file,{upsert:false,contentType:file.type});if(r.error)throw r.error;d.photos.push(path);}S.message='Фото прикреплены к черновику сверки.';}
function stopRecording(){S.recording=false;clearTimeout(recordTimer);if(recorder&&recorder.state!=='inactive')recorder.stop();else if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}}
async function transcribeClip(clip,e,target,retry=false){if(clip.owner&&clip.owner!==currentProfile?.id){S.pendingClips=S.pendingClips.filter(x=>x.blob!==clip.blob);return;}if(!retry&&S.pendingClips.length){if(!S.pendingClips.some(x=>x.blob===clip.blob))S.pendingClips.push({...clip,e,target});return;}S.recordBusy=true;try{
 const form=new FormData();form.append('audio',new File([clip.blob],'shelf.'+(clip.blob.type.includes('mp4')?'mp4':'webm'),{type:clip.blob.type}));form.append('duration',String(clip.duration));
 const r=await db.functions.invoke('crm-voice-transcribe-v1',{body:form});if(r.error||r.data?.error){let message=r.data?.error;try{message=message||(await r.error?.context?.json())?.error;}catch{}throw Error(message||r.error?.message||'Не удалось выполнить запрос');}
 if(clip.owner&&clip.owner!==currentProfile?.id){S.pendingClips=S.pendingClips.filter(x=>x.blob!==clip.blob);return;}const text=String(r.data?.text||'').trim();if(text){const d=draft(e),field=target==='shelf'?'transcript':target==='note'?'note':target==='question'?'question':'fact';d[field]=(String(d[field]||'')+' '+text).trim();if(field==='transcript')d.parsedTranscript=null;saveDraft(e);}S.pendingClips=S.pendingClips.filter(x=>x.blob!==clip.blob);
 }catch(err){if(clip.owner!==currentProfile?.id)return;if(!S.pendingClips.some(x=>x.blob===clip.blob))S.pendingClips.push({...clip,e,target});stopRecording();S.error='Запись не распознана: '+err.message+'. Фрагмент сохранён до закрытия страницы; нажмите «Повторить распознавание».';}finally{S.recordBusy=false;if(!S.recording)paint();}}
function startChunk(e,target){const chunks=[],beg=performance.now(),owner=S.uid;const mime=['audio/webm;codecs=opus','audio/mp4'].find(x=>MediaRecorder.isTypeSupported(x));recorder=new MediaRecorder(stream,mime?{mimeType:mime,audioBitsPerSecond:64000}:{audioBitsPerSecond:64000});recorder.ondataavailable=x=>{if(x.data.size)chunks.push(x.data)};recorder.onstop=()=>{const blob=new Blob(chunks,{type:recorder.mimeType}),duration=Math.min(16.4,(performance.now()-beg)/1000);if(blob.size>=900&&duration>=.5){const clip={blob,duration,owner};queue=queue.then(()=>transcribeClip(clip,e,target));}if(S.recording&&performance.now()-recordStarted<120000)startChunk(e,target);else{S.recording=false;stream?.getTracks().forEach(t=>t.stop());stream=null;queue.then(()=>{if(resumePremium&&!document.hidden){resumePremium=false;w.crmAI360BranchPremiumVoiceV1?.resumeWakeIfApproved?.();}S.message=S.pendingClips.length?'Не все фрагменты распознаны. Нажмите «Повторить распознавание».':'Диктовка добавлена в черновик. Проверьте запись перед сохранением.';paint();});}};recorder.start();recordTimer=setTimeout(()=>{if(recorder.state!=='inactive')recorder.stop()},12000);}
async function startVoice(e,target){if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined')throw Error('Запись недоступна в этом браузере. Проверьте разрешение микрофона в APK.');if(S.recordBusy)throw Error('Дождитесь распознавания предыдущего фрагмента');stopRecording();S.voiceTarget=target;S.recording=true;resumePremium=!!w.crmAI360BranchPremiumVoiceV1?.wakeOn;w.crmResantaVoiceSuspendV2?.();w.crmAI360BranchPremiumVoiceV1?.stop?.();try{stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});}catch(error){S.recording=false;throw error;}recordStarted=performance.now();startChunk(e,target);S.message='Идёт запись. Нажмите «Остановить», когда закончите.';paint();}
function applySearch(root){S.limit=50;S.mobile=false;paint();const list=root.querySelector('.tr-list');if(list)list.scrollTop=0;}
function bind(root){root.addEventListener('toggle',ev=>{if(!ev.target.isConnected)return;
 const opened=ev.target.open;
 if(ev.target.matches?.('.tr-summary')&&S.summaryOpen!==opened){S.summaryOpen=opened;if(opened)paint();}
 if(ev.target.matches?.('.tr-route-agenda')&&boss()&&S.agendaOpen!==opened){S.agendaOpen=opened;if(opened)paint();}
},true);root.addEventListener('keydown',ev=>{if(ev.target.hasAttribute?.('data-tr-search')&&ev.key==='Enter'){ev.preventDefault();clearTimeout(searchTimer);applySearch(root);}});root.addEventListener('input',ev=>{const el=ev.target;
 if(el.hasAttribute('data-tr-shelf-search')){
  shelfFilters.search=el.value;
  updateShelfWorkspace(root);
  return;
 }
 if(el.closest?.('[data-tr-visit-review]'))return;if(el.hasAttribute('data-tr-assortment')){S.assortmentFilter=el.value;clearTimeout(searchTimer);searchTimer=setTimeout(()=>applySearch(root),250);return;}if(el.hasAttribute('data-tr-search')){S.search=el.value;clearTimeout(searchTimer);searchTimer=setTimeout(()=>applySearch(root),250);return;}if(el.dataset.batchField){const row=B.rows[Number(el.dataset.row)];if(row?.plan&&B.phase!=='approve'&&!row.busy){if(el.dataset.batchField==='onShelf'){row.onShelf=el.checked;row.catalog=[];row.error='';paint();}else if(el.dataset.batchField==='selected')row.selected=el.checked;else if(['query','request','exception'].includes(el.dataset.batchField))row[el.dataset.batchField]=el.value;else if(el.dataset.batchField==='qty')row.plan.items[Number(el.dataset.item)].qty=Number(el.value);else row.plan[el.dataset.batchField]=el.value;}return;}const e=selected();if(!e)return;const d=draft(e);if(el.dataset.trField){d[el.dataset.trField]=el.type==='checkbox'?el.checked:el.value;if(el.dataset.trField.startsWith('plan'))d.agentProposal=null;if(el.dataset.trField==='transcript')d.parsedTranscript=null;if(el.dataset.trField==='question')d.agentProposal=null;}if(el.dataset.planQty!==undefined){d.plan.items[Number(el.dataset.planQty)].qty=Number(el.value);d.agentProposal=null;}if(el.dataset.trItem!==undefined){const x=d.items[Number(el.dataset.trItem)];if(x)x[el.dataset.trQty]=el.value===''?null:Number(el.value);}saveDraft(e);});
 root.addEventListener('change',ev=>{const el=ev.target;
 if(el.hasAttribute('data-tr-shelf-route')){shelfFilters.routeId=el.value;updateShelfWorkspace(root);return;}
 if(el.hasAttribute('data-tr-shelf-day')){shelfFilters.day=el.value;updateShelfWorkspace(root);return;}
 if(el.hasAttribute('data-tr-shelf-manager')&&boss()){
  S.manager=el.value;
  paint();
  root.querySelector('[data-tr-shelf-manager]')?.focus({preventScroll:true});
  return;
 }
 if(el.hasAttribute('data-tr-status')||el.hasAttribute('data-tr-range')){S[el.hasAttribute('data-tr-status')?'status':'range']=el.value;S.selected='';S.limit=50;paint();}else if(el.hasAttribute('data-tr-kind')){S.kind=el.value;S.selected='';S.brief='';paint();}else if(el.hasAttribute('data-tr-week')){if(!el.value){el.value=S.week;return;}stopRecording();shelfFilters.day='';shelfFilters.routeId=null;S.week=monday(el.value);S.date='';S.selected='';S.brief='';S.loaded=false;paint();}else if(el.hasAttribute('data-tr-manager')){stopRecording();S.manager=el.value;S.selected='';S.brief='';S.date='';paint();}else if(el.hasAttribute('data-tr-photo')){void run(async()=>{await uploadPhotos(selected(),Array.from(el.files||[]));});}});
 root.addEventListener('click',ev=>{const b=ev.target.closest('[data-tr]');if(!b)return;ev.preventDefault();
 const a=b.dataset.tr;
 if(a==='batch-close'){B.open=false;B.stop=true;paint();return;}
 if(['shipment','shelf','report','profile'].includes(a)){if(S.sub!==a){stopRecording();S.sub=a;paint();}return;}
 if(a==='route-task'||a==='select'){
  stopRecording();if(a==='route-task'){S.status='';S.range='all';S.kind='';S.search='';}
  S.selected=b.dataset.value;S.mobile=true;S.sub='shipment';S.brief='';paint();return;
 }
 if(a==='previous'||a==='next'){
  const rows=S.renderRows,i=rows.findIndex(x=>x.key===S.selected),target=rows[i+(a==='next'?1:-1)];
  if(target){stopRecording();S.selected=target.key;S.limit=Math.max(S.limit,i+2);S.sub='shipment';S.mobile=true;paint();}
  return;
 }
 if(a==='back'){stopRecording();S.mobile=false;paint();return;}
 if(a==='view'){
  stopRecording();S.view=b.dataset.value;S.range=S.view==='tasks'?'week':'all';S.status=S.view==='tasks'&&boss()?'unfinished':'';
  S.limit=50;S.selected='';S.brief='';S.mobile=false;S.sub='shipment';paint();return;
 }
 if(a==='deadline'){
  stopRecording();S.status=b.dataset.value;
  S.selected='';S.limit=50;S.mobile=false;S.brief='';paint();return;
 }
 if(a==='refresh'){S.error='';void refresh({reloadClients:true});return;}
 void run(async()=>{const e=selected();S.error='';S.message='';
  if(a==='clear-filters'){S.search='';S.assortmentFilter='';S.status='';S.range='all';S.kind='';S.manager=boss()?'':currentProfile.name;S.limit=50;S.mobile=false;}
  else if(a==='date'){stopRecording();S.date=b.dataset.value;S.selected='';S.brief='';S.mobile=false;}
  else if(a==='more'){S.limit+=50;}
  else if(a==='search'){S.limit=50;S.selected='';}
  else if(a==='load-events'){const r=await db.from('crm_task_events_v4').select('*').eq('task_id',e.t.id).order('created_at',{ascending:true}).limit(200);if(r.error)throw r.error;S.events.set(e.t.id,r.data||[]);}
  else if(a==='generate'){openBatch();}
  else if(a.startsWith('batch-')){await batchAction(a,b.dataset.value);}
  else if(a==='metric'){S.view='history';S.range='week';S.status=b.dataset.value==='shelf'?'shelf':'';S.kind=b.dataset.value==='shelf'?'':b.dataset.value;S.sub=b.dataset.value==='shelf'?'shelf':'shipment';S.selected='';S.brief='';}
  else if(a==='bar-manager'){S.manager=b.dataset.value;S.view='history';S.range='week';S.status='';S.kind=b.dataset.kind||'work';S.selected='';S.brief='';}
  else if(a==='control-open'){S.view='tasks';S.selected=b.dataset.value;S.mobile=true;}
  else if(a==='add'){if(!boss()){openAddTask();}else{if(!e?.r||!e.c)throw Error('Сначала выберите клиента в конкретном дне маршрута');S.sub='create';S.mobile=true;}}
  else if(a==='add-target'){const d=draft(e),sku=String(d.targetSku||'').trim(),qty=Number(d.targetQty||1);if(!/^\d+(\/\d+)+$/.test(sku)||qty<=0||!Number.isFinite(qty))throw Error('Укажите точный артикул и положительное количество');const r=await db.from('price_list').select('sku,product').eq('sku',sku);if(r.error)throw r.error;const names=[...new Set((r.data||[]).map(x=>x.product))];if(names.length!==1)throw Error('Артикул не найден однозначно в общем прайсе');d.targetItems=d.targetItems||[];if(d.targetItems.some(x=>x.sku===sku))throw Error('Этот SKU уже есть в плане');if(d.targetItems.length>=10)throw Error('До 10 SKU в одной задаче');d.targetItems.push({sku,product:names[0],qty});saveDraft(e);}
  else if(a==='remove-target'){const index=Number(b.parentElement.querySelector('[data-tr-target-index]')?.dataset.trTargetIndex);draft(e).targetItems.splice(index,1);saveDraft(e);}
  else if(a==='create-task'){const r=await rpc('crm_task_create_v4',{p_route:e.r.id,p_items:draft(e).targetItems||[]});if(r.task){allTasks.unshift(r.task);}S.sub='shipment';S.message='Задача поставлена назначенному менеджеру по маршруту.';await refresh();}
  else if(a==='enroll'){await enroll(e);}
  else if(a==='prepare-plan'){const d=draft(e);d.agentProposal=null;const p=await workspace('prepare_plan_v5',e,{transcript:d.question||''});if(p.mode==='needs_details'){d.answer=p.question;d.plan=null;}else{d.plan=p.draft;d.planTitle=p.draft.title;d.planBasis=p.draft.basis;d.planExpected=p.draft.expected_result;d.planStage=p.draft.stage;d.agentProposal=p;d.answer=p.summary+' Ничего не создано.';}}
  else if(a==='validate-plan'){const d=draft(e);d.agentProposal=null;const p=await workspace('validate_plan_v5',e,{plan:{...d.plan,title:d.planTitle,basis:d.planBasis,expected_result:d.planExpected,stage:d.planStage}});d.agentProposal=p;d.answer=p.summary;}
  else if(a==='save-profile'){await saveProfile(e);}
  else if(a==='brief'){if(S.sub==='profile')S.sub='shipment';const r=await assistant(e.t?'question':'brief',e,e.t?'Объясни выбранную задачу тремя короткими пунктами: что сделать; какой результат уже записан; следующий шаг. Пиши для менеджера простыми словами. Не показывай названия полей, коды и технические статусы. Учитывай тип задачи: проверка выкладки подтверждается фотоконтролем, продажа — данными 1С. Если результат не записан, так и скажи.':'');draft(e).answer=r.answer;}
  else if(a==='objection'){const r=await assistant('objection',e,draft(e).reason||draft(e).fact);draft(e).answer=r.answer;}
  else if(a==='ask-lera'){const d=draft(e);d.agentProposal=null;if(recordCommand(d.question||'')||boss()&&e.r&&taskCommand(d.question||'')){const r=await routeAgent('prepare_route_task',{transcript:d.question});if(r.mode==='prepared'){d.agentProposal=r;if(r.draft.operation==='create'){d.plan=r.draft;d.planTitle=r.draft.title;d.planBasis=r.draft.basis;d.planExpected=r.draft.expected_result;d.planStage=r.draft.stage;}d.answer=r.summary+' Ничего не создано. Проверьте и подтвердите.';}else d.answer=r.question;}else{const r=await assistant('question',e,d.question||'Что сделать по этому клиенту?');draft(e).answer=r.answer;}}
  else if(a==='confirm-agent-task'){const d=draft(e),p=d.agentProposal;if(!p)throw Error('Повторите поручение Лере');await routeAgent('commit_route_task',{draft:p.draft,approval_token:p.approval_token,confirmation:'подтверждаю'});if(p.draft.operation==='report')Object.assign(d,{fact:p.draft.fact,reason:p.draft.reason||'',next:p.draft.next,nextDate:p.draft.date});if(p.draft.operation==='profile')Object.assign(d,{category:p.draft.profile.role_type,assortment:p.draft.profile.assortment,skuCount:p.draft.profile.sku_count,skuOur:p.draft.profile.sku_our});saveDraft(e);d.agentProposal=null;d.answer='Подтверждённое действие выполнено. Данные обновлены.';}
  else if(a==='cancel-agent-task'){draft(e).agentProposal=null;draft(e).answer='Действие отменено.';}
  else if(a==='question-voice'){await startVoice(e,'question');}
  else if(a==='shelf-voice'){await startVoice(e,'shelf');}
  else if(a==='note-voice'){await startVoice(e,'note');}
  else if(a==='report-voice'){await startVoice(e,'report');}
  else if(a==='stop-voice'){stopRecording();}
  else if(a==='retry-voice'&&S.pendingClips.length){if(S.recordBusy||S.recording)throw Error('Дождитесь окончания записи');const pending=S.pendingClips.slice();for(const c of pending){await transcribeClip(c,c.e,c.target,true);if(S.pendingClips.some(x=>x.blob===c.blob))break;}}
  else if(a==='parse-shelf'){await parseShelf(e);}
  else if(a==='save-empty-shelf'){if(!e.r)throw Error('Выберите визит');await rpc('crm_shelf_save_v4',{p_client:e.c.id,p_route:e.r.id,p_items:[],p_transcript:'Подтверждаю: наших товаров на полке нет',p_note:draft(e).note,p_photos:draft(e).photos});S.message='Отсутствие наших товаров на полке подтверждено. Запас не оценивался.';await refresh();}
  else if(a==='save-shelf'){const d=draft(e);if(!e.r)throw Error('Откройте клиента из дня маршрута');if(!d.items.length||d.parsedTranscript!==d.transcript)throw Error('Сначала разберите актуальную диктовку и проверьте количества');await rpc('crm_shelf_save_v4',{p_client:e.c.id,p_route:e.r.id,p_items:d.items,p_transcript:d.transcript,p_note:d.note,p_photos:d.photos});S.message='Сверка полки сохранена в выбранной ТТ.';d.items=[];d.transcript='';d.photos=[];saveDraft(e);await refresh();}
  else if(a==='save-report'){if(!e.t)throw Error('Для этого визита ещё нет задачи');const d=draft(e),value=reportValue(d);await rpc('crm_task_report_v4',{p_task:e.t.id,p_fact:value.fact,p_reason:value.reason,p_next:value.next,p_next_date:value.date});Object.assign(e.t,{fact_result:value.fact,fail_reason:value.reason,next_action:value.next,next_contact_date:value.date});S.message='Договорённость и следующий шаг сохранены. Задача на отгрузку вручную не закрывается.';try{await reviewSavedReport(e,d,value);}catch{S.message+=' Оценка Леры временно недоступна; отчёт сохранён.';}}

  else if(a==='director-close'){
   if(!canDirectorClose(e))throw Error('TASK_DIRECTOR_CLOSE_NOT_OVERDUE');
   const d=draft(e),comment=String(d.directorCloseComment||'').trim();
   if(comment.length<5)throw Error('TASK_DIRECTOR_COMMENT_REQUIRED');
   const saved=await rpc('crm_task_director_close_v1',{p_task:e.t.id,p_comment:comment});
   if(!saved?.task)throw Error('CRM не подтвердила закрытие. Обновите список задач.');
   refreshController?.controller.abort();overviewFlight?.abort();overviewFlight=null;
   const core=values('tasks').find(t=>t.id===saved.task.id);
   if(core&&core!==e.t)Object.assign(core,saved.task);
   Object.assign(e.t,saved.task);S.overview=null;S.overviewError='';S.revision++;S.events.delete(e.t.id);
   d.directorCloseComment='';saveDraft(e);
   S.message='Задача закрыта руководителем. Комментарий сохранён для следующих задач.';
   paint();w.dispatchEvent(new w.Event('crm-tasks-updated'));
   await refresh({restart:true});
  }
  else if(a==='cancel'){const reason=prompt('Причина отмены задачи (история будет сохранена)');if(reason){await rpc('crm_task_cancel_v4',{p_task:e.t.id,p_reason:reason});e.t.review_status='stale_review';S.message='Задача отменена с сохранением истории; в выполненные не засчитана.';await refresh();}}
  else if(a==='decision'){const text=prompt('Решение совещания: дальнейшее действие, ответственный и срок');if(text){await rpc('crm_task_review_v4',{p_task:e.t.id,p_decision:text});S.message='Решение совещания сохранено.';}}
 });});}
function errorText(e){const t=e.message||String(e);const map={TASK_PLANNING_FEEDBACK_CHANGED:'Появились новые переговоры или решения. Откройте проект заново и проверьте его.',TASK_DIRECTOR_CLOSE_NOT_OVERDUE:'Руководитель может закрыть только открытую задачу после срока проверки 1С.',TASK_DIRECTOR_CLOSE_FORBIDDEN:'Закрытие доступно руководителю филиала.',TASK_DIRECTOR_COMMENT_REQUIRED:'Укажите причину или договорённость для следующих задач.',CLIENT_ARCHIVED:'Торговая точка в архиве.',TASK_SKU_ALREADY_ON_SHELF:'Артикул уже есть на полке этой ТТ.',TASK_SKU_HISTORY_EXCLUDED:'Артикул не подходит по истории закупок или возвратам.',TASK_FIELD_INVERTER_FORBIDDEN:'Инверторные сварочные аппараты запрещены для клиентов выездных менеджеров. Выберите другой товар.',TASK_SEASON_REASON_REQUIRED:'Для летнего товара зимой укажите конкретное основание сезонного исключения или замените SKU.',TASK_PROFILE_REQUIRED:'Подтвердите недостающие сведения в карточке клиента.',TASK_SHELF_REQUIRED:'Сохраните пересчёт полки, если для этой ТТ наступил срок.',TASK_RESULT_REQUIRED:'Укажите достигнутый результат, следующий шаг и дату.',TASK_PROFILE_INVALID:'Проверьте категорию, ассортимент и количество SKU.',TASK_CONTEXT_TOO_LARGE:'Данных клиента слишком много для автоматической подготовки. Составьте план вручную: выберите товары в прайсе и проверьте его.',TASK_TARGETS_INVALID:'Проверьте артикулы и количества в черновике. Товары можно изменить через прайс и склад без повторной подготовки Лерой.',TASK_SKU_TARGETS_REQUIRED:'Для рабочего клиента нужны конкретные товары и количества.',TASK_PLAN_REQUIRED:'Нужны цель, основание и конкретный ожидаемый результат.',TASK_STAGE_INVALID:'Проверьте этап задачи.',shelf_items_missing:'Не удалось разобрать позиции. Укажите артикул и количество.',shelf_sku_unclear:'Артикул распознан не полностью. Уточните цифры и дроби.',shelf_duplicate_sku:'Артикул назван повторно. Уточните количество без повторов.',shelf_quantity_unclear:'Не удалось однозначно определить количество. Уточните диктовку.',shelf_unknown_sku:'Один из артикулов не найден однозначно в общем прайсе. Проверьте диктовку.',budget_unavailable:'Лимит или учёт расходов Леры временно недоступен.',TASK_CREATE_FORBIDDEN:'Постановка плана доступна руководителю.',TASK_CONFIRMATION_INVALID:'Предложение изменено или истекло. Повторите поручение Лере.',TASK_ROUTE_REQUIRED:'Выберите утверждённый визит рабочего клиента в маршруте.',task_context_unavailable:'Не удалось прочитать данные задачи. Попробуйте обновить раздел.'};if(map[t])return map[t];if(t.startsWith('TASK_TARGETS_INVALID:'))return 'Проверьте товары: '+t.slice('TASK_TARGETS_INVALID:'.length).trim();if(/unique|duplicate key/i.test(t))return 'По этому юрлицу уже есть утверждённый план на эту неделю.';if(/TASK_NEXT_STEP_REQUIRED/.test(t))return 'Укажите следующее действие и дату.';if(/TASK_STOCK_STALE/.test(t))return 'Остатки Витебска устарели. Нужен отчёт за сегодня или вчера.';if(/TASK_INSUFFICIENT_STOCK/.test(t))return 'Указанное количество превышает доступный остаток Витебска.';return t.slice(0,350);}
let mutationBusy=false;async function run(f){if(mutationBusy)return;mutationBusy=true;try{await f();}catch(e){S.error=errorText(e);}finally{mutationBusy=false;paint();}}
// Compact generation presentation preserves the existing SKU-selection engine.
const oldProposals=w.renderAIWeekProposals;
if(typeof oldProposals==='function')w.renderAIWeekProposals=function(mgr,date,mode){if(mode==='call')return oldProposals.apply(this,arguments);const box=document.getElementById('aiweek-result');if(!box)return;box.classList.add('tr-v4-proposals');box.innerHTML='<div class="trp-head"><b>'+esc(mgr)+' · '+esc(pretty(date))+'</b><button class="btn-secondary" onclick="pickAIDay('+esc(JSON.stringify(mgr))+')">← Дни маршрута</button></div><p class="trp-sub">План на неделю по маршруту. Замены в той же товарной группе засчитываются по 1С. Срез выполнения — пятница 15:00.</p><button class="btn-primary" onclick="approveAllAIWeek('+esc(JSON.stringify(mgr))+','+esc(JSON.stringify(date||''))+','+esc(JSON.stringify(mode||''))+')">Утвердить все</button>'+_aiWeekProposals.map((p,i)=>'<div class="trp-card"><div class="trp-head"><div><b>'+esc(p.client)+'</b><div class="trp-sub">'+esc(_aiClientForProposal(p)?.client_status||'')+' · '+esc(p.title||'Задача по клиенту')+'</div></div><div>'+(p._done?'Утверждено':'<button class="btn-primary" onclick="approveAIWeekTask('+i+','+esc(JSON.stringify(mgr))+','+esc(JSON.stringify(date||''))+','+esc(JSON.stringify(mode||''))+')">В работу</button> <button class="btn-secondary" onclick="editAIProposal('+i+','+esc(JSON.stringify(mgr))+','+esc(JSON.stringify(date||''))+','+esc(JSON.stringify(mode||''))+')">Изменить</button>')+'</div></div><div class="trp-items">'+(p.items||[]).map(x=>'<div class="trp-item"><div><b>'+esc(x.sku)+'</b> · '+esc(x.product)+'</div><b>'+esc(x.qty)+' шт.</b></div>').join('')+'</div>'+(!(p.items||[]).length?'<div>'+esc(p.title||'Уточнить профиль и согласовать следующий шаг')+'</div>':'')+'<details><summary>Обоснование и подробности</summary><p>'+esc(p.basis||p.why||'')+'</p><p>'+esc(p.task||'')+'</p><p>'+esc(p.expected_result||'')+'</p></details></div>').join('');};
const oldApprove=w.approveAIWeekTask;
if(typeof oldApprove==='function')w.approveAIWeekTask=async function(idx,mgr,date,mode){
 const p=_aiWeekProposals[idx];if(!p||p._done)return;
 const c=_aiClientForProposal(p);
 if(mode==='call'||c?.client_status!=='Рабочий')return oldApprove.apply(this,arguments);
 if(!(p.items||[]).length){alert('Перед утверждением укажите конкретные SKU и количества');return;}
 if(!_requireFreshStock(true))return;_validateAIProposalStock(p);
 if(p._stockErrors?.length){alert('Проверьте остатки: '+p._stockErrors.join('; '));return;}
 const r=values('routes').find(r=>r.client_id===c.id&&r.visit_date===date&&r.manager_name===mgr&&!r.removed);
 if(!r){alert('Для постановки выберите утверждённый визит этого клиента в маршруте');return;}
 try{
  const result=await rpc('crm_task_create_v4',{p_route:r.id,p_items:p.items.map(x=>({sku:x.sku,qty:Number(x.qty)}))});
  if(result.task){allTasks.unshift(result.task);const meta={basis:p.basis||p.why||null,ai_reason:p.basis||p.why||null};
   const saved=await db.from('tasks').update(meta).eq('id',result.task.id);if(!saved.error)Object.assign(result.task,meta);}
  p._done=true;S.message='Недельная задача поставлена менеджеру. Отгрузки в товарных группах сверяет 1С.';
  renderAIWeekProposals(mgr,date,mode);await refresh();
 }catch(e){alert(/unique|duplicate/i.test(e.message)?'По этому юрлицу уже есть утверждённый план на эту неделю. Откройте его в задачах.':'Задача не поставлена: '+e.message);}
};
// Preserve task history on load without changing shared core behavior for other audiences.
for(const name of ['cleanupDuplicateOpenTasks','cleanupLegacyTaskBacklog','repairReportedTasks','cleanupPendingAutoTasks']){const prev=w[name];if(typeof prev==='function')w[name]=function(){return allowed()?Promise.resolve(0):prev.apply(this,arguments);};}
const visitForms=new WeakMap();
const activeSkuVisits=new Map();
w.addEventListener('resanta-negotiation-visit-saved',({detail})=>{
 const active=activeSkuVisits.get(detail?.form),visit=detail?.visit;
 if(!active||active.actor!==currentProfile?.id||!visit||String(visit.client_id)!==active.clientId||String(visit.date)!==active.date||
    (active.routeId&&String(visit.route_plan_id)!==active.routeId))return;
 const skipped=new Set(detail.skippedSkuTasks||[]);
 for(const {plan,form} of active.controls)if(!skipped.has(plan.taskId))form.clearDraft?.();
 activeSkuVisits.delete(detail.form);
});
const visitResult=id=>document.getElementById(id==='qv-open-tasks'?'qv-result-val':'v-result')?.value||'';
const oldVisitRenderer=w.renderOpenTasksBlock;
if(typeof oldVisitRenderer==='function')w.renderOpenTasksBlock=function(clientId,containerId,prefix,decisions,standTasks){
 oldVisitRenderer.call(this,clientId,containerId,prefix,decisions,standTasks);
 visitForms.delete(decisions);
 const container=document.getElementById(containerId);
 if(!container)return;
 const fields=w.crmVisitSkuFields;
 const date=prefix==='qv'&&typeof qvVisitDate!=='undefined'?qvVisitDate:(typeof TODAY!=='undefined'?TODAY:day());
 const routeId=prefix==='qv'&&typeof qvRoutePlanId!=='undefined'?qvRoutePlanId:null;
 const actor=currentProfile?.id;
 const manager=currentProfile?.name;
 const formType=prefix==='qv'?'quick':'visit';
 activeSkuVisits.delete(formType);
 const tasks=values('tasks').filter(t=>String(t.client_id)===String(clientId));
 let managed=false;
 for(const row of container.querySelectorAll('[data-task-id]')){
  const task=tasks.find(t=>String(t.id)===row.dataset.taskId);
  if(task&&!taskVisible(task,visitTaskCutoff(date))){
   row.remove();
   continue;
  }
  const kind=visitTaskKind(task);
  if(!kind||!row.firstElementChild)continue;
  const hint=document.createElement('div');
  hint.style.cssText='font-size:11px;color:var(--sub)';
  hint.textContent=kind==='work'
   ?'Предложите позиции из плана. Отгрузку подтвердит 1С.'
   :'Запишите итог визита. Разбор завершает руководитель.';
  row.dataset.visitManagedTask=row.dataset.taskId;
  row.removeAttribute('data-task-id');
  row.replaceChildren(row.firstElementChild,hint);
  managed=true;
 }
 if(managed&&container.firstElementChild)container.firstElementChild.textContent='Открытые задачи по клиенту';
 if(!container.querySelector('[data-task-id],[data-visit-managed-task]'))container.style.display='none';
 if(!fields||!allowed()||!actor||!manager||!client(clientId)||String(clientId).startsWith('plan_'))return;
 const active={actor,clientId:String(clientId),date,routeId,controls:[],container};
 visitForms.set(decisions,active);
 activeSkuVisits.set(formType,active);
 const current=()=>currentProfile?.id===actor&&visitForms.get(decisions)===active;
 active.ready=(async()=>{
  let plans;
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),8000);
  try{
   const query=db.from('crm_task_contracts_v4')
    .select('task_id,client_id,manager_name,week_start,route_id,route_day,state,targets,progress,baseline_ready,check_issue,task:tasks!crm_task_contracts_v4_task_id_fkey(id,done,review_status,closed_by,ai_stock_items)')
    .eq('client_id',clientId).eq('manager_name',manager).eq('week_start',monday(date));
   const {data,error}=await abortable(query,controller.signal);
   if(error)throw error;
   plans=(data||[]).filter(row=>String(row.client_id)===String(clientId)&&row.manager_name===manager)
    .map(row=>visitSkuPlan(row.task,date,row)).filter(Boolean);
  }catch(error){
   // The task cache can still show an actual contract, but its due date is not its week.
   console.warn('Не удалось обновить задачи визита:',error.message);
   plans=tasks.filter(t=>contract(t)?.manager_name===manager).map(t=>visitSkuPlan(t,date)).filter(Boolean);
  }finally{clearTimeout(timeout);}
  if(!current()||!plans.length)return;
  const plannedIds=new Set(plans.map(plan=>plan.taskId));
  for(const row of container.querySelectorAll('[data-task-id],[data-visit-managed-task]')){
   const id=row.dataset.taskId||row.dataset.visitManagedTask;
   if(plannedIds.has(id)){row.remove();delete decisions[id];}
  }
  active.controls=plans.map(plan=>{
   const form=fields.create(plan.items,date,{draftKey:fields.draftKey?.(actor,clientId,date,routeId,plan.taskId)});
   form.updateFacts(plan.progress);
   container.append(form.element);
   return {plan,form};
  });
  container.style.display='block';
  void db.rpc('crm_visit_sku_history_v1',{p_client:clientId,p_tasks:[...plannedIds],p_date:date,p_route:routeId})
   .then(({data,error})=>{
    if(error||!current()||!Array.isArray(data))return;
    for(const {plan,form} of active.controls)form.showHistory?.(data.filter(row=>row.task_id===plan.taskId));
   }).catch(()=>{});
 })();
};
w.crmVisitSkuReadyV1=decisions=>visitForms.get(decisions)?.ready;
const oldVisitValidator=w.validateOpenTasksBlock;
if(typeof oldVisitValidator==='function')w.validateOpenTasksBlock=function(containerId,decisions){
 const error=oldVisitValidator.call(this,containerId,decisions);
 if(error)return error;
 const activeForm=visitForms.get(decisions);
 if(!activeForm||activeForm.container.style.display==='none')return null;
 return activeForm.controls.map(({form})=>form.validate(visitResult(containerId))).find(Boolean)||null;
};
const oldVisitPayload=w.v2264TaskPayload;
if(typeof oldVisitPayload==='function')w.v2264TaskPayload=function(decisions){
 const payload=oldVisitPayload.call(this,decisions);
 const activeForm=visitForms.get(decisions);
 if(!activeForm||activeForm.container.style.display==='none')return payload;
 for(const {plan,form} of activeForm.controls){
  const sku_outcomes=form.values();
  if(sku_outcomes.length)payload.push({task_id:plan.taskId,sku_outcomes});
 }
 return payload;
};
const oldVisitDecisions=w.applyOpenTasksDecisions;
if(typeof oldVisitDecisions==='function')w.applyOpenTasksDecisions=async function(containerId,decisions){const filtered={...decisions};for(const [id,d]of Object.entries(filtered)){const t=values('tasks').find(x=>x.id===id);if(d?.done&&(contract(t)||work(t)))delete filtered[id];}return oldVisitDecisions.call(this,containerId,filtered);};
let scheduled=false;function schedule(){if(scheduled)return;scheduled=true;setTimeout(()=>{scheduled=false;if(document.getElementById('page-tasks')?.classList.contains('active'))paint();},70);}
for(const name of ['renderTasks','goPage']){const prev=w[name];if(typeof prev==='function')w[name]=function(){const page=document.getElementById('page-tasks');
 if(allowed()&&page&&(name==='renderTasks'||arguments[0]==='tasks'))mountTaskShell(page);
 const legacyHidden=name==='renderTasks'&&allowed()&&page?.classList.contains('tasksv4-active');const result=legacyHidden?undefined:prev.apply(this,arguments);if(name==='goPage'&&arguments[0]!=='tasks'){stopRecording();const shelf=document.getElementById(ID)?.querySelector('[data-tr-shelf-host]');if(shelf)w.crmShelfCount?.stopRecording(shelf);}schedule();return result;};}
const oldLoad=w.loadData;if(typeof oldLoad==='function')w.loadData=async function(){const result=await oldLoad.apply(this,arguments);S.loadedWeek='';schedule();return result;};
w.addEventListener('crm-visit-review-saved',event=>{
 const result=event.detail;
 if(!result?.potential_closed||!result.task||S.uid!==currentProfile?.id)return;
 const task=result.task,previous=S.rows.find(t=>t.id===task.id),core=values('tasks').find(t=>t.id===task.id);
 if(previous)Object.assign(previous,task);
 if(core&&core!==previous)Object.assign(core,task);
 const a=assignment(task);if(a)a.completed_at=task.done_at;
 S.revision++;S.overview=null;S.overviewError='';
 if(overviewFlight){overviewFlight.abort();overviewFlight=null;}
 if(document.getElementById('page-tasks')?.classList.contains('active')){
  S.message='Итог сохранён. Задача по потенциальному клиенту завершена.';
  paint();
  void refresh({restart:true});
 }
 w.dispatchEvent(new w.Event('crm-tasks-updated'));
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stopRecording();});
w.addEventListener('pagehide',stopRecording);
w.addEventListener('crm-client-archived',({detail})=>{
 const affected=new Set(detail.task_ids||[]);
 refreshController?.controller.abort();overviewFlight?.abort();overviewFlight=null;
 S.overview=null;S.overviewError='';S.revision++;
 for(const t of S.rows)if(affected.has(t.id))Object.assign(t,{closed_by:'Архив клиента',review_status:'stale_review'});
 S.clientRows=S.clientRows.filter(c=>c.id!==detail.client_id);
 if(detail.client)S.clientRows.push(detail.client);
 if(document.getElementById('page-tasks')?.classList.contains('active'))void refresh({restart:true});
});
w.addEventListener('crm-shelf-saved',()=>{
 S.loaded=false;
 if(document.getElementById('page-tasks')?.classList.contains('active'))void refresh();
});
setInterval(()=>{if(document.getElementById('page-tasks')?.classList.contains('active')&&!S.recording&&!S.recordBusy&&!document.activeElement?.matches?.('#'+ID+' input,#'+ID+' textarea,#'+ID+' select')){void refresh();}},120000);
async function openAgentRoute(data){
 if(!allowed()||!boss())throw Error('TASK_CREATE_FORBIDDEN');
 if(B.busy)throw Error('Сейчас готовится маршрут. Дождитесь завершения или остановите подготовку.');
 if(!S.loaded)await refresh({all:false});
 if(!S.managers.some(x=>x.name===data.manager)||!/^\d{4}-\d{2}-\d{2}$/.test(data.date))throw Error('TASK_ROUTE_REQUIRED');
 const r=await db.from('route_plans').select('*').eq('manager_name',data.manager).eq('visit_date',data.date).limit(1000);
 if(r.error)throw r.error;
 const rs=(r.data||[]).filter(x=>data.route_ids.includes(x.id)&&!network(x)&&!x.removed&&(x.approved||x.review_status==='approved'));
 if(!rs.length)throw Error('TASK_ROUTE_REQUIRED');
 const ids=[...new Set(rs.flatMap(routeIds))],cs=await db.from('clients').select('*').in('id',ids);
 if(cs.error)throw cs.error;
 for(const c of cs.data||[]){const old=allClients.find(x=>x.id===c.id);if(old)Object.assign(old,c);else allClients.push(c);}
 for(const route of rs){const old=allRoutePlans.find(x=>x.id===route.id);if(old)Object.assign(old,route);else allRoutePlans.push(route);}
 S.week=monday(data.date);S.manager=data.manager;S.range='week';S.status='unfinished';S.kind='';S.search='';
 w.goPage?.('tasks','Задачи');openBatch();B.manager=data.manager;
 // Preparation has no writes; explicit approval uses the same reviewed batch UI.
 void batchAction('batch-day',data.date).catch(e=>{S.error=errorText(e);paint();});paint();
}
// Once the all-dates workspace is visible, the badge and destination read the same
// task objects, including changes applied to the open workspace before the next poll.
function overviewUsesHistory(){
 return (S.allLoaded||S.overdueLoaded&&wantsOverdueQueue())&&S.loadedWeek===S.week&&wantsAll()&&document.getElementById('page-tasks')?.classList.contains('active')&&
  (boss()||currentProfile.region==='Витебск')&&!['triovist','payment_executor','service_manager'].includes(currentProfile.access_scope);
}
function overviewTasks(){
 if(!allowed()||S.uid!==currentProfile?.id)return [];
 if(overviewUsesHistory())return scopedTasks().filter(t=>t.closed_by!=='Архив клиента'&&!client(t.client_id)?.is_archived&&taskVisible(t));
 const o=S.overview;
 return o?[...o.rows].filter(t=>taskVisible(t,day(),o.assignments.get(t.id)||null,o.contracts.get(t.id)||null)):[];
}
w.RESANTA_TASKS_ROUTE_V4=Object.freeze({version:'6.6',visitSkuPlan,visitTaskKind,openAgentRoute,preserveHistory:allowed,paint,refresh:()=>refresh({reloadClients:true}),ensure,overviewError:()=>S.uid===currentProfile?.id?S.overviewError:'',ready:()=>S.uid===currentProfile?.id&&(!!S.overview||overviewUsesHistory()),revision:()=>S.revision,overview:overviewTasks,overdue,openOverdue:()=>{if(!allowed())return;resetTaskActor();S.view='tasks';S.range='all';S.status='overdue';S.kind='';S.manager=boss()?'':currentProfile.name;S.search='';S.assortmentFilter='';S.selected='';S.limit=50;S.mobile=false;w.goPage?.('tasks','Задачи');paint();},stopRecording,snapshot:()=>({week:S.week,view:S.view,contractCount:S.contracts.length,feed:S.feed}),commercial,prepareAgentTask:text=>{const e=selected();return e?.c&&document.getElementById('page-tasks')?.classList.contains('active')&&(recordCommand(text)||boss()&&e.r)?routeAgent('prepare_route_task',{transcript:text}):null;},commitAgentTask:payload=>routeAgent('commit_route_task',payload),recording:()=>S.recording||S.recordBusy,context:()=>{if(!document.getElementById('page-tasks')?.classList.contains('active')||!allowed())return null;const e=selected();return e?.c?{client_id:e.c.id,task_id:e.t?.id||null,route_id:e.r?.id||null}:null;}});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',schedule,{once:true});else schedule();
})(window);
