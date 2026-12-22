/* RESANTA CRM v23.6.197 · CASHLESS PAYMENT REGISTRY
 * OM creates + attaches invoices -> Payushin approves/rejects -> Nesterov pays.
 * Nesterov: payment executor. Sidorovich: view only.
 * Lazy/event-driven: no polling, no observers, no global heavy reads.
 */
(function(){
'use strict';
if(window.RESANTA_PAYMENT_REGISTRY_V23623)return;
const V='v23.6.377-registry-recovery-20261222';
const $=id=>document.getElementById(id);
const safe=v=>String(v??'');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=v=>Number(v)||0;
const money=(v,cur='BYN')=>n(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+cur;
function dbx(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
function localRole(){try{return String(currentProfile?.role||window.currentProfile?.role||'').toLowerCase()}catch(_){return''}}
function localEmail(){try{return String(currentProfile?.email||window.currentProfile?.email||'').toLowerCase()}catch(_){return''}}
function localMaybeAllowed(){const r=localRole(),e=localEmail();return r==='boss'||r==='office_manager'||r==='payment_executor'||e==='payushin_ar@resanta.ru'||e==='sidarovich_kn@resanta.ru'||e==='nesterov_py@resanta.ru'||(r==='manager'&&e==='krishtal_na@resanta.ru')}
async function rpc(name,args={}){const d=dbx();if(!d)throw new Error('Соединение с базой ещё не готово');const {data,error}=await d.rpc(name,args);if(error)throw error;return data}
async function boundedRpc(name,args={},retryAuth=false,timeout=12000){
 const d=dbx();if(!d)throw new Error('Соединение с базой ещё не готово');
 const controller=new AbortController();
 const scope=actorKey();
 const factory=()=>{if(controller.signal.aborted||actorKey()!==scope)throw new Error('Запрос отменён');const query=d.rpc(name,args);return query?.abortSignal?query.abortSignal(controller.signal):query};
 let timer;
 const deadline=new Promise((_,reject)=>{
  timer=setTimeout(()=>{reject(new Error('Сервер не ответил вовремя.'));controller.abort()},timeout);
 });
 try{
  const request=retryAuth&&typeof window.crmAuthRetryV236166==='function'?window.crmAuthRetryV236166(factory):factory();
  const {data,error}=await Promise.race([request,deadline]);if(error)throw error;return data;
 }finally{clearTimeout(timer)}
}
function transientRead(e){
 const message=String(e?.message||e||'');const status=Number(e?.status||e?.statusCode||0);
 return e?.name==='AbortError'||e?.name==='TypeError'||[408,429,500,502,503,504].includes(status)||['57014','PGRST000','PGRST001','PGRST002','PGRST003'].includes(e?.code)||/сервер не ответил вовремя|failed to fetch|network error|network request failed|load failed|fetch failed|timeout|gateway time.out/i.test(message);
}
async function readRpc(name,args){
 const scope=actorKey();
 try{return await boundedRpc(name,args,true,24000)}catch(e){
  if(!transientRead(e)||actorKey()!==scope)throw e;
  await new Promise(resolve=>setTimeout(resolve,700));
  if(actorKey()!==scope)throw Error('Запрос отменён');
  return boundedRpc(name,args,true,24000);
 }
}
const currentMonth=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit'}).format(new Date())+'-01';
function actorKey(){try{return String(currentProfile?.id||localEmail())}catch(_){return localEmail()}}
let actor='',ctx=null,dash=null,month=currentMonth(),status='',search='',expenseType='',showArticleSummary=false;
let flight=null,contextFlight=null,registryExpanded=null,escapeWired=false,historyRequest=0;
let dashRequest=0,rowsRequest=0,lastRefresh=0,loadFailed=false,paymentNotice='',pendingPayment=null,monthChosen=false,actionOnly=false,actionOffset=0;
const notifyActions=()=>window.dispatchEvent(new Event('crm-action-inbox-refresh'));

function syncActor(){
 const id=actorKey();
 if(id===actor)return id;
 actor=id;ctx=null;dash=null;month=currentMonth();status='';search='';expenseType='';
 showArticleSummary=false;flight=null;contextFlight=null;registryExpanded=null;
 dashRequest++;rowsRequest++;historyRequest++;lastRefresh=0;loadFailed=false;paymentNotice='';pendingPayment=null;monthChosen=false;actionOnly=false;actionOffset=0;
 $('payreg-v23623')?.replaceChildren();
 return id;
}
function dateRu(v){if(!v)return'—';try{return new Date(String(v)+'T00:00:00').toLocaleDateString('ru-RU')}catch(_){return String(v)}}
function monthLabel(v){try{return new Date(String(v)+'T00:00:00').toLocaleDateString('ru-RU',{month:'long',year:'numeric'})}catch(_){return String(v)}}
const EXPENSE_TYPES=[
 ['','Все расходы'],
 ['transport','Транспортные расходы'],
 ['loading','Погрузочно-разгрузочные'],
 ['rent','Аренда'],
 ['utilities','Коммунальные расходы'],
 ['advertising','Реклама / маркетинг'],
 ['office','Офис / канцелярия'],
 ['packaging','Упаковка / расходные материалы'],
 ['service','Сервис / ремонт'],
 ['equipment','Оборудование / оснащение'],
 ['other','Прочее']
];
function expenseLabel(v){return (EXPENSE_TYPES.find(x=>x[0]===String(v||''))||['','Прочее'])[1]}
function expenseOptions(selected='',includeAll=true){return EXPENSE_TYPES.filter((x,i)=>includeAll||i>0).map(([v,t])=>`<option value="${esc(v)}" ${String(selected||'')===v?'selected':''}>${esc(t)}</option>`).join('')}
function setExpenseType(v){expenseType=String(v||'');open(true)}
function articleSummaryHtml(d){
 const rows=Array.isArray(d?.article_summary)?d.article_summary:[];
 if(!rows.length)return'';
 return `<div class="pr-analysis-head"><button class="pr-btn" id="pr-summary-toggle">${showArticleSummary?'Скрыть сводку по статьям':'Сводка по статьям'}</button>${expenseType?`<span class="pr-filter-note">Фильтр: <b>${esc(d.expense_label||expenseLabel(expenseType))}</b></span>`:''}</div>
 <div class="pr-summary" style="display:${showArticleSummary?'block':'none'}"><div class="pr-summary-wrap"><table><thead><tr><th>Статья</th><th>Всего в реестре</th><th>Оплачено</th><th>В ожидании</th><th>Отклонено</th></tr></thead><tbody>${rows.map(r=>`<tr data-expense-row="${esc(r.expense_type)}"><td><button class="pr-article-link" data-expense="${esc(r.expense_type)}">${esc(r.expense_label)}</button></td><td><b>${money(r.total_amount)}</b><div class="pr-muted">${n(r.total_count)} платежей</div></td><td class="pr-good">${money(r.paid_amount)}</td><td class="pr-warn">${money(n(r.submitted_amount)+n(r.approved_amount))}</td><td class="pr-bad">${money(r.rejected_amount)}</td></tr>`).join('')}</tbody></table></div></div>`;
}
function recipientsHtml(d){
 if(!expenseType)return'';
 const rows=Array.isArray(d?.recipients)?d.recipients:[];
 if(!rows.length)return'';
 return `<div class="pr-recipients"><div class="pr-recipients-title">Получатели · ${esc(d.expense_label||expenseLabel(expenseType))}</div><div class="pr-recipient-grid">${rows.map(r=>`<div class="pr-recipient"><b>${esc(r.recipient)}</b><span>в реестре: ${money(r.total_amount)}</span><span class="pr-good">оплачено: ${money(r.paid_amount)}</span><span class="pr-warn">в ожидании: ${money(r.pending_amount)}</span></div>`).join('')}</div></div>`;
}
function ensureCss(){if($('payreg-v23623-css'))return;const s=document.createElement('style');s.id='payreg-v23623-css';s.textContent=`
#payreg-v23623 .pr-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap;margin-bottom:14px}.pr-month{display:flex;gap:8px;align-items:end;flex-wrap:wrap}.pr-month input,.pr-month select{padding:9px 11px;border:1px solid var(--border);border-radius:9px;background:#fff;min-height:39px}
#payreg-v23623 .pr-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-bottom:14px}.pr-kpi{background:#fff;border:1px solid var(--border);border-radius:11px;padding:13px}.pr-carry{display:inline-block;margin:5px 0 0;border-radius:999px;padding:3px 7px;background:#FEF3C7;color:#92400E;font-size:10px;font-weight:800}.pr-kpi small{display:block;color:var(--sub);font-size:10px;text-transform:uppercase;font-weight:700}.pr-kpi b{display:block;font-size:20px;margin-top:5px}.pr-kpi .sub{font-size:10px;color:var(--sub);margin-top:4px}.pr-bad{color:#B91C1C}.pr-good{color:#166534}.pr-warn{color:#B45309}.pr-blue{color:#1D4ED8}
#payreg-v23623 .pr-create{background:#fff;border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:14px}.pr-create h3{margin:0 0 10px}.pr-form{display:grid;grid-template-columns:180px 150px 150px 1fr 150px;gap:9px}.pr-form label{font-size:10px;color:var(--sub);font-weight:700}.pr-form input,.pr-form select,.pr-form textarea{width:100%;padding:9px 10px;border:1px solid var(--border);border-radius:8px;background:#fff}.pr-form textarea{min-height:70px;resize:vertical}.pr-span2{grid-column:span 2}.pr-span3{grid-column:span 3}.pr-actions{display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:10px}.pr-btn{border:1px solid var(--border);background:#fff;border-radius:8px;padding:9px 12px;cursor:pointer}.pr-btn.primary{background:var(--a);border-color:var(--a);color:#fff;font-weight:700}.pr-btn.good{background:#166534;border-color:#166534;color:#fff}.pr-btn.bad{background:#fff;border-color:#FCA5A5;color:#B91C1C}
#payreg-v23623 .pr-analysis-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:-2px 0 10px}.pr-filter-note{font-size:11px;color:var(--sub)}.pr-summary{margin:0 0 12px}.pr-summary-wrap{overflow:auto;border:1px solid var(--border);border-radius:10px;background:#fff}.pr-summary table{width:100%;border-collapse:collapse;min-width:650px}.pr-summary th,.pr-summary td{padding:9px 10px;border-bottom:1px solid var(--border);font-size:11px;text-align:left}.pr-summary th{background:#F8FAFC;color:var(--sub);font-size:10px}.pr-article-link{border:0;background:transparent;padding:0;color:#1D4ED8;font-weight:800;cursor:pointer;text-align:left}.pr-recipients{background:#fff;border:1px solid var(--border);border-radius:11px;padding:12px;margin:0 0 12px}.pr-recipients-title{font-weight:800;font-size:12px;margin-bottom:8px}.pr-recipient-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.pr-recipient{border:1px solid var(--border);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:3px;font-size:10px}.pr-recipient b{font-size:11px}.pr-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px}.pr-tools input{flex:1;min-width:220px;padding:9px 11px;border:1px solid var(--border);border-radius:8px}.pr-tabs{display:flex;gap:6px;overflow-x:auto}.pr-tab{border:1px solid var(--border);background:#fff;border-radius:8px;padding:8px 11px;white-space:nowrap;cursor:pointer}.pr-tab.active{background:var(--ab);border-color:#60A5FA;color:var(--at);font-weight:700}
#payreg-v23623 .pr-table-wrap{overflow-x:hidden;border:1px solid var(--border);border-radius:10px;background:#fff}.pr-table{width:100%;border-collapse:collapse;table-layout:fixed;min-width:0}.pr-table th{background:#F8FAFC;color:var(--sub);font-size:10px;text-align:left;padding:9px;border-bottom:1px solid var(--border);white-space:nowrap}.pr-table th:nth-child(1){width:16%}.pr-table th:nth-child(2){width:13%}.pr-table th:nth-child(3){width:27%}.pr-table th:nth-child(4){width:12%}.pr-table th:nth-child(6){width:16%}.pr-table th:nth-child(7){width:16%}.pr-table th:nth-child(5),.pr-table td:nth-child(5),.pr-table th:nth-child(8),.pr-table td:nth-child(8){display:none}.pr-table td{padding:10px 9px;border-bottom:1px solid var(--border);font-size:12px;vertical-align:top;overflow-wrap:anywhere}.pr-table tr:last-child td{border-bottom:0}.pr-status{display:inline-block;border-radius:999px;padding:4px 8px;font-size:10px;font-weight:800}.pr-inline-action{display:flex;gap:5px;flex-wrap:wrap;margin-top:7px}.pr-inline-action .pr-btn{padding:7px 9px;font-size:10px;font-weight:800}.pr-inline-action .pr-btn.good{min-width:105px}.st-submitted{background:#FEF3C7;color:#92400E}.st-approved{background:#DBEAFE;color:#1E40AF}.st-paid{background:#DCFCE7;color:#166534}.st-rejected{background:#FEE2E2;color:#991B1B}.st-draft{background:#E5E7EB;color:#374151}.st-imported{background:#EDE9FE;color:#5B21B6}.pr-files{display:flex;gap:5px;flex-wrap:wrap}.pr-file{border:1px solid var(--border);border-radius:7px;background:#fff;padding:5px 7px;font-size:10px;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pr-muted{color:var(--sub);font-size:10px}.pr-empty{padding:28px;text-align:center;color:var(--sub)}
@media(max-width:1000px){#payreg-v23623 .pr-kpis{grid-template-columns:repeat(2,1fr)}.pr-recipient-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.pr-form{grid-template-columns:1fr 1fr}.pr-span2,.pr-span3{grid-column:span 2}.pr-inline-action .pr-btn{width:100%}.pr-table th,.pr-table td{padding-left:7px;padding-right:7px}}@media(max-width:760px){#payreg-v23623 .pr-table-wrap{border:0;background:transparent;overflow:visible}.pr-table,.pr-table tbody{display:block;width:100%}.pr-table thead{display:none}.pr-table tr{display:flex;flex-direction:column;width:100%;background:#fff;border:1px solid var(--border);border-radius:12px;padding:11px;margin-bottom:10px}.pr-table td{display:block!important;width:100%;border:0;padding:4px 0}.pr-table td:nth-child(8){display:none!important}.pr-table td:nth-child(5){display:none!important}.pr-table td:nth-child(3){order:1;font-size:13px}.pr-table td:nth-child(4){order:2;font-size:16px}.pr-table td:nth-child(1){order:3}.pr-table td:nth-child(6){order:4}.pr-table td:nth-child(7){order:5}.pr-table td:nth-child(2){order:6}.pr-inline-action{margin-top:8px}.pr-inline-action .pr-btn{width:100%;min-height:44px;font-size:13px}.pr-file{font-size:11px}}@media(max-width:600px){#payreg-v23623 .pr-kpis{grid-template-columns:1fr}.pr-form{grid-template-columns:1fr}.pr-span2,.pr-span3{grid-column:span 1}.pr-recipient-grid{grid-template-columns:1fr}.pr-month>div{width:100%}.pr-month select,.pr-month input{width:100%}}

#payreg-v23623 .pr-section{border:1px solid var(--border,#e2e8f0);background:var(--card,#fff);border-radius:12px;overflow:hidden}
#payreg-v23623 .pr-section>summary{cursor:pointer;list-style:none;padding:13px 15px;font-weight:800;font-size:14px}
#payreg-v23623 .pr-section>summary::-webkit-details-marker{display:none}
#payreg-v23623 .pr-section>summary:after{content:'Показать / скрыть';float:right;font-size:11px;font-weight:500;color:var(--sub,#64748b)}
#payreg-v23623 .pr-section-content{padding:0 12px 12px}
#payreg-v23623 .pr-history-btn{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--border,#e2e8f0);background:var(--card,#fff);border-radius:8px;padding:7px 8px;font-size:11px;font-weight:800;cursor:pointer;color:var(--a,#1d4ed8)}
#payreg-v23623 .pr-history-overlay[hidden]{display:none!important}
#payreg-v23623 .pr-history-overlay{position:fixed;inset:0;z-index:12000;background:rgba(15,23,42,.55);display:flex;justify-content:flex-end;align-items:stretch}
#payreg-v23623 .pr-history-sheet{width:min(620px,100vw);max-height:100dvh;overflow-y:auto;background:var(--card,#fff);padding:20px;box-shadow:-12px 0 35px rgba(0,0,0,.12)}
#payreg-v23623 .pr-history-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
#payreg-v23623 .pr-history-facts{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:16px 0}
#payreg-v23623 .pr-history-facts>div{border:1px solid var(--border,#e2e8f0);border-radius:9px;padding:10px;font-size:12px}
#payreg-v23623 .pr-history-facts small{display:block;color:var(--sub,#64748b);margin-bottom:5px}
#payreg-v23623 [hidden]{display:none!important}
#payreg-v23623 .pr-timeline{display:grid;gap:11px;margin:12px 0;padding:0 0 0 17px;border-left:2px solid #bfdbfe}
#payreg-v23623 .pr-timeline-item{position:relative;padding:5px 0 5px 7px;font-size:12px;line-height:1.55}
#payreg-v23623 .pr-timeline-item:before{content:'';position:absolute;left:-23px;top:10px;width:10px;height:10px;background:#2563eb;border-radius:50%}
#payreg-v23623 .pr-timeline-item small{display:block;color:var(--sub,#64748b)}
#payreg-v23623 .pr-timeline-comment{white-space:pre-wrap;margin-top:5px}
#payreg-v23623 .pr-transport-carriers{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(255px,100%),1fr));gap:10px}
#payreg-v23623 .pr-transport-carrier{border:1px solid var(--border,#e2e8f0);border-radius:10px;padding:12px;min-width:0}
#payreg-v23623 .pr-transport-carrier h3{margin:0 0 7px;font-size:15px;overflow-wrap:anywhere}
#payreg-v23623 .pr-transport-carrier dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0 0}
#payreg-v23623 .pr-transport-carrier dt{font-size:12px;color:var(--sub,#526176)}
#payreg-v23623 .pr-transport-carrier dd{margin:4px 0 0;font-weight:650;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
#payreg-v23623 [data-transport-form]{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}
#payreg-v23623 [data-transport-form] label{display:grid;gap:4px;min-width:0}
#payreg-v23623 [data-transport-form] label:first-child,#payreg-v23623 [data-transport-form] label:nth-child(3),#payreg-v23623 [data-transport-form] label:last-of-type{grid-column:1/-1}
#payreg-v23623 [data-transport-form] :is(input,textarea){min-width:0;width:100%;font-size:16px}
@media(max-width:550px){#payreg-v23623 [data-transport-form]{grid-template-columns:minmax(0,1fr)}}
@media(max-width:600px){#payreg-v23623 .pr-history-sheet{width:100vw;padding:15px}#payreg-v23623 .pr-history-facts{grid-template-columns:1fr}#payreg-v23623 .pr-section>summary:after{content:''}}
`;document.head.appendChild(s)}
function ensureDom(){
 ensureCss();
 if(!escapeWired){document.addEventListener('keydown',e=>{if(e.key==='Escape')closeHistory()});escapeWired=true}
 let nav=$('nav-payment-registry');
 if(!nav){nav=document.createElement('button');nav.className='nav-item';nav.id='nav-payment-registry';nav.style.display='none';nav.innerHTML='<span class="icon">💳</span> Безналичные оплаты';nav.onclick=()=>{try{goPage('payment-registry','Безналичные оплаты')}catch(_){}setTimeout(()=>open(),0)};const anchor=$('nav-budgets')||$('nav-payments')||$('nav-debt')||$('nav-control');anchor?.insertAdjacentElement('afterend',nav)}
 const bottom=document.querySelector('.bottom-nav');
 if(bottom&&!$('bn-payment-registry')){const b=document.createElement('button');b.className='bn-item';b.id='bn-payment-registry';b.style.display='none';b.innerHTML='<span class="bn-icon">💳</span><span>Безнал</span>';b.onclick=()=>{$('nav-payment-registry')?.click()};bottom.append(b);}
 const bn=$('bn-payment-registry');if(bn)bn.style.display=localEmail()==='krishtal_na@resanta.ru'||localRole()==='payment_executor'?'flex':'none';
 let page=$('page-payment-registry');
 if(!page){page=document.createElement('div');page.className='page';page.id='page-payment-registry';page.innerHTML='<div id="payreg-v23623"><div class="page-title">💳 Безналичные оплаты</div><div class="card">Загрузка…</div></div>';($('main-content')||document.querySelector('.main'))?.appendChild(page)}
}
function statusName(s){return ({draft:'Черновик',submitted:'Ждёт Паюшина',approved:'К оплате',paid:'Оплачено',rejected:'Отклонено',imported:'Перенесено из Excel'})[s]||s}
function statusClass(s){return 'st-'+s}
function kpi(label,val,sub='',cls=''){return `<div class="pr-kpi"><small>${esc(label)}</small><b class="${cls}">${val}</b>${sub?`<div class="sub">${sub}</div>`:''}</div>`}
function paymentTabs(){return ctx?.can_pay?[['approved','К оплате'],['paid','Оплачено'],['','Все']]:[['','Все'],['submitted','Ждут Паюшина'],['approved','К оплате'],['paid','Оплачено'],['imported','Перенесено'],['rejected','Отклонено'],['draft','Черновики']]}
function getContext(){
 if(ctx)return Promise.resolve(ctx);
 if(contextFlight)return contextFlight;
 const id=actor;
 const request=readRpc('payment_registry_context_v1').then(data=>{
  if(actor!==id||actorKey()!==id)return null;
  if(!ctx){ctx=data;if(ctx?.can_pay)status='approved';}
  return ctx;
 });
 contextFlight=request;
 return request.finally(()=>{if(contextFlight===request)contextFlight=null});
}
// The bootstrap combines payment_registry_dashboard_v2, payment_registry_list_v2 and context under one read.
function loadBootstrap(p){return readRpc('payment_registry_bootstrap_v1',p);}
function loadRows(){if(actionOnly)return readRpc('crm_payment_action_list_v1',{p_offset:actionOffset});return readRpc('payment_registry_list_v2',{p_month:month,p_status:status||null,p_search:search,p_expense_type:expenseType||null,p_limit:500,p_offset:0});}
function dateTimeRu(value){if(!value)return'—';const d=new Date(value);return isNaN(d.getTime())?'—':d.toLocaleString('ru-RU',{timeZone:'Europe/Minsk',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function paymentHelp(d){
 const label='Согласование и оплата';
 const text='<p>Офис-менеджер загружает счёт, Паюшин согласовывает или отклоняет, Нестеров отмечает проведённую оплату.</p>'+
  '<p>Оплачено · <b>'+money(d.paid_amount)+'</b> · '+n(d.paid_count)+' платежей</p>'+
  '<p>Дата и ответственный доступны в истории платежа.</p>';
 return window.crmWorkspaceHelp?.(label,text,{floating:true,question:true})||
  '<details class="crm-workspace-help"><summary aria-label="'+label+'">?</summary><div class="crm-workspace-help-body">'+text+'</div></details>';
}
function historyStatus(s){return statusName(String(s||''))}
function historyView(result){
 const p=result?.payment||{},audit=Array.isArray(result?.events)?result.events:[],files=Array.isArray(result?.files)?result.files:[];
 const entries=[];
 const add=(at,label,actor,comment,rank)=>{if(at)entries.push({at,label,actor,comment,rank})};
 if(p.source_type==='imported'||p.status==='imported'){
  add(p.created_at,'Историческая запись из Excel',p.created_by_email||'Импорт',p.source_sheet?'Лист: '+p.source_sheet:'',0);
 }else{
  add(p.created_at,'Платёж создан',p.created_by_email,p.creator_comment,0);
  add(p.submitted_at,'Отправлен на согласование',p.created_by_email,'',1);
  if(p.approved_at)add(p.approved_at,p.status==='rejected'?'Отклонён':'Согласован Паюшиным',p.approved_by_email,p.approval_comment,2);
 }
 if(p.paid_at&&!audit.some(x=>x.action==='mark_paid'))add(p.paid_at,'Отмечен оплаченным',p.paid_by_email,p.payment_comment,3);
 for(const a of audit)add(a.created_at,a.action==='mark_paid'?'Отмечен оплаченным':a.action||'Изменение',a.actor_email,
  [a.old_status&&a.new_status?historyStatus(a.old_status)+' → '+historyStatus(a.new_status):'',a.comment||''].filter(Boolean).join(' · '),4);
 for(const f of files)add(f.created_at,'Приложен документ: '+(f.original_name||'Без названия'),f.uploaded_by_email,'',5);
 entries.sort((a,b)=>String(a.at).localeCompare(String(b.at))||a.rank-b.rank);
 const timeline=entries.length?entries.map(x=>'<div class="pr-timeline-item"><b>'+esc(x.label)+'</b><small>'+esc(dateTimeRu(x.at))+' · '+esc(x.actor||'Не указан')+'</small>'+
  (x.comment?'<div class="pr-timeline-comment">'+esc(x.comment)+'</div>':'')+'</div>').join(''):'<div class="pr-muted">Событий истории пока нет.</div>';
 return '<div class="pr-history-head"><div><h2 style="margin:0 0 4px;font-size:21px">'+esc(p.description||'История платежа')+'</h2><span class="pr-status '+esc(statusClass(p.status))+'">'+esc(historyStatus(p.status))+'</span></div><button type="button" class="pr-btn" data-history-close>✕ Закрыть</button></div>'+
  '<div class="pr-history-facts"><div><small>Сумма</small><b>'+money(p.amount,p.currency||'BYN')+'</b></div><div><small>Дата документа / срок</small><b>'+esc(dateRu(p.document_date))+' / '+esc(dateRu(p.due_date))+'</b></div></div>'+
  '<h3 style="font-size:15px;margin:18px 0 10px">История действий</h3><div class="pr-timeline">'+timeline+'</div>'+
  '<h3 style="font-size:15px;margin:18px 0 10px">Документы · '+files.length+'</h3>'+
  (files.length?'<div class="pr-files">'+files.map(f=>'<button type="button" class="pr-file" data-file="'+esc(f.storage_path)+'">📎 '+esc(f.original_name)+' · '+esc(dateTimeRu(f.created_at))+'</button>').join('')+'</div>':'<p class="pr-muted">Документы не приложены.</p>');
}
function closeHistory(){historyRequest++;const overlay=$('pr-history-overlay');if(overlay){overlay.hidden=true;overlay.innerHTML=''}}
const transportEligible=row=>ctx?.can_confirm_transport&&row.expense_type==='transport'&&String(row.currency).toUpperCase()==='BYN'&&
 ['submitted','approved','paid'].includes(row.status);
const transportPercent=value=>value==null?'—':Number(value).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+'%';
const transportMark=row=>transportPercent(row.percent)+(row.over_limit?' · выше нормы 2,5%':'');

async function loadTransportSummary(details){
 const owner=actor,period=month,body=details.querySelector('[data-pr-transport-summary]');
 if(body.dataset.loaded==='yes'||body.getAttribute('aria-busy')==='true')return;
 body.setAttribute('aria-busy','true');body.textContent='Загружаю сверенные рейсы…';
 try{
  const data=await readRpc('payment_transport_month_v1',{p_month:period});
  if(!details.isConnected||actorKey()!==owner||month!==period)return;
  const carriers=Array.isArray(data?.carriers)?data.carriers:[];
  body.innerHTML='<p class="pr-muted">По согласованным и оплаченным актам за месяц реестра. Доля = расходы ÷ отгрузки 1С. Каждый рейс считается один раз.</p>'+
   (carriers.length?'<div class="pr-transport-carriers">'+carriers.map(c=>
    '<article class="pr-transport-carrier"><h3>'+esc(c.carrier)+'</h3><div>Доля расхода <strong class="'+(c.over_limit?'pr-warn':'')+'">'+
    esc(transportMark(c))+'</strong></div><dl><div><dt>Расход</dt><dd>'+money(c.amount,'BYN')+'</dd></div>'+
    '<div><dt>Отгрузки 1С</dt><dd>'+money(c.shipment_byn,'BYN')+'</dd></div><div><dt>Рейсы</dt><dd>'+n(c.trips)+'</dd></div></dl></article>'
   ).join('')+'</div>':
    '<p>По выбранному месяцу сверенных рейсов пока нет.</p>')+
   (n(data?.unlinked)?'<p class="pr-muted">Актов без сверки с отгрузкой · '+n(data.unlinked)+'</p>':'');
  body.dataset.loaded='yes';
 }catch(_){if(details.isConnected)body.textContent='Не удалось загрузить транспортные расходы. Закройте и откройте сводку для повторной попытки.';}
 finally{body.removeAttribute('aria-busy');}
}

async function loadTransportRows(body,rows,current){
 if(!ctx?.can_confirm_transport)return;
 const ids=rows.filter(transportEligible).map(row=>row.id);
 if(!ids.length)return;
 try{
  const data=await readRpc('payment_transport_month_v1',{p_month:month,p_payments:ids});
  if(!current())return;
  const checks=new Map((data.rows||[]).map(row=>[row.payment_id,row]));
  for(const button of body.querySelectorAll('[data-transport-check]')){
   const check=checks.get(button.dataset.transportCheck);
   if(check?.shipment_byn!=null){button.textContent=transportMark(check);button.classList.toggle('pr-warn',check.over_limit===true);}
  }
 }catch(_){/* Payment actions remain available when optional evidence cannot load. */}
}

async function openTransport(id){
 if(!ctx?.can_confirm_transport||!id)return;
 const overlay=$('pr-history-overlay'),owner=actor,period=month,token=++historyRequest;
 if(!overlay)return;
 const current=()=>!overlay.hidden&&overlay.isConnected&&token===historyRequest&&actorKey()===owner;
 const show=html=>{
  overlay.hidden=false;
  overlay.innerHTML='<section class="pr-history-sheet" role="dialog" aria-modal="true" aria-labelledby="pr-transport-title">'+
    '<div class="pr-history-head"><h2 id="pr-transport-title">Расходы по рейсу</h2><button type="button" class="pr-btn" data-history-close>Закрыть</button></div>'+html+'</section>';
  overlay.querySelector('[data-history-close]').onclick=closeHistory;
  overlay.querySelector('[data-history-close]').focus({preventScroll:true});
  overlay.onclick=e=>{if(e.target===overlay)closeHistory()};
 };
 show('<p role="status">Загружаю сверку…</p>');
 try{
  const data=await readRpc('payment_transport_month_v1',{p_month:period,p_payments:[id]});
  if(!current())return;
  const check=data?.rows?.find(row=>row.payment_id===id);
  if(!check){show('<p>Этот платёж сейчас недоступен для сверки.</p>');return;}
  show('<p>Расход по акту <b>'+money(check.amount,'BYN')+'</b> · Норма 2,5%</p>'+
   (check.confirmed_at?'<p class="pr-muted">Сверено '+esc(dateTimeRu(check.confirmed_at))+' · '+esc(check.confirmed_by||'Руководитель')+'</p>':'')+
   '<form data-transport-form class="pr-form">'+
    '<label>Перевозчик<input name="carrier" required minlength="2" maxlength="160" value="'+esc(check.carrier||'')+'"></label>'+
    '<label>Дата отгрузки<input name="day" type="date" required value="'+esc(check.shipment_day||'')+'"></label>'+
    '<label>Номер документа или ведомости 1С<input name="reference" required minlength="3" maxlength="160" value="'+esc(check.reference||'')+'"></label>'+
    '<label>Сумма отгрузки по документу, BYN<input name="amount" type="number" step="0.01" min="0.01" inputmode="decimal" required value="'+esc(check.shipment_byn??'')+'"></label>'+
    '<label>'+(check.previous?'Причина изменения':'Комментарий')+'<textarea name="note" '+(check.previous?'required minlength="5" ':'')+'maxlength="1000" rows="2"></textarea></label>'+
    '<p data-transport-ratio aria-live="polite"></p><button class="pr-btn primary" type="submit">Подтвердить по документу 1С</button></form>'+
    '<p data-transport-message role="status"></p>');
  const form=overlay.querySelector('[data-transport-form]'),message=overlay.querySelector('[data-transport-message]');
  const submit=form.querySelector('button'),ratio=form.querySelector('[data-transport-ratio]');
  const field=name=>form.elements.namedItem(name).value.trim();
  const preview=()=>{
   const base=Number(field('amount'));
   ratio.textContent=base>0?'Доля расхода · '+transportMark({percent:Number(check.amount)*100/base,over_limit:Number(check.amount)*100>base*2.5}):'Доля появится после ввода суммы отгрузки.';
  };
  let signature='',requestId='';
  form.addEventListener('input',preview);preview();
  form.onsubmit=async event=>{
   event.preventDefault();
   if(submit.disabled||!current())return;
   const params={p_payment:id,p_shipment_day:field('day'),p_reference:field('reference'),p_carrier:field('carrier'),
    p_shipment_byn:Number(field('amount')),p_note:field('note'),p_previous:check.previous||null,p_evidence_version:check.evidence_id||null};
   const next=JSON.stringify(params);
   if(signature!==next){signature=next;requestId=crypto.randomUUID();}
   submit.disabled=true;message.textContent='Сохраняю сверку…';
   try{
    await rpc('payment_transport_confirm_v1',{...params,p_request:requestId});
    if(current()){closeHistory();paymentNotice='Сверка рейса сохранена.';void open(true);}
   }catch(error){
    if(!current())return;
    const text=String(error?.message||'');
    message.textContent=/TRANSPORT_(CHANGED|EVIDENCE_CONFLICT)/.test(text)?
     'У этого документа уже есть другая сверка. Откройте платёж заново и проверьте дату, документ и сумму.':
     'Не удалось сохранить сверку. Проверьте сумму, дату и документ.';
   }finally{submit.disabled=false;}
  };
 }catch(_){if(current())show('<p>Не удалось загрузить сверку. Откройте платёж повторно.</p>');}
}
async function openHistory(id){
 if(!ctx?.can_view||!id)return;
 const overlay=$('pr-history-overlay');if(!overlay)return;
 const request=++historyRequest;
 overlay.hidden=false;overlay.innerHTML='<div class="pr-history-sheet" role="dialog" aria-modal="true" aria-label="История платежа"><div class="pr-history-head"><h2>История платежа</h2><button type="button" class="pr-btn" data-history-close>✕ Закрыть</button></div><div class="pr-empty">Загружаю подтверждённую историю…</div></div>';
 overlay.querySelector('[data-history-close]').onclick=closeHistory;
 overlay.onclick=e=>{if(e.target===overlay)closeHistory()};
 try{
  const data=await readRpc('payment_registry_history_v1',{p_id:id});
  if(overlay.hidden||request!==historyRequest||!overlay.isConnected||actorKey()!==actor)return;
  overlay.innerHTML='<div class="pr-history-sheet" role="dialog" aria-modal="true" aria-label="История платежа">'+historyView(data)+'</div>';
  overlay.querySelector('[data-history-close]').onclick=closeHistory;
  overlay.querySelectorAll('[data-file]').forEach(b=>b.onclick=()=>openFile(b.dataset.file));
 }catch(e){
  if(overlay.hidden||request!==historyRequest)return;
  overlay.innerHTML='<div class="pr-history-sheet" role="dialog" aria-modal="true" aria-label="История платежа"><button type="button" class="pr-btn" data-history-close>✕ Закрыть</button><p class="pr-bad">Не удалось получить историю: '+esc(e?.message||e)+'</p></div>';
  overlay.querySelector('[data-history-close]').onclick=closeHistory;
 }
}
function renderShell(initialRows){
 const d=dash||{};const root=$('payreg-v23623');
 root.innerHTML=`<div class="pr-head"><div><div class="crm-workspace-heading"><div class="page-title">Безналичная оплата</div>${paymentHelp(d)}</div></div><div class="pr-month" ${actionOnly?'hidden':''}><div><label for="pr-month">Месяц</label><input id="pr-month" type="month" value="${esc(String(month).slice(0,7))}"></div><div><label for="pr-expense-filter">Статья расходов</label><select id="pr-expense-filter">${expenseOptions(expenseType,true)}</select></div><div><label for="pr-status-filter">Статус</label><select id="pr-status-filter">${paymentTabs().map(([value,label])=>`<option value="${value}" ${status===value?'selected':''}>${label}</option>`).join('')}</select></div><button class="pr-btn" id="pr-refresh">Обновить</button></div></div>
 ${ctx?.can_approve||ctx?.can_pay||ctx?.can_create?'<div class="pr-tools"><button type="button" class="pr-btn" id="pr-action-mode" aria-pressed="'+actionOnly+'">'+(actionOnly?'Показать платежи по месяцу':'Требуют моего действия')+'</button></div>':''}
 <div class="pr-kpis" ${actionOnly?'hidden':''}>${kpi(expenseType?'Всего · '+(d.expense_label||expenseLabel(expenseType)):'Всего в реестре',money(d.total_amount),`${d.total_count||0} платежей`)}${kpi('Ждёт решения Паюшина',money(d.submitted_amount),`${d.submitted_count||0} платежей`,'pr-warn')}${kpi('К оплате Нестерову',money(d.approved_amount),`${d.approved_count||0} платежей${n(d.carryover_approved_count)?' · перенос: '+d.carryover_approved_count:''}`,'pr-blue')}</div>
 <div id="pr-feedback" role="status">${esc(paymentNotice)}</div>
 ${actionOnly?'':articleSummaryHtml(d)+recipientsHtml(d)}
 ${!actionOnly&&ctx?.can_confirm_transport&&(!expenseType||expenseType==='transport')?'<details id="pr-transport-summary" class="pr-section"><summary>Транспортные расходы по перевозчикам</summary><div class="pr-section-content" data-pr-transport-summary role="status"></div></details>':''}
 ${!actionOnly&&ctx?.can_create?createForm():''}<details id="pr-rows-toggle" class="pr-section" ${actionOnly?'open':registryExpanded===null?(ctx?.can_create||ctx?.can_pay||localEmail()==='krishtal_na@resanta.ru'||n(d.submitted_count)>0?'open':''):registryExpanded?'open':''}><summary id="pr-rows-title">${actionOnly?'Требуют моего действия':'Платежи и история · '+n(d.total_count)+' записей'}</summary><div class="pr-section-content"><div class="pr-tools" ${actionOnly?'hidden':''}><input id="pr-search" placeholder="Поиск по назначению / поставщику / статье / участнику" value="${esc(search)}"><button class="pr-btn" id="pr-find">Найти</button></div><div id="pr-body"><div class="card">Загрузка списка…</div></div></div></details><div id="pr-history-overlay" class="pr-history-overlay" hidden></div>`;
 const transport=$('pr-transport-summary');
 if(transport)transport.ontoggle=()=>{if(transport.open)void loadTransportSummary(transport);};
 $('pr-rows-toggle').ontoggle=e=>{if(e.currentTarget.isConnected)registryExpanded=e.currentTarget.open};
 $('pr-month').onchange=()=>{monthChosen=!!$('pr-month').value;month=monthChosen?$('pr-month').value+'-01':currentMonth();open(true)};$('pr-expense-filter').onchange=()=>setExpenseType($('pr-expense-filter').value);$('pr-refresh').onclick=()=>open(true);if($('pr-summary-toggle'))$('pr-summary-toggle').onclick=()=>{showArticleSummary=!showArticleSummary;renderShell()};root.querySelectorAll('[data-expense]').forEach(b=>b.onclick=()=>setExpenseType(b.dataset.expense));$('pr-find').onclick=()=>{search=$('pr-search').value.trim();renderRows()};$('pr-search').onkeydown=e=>{if(e.key==='Enter')$('pr-find').click()};$('pr-status-filter').onchange=()=>{
  status=$('pr-status-filter').value;
  $('pr-rows-toggle').open=true;
  renderRows();
 };
 if($('pr-action-mode'))$('pr-action-mode').onclick=()=>{actionOnly=!actionOnly;actionOffset=0;registryExpanded=true;void open(true);};
 if(ctx?.can_create&&!actionOnly){$('pr-create-submit').onclick=createAndSubmit;$('pr-create-draft').onclick=()=>createPayment(false)}
 renderRows(initialRows);
}
function createForm(){return `<div class="pr-create"><h3>➕ Новый платёж</h3><div class="pr-form"><div><label>СТАТЬЯ РАСХОДОВ</label><select id="pr-expense-type"><option value="">— выберите —</option>${expenseOptions('',false)}</select></div><div><label>ТИП ПЛАТЕЖА</label><select id="pr-cat"><option value="other">Прочий</option><option value="drivers">Водитель / перевозчик</option></select></div><div><label>ДАТА ДОКУМЕНТА</label><input id="pr-doc-date" type="date"></div><div><label>СРОК ОПЛАТЫ</label><input id="pr-due-date" type="date"></div><div class="pr-span2"><label>ПОЛУЧАТЕЛЬ / НАЗНАЧЕНИЕ</label><input id="pr-desc" placeholder="Например: ИП Шамшуро / ООО Гранд-Сервис"></div><div><label>СУММА, BYN</label><input id="pr-amount" type="number" min="0.01" step="0.01"></div><div class="pr-span2"><label>КОММЕНТАРИЙ ОМ</label><textarea id="pr-comment" placeholder="За что оплачиваем / номер счёта / пояснение"></textarea></div><div class="pr-span2"><label>СЧЁТ / ДОКУМЕНТЫ</label><input id="pr-files" type="file" multiple></div></div><div class="pr-actions"><button class="pr-btn" id="pr-create-draft">Сохранить черновик</button><button class="pr-btn primary" id="pr-create-submit">Отправить Паюшину</button></div></div>`}
function safeExt(name){const m=String(name||'').toLowerCase().match(/\.([a-z0-9]{1,8})$/);return m?'.'+m[1]:''}
async function uploadFiles(paymentId,files){const d=dbx();for(const file of files){const path=`${paymentId}/${Date.now()}_${crypto.randomUUID().replace(/-/g,'')}${safeExt(file.name)}`;const {error}=await d.storage.from('payment-invoices').upload(path,file,{upsert:false,contentType:file.type||undefined});if(error)throw error;await rpc('payment_registry_attach_file_v1',{p_payment_id:paymentId,p_storage_path:path,p_original_name:file.name,p_mime_type:file.type||null,p_size_bytes:file.size||null})}}
async function createPayment(submit){const desc=$('pr-desc').value.trim(),amount=n($('pr-amount').value),et=$('pr-expense-type').value;if(!et){alert('Выберите статью расходов');$('pr-expense-type').focus();return null}if(!desc||amount<=0){alert('Укажите получателя / назначение и сумму');return null}const files=[...($('pr-files').files||[])];const btn=submit?$('pr-create-submit'):$('pr-create-draft');btn.disabled=true;try{const r=await rpc('payment_registry_create_v2',{p_category:$('pr-cat').value,p_expense_type:et,p_description:desc,p_amount:amount,p_currency:'BYN',p_document_date:$('pr-doc-date').value||null,p_due_date:$('pr-due-date').value||null,p_comment:$('pr-comment').value.trim()||null,p_month:month});if(files.length)await uploadFiles(r.id,files);if(submit){await rpc('payment_registry_submit_v1',{p_id:r.id});notifyActions();}await open(true);return r.id}catch(e){alert('Не удалось сохранить платёж: '+(e?.message||e));return null}finally{btn.disabled=false}}
function createAndSubmit(){return createPayment(true)}
async function openFile(path){try{const d=dbx();const {data,error}=await d.storage.from('payment-invoices').createSignedUrl(path,300);if(error)throw error;window.open(data.signedUrl,'_blank','noopener')}catch(e){alert('Не удалось открыть документ: '+(e?.message||e))}}
async function decide(id,approve){let comment='';if(!approve){comment=prompt('Причина отклонения:')||'';if(!comment.trim())return}else comment=prompt('Комментарий к согласованию (необязательно):')||'';try{await rpc('payment_registry_decide_v1',{p_id:id,p_approve:approve,p_comment:comment||null});notifyActions();await open(true)}catch(e){alert('Не удалось обработать заявку: '+(e?.message||e))}}
async function submitDraft(id){try{await rpc('payment_registry_submit_v1',{p_id:id});notifyActions();await open(true)}catch(e){alert('Не удалось отправить заявку: '+(e?.message||e))}}
function markPaid(id){
 if(!ctx?.can_pay||!id||pendingPayment)return;
 const overlay=$('pr-history-overlay');if(!overlay)return;
 const scope=actor;
 historyRequest++;overlay.hidden=false;
 overlay.innerHTML='<div class="pr-history-sheet" role="dialog" aria-modal="true" aria-label="Подтверждение оплаты">'+
  '<div class="pr-history-head"><h2>Подтвердить оплату</h2><button type="button" class="pr-btn" data-history-close>✕ Закрыть</button></div>'+
  '<p>Подтвердите только уже оплаченный счёт.</p><label for="pr-paid-comment">Комментарий или номер платёжного поручения</label>'+
  '<input id="pr-paid-comment" maxlength="500" style="display:block;width:100%;padding:8px;margin:6px 0 12px">'+
  '<button class="pr-btn good" type="button" id="pr-confirm-paid">Подтвердить оплату</button></div>';
 overlay.querySelector('[data-history-close]').onclick=closeHistory;
 overlay.onclick=e=>{if(e.target===overlay)closeHistory()};
 const button=$('pr-confirm-paid');
 button.onclick=async()=>{
  if(pendingPayment||actorKey()!==scope)return;
  const comment=$('pr-paid-comment').value.trim();
  pendingPayment={id,scope};button.disabled=true;
  try{
   const result=await boundedRpc('payment_registry_mark_paid_v1',{p_id:id,p_comment:comment||null});
   if(!result?.ok||result.status!=='paid')throw new Error('Сервер не подтвердил отметку');
   if(actorKey()!==scope)return;
   notifyActions();
   paymentNotice='Оплата отмечена. Счёт доступен по фильтру «Оплачено».';
   document.querySelector('#pr-body [data-paid="'+CSS.escape(id)+'"]')?.closest('tr')?.remove();
  }catch(e){
   if(actorKey()!==scope)return;
   paymentNotice='Не удалось подтвердить отметку оплаты. Проверяем статус в очереди.';
  }finally{
   if(pendingPayment?.scope===scope)pendingPayment=null;
  }
  if(actorKey()!==scope)return;
  closeHistory();
  const feedback=$('pr-feedback');if(feedback)feedback.textContent=paymentNotice;
  await open(true);
 };
}
async function renderRows(initialRows){
 const body=$('pr-body');
 if(!body)return;
 const request=++rowsRequest;
 const current=()=>request===rowsRequest&&body.isConnected&&actorKey()===actor;
 const key=JSON.stringify([month,status,search,expenseType,actionOnly,actionOffset]);
 const keep=body.dataset.loadedKey===key;
 if(!keep)body.innerHTML='<div class="card">Загрузка списка…</div>';
 else body.querySelector('[data-pr-rows-error]')?.remove();
 try{
  const data=initialRows??await loadRows();
  if(!current())return;
  if(!Array.isArray(data?.rows))throw Error('Сервер не подтвердил список платежей');
  const rows=data.rows;body.dataset.loadedKey=key;loadFailed=false;
  if(actionOnly){
   const title=$('pr-rows-title');
   if(title)title.textContent='Требуют моего действия · '+n(data.total);
   if(!rows.length&&actionOffset>0){actionOffset=Math.max(0,actionOffset-30);return renderRows();}
  }
  if(!rows.length){
   body.innerHTML='<div class="pr-table-wrap"><div class="pr-empty">'+
     (actionOnly?'Нет платежей, которые требуют вашего действия.':'По выбранному фильтру платежей нет.')+'</div></div>';
   return;
  }
  body.innerHTML=`<div class="pr-table-wrap"><table class="pr-table"><thead><tr><th>Статус / действие</th><th>Дата / срок</th><th>Получатель / статья</th><th>Сумма</th><th>Срок оплаты</th><th>Документы</th><th>История</th><th>Действие</th></tr></thead><tbody>${rows.map(rowHtml).join('')}</tbody></table></div>`;
  body.querySelectorAll('[data-file]').forEach(b=>b.onclick=()=>openFile(b.dataset.file));
  body.querySelectorAll('[data-expense]').forEach(b=>b.onclick=()=>setExpenseType(b.dataset.expense));
  body.querySelectorAll('[data-approve]').forEach(b=>b.onclick=()=>decide(b.dataset.approve,true));
  body.querySelectorAll('[data-reject]').forEach(b=>b.onclick=()=>decide(b.dataset.reject,false));
  body.querySelectorAll('[data-submit]').forEach(b=>b.onclick=()=>submitDraft(b.dataset.submit));
  body.querySelectorAll('[data-paid]').forEach(b=>b.onclick=()=>markPaid(b.dataset.paid));
  body.querySelectorAll('[data-history]').forEach(b=>b.onclick=()=>openHistory(b.dataset.history));
  body.querySelectorAll('[data-transport-check]').forEach(b=>b.onclick=()=>openTransport(b.dataset.transportCheck));
  void loadTransportRows(body,rows,current);
  if(actionOnly&&n(data.total)>30){
   const pager=document.createElement('div');pager.className='pr-tools';
   for(const [caption,show,step] of [['Назад',actionOffset>0,-30],['Далее',actionOffset+30<n(data.total),30]]){
    if(!show)continue;
    const control=document.createElement('button');control.type='button';control.className='pr-btn';control.textContent=caption;
    control.onclick=()=>{actionOffset+=step;void renderRows();};pager.append(control);
   }
   body.append(pager);
  }
 }catch(e){if(current()){loadFailed=true;if(!keep)body.replaceChildren();const notice=document.createElement('div');notice.className='card';notice.dataset.prRowsError='1';notice.setAttribute('role','status');notice.textContent='Не удалось обновить список. '+String(e.message||e)+(keep?' Показаны последние загруженные данные. ':' ');const retry=document.createElement('button');retry.type='button';retry.className='pr-btn';retry.textContent='Повторить';retry.onclick=()=>void renderRows();notice.append(retry);body.prepend(notice);}}
}
function rowHtml(r){const cat=r.category==='drivers'?'🚚 Водитель / перевозчик':'🧾 Прочий платёж';const carry=r.is_carryover?`<div class="pr-carry">↪ не оплачен · перенос с ${esc(monthLabel(r.month))}</div>`:'';const files=Array.isArray(r.files)?r.files:[];const fileHtml=files.length?`<div class="pr-files">${files.map(f=>`<button class="pr-file" data-file="${esc(f.storage_path)}">📎 ${esc(f.original_name)}</button>`).join('')}</div>`:'<span class="pr-muted">нет документов</span>';let action='—';if(ctx?.can_approve&&r.status==='submitted')action=`<button class="pr-btn good" data-approve="${r.id}">✓ Согласовать</button> <button class="pr-btn bad" data-reject="${r.id}">✕ Отклонить</button>`;else if(ctx?.can_pay&&r.status==='approved')action=`<button class="pr-btn good" data-paid="${r.id}">✓ Оплачено</button>`;else if(ctx?.can_create&&r.status==='draft')action=`<button class="pr-btn primary" data-submit="${r.id}">Отправить Паюшину</button>`;let history=`<button type="button" class="pr-history-btn" data-history="${esc(r.id)}">🕘 История</button><div class="pr-muted" style="margin-top:5px">${esc(statusName(r.status))}</div>`;const label=r.expense_label||expenseLabel(r.expense_type);const comment=safe(r.creator_comment).trim();const duplicate=comment.toLowerCase()===safe(label).toLowerCase();return `<tr><td><span class="pr-status ${statusClass(r.status)}">${esc(statusName(r.status))}</span>${carry}${action&&action!=='—'?`<div class="pr-inline-action">${action}</div>`:''}</td><td>${dateRu(r.document_date)}<div class="pr-muted">${cat}</div><div class="pr-muted" style="margin-top:4px">Срок: ${dateRu(r.due_date)}</div></td><td><b>${esc(r.description)}</b><div style="margin-top:3px"><button class="pr-article-link" data-expense="${esc(r.expense_type||'other')}">${esc(label)}</button></div>${comment&&!duplicate?`<div class="pr-muted" style="margin-top:3px">${esc(comment)}</div>`:''}</td><td><b>${money(r.amount,r.currency)}</b>${transportEligible(r)?`<div><button type="button" class="pr-btn" data-transport-check="${esc(r.id)}">Сверить рейс</button></div>`:''}</td><td>${dateRu(r.due_date)}</td><td>${fileHtml}</td><td>${history}</td><td>${action}</td></tr>`}
function showLoadingError(message){
 const root=$('payreg-v23623');if(!root)return;
 const retry=' <button type="button" class="pr-btn" id="pr-retry">Повторить</button>';
 const feedback=$('pr-feedback');
 if(feedback)feedback.innerHTML=esc(message)+retry;
 else root.innerHTML='<div class="page-title">💳 Безналичные оплаты</div><div class="card" role="status">'+esc(message)+retry+'</div>';
 $('pr-retry').onclick=()=>open(true);
}
function open(force=false){
 ensureDom();
 const scope=syncActor();
 if(!scope||!localMaybeAllowed()){
  const nav=$('nav-payment-registry');if(nav)nav.style.display='none';const bn=$('bn-payment-registry');if(bn)bn.style.display='none';
  return Promise.resolve(false);
 }
 if(flight&&!force)return flight;
 if(pendingPayment)return Promise.resolve(false);
 const nav=$('nav-payment-registry');
 if(nav)nav.style.display='flex';
 const request=++dashRequest;
 const current=()=>request===dashRequest&&actorKey()===scope;
 const root=$('payreg-v23623');
 if(root&&!root.firstElementChild)root.innerHTML='<div class="page-title">💳 Безналичные оплаты</div><div class="card" role="status">Загружаю реестр…</div>';
 const started=(async()=>{
  try{
   let prepared;
   if(actionOnly){const access=await getContext();if(!current())return false;prepared={context:access,dashboard:dash||{},status};}
   else {
    const params={p_month:month,p_status:ctx?status:null,p_search:search,p_expense_type:expenseType||null};
    const initial=!ctx;
    prepared=await loadBootstrap(params);if(!current())return false;
    if(initial)status=String(prepared?.status||'');
    if(params.p_search!==search||params.p_month!==month||params.p_expense_type!==(expenseType||null)||status!==String(prepared?.status||''))delete prepared.list;
   }
   if(!prepared?.context?.can_view){ctx=null;dash=null;root?.replaceChildren();const bn=$('bn-payment-registry');if(bn)bn.style.display='none';showLoadingError('Нет доступа к реестру оплат.');return false}
   if(!prepared.dashboard||(!actionOnly&&prepared.list&&!Array.isArray(prepared.list.rows)))throw Error('Сервер не подтвердил данные реестра');
   ctx=prepared.context;dash=prepared.dashboard;lastRefresh=Date.now();loadFailed=false;renderShell(prepared.list);return true;
  }catch(e){
   if(current()){loadFailed=true;showLoadingError('Не удалось обновить реестр. '+(e?.message||e)+(dash?' Показаны последние загруженные данные.':''));}
   return false;
  }
 })();
 flight=started;
 return started.finally(()=>{if(flight===started)flight=null});
}
function install(){
 ensureDom();if(!syncActor()||!localMaybeAllowed()){if($('nav-payment-registry'))$('nav-payment-registry').style.display='none';return;}
 if($('page-payment-registry')?.classList.contains('active')){if(!dash)open();return}
 if(localRole()==='payment_executor')return;
 getContext().then(access=>{if(access&&$('nav-payment-registry'))$('nav-payment-registry').style.display=access.can_view?'flex':'none';if(access&&!access.can_view&&$('bn-payment-registry'))$('bn-payment-registry').style.display='none'}).catch(()=>{});
}
function refreshOnReturn(){
 if(!localMaybeAllowed()||!$('page-payment-registry')?.classList.contains('active')||
    (ctx?.can_create&&$('pr-desc')?.value.trim())||
    $('pr-history-overlay')?.hidden===false||(!loadFailed&&(localRole()!=='payment_executor'||Date.now()-lastRefresh<15000)))return;
 if(!monthChosen)month=currentMonth();
 open();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
[500,1200,2500].forEach(ms=>setTimeout(install,ms));
window.addEventListener('pageshow',refreshOnReturn);
window.addEventListener('focus',refreshOnReturn);
window.addEventListener('online',refreshOnReturn);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refreshOnReturn()});
function openActions(){
 ensureDom();syncActor();actionOnly=true;actionOffset=0;registryExpanded=true;expenseType='';search='';
 goPage('payment-registry','Безналичные оплаты');return open(true);
}
window.RESANTA_PAYMENT_REGISTRY_V23623=Object.freeze({version:V,prepare:ensureDom,open,openActions,historyRPC:'payment_registry_history_v1',unifiedDashboard:true,lazy:true,noPolling:true,noMutationObserver:true,workflow:'OM->Payushin approval->Nesterov payment',payushinOnlyApproval:true,nesterovOnlyPayment:true,sidorovichView:true,expenseAnalytics:true,expenseFilter:true,recipientBreakdown:true,serverAggregates:true,compactNoHorizontalScroll:true,nesterovDefaultQueue:'approved',openApprovedCarryover:true,mobileCards:true});
})();
