/* RESANTA CRM · Routes Director 360 · 02.11.2026
 * Director-only presentation layer. Reuses the approved manual day editor.
 * The calendar saves and clears individual office-day markers.
 */
(function(w){
'use strict';
if(w.RESANTA_ROUTE_DIRECTOR_360_V1)return;
const ID='route-director-360',PAGE='page-routes-boss',CSS=ID+'-styles',DAY_LIMIT=20;
const S={month:'',manager:'all',day:'',ai:null,editor:false,audit:false,auditLoading:false,auditError:'',missingLimit:25,missingSearch:'',missingOpen:false,officeBusy:false,officeMessage:''};
const officeRequests=new Map();
let calendarAbsences=[],calendarLoaded=false;
w.addEventListener('crm-tasks-updated',()=>{
 if(calendarLoaded&&typeof allManagerAbsences!=='undefined'&&calendarAbsences!==allManagerAbsences){
  calendarAbsences=allManagerAbsences;
  if(boss()&&page()?.classList.contains('active'))render();
 }
});
function away(manager,day){
 return calendarAbsences.some(a=>normalized(a.manager_name)===normalized(manager)&&a.status==='active'&&
  ['отпуск','больничный'].includes(String(a.reason).trim().toLowerCase())&&a.date_from<=day&&a.date_to>=day);
}
let legalLabels=new Map(),legalEntities=new Map(),labelsLoaded=false,labelsBusy=false;
async function refreshLegalLabels(){
 if(!boss()||labelsBusy)return;
 labelsBusy=true;
 try{const {data,error}=await db.rpc('client360_route_labels_v2');
  if(error||!data?.ok)throw error||new Error('route_labels_unavailable');
  legalLabels=new Map((data.labels||[]).map(x=>[String(x.client_id),String(x.entity_name)]));
  legalEntities=new Map((data.labels||[]).filter(x=>x.entity_id).map(x=>[String(x.client_id),String(x.entity_id)]));labelsLoaded=true;
  if(page()?.classList.contains('active'))render();
 }catch(e){console.warn('Client 360 route labels unavailable:',e?.message||e)}
 finally{labelsBusy=false}
}
const h=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\u0027':'&#39;'}[c]));
const num=v=>Number.isFinite(Number(v))?Number(v):0;
const pad=n=>String(n).padStart(2,'0');
const iso=d=>d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate());
const date=s=>new Date(String(s)+'T12:00:00Z');
const add=(s,n)=>{const d=date(s);d.setUTCDate(d.getUTCDate()+n);return iso(d)};
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const validMonth=m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const endMonth=m=>{const [y,mm]=m.split('-').map(Number);return iso(new Date(Date.UTC(y,mm,0)))};
const monthName=m=>new Date(m+'-01T12:00:00Z').toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'});
const humanDay=s=>new Date(s+'T12:00:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'});
const boss=()=>{try{return currentProfile?.role==='boss'}catch(_){return false}};
const getData=()=>{try{return {plans:Array.isArray(allRoutePlans)?allRoutePlans:[],clients:Array.isArray(allClients)?allClients:[],tasks:Array.isArray(allTasks)?allTasks:[]}}catch(_){return {plans:[],clients:[],tasks:[]}}};
const page=()=>document.getElementById(PAGE);
const root=()=>document.getElementById(ID);
const scopeManagers=()=>{
 try{if(typeof routeManagerNames==='function'){const names=routeManagerNames();if(Array.isArray(names)&&names.length)return names.filter(Boolean)}}catch(_){}
 const m=document.getElementById('mrl-manager');return [...(m?.options||[])].map(x=>x.value).filter(Boolean);
};
function selectedMonth(){let m='';try{m=localStorage.getItem('crm_route_month_boss')||''}catch(_){}return validMonth(m)?m:(validMonth(S.month)?S.month:today().slice(0,7))}
function range(){return {from:S.month+'-01',to:endMonth(S.month)};}
const include=(d,r)=>d>=r.from&&d<=r.to;
const activeClient=c=>c&&!c.is_archived&&!c.to_delete&&['рабочий','потенциальный'].includes(String(c.client_status||'').trim().toLowerCase());
const normalized=s=>String(s||'').trim().toLocaleLowerCase('ru-RU').replace(/\s+/g,' ');
function idsOf(row,byName){
 const ids=new Set();if(row.client_id)ids.add(String(row.client_id));
 let x=row.linked_client_ids;if(typeof x==='string'){try{x=JSON.parse(x)}catch(_){x=[]}}
 if(Array.isArray(x))x.forEach(id=>{if(id)ids.add(String(id))});
 if(!ids.size){const matches=byName.get(normalized(row.manager_name)+'|'+normalized(row.client_name))||[];if(matches.length===1)ids.add(String(matches[0].id));}
 return [...ids];
}
function pointKey(row){
 return String(row.physical_point_key||row.physical_point_id||row.network_point_id||row.client_id||row.id||'');
}
function snapshot(){
 if(!boss())return null;
 const {plans,clients,tasks}=getData(),r=range(),allowed=new Set(scopeManagers());
 const scoped=plans.filter(p=>!p.removed&&allowed.has(p.manager_name)&&include(String(p.visit_date||''),r)&& (S.manager==='all'||p.manager_name===S.manager));
 const active=clients.filter(c=>activeClient(c)&&allowed.has(c.manager_name)&&(S.manager==='all'||c.manager_name===S.manager));
 const byName=new Map();active.forEach(c=>{const k=normalized(c.manager_name)+'|'+normalized(c.name);if(!byName.has(k))byName.set(k,[]);byName.get(k).push(c)});
 const covered=new Set(),routeCovered=new Set(),callsCovered=new Set();
 let unlinked=0;
 scoped.filter(p=>!p.is_office_day&&!p.is_network_point&&(p.approved===true||p.review_status==='approved')).forEach(p=>{const ids=idsOf(p,byName);if(!ids.length)unlinked++;ids.forEach(id=>{routeCovered.add(id);covered.add(id)})});
 tasks.filter(t=>t.source==='route_call_monthly'&&include(String(t.due_date||''),r)&&(t.done||t.review_status!=='stale_review')).forEach(t=>{if(t.client_id&&(!t.manager_name||allowed.has(t.manager_name)&&(S.manager==='all'||t.manager_name===S.manager))){callsCovered.add(String(t.client_id));covered.add(String(t.client_id))}});
 const missing=active.filter(c=>!covered.has(String(c.id)));
 const buckets=new Map();scoped.forEach(p=>{if(!buckets.has(p.visit_date))buckets.set(p.visit_date,[]);buckets.get(p.visit_date).push(p)});
 const checkDays=[],todayKey=today();
 const days={};let dateStr=r.from,working=0,filled=0,empty=0,over=0,atLimit=0;
 const dayManagers=S.manager==='all'?[...allowed]:[S.manager];
 while(dateStr<=r.to){
  const dow=date(dateStr).getUTCDay(),rows=buckets.get(dateStr)||[],office=rows.some(p=>p.is_office_day);
  // Load limits apply to each individual field manager, never to the sum of all managers.
  const managerCounts=dayManagers.map(manager=>{
   const subset=rows.filter(p=>p.manager_name===manager);
   const points=new Set(subset.filter(p=>!p.is_office_day).map(pointKey));
   return {manager,away:away(manager,dateStr),count:points.size,office:subset.some(p=>p.is_office_day)};
  });
  const count=managerCounts.reduce((a,x)=>a+x.count,0),maxLoad=Math.max(0,...managerCounts.map(x=>x.count));
  const visits=rows.filter(p=>!p.is_network_point&&!p.is_office_day).length;
  const pending=rows.filter(p=>p.review_status!=='approved'&&p.approved!==true).length;
  const isWorkday=dow!==0&&dow!==6;
  days[dateStr]={rows,office,count,visits,pending,isWorkday,maxLoad,managerCounts};
  if(isWorkday&&dateStr<=todayKey)for(const x of managerCounts){
   if(x.away)continue;
   working++;
   if(x.count||x.office)filled++;
   else{empty++;checkDays.push({manager:x.manager,date:dateStr});}
  }
  over+=managerCounts.filter(x=>x.count>DAY_LIMIT).length;
  atLimit+=managerCounts.filter(x=>x.count===DAY_LIMIT).length;
  dateStr=add(dateStr,1);
 }
 const pending=scoped.filter(p=>p.review_status!=='approved'&&p.approved!==true).length;
 const percent=active.length?Math.round((active.length-missing.length)*100/active.length):null;
 return {r,active,scoped,days,filled,working,empty,checkDays,over,atLimit,pending,missing,percent,unlinked,routeCovered,callsCovered};
}
function styles(){
 if(document.getElementById(CSS))return;
 const node=document.createElement('style');node.id=CSS;node.textContent=[
 '#page-routes-boss.rd360 > :not(.page-title):not(#route-director-360){display:none!important}',
 '#page-routes-boss.rd360.rd360-editor > #manual-route-lite{display:block!important;margin-top:16px}',
 '#page-routes-boss.rd360.rd360-audit > #route-month-ai-audit-v1{display:block!important;margin-top:16px}',
 '#page-routes-boss.rd360 > .page-title{margin-bottom:10px}',
 '#route-director-360{color:var(--text,#16233a);font-size:13px;max-width:1600px;margin:0 auto}',
 '#route-director-360 .rd-list-row>div{min-width:0}#route-director-360 .rd-list-row>div small{display:block;color:var(--sub);margin-top:4px}',
 '#route-director-360 .rd-client-search{width:min(100%,360px);margin:10px 0;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font:inherit}',
 '#route-director-360 .rd-panel{background:var(--card,#fff);border:1px solid var(--border,#e0e4e9);border-radius:12px;padding:16px;min-width:0}',
 '#route-director-360 .rd-top{display:flex;align-items:end;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}',
 '#route-director-360 button,#route-director-360 select,#route-director-360 input{font:inherit}',
 '#route-director-360 button{cursor:pointer;border:1px solid var(--border,#e0e4e9);border-radius:9px;background:var(--card,#fff);color:var(--a,#185fa5);padding:9px 12px;font-weight:700}',
 '#route-director-360 button:disabled{opacity:.5;cursor:not-allowed}',
 '#route-director-360 button:hover{background:#eff6ff}#route-director-360 button:focus-visible{outline:3px solid #93c5fd;outline-offset:2px}',
 '#route-director-360 button.rd-active,#route-director-360 button.rd-primary{background:var(--a,#185fa5);color:#fff;border-color:var(--a,#185fa5)}',
 '#route-director-360 .rd-select{padding:10px;border:1px solid #d7e3f2;border-radius:9px;background:var(--card,#fff);max-width:240px}',
 '#route-director-360 .rd-manager-picker{position:relative;min-width:175px;color:#152f44}#route-director-360 .rd-manager-picker summary{font-size:16px;background:#fff;color:#173850;border:1px solid #acbcc9;border-radius:8px;padding:10px 12px;cursor:pointer}#route-director-360 .rd-picker-menu{position:absolute;top:100%;left:0;z-index:45;width:min(270px,85vw);padding:8px;background:#fff;border:1px solid #b4c3ce;border-radius:8px;box-shadow:0 6px 20px #0002}#route-director-360 .rd-picker-menu input,#route-director-360 .rd-picker-menu select{width:100%;max-width:none;color:#142e42;background:white;font-size:16px;box-sizing:border-box}#route-director-360 .rd-picker-menu input{padding:9px;margin-bottom:5px;border:1px solid #b4c3ce;border-radius:6px}#route-director-360 .rd-picker-menu option{padding:6px;color:#142e42;background:#fff}#route-director-360 .rd-map-link{font-weight:700;color:#195a91;padding:8px}',
 '#route-director-360 .rd-filters{display:flex;gap:10px;align-items:center;flex-wrap:wrap}',
 '#route-director-360 .rd-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:12px}',
 '#route-director-360 .rd-metric{border:1px solid var(--border,#e0e4e9);background:var(--card,#fff);border-radius:13px;padding:13px;min-width:0;text-align:left;color:var(--text,#111827)}',
 '#route-director-360 .rd-metric b{font-size:24px;display:block;margin:8px 0 2px;line-height:1.15}',
 '#route-director-360 .rd-metric span{font-size:11px;line-height:1.3;color:#5b6a7d}#route-director-360 .rd-metric strong{font-size:12px}',
 '#route-director-360 .rd-risk{background:var(--card,#fff);border-color:#f5dada}',
 '#route-director-360 .rd-main{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(270px,1fr);gap:12px}',
 '#route-director-360 .rd-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:12px}',
 '#route-director-360 h3{font-size:16px;margin:0;font-weight:800;color:var(--text,#111827)}',
 '#route-director-360 .rd-sub{font-size:11px;color:#64748b;line-height:1.5;margin-top:5px}',
 '#route-director-360 .rd-legend{font-size:10px;color:#65758b;display:flex;gap:9px;flex-wrap:wrap}',
 '#route-director-360 .rd-cal{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}',
 '#route-director-360 .rd-weekday{font-size:11px;text-align:center;color:#6b7280;font-weight:750;padding:7px 1px}',
 '#route-director-360 .rd-day{min-width:0;min-height:58px;border-radius:8px!important;border:1px solid #e4eaf2!important;background:#f8fafc!important;color:#253d5d!important;text-align:left;padding:7px!important;font-size:11px!important}',
 '#route-director-360 .rd-day b{display:block;margin-bottom:5px}#route-director-360 .rd-day small{display:block;font-size:10px;line-height:1.3}',
 '#route-director-360 .rd-day.rd-green{background:#e0f8e6!important;border-color:#c7ebd2!important}',
 '#route-director-360 .rd-day.rd-yellow{background:var(--ab,#eaf2fb)!important;border-color:var(--border,#d5e2f0)!important}',
 '#route-director-360 .rd-day.rd-red{background:#ffdfdf!important;border-color:#f5caca!important}',
 '#route-director-360 .rd-day.rd-outside{opacity:.27}#route-director-360 .rd-day.rd-focus{outline:2px solid #2676da!important}',
 '#route-director-360 .rd-day:disabled{cursor:default;opacity:.28}',
 '#route-director-360 .rd-brief-line{padding:11px 0;border-bottom:1px solid #e9eef6;display:flex;gap:9px;line-height:1.45}',
 '#route-director-360 .rd-brief-line:last-child{border-bottom:0}',
 '#route-director-360 .rd-brief-icon{font-size:17px;flex:0 0 23px}',
 '#route-director-360 .rd-detail{margin-top:10px;border:1px solid var(--border,#e0e4e9);border-radius:10px;padding:12px;background:#fbfdff}',
 '#route-director-360 details summary{cursor:pointer;font-weight:750;color:#174d8b}',
 '#route-director-360 .rd-actions{display:flex;gap:9px;flex-wrap:wrap;margin:12px 0}',
 '#route-director-360 .rd-actions button{flex:1;min-width:150px}',
 '#route-director-360 .rd-list{margin-top:9px;max-height:300px;overflow:auto}',
 '#route-director-360 .rd-list-row{padding:8px 4px;border-bottom:1px solid #e8edf4;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}',
 '#route-director-360 .rd-list-row:last-child{border:0}',
 '@media(max-width:1150px){#route-director-360 .rd-grid{grid-template-columns:repeat(2,minmax(0,1fr))}#route-director-360 .rd-main{grid-template-columns:1fr}}',
 '@media(max-width:640px){#route-director-360 .rd-grid{grid-template-columns:repeat(2,minmax(0,1fr))}#route-director-360 .rd-metric b{font-size:21px}#route-director-360 .rd-top{align-items:stretch}#route-director-360 .rd-filters>*{flex:1;min-width:125px}#route-director-360 .rd-cal{gap:2px}#route-director-360 .rd-day{min-height:49px;padding:4px!important;font-size:9px!important}#route-director-360 .rd-day small{font-size:9px}#route-director-360 .rd-legend{font-size:9px}}'
 ].join('\n');document.head.appendChild(node);
}
function metric(icon,title,value,sub,risk,details){
 return '<button type="button" class="rd-metric'+(risk?' rd-risk':'')+'" data-action="'+details+'" title="Показать подробности"><strong>'+icon+' '+h(title)+'</strong><b>'+h(value)+'</b><span>'+h(sub)+'</span></button>';
}
function calendar(s){
 const m=S.month,[yy,mm]=m.split('-').map(Number);
 const daysInMonth=new Date(Date.UTC(yy,mm,0)).getUTCDate();
 const startIdx=(new Date(Date.UTC(yy,mm-1,1)).getUTCDay()+6)%7;
 let html=['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(wd=>'<div class="rd-weekday">'+wd+'</div>').join('');
 for(let z=0;z<Math.ceil((startIdx+daysInMonth)/7)*7;z++){
  const day=z-startIdx+1;if(day<1||day>daysInMonth){html+='<div class="rd-day rd-outside" aria-hidden="true"></div>';continue}
  const d=m+'-'+pad(day),data=s.days[d]||{};
  const count=num(data.count),office=!!data.office,isWeekend=[0,6].includes(date(d).getUTCDay());
  const load=num(data.maxLoad);
  const level=load>DAY_LIMIT?'rd-red':load>=DAY_LIMIT?'rd-yellow':count?'rd-green':'';
  const hasOffice=office?(count?' · офис':'Офисный день'):'';
  const txt=count?count+' ТТ'+hasOffice:hasOffice||(isWeekend?'Выходной':'Нет плана');
  const limit=load>DAY_LIMIT?'<small>Свыше '+DAY_LIMIT+' у менеджера</small>':'';
  const pending=data.pending?'<small style="color:#b42318">● Требует проверки</small>':'';
  html+='<button type="button" class="rd-day '+level+(S.day===d?' rd-focus':'')+'" data-action="day" data-date="'+d+'" aria-label="'+h(humanDay(d)+' · '+txt)+'" aria-pressed="'+(S.day===d)+'"><b>'+day+'</b><small>'+h(txt)+'</small>'+limit+pending+'</button>';
 }
 return html;
}
function brief(s){
 const out=[];
 if(!s.active.length)out.push(['ℹ️','Нет доступных активных клиентов для выбранного менеджера. Проверьте загрузку и фильтры.']);
 else if(s.missing.length)out.push(['🔴',s.missing.length+' клиентов без утверждённого маршрута и задачи на прозвон.']);
 else out.push(['✅','Для каждого клиента есть маршрут или задача на прозвон.']);
 if(s.over)out.push(['⚠️','Превышен лимит '+DAY_LIMIT+' точек в '+s.over+' днях менеджеров. Откройте даты и проверьте состав.']);
 else if(s.atLimit)out.push(['🟡',s.atLimit+' дн. запланированы ровно на лимит '+DAY_LIMIT+' точек.']);
 if(s.empty)out.push(['📅',s.empty+' рабочих дней без плана у менеджеров.']);
 if(s.pending)out.push(['🕒',s.pending+' строк маршрута имеют статус, отличный от утверждённого.']);
 if(!s.pending&&s.scoped.length)out.push(['✅','Все записи выбранного периода уже утверждены. Повторного согласования не требуется.']);
 if(s.unlinked)out.push(['🔎',s.unlinked+' строк не удалось однозначно сопоставить с клиентом; покрытие может быть занижено.']);
 if(S.ai&&S.ai.month===S.month&&Array.isArray(S.ai.highlights)&&S.ai.highlights.length){
  const x=S.ai.highlights[0];
  out.push(['🤖','Аудит: '+S.ai.total+' сигналов; первый приоритет — '+(x.clientName||'маршрут')+': '+x.reason]);
 }
 return out.slice(0,5).map(([ic,t])=>'<div class="rd-brief-line"><span class="rd-brief-icon">'+ic+'</span><span>'+h(t)+'</span></div>').join('');
}
function visibleDay(s){
 const d=S.day,data=s.days[d];
 if(!d||!data)return '<div class="rd-detail rd-sub">Выберите дату в календаре.</div>';
 const groups=new Map();
 (data.rows||[]).forEach(p=>{
  const key=String(p.manager_name||'')+'|'+(p.is_office_day?'office':pointKey(p));
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(p);
 });
 const cards=[...groups.values()].sort((a,b)=>Number(Boolean(b[0].is_office_day))-Number(Boolean(a[0].is_office_day)));
 const manager=S.manager==='all'?'':S.manager;
 const status=data.managerCounts?.find(entry=>entry.manager===manager);
 const dayLink=manager?'<a class="rd-map-link" target="_blank" rel="noopener noreferrer" href="./assets/gps-viewer-v2360.html?v=day10#day='+encodeURIComponent(d)+'&amp;worker='+encodeURIComponent(manager)+'">Карта дня</a>':'';
 const disabled=!manager||S.officeBusy?' disabled':'';
 const officeButton=entry=>entry.office?'<span class="rd-sub">'+h(entry.manager)+' · офисный день</span>':
  '<button type="button" data-action="office-day" data-date="'+h(d)+'" data-manager="'+h(entry.manager)+'"'+
  (S.officeBusy||entry.count?' disabled':'')+'>'+h(S.manager==='all'?entry.manager:'Офисный день')+'</button>';
 const office=S.manager==='all'?'<details><summary>Офисный день</summary><div class="rd-filters">'+
  data.managerCounts.map(officeButton).join('')+'</div></details>':status?officeButton(status):'';
 const editor=d>=today()?'<button type="button" class="rd-primary" data-action="edit-day" data-date="'+h(d)+'"'+disabled+'>'+
  (status?.count||status?.office?'Изменить день':'Запланировать визиты')+'</button>':'';
 return '<div class="rd-detail"><div class="rd-panel-head"><b>'+h(humanDay(d))+' · '+h(manager||'Все менеджеры')+' · '+data.count+' ТТ</b><div class="rd-filters">'+dayLink+editor+office+'</div></div>'+
 (S.officeMessage?'<p class="rd-sub" role="status">'+h(S.officeMessage)+'</p>':'')+
 (cards.length?'<div class="rd-list">'+cards.map(rows=>{
  const p=rows[0],legalNames=new Set(rows.map(x=>legalLabels.get(String(x.client_id||''))).filter(Boolean));
  const label=p.is_office_day?'Офис':legalNames.size===1?[...legalNames][0]:(p.client_name||p.city||'Точка');
  const detail=rows.length>1?' · '+rows.length+' карточки по одному адресу':'';
  const warning=legalNames.size>1?' · проверьте разные юрлица':'';
  const canClear=p.is_office_day&&d>=today()&&rows.every(row=>!row.visited&&!row.linked_visit_id&&row.link_status!=='verified_visit');
  const clear=canClear?'<button type="button" data-action="clear-office" data-date="'+h(d)+'" data-manager="'+h(p.manager_name)+
   '" data-markers="'+h([...new Set(rows.map(row=>row.id))].sort().join(','))+'" aria-label="Отменить офисный день · '+h(p.manager_name)+'"'+
   (S.officeBusy?' disabled':'')+'>Отменить офисный день</button>':'';
  return '<div class="rd-list-row"><span><b>'+h(label)+'</b><small style="display:block;color:#64748b">'+h(p.address||'')+h(detail+warning)+'</small></span>'+
   '<span>'+[p.city,p.manager_name].filter(Boolean).map(h).join(' · ')+'</span>'+clear+'</div>';
 }).join('')+'</div>':'<div class="rd-sub">На этот день пока нет точек. Можно добавить визиты в редакторе.</div>')+'</div>';
}
function missingRows(s){
 const search=normalized(S.missingSearch);
 const rows=s.active.filter(c=>!s.routeCovered.has(String(c.id))&&
  (!search||normalized([c.name,c.city,c.manager_name].join(' ')).includes(search)))
  .sort((a,b)=>Number(s.callsCovered.has(String(a.id)))-Number(s.callsCovered.has(String(b.id)))||
   a.name.localeCompare(b.name,'ru'));
 return rows.slice(0,S.missingLimit).map(c=>'<div class="rd-list-row"><div><b>'+h(c.name||'Без названия')+
  '</b><small>'+h([c.manager_name,c.city,c.address].filter(Boolean).join(' · '))+'</small><small>'+
  (s.callsCovered.has(String(c.id))?'Есть прозвон · визита в утверждённом плане нет':'Контакт на месяц ещё не запланирован')+
  '</small></div><button type="button" data-action="add-client" data-client="'+h(c.id)+'">Добавить визит</button></div>').join('')+
  (!rows.length?'<p class="rd-sub">По выбранным условиям точек без визита нет.</p>':'')+
  (rows.length>S.missingLimit?'<button type="button" data-action="more-clients">Показать ещё · '+S.missingLimit+' из '+rows.length+'</button>':'');
}
function render(){
 if(!boss())return;const p=page();if(!p)return;
 if(!calendarLoaded&&typeof w.loadManagerAbsencesV22732==='function'){
  calendarLoaded=true;
  w.loadManagerAbsencesV22732().then(rows=>{
   if(calendarAbsences!==rows){
    calendarAbsences=rows||[];
    if(boss()&&page()?.classList.contains('active'))render();
   }
  });
 }
 if(!S.month)S.month=selectedMonth();
 const el=root();if(!el)return;
 const s=snapshot(),now=monthName(S.month),selected=S.manager;
 const previousHistory=el.querySelector('[data-rd-monthly]');
 const managers=scopeManagers(),options='<option value="all">Все менеджеры</option>'+managers.map(m=>'<option value="'+h(m)+'"'+(m===selected?' selected':'')+'>'+h(m)+'</option>').join('');
 const status=!s.scoped.length?'Нет проекта':s.pending?'Требует проверки':'Утверждено';
 el.innerHTML=
 '<div class="rd-top"><div><h3>Маршрут на месяц</h3>'+(S.editor?'<button data-action="close-editor">← К календарю</button>':'')+'</div>'+
 '<div class="rd-filters"><details class="rd-manager-picker"><summary aria-label="Выбрать менеджера">'+h(selected==='all'?'Все менеджеры':selected)+'</summary><div class="rd-picker-menu"><input type="search" data-manager-search placeholder="Найти по фамилии" aria-label="Поиск менеджера"><select size="5" class="rd-select" aria-label="Менеджер" data-change="manager">'+options+'</select></div></details><label>Месяц <input class="rd-select" type="month" data-change="month" value="'+h(S.month)+'"></label></div></div>'+
 '<details data-rd-monthly><summary>Покрытие ТТ по месяцам · с августа 2026</summary><div data-rd-month-list></div></details><div data-rd-fact-coverage></div>'+
 '<details class="rd-panel" id="rd360-empty"><summary>Без плана по датам · '+s.empty+'</summary>'+s.checkDays.map(x=>'<div class="rd-list-row">'+h(x.manager)+' · '+h(humanDay(x.date))+'</div>').join('')+'</details>'+
 '<div class="rd-grid">'+
 metric('','Клиенты без маршрута',String(s.active.filter(c=>!s.routeCovered.has(String(c.id))).length),'Открыть список · включая прозвон',false,'missing')+
 metric('','Рабочие дни без плана',String(s.empty),'По менеджерам · по текущую дату',false,'empty')+
 metric('','Перегрузка',String(s.over),'Больше '+DAY_LIMIT+' ТТ на менеджера',s.over>0,'over')+
 metric('','Согласование',status,s.pending?'К согласованию · '+s.pending:'Записей в плане · '+s.scoped.length,s.pending>0,'approval')+
 '</div>'+
 '<div class="rd-main"><section class="rd-panel"><div class="rd-panel-head"><h3>'+h(now)+'</h3>'+
 '<div class="rd-filters"><button data-action="prev" aria-label="Предыдущий месяц">‹</button><button data-action="next" aria-label="Следующий месяц">›</button></div></div>'+
 '<div class="rd-cal">'+calendar(s)+'</div>'+visibleDay(s)+'</section>'+
 '<aside><section class="rd-panel"><div class="rd-panel-head"><h3>Краткий брифинг</h3></div>'+brief(s)+
  '<div class="rd-actions"><button class="rd-primary" data-action="audit"'+(S.auditLoading?' disabled':'')+'>'+
  (S.auditLoading?'Загружаю анализ…':'Анализ маршрута за месяц')+'</button>'+
  (S.ai?.month===S.month?'<button data-action="ai-details">Открыть результаты</button>':'')+'</div>'+
  (S.auditError?'<p class="rd-sub" role="status">'+h(S.auditError)+'</p>':'')+'</section></aside></div>'+
 '<div class="rd-main"><details class="rd-panel" id="rd360-missing"'+(S.missingOpen?' open':'')+'><summary>Клиенты без утверждённого маршрута · '+(s.active.filter(c=>!s.routeCovered.has(String(c.id))).length)+
 '</summary><input type="search" class="rd-client-search" data-rd-client-search placeholder="Клиент, город или менеджер" aria-label="Найти клиента без визита" value="'+h(S.missingSearch)+'">'+
 '<div class="rd-list" data-rd-client-rows>'+missingRows(s)+'</div></details><details class="rd-panel" id="rd360-over"><summary>⚠️ Перегруженные и заполненные до лимита дни</summary><div class="rd-list">'+
 Object.entries(s.days).flatMap(([d,x])=>(x.managerCounts||[]).filter(v=>v.count>=DAY_LIMIT).map(v=>'<div class="rd-list-row"><span>'+h(humanDay(d))+' · '+h(v.manager)+'</span><span>'+v.count+' точек · '+(v.count>DAY_LIMIT?'превышение':'лимит')+'</span></div>')).join('')+
 (!Object.values(s.days).some(x=>(x.managerCounts||[]).some(y=>y.count>=DAY_LIMIT))?'<p class="rd-sub">У менеджеров нет дней с '+DAY_LIMIT+' и более точками.</p>':'')+
 '</div></details></div>'+
 '<section class="rd-panel"><div class="rd-actions"><button type="button" data-action="absences">Отсутствия и замещения</button></div></section>';
 p.classList.add('rd360');p.classList.toggle('rd360-editor',S.editor);p.classList.toggle('rd360-audit',S.audit);
 const newHistory=el.querySelector('[data-rd-monthly]');
 if(newHistory){
  if(previousHistory?.dataset.scope===selected+'|'+S.month.slice(0,4)){newHistory.replaceWith(previousHistory);}
  else{
   newHistory.dataset.scope=selected+'|'+S.month.slice(0,4);
   const year=S.month.slice(0,4);
   const show=()=>{if(newHistory.open)w.crmMonthlyRouteCoverage?.attach(newHistory.querySelector('[data-rd-month-list]'),selected,year);};
   newHistory.addEventListener('toggle',show);if(previousHistory?.open)newHistory.open=true;
  }
 }
 w.RESANTA_ROUTE_FACT_COVERAGE_V1?.attach(el.querySelector('[data-rd-fact-coverage]'),{from:s.r.from,to:s.r.to,manager:selected},{onData:fact=>{
  if(S.manager!==selected||S.month!==s.r.from.slice(0,7))return;
  for(const button of el.querySelectorAll('.rd-day[data-date]')){
   const day=button.dataset.date,stats=fact.days?.[day];
   if(day>fact.period.cutoff||!stats||(!stats.planned&&!stats.actual&&!stats.excused))continue;
   let line=button.querySelector('[data-rd-fact-day]');
   if(!line){line=document.createElement('small');line.dataset.rdFactDay='1';button.appendChild(line);}
   line.textContent=stats.planned?'Факт ТТ '+stats.covered+'/'+stats.planned+(stats.actual>stats.covered?' · +'+(stats.actual-stats.covered)+' вне плана':''):stats.actual?'Факт ТТ '+stats.actual+' вне плана':'Нет ТТ к выполнению';
   if(stats.excused)line.textContent+=' · исключено '+stats.excused;
   line.style.color=!stats.planned?'var(--sub,#53657a)':stats.covered>=stats.planned?'#166534':'#8a4d00';
  }
 }});
}
function openEditor(d,manager=S.manager){
 if(!d||manager==='all'||!manager)return;
 S.editor=true;render();
 const sel=document.getElementById('mrl-manager');if(sel&&[...sel.options].some(o=>o.value===manager))sel.value=manager;
 const day=d;
 const field=document.getElementById('mrl-date');if(field)field.value=day;
 if(typeof w.openBossRouteDayEditor==='function')w.openBossRouteDayEditor(day,manager);
 else document.getElementById('mrl-load')?.click();
 document.getElementById('manual-route-lite')?.scrollIntoView({behavior:'smooth',block:'start'});
}
async function setOfficeDay(day,manager,markers){
 if(!boss()||!day||!manager||manager==='all'||S.officeBusy)return;
 const clearing=Boolean(markers?.length);
 const actor=currentProfile.id,key=[actor,manager,day,markers?.join(',')||''].join('|');
 const request=officeRequests.get(key)||w.crypto.randomUUID();
 officeRequests.set(key,request);
 S.officeBusy=true;S.officeMessage=clearing?'Отменяю офисный день…':'Сохраняю офисный день…';render();
 try{
  const args={p_manager:manager,p_day:day,p_request:request};
  if(clearing)args.p_marker_ids=markers;
  const {data,error}=await db.rpc(clearing?'crm_route_clear_office_v1':'crm_route_mark_office_v1',args);
  if(error)throw error;
  if(!(clearing?data?.office_removed:data?.office_confirmation)||!Array.isArray(data.rows))throw Error('ROUTE_OFFICE_RESPONSE');
  officeRequests.delete(key);
  if(currentProfile?.id!==actor)return;
  allRoutePlans=allRoutePlans.filter(row=>row.manager_name!==manager||row.visit_date!==day).concat(data.rows);
  if(S.day===day)S.officeMessage=manager+(clearing?' · офисный день отменён.':' · офисный день сохранён.');
 }catch(error){
  if(currentProfile?.id!==actor||S.day!==day)return;
  S.officeMessage=({
   ROUTE_OFFICE_HAS_VISITS:'В этот день есть маршрут или визиты. Они сохранены в истории.',
   ROUTE_OFFICE_CHANGED:'Отметка уже изменилась. Обновите календарь.',
   ROUTE_OFFICE_PROTECTED:'К отметке привязан визит. Откройте историю дня.',
   ROUTE_PAST_READ_ONLY:'Прошедший день доступен для просмотра.'
  })[error?.message]||(clearing?'Не удалось отменить офисный день. Повторите попытку.':'Не удалось сохранить офисный день. Повторите попытку.');
 }finally{S.officeBusy=false;if(currentProfile?.id===actor)render();}
}
let auditRequest=0;
function clearAudit(){
 auditRequest++;S.audit=false;S.auditLoading=false;S.auditError='';S.ai=null;
 w.RESANTA_ROUTE_MONTH_AI_AUDIT_V1?.invalidate?.();
}
async function openAudit(){
 const request=++auditRequest;
 S.audit=true;S.auditLoading=true;S.auditError='';render();
 try{
  if(!w.RESANTA_ROUTE_MONTH_AI_AUDIT_V1)await w.RESANTA_SAFE_UPGRADES_LOADER_V236200?.loadRouteAudit?.();
  if(request!==auditRequest||!boss()||!page()?.classList.contains('active'))return;
  const audit=w.RESANTA_ROUTE_MONTH_AI_AUDIT_V1;
  if(!audit)throw new Error('Модуль недоступен');
  const result=audit.run({month:S.month,manager:S.manager});
  document.getElementById('route-month-ai-audit-v1')?.scrollIntoView?.({behavior:'smooth',block:'start'});
  await result;
 }catch(_){if(request===auditRequest)S.auditError='Не удалось открыть анализ. Повторите попытку.';}
 finally{if(request===auditRequest){S.auditLoading=false;render();}}
}
function chooseMonth(month){
 if(!validMonth(month))return;
 clearAudit();S.month=month;S.day='';S.officeMessage='';S.editor=false;S.missingSearch='';S.missingLimit=25;
 if(typeof w.v221SelectRouteMonth==='function')w.v221SelectRouteMonth('boss',month);
 else{try{localStorage.setItem('crm_route_month_boss',month)}catch(_){}}
 const coverage=document.getElementById('rb-coverage-month');if(coverage)coverage.value=month;
 try{w.renderRouteCoverageV23675?.()}catch(_){}
 render();
}
function attach(){
 const el=root();if(!el||el.dataset.bound)return;el.dataset.bound='1';
 el.addEventListener('change',e=>{
  const type=e.target.dataset.change;
  if(type==='manager'){if(e.target.value!=='all'&&!scopeManagers().includes(e.target.value))return;clearAudit();S.manager=e.target.value;S.missingLimit=25;S.officeMessage='';S.editor=false;if(typeof rbMgrFilter!=='undefined')rbMgrFilter=S.manager;render();el.querySelector('.rd-manager-picker summary')?.focus?.();return}
  if(type==='month')chooseMonth(e.target.value);

 });
 el.addEventListener('toggle',e=>{if(e.target.id==='rd360-missing'&&e.target.isConnected)S.missingOpen=e.target.open;},true);
 el.addEventListener('input',e=>{
  if(e.target.matches?.('[data-manager-search]')){
   const select=el.querySelector('[data-change="manager"]'),q=normalized(e.target.value);
   const names=scopeManagers().filter(n=>normalized(n).includes(q));
   select.innerHTML=(!q?'<option value="all">Все менеджеры</option>':'')+names.map(n=>'<option value="'+h(n)+'">'+h(n)+'</option>').join('');
   select.value=S.manager;return;
  }
  if(!e.target.matches?.('[data-rd-client-search]'))return;
  S.missingSearch=e.target.value;S.missingLimit=25;
  el.querySelector('[data-rd-client-rows]').innerHTML=missingRows(snapshot());
 });
 el.addEventListener('click',e=>{
  const btn=e.target.closest('[data-action]');if(!btn)return;
  const action=btn.dataset.action;
  if(action==='prev'||action==='next'){
   const current=date(S.month+'-01');current.setUTCMonth(current.getUTCMonth()+(action==='prev'?-1:1));chooseMonth(iso(current).slice(0,7));
  }
  else if(action==='day'){S.day=btn.dataset.date;S.officeMessage='';S.editor=false;render();}
  else if(action==='edit-day'){openEditor(btn.dataset.date,S.manager);}
  else if(action==='office-day'){void setOfficeDay(btn.dataset.date,btn.dataset.manager);}
  else if(action==='clear-office'){void setOfficeDay(btn.dataset.date,btn.dataset.manager,btn.dataset.markers.split(','));}
  else if(action==='missing'){S.missingOpen=true;el.querySelector('#rd360-missing').open=true;el.querySelector('#rd360-missing').scrollIntoView?.({behavior:'smooth',block:'nearest'});}
  else if(action==='more-clients'){S.missingLimit+=25;el.querySelector('[data-rd-client-rows]').innerHTML=missingRows(snapshot());}
  else if(action==='add-client'){
   const client=getData().clients.find(x=>String(x.id)===btn.dataset.client);
   if(!client)return;
   if(!w.resantaRouteAiActionV1){w.alert?.('Модуль маршрутов загружается. Повторите ещё раз.');return;}
   void w.resantaRouteAiActionV1({clientId:client.id,manager:client.manager_name,clientName:client.name,kind:'coverage',reason:'В выбранном месяце у точки нет визита.'},S.month);
  }
  else if(action==='over'){render();el.querySelector('#rd360-over').open=true;el.querySelector('#rd360-over').scrollIntoView({behavior:'smooth',block:'nearest'})}
  else if(action==='empty'){const list=el.querySelector('#rd360-empty');list.open=true;list.scrollIntoView({block:'nearest'});}
  else if(action==='approval'){S.day=Object.entries(snapshot().days).find(([,value])=>value.pending)?.[0]||S.day;render();el.querySelector('.rd-cal')?.scrollIntoView({block:'nearest'});}
  else if(action==='audit'){void openAudit();}
  else if(action==='ai-details'){S.audit=true;render();document.getElementById('route-month-ai-audit-v1')?.scrollIntoView?.({behavior:'smooth',block:'start'})}
  else if(action==='close-editor'){S.editor=false;render();root()?.scrollIntoView({behavior:'smooth',block:'start'})}
  else if(action==='absences')w.openManagerAbsences?.();
 });
}
function install(){
 if(!boss()||!page())return;
 styles();
 if(!S.month)S.month=selectedMonth();
 if(!root()){const el=document.createElement('section');el.id=ID;const title=page().querySelector('.page-title');(title||page()).insertAdjacentElement(title?'afterend':'afterbegin',el)}
 attach();render();if(!labelsLoaded)void refreshLegalLabels();
}
let pending=false;function schedule(){if(pending)return;pending=true;setTimeout(()=>{pending=false;if(page()?.classList.contains('active'))install()},30)}
const oldRender=w.renderRoutesBoss;
if(typeof oldRender==='function')w.renderRoutesBoss=function(){const result=oldRender.apply(this,arguments);schedule();return result};
const oldGo=w.goPage;
if(typeof oldGo==='function')w.goPage=function(){const result=oldGo.apply(this,arguments);if(arguments[0]==='routes-boss')schedule();return result};
const oldLoad=w.loadData;
if(typeof oldLoad==='function')w.loadData=async function(){const result=await oldLoad.apply(this,arguments);schedule();return result};
w.addEventListener('resanta-route-audit-brief',e=>{if(!boss()||!e.detail)return;S.ai=e.detail;render()});
w.addEventListener('pageshow',schedule);
w.addEventListener('resanta-client360-updated',()=>{labelsLoaded=false;void refreshLegalLabels()});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',schedule,{once:true});else schedule();
function showPreparedDay(day,manager){
 if(!boss()||!page())return;
 if(day.slice(0,7)!==S.month)chooseMonth(day.slice(0,7));
 if(!scopeManagers().includes(manager))return;
 S.day=day;S.manager=manager;if(typeof rbMgrFilter!=='undefined')rbMgrFilter=manager;S.editor=true;render();
}
function pointCompany(c){
 const name=normalized(c.name).replace(/["«»]/g,'');
 const suffix=name.match(/\(([^,()]+),[^()]+\)$/);
 return suffix&&normalized(suffix[1])===normalized(c.city)?name.slice(0,suffix.index).trim():name;
}
function relatedPoints(client){
 if(!boss()||!client)return [];
 const entity=legalEntities.get(String(client.id)),company=pointCompany(client);
 return [client,...getData().clients.filter(c=>c.id!==client.id&&activeClient(c)&&c.manager_name===client.manager_name&&
  (entity?legalEntities.get(String(c.id))===entity:company&&pointCompany(c)===company&&Boolean(c.city&&c.address)))];
}
function showActionMonth(month,manager){
 if(!boss()||!validMonth(month)||!scopeManagers().includes(manager))return;
 S.manager=manager;
 if(typeof rbMgrFilter!=='undefined')rbMgrFilter=S.manager;
 chooseMonth(month);
 const first=getData().plans.filter(row=>row.manager_name===manager&&row.visit_date?.startsWith(month)&&
  !row.approved&&!row.removed&&!row.visited&&row.review_status!=='approved')
  .map(row=>row.visit_date).sort()[0];
 if(first)showPreparedDay(first,manager);
}
w.RESANTA_ROUTE_DIRECTOR_360_V1=Object.freeze({version:'1.1.0',readOnly:true,install,refresh:render,snapshot,showPreparedDay,relatedPoints,showActionMonth});
})(window);
