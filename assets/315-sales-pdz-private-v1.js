/* Sales 360: Alexander Payushin's private daily PDZ shipment signal. */
(function(w,d){
'use strict';
if(w.RESANTA_SALES_PDZ_PRIVATE_V1)return;
const OWNER='544fb1e2-ef70-44de-bc62-e0e1596a4bfc';
const ROOT='s360-pdz-private';
const PAGE_SIZE=50;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=value=>Number(value||0).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const day=value=>String(value||'').split('-').reverse().join('.');
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const monthStart=()=>today().slice(0,7)+'-01';
const actor=()=>{try{return String(currentProfile?.id||'')}catch(_){return''}};
const active=()=>{try{return typeof crmActivePage==='function'?crmActivePage():d.getElementById('app')?.dataset?.activePage}catch(_){return''}};
const database=()=>{try{return typeof db!=='undefined'?db:w.db}catch(_){return w.db}};
const state={from:monthStart(),to:today(),autoCurrentMonth:true,manager:'',client:'',clientDraft:'',offset:0,
 open:false,loading:false,error:'',data:null,loadedKey:'',loadedAt:0,request:0};
const key=()=>JSON.stringify([state.from,state.to,state.manager,state.client,state.offset]);
const current=()=>d.getElementById(ROOT);
function styles(){
 if(d.getElementById('s360-pdz-private-css'))return;
 const sheet=d.createElement('style');sheet.id='s360-pdz-private-css';sheet.textContent=`
 #${ROOT}{margin:12px 0}#${ROOT} .spdz-card{border:1px solid #e8a6b0;background:linear-gradient(115deg,var(--card,#fff),#fff1f3);border-radius:12px;padding:12px 14px}
 #${ROOT} .spdz-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}#${ROOT} .spdz-kpi{border:0;background:none;color:inherit;text-align:left;cursor:pointer;flex:1;padding:0;min-width:0;font:inherit}
 #${ROOT} .spdz-kpi:focus-visible,#${ROOT} button:focus-visible,#${ROOT} select:focus-visible,#${ROOT} input:focus-visible{outline:2px solid #c32940;outline-offset:2px}
 #${ROOT} .spdz-label{font-size:12px;font-weight:800;color:#9e1d31}#${ROOT} .spdz-value{display:block;color:#9e1d31;font-size:23px;font-weight:800;letter-spacing:-.03em;line-height:1.15;margin:5px 0}
 #${ROOT} .spdz-sub{font-size:11px;color:#7e3a46}#${ROOT} .spdz-help{position:relative}#${ROOT} .spdz-help summary{display:grid;place-items:center;list-style:none;border:1px solid #e3a9b3;background:#fff;border-radius:50%;width:23px;height:23px;color:#9e1d31;font-weight:800;cursor:pointer}
 #${ROOT} .spdz-help summary::-webkit-details-marker{display:none}#${ROOT} .spdz-help p{position:absolute;right:0;top:17px;width:min(330px,80vw);z-index:5;padding:11px;background:var(--card,#fff);border:1px solid var(--border,#dce4ee);border-radius:9px;box-shadow:0 10px 24px #17283d24;font-size:12px;line-height:1.45}
 #${ROOT} .spdz-detail{margin-top:12px;padding-top:12px;border-top:1px solid #efc4cb}#${ROOT} .spdz-controls{display:flex;flex-wrap:wrap;align-items:end;gap:7px;margin-bottom:10px}#${ROOT} .spdz-controls label{display:grid;gap:3px;font-size:10px;font-weight:750;color:var(--sub,#64748b)}
 #${ROOT} .spdz-controls input,#${ROOT} .spdz-controls select{height:34px;background:var(--card,#fff);border:1px solid var(--border,#dce4ee);border-radius:7px;padding:0 8px;color:inherit;font:inherit;font-size:12px;min-width:115px}#${ROOT} .spdz-controls input[type=search]{min-width:175px}
 #${ROOT} .spdz-btn{height:34px;background:var(--card,#fff);border:1px solid var(--border,#dce4ee);border-radius:7px;color:var(--a,#185fa5);font:inherit;font-size:12px;font-weight:700;padding:0 10px;cursor:pointer}#${ROOT} .spdz-btn:disabled{opacity:.5;cursor:default}
 #${ROOT} .spdz-muted{font-size:11px;color:var(--sub,#64748b)}#${ROOT} .spdz-tablewrap{overflow:auto}#${ROOT} table{width:100%;table-layout:fixed;border-collapse:collapse;min-width:880px;background:var(--card,#fff);border-radius:8px}#${ROOT} th{text-align:left;color:var(--sub,#64748b);font-size:10px;font-weight:800;padding:8px;border-bottom:1px solid var(--border,#dce4ee)}#${ROOT} td{font-size:11px;padding:9px 8px;border-bottom:1px solid var(--border,#dce4ee);vertical-align:top}#${ROOT} th.spdz-right,#${ROOT} td.spdz-right{text-align:right}#${ROOT} td small{display:block;color:var(--sub,#64748b);margin-top:2px}#${ROOT} .spdz-money{font-weight:800;white-space:nowrap}#${ROOT} .spdz-red{color:#b9233b}#${ROOT} .spdz-footer{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap}
 @media(max-width:700px){#${ROOT} .spdz-controls label{flex:1 1 130px}#${ROOT} .spdz-controls input,#${ROOT} .spdz-controls select{width:100%}#${ROOT} .spdz-tablewrap{overflow:visible}#${ROOT} table{min-width:0;table-layout:auto}#${ROOT} colgroup{display:none}#${ROOT} thead{display:none}#${ROOT} tbody{display:grid;gap:7px}#${ROOT} tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 9px;border:1px solid var(--border,#dce4ee);border-radius:8px;padding:8px;background:var(--card,#fff)}#${ROOT} td{border:0;padding:2px;min-width:0}#${ROOT} td:first-child,#${ROOT} td:last-child{grid-column:1/-1}#${ROOT} td:before{content:attr(data-label);display:block;font-size:10px;color:var(--sub,#64748b)}#${ROOT} td:first-child:before{display:none}}
 `;d.head.appendChild(sheet);
}
function rowsHtml(data){
 if(!data)return '<p class="spdz-muted">Загружаю подтверждённые срезы…</p>';
 if(!data.sales_report_days||!data.pdz_report_days)return '<p class="spdz-muted">За выбранный период нет обоих подтверждённых отчётов 1С.</p>';
 if(!data.day_count)return '<p class="spdz-muted">Совпадений за выбранный период нет.</p>';
 return '<div class="spdz-tablewrap"><table data-context-assignment="1"><colgroup><col style="width:32%"><col style="width:11%"><col style="width:15%"><col style="width:15%"><col style="width:12%"><col style="width:15%"></colgroup><thead><tr><th>Контрагент / менеджер</th><th class="spdz-right">Дата</th><th class="spdz-right">Отгрузка</th><th class="spdz-right">ПДЗ на дату</th><th class="spdz-right">Дней ПДЗ</th><th class="spdz-right">ПДЗ сейчас</th></tr></thead><tbody>'+data.rows.map(row=>
  '<tr><td><b>'+esc(row.client_name)+'</b><small>'+esc(row.manager_name)+'</small></td><td class="spdz-right" data-label="Дата">'+esc(day(row.report_day))+(row.preliminary?'<small>Предварительно</small>':'')+'</td><td class="spdz-money spdz-right" data-label="Отгрузка">'+esc(money(row.shipment_amount))+' BYN</td><td class="spdz-money spdz-red spdz-right" data-label="ПДЗ на дату">'+esc(money(row.overdue_on_day))+' BYN</td><td class="spdz-money spdz-red spdz-right" data-label="Дней ПДЗ на дату">'+(row.overdue_days_on_day==null?'—':esc(row.overdue_days_on_day)+' дн.')+'</td><td class="spdz-right" data-label="ПДЗ сейчас">'+(row.overdue_current==null?'—':esc(money(row.overdue_current))+' BYN')+'</td></tr>'
 ).join('')+'</tbody></table></div>'+
 '<div class="spdz-footer"><span class="spdz-muted">'+esc(data.day_count)+' пар «контрагент — день» · ПДЗ по срезу дня</span><span><button class="spdz-btn" type="button" data-spdz-page="-1"'+(state.offset===0?' disabled':'')+'>←</button> <button class="spdz-btn" type="button" data-spdz-page="1"'+(state.offset+PAGE_SIZE>=Number(data.day_count)?' disabled':'')+'>→</button></span></div>';
}
function render(){
 const root=current();if(!root||actor()!==OWNER)return;
 const data=state.data,ready=!state.loading&&!state.error&&data;
 const value=ready?(data.sales_report_days&&data.pdz_report_days?money(data.total_amount):'—'):'—';
 const count=ready?Number(data.client_count||0):'—';
 root.innerHTML='<section class="spdz-card" aria-label="Личный контроль отгрузок в ПДЗ"><div class="spdz-top"><button class="spdz-kpi" type="button" data-spdz-open aria-expanded="'+state.open+'" aria-controls="spdz-detail"><span class="spdz-label">Отгрузки в ПДЗ · '+esc(count)+' контр.</span><strong class="spdz-value">'+esc(value)+(value==='—'?'':' BYN')+'</strong><span class="spdz-sub">'+esc(day(state.from))+' — '+esc(day(state.to))+' · детализация →</span></button><details class="spdz-help"><summary aria-label="Как рассчитан показатель">?</summary><p>Положительная чистая выручка 1С за день у контрагентов с ПДЗ по отчёту того же дня. Сумма и дни просрочки взяты из сохранённого среза этой даты, а не из текущего долга и не из точной минуты отгрузки. Отчёт текущего дня предварительный. Личный сигнал приходит только Александру в Connect.</p></details></div>'+
 (state.open?'<div class="spdz-detail" id="spdz-detail"><div class="spdz-controls"><label>С<input type="date" data-spdz-from value="'+esc(state.from)+'"></label><label>По<input type="date" data-spdz-to value="'+esc(state.to)+'" max="'+esc(today())+'"></label><label>Менеджер<select data-spdz-manager><option value="">Все</option>'+((data?.managers||[]).map(name=>'<option value="'+esc(name)+'"'+(state.manager===name?' selected':'')+'>'+esc(name)+'</option>').join(''))+'</select></label><label>Контрагент<input type="search" data-spdz-client value="'+esc(state.clientDraft)+'" placeholder="Поиск"></label><button class="spdz-btn" type="button" data-spdz-apply>Найти</button><button class="spdz-btn" type="button" data-spdz-refresh title="Перечитать свежий отчёт 1С">↻ Обновить</button></div>'+
 (state.error?'<p role="alert" class="spdz-muted">Не удалось загрузить отгрузки в ПДЗ. <button class="spdz-btn" type="button" data-spdz-refresh>Повторить</button></p>':state.loading?'<p role="status" class="spdz-muted">Обновляю данные 1С…</p>':rowsHtml(data))+'</div>':'')+'</section>';
}
async function load(force=false){
 if(actor()!==OWNER||active()!=='sales'||!current())return;
 const requestKey=key();
 if(!force&&state.loadedKey===requestKey&&Date.now()-state.loadedAt<120000)return;
 const serial=++state.request;state.loading=true;state.error='';render();
 try{
  const client=database();if(!client?.rpc)throw Error('CRM API unavailable');
  const {data,error}=await client.rpc('crm_sales_pdz_daily_private_v1',{
   p_from:state.from,p_to:state.to,p_manager:state.manager||null,p_client:state.client||null,
   p_limit:PAGE_SIZE,p_offset:state.offset
  });
  if(error)throw error;
  if(data?.version!=='sales.pdz.daily.private.1'||!Array.isArray(data.rows)||!Array.isArray(data.managers))throw Error('Incomplete Sales PDZ response');
  if(serial!==state.request||actor()!==OWNER||requestKey!==key())return;
  state.data=data;state.loadedKey=requestKey;state.loadedAt=Date.now();
 }catch(error){
  if(serial===state.request){state.error='Загрузка недоступна';console.warn('Sales PDZ private',error);}
 }finally{if(serial===state.request){state.loading=false;render();}}
}
function mount(){
 if(actor()!==OWNER||active()!=='sales'||!current())return;
 if(state.autoCurrentMonth){state.from=monthStart();state.to=today();}
 styles();if(!current().firstChild)render();
 void load();
}
d.addEventListener('click',event=>{
 if(!event.target.closest?.('#'+ROOT)||actor()!==OWNER)return;
 if(event.target.closest('[data-spdz-open]')){state.open=!state.open;render();return;}
 if(event.target.closest('[data-spdz-refresh]')){void load(true);return;}
 if(event.target.closest('[data-spdz-apply]')){
  state.client=state.clientDraft.trim().slice(0,120);state.offset=0;void load(true);return;
 }
 const page=event.target.closest('[data-spdz-page]');
 if(page){state.offset=Math.max(0,state.offset+Number(page.dataset.spdzPage)*PAGE_SIZE);void load(true);}
});
d.addEventListener('change',event=>{
 if(!event.target.closest?.('#'+ROOT)||actor()!==OWNER)return;
 if(event.target.matches('[data-spdz-from]')){state.from=event.target.value;state.autoCurrentMonth=false;}
 else if(event.target.matches('[data-spdz-to]')){state.to=event.target.value;state.autoCurrentMonth=false;}
 else if(event.target.matches('[data-spdz-manager]'))state.manager=event.target.value;
 else return;
 state.offset=0;void load(true);
});
d.addEventListener('input',event=>{if(event.target.matches?.('#'+ROOT+' [data-spdz-client]'))state.clientDraft=event.target.value.slice(0,120);});
d.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target.matches?.('#'+ROOT+' [data-spdz-client]')){event.preventDefault();state.client=state.clientDraft.trim();state.offset=0;void load(true);}});
w.setInterval(()=>{if(actor()===OWNER&&active()==='sales'){if(state.autoCurrentMonth){state.from=monthStart();state.to=today();}void load(true);}},5*60*1000);
w.RESANTA_SALES_PDZ_PRIVATE_V1=Object.freeze({version:'1',mount,refresh:()=>load(true)});
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
})(window,document);
