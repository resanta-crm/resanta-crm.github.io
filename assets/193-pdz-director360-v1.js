/* PDZ360 2026-11-10: day-over-day dashboard, no fabricated October comparison.
   Isolated presentation; legacy filters, 1C importer, comments and legal actions remain intact. */
(function(w){
'use strict';
if(w.RESANTA_PDZ360_V1)return;
const ID='pdz360-root',RPC_VERSION='pdz360.daily.1',TTL=120000;
const state={data:null,manager:'all',managerOptions:[],age:'all',query:'',selected:'',loading:false,error:'',loadedAt:0,requestId:0,returnTo:''};
const E=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=v=>Number.isFinite(Number(v))?Number(v):0;
const money=v=>n(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' BYN';
const signed=v=>(n(v)>0?'+':'')+money(v);
const date=v=>{const x=String(v||'');return /^\d{4}-\d\d-\d\d$/.test(x)?x.slice(8)+'.'+x.slice(5,7)+'.'+x.slice(0,4):x||'—'};
const logged=()=>{try{return typeof currentUser!=='undefined'&&currentUser?.id&&typeof currentProfile!=='undefined'&&['boss','manager'].includes(currentProfile?.role)}catch{return false}};
const boss=()=>{try{return currentProfile?.role==='boss'}catch{return false}};
const active=()=>!!w.document.getElementById('page-debt')?.classList.contains('active')||w.document.getElementById('app')?.dataset?.activePage==='debt';
const dbc=()=>{try{return typeof db!=='undefined'?db:w.db}catch{return w.db}};
const arr=v=>Array.isArray(v)?v:[];
const key=r=>JSON.stringify([r.client_id||'',r.client_name,r.manager_name]);
const help=(label,content)=>w.crmWorkspaceHelp?.(label,content,{floating:true,question:true})||
 '<details class="crm-workspace-help"><summary aria-label="'+E(label)+'">?</summary><div class="crm-workspace-help-body">'+content+'</div></details>';
const safe=()=>logged()&&active();
const riskLabel=x=>x==='critical'?'Критично':x==='high'?'Высокий риск':x==='warning'?'Просрочка 30+':'Контроль';
const best=rows=>rows.slice().sort((a,b)=>{const rank=x=>x==='critical'?0:x==='high'?1:x==='warning'?2:3;return rank(a.risk)-rank(b.risk)||n(b.overdue)-n(a.overdue)});
function rows(){
 const d=arr(state.data?.rows),q=state.query.toLocaleLowerCase('ru-RU');
 return best(d.filter(x=>(state.age==='all'||(
  state.age==='0_7'?n(x.days_overdue)<8:
  state.age==='8_30'?n(x.days_overdue)>=8&&n(x.days_overdue)<=30:
  state.age==='31_60'?n(x.days_overdue)>=31&&n(x.days_overdue)<=60:
  n(x.days_overdue)>60))&&(!q||(x.client_name+' '+x.manager_name).toLocaleLowerCase('ru-RU').includes(q))));
}
function mount(){
 const page=w.document.getElementById('page-debt');if(!page)return null;
 let root=w.document.getElementById(ID);
 if(!root){
  root=w.document.createElement('div');root.id=ID;
  const title=page.querySelector('.page-title');
  if(title)title.insertAdjacentElement('afterend',root);else page.prepend(root);
  root.addEventListener('click',onClick);root.addEventListener('change',onChange);root.addEventListener('input',onInput);root.addEventListener('keydown',onKeyDown);
 }
 page.classList.add('pdz360-installed');
 return root;
}
function css(){
 if(w.document.getElementById('pdz360-style'))return;
 const x=w.document.createElement('style');x.id='pdz360-style';
 x.textContent=[
 '#page-debt.pdz360-installed>#debt-freshness,#page-debt.pdz360-installed>#debt-summary,#page-debt.pdz360-installed>#debt-list,#page-debt.pdz360-installed>#debt-period-filter-v236198,#page-debt.pdz360-installed>#pdz-control-v236275{display:none!important}',
 '#page-debt.pdz360-installed>.page-title{display:none!important}',
 '#pdz360-root{--p:#2563eb;--muted:#64748b;--stroke:#dce4ee;color:var(--text,#172438);font:inherit;display:grid;gap:12px}',
 '#pdz360-root .p-card{border:1px solid var(--border,#dce4ee);border-radius:14px;padding:16px;background:var(--card,#fff);min-width:0}',
 '#pdz360-root .p-header{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}',
 '#pdz360-root h2{font-size:23px;margin:0;font-weight:760}#pdz360-root h3{font-size:16px;margin:0;font-weight:740}',
 '#pdz360-root .p-muted{font-size:12px;color:var(--sub,#64748b);line-height:1.45}',
 '#pdz360-root .p-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:end}',
 '#pdz360-root .p-field{display:grid;gap:4px;min-width:125px}#pdz360-root .p-field label{font-size:12px;color:var(--sub,#64748b)}',
 '#pdz360-root input,#pdz360-root select{border:1px solid var(--border,#dce4ee);background:var(--card,#fff);color:var(--text,#172438);padding:10px;border-radius:9px;font:inherit;min-width:0}',
 '#pdz360-root button{cursor:pointer;font:inherit}#pdz360-root .p-btn{padding:9px 12px;border-radius:9px;border:1px solid var(--border,#dce4ee);background:var(--card,#fff);color:var(--text,#172438);font-size:12px;font-weight:700}',
 '#pdz360-root .p-btn.p-active,#pdz360-root .p-btn.p-primary{background:var(--a);color:#fff;border-color:var(--a)}',
 '#pdz360-root .p-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}',
 '#pdz360-root .p-kpi{padding:14px;border:1px solid var(--border,#dce4ee);border-radius:12px;background:var(--card,#fff);min-width:0;display:grid;align-content:start;gap:7px}',
 '#pdz360-root .p-kpi small{color:var(--sub,#64748b);font-size:11px}#pdz360-root .p-kpi strong{font-size:23px;line-height:1.15;overflow-wrap:anywhere}',
 '#pdz360-root .p-donut>span{width:86px;height:86px;border-radius:50%;background:var(--card,#fff);display:grid;place-items:center;text-align:center;font-size:12px;font-weight:800}',
 '#pdz360-root .p-debtors{display:grid;gap:5px;margin-top:12px}',
 '#pdz360-root .p-item{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px;padding:13px;border-radius:9px;text-align:left;background:var(--card,#fff);border:1px solid var(--border,#dce4ee);color:inherit;width:100%}',
 '#pdz360-root .p-item[aria-current=true]{background:#eaf2ff;border-color:#1e64bb}#pdz360-root .p-item b{font-size:14px}#pdz360-root .p-item small{display:block;font-size:10px;color:var(--sub,#64748b);margin-top:3px}',
 '#pdz360-root .p-amount{font-size:13px;font-weight:800;text-align:right}#pdz360-root .p-delta{font-size:11px;font-weight:750}#pdz360-root .p-danger{color:#c52842}#pdz360-root .p-good{color:#12804a}#pdz360-root .p-warn{color:#b76b14}',
 '#pdz360-root .p-detail-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}',
 '#pdz360-root .p-detail-metrics>div{border:1px solid var(--border,#dce4ee);padding:10px;border-radius:9px;min-width:0}',
 '#pdz360-root .p-detail-metrics b{display:block;font-size:17px}#pdz360-root .p-action{padding:12px;background:var(--ab,#e7f1fa);border-radius:10px;font-size:12px;display:grid;gap:9px}',
 '#pdz360-root .p-empty{padding:22px;text-align:center;color:var(--sub,#64748b);font-size:13px}',
 ].join('\n');w.document.head.appendChild(x);
}
function card(name,value,meta,cls=''){
 return '<div class="p-kpi"><small>'+E(name)+'</small><strong class="'+E(cls)+'">'+E(value)+'</strong><div class="p-muted">'+meta+'</div></div>';
}
function renderClient(d,r){
 const old=n(r.previous_amount),change=n(r.day_change);
 const last=r.last_contact_at?date(String(r.last_contact_at).slice(0,10)):'Нет записи';
 const promise=r.promised_date?'Обещанная оплата до '+date(r.promised_date)+(r.promise_amount?' · '+money(r.promise_amount):''):
  'Дата обещанной оплаты пока не записана';
 const next=r.promised_date?'Сверить обещанную оплату с поступлениями 1С':
  n(r.days_overdue)>=60?'Проверить претензию и согласовать следующий контакт':
  'Связаться с клиентом и записать дату и сумму ожидаемой оплаты';
 return '<div class="p-header"><div><h2>'+E(r.client_name)+'</h2><p class="p-muted">'+E(r.manager_name)+' · '+E(riskLabel(r.risk))+'</p></div>'+
  help('Сравнение с предыдущим отчётом','<p>На '+E(date(d.previous_report_date))+' · '+E(money(old))+'</p><p>День к дню · '+E(signed(change))+'</p>')+'</div>'+
  '<div class="p-detail-metrics"><div><small class="p-muted">ПДЗ на '+E(date(d.report_date))+'</small><b>'+E(money(r.overdue))+'</b></div>'+
  '<div><small class="p-muted">Дней просрочки</small><b>'+E(r.days_overdue)+'</b></div></div>'+
  '<div><h3>Контакты и обещания оплаты</h3><p class="p-muted">Последний контакт · '+E(last)+'</p>'+
  (r.last_comment?'<p>'+E(r.last_comment)+'</p>':'')+'<p class="p-muted">'+E(promise)+'</p>'+
  (r.legal_action?'<p class="p-muted">Юридические действия · '+E(r.legal_action)+'</p>':'')+'</div>'+
  '<div class="p-action"><b>Что сделать</b><span>'+E(next)+'</span>'+
  (r.client_id?'<div class="p-controls"><button class="p-btn p-primary" data-pdz-comment="'+E(r.client_id)+'">Записать договорённость</button>'+
   '<button class="p-btn" data-pdz-card="'+E(r.client_id)+'">Карточка клиента</button></div>':
   '<div class="p-muted">У контрагента 1С пока нет подтверждённой связи с карточкой CRM.</div>')+'</div>';
}

function render(){
 const root=mount();if(!root)return;css();
 const d=state.data,m=d?.metrics||{},list=rows();
 const client=state.selected&&list.find(r=>key(r)===state.selected);
 if(client){
  root.innerHTML='<div class="p-header"><button type="button" class="p-btn" data-pdz-close>← К задолженности</button></div>'+
   '<section class="p-card p-detail" id="pdz360-detail">'+renderClient(d,client)+'</section>';
  return;
 }
 state.selected='';
 const managers=boss()?(state.managerOptions.length?state.managerOptions:arr(d?.managers)):[];
 const filters='<div class="p-card p-controls">'+
 (boss()?'<div class="p-field"><label for="pdz360-manager">Менеджер</label><select id="pdz360-manager" data-pdz-manager><option value="all">Все менеджеры</option>'+managers.map(x=>'<option value="'+E(x.manager_name)+'"'+(state.manager===x.manager_name?' selected':'')+'>'+E(x.manager_name)+'</option>').join('')+'</select></div>':'')+
 '<div class="p-field"><label for="pdz360-age">Срок ПДЗ</label><select id="pdz360-age" data-pdz-age>'+
 [['all','Все сроки'],['0_7','До 7 дней'],['8_30','8–30 дней'],['31_60','31–60 дней'],['61','61+ дней']].map(([v,t])=>'<option value="'+v+'"'+(state.age===v?' selected':'')+'>'+t+'</option>').join('')+'</select></div>'+
 '<button type="button" class="p-btn" data-pdz-refresh>↻ Обновить</button></div>';
 if(!d){root.innerHTML='<div class="p-header"><h2>Задолженность</h2></div>'+
 '<div class="p-card p-empty" role="status">'+(state.error?'Не удалось прочитать подтверждённую ПДЗ: '+E(state.error):'Загружаю задолженность из 1С…')+
 ' <button class="p-btn" data-pdz-refresh>Повторить</button></div>';return;}
 const details='<p>Отчёт 1С · '+E(date(d.report_date))+'</p><p>Предыдущий отчёт · '+E(date(d.previous_report_date))+
  ' · '+E(money(d.previous_amount))+'</p><p>День к дню · '+E(signed(d.day_change))+'</p><p>Без контакта в CRM · '+
  arr(d.rows).filter(x=>!x.last_contact_at).length+'</p><p>Просрочка 30+ дней · '+E(money(m.over_30))+
  '</p><p>Обещано на 7 дней · '+E(money(m.promised_amount))+' · '+n(m.promised_clients)+' договорённостей</p>';
 const top='<div class="p-header"><h2>Задолженность</h2>'+help('Данные отчёта 1С',details)+'</div>';
 const kpi='<div class="p-kpis">'+card('Просрочено',money(m.amount),'Отчёт на '+E(date(d.report_date)))+
  card('Должников',String(n(m.debtors)),'')+'</div>';
 const clients='<div class="p-card"><div class="p-header"><h3>Клиенты с задолженностью · '+list.length+'</h3></div>'+
 '<div class="p-controls" style="margin-top:10px"><input id="pdz360-search" data-pdz-search type="search" aria-label="Поиск клиента" placeholder="Поиск клиента" value="'+E(state.query)+'" style="flex:1;min-width:160px">'+
 '<button class="p-btn p-primary" data-pdz-find>Найти</button></div>'+
 '<div class="p-debtors" id="pdz360-list">'+list.map(r=>'<button class="p-item" data-pdz-focus="'+E(key(r))+'">'+
 '<span><b>'+E(r.client_name)+'</b><small>'+E(r.manager_name)+' · '+E(r.days_overdue)+' дн. · '+E(riskLabel(r.risk))+'</small></span>'+
 '<span class="p-amount">'+E(money(r.overdue))+'</span></button>').join('')+
 (list.length?'':'<div class="p-empty">В текущей выборке должников нет.</div>')+'</div></div>';
 root.innerHTML=top+filters+kpi+clients;
 const selectedButton=[...(root.querySelectorAll?.('[data-pdz-focus]')||[])].find(el=>el.dataset.pdzFocus===state.returnTo);
 if(selectedButton){selectedButton.focus({preventScroll:true});selectedButton.scrollIntoView?.({block:'nearest'});state.returnTo='';}
}
async function load(force=false){
 if(!safe())return;
 if(state.loading&&!force)return;
 const id=++state.requestId;
 if(!force&&state.data&&Date.now()-state.loadedAt<TTL){render();return}
 state.loading=true;state.error='';if(!state.data)render();
 try{
  const client=dbc();if(!client?.rpc)throw Error('Supabase недоступен');
  const {data,error}=await client.rpc('crm_pdz360_daily_v1',{p_manager:boss()&&state.manager!=='all'?state.manager:null,p_days:30});
  if(error)throw error;
  if(id!==state.requestId||!safe()||state.legacy)return;
  if(data?.version!==RPC_VERSION||!Array.isArray(data?.rows)||!Array.isArray(data?.series))throw Error('Неполный ответ ежедневной истории ПДЗ');
  state.data=data;if(boss()&&state.manager==='all')state.managerOptions=arr(data.managers);state.loadedAt=Date.now();state.selected=rows().some(x=>x.client_name===state.selected)?state.selected:data.rows[0]?.client_name||'';
 }catch(e){if(id===state.requestId){state.error=String(e?.message||e);console.warn('PDZ360 snapshot',e);}}
 finally{if(id===state.requestId){state.loading=false;render();}}
}
function onClick(e){
 const b=e.target.closest?.('button');if(!b)return;
 const a=b.dataset;
 if(a.pdzRefresh!==undefined){state.loadedAt=0;load(true);return;}
 if(a.pdzFind!==undefined){state.query=String(w.document.getElementById('pdz360-search')?.value||'').trim().slice(0,120);state.selected='';render();return;}
 if(a.pdzFocus!==undefined){
  state.selected=a.pdzFocus;render();
  const back=w.document.querySelector?.('#pdz360-root [data-pdz-close]');
  back?.focus({preventScroll:true});back?.scrollIntoView?.({block:'center'});
  return;
 }
 if(a.pdzClose!==undefined){state.returnTo=state.selected;state.selected='';render();return;}
 if(a.pdzComment!==undefined&&typeof w.openDebtComment==='function'){
  const r=rows().find(x=>key(x)===state.selected);
  if(r?.client_id===a.pdzComment){
   w.openDebtComment(r.client_id,r.client_name);
   state.loadedAt=0;
  }return;
 }
 if(a.pdzCard!==undefined&&typeof w.openClient==='function'){w.openClient(a.pdzCard);return;}
}
function onChange(e){
 if(e.target.matches?.('[data-pdz-manager]')){
  if(!boss())return;state.manager=e.target.value;state.data=null;state.selected='';state.age='all';load(true);return;
 }
 if(e.target.matches?.('[data-pdz-age]')){state.age=e.target.value;state.selected='';render();}
}
function onInput(e){if(e.target.matches?.('[data-pdz-search]'))state.query=String(e.target.value||'').slice(0,120);}
function onKeyDown(e){if(e.key==='Enter'&&e.target.matches?.('[data-pdz-search]')){e.preventDefault();state.selected='';render();}}
function install(){
 css();mount();
 const base=w.renderDebt;
 if(typeof base==='function'&&!base.__pdz360Wrapped){
  const wrapper=function(){const out=base.apply(this,arguments);if(safe())void load(false);return out;};
  wrapper.__pdz360Wrapped=true;wrapper.__base=base;
  w.renderDebt=wrapper;
  try{renderDebt=wrapper}catch(_){}
 }
 w.document.addEventListener('click',e=>{const nav=e.target.closest?.('#nav-debt,#bn-debt,[data-page="debt"]');if(nav)w.setTimeout(()=>{if(safe())load(false);},70);},true);
 if(safe())void load();
}
w.RESANTA_PDZ360_V1=Object.freeze({version:'20261111.2',rpc:'crm_pdz360_daily_v1',readOnly:true,install,refresh:()=>load(true)});
if(w.document.readyState==='loading')w.document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})(window);
