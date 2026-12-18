/* RESANTA CRM v23.6.118 · SALES SOURCE FRESHNESS ALERT
 * Compact, source-specific 1C freshness status.
 * Triovist freshness is shown inside the work-menu header so sticky navigation
 * cannot cover it. No business-data writes. No polling. No MutationObserver.
 */
(function(){
'use strict';
if(window.RESANTA_SALES_FRESHNESS_ALERT_V23698)return;
const VERSION='v23.6.167',TZ='Europe/Minsk',SOURCES=['sales','triovist_sales'];
let channel=null,rows=new Map(),flight=null;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot',"'":'&#39;'}[c]));
function dbx(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
function parts(d=new Date()){
  try{
    const a=new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d),o={};
    a.forEach(x=>o[x.type]=x.value);
    return{date:`${o.year}-${o.month}-${o.day}`,day:`${o.day}.${o.month}`,hour:Number(o.hour||0),time:`${o.hour}:${o.minute}`,full:`${o.day}.${o.month}.${o.year}, ${o.hour}:${o.minute}`};
  }catch(_){return{date:d.toISOString().slice(0,10),day:d.toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'}),hour:d.getHours(),time:d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'}),full:d.toLocaleString('ru-RU')}}
}
function getGlobal(){try{for(const r of(allImportStatus||[]))put(r)}catch(_){}}
function put(r){const s=String(r?.source||'').toLowerCase();if(!SOURCES.includes(s))return;const old=rows.get(s);const at=x=>Math.max(Date.parse(x?.last_check_at)||0,Date.parse(x?.updated_at)||0);if(!old||at(r)>=at(old))rows.set(s,{...old,...r});}
function state(source){
  const r=rows.get(source);
  if(!r)return{level:'bad',today:false,last:'—',day:'—',time:'—',updated:'—'};
  const raw=r.source_message_at||'',d=raw?new Date(raw):null;
  const updRaw=r.last_success_at||'',u=updRaw?new Date(updRaw):null;
  const checked=r.last_check_at?new Date(r.last_check_at):null;
  if(!d||Number.isNaN(d.getTime()))return{level:'bad',today:false,last:'—',day:'—',time:'—',updated:u&&!Number.isNaN(u.getTime())?parts(u).time:'—'};
  const now=new Date(),np=parts(now),lp=parts(d),up=u&&!Number.isNaN(u.getTime())?parts(u):null;
  const age=(now-d)/3600000,today=lp.date===np.date;
  let level='ok';
  if(String(r.status||'')!=='ok')level='warn';
  else if(!today)level='bad';
  else if(age>2||!checked||(now-checked)>7200000)level='warn';
  return{level,today,last:lp.full,day:lp.day,time:lp.time,updated:up?.full||'—',checked:checked&&!Number.isNaN(+checked)?parts(checked).full:'—',noNew:String(r.last_check_result||'').startsWith('no_new_slice:')&&age>2,checkLate:!checked||(now-checked)>7200000};
}
function ensureSales(){
  const p=document.getElementById('page-sales');if(!p)return null;
  let el=document.getElementById('sales-fresh-sales-v23698');
  if(!el){el=document.createElement('div');el.id='sales-fresh-sales-v23698';el.dataset.crmFreshness='1';const title=p.querySelector('.page-title');if(title?.nextSibling)title.parentNode.insertBefore(el,title.nextSibling);else p.insertBefore(el,p.firstChild)}
  return el;
}
function findTriovistRefresh(){
  const p=document.getElementById('page-triovist');if(!p)return null;
  for(const b of p.querySelectorAll('button')){
    const t=String(b.textContent||'').replace(/[↻⟳]/g,'').trim().toLowerCase();
    if(t==='обновить')return b;
  }
  return null;
}
function ensureTriovistBadge(){
  const refresh=findTriovistRefresh();if(!refresh||!refresh.parentElement)return null;
  let el=document.getElementById('sales-fresh-triovist_sales-v23698');
  if(!el){el=document.createElement('span');el.id='sales-fresh-triovist_sales-v23698';el.dataset.crmFreshness='1'}
  if(el.parentElement!==refresh.parentElement||el.nextSibling!==refresh)refresh.parentElement.insertBefore(el,refresh);
  return el;
}
function paintBanner(el,level,html){
  const cfg=level==='ok'?['#86EFAC','#F0FDF4','#166534']:level==='warn'?['#FDE68A','#FFFBEB','#92400E']:['#FCA5A5','#FEF2F2','#991B1B'];
  el.style.cssText=`display:inline-flex;max-width:100%;align-items:center;gap:6px;margin:0 0 10px;padding:6px 9px;border-radius:8px;border:1px solid ${cfg[0]};background:${cfg[1]};color:${cfg[2]};font-size:11px;line-height:1.35;flex-wrap:wrap`;
  el.innerHTML=html;
}
function paintBadge(el,level,text,title){
  const cfg=level==='ok'?['#86EFAC','#F0FDF4','#166534']:level==='warn'?['#FCD34D','#FFFBEB','#92400E']:['#FCA5A5','#FEF2F2','#991B1B'];
  el.style.cssText=`display:inline-flex;align-items:center;justify-content:center;white-space:normal;max-width:430px;margin:0 8px 0 10px;padding:6px 10px;border-radius:999px;border:1px solid ${cfg[0]};background:${cfg[1]};color:${cfg[2]};font-size:12px;font-weight:700;line-height:1.2;box-sizing:border-box`;
  el.textContent=text;el.title=title;el.setAttribute('aria-label',title);
}
function line(s){return s.time==='—'?'1С: подтверждённого среза нет':`1С: срез ${s.day}, ${s.time} · проверено ${s.checked||'—'}${s.checkLate?' · проверка просрочена':s.noNew?' · новых отчётов нет':''}`}
function hint(s,section){return s.time==='—'?`${section}: подтверждённого среза 1С ещё нет.`:`${section}: подтверждённый срез 1С ${s.last}; CRM обновлена в ${s.updated}.`}
function renderSales(){
  const s=state('sales'),el=ensureSales();if(!el)return;
  const icon=s.level==='ok'?'🟢':s.level==='warn'?'🟡':'🔴';
  paintBanner(el,s.level,`${icon} <b>${esc(line(s))}</b>`);
  el.title=hint(s,'Продажи');
}
function renderTriovist(){
  const el=ensureTriovistBadge();if(!el)return;
  const s=state('triovist_sales'),icon=s.level==='ok'?'🟢':s.level==='warn'?'🟡':'🔴';
  paintBadge(el,s.level,`${icon} ${line(s)}`,hint(s,'Triovist'));
}
function render(){getGlobal();renderSales();renderTriovist()}
async function load(){if(flight)return flight;flight=(async()=>{getGlobal();const d=dbx();if(d){try{const q=await d.from('crm_import_status').select('source,status,source_message_at,updated_at,last_success_at,last_check_at,last_check_result,row_count,details,error_text').in('source',SOURCES);if(!q.error)(q.data||[]).forEach(put)}catch(_){}}render()})().finally(()=>flight=null);return flight}
function realtime(){const d=dbx();if(channel||!d||typeof d.channel!=='function')return;try{channel=d.channel('crm-sales-freshness-v23698').on('postgres_changes',{event:'*',schema:'public',table:'crm_import_status'},payload=>{const r=payload?.new||null;if(r&&SOURCES.includes(String(r.source||'').toLowerCase())){put(r);render()}}).subscribe()}catch(_){channel=null}}
function boot(){load().finally(realtime);['nav-sales','bn-sales','nav-triovist','bn-triovist'].forEach(id=>document.getElementById(id)?.addEventListener('click',()=>setTimeout(load,0)));document.addEventListener('visibilitychange',()=>{if(!document.hidden)load()})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
window.RESANTA_SALES_FRESHNESS_ALERT_V23698=Object.freeze({version:VERSION,noPolling:true,noWrites:true,render,load});
})();
