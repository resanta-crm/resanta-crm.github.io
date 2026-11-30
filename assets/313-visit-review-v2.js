(function(w,d){
'use strict';
const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const date=value=>value?String(value).slice(0,10).split('-').reverse().join('.'):'';
const rootState=new WeakMap();
const profile=()=>typeof currentProfile==='undefined'?w.currentProfile:currentProfile;
async function rpc(name,args,timeout){
 const request=db.rpc(name,args);
 const bounded=timeout&&typeof request.abortSignal==='function'&&globalThis.AbortSignal?.timeout;
 const {data,error}=await (bounded?request.abortSignal(AbortSignal.timeout(timeout)):request);
 if(error)throw error;
 return data;
}
function history(context,exclude){
 const previous=context?.visits||[];
 const reviews=(context?.reviews||[]).filter(row=>row.id!==exclude);
 if(!previous.length&&!reviews.length)return '<p class="rv-muted">Ранее записанных визитов и договорённостей нет.</p>';
 return '<div class="rv-history">'+reviews.map(row=>'<div><b>Разбор руководителя · '+date(row.discussed_on)+'</b>'+
  '<p>'+esc(row.agreement)+'</p>'+(row.objection?'<p class="rv-muted">Возражение · '+esc(row.objection)+'</p>':'')+'</div>').join('')+
  previous.map(row=>'<div><b>Визит · '+date(row.date)+(row.result?' · '+esc(row.result):'')+'</b>'+
   '<p>'+esc(row.agreements||row.text||'')+'</p>'+(row.scope==='client'?'<small class="rv-muted">История клиента</small>':'')+'</div>').join('')+'</div>';
}
const errorText=error=>({
 VISIT_REVIEW_FIELDS:'Запишите, что произошло. Для закрытия также укажите конкретную договорённость.',
 VISIT_REVIEW_ALREADY_CLOSED:'Разбор уже закрыт. Обновите карточку.',
 VISIT_REVIEW_DIFFERENT_TASK:'Этот визит уже разобран по другой задаче.',
 VISIT_REVIEW_ACTUAL_VISIT_REQUIRED:'Для закрытия разбора нужен зарегистрированный визит.',
 VISIT_REVIEW_FORBIDDEN:'Закрыть разбор может руководитель с доступом к клиенту.'
}[error?.message]||'Не удалось загрузить или сохранить итог. Повторите попытку.');
const labelOf=(v,p)=>v?'Закрыть визит':p?'Закрыть задачу':'Закрыть разбор';
function mount(root,{taskId=null,visitId=null}={}){
 if(!root||(!taskId&&!visitId))return;
 const local=rootState.get(root);
 if(local?.actor===profile()?.id&&local.taskId===taskId&&local.visitId===visitId)return;
 const state={actor:profile()?.id,taskId,visitId,data:null,busy:false,request:null,message:''};
 const args={p_task:taskId,p_visit:visitId};
 rootState.set(root,state);
 const active=()=>rootState.get(root)===state&&profile()?.id===state.actor;
 const busy=message=>{root.innerHTML='<p class="rv-muted" role="status">'+esc(message)+'</p>';};
 async function load(){
  busy('Загружаю итог разговора…');
  try{
   state.data=await rpc('crm_visit_review_get_v2',args,10000);
   if(active())paint();
  }catch(error){
   if(!active())return;
   busy(errorText(error));
   const retry=d.createElement('button');
   retry.type='button';retry.textContent='Повторить';retry.onclick=load;root.append(retry);
  }
 }
 function paint(){
  const {visit,review,potential_open,task_report,history:prior,can_close}=state.data||{};
  const canEdit=profile()?.role==='boss'&&!review?.closed_at;
  root.innerHTML='<section class="rv-review">'+
   (visit?'<div class="rv-source"><b>Запись визита · '+date(visit.date)+'</b><p>'+esc([visit.result,visit.text].filter(Boolean).join(' · '))+'</p></div>':
    '<p class="rv-muted">К этой задаче пока нет записи визита в журнале.</p>')+
   (task_report?'<div class="rv-source"><b>Ранее записанный итог по задаче</b><p>'+esc(task_report)+'</p></div>':'')+
   '<details class="rv-prior"'+(!visit&&prior?.visits?.length?' open':'')+'><summary>Предыдущие визиты и договорённости</summary>'+history(prior,review?.id)+'</details>'+
   (canEdit?'<form class="rv-form"><label>Что произошло<textarea required name="fact" minlength="3" maxlength="2000">'+esc(review?.fact||'')+'</textarea></label>'+
    '<label>Что мешает / возражение клиента<textarea name="objection" maxlength="2000">'+esc(review?.objection||'')+'</textarea></label>'+
    '<label>О чём договорились с менеджером<textarea name="agreement" maxlength="2000">'+esc(review?.agreement||'')+'</textarea></label>'+
    '<div class="rv-actions"><button type="submit" name="save" value="draft" class="btn-secondary">Сохранить комментарий</button>'+
     (can_close?'<button type="submit" name="save" value="close" class="btn-primary">'+labelOf(visit,potential_open)+'</button>':'')+'</div>'+
    (potential_open?'<p class="rv-muted">Подтверждение итога завершит задачу по потенциальному клиенту.</p>':'')+
    '<p role="status" data-rv-message>'+esc(state.message)+'</p></form>':review?'<div class="rv-source"><b>Комментарий руководителя'+(review.closed_at?' · разбор закрыт':'')+'</b>'+
     '<p>'+esc(review.fact)+'</p>'+(review.objection?'<p>'+esc(review.objection)+'</p>':'')+
     (review.agreement?'<p><b>Договорились</b> '+esc(review.agreement)+'</p>':'')+'</div>':
     '<p class="rv-muted">Комментария руководителя пока нет.</p>')+
   '</section>';
  root.querySelector('form')?.addEventListener('submit',async event=>{
   event.preventDefault();
   if(state.busy)return;
   const form=event.currentTarget,values=Object.fromEntries(new FormData(form));
   const close=event.submitter?.getAttribute('value')==='close',message=form.querySelector('[data-rv-message]');
   if(close&&String(values.agreement||'').trim().length<5){
    message.textContent='Укажите конкретную договорённость с менеджером.';
    form.querySelector('[name=agreement]')?.focus();return;
   }
   const body={...args,p_fact:values.fact.trim(),p_objection:values.objection.trim(),p_agreement:values.agreement.trim(),p_close:close};
   const signature=JSON.stringify(body);
   if(state.request?.signature!==signature)state.request={signature,id:crypto.randomUUID()};
   state.busy=true;
   for(const button of form.querySelectorAll('button'))button.disabled=true;
   try{
    const result=await rpc('crm_visit_review_save_v2',{...body,p_request:state.request.id});
    if(!active())return;
    state.request=null;
    state.data.review=result.review;
    state.message=close?'':'Комментарий сохранён.';
    if(close)state.data.potential_open=false;
    paint();
    w.dispatchEvent(new w.CustomEvent('crm-visit-review-saved',{detail:result}));
   }catch(error){
    if(active())message.textContent=errorText(error);
   }finally{
    state.busy=false;
    for(const button of form.querySelectorAll('button'))button.disabled=false;
   }
  });
 }
 void load();
}
async function routeHistory(routeId,clientId){
 return history(await rpc('crm_visit_review_context_v2',{p_route:routeId,p_client:clientId}));
}
w.crmVisitReviewV2={mount,routeHistory};
})(window,document);
