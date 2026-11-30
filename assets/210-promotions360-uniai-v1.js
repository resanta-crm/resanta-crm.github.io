/* RESANTA Promotions 360 · approved director screen (Uni AI/Uni X)
 * New view reads one scoped server RPC. Legacy approvals, photos and financial
 * workflows remain accessible via explicit "Учёт и документы" switch.
 */
(function(){
'use strict';
if(window.RESANTA_PROMOTIONS360_V1)return;
const state={loaded:false,loading:false,enabled:null,showLegacy:false,data:null,error:'',
 mode:'active',manager:'all',search:'',selected:null,photos:[],tasks:[],photoError:''};
const rootId='promotions360-root';
let dismissHelp=()=>{};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const str=x=>String(x??'');
const num=x=>Number.isFinite(Number(x))?Number(x):0;
const money=x=>{
 const amount=num(x);
 return amount.toLocaleString('ru-RU',{minimumFractionDigits:Number.isInteger(amount)?0:2,maximumFractionDigits:2})+' BYN';
};
const cents=x=>Math.round(num(x)*100);
const fmtDate=x=>x?new Date(x+'T12:00:00').toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric'}):'—';
const stageLabel={before:'До начала',start:'Старт',during:'В процессе',after:'После завершения'};
const stageOrder={before:0,start:1,during:2,after:3};
const actionStatus={open:'Открыто',working:'В работе',review:'На проверке',closed:'Завершено',escalated:'Просрочено'};
const fmtDateTime=x=>x?new Date(x).toLocaleString('ru-RU',{timeZone:'Europe/Minsk',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
const isActive=()=>document.getElementById('page-promotions')?.classList.contains('active')===true;
const client=()=>typeof db!=='undefined'?db:window.db;
const rpc=async (fn,args={})=>{const {data,error}=await client().rpc(fn,args);if(error)throw error;return data};
const rows=x=>Array.isArray(x)?x:[];
const hasEarlyAmount=fact=>fact?.sales!=null&&fact.sales!==''&&Number.isFinite(Number(fact.sales));
const percent=(fact,plan)=>{
 if(fact==null||num(plan)<=0)return '—';
 const ratio=num(fact)/num(plan)*100;
 if(ratio!==0&&Math.abs(ratio)<0.05)return ratio>0?'<0,1%':'>−0,1%';
 return ratio.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
};
function completion(p){
 const sales=p.completion_sales??(p.confirmed_1c===true?p.verified_sales:null);
 if(p.verification==='rejected')return {sales:null,value:'Акция отклонена'};
 if(p.verification==='not_started')return {sales:null,value:'После начала акции'};
 if(num(p.sales_plan)<=0)return {sales,value:'План не задан'};
 if(sales!=null)return {sales,value:percent(sales,p.sales_plan),source:p.completion_source};
 if(p.verification==='client_id_check')return {sales:null,value:'Нужна привязка точки к 1С'};
 if(p.verification==='closing_conflict')return {sales:null,value:'Сверить итог закрытия'};
 return {sales:null,value:'Ожидается факт 1С'};
}
const managerRows=()=>rows(state.data?.rows).filter(p=>state.manager==='all'||p.manager_name===state.manager);
const el=id=>document.getElementById(id);
const view=()=>document.getElementById('page-promotions');
function prepare(){
 const page=view();if(!page)return null;
 let root=el(rootId);
 if(!root){root=document.createElement('div');root.id=rootId;page.prepend(root)}
 if(!el('promo360-css')){
  const l=document.createElement('link');l.id='promo360-css';l.rel='stylesheet';
  l.href='./assets/211-promotions360-uniai-v1.css?v=20261112-sales-chart3&layout=20261130&help=20261130&verifiedPeriods=20261130';document.head.appendChild(l)
 }
 return root;
}
function legacy(){
 state.showLegacy=true;
 const page=view();page?.classList.remove('p360-active');page?.classList.add('p360-legacy');
 const root=el(rootId);if(root)root.hidden=true;
 try{window.renderPromotions?.()}catch(e){console.warn('Legacy promotions',e)}
 const old=el('p360-legacy-back');old?.remove();
 const back=document.createElement('div');back.id='p360-legacy-back';
 back.style.cssText='display:flex;justify-content:space-between;gap:8px;margin:0 0 12px;padding:11px;border:1px solid #e5e7eb;background:white;border-radius:10px;align-items:center';
 back.innerHTML='<b style="font-size:12px">Учёт и документы · прежние рабочие действия</b><button class="p360-btn" data-p360-back>← Вернуться к списку акций</button>';
 page?.prepend(back);
}
function restore(){
 state.showLegacy=false;view()?.classList.remove('p360-legacy');el('p360-legacy-back')?.remove();
 const r=prepare();if(r)r.hidden=false;draw();
}
function stateText(p){
 if(p.completion_source==='closing_report')return {text:'По итогу закрытия',cls:'good'};
 if(p.confirmed_1c)return {text:p.sales_through?'1С по '+fmtDate(p.sales_through):'1С подтверждено',cls:'good'};
 const details={missing_start_snapshot:'Нет среза перед началом акции',missing_recent_snapshot:'Ожидается свежий срез 1С',
  missing_period_snapshot:'Нет среза на границе периода'};
 const labels={closing_conflict:'Сверить итог закрытия',rejected:'Акция отклонена',not_started:'Акция не запущена',sku_missing:'Уточнить SKU',client_id_check:'Уточнить привязку клиента в 1С',period_unverified:'Уточнить отгрузки за даты акции',import_stale:'Ожидается свежий срез 1С'};
 return {text:details[p.verification_detail]||labels[p.verification]||'Ожидается факт 1С',cls:'warn'};
}
function currentRows(){
 return managerRows().filter(p=>
  (!state.search||(p.client_name+' '+p.title+' '+p.manager_name).toLowerCase().includes(state.search.toLowerCase())));
}
function filteredManagers(){return [...new Set(rows(state.data?.rows).map(x=>x.manager_name).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'))}
function graph(){
 const groups=new Map();
 for(const r of managerRows()){
  const k=r.manager_name||'—',v=groups.get(k)||{name:k,plan:0,fact:0,confirmed:0,total:0,dates:new Set(),early:0,earlyCount:0,earlyComplete:0,earlyTracked:0};
  v.plan+=num(r.sales_plan);v.total++;
  if(r.confirmed_1c){v.fact+=num(r.verified_sales);v.confirmed++;if(r.sales_through)v.dates.add(r.sales_through);}
  const early=r.early_shipments;
  if(hasEarlyAmount(early)){v.early+=num(early.sales);v.earlyCount++;}
  if(early){v.earlyTracked++;if(early.complete)v.earlyComplete++;}
  groups.set(k,v);
 }
 const v=[...groups.values()].sort((a,b)=>b.plan-a.plan),max=Math.max(1,...v.map(x=>Math.max(x.plan,x.fact)));
 const coverage=x=>{
  const dates=[...x.dates].sort();
  return x.confirmed+' из '+x.total+' акций'+(dates.length===1?' · по '+fmtDate(dates[0]):dates.length?' · срезы '+fmtDate(dates[0])+'–'+fmtDate(dates.at(-1)):'');
 };
 const amount=(value,kind)=>'<strong>'+esc(money(value))+'</strong><div class="p360-track" aria-hidden="true">'+
  '<i class="'+kind+'" style="width:'+Math.max(0,Math.min(100,value/max*100))+'%"></i></div>';
 return '<section class="p360-panel"><h3>План / факт по менеджерам</h3>'+
  (v.length?'<table class="p360-plan-table"><thead><tr><th scope="col">Менеджер</th><th scope="col">План</th><th scope="col">В даты акции</th><th scope="col">За 14 дней до старта</th></tr></thead><tbody>'+
   v.map(x=>'<tr><th scope="row">'+esc(x.name)+'</th><td>'+amount(x.plan,'p360-plan-fill')+'</td>'+
    '<td>'+(x.confirmed?amount(x.fact,'p360-fact-fill'):'<span>Ожидается факт</span>')+
    '<small class="p360-muted">'+esc(coverage(x))+'</small></td>'+
    '<td><strong>'+(x.earlyCount?money(x.early):'—')+'</strong>'+
    (x.earlyTracked>x.earlyComplete?'<small class="p360-muted">'+(x.earlyCount?'Полный период по '+x.earlyComplete+' из '+x.earlyTracked:'Нужны отчёты за даты до старта')+'</small>':'')+'</td></tr>').join('')+
   '</tbody></table>':'<p class="p360-muted">По выбранному статусу акций нет.</p>')+'</section>';
}
function cards(data=currentRows()){
 return '<div class="p360-promoheader"><h3>Акции · <span id="p360-list-count">'+data.length+'</span></h3>'+
 '<div class="p360-filters"><select id="p360-mode" aria-label="Статус акции">'+[['active','Идут сейчас'],['planned','Запланированы'],['pending','На согласовании'],['completed','Завершены'],['all','Все акции']].map(([v,t])=>'<option value="'+v+'" '+(v===state.mode?'selected':'')+'>'+t+'</option>').join('')+'</select>'+
 '<select id="p360-manager" aria-label="Менеджер"><option value="all">Все менеджеры</option>'+filteredManagers().map(x=>'<option value="'+esc(x)+'" '+(x===state.manager?'selected':'')+'>'+esc(x)+'</option>').join('')+'</select>'+
 '<input id="p360-search" type="search" aria-label="Поиск по клиенту или названию" placeholder="Клиент, название…" value="'+esc(state.search)+'"></div></div>'+
 '<div class="p360-cards">'+(data.length?data.map(p=>{
  const q=stateText(p),selected=state.selected===p.id,progress=completion(p);
  return '<button class="p360-card '+(selected?'selected':'')+'" data-p360-detail="'+esc(p.id)+'">'+
  '<div class="p360-card-title">'+esc(p.client_name)+'</div>'+
  '<div class="p360-card-sub">'+esc(p.title)+'</div><div class="p360-muted">'+esc(p.manager_name||'—')+' · '+fmtDate(p.start_date)+' — '+fmtDate(p.end_date)+'</div>'+
  '<div class="p360-card-stat"><span>План <b>'+money(p.sales_plan)+'</b></span>'+
  '<span>'+(progress.sales!=null?'Факт <b>'+money(progress.sales)+'</b>':'Факт <b>—</b>')+'</span></div>'+
  (progress.sales!=null&&num(p.sales_plan)>0?'<div class="p360-muted">Выполнение в даты акции · <b>'+esc(progress.value)+'</b></div>':'')+
  (hasEarlyAmount(p.early_shipments)&&num(p.early_shipments.sales)!==0?'<div class="p360-muted">До старта · '+money(p.early_shipments.sales)+(p.early_shipments.complete?'':' · часть периода')+'</div>':'')+
  '<div class="p360-actions" style="justify-content:space-between"><span class="p360-chip '+q.cls+'">'+esc(q.text)+'</span>'+
  '<span class="p360-muted">'+esc(p.photo_count)+' фото · открыть →</span></div></button>';
 }).join(''):'<div class="p360-panel p360-muted">По выбранным фильтрам акций нет.</div>')+'</div>';
}

function earlyShipments(fact){
 if(!fact)return '';
 const days=rows(fact.missing_days);
 const issue={client_not_linked:'Нужна привязка точки к данным 1С',sku_missing:'Уточнить артикулы акции'};
 const amount=!hasEarlyAmount(fact)?'—':money(fact.sales)+' · '+num(fact.qty).toLocaleString('ru-RU')+' шт.';
 const gap=days.length?(!hasEarlyAmount(fact)?'Нужен отчёт 1С за этот период':'Подтверждено по '+num(fact.covered_days)+' из '+(days.length+num(fact.covered_days))+' дн.'):'';
 return '<div class="p360-early"><div><b>Отгружено до старта</b><small>'+fmtDate(fact.from)+'–'+fmtDate(fact.to)+'</small></div>'+
 '<div><strong>'+amount+'</strong>'+((issue[fact.issue]||gap)?'<small>'+esc(issue[fact.issue]||gap)+'</small>':'')+'</div></div>';
}
function shipmentTotal(p,progress){
 const early=p.early_shipments,hasEarly=hasEarlyAmount(early);
 const hasPeriod=p.confirmed_1c===true&&progress.sales!=null;
 const closing=progress.source==='closing_report'&&progress.sales!=null;
 const total=closing?progress.sales:hasEarly||hasPeriod
  ?((hasEarly?cents(early.sales):0)+(hasPeriod?cents(progress.sales):0))/100:null;
 const partial=!closing&&!(hasPeriod&&hasEarly&&early.complete);
 let detail='';
 if(closing)detail='По итогу закрытия';
 else if(hasPeriod&&hasEarly){
  detail=money(early.sales)+' до старта + '+money(progress.sales)+' в даты акции';
  if(!early.complete)detail+=' · ранний период подтверждён частично';
 }else if(hasPeriod)detail='Факт за даты акции · до старта нет подтверждённой суммы';
 else if(hasEarly)detail='Подтверждено до старта · факт за даты акции ожидается';
 else if(p.verification==='not_started'||p.verification==='rejected'||p.verification==='client_id_check'||p.verification==='closing_conflict')detail=progress.value;
 else detail='Ожидаются подтверждённые отгрузки';
 return {total,detail,partial};
}
function effectiveness(p){
 const plan=num(p.sales_plan),progress=completion(p),fact=progress.sales;
 const early=p.early_shipments,{total,detail,partial}=shipmentTotal(p,progress);
 const amount=value=>value==null?'—':money(value);
 const tiles=[
  ['План',plan>0?money(plan):'—'],
  ['Факт за даты акции',amount(fact),progress.source==='closing_report'?'По итогу закрытия':''],
  ['Выполнение в даты акции',progress.value],
  ['Факт затрат',amount(p.actual_spend)]
 ];
 return '<section class="p360-panel p360-efficiency"><h3>Эффективность акции</h3>'+
 '<div class="p360-detail-kpis">'+tiles.map(([k,v,note])=>'<div class="p360-mini"><span>'+k+'</span><b>'+esc(v)+'</b>'+(note?'<small class="p360-muted">'+esc(note)+'</small>':'')+'</div>').join('')+'</div>'+
 (p.budget_reserved!=null?'<div class="p360-muted">Резерв бюджета · '+money(p.budget_reserved)+'</div>':'')+
 earlyShipments(early)+
 '<div class="p360-early p360-shipment-progress"><div><b>'+
 (total!=null&&partial?'Подтверждённая часть отгрузок':'Итого по отгрузкам')+'</b><small>'+esc(detail)+'</small></div>'+
 '<div><strong>'+amount(total)+'</strong>'+(total!=null&&plan>0?'<small>'+esc(percent(total,plan))+
 (partial?' от плана по доступным данным':' от плана')+'</small>':'')+'</div></div>'+
 (fact!=null&&p.sales_through?'<p class="p360-muted">Факт в даты акции по '+fmtDate(p.sales_through)+'</p>':'')+'</section>';
}
function nextAction(p){
 const manager=p.manager_name||'Менеджер';
 const approval={
  draft_manager:[manager,'Отправить акцию на согласование'],
  pending_df:['Сидорович','Согласовать акцию или вернуть на доработку'],
  pending_dfs:['Паюшин','Выполнить финальное согласование'],
  waiting_manager:[manager,'Взять согласованную акцию в работу']
 };
 if(approval[p.status])return approval[p.status];
 if(['completed','rejected'].includes(p.status))return null;
 if(p.status==='approved'&&p.time_status==='administrative')return [manager,'Взять согласованную акцию в работу'];
 const required=rows(p.required_photo_stages);
 const missing=stage=>required.includes(stage)&&!rows(p.photo_stages).includes(stage);
 const expected={planned:['before'],active:['before','start'],expired:['before','start','during','after']}[p.time_status]||[];
 const span=Math.max(1,p.elapsed_days+p.remaining_days+1);
 const elapsed=(num(p.elapsed_days)+1)/span*100;
 if(p.time_status==='active'&&elapsed>=35)expected.push('during');
 const photo=expected.find(missing);
 if(photo)return [manager,'Загрузить обязательное фото «'+stageLabel[photo]+'»'];
 if(p.time_status==='expired')return p.manager_report_ready
  ?['Паюшин','Проверить итоговый отчёт и закрыть акцию']
  :[manager,'Заполнить итоговый отчёт по акции'];
 if(p.time_status!=='active')return null;
 if(!p.confirmed_1c){
  if(p.verification==='sku_missing')return [manager,'Уточнить артикулы акции'];
  if(p.verification==='client_id_check')return ['Руководитель','Уточнить, на какую торговую точку оформлены отгрузки в 1С'];
  return ['Руководитель',p.verification==='import_stale'?'Проверить загрузку свежего отчёта 1С':'Сверить отгрузки за даты акции в 1С'];
 }
 const early=p.early_shipments;
 const paceFact=num(p.verified_sales)+num(early?.sales);
 const measured=p.sales_through?Math.min(elapsed,(Math.round((Date.parse(p.sales_through)-Date.parse(p.start_date))/86400000)+1)/span*100):elapsed;
 if(p.elapsed_days>=7&&early?.complete&&p.sales_plan>0&&paceFact/p.sales_plan*100<=measured-15)
  return [manager,'Уточнить у клиента причину отставания и согласовать следующую отгрузку'];
 if(p.remaining_days<=3)return [manager,'Подготовить итоговый отчёт к завершению акции'];
 return null;
}
function actionCard(p){
 const action=nextAction(p);
 return action?'<section class="p360-panel p360-next-action"><h3>'+esc(action[1])+'</h3><span class="p360-muted">Ответственный · '+esc(action[0])+'</span></section>':'';
}
function formatMonths(p,asOf=state.data?.as_of){
 if(p.verification==='client_id_check')return '<p class="p360-muted">Нужна привязка точки к данным 1С.</p>';
 const through=str(asOf).slice(0,7);
 const months=rows(p.months).filter(x=>x&&(!through||str(x.month).slice(0,7)<=through)&&/^\d{4}-\d{2}/.test(str(x.month))&&x.sales!==null&&x.sales!==undefined&&x.sales!==''&&Number.isFinite(Number(x.sales)))
  .sort((a,b)=>str(a.month).localeCompare(str(b.month)));
 if(!months.length)return '<p class="p360-muted">Месячные суммы 1С пока не загружены.</p>';
 const total=months.reduce((sum,x)=>sum+cents(x.sales),0)/100,max=Math.max(1,...months.map(x=>Math.abs(num(x.sales))));
 const label=x=>new Date(str(x.month).slice(0,7)+'-15T12:00:00Z').toLocaleDateString('ru-RU',{month:'short',year:'numeric',timeZone:'UTC'});
 return '<div class="p360-month-total"><span>Справочный оборот за календарные месяцы</span><strong>'+money(total)+'</strong>'+
 '<small>'+months.length+' '+(months.length===1?'месяц':'мес.')+' в отчёте</small></div>'+
 '<div class="p360-monthly" role="img" aria-label="График помесячных отгрузок 1С с суммами BYN">'+
 months.map(x=>'<div class="p360-monthlyrow"><span>'+esc(label(x))+'</span>'+
 '<div class="p360-monthlytrack"><i class="'+(num(x.sales)<0?'negative':'')+'" style="width:'+
 Math.min(100,Math.abs(num(x.sales))/max*100)+'%"></i></div>'+
 '<strong>'+money(x.sales)+'</strong></div>').join('')+'</div>'+
 '<p class="p360-muted">Календарный оборот охватывает месяцы акции. В него могут входить отгрузки за пределами дат акции и 14 дней до старта. Ранние отгрузки из предыдущего месяца видны в итоге акции.</p>';
}
function salesHelp(p,fallback){
 const source=p.sales_label||fallback;
 return '<div class="p360-help" data-p360-help>'+
 '<button type="button" class="p360-btn p360-help-button" aria-label="Пояснения к отгрузкам" aria-expanded="false" aria-controls="p360-sales-help">✦</button>'+
 '<div class="p360-help-text" id="p360-sales-help" hidden><strong>Отгрузки 1С</strong>'+
 '<p>'+esc(source)+'</p>'+
 '<p>Факт 1С показывает отгрузки клиенту. Для оценки розничных продаж нужны данные магазина. Месячный оборот может включать отгрузки до начала и после окончания акции. Точный факт рассчитывается за даты акции.</p>'+
 '<p>Ранние отгрузки считаются по дневным отчётам только по клиенту и выбранным SKU. При пересечении акций по одному SKU учитывается действующая акция или ближайший старт. Основной процент считается за согласованные даты. Второй процент включает подтверждённые ранние отгрузки. За неполный месяц при отсутствии точных данных руководитель подтверждает сумму при закрытии.</p></div></div>';
}
function bindSalesHelp(help){
 if(!help||help.dataset.bound)return;
 help.dataset.bound='true';
 const button=help.querySelector('button'),panel=help.querySelector('.p360-help-text');
 let pinned=false;
 const show=visible=>{
  if(visible&&dismissHelp!==close){dismissHelp();dismissHelp=close;}
  panel.hidden=!visible;
  button.setAttribute('aria-expanded',String(visible));
 };
 const close=()=>{pinned=false;show(false);};
 help.addEventListener('pointerenter',event=>{if(event.pointerType==='mouse')show(true);});
 help.addEventListener('pointerleave',event=>{if(event.pointerType==='mouse'&&!pinned)show(false);});
 button.addEventListener('click',()=>{pinned=!pinned;show(pinned);});
}
function detail(leraOpen){
 const p=rows(state.data?.rows).find(x=>x.id===state.selected);if(!p)return '';
 const q=stateText(p),taskRows=rows(state.tasks);
 const actions=taskRows.length?'<details class="p360-panel p360-lera" data-p360-lera="'+esc(p.id)+'"'+(leraOpen?' open':'')+'><summary>Поручения Леры · '+taskRows.length+'</summary>'+
 taskRows.map(t=>'<div class="p360-task"><b>Проверка после '+t.milestone+' дней</b> · '+esc(actionStatus[t.status]||t.status)+
 '<div class="p360-muted">Ответственный: '+esc(p.manager_name||'—')+' · ответ до '+esc(fmtDateTime(t.due_at))+'</div>'+
 (t.reason?'<div>Причина: '+esc(t.reason)+'</div>':'')+
 (t.action_plan?'<div>Действие: '+esc(t.action_plan)+'</div>':'')+
 ((t.status==='open'||t.status==='working')?'<button class="p360-btn" data-p360-action="'+esc(t.id)+'">Зафиксировать результат</button>':'')+'</div>').join('')+
 '<p class="p360-muted">Повторная проверка через 48 часов после записи результата.</p></details>':'';
 return '<div class="p360-detail" id="p360-detail-panel"><div class="p360-detail-top"><div>'+
 '<div class="p360-detail-heading"><h3>'+esc(p.title)+'</h3>'+salesHelp(p,q.text)+'</div><div class="p360-muted">'+esc(p.client_name)+' · '+esc(p.manager_name)+
 ' · '+fmtDate(p.start_date)+'–'+fmtDate(p.end_date)+'</div></div>'+
 '<button class="p360-btn" data-p360-close>← К списку акций</button></div>'+
 actionCard(p)+effectiveness(p)+'<div class="p360-panel p360-history"><details><summary>Календарный оборот 1С</summary>'+formatMonths(p)+'</details>'+
 '<h4>Артикулы в акции · '+num(p.sku_count)+'</h4>'+
 (rows(p.items).length?rows(p.items).map(x=>'<div class="p360-brief-item"><b>'+esc(x.sku||'—')+'</b> · '+esc(x.product_name||'')+'</div>').join(''):'<div class="p360-muted">Точный каталог SKU нужно подтвердить.</div>')+
 '<h4>Фотоотчёт по этапам</h4><div id="p360-photoarea"><span class="p360-muted">'+
 (state.photoError?esc(state.photoError):'Нажмите «Обновить фото» для загрузки превью')+'</span></div>'+
 '<button class="p360-btn" data-p360-photos>Обновить фото</button></div></div>'+actions+
 '<div class="p360-actions" style="justify-content:flex-end;margin-top:12px">'+
 '<button class="p360-btn strong" data-p360-operate="'+esc(p.id)+'">Согласование, документы и отчёт →</button></div></div>';
}
function draw(){
 const root=prepare();if(!root||state.showLegacy)return;
 if(state.enabled===false){legacy();return}
 const page=view();page?.classList.add('p360-active');root.hidden=false;
 const d=state.data;if(!d){root.innerHTML='<div class="p360-panel">Загружаю сводку акций с сервера…</div>';return}
 const selected=rows(d.rows).find(x=>x.id===state.selected), overview=managerRows();
 const lera=root.querySelector('details[data-p360-lera]');
 const leraOpen=lera?.dataset.p360Lera===selected?.id&&lera?.open;
 root.innerHTML='<header class="p360-top"><div><h2>Акции</h2><div class="p360-muted">Данные на '+esc(d.as_of)+'</div></div>'+
 '<div class="p360-actions"><button class="p360-btn" data-p360-refresh>Обновить</button><button class="p360-btn" data-p360-pending>На согласовании</button><button class="p360-btn" data-p360-budgets>Бюджеты</button>'+
 ((typeof promoIsBoss==='function'&&!promoIsBoss())||(typeof promoIsDF==='function'&&promoIsDF())?'<button class="p360-btn strong" data-p360-create>+ Новая акция</button>':'')+'</div></header>'+
 (state.error?'<div class="p360-error">'+esc(state.error)+'</div>':'')+
 '<div class="p360-grid">'+[
 ['Действуют',overview.filter(p=>p.time_status==='active').length],
 ['План',money(overview.reduce((sum,p)=>sum+num(p.sales_plan),0))],
 ['Запрошенный бюджет',money(overview.reduce((sum,p)=>sum+num(p.requested_budget),0))],
 ['Доступен факт 1С',overview.filter(p=>p.confirmed_1c).length+' / '+overview.length],
 ['Поручения Леры',overview.reduce((sum,p)=>sum+num(p.open_actions),0)]
 ].map(([label,val])=>'<div class="p360-kpi"><span>'+label+'</span><strong>'+val+'</strong></div>').join('')+'</div>'+
 (selected?detail(leraOpen):graph()+cards());
 dismissHelp();
 bindSalesHelp(root.querySelector('[data-p360-help]'));
 if(selected){if(rows(state.photos).length)renderPhotos();else if(!state.photoError){loadPhotos(selected.id)}}
}
function renderPhotos(){
 const host=el('p360-photoarea');if(!host)return;
 host.innerHTML='<div class="p360-photogrid">'+rows(state.photos).slice().sort((a,b)=>(stageOrder[a.stage]??9)-(stageOrder[b.stage]??9)).map(p=>
 '<button class="p360-photo" data-p360-photo="'+esc(p.id)+'"><img alt="'+esc(stageLabel[p.stage]||'Фото')+'" id="p360-photo-'+esc(p.id)+'">'+
 esc(stageLabel[p.stage]||'Фото')+'</button>').join('')+'</div>';
 for(const p of rows(state.photos)){
  client().storage.from('promotion-photos').createSignedUrl(p.storage_path,180).then(({data,error})=>{
   const img=el('p360-photo-'+p.id);if(img&&data?.signedUrl&&!error)img.src=data.signedUrl
  }).catch(()=>{});
 }
}
async function loadPhotos(id){
 const {data,error}=await client().from('promotion_photos').select('id,storage_path,stage,captured_at,approved').eq('promotion_id',id)
   .order('created_at',{ascending:false}).limit(24);
 if(state.selected!==id)return;
 if(error){state.photoError='Фото недоступны для вашей роли';return}
 state.photos=rows(data);if(el('p360-photoarea'))renderPhotos();
}
async function loadTasks(id){
 try{const result=await rpc('crm_promotion360_actions_v1',{p_promotion_id:id});
 if(state.selected!==id)return;state.tasks=rows(result);
 const panel=el('p360-detail-panel');if(panel)draw();
 }catch(e){console.warn('promo360 tasks',e)}
}
async function selectPromo(id){
 state.selected=id;state.photos=[];state.photoError='';state.tasks=[];
 draw();
 await Promise.allSettled([loadPhotos(id),loadTasks(id)]);
 el(rootId)?.scrollIntoView({behavior:'smooth',block:'start'});
}
async function refresh(){
 if(state.loading)return;
 state.loading=true;const root=prepare();if(!root)return;
 if(!state.loaded)root.innerHTML='<div class="p360-panel">Загружаю «Акции»…</div>';
 try{
  const data=await rpc('crm_promotions360_overview_v1',{p_mode:state.mode});
  state.data=data;state.enabled=data?.enabled===true;state.loaded=true;state.error='';
  if(!state.enabled){legacy();return}
  draw()
 }catch(e){state.error='Не удалось обновить сводку акций: '+str(e.message||e);
  state.enabled=null;root.hidden=false;
  view()?.classList.add('p360-active');
  root.innerHTML='<div class="p360-error">'+esc(state.error)+'</div><button class="p360-btn" data-p360-refresh>Повторить</button> <button class="p360-btn" data-p360-legacy-recovery>Восстановить старый раздел</button>';
 }finally{state.loading=false}
}
function render(){
 if(state.showLegacy||state.enabled===false)return false;
 if(!state.loading)refresh();else if(state.loaded)draw();
 return true
}
async function photoViewer(id){
 const row=rows(state.photos).find(x=>x.id===id);if(!row)return;
 const signed=await client().storage.from('promotion-photos').createSignedUrl(row.storage_path,600);
 if(signed.error||!signed.data?.signedUrl)return alert('Нет доступа к оригиналу фото');
 el('p360-lightbox')?.remove();
 const box=document.createElement('div');box.id='p360-lightbox';box.className='p360-lightbox';
 box.innerHTML='<div class="toolbar">Фото акции · '+esc(row.stage||'')+' <div><button data-p360-zout>−</button> <button data-p360-zin>+</button> <button data-p360-lightclose>Закрыть ×</button></div></div><div class="stage" id="p360-stage"><img id="p360-original" alt="Фото акции, оригинал" draggable="false"></div>';
 document.body.appendChild(box);
 const img=el('p360-original');img.src=signed.data.signedUrl;
 let scale=1,x=0,y=0,point=null;
 const update=()=>img.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
 const zoom=delta=>{scale=Math.max(1,Math.min(8,scale*delta));if(scale===1){x=0;y=0}update()};
 box.querySelector('[data-p360-zin]').onclick=()=>zoom(1.3);
 box.querySelector('[data-p360-zout]').onclick=()=>zoom(1/1.3);
 box.querySelector('[data-p360-lightclose]').onclick=()=>box.remove();
 const stage=el('p360-stage');
 stage.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY<0?1.2:1/1.2)},{passive:false});
 stage.addEventListener('pointerdown',e=>{stage.setPointerCapture(e.pointerId);point={x:e.clientX,y:e.clientY}});
 stage.addEventListener('pointermove',e=>{if(!point||scale===1)return;x+=e.clientX-point.x;y+=e.clientY-point.y;point={x:e.clientX,y:e.clientY};update()});
 ['pointerup','pointercancel'].forEach(e=>stage.addEventListener(e,()=>point=null));
}
async function updateAction(id){
 const task=rows(state.tasks).find(x=>x.id===id);if(!task)return;
 el('p360-edit-shade')?.remove();
 const cover=document.createElement('div');cover.id='p360-edit-shade';cover.className='p360-edit-shade';
 cover.innerHTML='<form id="p360-edit-form" class="p360-edit" autocomplete="off">'+
 '<h3>✦ Лера · Результат поручения</h3>'+
 '<p class="p360-muted">Опиши реальную причину и конкретное действие. Лера вернётся к проверке через 48 часов.</p>'+
 '<label>Причина отклонения</label><select class="p360-field" id="p360-reason" required>'+
 ['','Нет товара в ТТ','Неверная цена','Продавцы не информированы','Нет выкладки','Нет заказа клиента','Нет подтверждённых данных 1С','Другая причина'].map(x=>'<option>'+esc(x||'Выберите причину')+'</option>').join('')+'</select>'+
 '<label>Что конкретно сделали или сделаете?</label>'+
 '<textarea id="p360-action-plan" class="p360-field" rows="4" placeholder="Например: согласовал заказ, срок и ответственного; запросил фото выкладки" required></textarea>'+
 '<label>Комментарий или доказательство</label>'+
 '<textarea id="p360-action-note" class="p360-field" rows="2" placeholder="Результат звонка, подтверждение клиента…"></textarea>'+
 '<div class="p360-actions" style="justify-content:flex-end"><button type="button" class="p360-btn" data-p360-edit-close>Отмена</button>'+
 '<button type="submit" class="p360-btn strong" id="p360-edit-submit">Сохранить и проверить через 48 ч</button></div>'+
 '<p class="p360-error" id="p360-edit-error" hidden></p></form>';
 document.body.appendChild(cover);
 const reasons=el('p360-reason');
 if(task.reason&&[...reasons.options].some(x=>x.value===task.reason))reasons.value=task.reason;
 el('p360-action-plan').value=task.action_plan||'';
 cover.addEventListener('click',e=>{if(e.target===cover||e.target.closest?.('[data-p360-edit-close]'))cover.remove()});
 el('p360-edit-form').addEventListener('submit',async e=>{
  e.preventDefault();
  const reason=el('p360-reason').value,plan=el('p360-action-plan').value.trim(),note=el('p360-action-note').value.trim();
  if(reason==='Выберите причину'||plan.length<8){const err=el('p360-edit-error');err.hidden=false;err.textContent='Выберите причину и опишите конкретное действие.';return}
  const save=el('p360-edit-submit');save.disabled=true;save.textContent='Сохраняю…';
  try{await rpc('crm_promotion360_action_update_v1',{p_action_id:id,p_reason:reason,p_plan:plan,p_comment:note});
   cover.remove();await loadTasks(state.selected);alert('Действие сохранено. Повторная проверка через 48 часов.')}
  catch(err){const item=el('p360-edit-error');item.hidden=false;item.textContent=str(err.message||err)}
  finally{save.disabled=false;save.textContent='Сохранить и проверить через 48 ч'}
 });
}
document.addEventListener('click',e=>{
 if(!e.target.closest?.('[data-p360-help]'))dismissHelp();
 const target=e.target.closest?.('[data-p360-detail]');if(target){selectPromo(target.dataset.p360Detail);return}
 if(e.target.closest?.('[data-p360-refresh]')){refresh();return}
 if(e.target.closest?.('[data-p360-legacy-recovery]')){legacy();return}
 if(e.target.closest?.('[data-p360-pending]')){state.mode='pending';state.selected=null;state.loaded=false;refresh();return}
 if(e.target.closest?.('[data-p360-create]')){if(typeof openPromotionEditor==='function')openPromotionEditor();else alert('Форма создания акции недоступна');return}
 if(e.target.closest?.('[data-p360-budgets]')){if(typeof goPage==='function')goPage('budgets','Бюджеты');return}
 const operate=e.target.closest?.('[data-p360-operate]');if(operate){if(typeof openPromotionDetail==='function')openPromotionDetail(operate.dataset.p360Operate);else alert('Карточка согласований недоступна');return}
 if(e.target.closest?.('[data-p360-back]')){restore();return}
 if(e.target.closest?.('[data-p360-close]')){state.selected=null;state.photos=[];state.tasks=[];draw();return}
 if(e.target.closest?.('[data-p360-photos]')){loadPhotos(state.selected);return}
 const photo=e.target.closest?.('[data-p360-photo]');if(photo){photoViewer(photo.dataset.p360Photo);return}
 const task=e.target.closest?.('[data-p360-action]');if(task){updateAction(task.dataset.p360Action);return}
 if(e.target.closest?.('[data-p360-lightclose]'))el('p360-lightbox')?.remove();
});
document.addEventListener('change',e=>{
 if(e.target.id==='p360-mode'){state.mode=e.target.value;state.loaded=false;state.manager='all';state.selected=null;refresh()}
 if(e.target.id==='p360-manager'){state.manager=e.target.value;draw()}
});
document.addEventListener('input',e=>{if(e.target.id==='p360-search'){
 const cursor=e.target.selectionStart;state.search=e.target.value;
 // Rebuild cards, preserve search focus and selection without rewriting full dashboard.
 const holder=el('p360-search');
 if(holder){const start=holder.selectionStart;const cardsContainer=document.querySelector('#promotions360-root .p360-cards');
 if(cardsContainer){const data=currentRows(),div=document.createElement('div');div.innerHTML=cards(data);
 cardsContainer.innerHTML=div.querySelector('.p360-cards')?.innerHTML||'';
 const count=el('p360-list-count');if(count)count.textContent=data.length;}
 holder.focus();holder.setSelectionRange(start,start)} }
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){dismissHelp();el('p360-lightbox')?.remove();}});
window.RESANTA_PROMOTIONS360_V1=Object.freeze({render,refresh,legacy,restore,bindSalesHelp,
 earlyShipments,effectiveness,formatMonths,nextAction,getPromotion:id=>rows(state.data?.rows).find(item=>item.id===id),version:'promotions360-uniai-v1',get enabled(){return state.enabled},get showLegacy(){return state.showLegacy}});
})();
