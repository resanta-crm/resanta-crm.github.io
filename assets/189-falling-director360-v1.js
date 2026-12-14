/* RESANTA CRM · Falling clients / Recovery 360 · director UI v1
 * Recovery analytics on the existing v20/v22716 falling-client engine.
 * The manager receives a recovery task only when the supervisor assigns it.
 */
(function(w,d){
'use strict';
if(w.RESANTA_FALLING360_V1)return;
const ID='falling360-root',CSS='falling360-style-v1',PAGE='page-falling';
const $=id=>d.getElementById(id);
const n=v=>Number(v)||0;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>w.crmSalesDisplay.amount(v);
const short=v=>Math.abs(n(v))>=1000000?(n(v)/1000000).toFixed(2).replace('.',',')+' млн':Math.abs(n(v))>=1000?(n(v)/1000).toFixed(1).replace('.',',')+' тыс.':fmt(v);
const norm=v=>String(v||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/gi,' ').trim();
const ymd=v=>String(v||'').slice(0,7);
const monthName=v=>{try{return new Intl.DateTimeFormat('ru-RU',{month:'short',year:'2-digit'}).format(new Date(v+'-01T12:00:00'))}catch(_){return v}};
const shift=(v,delta)=>{const a=String(v||'').split('-').map(Number);if(a.length!==2||!a[0]||!a[1])return v;const d=new Date(Date.UTC(a[0],a[1]-1+delta,1));return d.toISOString().slice(0,7)};
const fromYear=v=>String(Number(v.slice(0,4))-1)+v.slice(4);
const money=fmt;
const exactMoney=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const lossPercent=new Intl.NumberFormat('ru-RU',{style:'percent',maximumFractionDigits:2});
// Same field team as the Sales 360 report.
const fieldManagers=['Ачинович','Руднев','Шкуран'];
const isBoss=()=>{try{return currentProfile?.role==='boss'}catch(_){return false}};
const asArray=v=>Array.isArray(v)?v:[];
let wrapped=false,root=null,segment='all',showMore=false,focus='',rendering=false,desk='clients',taskLimit=20;
let routesFlight=null,deskActor='',assigning=false,taskNotice='',assignedTask='';
let salesRefresh=null,salesNotice=null;
let fieldTurnover=null,showFieldLoss=false;
const confirmedCache=new Map(),confirmedPending=new Map();
let lastPaintKey='',lastList=null;
let chartCache={source:null,length:0,rowsKey:'',end:'',data:null};
function sourceRows(){try{return Array.isArray(v20FallingRows)?v20FallingRows:[]}catch(_){return[]}}
function taskRows(){try{return asArray(allTasks)}catch(_){return[]}}
function salesRows(){try{return asArray(allPurchaseHistory)}catch(_){return[]}}
function period(){try{return typeof v20FallingPeriod==='function'?v20FallingPeriod():null}catch(_){return null}}
function salesKey(){return w.crmFastFallingContextKey?.()||''}
function refreshSales(force){
 const key=salesKey();
 if(salesRefresh?.key===key&&(!force||salesRefresh.force))return salesRefresh.promise;
 salesNotice=null;
 const refresh={key,force};
 refresh.promise=Promise.resolve().then(async()=>{
  if(typeof w.crmFastAnalyticsEnsure!=='function')throw new Error('Загрузчик продаж недоступен');
  const ready=await w.crmFastAnalyticsEnsure('falling',force);
  if(salesRefresh!==refresh||salesKey()!==key)return;
  if(!ready)return;
  if(force){
   confirmedCache.delete(confirmedKey(period()||{}));
   fieldTurnover=null;
   salesNotice={key,text:'Продажи из 1С обновлены. Итоги пересчитаны.'};
  }
 }).catch(error=>{
  console.warn('Falling sales refresh',error);
  if(salesRefresh===refresh&&salesKey()===key)salesNotice={key,error:true,text:'Не удалось получить свежие продажи из 1С. Повторите пересчёт.'};
 }).finally(()=>{
  if(salesRefresh!==refresh)return;
  salesRefresh=null;
  if(!$(PAGE)?.classList.contains('active'))return;
  if(salesKey()!==key||w.crmFastFallingCurrentReady?.())w.renderFallingClients();
  else render();
 });
 salesRefresh=refresh;
 render();
 return refresh.promise;
}
function isRecoveryTask(t){return ['falling_ai','falling_manual'].includes(t?.source)||/\[ПАДЕНИЕ ПРОДАЖ\]|восстановить продажи клиента/i.test(String(t?.text||''))}
function taskOpen(t){return !!t&&!t.done&&!['rejected','cancelled'].includes(String(t.review_status||''))}
function recoveryTask(row,all){
 const ids=row.entity?.ids||new Set([String(row.client?.id||'')]);
 const client=row.client||{},target=norm(client.name);
 return all.find(t=>{
  if(!taskOpen(t)||!isRecoveryTask(t))return false;
  if(t.client_id&&ids.has(String(t.client_id)))return true;
  return !t.client_id&&!!target&&norm(t.client_name)===target&&
   (!t.manager_name||!client.manager_name||norm(t.manager_name)===norm(client.manager_name));
 })||null;
}
function clientData(rows){
 const tasks=taskRows();
 return rows.map(x=>({
  ...x,
  recoveryTask:recoveryTask(x,tasks),
  relatedTask:!!x.task
 }));
}
function visible(rows){
 const sev=$('falling-severity')?.value||'all',search=norm($('falling-search')?.value||'');
 return rows.filter(x=>(sev==='all'||x.severity===sev)&&(!search||norm((x.client?.name||'')+' '+(x.client?.region||'')+' '+(x.client?.manager_name||'')).includes(search)));
}
function filtered(rows){
 if(segment==='critical')return rows.filter(x=>x.severity==='critical');
 if(segment==='no-recovery')return rows.filter(x=>!x.recoveryTask);
 if(segment==='with-recovery')return rows.filter(x=>!!x.recoveryTask);
 return rows;
}
function groupManagers(rows){
 const m=new Map();
 for(const x of rows){
  const k=x.client?.manager_name||'Без менеджера';
  let s=m.get(k);if(!s){s={name:k,count:0,loss:0,without:0};m.set(k,s)}
  s.count++;s.loss+=n(x.loss);if(!x.recoveryTask)s.without++;
 }
 return [...m.values()].sort((a,b)=>b.loss-a.loss);
}
function fieldLossManagers(){
 const selected=isBoss()?($('falling-manager')?.value||'all'):currentProfile?.name;
 if(isBoss()&&selected==='all')return fieldManagers;
 return fieldManagers.filter(name=>norm(name)===norm(selected));
}
function fieldTurnoverFor(p,names){
 const months=asArray(p.previous);
 const first=months[0],last=months[months.length-1];
 if(!names.length||!/^\d{4}-\d{2}$/.test(first)||!/^\d{4}-\d{2}$/.test(last))return null;
 const key=JSON.stringify([salesKey(),currentProfile?.id,currentProfile?.name,first,last,names]);
 if(fieldTurnover?.key===key)return fieldTurnover;
 const snapshot={key};
 fieldTurnover=snapshot;
 const client=typeof db!=='undefined'?db:w.db;
 const from=first+'-01',to=new Date(shift(last,1)+'-01T00:00:00Z');
 to.setUTCDate(0);
 const end=to.toISOString().slice(0,10);
 Promise.all(names.map(async name=>{
  const {data,error}=await client.rpc('crm_branch_sales_periods_v1',{
   p_from:from,p_to:end,p_previous_from:from,p_previous_to:end,p_manager:name
  });
  if(error)throw error;
  const amount=data?.periods?.[0]?.field;
  return [name,amount==null||!Number.isFinite(Number(amount))?null:Number(amount)];
 })).then(entries=>{
  snapshot.values=new Map(entries);
 }).catch(error=>{
  console.warn('Falling field turnover',error);
  snapshot.error=true;
 }).finally(()=>{
  if(fieldTurnover===snapshot&&$(PAGE)?.classList.contains('active')&&desk==='clients')render();
 });
 return snapshot;
}
function fieldLossMarkup(p,managers,hasSource){
 const names=fieldLossManagers();
 const snapshot=hasSource?fieldTurnoverFor(p,names):null;
 const amounts=names.map(name=>{
  const loss=managers.filter(group=>norm(group.name)===norm(name)).reduce((sum,group)=>sum+group.loss,0);
  return {name,loss,turnover:snapshot?.values?.get(name)??null};
 });
 const totalLoss=amounts.reduce((sum,row)=>sum+row.loss,0);
 const complete=amounts.every(row=>row.turnover!==null);
 const totalTurnover=complete?amounts.reduce((sum,row)=>sum+row.turnover,0):null;
 const percent=(loss,turnover)=>turnover>0?lossPercent.format(loss/turnover):'—';
 const card='<button type="button" class="f360-kpi'+(showFieldLoss?' selected':'')+'" id="f360-field-loss-button" data-f360-field-loss aria-expanded="'+showFieldLoss+'" aria-controls="f360-field-loss">'+
  '<span>Доля потерь в обороте ТП</span><strong class="f360-red">'+percent(totalLoss,totalTurnover)+'</strong><small>От оборота за тот же период год назад</small></button>';
 if(!showFieldLoss)return {card,panel:'<div id="f360-field-loss" hidden></div>'};
 const message=!names.length?'В выбранной выборке нет торговых представителей.':
  !hasSource?'Продажи за выбранный период пока не загружены.':
  !snapshot||snapshot.error?'Оборот за прошлый год недоступен. Повторите пересчёт.':
  !snapshot.values?'Загружаю оборот из 1С…':'';
 const breakdown=message?'<p role="status">'+esc(message)+'</p>':
  '<p class="f360-muted">Потери клиентов из текущей выборки делятся на оборот всех клиентов торгового представителя за '+esc(p.previousLabel)+'.</p>'+
  '<div class="f360-loss-table"><table><thead><tr><th scope="col">Торговый представитель</th><th scope="col">Потери, BYN</th><th scope="col">Оборот год назад, BYN</th><th scope="col">Доля</th></tr></thead><tbody>'+
  amounts.map(row=>'<tr><th scope="row">'+esc(row.name)+'</th><td>'+esc(exactMoney.format(row.loss))+'</td><td>'+
   (row.turnover===null?'—':esc(exactMoney.format(row.turnover)))+'</td><td>'+percent(row.loss,row.turnover)+'</td></tr>').join('')+
  '</tbody></table></div>';
 return {card,panel:'<section id="f360-field-loss" class="f360-panel" aria-label="Доля потерь по торговым представителям">'+breakdown+'</section>'};
}
function confirmedKey(p){let stamp='';try{stamp=String(crmImportStatus('sales')?.last_success_at||'')}catch(_){}return String(currentProfile?.id||currentProfile?.name||'')+'|'+p.end+'|'+p.mode+'|'+($('falling-manager')?.value||'all')+'|'+stamp}
function confirmedFor(p){
 return confirmedCache.get(confirmedKey(p))||{status:'loading'};
}
function loadConfirmed(p){
 if(!/^[0-9]{4}-[0-9]{2}$/.test(p.end))return;
 const key=confirmedKey(p);if(confirmedPending.has(key))return;
 const client=typeof db!=='undefined'?db:w.db;
 if(confirmedCache.has(key))return;
 if(!client?.rpc){confirmedCache.set(key,{status:'error'});return}
 const selected=$('falling-manager')?.value||'all';
 const manager=isBoss()?(selected==='all'?null:selected):String(currentProfile?.name||'');
 const flight=client.rpc('crm_manager_new_clients_detail_v236135',{p_month:p.end,p_manager:manager}).then(async returns=>{
  if(returns.error)throw returns.error;
  const rows=asArray(returns.data?.rows).filter(x=>x.type==='reactivated');
  const names=isBoss()?(manager?[manager]:[...new Set([...($('falling-manager')?.options||[])].map(x=>x.value).filter(x=>x&&x!=='all'))]):[manager];
  const akbResults=await Promise.allSettled(names.map(name=>client.rpc('crm_sales_month_dashboard_v236374',{p_month:p.end+'-01',p_manager:name})));
  const akb=new Map(names.map((name,i)=>[name,akbResults[i]?.value?.error?null:akbResults[i]?.value?.data?.active_clients??null]));
  confirmedCache.set(key,{status:'ok',rows,akb,manager});
 }).catch(e=>{console.warn('Falling confirmed manager metrics',e);confirmedCache.set(key,{status:'error'})})
 .finally(()=>{confirmedPending.delete(key);if($(PAGE)?.classList.contains('active'))render()});
 confirmedPending.set(key,flight);
}
function monthsFor(end){
 if(!/^\d{4}-\d{2}$/.test(end))return[];
 let start=end>='2026-08'?'2026-08':shift(end,-5),out=[];
 while(start<=end&&out.length<9){out.push(start);start=shift(start,1)}
 return out;
}
function trendFor(rows,end){
 const data=salesRows(),key=rows.map(r=>String(r.entity?.key||r.client?.id||'')).sort().join('|');
 if(chartCache.source===data&&chartCache.length===data.length&&chartCache.rowsKey===key&&chartCache.end===end&&chartCache.data)return chartCache.data;
 const months=monthsFor(end),set=new Set([...months,...months.map(fromYear)]);
 const map=new Map(months.map(m=>[m,{month:m,now:0,prev:0,nowRows:0,prevRows:0}]));
 if(data.length){
  for(const x of rows){
   let hist=[];
   try{hist=typeof w.v22716FallingHist==='function'?asArray(w.v22716FallingHist(x.client)):[]}catch(_){}
   for(const r of hist){
    const ym=ymd(r.month),keyMonth=map.has(ym)?ym:months.find(m=>fromYear(m)===ym);
    if(!keyMonth||!set.has(ym))continue;
    const cell=map.get(keyMonth),value=n(r.revenue);
    if(ym===keyMonth){cell.now+=value;cell.nowRows++}else{cell.prev+=value;cell.prevRows++}
   }
  }
 }
 const result=[...map.values()];
 chartCache={source:data,length:data.length,rowsKey:key,end,data:result};
 return result;
}
function status(row){
 if(row.recoveryTask)return{label:'Возврат в работе',kind:'work'};
 if(row.relatedTask)return{label:'Есть другая задача',kind:'other'};
 return{label:'Нет задачи возврата',kind:'gap'};
}
function allowedManager(value){
 const select=$('falling-manager');return !!select&&[...select.options].some(o=>o.value===value&&!o.disabled);
}
function openClient(id){if(typeof w.openClient==='function')w.openClient(id)}
function openABC(id){if(typeof w.openABCForClient==='function')w.openABCForClient(id)}
async function assignRecovery(button){
 if(assigning)return;
 const client=button.dataset.f360Assign,route=button.dataset.route;
 const area=$('f360-note-edit'),note=String(area?.value||'').trim();
 const feedback=$('f360-task-feedback');
 if(!note){if(feedback)feedback.textContent='Напишите, что менеджеру нужно сделать.';area?.focus();return;}
 const clientDb=typeof db!=='undefined'?db:w.db;
 const actor=currentProfile?.id;
 assigning=true;
 button.disabled=true;
 button.textContent='Назначаю задачу…';
 try{
  const {data,error}=await clientDb.rpc('crm_falling_recovery_create_v1',{p_client:client,p_route:route,p_text:note});
  if(error)throw error;
  if(!data?.task?.id)throw new Error('CRM не вернула номер задачи.');
  if(currentProfile?.id!==actor)return;
  const tasks=taskRows();
  if(!tasks.some(t=>t.id===data.task.id))tasks.unshift(data.task);
  assignedTask=data.task.id;
  taskNotice=data.created?'Задача назначена · '+data.task.manager_name:'Эта задача по возврату уже в работе.';
  desk='tasks';
  render();
  $('f360-task-result')?.scrollIntoView?.({block:'nearest'});
  w.renderTasks?.();
 }catch(e){
  if(feedback?.isConnected)feedback.textContent=e?.message||'Не удалось назначить задачу. Повторите попытку.';
 }finally{
  assigning=false;
  if(button.isConnected){button.disabled=false;button.textContent='Поставить задачу по возврату';}
 }
}
function loadRecoveryRoutes(){
 if(routesFlight||['ready','loading'].includes(w.crmCoreResourceStatusV1?.('routes')?.status)||!w.crmCoreRefreshV22733)return;
 routesFlight=Promise.resolve(w.crmCoreRefreshV22733(['routes'])).catch(()=>{}).finally(()=>{
  routesFlight=null;
  if($(PAGE)?.classList.contains('active')&&focus)render();
 });
}
function recoveryTaskStatus(task){
 if(['rejected','cancelled'].includes(task.review_status))return 'Отменена';
 if(task.done)return 'Завершена';
 if(task.review_status==='pending')return 'К утверждению';
 if(task.review_status==='stale_review')return 'На разборе';
 return task.due_date&&typeof TODAY!=='undefined'&&task.due_date<TODAY?'Срок истёк':'В работе';
}
function recoveryTasksPanel(){
 const name=$('falling-manager')?.value||'all',manager=isBoss()?name:currentProfile?.name;
 const records=taskRows().filter(t=>isRecoveryTask(t)&&(manager==='all'||t.manager_name===manager))
  .sort((a,b)=>Number(b.id===assignedTask)-Number(a.id===assignedTask)||String(b.due_date||b.created_at||'').localeCompare(String(a.due_date||a.created_at||'')));
 const clients=new Map((typeof allClients!=='undefined'?allClients:[]).map(c=>[String(c.id),c]));
 const source=w.crmCoreResourceStatusV1?.('tasks');
 const loading=source&&['idle','loading'].includes(source.status),error=source?.error;
 const detail=records.slice(0,taskLimit).map(task=>{
  const c=clients.get(String(task.client_id));
  const result=task.fact_result||task.done_comment;
  const title=task.title||'Вернуть продажи';
  return '<article class="f360-recovery"><div class="f360-detail-head"><div><strong>'+esc(c?.name||task.client_name||title)+'</strong><div class="f360-muted">'+
    esc(task.manager_name||'Без ответственного')+' · '+esc(task.due_date?'Срок '+task.due_date.split('-').reverse().join('.'):'Срок не задан')+'</div></div>'+
    '<span class="f360-pill">'+esc(recoveryTaskStatus(task))+'</span></div>'+
    (result?'<p>'+esc(result)+'</p>':'<p class="f360-muted">Итог пока не записан.</p>')+
    '<details><summary>Задача</summary><p class="f360-task-text">'+esc(task.text||title)+'</p></details>'+
    (c?'<button type="button" class="f360-btn" data-f360-client="'+esc(c.id)+'">Карточка клиента</button>':'')+'</article>';
 }).join('');
 return '<section class="f360-panel"><div class="f360-sectiontitle">Задачи по возврату <small>Все даты</small></div>'+
  (error?'<p role="status">Не удалось обновить задачи. Нажмите «Обновить».</p>':'')+
  (detail||'<p class="f360-muted">'+(loading?'Загружаю задачи…':error?'':'Задач по возврату для выбранного менеджера пока нет.')+'</p>')+
  (records.length>taskLimit?'<button type="button" class="f360-btn" data-f360-task-more>Показать ещё</button>':'')+'</section>';
}
function compactFilters(){
 const grid=$('falling-period-mode')?.closest?.('.v20-filter-grid');
 if(!grid||grid.querySelector('#falling-extra-filters'))return;
 const extra=d.createElement('details');extra.id='falling-extra-filters';
 const title=d.createElement('summary');title.textContent='Дополнительные фильтры';extra.append(title);
 for(const id of ['falling-severity','falling-search']){
  const field=$(id)?.parentElement;if(field)extra.append(field);
 }
 grid.append(extra);
}
function mount(){
 const page=$(PAGE),pivot=$('falling-kpi'),list=$('falling-list');
 if(!page||!pivot||!list)return null;
 compactFilters();
 root=$(ID);
 if(!root){
  if(!$(CSS)){const style=d.createElement('style');style.id=CSS;style.textContent=styles;d.head.appendChild(style)}
  root=d.createElement('section');root.id=ID;root.setAttribute('aria-label','Падающие клиенты');
  pivot.parentElement.insertBefore(root,pivot);
  root.addEventListener('click',onClick);
  root.addEventListener('input',onInput);
 }
 return root;
}
function makeCard(label,value,subtitle,tone,filterMode){
 return '<button type="button" class="f360-kpi'+(segment===filterMode?' selected':'')+'"'+(filterMode?' data-f360-filter="'+filterMode+'"':'')+'>'+
  '<span>'+esc(label)+'</span><strong'+(tone?' class="'+tone+'"':'')+'>'+esc(value)+'</strong><small>'+esc(subtitle)+'</small></button>';
}
function trendChart(items){
 if(!items.length)return'<p class="f360-muted">Помесячная история не загружена.</p>';
 const max=Math.max(1,...items.flatMap(x=>[Math.max(x.now,0),Math.max(x.prev,0)]));
 const year=items[0].month.slice(0,4),previousYear=String(Number(year)-1);
 const currentMonth=(typeof TODAY!=='undefined'?String(TODAY).slice(0,7):new Date().toISOString().slice(0,7));
 return '<div class="f360-bars" role="img" aria-label="Продажи клиентов в динамике: текущий и аналогичный год">'+items.map(x=>{
  const unfinished=x.month>=currentMonth;
  const currPct=Math.max(0,Math.min(100,x.now/max*100));
  const prevPct=Math.max(0,Math.min(100,x.prev/max*100));
  const hint=unfinished?' · неполный месяц':'';
  const empty=!x.nowRows&&!x.prevRows;
  return '<div class="f360-chartrow"><span class="f360-month">'+esc(monthName(x.month))+(unfinished?'*':'')+'</span>'+
   '<div class="f360-duobars"><div class="f360-bar previous" style="width:'+prevPct.toFixed(1)+'%"></div><div class="f360-bar current" style="width:'+currPct.toFixed(1)+'%"></div></div>'+
   '<div class="f360-chartvalue">'+(empty?'нет данных':esc(x.now<0?exactMoney.format(x.now):short(x.now))+' / '+esc(x.prev<0?exactMoney.format(x.prev):short(x.prev)))+(!empty&&unfinished?'<small>неполный</small>':'')+'</div></div>';
 }).join('')+'</div><div class="f360-legend"><span><i class="f360-swatch current"></i>'+esc(year)+'</span><span><i class="f360-swatch previous"></i>'+esc(previousYear)+'</span></div>';
}
function managerBars(groups){
 if(!groups.length)return'<p class="f360-muted">Нет менеджеров в выбранной выборке.</p>';
 const top=Math.max(1,...groups.map(g=>g.loss));
 return groups.slice(0,8).map(g=>
  '<div class="f360-managerline"><button type="button" data-f360-manager="'+esc(g.name)+'"'+(!allowedManager(g.name)?' disabled title="Недоступен в текущем фильтре CRM"':'')+'>'+esc(g.name)+'</button>'+
  '<span class="f360-managertrack"><i style="width:'+Math.min(100,g.loss/top*100).toFixed(1)+'%"></i></span>'+
  '<span><b>'+esc(short(g.loss))+'</b><small>'+g.count+' клиентов</small></span></div>'
 ).join('');
}
function managerCards(groups,p){
 const confirmed=confirmedFor(p);
 if(confirmed.status==='loading')return '<p class="f360-muted" role="status">Загружаю возобновивших закупки за '+esc(monthName(p.end))+'…</p>';
 if(confirmed.status==='error')return '<p class="f360-muted" role="alert">Данные о возобновлении закупок за '+esc(monthName(p.end))+' недоступны. Нажмите «Обновить».</p>';
 const selected=$('falling-manager')?.value||'all';
 const available=isBoss()?[...($('falling-manager')?.options||[])].map(x=>x.value).filter(x=>x&&x!=='all'&&(selected==='all'||x===selected)):[String(currentProfile?.name||'')];
 const names=[...new Set([...available,...groups.map(x=>x.name),...asArray(confirmed.rows).map(x=>x.manager_name)])].filter(x=>x&&(selected==='all'||x===selected));
 if(!names.length)return '<p class="f360-muted">Нет менеджеров в выбранной выборке.</p>';
 return '<div class="f360-manager-cards">'+names.map(name=>{
  const returned=asArray(confirmed.rows).filter(x=>x.manager_name===name);
  const shipments=returned.reduce((sum,x)=>sum+n(x.current_revenue),0);
  const known=confirmed.status==='ok';
  const value=known?String(returned.length):'—';
  const revenue=known?money(shipments):'—';
  const akb=known?(confirmed.akb?.get(name)??'—'):'—';
  return '<details class="f360-manager-card"><summary><b>'+esc(name)+'</b><span>Возобновили закупки: <strong>'+value+'</strong></span>'+
   '<span>Отгрузки возобновившим закупки: <strong>'+esc(revenue)+'</strong></span><span>АКБ: <strong>'+esc(akb)+'</strong></span></summary>'+
   '<div class="f360-manager-body"><b>Период: '+esc(monthName(p.end))+'</b>'+
   (returned.map(x=>'<div class="f360-returned"><button type="button" data-f360-client="'+esc(x.client_id||'')+'"'+(!x.client_id?' disabled':'')+'>'+esc(x.client_name||'Клиент')+'</button><b>'+esc(money(x.current_revenue))+'</b></div>').join('')||'<p>За выбранный месяц возобновивших закупки нет.</p>')+
   (isBoss()&&allowedManager(name)?'<button type="button" class="f360-btn" data-f360-manager="'+esc(name)+'">Падающие клиенты менеджера</button>':'')+'</div></details>';
 }).join('')+'</div>';
}
function questionsFor(x){
 const top=asArray(x.breakdown?.cats)[0],item=asArray(x.breakdown?.items)[0];
 return [
  'Подтверждено снижение оборота на '+money(x.loss)+(top?' по группе «'+top.name+'»':'')+'.',
  item?'Проверить с клиентом отсутствие повторной покупки «'+item.label+'» и доступный остаток.':'Уточнить ассортимент и причину снижения у клиента.',
  'Причина по истории продаж не установлена. Зафиксировать ответ клиента и согласовать конкретное следующее действие.'
 ];
}
function periodProducts(x,p){
 let history=[];
 try{history=asArray(w.v22716FallingHist?.(x.client))}catch(_){}
 if(!history.length)return '<div class="f360-muted">Подтверждённая товарная история недоступна.</div>';
 const first=new Set(asArray(p.current)),second=new Set(asArray(p.previous));
 const sum=set=>history.reduce((v,r)=>v+(set.has(ymd(r.month))?n(r.revenue):0),0);
 if(Math.abs(sum(first)-n(x.cur))>.02||Math.abs(sum(second)-n(x.prev))>.02)
  return '<div class="f360-muted">Товарные суммы не совпали с итогом клиента. Детализация скрыта до сверки.</div>';
 const items=new Map();
 for(const row of history){const month=ymd(row.month),side=first.has(month)?'cur':second.has(month)?'prev':null;if(!side)continue;
  const group=String(row.category||'Без группы').trim(),sub=String(row.subgroup||'Без подгруппы').trim(),sku=String(row.sku||'').trim(),product=String(row.product||'Без наименования').trim();
  const key=group+'\u0000'+sub+'\u0000'+(sku?'sku:'+sku:'product:'+product);
  if(!items.has(key))items.set(key,{group,sub,sku,product,cur:0,prev:0});items.get(key)[side]+=n(row.revenue);
 }
 const groups=new Map();for(const item of items.values()){
  if(!groups.has(item.group))groups.set(item.group,new Map());
  const subs=groups.get(item.group);if(!subs.has(item.sub))subs.set(item.sub,[]);subs.get(item.sub).push(item);
 }
 const comparison=(cur,prev)=>w.crmSalesDisplay.amountChange(cur-prev)+' · '+(prev>0?w.crmSalesDisplay.growth((cur-prev)/prev*100):cur>0?'Новые продажи':'—');
 return '<div class="f360-products"><h4>Группа → подгруппа → SKU</h4>'+[...groups].map(([group,subs])=>
  '<details><summary><b>'+esc(group)+'</b><span>'+comparison([...subs.values()].flat().reduce((s,x)=>s+x.cur,0),[...subs.values()].flat().reduce((s,x)=>s+x.prev,0))+'</span></summary>'+[...subs].map(([sub,list])=>
   '<details><summary><b>'+esc(sub)+'</b><span>'+comparison(list.reduce((s,x)=>s+x.cur,0),list.reduce((s,x)=>s+x.prev,0))+'</span></summary>'+list.sort((a,b)=>(b.prev-b.cur)-(a.prev-a.cur)).map(item=>
    '<div class="f360-product"><b>'+esc(item.product)+'<small>SKU '+esc(item.sku||'не указан')+'</small></b><span>Было: '+esc(exactMoney.format(item.prev))+'</span><span>Стало: '+esc(exactMoney.format(item.cur))+'</span><strong>'+comparison(item.cur,item.prev)+'</strong></div>'
   ).join('')+'</details>'
  ).join('')+'</details>'
 ).join('')+'</div>';
}
function focusDetails(x,end){
 if(!x)return'';
 const qs=questionsFor(x);
 const noteSource=$('fall-note-'+String(x.client?.id||''));
 const priorNote=noteSource?String(noteSource.value||''):'';
 const monthTrend=trendFor([x],end);
 const route=isBoss()?w.v22716FutureRoute?.(x.client):null,routeInfo=w.crmCoreResourceStatusV1?.('routes');
 const routeLabel=route?[route.visit_date?.split('-').reverse().join('.'),route.address].filter(Boolean).join(' · '):
  routesFlight||routeInfo?.status==='loading'?'Проверяю утверждённые маршруты…':routeInfo?.error?'Не удалось проверить маршруты.':
  'Будущего утверждённого визита нет.';
 return '<div class="f360-detail" id="f360-client-detail">'+
  '<div class="f360-detail-head"><div><b>'+esc(x.client?.name||'Клиент')+'</b><div class="f360-muted">'+esc(x.client?.manager_name||'—')+' · '+esc(x.client?.region||'—')+'</div></div>'+
  '<button class="f360-quiet" type="button" data-f360-close>Свернуть ×</button></div>'+
  '<div class="f360-detail-kpis"><div><span>Было год назад</span><b>'+esc(exactMoney.format(x.prev))+'</b></div><div><span>Текущий период</span><b>'+esc(exactMoney.format(x.cur))+'</b></div><div><span>Снижение</span><b class="f360-red">'+esc(exactMoney.format(-x.loss))+'</b></div></div>'+
  '<div><h4>Что обсудить с клиентом</h4>'+
  qs.map((q,i)=>'<div class="f360-question"><span>'+(i+1)+'.</span><span>'+esc(q)+'</span></div>').join('')+
  '<div class="f360-detailtrend"><h4>Продажи клиента по месяцам</h4>'+trendChart(monthTrend)+'</div></div>'+
  periodProducts(x,period()||{current:[],previous:[]})+
  (isBoss()?'<div class="f360-noteedit"><p>Ближайший визит · '+esc(routeLabel)+'</p><label for="f360-note-edit">Комментарий руководителя для задачи</label><textarea id="f360-note-edit" data-f360-note="'+esc(x.client?.id||'')+'" rows="2" maxlength="4000" placeholder="Что проверить, предложить или проконтролировать">'+esc(priorNote)+'</textarea><button type="button" class="f360-btn" data-f360-save="'+esc(x.client?.id||'')+'" data-f360-name="'+esc(x.client?.name||'')+'">Сохранить комментарий</button></div>':'')+
  '<div class="f360-buttons"><button type="button" class="f360-btn" data-f360-client="'+esc(x.client?.id||'')+'">Открыть клиента</button>'+
  '<button type="button" class="f360-btn" data-f360-abc="'+esc(x.client?.id||'')+'">ABC клиента</button>'+
  (isBoss()?(x.recoveryTask?'<button type="button" class="f360-btn" data-f360-desk="tasks">Задача по возврату</button>':
   '<button type="button" class="f360-btn primary" data-f360-assign="'+esc(x.client?.id||'')+'" data-route="'+esc(route?.id||'')+'"'+(!route||assigning?' disabled':'')+'>Поставить задачу по возврату</button>'):'')+'</div>'+
  (isBoss()?'<div id="f360-task-feedback" class="f360-muted" role="status"></div>':'')+'</div>';
}
function clientsTable(rows,end){
 const ordered=[...rows].sort((a,b)=>n(b.loss)-n(a.loss));
 const shown=showMore?ordered:ordered.slice(0,7);
 if(!shown.length)return'<p class="f360-muted">Для выбранных условий клиентов нет.</p>';
 return '<div class="f360-clientlist">'+shown.map((x,i)=>{
  const st=status(x),selected=focus===String(x.client?.id||'');
  return '<div class="f360-clientrow'+(selected?' active':'')+'"><div class="f360-rank">'+(i+1)+'</div>'+
   '<div class="f360-clientlabel"><b>'+esc(x.client?.name||'—')+'</b><small>'+esc(x.client?.manager_name||'—')+' · '+esc(st.label)+'</small></div>'+
   '<div class="f360-loss"><strong>'+w.crmSalesDisplay.amountChange(-n(x.loss))+'</strong><small>'+w.crmSalesDisplay.growth(-n(x.pct))+'</small></div>'+
   '<button type="button" class="f360-quiet" data-f360-focus="'+esc(x.client?.id||'')+'">'+(selected?'Скрыть':'Разобрать')+'</button></div>'+
   (selected?focusDetails(x,end):'');
 }).join('')+'</div>'+(!showMore&&ordered.length>shown.length?'<button class="f360-btn" data-f360-more type="button">Показать остальных ('+(ordered.length-shown.length)+')</button>':'');
}
function render(){
 const container=mount();if(!container||rendering)return false;
 rendering=true;
 try{
  const actor=currentProfile?.id||currentProfile?.name||'';
  if(deskActor!==actor){deskActor=actor;desk='clients';taskLimit=20;taskNotice='';assignedTask='';showFieldLoss=false;fieldTurnover=null;}
  const nav='<div class="f360-filterchips" role="group" aria-label="Падающие клиенты">'+[['clients','Продажи и клиенты'],['tasks','Задачи по возврату']].map(([key,title])=>
   '<button type="button" class="f360-chip'+(desk===key?' active':'')+'" aria-pressed="'+(desk===key)+'" data-f360-desk="'+key+'">'+title+'</button>').join('')+'</div>';
  const key=salesKey(),loading=desk==='clients'&&salesRefresh?.key===key;
  const heading='<div class="f360-head"><div><h2>Падающие клиенты</h2></div><button type="button" class="f360-btn" data-f360-refresh'+(loading?' disabled':'')+'>'+(desk==='tasks'?'Обновить':loading?'Пересчитываю…':'Пересчитать')+'</button></div>';
  if(desk==='tasks'){container.innerHTML=heading+nav+
   (taskNotice?'<p id="f360-task-result" role="status">'+esc(taskNotice)+'</p>':'')+recoveryTasksPanel();$(PAGE).classList.add('f360-installed');return true;}
  const hasSource=w.crmFastFallingCurrentReady?.()??salesRows().length>0;
  const all=hasSource?clientData(sourceRows()):[],rows=visible(all),subset=filtered(rows),p=period()||{start:'',end:'',label:'—',previousLabel:'—'},end=p.end||'';
  const managers=groupManagers(rows),loss=rows.reduce((a,x)=>a+n(x.loss),0),critical=rows.filter(x=>x.severity==='critical').length;
  const fieldLoss=fieldLossMarkup(p,managers,hasSource);
  const fieldLossFocused=d.activeElement?.id==='f360-field-loss-button';
  if(hasSource&&focus&&!rows.some(x=>String(x.client?.id||'')===focus))focus='';
  const totalRows=all.length,notice=salesNotice?.key===key?salesNotice:null;
  if(hasSource)loadConfirmed(p);
  const currentMonth=(typeof TODAY!=='undefined'?String(TODAY).slice(0,7):new Date().toISOString().slice(0,7));
  const partial=p.current?.includes(currentMonth) || p.end===currentMonth;
  const note=partial?'<span class="f360-pill warn">Текущий месяц неполный — не сравнивайте с полным прошлым</span>':'<span class="f360-pill">Сопоставимые календарные периоды</span>';
  container.innerHTML=
   heading+nav+
   '<div class="f360-period">Сравнение <b>'+esc(p.label||'—')+'</b> / <b>'+esc(p.previousLabel||'—')+'</b> '+note+'</div>'+
   (loading?'<div role="status" class="f360-muted">Получаю продажи из 1С и пересчитываю выбранный период…</div>':
    notice?'<div class="f360-muted" role="'+(notice.error?'alert':'status')+'">'+esc(notice.text)+'</div>':
    !hasSource?'<div class="f360-panel" role="status">Продажи за выбранный период пока не загружены.</div>':'')+
   '<div class="f360-kpis">'+makeCard('Падающие клиенты',hasSource?String(rows.length):'—','Сравнимые продажи','','all')+
    makeCard('Критические клиенты',hasSource?String(critical):'—','Снижение от 30%','f360-red','critical')+
    makeCard('Потерянный оборот',hasSource?short(loss):'—','Текущий период к сопоставимому','f360-red','all')+fieldLoss.card+'</div>'+
   fieldLoss.panel+
   '<div class="f360-panel"><div class="f360-sectiontitle">Клиенты с падением</div>'+
   '<div class="f360-filterchips">'+[['all','Все'],['critical','Критические']].map(([k,t])=>'<button class="f360-chip'+(segment===k?' active':'')+'" type="button" data-f360-filter="'+k+'">'+t+'</button>').join('')+'</div>'+
   (hasSource?clientsTable(subset,end):'<p>Нет подтверждённых данных.</p>')+'</div>'+
   (hasSource?'<div class="f360-panel"><div class="f360-sectiontitle">Менеджеры · возобновили закупки <small>'+esc(monthName(p.end))+'</small> '+
   (w.crmWorkspaceHelp?.('Кого показывает этот список','Здесь клиенты, у которых по 1С была отгрузка после шести полных месяцев без закупок. Продажи после более короткого перерыва видны в карточке клиента.')||'')+'</div>'+
   managerCards(managers,p)+'</div>':'');
  const page=$(PAGE);
  if(fieldLossFocused)$('f360-field-loss-button')?.focus({preventScroll:true});
  page.classList.add('f360-installed');
  lastPaintKey=[p.start,p.end,rows.length,totalRows,segment].join('|');lastList=rows;
  return true;
 }catch(e){console.warn('Falling360 view failed; existing cards retained',e);$(PAGE)?.classList.remove('f360-installed');return false}
 finally{rendering=false}
}
function onInput(event){
 const area=event.target;
 if(!area?.hasAttribute?.('data-f360-note'))return;
 const source=$('fall-note-'+area.getAttribute('data-f360-note'));
 if(source)source.value=area.value;
}
function onClick(event){
 const node=event.target.closest?.('button');if(!node)return;
 if(node.hasAttribute('data-f360-refresh')){
  if(desk==='tasks'&&w.crmCoreRefreshV22733){void w.crmCoreRefreshV22733(['tasks']).then(render);return;}
  void refreshSales(true);return;
 }
 if(node.hasAttribute('data-f360-desk')){desk=node.getAttribute('data-f360-desk')==='tasks'?'tasks':'clients';taskLimit=20;if(desk==='clients')w.renderFallingClients();else render();return;}
 if(node.hasAttribute('data-f360-field-loss')){showFieldLoss=!showFieldLoss;render();return;}
 if(node.hasAttribute('data-f360-task-more')){taskLimit+=20;render();return;}
 if(node.hasAttribute('data-f360-filter')){
  const next=node.getAttribute('data-f360-filter');if(['all','critical','no-recovery','with-recovery'].includes(next)){segment=next;showMore=false;focus='';render();}return;
 }
 if(node.hasAttribute('data-f360-manager')){
  const value=node.getAttribute('data-f360-manager'),select=$('falling-manager');
  if(!isBoss()||!allowedManager(value)||!select)return;
  select.value=value;segment='all';showMore=false;focus='';
  if(typeof w.renderFallingClients==='function')w.renderFallingClients();return;
 }
 if(node.hasAttribute('data-f360-focus')){
  const id=node.getAttribute('data-f360-focus');focus=focus===id?'':id;if(focus&&isBoss())loadRecoveryRoutes();render();return;
 }
 if(node.hasAttribute('data-f360-close')){focus='';render();return}
 if(node.hasAttribute('data-f360-more')){showMore=true;render();return}
 if(node.hasAttribute('data-f360-client')){openClient(node.getAttribute('data-f360-client'));return}
 if(node.hasAttribute('data-f360-abc')){openABC(node.getAttribute('data-f360-abc'));return}
 if(node.hasAttribute('data-f360-save')&&isBoss()){
  const id=node.getAttribute('data-f360-save'), source=$('fall-note-'+id);
  if(source)source.value=$('f360-note-edit')?.value||'';
  if(typeof w.v221SaveFallingNote==='function')w.v221SaveFallingNote(id,node.getAttribute('data-f360-name'));
  return;
 }
 if(node.hasAttribute('data-f360-assign')&&isBoss())void assignRecovery(node);
}
function install(){
 if(wrapped)return true;
 const base=w.renderFallingClients;
 if(typeof base!=='function')return false;
 w.renderFallingClients=function(){
  if($(PAGE)?.classList.contains('active')&&w.crmFastFallingCurrentReady?.()===false){
   if(typeof v20InitFilters==='function')v20InitFilters();
   if(w.crmFastFallingCurrentReady()===false){
    const key=salesKey();
    if(desk==='clients'&&salesRefresh?.key!==key&&!(salesNotice?.key===key&&salesNotice.error))void refreshSales(false);
    else render();
    return;
   }
  }
  const out=base.apply(this,arguments);
  try{render()}catch(e){console.warn('Falling360 remains optional',e)}
  return out;
 };
 wrapped=true;
 if($(PAGE)?.classList.contains('active'))render();
 return true;
}
const styles=[
'#'+ID+'{display:grid;gap:14px;margin:0 0 16px;color:var(--text);font-size:13px}',
'#'+ID+' *,#'+ID+' *:before,#'+ID+' *:after{box-sizing:border-box}',
'#'+ID+' .f360-head{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap}',
'#'+ID+' h2{font-size:23px;letter-spacing:-.6px;font-weight:840;line-height:1.2;margin:0 0 5px}',
'#'+ID+' .f360-muted{font-size:11px;color:var(--sub);line-height:1.5}',
'#'+ID+' .f360-recovery{padding:12px 0;border-top:1px solid var(--border);display:grid;gap:8px}',
'#'+ID+' .f360-recovery p{margin:0;overflow-wrap:anywhere}',
'#'+ID+' .f360-recovery details p{margin-top:8px}',
'#'+ID+' .f360-recovery .f360-task-text{white-space:pre-line}',
'#'+ID+' .f360-recovery button{justify-self:start}',
'#'+ID+' .f360-period{display:flex;align-items:center;flex-wrap:wrap;gap:7px;font-size:12px;color:var(--sub)}',
'#'+ID+' .f360-period b{color:var(--text)}',
'#'+ID+' .f360-pill{border:1px solid var(--border);border-radius:100px;padding:6px 10px;background:var(--card);font-size:11px;color:var(--sub)}',
'#'+ID+' .f360-pill.warn{background:var(--amb,#fffbeb);border-color:#fcd34d;color:var(--am,#92400e)}',
'#'+ID+' .f360-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}',
'#'+ID+' .f360-loss-table{overflow-x:auto}',
'#'+ID+' .f360-loss-table table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}',
'#'+ID+' .f360-loss-table th,#'+ID+' .f360-loss-table td{padding:8px;text-align:right;border-bottom:1px solid var(--border)}',
'#'+ID+' .f360-loss-table th:first-child{text-align:left}',
'#'+ID+' .f360-kpi{display:flex;flex-direction:column;align-items:flex-start;gap:4px;text-align:left;min-width:0;background:var(--card);color:var(--text);border:1px solid var(--border);border-radius:12px;padding:14px;cursor:pointer}',
'#'+ID+' .f360-kpi.selected{border-color:var(--a);background:var(--ab)}',
'#'+ID+' .f360-kpi>span{font-size:11px;color:var(--sub)}',
'#'+ID+' .f360-kpi strong{font-size:25px;line-height:1.25;letter-spacing:-.4px;overflow-wrap:anywhere;font-weight:820}',
'#'+ID+' .f360-kpi small{font-size:10px;color:var(--sub);line-height:1.4}',
'#'+ID+' .f360-red{color:var(--r)}',
'#'+ID+' .f360-green{color:var(--g)}',
'#'+ID+' .f360-amber{color:var(--w,#b45309)}',
'#'+ID+' .f360-panel{padding:15px;border:1px solid var(--border);border-radius:13px;background:var(--card);min-width:0}',
'#'+ID+' .f360-topgrid,#'+ID+' .f360-bottomgrid{display:grid;grid-template-columns:1.1fr 1fr;gap:12px}',
'#'+ID+' .f360-bottomgrid{grid-template-columns:1.35fr 1fr}',
'#'+ID+' .f360-sectiontitle{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-weight:790;font-size:14px;margin:0 0 11px}',
'#'+ID+' .f360-sectiontitle small{font-size:10px;font-weight:500;color:var(--sub)}',
'#'+ID+' .f360-footnote{font-size:10px;line-height:1.5;color:var(--sub);margin-top:11px}',
'#'+ID+' .f360-bars{display:grid;gap:11px}',
'#'+ID+' .f360-chartrow{display:grid;grid-template-columns:66px minmax(70px,1fr) 108px;align-items:center;gap:10px}',
'#'+ID+' .f360-month{font-size:11px;font-weight:650}',
'#'+ID+' .f360-duobars{min-height:23px;display:grid;align-content:center;gap:3px}',
'#'+ID+' .f360-bar{height:9px;border-radius:3px;min-width:0}',
'#'+ID+' .f360-bar.current{background:var(--a,#185FA5)}',
'#'+ID+' .f360-bar.previous{background:#b1b7c8}',
'#'+ID+' .f360-chartvalue{font-size:10px;text-align:right;font-weight:650}',
'#'+ID+' .f360-chartvalue small{display:block;font-weight:500;color:var(--sub)}',
'#'+ID+' .f360-legend{display:flex;gap:12px;flex-wrap:wrap;font-size:10px;margin-top:12px;color:var(--sub)}',
'#'+ID+' .f360-legend span{display:flex;align-items:center;gap:5px}',
'#'+ID+' .f360-swatch{display:inline-block;width:10px;height:10px;border-radius:2px}',
'#'+ID+' .f360-swatch.current{background:var(--a,#185FA5)}',
'#'+ID+' .f360-swatch.previous{background:#b1b7c8}',
'#'+ID+' .f360-filterchips,.f360-buttons{display:flex;gap:7px;flex-wrap:wrap;margin:10px 0}',
'#'+ID+' .f360-chip,#'+ID+' .f360-btn,#'+ID+' .f360-quiet{border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--text);font-size:11px;font-weight:660;padding:8px 10px;cursor:pointer}',
'#'+ID+' .f360-chip.active{border-color:var(--a);background:var(--ab);color:var(--at)}',
'#'+ID+' .f360-btn.primary{background:var(--a);color:#fff;border-color:var(--a)}',
'#'+ID+' button:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}',
'#'+ID+' .f360-clientrow{display:grid;grid-template-columns:28px minmax(100px,1fr) 95px 70px;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border)}',
'#'+ID+' .f360-clientrow.active{background:var(--ab);padding-left:7px;padding-right:7px;border-radius:8px}',
'#'+ID+' .f360-rank{color:var(--sub);font-weight:700;font-size:11px;text-align:center}',
'#'+ID+' .f360-clientlabel b{display:block;font-size:12px;overflow-wrap:anywhere}',
'#'+ID+' .f360-clientlabel small{font-size:10px;color:var(--sub);line-height:1.4}',
'#'+ID+' .f360-loss{text-align:right}',
'#'+ID+' .f360-loss strong{display:block;color:var(--r);font-size:12px}',
'#'+ID+' .f360-loss small{display:block;color:var(--sub);font-size:10px}',
'#'+ID+' .f360-quiet{font-size:10px;padding:6px 8px}',
'#'+ID+' .f360-managerline{display:grid;grid-template-columns:105px minmax(60px,1fr) 85px;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid var(--border)}',
'#'+ID+' .f360-managerline button{font-size:11px;font-weight:650;text-align:left;cursor:pointer;color:var(--text);background:none;border:0;padding:0}',
'#'+ID+' .f360-managerline button:disabled{color:var(--sub);cursor:default}',
'#'+ID+' .f360-managertrack{height:10px;background:var(--bg);border-radius:4px;overflow:hidden}',
'#'+ID+' .f360-managertrack i{height:100%;background:var(--a);display:block;border-radius:4px}',
'#'+ID+' .f360-managerline>span:last-child{text-align:right;font-size:11px}',
'#'+ID+' .f360-managerline>span:last-child small{display:block;color:var(--sub);font-size:9px}',
'#'+ID+' .f360-manager-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
'#'+ID+' .f360-manager-card{border:1px solid var(--border);border-radius:10px;padding:12px;min-width:0}',
'#'+ID+' .f360-manager-card summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;cursor:pointer;list-style:none}',
'#'+ID+' .f360-manager-card summary>b{grid-column:1/-1;font-size:17px}',
'#'+ID+' .f360-manager-card summary span{font-size:14px;line-height:1.4}',
'#'+ID+' .f360-manager-card summary strong{display:block;font-size:18px}',
'#'+ID+' .f360-manager-body{padding-top:12px;font-size:14px;line-height:1.5}',
'#'+ID+' .f360-returned{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-top:1px solid var(--border)}',
'#'+ID+' .f360-returned button{border:0;background:none;color:var(--a);font:inherit;cursor:pointer;text-align:left}',
'#'+ID+' .f360-safety{margin-top:16px;padding:12px;border-radius:9px;border:1px solid var(--border);background:var(--bg)}',
'#'+ID+' .f360-safety b{font-size:12px}',
'#'+ID+' .f360-safety p{font-size:11px;line-height:1.5;color:var(--sub);margin:5px 0 0}',
'#'+ID+' .f360-detail{padding:15px;border:1px solid var(--a);border-radius:9px;margin:11px 0;background:var(--card)}',
'#'+ID+' .f360-clientrow>.f360-detail{grid-column:1/-1;width:100%}',
'#'+ID+' .f360-products{margin-top:14px;font-size:14px}',
'#'+ID+' .f360-products details{border:1px solid var(--border);border-radius:8px;padding:10px;margin:7px 0}',
'#'+ID+' .f360-products summary{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;cursor:pointer;font-weight:700}',
'#'+ID+' .f360-products summary span{font-weight:600;color:var(--sub)}',
'#'+ID+' .f360-product{display:grid;grid-template-columns:minmax(150px,1fr) auto auto auto;gap:10px;padding:10px 0;border-top:1px solid var(--border);overflow-wrap:anywhere}',
'#'+ID+' .f360-product small{display:block;font-weight:500;color:var(--sub)}',
'#'+ID+' .f360-product span{color:var(--sub)}',
'#'+ID+' .f360-detail-head{display:flex;align-items:center;justify-content:space-between;gap:10px}',
'#'+ID+' .f360-detail-head b{font-size:15px}',
'#'+ID+' .f360-detail-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:10px 0}',
'#'+ID+' .f360-detail-kpis>div{padding:10px;background:var(--bg);border-radius:7px}',
'#'+ID+' .f360-detail-kpis span{display:block;color:var(--sub);font-size:10px}',
'#'+ID+' .f360-detail-kpis b{font-size:13px;overflow-wrap:anywhere}',
'#'+ID+' .f360-dual{display:grid;grid-template-columns:1fr 1fr;gap:13px}',
'#'+ID+' .f360-dual h4{font-size:12px;margin:12px 0 7px}',
'#'+ID+' .f360-minirow{display:flex;gap:10px;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border);font-size:11px}',
'#'+ID+' .f360-minirow span{overflow-wrap:anywhere}',
'#'+ID+' .f360-minirow b{white-space:nowrap;color:var(--r)}',
'#'+ID+' .f360-question{display:flex;gap:7px;font-size:11px;padding:7px 0;border-bottom:1px solid var(--border)}',
'#'+ID+' .f360-question>span:first-child{font-weight:800;color:var(--a)}',
'#'+ID+' .f360-detailtrend{margin-top:10px}',
'#'+ID+' .f360-noteedit{margin-top:12px;display:grid;gap:7px}',
'#'+ID+' .f360-noteedit label{font-size:11px;font-weight:740}',
'#'+ID+' .f360-noteedit textarea{font:inherit;width:100%;border:1px solid var(--border);border-radius:8px;padding:10px;background:var(--card);color:var(--text);resize:vertical;font-size:12px}',
'#'+ID+' .f360-noteedit button{justify-self:start}',
'#page-falling.f360-installed #falling-kpi,#page-falling.f360-installed #falling-period-note{display:none}',
'#page-falling.f360-installed #falling-list{display:none}',
'@media(max-width:1100px){#'+ID+' .f360-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}#'+ID+' .f360-topgrid,#'+ID+' .f360-bottomgrid{grid-template-columns:1fr}}',
'@media(max-width:650px){#'+ID+' .f360-kpis{grid-template-columns:1fr}#'+ID+' .f360-manager-cards{grid-template-columns:1fr}#'+ID+' h2{font-size:19px}#'+ID+' .f360-chartrow{grid-template-columns:58px minmax(65px,1fr) 86px;gap:5px}#'+ID+' .f360-clientrow{grid-template-columns:19px minmax(90px,1fr) 68px;gap:5px}#'+ID+' .f360-clientrow .f360-quiet{grid-column:2 / 4;justify-self:start}#'+ID+' .f360-dual,#'+ID+' .f360-detail-kpis{grid-template-columns:1fr}#'+ID+' .f360-product{grid-template-columns:1fr 1fr}}'
].join('\n');
w.crmRefreshFallingSales=()=>refreshSales(true);
w.RESANTA_FALLING360_V1=Object.freeze({version:'20261214.2',readOnly:false,usesLegacyFallingEngine:true,isRecoveryTask,monthsFor,taskOpen});
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',install,{once:true});
else install();
})(window,document);
