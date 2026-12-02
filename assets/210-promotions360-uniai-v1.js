/* RESANTA Promotions 360 · approved director screen (Uni AI/Uni X)
 * New view reads one scoped server RPC. Legacy approvals, photos and financial
 * workflows remain accessible via explicit "Учёт и документы" switch.
 */
(function(){
'use strict';
if(window.RESANTA_PROMOTIONS360_V1)return;
const state={loaded:false,loading:false,enabled:null,showLegacy:false,data:null,error:'',
 mode:'active',manager:'all',search:'',selected:null,photos:[],photosLoaded:false,photoError:''};
const rootId='promotions360-root';
let dismissHelp=()=>{};
let listPosition=null,photoButton=null,photoRequest=0;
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
  l.href='./assets/211-promotions360-uniai-v1.css?v=20261112-sales-chart3&layout=20261130&help=20261130&verifiedPeriods=20261130&videoAudit=20261202-1';document.head.appendChild(l)
 }
 return root;
}
function legacy(){
 closePhoto();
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
const modes=[['active','Действующие'],['planned','Запланированные'],['pending','На согласовании'],['completed','Завершённые'],['all','Все акции']];
const help=(label,content)=>window.crmWorkspaceHelp?.(label,content)||
 '<details class="crm-workspace-help"><summary aria-label="'+esc(label)+'">✦</summary><div class="crm-workspace-help-body">'+content+'</div></details>';
function graph(){
 const groups=new Map();
 for(const p of managerRows()){
  const name=p.manager_name||'—';
  const group=groups.get(name)||{name,plan:0,total:0,fact:0,available:0,complete:0};
  const {total,partial}=shipmentTotal(p,completion(p));
  group.plan+=cents(p.sales_plan);group.total++;
  if(total!=null){group.fact+=cents(total);group.available++;if(!partial)group.complete++;}
  groups.set(name,group);
 }
 const sorted=[...groups.values()].sort((a,b)=>b.plan-a.plan);
 return '<section class="p360-panel"><div class="crm-workspace-heading"><h3>План и отгрузки по менеджерам</h3>'+
  help('Как читать сводку','<p>План складывается по срокам выбранных акций. Даты каждой акции указаны в её карточке.</p>'+
   '<p>Отгрузки включают подтверждённые в 1С суммы в даты акции и за 14 дней до старта. Для закрытых акций используется подтверждённый итог закрытия.</p>')+
  '</div><p class="p360-muted">По срокам выбранных акций</p>'+
  (sorted.length?'<table class="p360-plan-table"><thead><tr><th scope="col">Менеджер</th><th scope="col">План</th><th scope="col">Отгрузки 1С</th></tr></thead><tbody>'+
   sorted.map(x=>'<tr><th scope="row">'+esc(x.name)+'<small class="p360-muted">Акций · '+x.total+'</small></th>'+
    '<td><strong>'+money(x.plan/100)+'</strong></td>'+
    '<td><strong>'+(x.available?money(x.fact/100):'—')+'</strong>'+
    (x.complete<x.total?'<small class="p360-muted">Полный факт · '+x.complete+' из '+x.total+'</small>':'')+'</td></tr>').join('')+
   '</tbody></table>':'<p class="p360-muted">По выбранному статусу акций нет.</p>')+'</section>';
}
function cards(data=currentRows()){
 return '<div class="p360-promoheader"><h3>Акции · <span id="p360-list-count">'+data.length+'</span></h3>'+
 '<div class="p360-filters"><select id="p360-mode" aria-label="Статус акции">'+modes.map(([v,t])=>'<option value="'+v+'" '+(v===state.mode?'selected':'')+'>'+t+'</option>').join('')+'</select>'+
 '<select id="p360-manager" aria-label="Менеджер"><option value="all">Все менеджеры</option>'+filteredManagers().map(x=>'<option value="'+esc(x)+'" '+(x===state.manager?'selected':'')+'>'+esc(x)+'</option>').join('')+'</select>'+
 '<input id="p360-search" type="search" aria-label="Поиск по клиенту или названию" placeholder="Клиент, название…" value="'+esc(state.search)+'"></div></div>'+
 '<div class="p360-cards">'+(data.length?data.map(p=>{
  const q=stateText(p),selected=state.selected===p.id;
  const {total,partial}=shipmentTotal(p,completion(p));
  return '<button class="p360-card '+(selected?'selected':'')+'" data-p360-detail="'+esc(p.id)+'">'+
  '<div class="p360-card-title">'+esc(p.client_name)+'</div>'+
  '<div class="p360-card-sub">'+esc(p.title)+'</div><div class="p360-muted">'+esc(p.manager_name||'—')+' · '+fmtDate(p.start_date)+' — '+fmtDate(p.end_date)+'</div>'+
  '<div class="p360-card-stat"><span>План <b>'+money(p.sales_plan)+'</b></span>'+
  '<span>Отгрузки 1С <b>'+(total==null?'—':money(total))+'</b></span></div>'+
  (total!=null&&num(p.sales_plan)>0?'<div class="p360-muted">'+esc(percent(total,p.sales_plan))+' от плана'+(partial?' · доступная часть':'')+'</div>':'')+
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
 const {total,detail,partial}=shipmentTotal(p,progress);
 const amount=value=>value==null?'—':money(value);
 const budget=p.budget_reserved>0?p.budget_reserved:p.requested_budget??p.budget_reserved;
 const note=p.budget_reserved>0?'Резерв':p.requested_budget>0?'Запрошено':'';
 const inPeriod=fact==null?'Данные ожидаются':amount(fact)+(p.sales_through?' по '+fmtDate(p.sales_through):'');
 const breakdown='<p>'+(progress.source==='closing_report'?'Итог закрытия · ':'В даты акции · ')+esc(inPeriod)+'</p>'+earlyShipments(p.early_shipments)+
  '<p>'+esc(detail)+'</p><p>Факт затрат по документам · '+amount(p.actual_spend)+'</p>';
 const tiles=[
  ['План',plan>0?money(plan):'—'],
  ['Отгрузки 1С',amount(total),partial&&total!=null?'Подтверждённая часть':total==null?stateText(p).text:''],
  ['Выполнение плана',percent(total,plan)],
  ['Бюджет акции',amount(budget),note]
 ];
 return '<section class="p360-panel p360-efficiency"><div class="crm-workspace-heading"><h3>Эффективность акции</h3>'+
  help('Расчёт отгрузок и затраты',breakdown)+'</div><div class="p360-detail-kpis">'+
  tiles.map(([k,v,sub])=>'<div class="p360-mini"><span>'+k+'</span><b>'+esc(v)+'</b>'+
    (sub?'<small class="p360-muted">'+esc(sub)+'</small>':'')+'</div>').join('')+'</div></section>';
}
function promotionItems(items){
 return rows(items).map(x=>{
  const pct=x.discount_pct!=null&&x.discount_pct!==''?num(x.discount_pct):null;
  return '<div class="p360-brief-item"><b>'+esc(x.sku||'—')+'</b> · '+esc(x.product_name||'')+
   (pct!=null?'<span class="p360-item-discount">Скидка '+pct.toLocaleString('ru-RU',{maximumFractionDigits:2})+'%</span>':'')+
   (x.promo_price_vat!=null&&pct!=null?'<span class="p360-muted"> · '+money(x.promo_price_vat)+'</span>':'')+'</div>';
 }).join('');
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
 return action?'<section class="p360-panel p360-next-action"><div class="crm-workspace-heading"><h3>'+esc(action[1])+
  '</h3>'+help('Ответственный','<p>'+esc(action[0])+'</p>')+'</div></section>':'';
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
 '<p>Менеджер · '+esc(p.manager_name||'—')+'</p><p>'+esc(source)+'</p>'+
 '<p>Факт 1С показывает отгрузки клиенту. Для оценки розничных продаж нужны данные магазина. Месячный оборот может включать отгрузки до начала и после окончания акции. Точный факт рассчитывается за даты акции.</p>'+
 '<p>Ранние отгрузки считаются по дневным отчётам только по клиенту и выбранным SKU. При пересечении акций по одному SKU учитывается действующая акция или ближайший старт. Выполнение учитывает обе подтверждённые суммы. За неполный месяц при отсутствии точных данных руководитель подтверждает сумму при закрытии.</p></div></div>';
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
function detail(){
 const p=rows(state.data?.rows).find(x=>x.id===state.selected);if(!p)return '';
 const q=stateText(p);
 return '<div class="p360-detail" id="p360-detail-panel"><div class="p360-detail-top"><div>'+
 '<div class="p360-detail-heading"><h3>'+esc(p.title)+'</h3>'+salesHelp(p,q.text)+'</div><div class="p360-muted">'+esc(p.client_name)+
 ' · '+fmtDate(p.start_date)+'–'+fmtDate(p.end_date)+'</div></div>'+
 '<button type="button" class="p360-btn" data-p360-close>← Назад к акциям</button></div>'+
 actionCard(p)+effectiveness(p)+'<div class="p360-panel p360-history">'+
 '<h4>Артикулы в акции · '+num(p.sku_count)+'</h4>'+
 (rows(p.items).length?promotionItems(p.items):'<div class="p360-muted">Точный каталог SKU нужно подтвердить.</div>')+
 '<h4>Фотоотчёт по этапам</h4><div id="p360-photoarea"><span class="p360-muted">'+
 (state.photoError?esc(state.photoError):'Нажмите «Обновить фото» для загрузки превью')+'</span></div>'+
 '<button class="p360-btn" data-p360-photos>Обновить фото</button></div>'+
 '<div class="p360-actions" style="justify-content:flex-end;margin-top:12px">'+
 '<button class="p360-btn strong" data-p360-operate="'+esc(p.id)+'">Согласование, документы и отчёт →</button></div></div>';
}
function draw(){
 const root=prepare();if(!root||state.showLegacy)return;
 if(state.enabled===false){legacy();return}
 const page=view();page?.classList.add('p360-active');root.hidden=false;
 const d=state.data;if(!d){root.innerHTML='<div class="p360-panel">Загружаю сводку акций с сервера…</div>';return}
 root.dataset.p360Mode=state.mode;
 const selected=rows(d.rows).find(x=>x.id===state.selected), overview=managerRows();
 root.innerHTML='<header class="p360-top"><div><h2>Акции</h2><div class="p360-muted">'+esc(modes.find(([mode])=>mode===state.mode)?.[1]||'Акции')+' · '+fmtDate(d.as_of)+'</div></div>'+
 '<div class="p360-actions"><button class="p360-btn" data-p360-refresh>Обновить</button><button class="p360-btn" data-p360-pending>На согласовании</button><button class="p360-btn" data-p360-budgets>Бюджеты</button>'+
 ((typeof promoIsBoss==='function'&&!promoIsBoss())||(typeof promoIsDF==='function'&&promoIsDF())?'<button class="p360-btn strong" data-p360-create>+ Новая акция</button>':'')+'</div></header>'+
 (state.error?'<div class="p360-error">'+esc(state.error)+'</div>':'')+
 (selected?'':'<div class="p360-grid">'+[
 ['Акций',overview.length],
 ['План',money(overview.reduce((sum,p)=>sum+num(p.sales_plan),0))],
 ['Запрошенный бюджет',money(overview.reduce((sum,p)=>sum+num(p.requested_budget),0))],
 ['Факт 1С по датам акции',overview.filter(p=>p.confirmed_1c).length+' / '+overview.length]
 ].map(([label,val])=>'<div class="p360-kpi"><span>'+label+'</span><strong>'+val+'</strong></div>').join('')+'</div>')+
 (selected?detail():graph()+cards());
 dismissHelp();
 bindSalesHelp(root.querySelector('[data-p360-help]'));
 if(selected){if(state.photosLoaded)renderPhotos();else if(!state.photoError)void loadPhotos(selected.id)}
}
function renderPhotos(){
 const host=el('p360-photoarea');if(!host)return;
 if(!state.photos.length){host.textContent='Фотографий пока нет.';return;}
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
 if(error){state.photoError='Фото недоступны для вашей роли';const host=el('p360-photoarea');if(host)host.textContent=state.photoError;return}
 state.photos=rows(data);state.photosLoaded=true;if(el('p360-photoarea'))renderPhotos();
}
function selectPromo(id){
 if(!state.selected){
  const scrollers=[];
  for(let node=el(rootId);node;node=node.parentElement){
   if(node!==document.scrollingElement&&node.scrollHeight>node.clientHeight)scrollers.push([node,node.scrollTop]);
  }
  listPosition={id,scrollers,top:document.scrollingElement?.scrollTop||0};
 }
 closePhoto();
 state.selected=id;state.photos=[];state.photosLoaded=false;state.photoError='';
 draw();
 el('p360-detail-panel')?.scrollIntoView({block:'start'});
 el(rootId)?.querySelector('[data-p360-close]')?.focus({preventScroll:true});
}
function closePhoto(){
 photoRequest++;
 const box=el('p360-lightbox');
 if(!box)return false;
 box.remove();
 const button=photoButton;
 photoButton=null;
 if(button?.isConnected)button.focus({preventScroll:true});
 return true;
}
function backToList(){
 if(!state.selected)return false;
 closePhoto();
 const position=listPosition;
 listPosition=null;
 state.selected=null;state.photos=[];state.photosLoaded=false;state.photoError='';
 draw();
 if(position){
  for(const [node,top] of position.scrollers)node.scrollTop=top;
  if(document.scrollingElement)document.scrollingElement.scrollTop=position.top;
  const item=[...(el(rootId)?.querySelectorAll('[data-p360-detail]')||[])].find(button=>button.dataset.p360Detail===position.id);
  item?.focus({preventScroll:true});
 }
 return true;
}
function goBack(){
 if(!isActive())return false;
 return closePhoto()||(state.showLegacy?state.enabled===true&&(restore(),true):backToList());
}
async function refresh(){
 if(state.loading)return;
 const root=prepare();if(!root)return;
 state.loading=true;const mode=state.mode;
 if(!state.loaded){delete root.dataset.p360Mode;root.innerHTML='<div class="p360-panel">Загружаю «Акции»…</div>';}
 try{
  const data=await rpc('crm_promotions360_overview_v1',{p_mode:mode});
  if(mode!==state.mode)return;
  state.data=data;state.enabled=data?.enabled===true;state.loaded=true;state.error='';
  if(!state.enabled){legacy();return}
  draw()
 }catch(e){if(mode!==state.mode)return;state.error='Не удалось обновить сводку акций: '+str(e.message||e);
  state.enabled=null;root.hidden=false;
  view()?.classList.add('p360-active');
  root.innerHTML='<div class="p360-error">'+esc(state.error)+'</div><button class="p360-btn" data-p360-refresh>Повторить</button> <button class="p360-btn" data-p360-legacy-recovery>Восстановить старый раздел</button>';
 }finally{state.loading=false;if(mode!==state.mode)void refresh()}
}
function render(){
 if(state.showLegacy||state.enabled===false)return false;
 if(!state.loading)refresh();else if(state.loaded)draw();
 return true
}
function openMode(mode){
 if(!isActive()||state.showLegacy||state.enabled!==true||!modes.some(([key])=>key===mode))return false;
 if(state.mode===mode&&state.loaded&&!state.selected)return true;
 closePhoto();listPosition=null;
 state.mode=mode;state.selected=null;state.loaded=false;
 void refresh();
 return true;
}
async function photoViewer(button){
 const row=rows(state.photos).find(x=>x.id===button.dataset.p360Photo);if(!row)return;
 closePhoto();
 const promo=state.selected,request=++photoRequest;
 let signed;
 try{signed=await client().storage.from('promotion-photos').createSignedUrl(row.storage_path,600);}catch(_){}
 if(request!==photoRequest||promo!==state.selected||state.showLegacy||!isActive())return;
 if(signed?.error||!signed?.data?.signedUrl){alert('Нет доступа к оригиналу фото');return;}
 photoButton=button;
 const box=document.createElement('dialog');box.id='p360-lightbox';box.className='p360-lightbox';
 box.setAttribute('aria-labelledby','p360-photo-title');
 box.innerHTML='<div class="toolbar"><strong id="p360-photo-title">Фото акции · '+esc(stageLabel[row.stage]||'Фото')+'</strong><div><button type="button" data-p360-zout aria-label="Уменьшить фото">−</button> <button type="button" data-p360-zin aria-label="Увеличить фото">+</button> <button type="button" data-p360-lightclose autofocus>Назад к акции</button></div></div><div class="stage" id="p360-stage"><img id="p360-original" alt="Фото акции, оригинал" draggable="false"></div>';
 document.body.appendChild(box);
 if(typeof box.showModal==='function')box.showModal();
 else box.setAttribute('open','');
 box.addEventListener('cancel',e=>{e.preventDefault();closePhoto();});
 const img=el('p360-original');img.src=signed.data.signedUrl;
 let scale=1,x=0,y=0,point=null;
 const update=()=>img.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
 const zoom=delta=>{scale=Math.max(1,Math.min(8,scale*delta));if(scale===1){x=0;y=0}update()};
 box.querySelector('[data-p360-zin]').onclick=()=>zoom(1.3);
 box.querySelector('[data-p360-zout]').onclick=()=>zoom(1/1.3);
 box.querySelector('[data-p360-lightclose]').onclick=closePhoto;
 box.querySelector('[data-p360-lightclose]').focus({preventScroll:true});
 const stage=el('p360-stage');
 stage.addEventListener('wheel',e=>{e.preventDefault();zoom(e.deltaY<0?1.2:1/1.2)},{passive:false});
 stage.addEventListener('pointerdown',e=>{stage.setPointerCapture?.(e.pointerId);point={x:e.clientX,y:e.clientY}});
 stage.addEventListener('pointermove',e=>{if(!point||scale===1)return;x+=e.clientX-point.x;y+=e.clientY-point.y;point={x:e.clientX,y:e.clientY};update()});
 ['pointerup','pointercancel'].forEach(e=>stage.addEventListener(e,()=>point=null));
}
document.addEventListener('click',e=>{
 if(!e.target.closest?.('[data-p360-help]'))dismissHelp();
 const target=e.target.closest?.('[data-p360-detail]');if(target){selectPromo(target.dataset.p360Detail);return}
 if(e.target.closest?.('[data-p360-refresh]')){refresh();return}
 if(e.target.closest?.('[data-p360-legacy-recovery]')){legacy();return}
 if(e.target.closest?.('[data-p360-pending]')){openMode('pending');return}
 if(e.target.closest?.('[data-p360-create]')){if(typeof openPromotionEditor==='function')openPromotionEditor();else alert('Форма создания акции недоступна');return}
 if(e.target.closest?.('[data-p360-budgets]')){if(typeof goPage==='function')goPage('budgets','Бюджеты');return}
 const operate=e.target.closest?.('[data-p360-operate]');if(operate){if(typeof openPromotionDetail==='function')openPromotionDetail(operate.dataset.p360Operate);else alert('Карточка согласований недоступна');return}
 if(e.target.closest?.('[data-p360-back]')){restore();return}
 if(e.target.closest?.('[data-p360-close]')){backToList();return}
 if(e.target.closest?.('[data-p360-photos]')){loadPhotos(state.selected);return}
 const photo=e.target.closest?.('[data-p360-photo]');if(photo){photoViewer(photo);return}
});
document.addEventListener('change',e=>{
 if(e.target.id==='p360-mode'){closePhoto();listPosition=null;state.mode=e.target.value;state.loaded=false;state.manager='all';state.selected=null;refresh()}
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
document.addEventListener('keydown',e=>{if(e.key==='Escape'){dismissHelp();if(closePhoto())e.preventDefault();}});
// Handle the two promotion screens before the app-level mobile back handler.
window.addEventListener?.('popstate',event=>{
 if(!el('p360-lightbox')&&document.querySelector('.modal-bg.open'))return;
 if(!goBack())return;
 event.stopImmediatePropagation();
 window.history.pushState({crm:true},'');
},true);
window.RESANTA_PROMOTIONS360_V1=Object.freeze({render,refresh,legacy,restore,openMode,goBack,bindSalesHelp,
 earlyShipments,effectiveness,promotionItems,formatMonths,nextAction,getPromotion:id=>rows(state.data?.rows).find(item=>item.id===id),version:'promotions360-uniai-v1',get enabled(){return state.enabled},get showLegacy(){return state.showLegacy}});
})();
