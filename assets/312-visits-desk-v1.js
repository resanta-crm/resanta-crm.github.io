(function(w,d){
'use strict';
const host=d.getElementById('visits-desk-v1'),legacy=d.getElementById('visits-legacy-v1');
if(!host||!legacy)return;
const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const minsk=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'});
const labelDate=new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',day:'numeric',month:'short'});
const day=()=>minsk.format(new Date());
function label(value){return value?labelDate.format(new Date(value.slice(0,10)+'T00:00:00Z')):'—';}
function since(){
 const date=new Date(day()+'T00:00:00Z');date.setUTCDate(date.getUTCDate()-29);return date.toISOString().slice(0,10);
}
const profile=()=>typeof currentProfile==='undefined'?w.currentProfile:currentProfile;
const allowed=p=>p?.id&&p.role==='boss'&&['Витебск','Все филиалы'].includes(p.region)&&
 !['triovist','service_manager','payment_executor','payments_only'].includes(p.access_scope);
let state;
function reset(){
 const actor=profile()?.id;
 if(state?.actor===actor&&state)return;
 state={actor,view:'queue',stage:'open',manager:'',selected:'',limit:40,ledger:null,reviews:[],loadedAt:0,flight:null,error:''};
 host.replaceChildren();
}
async function load(){
 if(state.flight)return state.flight;
 const token=state,reviewsAtStart=state.reviews;
 state.error='';
 state.flight=(async()=>{
  try{
   const {data,error}=await db.rpc('crm_visit_review_list_v2',{p_since:since()});
   if(error)throw error;
   if(state===token&&token.reviews===reviewsAtStart)token.reviews=Array.isArray(data)?data:[];
  }catch{
   if(state===token)token.error='Не удалось обновить итоги. Нажмите «Обновить».';
  }finally{
   if(state===token&&token.actor===profile()?.id){
    token.loadedAt=Date.now();token.flight=null;
    if(d.getElementById('page-visits')?.classList.contains('active'))paint();
   }
  }
 })();
 return state.flight;
}
const key=row=>row.visit_id?'v:'+row.visit_id:'t:'+row.task_id;
function rows(){
 const visitReviews=new Map(state.reviews.filter(x=>x.visit_id).map(x=>[String(x.visit_id),x]));
 const weekVisits=state.ledger?.visits||[];
 const clients=new Map((typeof allClients==='undefined'?[]:allClients).map(c=>[String(c.id),c]));
 const reviews=new Map(state.reviews.map(row=>[key(row),row]));
 const visitRows=[],from=since(),today=day();
 for(const v of weekVisits){
  const date=visitDate(v),client=clients.get(String(v.client_id));
  if(!v.id||!client||client.region!=='Витебск'||date<from||date>today)continue;
  const saved=visitReviews.get(String(v.id)),match=state.ledger.visitMatches.get(String(v.id));
  const row={...saved,visit_id:v.id,client_name:client.name,manager_name:visitManagerName(v),source_day:date,
   address:saved?.address||match?.plan.address||client.address,
   reason:!visitResultEvidence(v).ok?'Уточнить итог визита':!match&&!/звонок|прозвон/i.test(v.result||'')?'Уточнить выезд вне маршрута':'Обсудить результат'};
  reviews.delete(key(row));visitRows.push(row);
 }
 return [...visitRows,...reviews.values()].sort((a,b)=>String(b.source_day||'').localeCompare(String(a.source_day||'')));
}
function tab(field,value,labelText,selected){
 return '<button type="button" class="vd-tab'+(value===selected?' active':'')+'" data-'+field+'="'+esc(value)+
  '" aria-pressed="'+(value===selected)+'">'+esc(labelText)+'</button>';
}
function list(items){
 if(!items.length)return '<p class="vd-muted">Здесь пока нет записей.</p>';
 return '<div class="vd-list">'+items.slice(0,state.limit).map(row=>
  '<button type="button" class="vd-record'+(state.selected===key(row)?' selected':'')+'" data-row="'+esc(key(row))+'"><strong>'+
   esc(row.client_name)+'</strong><span>'+esc(row.closed_at?'Разбор закрыт':row.updated_at?'Комментарий сохранён':row.reason||'Итог по задаче')+
   '</span><small>'+esc(row.manager_name)+' · '+label(row.source_day)+'</small></button>').join('')+
  (items.length>state.limit?'<button class="btn-secondary" type="button" data-more>Показать ещё · '+state.limit+' из '+items.length+'</button>':'')+'</div>';
}
function detail(row){
 return row?'<section class="vd-card vd-detail"><div><h3>'+esc(row.client_name)+'</h3><p class="vd-muted">'+esc(row.manager_name)+
  ' · '+label(row.source_day)+(row.address?' · '+esc(row.address):'')+'</p></div><div data-vd-review="'+esc(key(row))+'"></div></section>':
  '<section class="vd-card vd-muted">Здесь появится выбранный визит.</section>';
}
function select(items){
 const row=items.find(item=>key(item)===state.selected)||items[0];
 state.selected=row?key(row):'';
 return row;
}
function queue(items,people){
 const scoped=state.manager?items.filter(row=>row.manager_name===state.manager):items;
 const open=scoped.filter(row=>!row.closed_at),closed=scoped.filter(row=>row.closed_at);
 const shown=state.stage==='closed'?closed:open;
 const chosen=select(shown);
 return {chosen,html:'<div class="vd-controls">'+tab('stage','open','К разбору · '+open.length,state.stage)+
  tab('stage','closed','Закрытые · '+closed.length,state.stage)+'<label>Менеджер<select data-manager><option value="">Все</option>'+
  people.map(name=>'<option value="'+esc(name)+'"'+(name===state.manager?' selected':'')+'>'+esc(name)+'</option>').join('')+
  '</select></label></div><div class="vd-layout"><section class="vd-card">'+list(shown)+'</section>'+detail(chosen)+'</div>'};
}
function weekly(items,people){
 const ledger=state.ledger;
 const today=day(),{start,end}=weekBounds(today);
 const names=people.length?people:[];
 const name=names.includes(state.manager)?state.manager:names[0];
 if(!name)return {html:'<section class="vd-card vd-muted">Данные недели пока недоступны.</section>'};
 const plans=(ledger?.plans||[]).filter(r=>r.manager_name===name&&r.visit_date>=start&&r.visit_date<=end&&
  (r.approved||r.review_status==='approved')&&!r.is_office_day&&!r.is_network_point&&!r.network_point_id);
 const due=plans.filter(r=>r.visit_date<=today&&!routePlanExcusedByAbsence(r));
 const confirmed=due.filter(r=>ledger.planMatches.has(String(r.id))).length;
 const shown=items.filter(row=>row.manager_name===name&&row.source_day>=start&&row.source_day<=today);
 const chosen=select(shown),done=shown.filter(row=>row.closed_at).length;
 return {chosen,html:'<div class="vd-layout vd-week"><section class="vd-card"><h3>Менеджеры</h3><div class="vd-list">'+names.map(person=>
  '<button type="button" class="vd-record'+(person===name?' selected':'')+'" data-person="'+esc(person)+'">'+esc(person)+'</button>').join('')+'</div></section>'+
  '<div class="vd-stack"><section class="vd-card"><h3>'+esc(name)+'</h3><div class="vd-stats"><div><small>Подтверждено по маршруту</small><b>'+
  (due.length?confirmed+' из '+due.length:plans.length?'Сроки впереди':'Нет согласованного маршрута')+'</b></div><div><small>Разобрано</small><b>'+done+
  ' из '+shown.length+'</b></div></div><h3>Итоги за неделю</h3>'+list(shown)+'</section>'+detail(chosen)+'</div></div>'};
}
function paint(){
 const keep=host.querySelector('[data-vd-review]');
 legacy.hidden=state.view!=='journal';host.hidden=false;
 const items=state.view==='journal'?[]:rows();
 const users=typeof allUsers==='undefined'?[]:allUsers;
 const managers=[...new Set([...users.filter(u=>u.role==='manager'&&u.region==='Витебск').map(u=>u.name),
  ...items.map(row=>row.manager_name)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
 const {html,chosen}=state.view==='journal'?{html:''}:state.view==='week'?weekly(items,managers):queue(items,managers);
 host.innerHTML='<div class="vd-top"><div><h2>Визиты</h2><div class="vd-muted">'+
  (state.view==='week'?label(weekBounds(day()).start)+' — '+label(weekBounds(day()).end):'')+
  '</div></div><div class="vd-actions"><button type="button" class="btn-secondary" data-refresh>Обновить</button>'+
  (state.view==='journal'?'':'<button type="button" class="btn-primary" data-new-visit>Записать визит</button>')+'</div></div>'+
  '<div class="vd-controls">'+tab('view','queue','Очередь решений',state.view)+tab('view','week','Разбор недели',state.view)+
  tab('view','journal','История визитов',state.view)+'</div><div class="vd-feedback" role="status">'+
  esc(state.error||(!state.loadedAt&&state.flight?'Загружаю итоги визитов…':''))+'</div>'+html;
 const slot=host.querySelector('[data-vd-review]');
 if(slot&&keep&&keep.dataset.vdReview===slot.dataset.vdReview)slot.replaceWith(keep);
 else if(slot&&chosen)w.crmVisitReviewV2?.mount(slot,chosen.visit_id?{visitId:chosen.visit_id}:{taskId:chosen.task_id});
}
host.addEventListener('change',event=>{
 if(!event.target.matches('[data-manager]'))return;
 state.manager=event.target.value;state.selected='';state.limit=40;paint();
});
host.addEventListener('click',event=>{
 const button=event.target.closest('button');
 if(!button||button.closest('[data-vd-review]'))return;
 if(button.dataset.view){
  state.view=button.dataset.view;state.selected='';state.limit=40;
  if(state.view==='journal'){w.renderVisits?.();return;}
 }else if(button.dataset.stage){state.stage=button.dataset.stage;state.selected='';state.limit=40;}
 else if(button.dataset.person){state.manager=button.dataset.person;state.selected='';state.limit=40;}
 else if(button.dataset.row)state.selected=button.dataset.row;
 else if(button.hasAttribute('data-more'))state.limit+=40;
 else if(button.hasAttribute('data-refresh')){void load();return;}
 else if(button.hasAttribute('data-new-visit')){w.openAddVisit?.(null);return;}
 paint();
});
w.addEventListener('crm-visit-review-saved',event=>{
 if(!allowed(profile())||!state)return;
 const value=event.detail?.review;
 if(!value)return;
 const old=rows().find(row=>key(row)===key(value));
 if(old)state.reviews=[{...old,...value},...state.reviews.filter(row=>row.id!==value.id)];
 else state.loadedAt=0;
 if(state.view==='queue'&&value.closed_at&&state.selected===key(value))state.stage='closed';
 if(d.getElementById('page-visits')?.classList.contains('active'))paint();
});
w.crmVisitsDeskV1={render(snapshot){
 reset();
 if(!allowed(profile())){host.hidden=true;legacy.hidden=false;return false;}
 if(snapshot)state.ledger=snapshot.ledger;
 if(!state.flight&&(!state.loadedAt||Date.now()-state.loadedAt>=45000))void load();
 paint();
 return state.view!=='journal';
}};
})(window,document);
