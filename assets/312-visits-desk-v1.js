(function (w, d) {
'use strict';
const host=d.getElementById('visits-desk-v1');
const legacy=d.getElementById('visits-legacy-v1');
const modal=d.getElementById('visit-desk-route-followups');
if(!host||!legacy)return;

const reasons={
 next_contact:{title:'Нет следующего контакта',source:'Итог визита · Задачи',question:'С кем и когда менеджер вернётся к клиенту?',action:'Уточнить у клиента следующий шаг и согласовать дату'},
 visit_quality:{title:'Нужно уточнить итог визита',source:'Итог визита',question:'Что сделал менеджер и о чём договорились с клиентом?',action:'Записать результат и согласовать следующий шаг'},
 off_route:{title:'Визит вне согласованного маршрута',source:'Маршрут · Журнал визитов',question:'Почему изменился маршрут и какой результат дал визит?',action:'Уточнить причину выезда и зафиксировать следующий шаг'},
 missed_route:{title:'Нет подтверждения визита',source:'Маршрут · Журнал визитов',question:'Состоялся ли визит, изменился ли маршрут или нужна новая дата?',action:'Проверить результат выезда и согласовать следующий контакт'},
 order:{title:'Заказ ждёт отгрузку',source:'Итог по SKU · 1С',question:'На какую дату ожидается отгрузка и есть ли препятствие?',action:'Уточнить срок отгрузки и проверить факт в 1С'},
 growth:{title:'Возможность по ассортименту',source:'Последняя сверка полки',question:'Есть ли у точки спрос на эту позицию и какой объём подходит на пробу?',action:'Уточнить спрос и согласовать пробную позицию при интересе клиента'}
};
const outcomes=['Уточнение','Переговоры','Заказ','Не застал','Мерчендайзинг','Обучение','ЛПР','Звонок'];
const states={assigned:'Ждём ответ',reported:'Есть ответ',accepted:'Разбор завершён'};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const iso=offset=>{
 const date=new Date(day()+'T00:00:00Z');
 date.setUTCDate(date.getUTCDate()+offset);
 return date.toISOString().slice(0,10);
};
const dateFormatter=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short',timeZone:'UTC'});
const minskDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'});
const dateLabel=value=>value?dateFormatter.format(new Date(value.slice(0,10)+'T00:00:00Z')):'—';
const day=()=>minskDate.format(new Date());
const sourceKey=(kind,id,reason)=>[kind,id,reason].join('|');
const rowKey=row=>sourceKey(row.source_kind,row.source_id,row.reason);
const profile=()=>typeof currentProfile==='undefined'?w.currentProfile:currentProfile;
const canUse=p=>!!p?.id&&!['triovist','service_manager','payment_executor','payments_only'].includes(p.access_scope)&&
 (p.role==='manager'&&p.region==='Витебск'||p.role==='boss'&&['Витебск','Все филиалы'].includes(p.region));
const boss=()=>profile()?.role==='boss';
let S;
let modalEpoch=0;
let modalTarget=null;
let pending=new Map();
const requestIds=new Map();

function reset(){
 const actor=profile()?.id||null;
 if(S?.actor===actor)return;
 S={actor,view:'queue',stage:'new',manager:'',selected:'',snapshot:null,followups:[],evidence:{},loaded:false,flight:null,
    error:'',message:'',limit:40,loadedAt:0,drafts:new Map()};
 pending=new Map();requestIds.clear();modalEpoch++;modalTarget=null;
 if(modal){modal.hidden=true;modal.replaceChildren();}
 host.replaceChildren();
}
async function rpc(name,args={}){
 const dbx=typeof db==='undefined'?w.db:db;
 if(!dbx)throw Error('CRM ещё загружается');
 const {data,error}=await dbx.rpc(name,args);
 if(error)throw error;
 return data;
}
function readable(error){
 const message=error?.message||String(error||'');
 if(message.includes('VISIT_DESK_CHANGED'))return 'Поручение изменилось. Обновите список и проверьте ответ.';
 if(message.includes('VISIT_DESK_FIELDS'))return 'Проверьте текст поручения или ответа и указанную дату.';
 if(message.includes('VISIT_DESK_SCOPE')||error?.code==='42501')return 'Проверьте доступ к визиту и назначенного менеджера.';
 return 'Связь с CRM прервалась. Повторите попытку.';
}
function syncData(force=false){
 if(S.flight)return S.flight;
 if(S.loaded&&!force)return Promise.resolve();
 const token=S;
 S.error='';
 const reads=[rpc('crm_visit_desk_list_v1')];
 if(boss())reads.push(rpc('crm_visit_desk_evidence_v1',{p_from:iso(-29),p_to:day()}));
 const flight=Promise.allSettled(reads).then(([followups,evidence])=>{
  if(S!==token||profile()?.id!==token.actor)return;
  S.loadedAt=Date.now();
  if(followups.status==='fulfilled'){S.followups=followups.value||[];S.loaded=true;}
  else S.error='Не удалось загрузить поручения. '+readable(followups.reason);
  if(evidence?.status==='fulfilled')S.evidence=evidence.value||{};
  else if(evidence?.status==='rejected')S.error='Не удалось обновить источники для разбора. '+readable(evidence.reason);
 }).finally(()=>{if(S===token){S.flight=null; if(active())paint();}});
 S.flight=flight;
 return flight;
}
function active(){return d.getElementById('page-visits')?.classList.contains('active');}

function makeSignals(){
 const {visits=[],ledger}=S.snapshot||{};
 if(!ledger)return [];
 const clients=typeof allClients==='undefined'?[]:allClients;
 const owners=typeof allUsers==='undefined'?[]:allUsers;
 const tasks=typeof allTasks==='undefined'?[]:allTasks;
 const byClient=new Map(clients.map(c=>[String(c.id),c]));
 const managers=new Set(owners.filter(u=>u.role==='manager'&&u.region==='Витебск').map(u=>u.name));
 const min=iso(-29),today=day(),signals=new Map();
 function add(kind,id,reason,c,manager,date,details={}){
  if(!id||!c||!managers.has(manager)||c.manager_name!==manager||c.is_archived||c.to_delete)return;
  const key=sourceKey(kind,id,reason);
  signals.set(key,{key,source_kind:kind,source_id:id,reason,client_id:c.id,manager_name:manager,client_name:c.name,
    source_day:date,address:details.address||c.address,...details});
 }
 const openOrderVisit=new Set((S.evidence.orders||[]).map(row=>String(row.visit_id)));
 const taskById=new Map(tasks.map(t=>[String(t.id),t]));
 const reviewedQuality=new Set((typeof allVisitQualityReviews==='undefined'?[]:allVisitQualityReviews).map(r=>String(r.visit_id)));
 const reviewed=new Set((typeof allVisitRouteReviews==='undefined'?[]:allVisitRouteReviews)
    .filter(r=>(r.status||'reviewed')==='reviewed').map(r=>String(r.visit_id)));
 for(const v of visits){
  const date=visitDate(v),manager=visitManagerName(v),c=byClient.get(String(v.client_id));
  if(date<min||date>today||!v.id||!c)continue;
  const result=String(v.result||'').trim();
  const match=ledger.visitMatches.get(String(v.id));
  const detail={address:match?.plan.address,visit_id:v.id,
    evidence:[result||'Итог пока отсутствует',String(v.agreements||v.text||'').slice(0,350)].filter(Boolean).join(' · ')};
  const quality=visitResultEvidence(v);
  const task=taskById.get(String(v.next_task_id));
  const next=v.next_contact_date||task?.next_contact_date||task?.due_date;
  if(!quality.ok&&!reviewedQuality.has(String(v.id))){
   add('visit',v.id,'visit_quality',c,manager,date,{...detail,detail:quality.reasons.join('. ')});
  }else if(quality.ok&&/переговор|заказ|звонок/i.test(result)&&!next&&!openOrderVisit.has(String(v.id))){
   add('visit',v.id,'next_contact',c,manager,date,detail);
  }else if(quality.ok&&!match&&!reviewed.has(String(v.id))&&!/звонок|прозвон/i.test(result)){
   add('visit',v.id,'off_route',c,manager,date,detail);
  }
 }
 for(const r of ledger.plans){
  const date=String(r.visit_date||'').slice(0,10);
  if(date<min||date>=today||!r.id||ledger.planMatches.has(String(r.id))||r.is_office_day||r.is_network_point||r.network_point_id||
     !(r.approved||r.review_status==='approved')||routePlanExcusedByAbsence(r))continue;
  const c=byClient.get(String(r.client_id))||(r.linked_client_ids||[]).map(id=>byClient.get(String(id))).find(Boolean);
  add('route',r.id,'missed_route',c,r.manager_name,date,{route_id:r.id,address:r.address,
    evidence:r.visited?'В маршруте стоит отметка «Был». Связанной записи визита пока нет.':'Точка была согласована. Связанной записи визита пока нет.'});
 }
 for(const item of S.evidence.orders||[]){
  const items=(item.items||[]).slice(0,3).map(row=>row.sku+' '+(row.product||'')).join(', ');
  const needsData=item.contract_state==='check_error';
  add('task',item.source_id,'order',byClient.get(String(item.client_id)),item.manager_name,item.source_day,
    {route_id:item.route_id,visit_id:item.visit_id,title:needsData?'Нужны данные 1С':'Заказ ждёт отгрузку',
     evidence:'Передача в 1С отмечена менеджером. '+(needsData?'Сверка отгрузки недоступна.':'Полный план отгрузки ещё не подтверждён.'),
     detail:[items,needsData?item.check_issue:''].filter(Boolean).join(' · ')});
 }
 for(const item of S.evidence.growth||[]){
  const names=(item.items||[]).map(row=>row.sku+' '+(row.product||'')).join(', ');
  add('shelf',item.source_id,'growth',byClient.get(String(item.client_id)),item.manager_name,item.source_day,
    {route_id:item.route_id,evidence:'На последней сверке по этим позициям отмечено «Нет в ТТ». Позиции с указанным запасом исключены.',detail:names});
 }
 return [...signals.values()];
}

function entries(){
 const saved=new Map(S.followups.map(row=>[rowKey(row),row]));
 const fresh=boss()?makeSignals():[];
 const rows=fresh.map(row=>{
  const f=saved.get(row.key);
  if(f)saved.delete(row.key);
  return {...row,followup:f};
 });
 for(const [key,f] of saved)rows.push({...f,key,followup:f});
 return rows.sort((a,b)=>{
  const priority=row=>row.followup?.state==='reported'?0:row.reason==='growth'?2:1;
  return priority(a)-priority(b)||String(b.source_day||'').localeCompare(String(a.source_day||''));
 });
}
const tab=(value,label,field,current)=>'<button type="button" class="vd-tab'+(value===current?' active':'')+'" data-'+field+'="'+esc(value)+'" aria-pressed="'+(value===current)+'">'+esc(label)+'</button>';
const stageOf=row=>row.followup?.state==='accepted'?'history':row.followup?'follow':'new';
const caption=row=>row.title||reasons[row.reason]?.title||'Разбор визита';
const methodology='<details class="vd-help"><summary>✦ Как считаем</summary><p>План — согласованные точки выбранной недели. Факт визита берём из журнала и связей с маршрутом. Отгрузку и выполнение товарной задачи подтверждает 1С. Возможность по ассортименту основана на последней сверке полки.</p></details>';

function field(key,values){
 const defaults={...values,...S.drafts.get(key)};
 const input=name=>esc(defaults[name]);
 return {input,defaults};
}
function assignForm(row,label){
 const f=row.followup;
 const {input}=field('assign:'+row.key,{action:f?.action||reasons[row.reason]?.action||'',date:f?.due_date||iso(1)});
 return '<form class="vd-form" data-form="assign" data-key="'+esc(row.key)+'" data-draft="assign:'+esc(row.key)+'"><div class="vd-fields">'+
  '<label>Ответственный<input value="'+esc(row.manager_name)+'" readonly></label>'+
  '<label>Срок<input name="date" type="date" min="'+day()+'" value="'+input('date')+'" required></label></div>'+
  '<label>Следующий шаг<textarea name="action" maxlength="500" required>'+input('action')+'</textarea></label>'+
  '<button type="submit" class="btn-primary"'+(pending.has(row.key)?' disabled':'')+'>'+esc(label)+'</button><div data-form-result role="status"></div></form>';
}
function reportForm(f){
 const {input,defaults}=field('report:'+f.id,{outcome:f.report_outcome||'',note:f.report_note||'',next:f.report_next||'',date:f.report_date||f.due_date});
 return '<form class="vd-form" data-form="report" data-key="'+esc(f.id)+'" data-draft="report:'+esc(f.id)+'"><div class="vd-fields">'+
  '<label>Итог<select name="outcome" required><option value="">Выберите</option>'+
   outcomes.map(value=>'<option value="'+esc(value)+'"'+(value===defaults.outcome?' selected':'')+'>'+esc(value)+'</option>').join('')+
   '</select></label><label>Дата следующего шага<input name="date" type="date" value="'+input('date')+'" required></label></div>'+
   '<label>Что произошло<textarea name="note" maxlength="1000" required>'+input('note')+'</textarea></label>'+
   '<label>Следующий шаг<input name="next" maxlength="500" value="'+input('next')+'" required></label>'+
   '<button type="submit" class="btn-primary"'+(pending.has(f.id)?' disabled':'')+'>Передать результат</button><div data-form-result role="status"></div></form>';
}
function reportActions(f){
 return f.state==='reported'?'<details><summary>Изменить ответ</summary>'+reportForm(f)+'</details>':reportForm(f);
}
function savedReply(f){
 if(!f?.report_outcome)return '';
 return '<dl class="vd-facts"><div><dt>Итог менеджера</dt><dd>'+esc(f.report_outcome)+' · '+esc(f.report_note)+'</dd></div>'+
 '<div><dt>Следующий шаг менеджера</dt><dd>'+esc(f.report_next)+' · '+dateLabel(f.report_date)+'</dd></div></dl>';
}
function detail(row){
 if(!row)return '<section class="vd-card vd-muted">Здесь появится выбранный визит.</section>';
 const f=row.followup;
 let actions='';
 if(boss()){
  if(!f||f.state==='assigned')actions=assignForm(row,f?'Изменить поручение':'Назначить следующий шаг');
  else if(f.state==='reported')actions='<div class="vd-form"><button type="button" class="btn-primary" data-accept="'+esc(f.id)+'"'+(pending.has(f.id)?' disabled':'')+'>Принять результат визита</button>'+
   '<details><summary>Запросить уточнение</summary>'+assignForm(row,'Вернуть менеджеру')+'</details></div>';
 }else if(f&&f.state!=='accepted')actions=reportActions(f);
 return '<section class="vd-card vd-detail"><div><h3>'+esc(row.client_name||'Клиент')+'</h3><p class="vd-muted">'+esc(row.manager_name)+' · '+dateLabel(row.source_day)+(row.address?' · '+esc(row.address):'')+'</p></div>'+
  '<div class="vd-label">'+esc(f?states[f.state]:caption(row))+'</div>'+
  (boss()?'<div class="vd-evidence"><div class="vd-muted">'+esc(reasons[row.reason]?.source)+'</div>'+
  '<p>'+esc(row.evidence||caption(row))+'</p>'+(row.detail?'<p>'+esc(row.detail)+'</p>':'')+'</div>'+
  '<dl class="vd-facts"><div><dt>Что обсудить</dt><dd>'+esc(reasons[row.reason]?.question)+'</dd></div></dl>':'')+
  (f?'<dl class="vd-facts"><div><dt>Поручение · до '+dateLabel(f.due_date)+'</dt><dd>'+esc(f.action)+'</dd></div></dl>':'')+
  savedReply(f)+actions+
  (row.reason==='order'?'<p class="vd-muted">Факт отгрузки обновляется из 1С.</p>':'')+'</section>';
}
function recordList(rows,selected){
 if(!rows.length)return '<div class="vd-muted">Здесь пока нет записей.</div>';
 return '<div class="vd-list">'+rows.slice(0,S.limit).map(row=>
 '<button type="button" class="vd-record'+(row.key===selected?' selected':'')+'" data-record="'+esc(row.key)+'" aria-pressed="'+(row.key===selected)+'">'+
 '<strong>'+esc(row.client_name||'Клиент')+'</strong><span>'+esc(row.followup?states[row.followup.state]:caption(row))+'</span>'+
 '<small>'+esc(row.manager_name)+' · '+dateLabel(row.followup?.due_date||row.source_day)+'</small></button>').join('')+
 (rows.length>S.limit?'<button type="button" class="btn-secondary" data-more>Показать ещё · '+S.limit+' из '+rows.length+'</button>':'')+'</div>';
}
function queue(rows){
 const inScope=rows.filter(row=>!S.manager||row.manager_name===S.manager);
 const choices=boss()?{new:'Требуют решения',follow:'На контроле',history:'Разобрано'}:{follow:'В работе',history:'Разобрано'};
 if(!Object.hasOwn(choices,S.stage))S.stage=boss()?'new':'follow';
 const filtered=inScope.filter(row=>stageOf(row)===S.stage);
 const selected=filtered.find(row=>row.key===S.selected)||filtered[0];
 if(selected)S.selected=selected.key;
 const people=[...new Set(rows.map(row=>row.manager_name).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 return '<div class="vd-controls">'+Object.entries(choices).map(([stage,label])=>
  tab(stage,label+' · '+inScope.filter(row=>stageOf(row)===stage).length,'stage',S.stage)).join('')+
  (boss()?'<label>Менеджер<select data-manager><option value="">Все</option>'+
   people.map(name=>'<option value="'+esc(name)+'"'+(name===S.manager?' selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label>':'')+
  '</div><div class="vd-layout"><section class="vd-card">'+recordList(filtered,selected?.key)+'</section>'+detail(selected)+'</div>';
}
function weekly(rows){
 const ledger=S.snapshot?.ledger;
 const plans=ledger?.plans||[],visits=ledger?.visits||[];
 const users=typeof allUsers==='undefined'?[]:allUsers;
 const people=[...new Set([...users.filter(u=>u.role==='manager'&&u.region==='Витебск').map(u=>u.name),
   ...rows.map(r=>r.manager_name)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 const monday=weekBounds(day()).start,today=day(),sunday=weekBounds(today).end;
 const steps=rows.filter(row=>row.followup?.due_date>=monday&&row.followup.due_date<=today);
 const data=people.map(name=>{
  const all=plans.filter(r=>r.manager_name===name&&r.visit_date>=monday&&r.visit_date<=sunday&&
   (r.approved||r.review_status==='approved')&&!r.is_office_day&&!r.is_network_point&&!r.network_point_id);
  const due=all.filter(r=>r.visit_date<=today&&!routePlanExcusedByAbsence(r));
  const reported=steps.filter(row=>row.manager_name===name);
  const met=reported.filter(row=>row.followup.reported_at&&minskDate.format(new Date(row.followup.reported_at))<=row.followup.due_date).length;
  return {name,planned:all.length,due:due.length,done:due.filter(r=>ledger.planMatches.has(String(r.id))).length,met,stepCount:reported.length,
   visits:visits.filter(v=>visitManagerName(v)===name&&visitDate(v)>=monday&&visitDate(v)<=today).length};
 });
 const mgr=data.find(x=>x.name===S.manager)||data[0];
 if(!mgr)return '<section class="vd-card vd-muted">Данные недели пока недоступны.</section>';
 const selectedRows=rows.filter(row=>row.manager_name===mgr.name&&
  (row.source_day>=monday||row.followup&&row.followup.state!=='accepted'));
 const selected=selectedRows.find(row=>row.key===S.selected)||selectedRows[0];
 if(selected)S.selected=selected.key;
 return '<div class="vd-layout vd-week"><section class="vd-card"><h3>Менеджеры</h3><div class="vd-list">'+data.map(person=>
   '<button type="button" class="vd-record'+(person===mgr?' selected':'')+'" data-person="'+esc(person.name)+'"><strong>'+esc(person.name)+'</strong>'+
   '<small>'+(!person.planned?'Нет согласованного маршрута':person.due?person.done+' из '+person.due+' до сегодня':'План есть, сроки впереди')+'</small></button>').join('')+
  '</div></section><div class="vd-stack"><section class="vd-card"><h3>'+esc(mgr.name)+'</h3><div class="vd-stats">'+
  '<div><small>Подтверждено по плану</small><b>'+(!mgr.planned?'Нет маршрута':mgr.due?mgr.done+' из '+mgr.due:'Сроки впереди')+'</b></div>'+
  '<div><small>Визиты за неделю</small><b>'+mgr.visits+'</b></div>'+
  '<div><small>Ответы в срок</small><b>'+(mgr.stepCount?mgr.met+' из '+mgr.stepCount:'Нет поручений со сроком до сегодня')+'</b></div></div>'+
  '<h3>Что обсудить</h3>'+recordList(selectedRows,selected?.key)+'</section>'+(selected?detail(selected):'')+'</div></div>';
}
function rememberDrafts(root){
 root.querySelectorAll('[data-draft]').forEach(form=>S.drafts.set(form.dataset.draft,Object.fromEntries(new FormData(form))));
}
function paint(){
 if(!canUse(profile()))return;
 rememberDrafts(host);
 host.hidden=false;
 legacy.hidden=S.view!=='journal';
 const title=boss()?'Визиты':'Мои визиты';
 const tabs=boss()?{queue:'Очередь решений',week:'Разбор недели',journal:'История визитов'}:{queue:'Мои поручения',journal:'История визитов'};
 const dates=S.view==='week'?dateLabel(weekBounds(day()).start)+' — '+dateLabel(weekBounds(day()).end):dateLabel(day());
 const rows=S.view==='journal'?[]:entries();
 host.innerHTML='<div class="vd-top"><div><h2>'+title+'</h2><div class="vd-muted">'+dates+'</div></div>'+
  methodology+'<div class="vd-actions"><button type="button" class="btn-secondary" data-refresh>Обновить</button>'+
  '<button type="button" class="btn-primary" data-new-visit>Записать визит</button></div></div><div class="vd-controls">'+
  Object.entries(tabs).map(([value,label])=>tab(value,label,'view',S.view)).join('')+'</div>'+
  '<div class="vd-feedback" role="status">'+esc(S.error||S.message||(!S.loaded&&S.flight?'Загружаю поручения…':''))+'</div>'+
  (S.view==='journal'?'':S.view==='week'?weekly(rows):queue(rows));
}
// Retain the same idempotency key when a response is lost and the user retries.
function requestKey(key,args){
 const signature=JSON.stringify(args);
 const prior=requestIds.get(key);
 if(prior?.signature===signature)return prior.id;
 const id=crypto.randomUUID();
 requestIds.set(key,{signature,id});
 return id;
}
async function mutate({key,form,call,args,success,row}){
 if(pending.has(key))return;
 const token=S,actor=token.actor;
 const target=form?.querySelector('[data-form-result]');
 pending.set(key,true);
 const button=form?.querySelector('button[type=submit]');
 if(button)button.disabled=true;
 try{
  const result=await rpc(call,{...args,p_request:requestKey(key,args)});
  if(actor!==profile()?.id||S!==token)return;
  requestIds.delete(key);
  if(form?.dataset.draft){
   const draft=form.dataset.draft;
   S.drafts.delete(draft);
   for(const root of [host,modal])root?.querySelectorAll('[data-draft]').forEach(node=>{
    if(node.dataset.draft===draft)delete node.dataset.draft;
   });
  }
  if(S.flight)await S.flight;
  if(actor!==profile()?.id||S!==token)return;
  S.message=success;S.error='';
  const position=S.followups.findIndex(row=>row.id===result.id);
  if(position>=0)S.followups[position]={...S.followups[position],...result};
  else if(row)S.followups.unshift({...row,...result});
  if(modalTarget?.rows.some(item=>item.id===result.id)){
   modalTarget.rows=modalTarget.rows.map(item=>item.id===result.id?{...item,...result}:item);
   modalTarget.message=success;paintModal(modalTarget,success);
  }
  if(call==='crm_visit_desk_assign_v1')S.stage='follow';
  if(args.p_command==='accept'&&S.view==='queue')S.stage='history';
  await syncData(true);
  if(modalTarget)loadModal(modalTarget);
 }catch(error){
  if(actor!==profile()?.id||S!==token)return;
  if(target?.isConnected)target.textContent=readable(error);
  else{S.error=readable(error);if(active())paint();}
 }finally{
  if(S===token){
   pending.delete(key);
   if(button)button.disabled=false;
   for(const root of [host,modal])root?.querySelectorAll('[data-accept], form[data-key]').forEach(node=>{
    if(node.dataset.accept===key)node.disabled=false;
    if(node.dataset.key===key){
     const submitButton=node.querySelector('button[type=submit]');
     if(submitButton)submitButton.disabled=false;
    }
   });
  }
 }
}
function submit(event){
 const form=event.target;
 if(!form.matches('form[data-form]'))return;
 event.preventDefault();
 const values=Object.fromEntries(new FormData(form));
 const key=form.dataset.key;
 if(form.dataset.form==='assign'){
  const row=entries().find(x=>x.key===key);
  if(!row)return;
  void mutate({key,form,call:'crm_visit_desk_assign_v1',success:'Поручение доступно менеджеру.',
   row,args:{p_kind:row.source_kind,p_source:row.source_id,p_reason:row.reason,p_client:row.client_id,
     p_action:values.action,p_due:values.date,p_revision:row.followup?.revision||null}});
 }else{
  const f=(modalTarget?.rows||[]).find(row=>row.id===key)||S.followups.find(row=>row.id===key);
  if(!f)return;
  void mutate({key,form,call:'crm_visit_desk_respond_v1',success:'Ответ передан руководителю.',
   args:{p_id:f.id,p_revision:f.revision,p_command:'report',p_outcome:values.outcome,p_note:values.note,p_next:values.next,p_next_date:values.date}});
 }
}
host.addEventListener('submit',submit);
modal?.addEventListener('submit',submit);
host.addEventListener('change',event=>{
 if(event.target.matches('[data-manager]')){S.manager=event.target.value;S.selected='';S.limit=40;paint();}
});
host.addEventListener('click',event=>{
 const button=event.target.closest('button');
 if(!button||button.type==='submit')return;
 if(button.dataset.view){
  S.view=button.dataset.view;S.selected='';S.limit=40;
  if(S.view==='journal')w.renderVisits?.();else paint();
 }else if(button.dataset.stage){S.stage=button.dataset.stage;S.selected='';S.limit=40;paint();}
 else if(button.dataset.record){S.selected=button.dataset.record;paint();}
 else if(button.dataset.person){S.manager=button.dataset.person;S.selected='';S.limit=40;paint();}
 else if(button.hasAttribute('data-more')){S.limit+=40;paint();}
 else if(button.hasAttribute('data-refresh')){void syncData(true);}
 else if(button.hasAttribute('data-new-visit'))w.openAddVisit?.(null);
 else if(button.dataset.accept){
  const f=S.followups.find(row=>row.id===button.dataset.accept);
  if(!f)return;
  button.disabled=true;
  void mutate({key:f.id,call:'crm_visit_desk_respond_v1',success:'Разбор завершён.',
    args:{p_id:f.id,p_revision:f.revision,p_command:'accept'}});
 }
});

function paintModal(target,message=''){
 const expanded=new Set([...modal.querySelectorAll('details[open]')].map(node=>node.dataset.followup));
 rememberDrafts(modal);
 modal.hidden=!target.rows.length&&!message;
 modal.innerHTML=(message?'<p role="status">'+esc(message)+'</p>':'')+
  (target.rows.length?'<h3>Поручения по этой точке</h3>'+target.rows.map(f=>
   '<details data-followup="'+esc(f.id)+'"'+(expanded.has(f.id)||target.rows.length===1?' open':'')+
   '><summary>'+esc(states[f.state])+' · до '+dateLabel(f.due_date)+'</summary><p>'+esc(f.action)+'</p>'+savedReply(f)+reportActions(f)+'</details>').join(''):'');
}
async function loadModal(target){
 const epoch=++modalEpoch;
 if(!modal||!target)return;
 const open=()=>modalTarget===target&&epoch===modalEpoch&&profile()?.id===target.actor&&
  d.getElementById('modal-quick-visit')?.classList.contains('open')&&d.getElementById('qv-client-id')?.value===target.client;
 try{
  const data=await rpc('crm_visit_desk_list_v1',{p_route:target.route,p_client:target.client});
  if(!open())return;
  target.rows=data||[];
  paintModal(target,target.message);
 }catch(error){
  if(open()){
   paintModal(target,target.message||readable(error));
   const retry=d.createElement('button');
   retry.type='button';retry.className='btn-secondary';retry.textContent='Обновить поручения';
   retry.onclick=()=>loadModal(target);
   modal.append(retry);
  }
 }
}
const openVisit=w.openQuickVisit;
if(typeof openVisit==='function'){
 w.openQuickVisit=function(client,date,route){
  reset();
  if(modal)rememberDrafts(modal);
  const out=openVisit.apply(this,arguments);
  modalEpoch++;modalTarget=null;
  if(modal){modal.hidden=true;modal.replaceChildren();}
  if(canUse(profile())&&!boss()&&client&&route&&d.getElementById('modal-quick-visit')?.classList.contains('open')){
   modalTarget={client:String(client),route:String(route),actor:S.actor,rows:[]};
   void loadModal(modalTarget);
  }
  return out;
 };
}

w.crmVisitsDeskV1={
 render(snapshot){
  reset();
  if(!canUse(profile())){host.hidden=true;legacy.hidden=false;return false;}
  if(snapshot)S.snapshot=snapshot;
  if(active()&&!S.flight&&(!S.loadedAt||Date.now()-S.loadedAt>=45000))void syncData(true);
  paint();
  return S.view!=='journal';
 }
};
})(window,document);
