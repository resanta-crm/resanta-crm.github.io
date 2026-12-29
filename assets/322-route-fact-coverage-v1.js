/* Shared director-facing factual coverage for Routes and GPS. */
(function(w,d){
'use strict';
if(w.RESANTA_ROUTE_FACT_COVERAGE_V1)return;
const cache=new Map(),flights=new Map(),mounts=new WeakMap(),TTL=60000,START='2026-08-01';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=v=>Number.isFinite(Number(v))?Number(v):0;
const percent=(actual,plan)=>n(plan)>0?(100*n(actual)/n(plan)).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%':'—';
const day=v=>/^\d{4}-\d{2}-\d{2}$/.test(String(v))?v.slice(8,10)+'.'+v.slice(5,7)+'.'+v.slice(0,4):'—';
const actor=()=>{try{return currentProfile?.role==='boss'?String(currentProfile.id||currentUser?.id||''):''}catch(_){return''}};
const dbx=()=>{try{return typeof db!=='undefined'?db:w.db}catch(_){return w.db}};
const keyFor=(p,who)=>[who,p.from,p.to,p.manager].join('|');
function styles(){
 if(d.getElementById('route-fact-coverage-css'))return;
 const s=d.createElement('style');s.id='route-fact-coverage-css';s.textContent=[
 '.rfc-panel{margin:0 0 12px;padding:14px 16px;background:var(--card,#fff);border:1px solid var(--border,#e0e4e9);border-radius:12px;color:var(--text,#111827)}',
 '.rfc-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px}.rfc-head h3{margin:0;font-size:16px}',
 '.rfc-sub{font-size:12px;color:var(--sub,#53657a);line-height:1.45;margin:4px 0}.rfc-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
 '.rfc-card{padding:10px 12px;min-width:0;background:var(--bg,#f4f7fb);border:1px solid var(--border,#e0e4e9);border-radius:9px}.rfc-card:first-child{background:#edf5ff;border-color:#cddff4}',
 '.rfc-card.rfc-accent strong{color:#185fa5}.rfc-card strong{display:block;font-size:22px;font-variant-numeric:tabular-nums;margin:5px 0}.rfc-card b{font-size:12px}',
 '.rfc-panel details{margin-top:9px;font-size:12px}.rfc-panel summary{cursor:pointer;color:var(--a,#185fa5);font-weight:700}.rfc-panel table{width:100%;border-collapse:collapse;font-size:12px}.rfc-panel th,.rfc-panel td{text-align:left;padding:7px 5px;border-bottom:1px solid var(--border,#e0e4e9)}',
 '.rfc-list{max-height:300px;overflow:auto}.rfc-row{padding:7px 0;border-bottom:1px solid var(--border,#e0e4e9)}.rfc-scroll{overflow:auto}.rfc-panel button{font:inherit}',
 '@media(max-width:650px){.rfc-grid{grid-template-columns:1fr}.rfc-card strong{font-size:20px}}'
 ].join('\n');d.head.appendChild(s);
}
function metric(title,value,sub,accent=false){
 return '<div class="rfc-card'+(accent?' rfc-accent':'')+'"><b>'+esc(title)+'</b><strong>'+esc(value)+'</strong><div class="rfc-sub">'+esc(sub)+'</div></div>';
}
function panel(html){return '<section class="rfc-panel"><div class="rfc-head"><h3>Фактическое покрытие ТТ</h3><button type="button" data-rfc-refresh>Обновить</button></div>'+html+'</section>';}
function render(x,showManagers=false){
 const p=x.period||{},planned=n(x.planned_points),covered=n(x.covered_points),due=n(x.due_points),dueCovered=n(x.due_covered_points),actual=n(x.actual_points),offplan=n(x.offplan_points);
 const current=p.cutoff<p.to,remaining=Math.max(0,due-dueCovered);
 const denominator=n(x.excused_points)?'Утверждено '+n(x.original_planned_points)+' ТТ · исключено по отпуску или больничному '+n(x.excused_points):'Уникальные клиентские ТТ за весь выбранный период';
 const cards=metric('Посещено по плану к выполнению',covered+' / '+planned+' · '+percent(covered,planned),denominator,true)+
  (current?metric('Выполнение плана к '+day(p.cutoff),dueCovered+' / '+due+' · '+percent(dueCovered,due),'Осталось посетить по сроку: '+remaining):metric('Не посещено из плана',remaining+' ТТ','За выбранный период'))+
  metric('Посещено всего',actual+' ТТ','Включая вне утверждённого плана: '+offplan);
 const manager=(x.manager_rows||[]).map(r=>'<tr><td>'+esc(r.manager)+'</td><td>'+(n(r.planned)?n(r.covered)+' / '+n(r.planned):r.excused?'Нет ТТ к выполнению':'Нет утверждённых ТТ')+(r.excused?' · исключено '+n(r.excused):'')+'</td><td>'+esc(percent(r.covered,r.planned))+'</td><td>'+n(r.actual)+'</td></tr>').join('');
 const missing=(x.missing_due||[]).map(r=>'<div class="rfc-row"><b>'+esc(r.client||'Торговая точка')+'</b><div class="rfc-sub">'+esc([r.manager,r.city,r.address,day(r.first_due)].filter(Boolean).join(' · '))+'</div></div>').join('');
 return panel('<p class="rfc-sub">Период '+day(p.from)+' — '+day(p.to)+' · факт по '+day(p.cutoff)+'</p><div class="rfc-grid">'+cards+'</div>'+
  '<p class="rfc-sub">Отчётов о физических визитах '+n(x.physical_reports)+' · подтверждено '+n(x.confirmed_reports)+' · требуют подтверждения '+n(x.unconfirmed_reports)+(n(x.unresolved_reports)?' · без однозначной ТТ '+n(x.unresolved_reports):'')+'</p>'+
  '<details'+(showManagers?' open':'')+'><summary>По менеджерам</summary><div class="rfc-scroll"><table><thead><tr><th>Менеджер</th><th>Факт / план</th><th>Покрытие</th><th>Всего ТТ</th></tr></thead><tbody>'+manager+'</tbody></table></div></details>'+
  '<details><summary>Не посещены по утверждённому плану к дате · '+remaining+'</summary><div class="rfc-list">'+(missing||'<p class="rfc-sub">'+(due?'Все точки со сроком в выбранном периоде посещены.':'К этой дате нет ТТ к выполнению.')+'</p>')+'</div></details>'+
  '<details><summary>Как считается</summary><p class="rfc-sub">Если все даты визита к ТТ пришлись на зарегистрированный отпуск или больничный, из плана исключаются только ТТ без подтверждённого посещения. Если оставалась рабочая дата, срок считается по первой такой дате. Повторные визиты по одному адресу считаются один раз за период. Звонки, офисные дни и сетевые передачи учитываются отдельно. Посещение подтверждается сохранённым отчётом и GPS или решением руководителя. До 19.08 действовал прежний регламент по сохранённым визитам.</p></details>');
}
async function read(p,who,force){
 const key=keyFor(p,who),hit=cache.get(key);
 if(!force&&hit&&Date.now()-hit.at<TTL)return hit.value;
 if(flights.has(key))return flights.get(key);
 const promise=(async()=>{
  const client=dbx();if(!client?.rpc)throw Error('Источник недоступен');
  const r=await client.rpc('crm_route_period_coverage_v1',{p_from:p.from,p_to:p.to,p_manager:p.manager});
  if(r.error)throw r.error;
  const x=r.data;
  if(x?.version!=='route-period-coverage-v1'||x.period?.from!==p.from||x.period?.to!==p.to||x.period?.manager!==p.manager)throw Error('Неверный период покрытия');
  if(actor()!==who)throw Error('Сессия изменена');
  cache.set(key,{value:x,at:Date.now()});return x;
 })().finally(()=>flights.delete(key));flights.set(key,promise);return promise;
}
function attach(el,period,options={}){
 if(!el)return;
 const who=actor();if(!who)return;
 styles();
 const p={from:period?.from,to:period?.to,manager:period?.manager||'all'};
 if(!p.from||!p.to||p.from<START){el.innerHTML=panel('<p class="rfc-sub">История фактического покрытия доступна с 01.08.2026.</p>');return;}
 const token={};mounts.set(el,token);
 const active=()=>mounts.get(el)===token&&el.isConnected!==false&&actor()===who;
 el.onclick=e=>{if(e.target.closest?.('[data-rfc-refresh]')){e.preventDefault();attach(el,p,{...options,force:true});}};
 const hit=cache.get(keyFor(p,who));
 if(hit&&Date.now()-hit.at<TTL&&!options.force){el.innerHTML=render(hit.value,options.showManagers);options.onData?.(hit.value);return;}
 el.innerHTML=panel('<p class="rfc-sub" role="status">Сверяю утверждённый план и фактические визиты…</p>');
 read(p,who,Boolean(options.force)).then(x=>{if(active()){el.innerHTML=render(x,options.showManagers);options.onData?.(x);}})
  .catch(()=>{if(active())el.innerHTML=panel('<p class="rfc-sub" role="alert">Не удалось рассчитать фактическое покрытие. Повторите обновление.</p>');});
}
w.RESANTA_ROUTE_FACT_COVERAGE_V1=Object.freeze({attach,render});
})(window,document);

