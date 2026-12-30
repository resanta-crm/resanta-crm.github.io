/* RESANTA GPS Director 360° · Uni AI / Uni X v1. Native routes and GPS remain unchanged. */
(function(w,d){
'use strict';
if(w.RESANTA_GPS_DIRECTOR360_V1)return;
const VERSION='2026.11.09-gps360-filter-speed-v4',ID='gps360-director-v1',CSS='gps360-director-style-v1';
const MANAGERS=['Ачинович','Руднев','Шкуран'];
let mode,selectedDay,dayResult=null,dayRequest=null,dayError='',nextRefresh;
const minskClock=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Minsk'});
const at=value=>value?minskClock.format(new Date(value)):'—';
let filters=null,data=null,busy=false,detailMode='closed',detailManager='all',visitScope='new',stopScope='open',caseStates={},editingStop='',notice='',lastKey='',reloadPending=false,refreshTimer=0;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=v=>(Number(v)||0).toLocaleString('ru-RU',{maximumFractionDigits:1});
const n=v=>Number(v)||0;
const pct=(v,t)=>t?Math.round(n(v)/n(t)*100)+'%':'—';
const day=v=>/^\d{4}-\d{2}-\d{2}$/.test(String(v))?v.slice(8,10)+'.'+v.slice(5,7):String(v||'—');
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const minus=(s,k)=>{const x=new Date(s+'T12:00:00Z');x.setUTCDate(x.getUTCDate()-k);return x.toISOString().slice(0,10)};
const profile=()=>{try{return typeof currentProfile!=='undefined'?currentProfile:w.currentProfile}catch(_){return w.currentProfile}};
const viewer=()=>{try{return typeof currentUser!=='undefined'?currentUser:w.currentUser}catch(_){return w.currentUser}};
const allowed=()=>profile()?.role==='boss'&&['payushin_ar@resanta.ru','sidarovich_kn@resanta.ru'].includes(String(profile()?.email||viewer()?.email||'').toLowerCase());
const dbx=()=>{try{return typeof db!=='undefined'?db:w.db}catch(_){return w.db}};
const panel=()=>d.getElementById('gps-director-view-v236427');
const root=()=>d.getElementById(ID);
const isActive=()=>allowed()&&panel()?.style?.display!=='none'&&d.getElementById('page-gps-control')?.classList?.contains('active');
const base=()=>({from:d.getElementById('gps-dir-from-v236427')?.value||minus(today(),6),to:d.getElementById('gps-dir-to-v236427')?.value||today(),manager:'all'});
function css(){
 if(d.getElementById(CSS))return;
 const s=d.createElement('style');s.id=CSS;
 s.textContent=[
 '#gps360-director-v1{color:var(--text,#111827);font-family:inherit}',
 '#gps360-director-v1 *{box-sizing:border-box}',
 '#gps360-director-v1 h2{font-size:22px;font-weight:850;color:var(--text,#111827);margin:0 0 3px}',
 '#gps360-director-v1 h3{font-size:16px;color:var(--text,#111827);margin:0 0 4px}',
 '#gps360-director-v1 .g-muted{font-size:11px;color:var(--sub,#6b7280);line-height:1.55}',
 '#gps360-director-v1 .g-header,#gps360-director-v1 .g-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
 '#gps360-director-v1 .g-header{margin-bottom:12px}',
 '#gps360-director-v1 .g-controls,#gps360-director-v1 .g-nav,#gps360-director-v1 .g-tabs{display:flex;gap:7px;align-items:end;flex-wrap:wrap}',
 '#gps360-director-v1 .g-nav{margin:11px 0 13px;align-items:center}',
 '#gps360-director-v1 .g-controls label{font-size:10px;font-weight:750;color:#6d7e93;display:flex;flex-direction:column;gap:4px}',
 '#gps360-director-v1 .g-controls label[hidden]{display:none}',
 '#gps360-director-v1 .g-day-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:8px;margin:12px 0}',
 '#gps360-director-v1 .g-day-facts div{min-width:0;padding:10px;background:var(--bg,#f4f7fb);border-radius:8px}',
 '#gps360-director-v1 .g-day-facts dt{color:var(--sub,#53657a);font-size:12px}',
 '#gps360-director-v1 .g-day-facts dd{margin:4px 0 0;font-weight:650;font-variant-numeric:tabular-nums}',
 '#gps360-director-v1 select,#gps360-director-v1 input,#gps360-director-v1 textarea{border:1px solid #d7e0ec;border-radius:9px;background:var(--card,#fff);color:#263a57;padding:9px;font:inherit;font-size:11px;max-width:100%}',
 '#gps360-director-v1 input[type=date]{max-width:147px}',
 '#gps360-director-v1 textarea{width:100%;min-height:65px}',
 '#gps360-director-v1 button{border:1px solid var(--border,#e0e4e9);border-radius:8px;background:var(--card,#fff);color:var(--a,#185fa5);padding:9px 12px;cursor:pointer;font-size:11px;font-weight:800}',
 '#gps360-director-v1 button:hover{background:#edf5ff}',
 '#gps360-director-v1 button:disabled{opacity:.5;cursor:not-allowed}',
 '#gps360-director-v1 button.g-primary{background:var(--a,#185fa5);border-color:var(--a,#185fa5);color:#fff}',
 '#gps360-director-v1 button[aria-pressed=true]{background:#e7f0ff;border-color:#70a3e9}',
 '#gps360-director-v1 .g-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:11px}',
 '#gps360-director-v1 .g-card,#gps360-director-v1 .g-box{background:var(--card,#fff);border:1px solid var(--border,#e0e4e9);border-radius:12px;padding:16px 14px;min-width:0;margin-bottom:11px}',
 '#gps360-director-v1 .g-card small{font-size:10px;color:var(--sub,#6b7280);display:block;line-height:1.45}',
 '#gps360-director-v1 .g-card strong{font-size:26px;letter-spacing:-.5px;color:var(--text,#111827);display:block;margin:9px 0 5px}',
 '#gps360-director-v1 .g-card-label{display:flex;align-items:center;justify-content:space-between;gap:5px}',
 '#gps360-director-v1 .g-help{position:relative}#gps360-director-v1 .g-help summary{cursor:pointer;color:var(--a,#185fa5)}',
 '#gps360-director-v1 .g-help summary{padding:4px;list-style:none}#gps360-director-v1 .g-help summary::-webkit-details-marker{display:none}',
 '#gps360-director-v1 .g-help p{position:absolute;z-index:2;right:0;width:min(235px,65vw);padding:9px;background:var(--card,#fff);border:1px solid var(--border,#e0e4e9);border-radius:8px;font-size:12px;box-shadow:0 4px 14px #12243619}',
 '#gps360-director-v1 .g-count{margin:9px 0 5px;padding:0;border:0;font-size:26px;color:var(--a,#185fa5);text-align:left}',
 '#gps360-director-v1 .g-brief{background:#edf4ff;border:1px solid #cbddf6;border-radius:12px;padding:14px;margin-bottom:11px}',
 '#gps360-director-v1 .g-brief p{font-size:12px;line-height:1.55;margin:7px 0}',
 '#gps360-director-v1 table{width:100%;border-collapse:collapse;font-size:12px}',
 '#gps360-director-v1 th,#gps360-director-v1 td{text-align:left;padding:10px 8px;border-bottom:1px solid #e7edf5}',
 '#gps360-director-v1 th{font-size:11px;color:#73839a}',
 '#gps360-director-v1 .g-scroll{overflow-x:auto}#gps360-director-v1 .g-scroll table{min-width:575px}',
 '#gps360-director-v1 .g-day-table{font-variant-numeric:tabular-nums}#gps360-director-v1 .g-day-table tr[data-day-row]{cursor:pointer}#gps360-director-v1 .g-day-table tr[data-day-row]:hover,#gps360-director-v1 .g-day-table tr:focus-within{background:var(--bg,#f4f7fb)}',
 '#gps360-director-v1 .g-day-table a{color:var(--a,#185fa5);font-weight:750}#gps360-director-v1 .g-day-table small{display:block;color:var(--sub,#53657a);margin-top:4px}#gps360-director-v1 .g-day-table td:last-child{max-width:250px;line-height:1.55}',
 '#gps360-director-v1 .g-warn{padding:10px 12px;background:var(--card,#fff)aee;border:1px solid #edce99;border-radius:9px;color:#825922;font-size:11px;line-height:1.5;margin-bottom:12px}',
 '#gps360-director-v1 .g-detail{background:#f9fcff;border:1px solid #c9dced;border-radius:9px;padding:12px;margin-top:10px}',
 '#gps360-director-v1 .g-detail[hidden]{display:none}',
 '#gps360-director-v1 .g-line{border-bottom:1px solid #e8eff7;padding:10px 0;font-size:11px}',
 '#gps360-director-v1 .g-line:last-child{border-bottom:0}',
 '#gps360-director-v1 .g-choice{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:8px}',
 '#gps360-director-v1 .g-choice label{font-size:11px;font-weight:700}',
 '#gps360-director-v1 .g-choice label>*{display:block;width:100%;margin-top:5px}',
 '#gps360-director-v1 .g-pill{border-radius:16px;background:#edf4fb;color:#25537f;padding:4px 8px;font-size:10px}',
 '@media(max-width:900px){#gps360-director-v1 .g-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}',
 '@media(max-width:410px){#gps360-director-v1 .g-grid{grid-template-columns:1fr}}'
 ].join('');
 d.head.appendChild(s);
}
function mount(){
 if(!allowed())return null;const p=panel();if(!p)return null;
 let el=root();if(el)return el;
 css();filters=filters||base();
 selectedDay=selectedDay||today();
 mode=mode||(filters.from===filters.to||filters.to===today()?'day':'period');
 if(filters.from===filters.to)selectedDay=filters.to;
 const nav=p.querySelector('.gps-director-jump');if(nav)nav.style.display='none';
 const legacy=d.createElement('div');legacy.id='gps360-legacy-v1';legacy.style.display='none';
 if(nav){while(nav.nextSibling)legacy.appendChild(nav.nextSibling)}
 else{while(p.firstChild)legacy.appendChild(p.firstChild)}
 p.appendChild(legacy);el=d.createElement('section');el.id=ID;p.insertBefore(el,legacy);return el;
}
function sync(){
 for(const [id,v] of [['gps-dir-from-v236427',filters.from],['gps-dir-to-v236427',filters.to],
  ['gps-dir-manager-v236427',filters.manager]]){
  const el=d.getElementById(id);if(el)el.value=v;
 }
}
function card(label,value,help,action){
 const info='<details class="g-help"><summary aria-label="Пояснение: '+esc(label)+'">✦</summary><p>'+esc(help)+'</p></details>';
 return '<div class="g-card"><div class="g-card-label"><small>'+esc(label)+'</small>'+info+'</div>'+
  (action?'<button type="button" class="g-count" data-g360-details="'+action+'">'+num(value)+'</button>':'<strong>'+num(value)+'</strong>')+'</div>';
}
const directorCase=x=>caseStates[String(x.route_plan_id||'')]||null;
const caseState=x=>directorCase(x)?.case_state||'new';
const coordinateCase=x=>x.issue==='coords_review';
const closedVisit=x=>!x.day_active&&!coordinateCase(x)&&caseState(x)==='closed';
const closedCount=()=>data?.cases?.filter(closedVisit).length||0;
const openReview=()=>Math.max(0,Number(data?.kpi?.review||0)-closedCount());
const managerOpen=x=>Math.max(0,Number(x?.attention_visits||0)-(data?.cases||[]).filter(c=>c.manager===x.manager_name&&closedVisit(c)).length);
function visitDetails(payload){
 const all=(payload.cases||[]).filter(x=>(detailManager==='all'||x.manager===detailManager)&&
  (detailMode==='coords'?coordinateCase(x):!coordinateCase(x)));
 const rows=all.filter(x=>visitScope==='all'||caseState(x)===visitScope).slice(0,80);
 const labels={coords_review:'Уточнить положение ТТ на карте',report_without_gps:'Отчёт есть, GPS не подтвердил',gps_without_report:'GPS есть, отчёта нет',no_evidence:'Не хватает независимых GPS-данных'};
 const tabs=[['new','Новые'],['in_progress','На проверке'],['closed','Закрытые'],['all','История']];
 return '<div class="g-tabs">'+tabs.map(([id,title])=>'<button type="button" data-g360-visit-scope="'+id+'" '+(visitScope===id?'class="g-primary"':'')+'>'+title+' · '+num(id==='all'?all.length:all.filter(x=>caseState(x)===id).length)+'</button>').join('')+'</div>'+
 '<div class="g-scroll"><table><thead><tr><th>Дата / менеджер</th><th>Торговая точка</th><th>Что проверить</th><th>Решение</th></tr></thead><tbody>'+
 (rows.length?rows.map(x=>{
 const d=directorCase(x),closed=caseState(x)==='closed';
 return '<tr><td>'+day(x.date)+'<div class="g-muted">'+esc(x.manager)+'</div></td><td><b>'+esc(x.client||'ТТ')+
 '</b><div class="g-muted">'+esc([x.city,x.address].filter(Boolean).join(', '))+'</div></td>'+
 '<td>'+esc(labels[x.issue]||'Требует проверки')+(x.day_active?' · день продолжается':'')+'</td>'+
 '<td><b style="color:'+(closed?'#16804a':'#905f14')+'">'+(closed?'✓ Разбор закрыт':caseState(x)==='in_progress'?'На проверке':'Новый случай')+'</b>'+
 (d?.comment?'<p class="g-muted">'+esc(d.comment)+'</p>':'')+
 '<div class="g-nav"><button type="button" data-gps-brief-case="'+esc(x.route_plan_id)+'">'+(closed?'История и доказательства':'Разобрать →')+'</button>'+
 (x.workday_id?'<button type="button" data-g360-case-map="'+esc(x.workday_id)+'" data-g360-plan="'+esc(x.route_plan_id)+'">Карта</button>':'')+
 '</div></td></tr>';
 }).join(''):'<tr><td colspan="4">В этом статусе случаев нет.</td></tr>')+'</tbody></table></div>';
}
const stopClosed=x=>['technical_verified','work_related','home_related','no_issue','forgot_end_day'].includes(x.review_action);
function stopDetails(payload){
 const all=(payload.stops||[]).filter(x=>detailManager==='all'||x.manager===detailManager);
 const matches=(x,id)=>id==='all'||(id==='closed'?stopClosed(x):id==='new'?!x.review_action:!stopClosed(x));
 const list=all.filter(x=>matches(x,stopScope)).slice(0,60);
 const labels={investigate:'На разборе',technical_verified:'Техническая подтверждена',work_related:'Рабочая',home_related:'Дом / старт',no_issue:'Без замечаний',forgot_end_day:'Забыл завершить GPS-день · закрыто'};
 const tabs=[['new','Новые'],['open','На проверке'],['closed','Закрытые'],['all','История']];
 return '<p class="g-muted">Здесь доступны прежние решения и GPS-остановки от 5 минут. Стоянки для разбора свыше 30 минут показаны в карточке дня.</p>'+
 '<div class="g-tabs">'+tabs.map(([id,title])=>'<button type="button" data-g360-stop-scope="'+id+'" '+(stopScope===id?'class="g-primary"':'')+'>'+title+' · '+num(all.filter(x=>matches(x,id)).length)+'</button>').join('')+'</div>'+
 (list.length?list.map(x=>{
  const id=x.workday_id+'|'+x.seq,closed=stopClosed(x);
  const suggest=String(x.review_comment||'').toLowerCase().includes('выключить')&&Number(x.minutes)>=60;
  return '<div class="g-line"><div class="g-head"><span><b>'+esc(x.manager)+'</b> · '+day(x.date)+
   ' · '+num(x.minutes)+' мин · остановка №'+num(x.seq)+'</span>'+
   '<span class="g-pill">'+esc(labels[x.review_action]||'Неопознанная')+'</span></div>'+
   (x.review_comment?'<p class="g-muted">Решение: '+esc(x.review_comment)+'</p>':'')+
   '<div class="g-nav"><button type="button" data-g360-map="'+esc(x.workday_id)+'" data-g360-map-seq="'+esc(x.seq)+'">Показать на карте</button>'+
   (!closed?'<button type="button" data-g360-stop="'+esc(id)+'">Принять решение</button>':'')+'</div>'+
   (editingStop===id?'<div class="g-choice"><label>Решение<select id="g360-review-action">'+
   [['investigate','Проверить причину'],['forgot_end_day','Забыл завершить GPS-день (закрыть)'],['technical_verified','Подтверждённая техническая'],
   ['work_related','Рабочая остановка'],['home_related','Дом / старт'],['no_issue','Без замечаний']].map(([action,title])=>
    '<option value="'+action+'" '+(suggest&&action==='forgot_end_day'?'selected':'')+'>'+title+'</option>').join('')+'</select></label>'+
   '<label>Срок проверки<input type="date" id="g360-review-due" min="'+today()+'"></label>'+
   '<label style="grid-column:1/-1">Комментарий (не менее 8 символов)<textarea id="g360-review-comment">'+esc(x.review_comment||'')+'</textarea></label>'+
   '<button type="button" class="g-primary" data-g360-save="'+esc(id)+'">Сохранить решение</button></div>':'')+'</div>';
 }).join(''):'<p class="g-muted">В выбранном статусе стоянок нет.</p>');
}
function viewSwitch(){
 return '<div class="g-nav" role="group" aria-label="Вид сводки">'+[['day','День'],['period','Период'],['months','По месяцам']].map(([key,title])=>
  '<button type="button" data-g360-mode="'+key+'" aria-pressed="'+(mode===key)+'">'+title+'</button>').join('')+'</div>';
}
function dayChecks(row,dayKey,asOf){
 const notes=[],current=dayKey===today(),live=current&&row.active;
 if(!row.sessions.length){
  if(row.planned>0||row.covered>0)notes.push('Нет GPS-сеанса');
 }else if(!row.last_fix){
  notes.push(live&&Date.parse(asOf)-Date.parse(row.started)<=300000?'Ожидаем первую GPS-отметку':'Нет GPS-отметок');
 }else if(live&&Date.parse(asOf)-Date.parse(row.last_fix)>300000)notes.push('Нет новых координат · '+Math.floor((Date.parse(asOf)-Date.parse(row.last_fix))/60000)+' мин');
 if(row.calendar_checks)notes.push('Сверить календарь · отчётов в дни отсутствия: '+num(row.calendar_checks));
 if(row.refreshing)notes.push('Остановки уточняются');
 if(!row.refreshing&&row.check_visits)notes.push('Сверить GPS визитов');
 if(!row.refreshing&&row.covered>0&&!row.arrival)notes.push('Уточнить время первой ТТ');
 if(!row.refreshing&&row.long_stop)notes.push('Разобрать стоянку свыше 30 мин');
 if(!live&&(!current||row.sessions.length)&&row.planned>row.covered)notes.push('Сверить оставшиеся ТТ · '+(row.planned-row.covered));
 if(row.sessions.length>1)notes.push('Несколько GPS-сеансов');
 if(notes.length)return notes;
 return [!row.sessions.length&&!row.planned?(row.excused?'Нет ТТ к выполнению':'Нет данных о маршруте'):live?'День продолжается':'Нет отмеченных вопросов'];
}
function mapHref(date,manager,session){
 const base='./assets/gps-viewer-v2360.html?v=day11';
 return session?base+'&amp;workday='+encodeURIComponent(session.id):base+'#day='+encodeURIComponent(date)+'&amp;worker='+encodeURIComponent(manager);
}
function dayRows(result){
 return result.rows.map(row=>{
  const sessions=row.sessions,href=mapHref(result.day,row.manager,sessions[0]);
  const segments=sessions.length>1?'<small>Сеансы · '+sessions.map(s=>'<a href="'+mapHref(result.day,row.manager,s)+'" target="_blank" rel="noopener noreferrer">'+at(s.start)+'</a>').join(' · ')+'</small>':'';
  return '<tr data-day-row><td><a data-day-map-link href="'+href+'" target="_blank" rel="noopener noreferrer" aria-label="'+
   esc('Открыть карту · '+row.manager+' · '+result.day)+'">'+esc(row.manager)+'</a>'+segments+'</td><td>'+at(row.started)+'</td><td>'+
   (row.refreshing?'Уточняется':at(row.arrival))+'</td><td>'+(row.planned==null?'Нет данных':row.planned?num(row.covered)+' из '+num(row.planned):row.excused?'Нет ТТ к выполнению':'Нет плана')+(row.excused?'<small>Исключено по отсутствию · '+num(row.excused)+'</small>':'')+'</td><td>'+
   at(row.last_fix)+'</td><td>'+dayChecks(row,result.day,result.as_of).map(esc).join('<br>')+'</td></tr>';
 }).join('');
}
function renderDay(el){
 const result=dayResult&&dayResult.uid===profile()?.id&&dayResult.day===selectedDay?dayResult:null;
 el.innerHTML='<div class="g-header"><h2>Сводка руководителя</h2><div class="g-controls"><label>Дата<input data-g360-day type="date" value="'+esc(selectedDay)+'" max="'+today()+'"></label>'+
  '<button type="button" data-g360-load '+(dayRequest?'disabled':'')+'>'+(dayRequest?'Обновляем…':'Обновить')+'</button></div></div>'+viewSwitch()+
  (dayError?'<p role="alert" class="g-warn">'+esc(dayError)+'</p>':'')+
  (!result?(dayError?'':'<p role="status">Загружаем сводку за день…</p>'):
   '<section class="g-box"><h3>Менеджеры за '+day(result.day)+'</h3><div class="g-scroll"><table class="g-day-table"><thead><tr>'+
   ['Менеджер','Начало GPS-сеанса','У первой плановой ТТ','Посещено из плана','Последняя GPS','Что проверить'].map(h=>'<th scope="col">'+h+'</th>').join('')+
   '</tr></thead><tbody>'+dayRows(result)+'</tbody></table></div><p class="g-muted">'+
   (result.rows.length?'Время по Минску. Прочерк означает, что время не подтверждено.':'Нет доступных менеджеров.')+' Обновлено в '+at(result.as_of)+'.</p></section>');
}
async function loadDay(force){
 const date=selectedDay,actor=profile()?.id;
 if(!actor)return false;
 if(dayRequest?.day===date&&dayRequest.actor===actor)return;
 dayRequest?.controller.abort();clearTimeout(nextRefresh);
 const fresh=dayResult?.day===date&&dayResult.uid===actor&&Date.now()-dayResult.loadedAt<60000;
 if(!force&&fresh&&!dayError){dayRequest=null;render();scheduleDayRefresh();return true;}
 const request={day:date,actor,controller:new AbortController()};
 dayRequest=request;dayError='';render();
 const timeout=setTimeout(()=>request.controller.abort(),15000);
 try{
  let call=dbx().rpc('crm_gps_director_day_rows_v1',{p_day:date});
  if(typeof call.abortSignal==='function')call=call.abortSignal(request.controller.signal);
  const {data:result,error}=await call;
  if(error||result?.uid!==actor||result?.day!==date||!Array.isArray(result.rows))throw Error('response');
  if(dayRequest===request&&profile()?.id===actor&&allowed())dayResult={...result,loadedAt:Date.now()};
 }catch{if(dayRequest===request){dayResult=null;dayError='Не удалось загрузить сводку. Нажмите «Обновить».';}}
 finally{clearTimeout(timeout);if(dayRequest===request){dayRequest=null;if(mode==='day'&&allowed()){render();scheduleDayRefresh();}}}
}
function scheduleDayRefresh(){
 clearTimeout(nextRefresh);
 if(mode==='day'&&selectedDay===today())nextRefresh=setTimeout(()=>{
  if(mode==='day'&&isActive()&&!d.hidden)loadDay(true);
 },60000);
}
function render(){
 const el=mount();if(!el)return false;const dayReview=el.querySelector('[data-g360-day-review]');const f=filters,k=data?.kpi||{};const diagnosticsOpen=el.querySelector('[data-g360-diagnostics]')?.open===true;
 if(mode==='day'){renderDay(el);return true;}
 if(mode==='months'){
  if(!el.querySelector('[data-g360-monthly]'))el.innerHTML='<h2>Сводка руководителя</h2>'+viewSwitch()+'<div data-g360-monthly></div>';
  w.crmMonthlyRouteCoverage.attach(el.querySelector('[data-g360-monthly]'));return true;
 }
 const managers=data?.managers||[];
 const options='<option value="all">Все менеджеры</option>'+MANAGERS.map(x=>
  '<option value="'+esc(x)+'" '+(f.manager===x?'selected':'')+'>'+esc(x)+'</option>').join('');
 let html='<div class="g-header"><div><h2>GPS · Директорский обзор</h2>'+
 '</div><div class="g-controls"><label>Период с<input data-g360-filter="from" type="date" value="'+esc(f.from)+'" max="'+today()+'"></label>'+
 '<label>по<input data-g360-filter="to" type="date" value="'+esc(f.to)+'" max="'+today()+'"></label>'+
 '<label>Менеджер<select data-g360-filter="manager">'+options+'</select></label>'+
 '<button type="button" class="g-primary" data-g360-load '+(busy?'disabled':'')+'>'+(busy?'Загружаю…':'Показать')+'</button>'+
 '<button type="button" data-g360-export>Excel</button></div></div>'+
 viewSwitch()+'<div class="g-nav"><button type="button" data-g360-details="visits">Спорные ТТ</button>'+
 '<button type="button" data-g360-details="stops">История стоянок и решений</button>'+
 (data&&w.RESANTA_GPS_DAY_REVIEW_V1?'<button type="button" data-g360-show-days="all">Рабочие дни</button>'+
  '<button type="button" data-g360-show-days="early">Ранние завершения</button>':'')+'</div>';
 if(notice)html+='<div class="'+(notice.startsWith('✓')?'g-brief':'g-warn')+'" role="status">'+esc(notice)+'</div>';
 if(!data){el.innerHTML=html+'<section class="g-box"><h3>Проверяю GPS-сводку…</h3><p class="g-muted">Данные берутся из сохранённых GPS-треков. Исходные данные не меняются.</p></section>';return true}
 html+='<div data-g360-fact-coverage></div><details class="g-box" data-g360-diagnostics'+(diagnosticsOpen?' open':'')+'><summary><b>Детали завершённых GPS-дней</b></summary><p class="g-muted">Здесь учитываются записи маршрута. Текущий день и уникальные ТТ показаны в сводке за период.</p><div class="g-grid" id="g360-summary">'+
 card('Записей маршрута в GPS',k.planned,'Согласованные торговые точки за завершённые рабочие дни. Повторные записи одной ТТ учитываются отдельно.')+
 card('Записей с отчётом',k.reports,pct(k.reports,k.planned)+' записей GPS-дней имеют отчёт. Покрытие уникальных ТТ показано вверху.')+
 card('На разбор руководителю',openReview(),'Спорные визиты за завершённые дни. До 500 м от выбранной ТТ допустимо при надёжной GPS-отметке отчёта.','visits')+
 card('Нет координат ТТ',k.no_coordinates,'Точки, для которых менеджеру нужно подтвердить положение на карте.','coords')+'</div>'+
 '<section class="g-box"><h3>Менеджеры · детализация по нажатию</h3>'+
 '<div class="g-scroll"><table><thead><tr><th>Менеджер</th><th>GPS-записи / с отчётом</th>'+
 '<th>На разбор</th><th>Нет координат</th><th>Неопознанные GPS-остановки от 5 мин</th><th></th></tr></thead><tbody>'+
 managers.map(x=>'<tr><td><b>'+esc(x.manager_name)+'</b></td><td>'+(n(x.planned)||n(x.reports)?num(x.planned)+' / '+num(x.reports):'Нет записей плана за завершённые GPS-дни')+'</td>'+
 '<td>'+num(managerOpen(x))+'</td><td>'+num(x.no_coordinates)+'</td>'+
 '<td>'+num(x.unidentified_stops)+'</td>'+
 '<td><button type="button" data-g360-manager="'+esc(x.manager_name)+'">Подробнее →</button></td></tr>').join('')+
 '</tbody></table></div></section></details>';
 if(w.RESANTA_GPS_DAY_REVIEW_V1)html+='<section class="g-box" data-g360-day-review></section>';
 html+='<section class="g-box"'+(detailMode==='closed'?' hidden':'')+'>'+
 '<div id="g360-detail" class="g-detail" '+(detailMode==='closed'?'hidden':'')+'>'+
 '<div class="g-head"><h4>'+(detailMode==='stops'?'Разбор стоянок':detailMode==='coords'?'Торговые точки без координат':'Разбор торговых точек')+
 (detailManager==='all'?' · все менеджеры':' · '+esc(detailManager))+'</h4>'+
 '<button type="button" data-g360-close>Свернуть</button></div>'+
 (detailMode==='stops'?stopDetails(data):visitDetails(data))+'</div></section>';
 el.innerHTML=html;
 w.RESANTA_ROUTE_FACT_COVERAGE_V1?.attach(el.querySelector('[data-g360-fact-coverage]'),{from:data.period.from,to:data.period.to,manager:data.period.manager||f.manager},{showManagers:true});
 const slot=el.querySelector('[data-g360-day-review]');
 if(slot){
  if(dayReview)slot.replaceWith(dayReview);
  const [from,to,manager]=(lastKey||[data.period.from,data.period.to,f.manager].join('|')).split('|');
  w.RESANTA_GPS_DAY_REVIEW_V1.mount(dayReview||slot,{db:dbx(),from,to,manager,actor:profile()?.id,reviewer:profile()?.name});
 }
 return true;
}
async function load(force=false){
 if(!allowed()||!mount()||!isActive())return false;
 if(mode==='day')return loadDay(force);
 if(mode==='months')return render();
 if(busy){reloadPending=true;return false;}
 const f={...filters},key=f.from+'|'+f.to+'|'+f.manager;
 if(!force&&data&&lastKey===key){render();return true}
 const from=new Date(f.from+'T12:00:00Z'),to=new Date(f.to+'T12:00:00Z');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(f.from)||!/^\d{4}-\d{2}-\d{2}$/.test(f.to)||
   f.from>f.to||f.to>today()||Math.round((to-from)/86400000)>41){
  notice='Выбери период до 42 дней, не позднее текущего дня.';render();return false;
 }
 const client=dbx();if(!client?.rpc){notice='Не удалось подключиться к CRM';render();return false}
 busy=true;notice='';render();sync();
 try{
  const [r,decision]=await Promise.all([
    client.rpc('gps_director360_evidence_v20261109',{p_from:f.from,p_to:f.to,p_manager:f.manager}),
    client.rpc('gps_director360_decisions_v20261109',{p_from:f.from,p_to:f.to})
  ]);
  if(r.error)throw r.error;
  if(decision.error)throw decision.error;
  caseStates=decision.data?.states||{};
  if(r.data?.version!=='gps-director360-evidence-v2'||r.data?.period?.from!==f.from||
    r.data?.period?.to!==f.to)throw Error('Данные GPS не прошли контроль источника и периода');
  if(key!==filters.from+'|'+filters.to+'|'+filters.manager){reloadPending=true;return false;}
  data=r.data;lastKey=key;return true;
 }catch(e){notice='GPS 360° временно недоступен: '+String(e?.message||e)+'. Маршруты доступны в соседней вкладке.';return false}
 finally{
  busy=false;render();
  if(reloadPending&&isActive()){
   reloadPending=false;
   clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>load(false),60);
  }
 }
}
function open(force=false){if(!allowed()||!mount()||!isActive())return false;return load(force)}
function showDetails(mode,manager){
 detailMode=['stops','coords'].includes(mode)?mode:'visits';detailManager=manager||'all';editingStop='';render();
 root()?.querySelector('#g360-detail')?.scrollIntoView?.({behavior:'smooth',block:'start'});
}
async function saveStop(id){
 if(busy||!allowed()||!data)return;
 const item=(data.stops||[]).find(x=>x.workday_id+'|'+x.seq===id);if(!item)return;
 const action=d.getElementById('g360-review-action')?.value||'investigate';
 const comment=d.getElementById('g360-review-comment')?.value?.trim()||'';
 const due=d.getElementById('g360-review-due')?.value||null;
 if(comment.length<8){notice='Укажи причину решения не менее чем из восьми символов.';render();return}
 if(!w.confirm?.('Сохранить решение по стоянке '+item.manager+' '+day(item.date)+' · '+num(item.minutes)+' минут?\nИсходный трек не изменяется.'))return;
 const client=dbx();busy=true;notice='';render();
 try{
  const r=await client.rpc(action==='forgot_end_day'
    ?'gps_director360_stop_close_v20261109':'gps_director360_stop_decide_v20261105',
    action==='forgot_end_day'
    ?{p_workday_id:item.workday_id,p_stop_seq:item.seq,p_action:action,p_comment:comment}
    :{p_workday_id:item.workday_id,p_stop_seq:item.seq,p_action:action,p_comment:comment,p_due_date:due});
  if(r.error)throw r.error;if(!r.data?.ok)throw Error('Решение не подтверждено сервером');
  editingStop='';lastKey='';busy=false;await load(true);
  notice='✓ Решение сохранено. Закрытые случаи находятся во вкладке «Закрытые». GPS-треки не изменялись.';
 }catch(e){notice='Решение не сохранено: '+String(e?.message||e)}
 finally{busy=false;render()}
}
d.addEventListener('click',e=>{
 if(!allowed()||!e.target.closest?.('#'+ID))return;
 const t=e.target;
 const choice=t.closest('[data-g360-mode]');
 if(choice){
  const next=choice.dataset.g360Mode;
  if(next!==mode&&['day','period','months'].includes(next)){
   mode=next;dayRequest?.controller.abort();dayRequest=null;clearTimeout(nextRefresh);render();open(false);
  }
  return;
 }
 const row=t.closest('[data-day-row]');
 if(row&&!t.closest('a')){row.querySelector('[data-day-map-link]')?.click();return;}
 if(t.closest('[data-g360-load]')){clearTimeout(refreshTimer);load(true);return}
 if(t.closest('[data-g360-export]')){sync();w.RESANTA_GPS_DIRECTOR_REPORT_V236427?.downloadExcel?.();return}
 const man=t.closest('[data-g360-manager]');if(man){showDetails('visits',man.dataset.g360Manager);return}
 const days=t.closest('[data-g360-show-days]');if(days){
  const reviews=root()?.querySelector('[data-g360-day-review]');
  if(reviews)w.RESANTA_GPS_DAY_REVIEW_V1?.open(reviews,days.dataset.g360ShowDays==='early');
  return;
 }
 const dt=t.closest('[data-g360-details]');if(dt){showDetails(dt.dataset.g360Details,'all');return}
 if(t.closest('[data-g360-close]')){detailMode='closed';editingStop='';render();return}
 const stop=t.closest('[data-g360-stop]');if(stop){detailMode='stops';editingStop=editingStop===stop.dataset.g360Stop?'':stop.dataset.g360Stop;render();return}
 const save=t.closest('[data-g360-save]');if(save){saveStop(save.dataset.g360Save);return}
 const vs=t.closest('[data-g360-visit-scope]');if(vs){visitScope=vs.dataset.g360VisitScope;render();return}
 const ss=t.closest('[data-g360-stop-scope]');if(ss){stopScope=ss.dataset.g360StopScope;render();return}
 const caseMap=t.closest('[data-g360-case-map]');if(caseMap){
  if(typeof w.crmGpsOpenFocusV20261109==='function')w.crmGpsOpenFocusV20261109(caseMap.dataset.g360CaseMap,{route_plan_id:caseMap.dataset.g360Plan});
  else w.alert?.('Карта недоступна. Обновите страницу CRM.');return;
 }
 const map=t.closest('[data-g360-map]');if(map){
  if(typeof w.crmGpsOpenFocusV20261109==='function')w.crmGpsOpenFocusV20261109(map.dataset.g360Map,{stop_seq:Number(map.dataset.g360MapSeq)});
  else w.alert?.('Карта недоступна. Обновите страницу CRM.');return;
 }
},true);
d.addEventListener('change',e=>{
 if(e.target.matches?.('[data-g360-day]')&&allowed()&&mode==='day'){
  const date=e.target.value;
  if(/^\d{4}-\d{2}-\d{2}$/.test(date)&&date<=today()){selectedDay=date;open(true);}
  else render();
  return;
 }
 const t=e.target.closest?.('[data-g360-filter]');
 if(!t||!filters||!allowed())return;
 const field=t.dataset.g360Filter;
 if(!['from','to','manager'].includes(field))return;
 filters[field]=t.value;
 // Filter changes immediately recalculate, instead of only changing a select's label.
 clearTimeout(refreshTimer);
 if(busy){reloadPending=true;return;}
 refreshTimer=setTimeout(()=>{if(isActive())load(false)},160);
},true);
function install(){if(!allowed())return;mount();if(isActive())open(false)}
d.addEventListener('visibilitychange',()=>{if(mode==='day'&&!d.hidden&&isActive())open(false)});
if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',install,{once:true});else install();
d.addEventListener('click',e=>{if(e.target.closest?.('#gps-tab-director-v236427,#bn-gps-control'))setTimeout(install,170)},true);
d.addEventListener('resanta-gps-decision-updated',()=>{if(allowed()&&isActive()){lastKey='';load(true)}},true);
w.RESANTA_GPS_DIRECTOR360_V1=Object.freeze({
 version:VERSION,open,render,readOnlyGps:true,originalRoutesPreserved:true,
 verifiedTechnicalRequiresDecision:true,stopReviewsAreAdditive:true
});
})(window,document);
