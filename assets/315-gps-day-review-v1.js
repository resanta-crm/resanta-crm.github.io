/* A director's decision applies to a workday and is independent of the GPS and visit evidence. */
(function(w){
'use strict';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const day=value=>String(value).split('-').reverse().join('.');
const states={confirmed:'День подтверждён',not_confirmed:'День не подтверждён'};
const rowKey=row=>row.manager_id+'|'+row.work_date;
const time=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Minsk'});
const clock=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Minsk'});
const calendar=new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Minsk'});
const controllers=new WeakMap();
const at=value=>value?clock.format(new Date(value)):'—';

function monthRange(month,today){
 const [year,number]=month.split('-').map(Number);
 const end=new Date(Date.UTC(year,number,0)).toISOString().slice(0,10);
 return {from:month+'-01',to:end<today?end:today};
}

function mount(host,options){
 const existing=controllers.get(host);
 if(existing){existing.update(options);return;}
 let settings=options,key='',epoch=0,rows=[],selected='',requests=new Map(),busy=false,loaded=false,early=false;
 host.innerHTML='<details><summary><b>Рабочие дни</b></summary>'+
  '<div class="g-detail"><div class="g-controls"><label>Менеджер и день<select data-day-select></select></label>'+
  '<label data-day-month-label hidden>Месяц<input type="month" data-day-month></label>'+
  '<button type="button" data-day-reload>Обновить список</button></div>'+
  '<p data-day-early class="g-muted"></p>'+
  '<div data-day-form></div><p data-day-message class="g-muted" role="status"></p></div></details>';
 const details=host.querySelector('details'),select=host.querySelector('[data-day-select]'),form=host.querySelector('[data-day-form]');
 const message=host.querySelector('[data-day-message]'),reload=host.querySelector('[data-day-reload]');
 const month=host.querySelector('[data-day-month]'),monthLabel=host.querySelector('[data-day-month-label]'),earlyStatus=host.querySelector('[data-day-early]');
 const today=()=>calendar.format(new Date());
 const candidates=()=>early?rows.filter(row=>Number(row.early_minutes)>0):rows;
 const active=()=>rows.find(row=>rowKey(row)===selected);
 const requestKey=o=>[o.actor,o.from,o.to,o.manager].join('|');
 const describe=row=>row.active?'День в процессе':states[row.review?.decision]||'Без решения';

 function render(){
  const visible=candidates();
  if(!visible.some(row=>rowKey(row)===selected))selected=rowKey(visible.find(row=>!row.active)||visible[0]||{});
  select.innerHTML=visible.map(row=>'<option value="'+esc(rowKey(row))+'">'+esc(day(row.work_date)+' · '+row.manager+' · '+
   (early?row.early_minutes+' мин. раньше · ':'')+describe(row))+'</option>').join('');
  if(visible.length)select.value=selected;
  select.disabled=busy||!visible.length;
  reload.disabled=busy;
  month.disabled=busy;monthLabel.hidden=!early;
  const noEnd=rows.filter(row=>row.scheduled_end_at&&!row.active&&!row.declared_end_at).length;
  earlyStatus.textContent=early&&loaded?'Ранних завершений · '+visible.length+(noEnd?' · Дней с графиком без отметки завершения · '+noEnd:''):'';
  const row=active();
  if(!row){form.innerHTML='';return;}
  const previous=row.review;
  const facts=[['Начало GPS-сеанса',at(row.gps_started_at)],['Первый подтверждённый визит',row.first_arrival?at(row.first_arrival):'Нет подтверждённого времени'],
   ['Последний подтверждённый визит',row.last_arrival?at(row.last_arrival):'Нет подтверждённого времени'],['Окончание по графику маршрута',at(row.scheduled_end_at)],
   ['День завершён менеджером',row.declared_end_at?at(row.declared_end_at):'Отметки нет']];
  form.innerHTML='<p class="g-muted">'+(row.office_day?'Офисный день · ':'')+'ТТ по маршруту '+Number(row.plans||0)+'</p>'+
   '<dl class="g-day-facts">'+facts.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>'+
   (row.early_minutes>0?'<p class="g-warn">Завершение на '+Number(row.early_minutes)+' мин. раньше графика маршрута</p>':'')+
   (row.workday_id&&w.crmGpsOpenFocusV20261109?'<button type="button" data-day-map>Открыть карту дня</button>':'')+
   (previous?'<p><b>'+esc(describe(row))+'</b> · '+esc(row.reviewer||'Руководитель')+
    ' · '+esc(time.format(new Date(previous.created_at)))+'</p><p>'+esc(previous.reason)+'</p>':'')+
   (row.active?'<p class="g-muted">Решение можно записать после завершения дня.</p>':
    '<label>Комментарий руководителя<textarea data-day-reason rows="2" minlength="5" maxlength="1000" placeholder="На основании чего принято решение">'+
    esc(requests.get(selected)?.reason||'')+'</textarea></label>'+
    '<div class="g-tabs"><button type="button" class="g-primary" data-day-save="confirmed">Подтвердить день</button>'+
    '<button type="button" data-day-save="not_confirmed">Не подтверждать день</button></div>');
 }

 async function rpc(name,args){
  let query=settings.db.rpc(name,args);
  if(typeof query.abortSignal==='function'&&typeof globalThis.AbortSignal?.timeout==='function')query=query.abortSignal(AbortSignal.timeout(10000));
  const result=await query;
  if(result.error)throw result.error;
  return result.data;
 }

 async function load(){
  const token=++epoch,{manager}=settings;
  const {from,to}=early?monthRange(month.value||settings.to.slice(0,7),today()):settings;
  busy=true;render();message.textContent='Загружаю рабочие дни…';
  try{
   const result=await rpc('crm_gps_day_review_list_v1',{p_from:from,p_to:to,p_manager:manager});
   if(token!==epoch)return;
   rows=Array.isArray(result)?result:[];loaded=true;
   message.textContent=rows.length?'':'За выбранный период нет рабочих дней с маршрутом, визитом или записью GPS.';
  }catch{
   if(token===epoch)message.textContent='Не удалось загрузить рабочие дни. Нажмите «Обновить список».';
  }finally{if(token===epoch){busy=false;render();}}
 }

 form.addEventListener('input',event=>{
  if(event.target.matches('[data-day-reason]'))requests.set(selected,{reason:event.target.value});
 });
 form.addEventListener('click',async event=>{
  if(event.target.closest('[data-day-map]')){
   const row=active();if(row?.workday_id)w.crmGpsOpenFocusV20261109?.(row.workday_id);return;
  }
  const button=event.target.closest('[data-day-save]'),row=active();
  if(!button||!row||row.active||busy)return;
  const reason=form.querySelector('[data-day-reason]').value.trim(),decision=button.dataset.daySave;
  if(reason.length<5){message.textContent='Укажите основание решения в комментарии.';form.querySelector('[data-day-reason]').focus();return;}
  const token=epoch,rowId=selected,old=requests.get(rowId),previous=row.review?.id||null;
  const id=old?.reason===reason&&old?.decision===decision&&old?.previous===previous?old.id:crypto.randomUUID();
  requests.set(rowId,{reason,decision,previous,id});
  busy=true;select.disabled=true;reload.disabled=true;
  for(const control of form.querySelectorAll('textarea,button'))control.disabled=true;
  message.textContent='Сохраняю решение…';
  try{
   const review=await rpc('crm_gps_day_review_save_v1',{p_manager:row.manager_id,p_day:row.work_date,p_decision:decision,p_reason:reason,p_previous:previous,p_request:id});
   if(token!==epoch)return;
   row.review=review;row.reviewer=settings.reviewer;requests.delete(rowId);
   message.textContent='Решение сохранено.';
  }catch(error){
   if(token!==epoch)return;
   if(String(error?.message||error).includes('GPS_DAY_CHANGED')){
    const reloading=load(),reloadToken=epoch;
    await reloading;
    if(reloadToken===epoch&&loaded)message.textContent='Решение уже изменилось. Проверьте последнюю запись перед сохранением.';
   }else message.textContent='Не удалось сохранить решение. Комментарий остался в форме.';
  }finally{if(token===epoch){busy=false;render();}}
 });
 select.addEventListener('change',()=>{selected=select.value;message.textContent='';render();});
 reload.addEventListener('click',()=>void load());
 month.addEventListener('change',()=>{if(/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)&&month.value<=today().slice(0,7)){loaded=false;void load();}});
 details.addEventListener('toggle',()=>{if(details.open&&!loaded&&!busy)void load();});
 const update=o=>{
  settings=o;
  const next=requestKey(o);
  if(next===key)return;
  key=next;epoch++;rows=[];selected='';requests=new Map();busy=false;loaded=false;message.textContent='';
  month.value=o.to.slice(0,7);month.max=today().slice(0,7);
  render();
  if(details.open)void load();
 };
 const open=showEarly=>{
  const changed=early!==showEarly;
  early=showEarly;details.open=true;
  if(changed||!loaded&&!busy){rows=[];loaded=false;void load();}
  details.scrollIntoView?.({behavior:'smooth',block:'start'});
 };
 controllers.set(host,{update,open});update(options);
}

w.RESANTA_GPS_DAY_REVIEW_V1={mount,open:(host,early)=>controllers.get(host)?.open(early)};
})(window);
