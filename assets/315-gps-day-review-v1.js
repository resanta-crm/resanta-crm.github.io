/* A director's decision applies to a workday and is independent of the GPS and visit evidence. */
(function(w){
'use strict';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const day=value=>String(value).split('-').reverse().join('.');
const states={confirmed:'День подтверждён',not_confirmed:'День не подтверждён'};
const rowKey=row=>row.manager_id+'|'+row.work_date;
const time=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Minsk'});
const controllers=new WeakMap();

function mount(host,options){
 const existing=controllers.get(host);
 if(existing){existing.update(options);return;}
 let settings=options,key='',epoch=0,rows=[],selected='',requests=new Map(),busy=false,loaded=false;
 host.innerHTML='<details><summary><b>Подтверждение рабочего дня</b></summary>'+
  '<div class="g-detail"><div class="g-controls"><label>Менеджер и день<select data-day-select></select></label>'+
  '<button type="button" data-day-reload>Обновить список</button></div>'+
  '<div data-day-form></div><p data-day-message class="g-muted" role="status"></p></div></details>';
 const details=host.querySelector('details'),select=host.querySelector('[data-day-select]'),form=host.querySelector('[data-day-form]');
 const message=host.querySelector('[data-day-message]'),reload=host.querySelector('[data-day-reload]');
 const active=()=>rows.find(row=>rowKey(row)===selected);
 const requestKey=o=>[o.actor,o.from,o.to,o.manager].join('|');
 const describe=row=>row.active?'День в процессе':states[row.review?.decision]||'Без решения';

 function render(){
  if(!rows.some(row=>rowKey(row)===selected))selected=rowKey(rows.find(row=>!row.active)||rows[0]||{});
  select.innerHTML=rows.map(row=>'<option value="'+esc(rowKey(row))+'">'+esc(day(row.work_date)+' · '+row.manager+' · '+describe(row))+'</option>').join('');
  if(rows.length)select.value=selected;
  select.disabled=busy||!rows.length;
  reload.disabled=busy;
  const row=active();
  if(!row){form.innerHTML='';return;}
  const previous=row.review;
  form.innerHTML='<p class="g-muted">'+(row.workday_id?'Есть запись рабочего дня':'Нет записи рабочего дня GPS')+
   ' · ТТ по маршруту '+Number(row.plans||0)+'</p>'+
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
  const token=++epoch,{from,to,manager}=settings;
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
 details.addEventListener('toggle',()=>{if(details.open&&!loaded&&!busy)void load();});
 const update=o=>{
  settings=o;
  const next=requestKey(o);
  if(next===key)return;
  key=next;epoch++;rows=[];selected='';requests=new Map();busy=false;loaded=false;message.textContent='';
  render();
  if(details.open)void load();
 };
 controllers.set(host,{update});update(options);
}

w.RESANTA_GPS_DAY_REVIEW_V1={mount};
})(window);
