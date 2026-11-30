/* Personal reminders use the same notification queue as Lera. */
(function(window,document){
'use strict';
if(window.crmCalendarPersonalV1)return;
const zone='Europe/Moscow';
const dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
const clockFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:zone,hour:'2-digit',minute:'2-digit'});
const fullFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:zone,day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'});
const day=value=>dateFormat.format(new Date(value));
const dbClient=()=>typeof db!=='undefined'?db:window.db;
const user=()=>{try{return currentUser?.id||'';}catch{return '';}};
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const leads=[[0,'В момент события'],[5,'За 5 минут'],[10,'За 10 минут'],[15,'За 15 минут'],[30,'За 30 минут'],[60,'За час'],[120,'За 2 часа'],[1440,'За день']];
let host,actor='',focus='',range='',items=[],telegram=null,request=0,edit=null,notice='',loadError=false;
const button=(label,action)=>'<button type="button" class="cmp-btn" data-cpr-action="'+action+'">'+label+'</button>';
const current=()=>!!actor&&actor===user()&&host?.isConnected;
function requestId(){
 if(window.crypto.randomUUID)return window.crypto.randomUUID();
 const bytes=window.crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&15)|64;
 bytes[8]=(bytes[8]&63)|128;
 const hex=Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

function paint(){
 if(!current())return;
 const rows=items.filter(item=>day(item.event_at)===focus);
 host.innerHTML=(rows.length?'<h4>Напоминания</h4>'+rows.map(item=>'<p><strong>'+esc(clockFormat.format(new Date(item.event_at)))+'</strong> · '+esc(item.title)+'</p>').join(''):'')+
  (loadError?'<p class="cmp-error">Не удалось загрузить напоминания. '+button('Повторить','retry')+'</p>':'')+
  (notice?'<p class="cmp-notice" role="status">'+esc(notice)+'</p>':'')+
  (edit?'<form data-cpr-form class="cmp-panel cmp-editor"><h3>Новое напоминание</h3><div class="cmp-form">'+
   '<label>О чём напомнить<input name="title" required minlength="3" maxlength="160" value="'+esc(edit.title)+'" placeholder="Например, позвонить клиенту"></label>'+
   '<label>Дата<input name="date" type="date" required min="'+day(Date.now())+'" value="'+esc(edit.date)+'"></label>'+
   '<label>Время (МСК)<input name="time" type="time" required value="'+esc(edit.time)+'"></label>'+
   '<label>Когда напомнить<select name="lead">'+leads.map(([value,label])=>'<option value="'+value+'"'+(Number(edit.lead)===value?' selected':'')+'>'+label+'</option>').join('')+'</select></label></div>'+
   '<p class="cmp-muted">'+(telegram===true?'Уведомление придёт в CRM и Telegram.':telegram===false?'Уведомление придёт в CRM. Telegram для этого аккаунта не подключён.':'Уведомление придёт в CRM и подключённый Telegram.')+'</p>'+
   (edit.error?'<p class="cmp-error" role="alert">'+esc(edit.error)+'</p>':'')+
   '<div class="cmp-row"><button class="cmp-btn strong" type="submit"'+(edit.busy?' disabled':'')+'>'+(edit.busy?'Сохраняю…':'Сохранить напоминание')+'</button>'+button('Закрыть','close')+'</div></form>':'');
}
function markDays(){
 const counts=new Map();
 for(const item of items){const date=day(item.event_at);counts.set(date,(counts.get(date)||0)+1);}
 for(const cell of host.closest('#cmp-root')?.querySelectorAll('[data-cmp-date]')||[]){
  cell.querySelector('[data-cpr-marker]')?.remove();
  const count=counts.get(cell.dataset.cmpDate);
  if(!count)continue;
  const marker=document.createElement('span');
  marker.dataset.cprMarker='';
  marker.className='cmp-muted';
  marker.textContent='🔔 '+count;
  marker.setAttribute('aria-label','Напоминаний: '+count);
  cell.append(marker);
 }
}
async function refresh(){
 const token=++request,owner=actor;
 loadError=false;
 try{
  const [from,to]=range.split('/');
  const result=await dbClient().rpc('crm_calendar_personal_list_v1',{p_from:from,p_to:to});
  if(token!==request||owner!==user())return;
  if(result.error)throw result.error;
  items=result.data?.items||[];
  telegram=!!result.data?.telegram_ready;
 }catch{
  if(token!==request||owner!==user())return;
  loadError=true;
 }
 if(!current())return;
 markDays();
 // A completed month request should not interrupt typing.
 if(!edit||!host.contains(document.activeElement))paint();
}
function openForm(selected){
 if(!current())return;
 if(edit?.busy)return;
 const now=Date.now(),suggestion=Math.ceil((now+30*60000)/(15*60000))*15*60000;
 const date=selected>day(now)?selected:day(suggestion);
 edit={title:'',date,time:date===day(suggestion)?clockFormat.format(new Date(suggestion)):'09:00',lead:15,busy:false,error:''};
 notice='';
 paint();
 host.querySelector('[name="title"]')?.focus();
}
async function save(event){
 event.preventDefault();
 const entry=edit,owner=actor;
 if(!entry||entry.busy||!current())return;
 const title=entry.title.trim(),start=new Date(entry.date+'T'+entry.time+':00+03:00'),lead=Number(entry.lead);
 if(title.length<3||!Number.isFinite(+start)){
  entry.error='Введите название, дату и время.';
  paint();
  return;
 }
 const key=JSON.stringify([title,+start,lead]);
 if(entry.key!==key){
  if(+start-lead*60000<=Date.now()){
   entry.error='Уведомление должно быть в будущем. Измените время или выберите более короткий интервал.';
   paint();
   return;
  }
  entry.key=key;
  entry.id=requestId();
 }
 entry.busy=true;
 entry.error='';
 paint();
 try{
  const result=await dbClient().rpc('crm_calendar_personal_save_v1',{p_id:entry.id,p_title:title,p_event_at:start.toISOString(),p_lead:lead});
  if(!current()||actor!==owner||edit!==entry)return;
  if(result.error)throw result.error;
  const reminder=result.data;
  telegram=!!reminder.telegram_ready;
  notice='Напомню '+fullFormat.format(new Date(reminder.due_at))+' (МСК) '+(telegram?'в CRM и Telegram.':'в CRM.');
  edit=null;
  paint();
  void refresh();
  void window.crmCalendarInvitesV3?.poll?.();
 }catch(error){
  if(!current()||actor!==owner||edit!==entry)return;
  entry.busy=false;
  entry.error=/outside_range/.test(error?.message||'')?'Выберите будущее время уведомления. Событие можно запланировать на ближайшие 90 дней.':'Не удалось сохранить напоминание. Повторите попытку.';
  paint();
 }
}
function mount(slot,selected,days){
 if(!slot||!user())return;
 if(actor!==user()){
  actor=user();range='';items=[];edit=null;telegram=null;notice='';loadError=false;
 }
 host=slot;
 focus=selected;
 const end=new Date(Date.parse(days.at(-1)+'T00:00:00+03:00')+86400000);
 const nextRange=days[0]+'T00:00:00+03:00/'+end.toISOString();
 host.onsubmit=save;
 host.oninput=host.onchange=event=>{
  const {name,value}=event.target;
  if(edit&&!edit.busy&&['title','date','time','lead'].includes(name))edit[name]=value;
 };
 host.onclick=event=>{
  const action=event.target.closest('[data-cpr-action]')?.dataset.cprAction;
  if(action==='close'&&!edit?.busy){edit=null;paint();}
  if(action==='retry')void refresh();
 };
 if(nextRange!==range){
  range=nextRange;
  void refresh();
 }
 markDays();
 paint();
}
window.crmCalendarPersonalV1=Object.freeze({mount,openForm,refresh});
})(window,document);
