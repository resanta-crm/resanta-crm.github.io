/* Month-by-month approved outlet coverage shared by Routes and GPS Control. */
(function(w){
'use strict';
const cache=new Map(),flights=new Map(),views=new WeakMap();
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk'}).format(new Date());
const actor=()=>{try{return currentProfile?.role==='boss'?currentProfile.id:null;}catch{return null;}};
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const monthName=m=>new Intl.DateTimeFormat('ru-RU',{month:'long',timeZone:'UTC'}).format(new Date(m+'-01T12:00Z'));
const day=x=>String(x||'').slice(0,10).split('-').reverse().join('.');
const pct=(n,total)=>total?(100*n/total).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%':'—';
const active=(host,state)=>host.isConnected!==false&&views.get(host)===state&&actor()===state.actor;
async function read(month,manager,detail,who,force=false){
 const k=[who,month,manager,detail].join('|'),hit=cache.get(k),ttl=month===today().slice(0,7)?60000:600000;
 if(!force&&hit&&Date.now()-hit.at<ttl)return hit.data;
 if(flights.has(k))return flights.get(k);
 const promise=(async()=>{
  const client=typeof db==='undefined'?w.db:db;
  let call=client.rpc('crm_route_month_coverage_v1',{p_month:month+'-01',p_manager:manager,p_detail:detail});
  if(typeof call.abortSignal==='function'&&w.AbortSignal?.timeout)call=call.abortSignal(w.AbortSignal.timeout(18000));
  const {data,error}=await call;
  if(error||data?.uid!==who||actor()!==who||data.period?.from!==month+'-01'||data.period?.manager!==manager||
    !Array.isArray(data.manager_rows)||(detail&&!Array.isArray(data.outlets)))throw Error('coverage');
  cache.set(k,{at:Date.now(),data});return data;
 })().finally(()=>flights.delete(k));
 flights.set(k,promise);return promise;
}
function yearMonths(year){
 const end=today().slice(0,7),months=[];
 for(let i=1;i<=12;i++){const m=year+'-'+String(i).padStart(2,'0');if(m>='2026-08'&&m<=end)months.push(m);}
 return months;
}
function summary(state){
 return state.months.map(m=>{
  const x=state.results.get(m),title=esc(monthName(m));
  if(!x)return '<tr><td>'+title+'</td><td colspan="6">'+(x===null?'Не удалось загрузить. Нажмите «Обновить».':'Загружаем…')+'</td></tr>';
  const partial=x.period.cutoff<x.period.to,remaining=x.planned_points-x.covered_points;
  return '<tr><td><button type="button" data-mc-month="'+m+'" aria-expanded="'+(state.selected===m)+'">'+title+'</button>'+
   (partial?'<small>Факт по '+day(x.period.cutoff)+'</small>':'')+'</td><td>'+pct(x.routed_clients,x.base_clients)+'<small>'+(x.base_clients==null?'—':x.routed_clients+' из '+x.base_clients+' · только прозвон '+x.call_only_clients)+'</small></td><td>'+(x.original_planned_points??x.planned_points)+
   (x.excused_points?'<small>К выполнению '+x.planned_points+' · исключено '+x.excused_points+'</small>':'')+'</td><td>'+x.covered_points+' из '+x.planned_points+'</td><td>'+
   pct(x.covered_points,x.planned_points)+'</td><td>'+pct(remaining,x.planned_points)+'<small>'+remaining+' ТТ</small></td><td>'+x.offplan_points+'</td></tr>';
 }).join('');
}
function mapLink(date,manager){
 return '<a href="./assets/gps-viewer-v2360.html?v=day11#day='+encodeURIComponent(date)+'&amp;worker='+encodeURIComponent(manager)+'" target="_blank" rel="noopener noreferrer">'+esc(day(date))+'</a>';
}
function outletList(state){
 const cutoff=state.detail.period.cutoff,query=state.search.trim().toLocaleLowerCase('ru');
 const excused=state.status==='excused',outlets=excused?state.detail.excused_outlets||[]:state.detail.outlets;
 const visible=outlets.filter(o=>(excused||state.status==='all'||(state.status==='visited'?!!o.visited:!o.visited&&(state.status==='due'?o.due<=cutoff:o.due>cutoff)))&&
  (!query||[o.client,o.city,o.address,o.manager].join(' ').toLocaleLowerCase('ru').includes(query)));
 return '<p class="rfc-sub">Торговых точек · '+visible.length+'</p>'+(visible.length?'<div class="mc-list"><table><thead><tr><th>Торговая точка</th><th>Менеджер</th><th>'+(excused?'Первая дата плана':'Дата к выполнению')+'</th><th>'+(excused?'Статус':'Первый визит в месяце')+'</th></tr></thead><tbody>'+
  visible.map(o=>'<tr><td>'+esc(o.client||'Торговая точка')+'<small>'+esc([o.city,o.address].filter(Boolean).join(', '))+'</small></td><td>'+esc(o.manager)+'</td><td>'+mapLink(o.due,o.manager)+'</td><td>'+
  (excused?'Исключена по отсутствию':o.visited?mapLink(o.visited,o.manager):o.due>cutoff?'Срок впереди':'Визит не подтверждён')+'</td></tr>').join('')+'</tbody></table></div>':'');
}
function detail(state){
 if(!state.selected)return '';
 const x=state.detail,m=state.selected;
 let body=x?'<p>'+x.covered_points+' из '+x.planned_points+' ТТ по плану месяца · '+pct(x.covered_points,x.planned_points)+' · осталось '+pct(x.planned_points-x.covered_points,x.planned_points)+'</p>':'';
 if(x?.base_clients!=null)body+='<p>В маршруте '+x.routed_clients+' из '+x.base_clients+' клиентов · '+pct(x.routed_clients,x.base_clients)+'. Только прозвон · '+x.call_only_clients+'.</p>';
 if(x?.excused_points)body+='<p>Утверждено '+x.original_planned_points+' ТТ. Исключено по отпуску или больничному · '+x.excused_points+'.</p>';
 if(x&&x.period.cutoff<x.period.to)body+='<p>К '+day(x.period.cutoff)+' срок наступил у '+x.due_points+' ТТ. Посещено из них '+x.due_covered_points+' ('+pct(x.due_covered_points,x.due_points)+').</p>';
 if(x)body+='<div class="mc-scroll"><table><thead><tr><th>Менеджер</th><th>В маршруте, % базы</th><th>Посещено из плана</th><th>Выполнение</th><th>Осталось</th><th>Вне плана</th></tr></thead><tbody>'+
  x.manager_rows.map(r=>'<tr><td>'+esc(r.manager)+(r.calendar_checks?'<small>Сверить с отсутствиями · '+r.calendar_checks+' отч.</small>':'')+'</td><td>'+pct(r.routed_clients,r.base_clients)+'<small>'+(r.base_clients==null?'—':r.routed_clients+' из '+r.base_clients+' · только прозвон '+r.call_only_clients)+'</small></td><td>'+r.covered+' из '+r.planned+(r.excused?'<small>Исключено · '+r.excused+'</small>':'')+'</td><td>'+pct(r.covered,r.planned)+'</td><td>'+pct(r.planned-r.covered,r.planned)+'</td><td>'+(r.actual-r.covered)+'</td></tr>').join('')+'</tbody></table></div>'+
  '<div class="mc-controls"><label>Показать ТТ <select data-mc-status>'+[['all','В плане к выполнению'],['visited','Посещены'],['due','Визит не подтверждён к сроку'],['future','Срок впереди'],['excused','Исключены по отсутствию · '+(x.excused_points||0)]].map(([key,title])=>
   '<option value="'+key+'"'+(key===state.status?' selected':'')+'>'+title+'</option>').join('')+'</select></label><label>Поиск <input data-mc-search type="search" value="'+esc(state.search)+'" placeholder="Клиент, город или адрес"></label></div><div data-mc-list>'+outletList(state)+'</div>';
 return '<section class="mc-detail"><h4>'+esc(monthName(m))+' '+m.slice(0,4)+'</h4>'+(body||'<p role="status">'+(state.detailError?'Расшифровка недоступна. Нажмите «Обновить».':'Загружаем торговые точки…')+'</p>')+'</section>';
}
function paint(host,state){
 if(!active(host,state))return;
 const years=[];for(let y=+today().slice(0,4);y>=2026;y--)years.push(y);
 host.innerHTML='<section class="rfc-panel mc"><div class="mc-controls"><h3>Маршруты по месяцам</h3><label>Год <select data-mc-year>'+years.map(y=>'<option'+(String(y)===state.year?' selected':'')+'>'+y+'</option>').join('')+
  '</select></label><button type="button" data-mc-refresh>Обновить</button></div><p class="rfc-sub">'+esc(state.manager==='all'?'Все доступные менеджеры':state.manager)+
  ' · охват по текущей базе рабочих и потенциальных клиентов. Задачи на прозвон без визита показаны отдельно.</p><div class="mc-scroll"><table><thead><tr>'+
  ['Месяц','В маршруте, % базы','Утверждено ТТ','Посещено из плана','Выполнение','Осталось от плана','Посещено вне плана'].map(h=>'<th scope="col">'+h+'</th>').join('')+
  '</tr></thead><tbody>'+summary(state)+'</tbody></table></div><p class="rfc-sub">Если все даты визита к ТТ пришлись на зарегистрированный отпуск или больничный, из плана исключаются только точки без подтверждённого посещения. До 19.08.2026 действовал прежний порядок подтверждения по сохранённому отчёту.</p>'+detail(state)+'</section>';
}
async function loadDetails(host,state,month,force){
 const token=++state.detailVersion;state.selected=month;state.detail=null;state.detailError=false;state.search='';state.status='all';paint(host,state);
 if(!month)return;
 try{const x=await read(month,state.manager,true,state.actor,force);if(token===state.detailVersion)state.detail=x;}
 catch{if(token===state.detailVersion)state.detailError=true;}
 if(token===state.detailVersion){paint(host,state);host.querySelector('.mc-detail')?.scrollIntoView?.({block:'nearest'});}
}
async function loadMonths(host,state,force){
 const version=++state.version;state.months=yearMonths(state.year);state.results=new Map();paint(host,state);
 for(const m of state.months){
  if(version!==state.version||!active(host,state))return;
  let x=null;try{x=await read(m,state.manager,false,state.actor,force);}catch{}
  if(version!==state.version||!active(host,state))return;
  state.results.set(m,x);
  const body=host.querySelector('.mc-scroll tbody');if(body)body.innerHTML=summary(state);
 }
}
function attach(host,manager='all',year=today().slice(0,4)){
 if(!host)return;
 if(!actor()){views.delete(host);host.replaceChildren();return;}
 year=Math.max(2026,Math.min(Number(year)||2026,+today().slice(0,4)));
 const prev=views.get(host);if(prev?.actor===actor()&&prev.manager===manager)return;
 const state={actor:actor(),manager,year:String(year),selected:'',months:[],results:new Map(),version:0,detailVersion:0};
 views.set(host,state);
 host.onclick=e=>{
  if(!active(host,state))return;
  const button=e.target.closest('[data-mc-month]');if(button){const m=button.dataset.mcMonth;loadDetails(host,state,state.selected===m?'':m,false);return;}
  if(e.target.closest('[data-mc-refresh]')){if(state.selected)loadDetails(host,state,state.selected,true);loadMonths(host,state,true);}
 };
 host.onchange=e=>{
  if(!active(host,state))return;
  if(e.target.matches('[data-mc-year]')){state.year=e.target.value;state.detailVersion++;state.selected='';state.detail=null;loadMonths(host,state,false);}
  if(e.target.matches('[data-mc-status]')){state.status=e.target.value;host.querySelector('[data-mc-list]').innerHTML=outletList(state);}
 };
 host.oninput=e=>{if(active(host,state)&&e.target.matches('[data-mc-search]')){state.search=e.target.value;host.querySelector('[data-mc-list]').innerHTML=outletList(state);}};
 loadMonths(host,state,false);
}
w.crmMonthlyRouteCoverage={attach};
})(window);
