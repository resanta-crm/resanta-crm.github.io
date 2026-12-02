/* RESANTA CRM · Payments 360 director UX · 2026-11-09
 * Read-only presentation for the existing 1C cash receipts screen.
 * Never mutates receipts, clients, permissions, finance loaders or payment registry.
 * Original renderPayments is preserved (including its 1C-period and stale-data guards).
 */
(function(w,d){
'use strict';
if(w.RESANTA_PAYMENTS360_V1)return;
const ID='payments360-director-v1', STYLE='payments360-director-style-v1';
const $=id=>d.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>Number(v)||0;
const money=v=>num(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' BYN';
const norm=v=>String(v||'').trim().toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/gi,' ').trim().replace(/\s+/g,' ');
function dateOnly(v){return String(v||'').slice(0,10)}
function monthKey(v){
 const str=String(v||'');
 const iso=str.match(/^(\d{4})-(\d{2})/);if(iso)return iso[1]+'-'+iso[2];
 const ru=str.match(/^(\d{2})[.\/]?(\d{2})[.\/]?(\d{4})/);return ru?ru[3]+'-'+ru[2]:'';
}
function dateRu(v){const m=String(v||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?m[3]+'.'+m[2]+'.'+m[1]:'—'}
function receipts(){try{return Array.isArray(allCashReceipts)?allCashReceipts:[]}catch(_){return Array.isArray(w.allCashReceipts)?w.allCashReceipts:[]}}
function filters(){
 return{month:$('payments-month')?.value||'all',report:$('payments-period')?.value||'all',manager:$('payments-manager')?.value||'all',search:$('payments-search')?.value||''};
}
const reportMonth=key=>/^month:(\d{4}-\d{2})$/.exec(key)?.[1];
function reportMatches(key,start,end){
 if(key==='all')return true;
 const month=reportMonth(key);
 return month?!!start&&!!end&&start.slice(0,7)<=month&&end.slice(0,7)>=month:start+'|'+end===key;
}
function monthLabel(month){
 return new Intl.DateTimeFormat('ru-RU',{year:'numeric',month:'long',timeZone:'UTC'})
  .format(new Date(month+'-01T12:00:00Z'));
}
function syncReportMonth(previous){
 const select=$('payments-period');
 if(!select?.options)return;
 const chosen=reportMonth(previous);
 const current=monthKey(typeof TODAY!=='undefined'?TODAY:new Date().toISOString());
 const options=[...select.options];
 const ranges=options.filter(o=>/^\d{4}-\d{2}-\d{2}\|\d{4}-\d{2}-\d{2}$/.test(o.value));
 for(const month of new Set([current,chosen].filter(Boolean))){
  const key='month:'+month;
  const loaded=ranges.some(o=>reportMatches(key,...o.value.split('|')));
  if(loaded&&month!==chosen)continue;
  const option=options.find(o=>o.value===key)||d.createElement('option');
  option.value=key;
  option.textContent=monthLabel(month)+(loaded?'':' · ожидается отчёт 1С');
  if(!option.parentNode)select.insertBefore(option,select.options[1]||null);
 }
 if(chosen)select.value=previous;
}
function selected(rows,f,ignoreManager=false){
 const q=norm(f.search);
 return (rows||[]).filter(r=>(f.month==='all'||monthKey(r.document_at)===f.month)
   &&reportMatches(f.report,dateOnly(r.period_start),dateOnly(r.period_end))
   &&(ignoreManager||f.manager==='all'||r.manager_name===f.manager)
   &&(!q||norm((r.client_name||'')+' '+(r.document_number||'')+' '+(r.manager_name||'')).includes(q)));
}
function docKey(r){return (r.manager_name||'')+'|'+(r.client_name||'')+'|'+(r.document_number||'')+'|'+(r.document_at||'')}
function summary(rows){
 const a=[...rows].sort((x,y)=>String(y.document_at||'').localeCompare(String(x.document_at||'')));
 return{amount:rows.reduce((s,r)=>s+num(r.amount),0),
  clients:new Set(rows.map(r=>String(r.client_id||norm(r.client_name)))).size,
  docs:new Set(rows.map(docKey)).size,
  latest:a[0]?.document_at||''};
}
function byManager(rows){
 const group=new Map();
 rows.forEach(r=>{const m=r.manager_name||'Без менеджера';let x=group.get(m);if(!x){x={name:m,rows:[],amount:0};group.set(m,x)}x.rows.push(r);x.amount+=num(r.amount)});
 return [...group.values()].sort((a,b)=>b.amount-a.amount||a.name.localeCompare(b.name,'ru'));
}
const style=[
'#'+ID+'{font-family:inherit;color:var(--text);display:grid;gap:12px;margin:0 0 16px}',
'#'+ID+' *,#'+ID+' *:before,#'+ID+' *:after{box-sizing:border-box}',
'#'+ID+' .p360-muted{color:var(--sub);font-size:11px;line-height:1.55}',
'#'+ID+' .p360-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
'#'+ID+' .p360-kpi,#'+ID+' .p360-panel{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px;min-width:0}',
'#'+ID+' .p360-kpi small{display:block;color:var(--sub);font-size:11px}',
'#'+ID+' .p360-kpi strong{display:block;font-size:24px;font-weight:820;letter-spacing:-.6px;margin:6px 0 3px;overflow-wrap:anywhere}',
'#'+ID+' .p360-panel h3{font-size:14px;font-weight:780;margin:0 0 12px}',
'#'+ID+' .p360-btn{border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--text);padding:9px 11px;cursor:pointer;font-size:12px;font-weight:650}',
'#'+ID+' .p360-btn.primary{background:var(--a);color:#fff;border-color:var(--a)}',
'#'+ID+' button:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}',
'#'+ID+' .p360-manager{border:1px solid var(--border);border-radius:10px;overflow:hidden;margin-top:10px}',
'#'+ID+' .p360-managerhead{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 12px;background:var(--bg);font-weight:750}',
'#'+ID+' .p360-client{border-top:1px solid var(--border)}',
'#'+ID+' .p360-clientbutton{width:100%;padding:12px;border:0;background:var(--card);color:var(--text);display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;text-align:left;font:inherit}',
'#'+ID+' .p360-clientbutton strong{display:block;font-size:12px}',
'#'+ID+' .p360-clientbutton b{font-size:12px;white-space:nowrap}',
'#'+ID+' .p360-clientbutton:hover{background:var(--bg)}',
'#'+ID+' .p360-docs{padding:5px 12px 12px;background:var(--card)}',
'#'+ID+' .p360-docline{display:grid;grid-template-columns:95px minmax(95px,1fr) 120px;gap:9px;align-items:center;border-top:1px solid var(--border);padding:9px 0;font-size:11px}',
'#'+ID+' .p360-docline b{text-align:right}',
'#'+ID+' .p360-managers{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px}',
'#'+ID+' .p360-manager-choice{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:12px;min-height:44px;background:var(--card);border:1px solid var(--border);border-radius:9px;color:var(--text);font:inherit;text-align:left;cursor:pointer}',
'#'+ID+' .p360-manager-choice[aria-pressed=true]{background:var(--ab);border-color:var(--a);color:var(--at)}',
'#'+ID+' .p360-source-status{margin:0;padding:12px;border-radius:10px;background:var(--ab);color:var(--text)}',
'#'+ID+' .p360-panel h3{margin:0}',
'@media(max-width:560px){#'+ID+' .p360-docline{grid-template-columns:1fr auto}#'+ID+' .p360-docline span:nth-child(2){grid-column:1}#'+ID+' .p360-docline b{grid-column:2;grid-row:1 / span 2}}',
'#payments-list.p360-hide-legacy,#payments-kpi.p360-hide-legacy{display:none}',
].join('');
const help=(label,content)=>w.crmWorkspaceHelp?.(label,content,{floating:true,question:true})||
 '<details class="crm-workspace-help"><summary aria-label="'+esc(label)+'">?</summary><div class="crm-workspace-help-body">'+content+'</div></details>';
let expandedGroups=new Set(), dataClients=new Map(), wrapped=false, baseRender=null, installing=false;
function mount(){
 const anchor=$('payments-kpi'),old=$('payments-list');
 if(!anchor||!old)return null;
 let root=$(ID);
 if(!root){
  if(!$(STYLE)){const s=d.createElement('style');s.id=STYLE;s.textContent=style;d.head.appendChild(s)}
  root=d.createElement('section');root.id=ID;root.setAttribute('aria-label','Поступления — обзор платежей');
  anchor.parentNode.insertBefore(root,anchor);
  root.addEventListener('click',onClick);
 }
 anchor.classList.add('p360-hide-legacy');
 old.classList.add('p360-hide-legacy');
 const freshness=$('payments-freshness');
 if(freshness)freshness.hidden=true;
 return root;
}
function availableManagers(){
 const el=$('payments-manager');if(!el)return[];
 return [...el.options].filter(o=>o.value&&!o.disabled).map(o=>({value:o.value,label:o.textContent||o.value}));
}
function managerChosen(name){
 const el=$('payments-manager');
 if(!el||el.disabled||![...el.options].some(x=>x.value===name&&!x.disabled))return;
 el.value=name;
 expandedGroups.clear();
 if(typeof w.renderPayments==='function')w.renderPayments();
 $('p360-by-client')?.scrollIntoView?.({block:'start'});
}
function detailDocs(group){
 let s='<div role="region" aria-label="Документы клиента">';
 group.rows.slice().sort((a,b)=>String(b.document_at||'').localeCompare(String(a.document_at||''))).forEach(r=>{
  s+='<div class="p360-docline"><span>'+esc(dateRu(r.document_at))+'</span>'+
    '<span>'+esc(r.document_number||'Без номера')+'<div class="p360-muted">'+esc(r.document_type||'Поступление')+'</div></span>'+
    '<b>'+esc(money(r.amount))+'</b></div>';
 });
 if(group.clientId)s+='<button class="p360-btn" type="button" data-p360-client="'+esc(group.clientId)+'" style="margin-top:9px">Открыть клиента</button>';
 return s+'</div>';
}
function onClick(e){
 const t=e.target,chip=t.closest?.('[data-p360-manager]');
 if(chip){managerChosen(chip.dataset.p360Manager);return}
 const client=t.closest?.('[data-p360-open]');
 if(client){
  const id=client.dataset.p360Open,item=dataClients.get(id),area=client.closest('.p360-client')?.querySelector('.p360-docs');
  if(!item||!area)return;
  const expand=client.getAttribute('aria-expanded')!=='true';
  client.setAttribute('aria-expanded',String(expand));
  if(expand&&!area.dataset.loaded){area.innerHTML=detailDocs(item);area.dataset.loaded='1'}
  area.hidden=!expand;return;
 }
 const view=t.closest?.('[data-p360-client]');
 if(view){
  const id=view.dataset.p360Client;
  if(id&&typeof w.openClient==='function')w.openClient(id);
  return;
 }
 const more=t.closest?.('[data-p360-more]');
 if(more){expandedGroups.add(more.dataset.p360More);render();return}

}
function render(){
 const root=mount();if(!root)return false;
 const f=filters(),source=receipts(),rows=selected(source,f),s=summary(rows);
 const rawManagers=selected(source,f,true);
 const opts=availableManagers(),canAll=opts.some(x=>x.value==='all');
 const allowedNames=new Set(opts.filter(x=>x.value!=='all').map(x=>x.value));
 const groups=byManager(rawManagers).filter(m=>canAll||allowedNames.has(m.name)||m.name===f.manager);
 const managerList=groups.map(m=>'<button type="button" class="p360-manager-choice" data-p360-manager="'+esc(m.name)+
  '" aria-pressed="'+String(f.manager===m.name)+'"><b>'+esc(m.name)+'</b><strong>'+esc(money(m.amount))+'</strong></button>').join('');
 const tile=(label,value)=>'<div class="p360-kpi"><small>'+esc(label)+'</small><strong>'+esc(value)+'</strong></div>';
 const [year,month]=f.month.split('-').map(Number);
 const monthEnd=monthKey(f.month)?f.month+'-'+new Date(Date.UTC(year,month,0)).getUTCDate():'';
 const importStatus=typeof crmImportStatus==='function'?crmImportStatus('payments'):null;
 const reportedPeriod=importStatus?.last_success_at&&String(importStatus.report_period||'').match(/\d{4}-\d{2}-\d{2}/g);
 const periods=source.map(row=>[dateOnly(row.period_start),dateOnly(row.period_end)]);
 if(reportedPeriod?.length===2)periods.push(reportedPeriod);
 const latestReport=periods.reduce((latest,[,end])=>end>latest?end:latest,'');
 const coversMonth=periods.some(([start,end])=>start&&end&&(f.month==='all'||(start<=monthEnd&&end>=f.month+'-01')));
 const sourceInfo='<p>'+(latestReport?'Последний отчёт загружен по '+esc(dateRu(latestReport))+'.':'Период загруженного отчёта 1С пока неизвестен.')+'</p>'+
  '<p>Месяц платежа определяется датой документа 1С.</p>'+
  (importStatus?.status==='error'?'<p>Последняя попытка загрузки завершилась с ошибкой.</p>':'');
 const selectedReportMonth=reportMonth(f.report);
 const selectedReportMissing=selectedReportMonth&&!periods.some(([start,end])=>reportMatches(f.report,start,end));
 const reportMissing=!rows.length&&(!coversMonth||selectedReportMissing);
 const missingMonth=selectedReportMissing?selectedReportMonth:f.month;
 const missingMonthLabel=monthKey(missingMonth)?monthLabel(missingMonth):'';
 dataClients.clear();let nextId=0;
 let rowsHtml='';
 const chosenGroups=byManager(rows);
 chosenGroups.forEach(m=>{
  const map=new Map();
  m.rows.forEach(r=>{
   const k=String(r.client_id||norm(r.client_name));
   if(!map.has(k))map.set(k,{clientId:r.client_id||'',name:r.client_name||'Без названия',rows:[],amount:0});
   const x=map.get(k);x.rows.push(r);x.amount+=num(r.amount);
  });
  const clients=[...map.values()].sort((a,b)=>b.amount-a.amount||a.name.localeCompare(b.name,'ru'));
  const shown=expandedGroups.has(m.name)?clients:clients.slice(0,8);
  const html=shown.map(c=>{
   const id=String(++nextId);dataClients.set(id,c);
   return '<div class="p360-client"><button type="button" class="p360-clientbutton" aria-expanded="false" data-p360-open="'+id+'">'+
     '<span><strong>'+esc(c.name)+'</strong></span>'+
     '<b>'+esc(money(c.amount))+' <span aria-hidden="true">⌄</span></b></button>'+
     '<div class="p360-docs" hidden></div></div>';
  }).join('');
  rowsHtml+='<div class="p360-manager"><div class="p360-managerhead"><span>'+esc(m.name)+'</span><span>'+esc(money(m.amount))+'</span></div>'+
    html+(clients.length>shown.length?'<div style="padding:10px 12px"><button class="p360-btn" data-p360-more="'+esc(m.name)+'" type="button">Показать ещё '+(clients.length-shown.length)+' клиентов</button></div>':'')+'</div>';
 });
 if(!rowsHtml)rowsHtml='<p class="p360-muted">'+(reportMissing?'За выбранный месяц отчёт 1С ещё не загружен.':
  'По выбранным фильтрам платежей нет.')+'</p>';
 const missing=reportMissing?'<p class="p360-source-status" role="status">'+
  (missingMonthLabel?'Отчёт 1С ещё не загружен · '+esc(missingMonthLabel):'Отчёт 1С ещё не загружен')+
  (latestReport?' · последний по '+esc(dateRu(latestReport)):'')+'</p>':'';
 root.innerHTML=
  '<div class="p360-kpis">'+tile('Поступило',reportMissing?'—':money(s.amount))+
   tile('Последний платёж',dateRu(s.latest))+'</div>'+missing+
  (managerList?'<section class="p360-panel"><div class="crm-workspace-heading"><h3>Поступления по менеджерам</h3>'+
   help('Период и источник 1С',sourceInfo)+'</div><div class="p360-managers">'+managerList+'</div></section>':'')+
  '<section class="p360-panel" id="p360-by-client"><div class="crm-workspace-heading"><h3>Платежи по клиентам</h3>'+
   (managerList?'':help('Период и источник 1С',sourceInfo))+'</div>'+rowsHtml+'</section>';
 return true;
}
function install(){
 if(wrapped||installing)return;
 installing=true;
 try{
  if(typeof w.renderPayments!=='function')return;
  baseRender=w.renderPayments;
  w.renderPayments=function(){
   const previous=$('payments-period')?.value;
   const result=baseRender.apply(this,arguments);
   try{syncReportMonth(previous);render()}catch(e){console.warn('Payments360 optional view failed; legacy payments remain',e)}
   return result;
  };
  wrapped=true;
  if($('payments-kpi')&&$('payments-list')){syncReportMonth($('payments-period')?.value);render();}
 }finally{installing=false}
}
w.RESANTA_PAYMENTS360_V1=Object.freeze({version:'20261201.receipts',readOnly:true,usesExistingFinanceData:true,filterRows:selected,summary});
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',install,{once:true});else install();
})(window,document);
