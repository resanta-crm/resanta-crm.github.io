/* Director assignments in the existing stand card and CONNECT conversation. */
(function(){
'use strict';
const node=(tag,cls,value)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(value!=null)el.textContent=String(value);return el;};
const button=(text,action,primary=false)=>{const b=node('button',primary?'s268-primary':'s268-secondary',text);b.type='button';b.onclick=action;return b;};
const stateLabels={sent:'Отправлено',in_progress:'В работе',postponement:'Перенос на согласовании',completed:'Выполнено'};
const eventLabels={create:'Поставлено',read:'Прочитано',accept:'Взято в работу',postpone:'Запрошен перенос',approve_postpone:'Перенос согласован',reject_postpone:'Перенос отклонён',complete:'Выполнено',reopen:'Возврат на доработку',delegate:'Передано менеджеру',reminder:'Напоминание',overdue:'Просрочено'};
const fmtDate=value=>value?value.slice(0,10).split('-').reverse().join('.'):'—';
const localDay=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Minsk'});
const fmtTime=value=>value?new Date(value).toLocaleString('ru-RU',{timeZone:'Europe/Minsk',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
const requestId=()=>crypto.randomUUID();
async function call(db,action,args={}){
 const {data,error}=await db.rpc('crm_stand_director_workflow_v2',{p_action:action,...args});
 if(error)throw error;
 return data;
}
function label(form,text,input){
 const l=node('label','s268-director-label',text);l.append(input);form.append(l);return input;
}
function field(name,type,value='',max){
 const input=node(type==='textarea'?'textarea':'input');input.name=name;
 if(type!=='textarea')input.type=type;else input.rows=3;
 input.value=value;input.required=true;if(max)input.maxLength=max;
 return input;
}
function selector(name,values,selected){
 const el=node('select');el.name=name;el.required=true;
 for(const [id,title] of values){const opt=node('option','',title);opt.value=id;el.append(opt);}
 if(selected)el.value=selected;return el;
}
function dateInput(name,value=''){
 const e=field(name,'date',value);e.min=localDay();return e;
}
function actionArea(form,submitLabel,onCancel){
 const actions=node('div','s268-director-actions');
 const submit=node('button','s268-primary',submitLabel);submit.type='submit';
 const cancel=button('Отмена',onCancel);actions.append(submit,cancel);form.append(actions);
 const message=node('p','s268-muted');message.setAttribute('role','status');form.append(message);
 return {actions,submit,cancel,message};
}
async function submitForm(form,controls,operation,onSuccess){
 if(form.dataset.saving==='1')return;
 form.dataset.saving='1';controls.submit.disabled=true;controls.cancel.disabled=true;controls.message.textContent='Сохраняю…';
 try{const data=await operation();if(form.isConnected)onSuccess(data);}
 catch(error){controls.message.textContent=error?.message||'Не удалось сохранить. Повторите попытку.';}
 finally{form.dataset.saving='';controls.submit.disabled=false;controls.cancel.disabled=false;}
}
function createDraft(panel,context,initial,refresh){
 if(panel.querySelector('form[data-stand-create]'))return;
 const form=node('form','s268-director-form');form.dataset.standCreate='1';
 const directors=context.directors||[];
 if(!directors.length){panel.append(node('p','s268-muted','Нет доступных директоров филиала с подключёнными личными чатами.'));return;}
 const selected=directors.find(x=>x.recommended)?.id||(directors.length===1?directors[0].id:'');
 const choices=directors.map(x=>[x.id,[x.name,x.region].filter(Boolean).join(' · ')]);
 if(!selected)choices.unshift(['','Выберите директора']);
 const person=label(form,'Исполнитель',selector('assignee_id',choices,selected));
 const title=label(form,'Название поручения',field('title','text',initial?.title||'',160));
 const instruction=label(form,'Что сделать',field('instruction','textarea',initial?.instruction||'',2000));
 const due=label(form,'Срок выполнения',dateInput('due_on'));
 const priority=label(form,'Приоритет',selector('priority',[['средний','Обычный'],['высокий','Высокий'],['срочный','Срочный']],'средний'));
 const expected=label(form,'Ожидаемый результат',field('expected_result','textarea','',600));
 const controls=actionArea(form,'Поставить и отправить в личку',()=>form.remove());
 const id=requestId();
 form.onsubmit=event=>{
  event.preventDefault();
  void submitForm(form,controls,()=>call(context.db,'create',{p_placement_id:context.id,p_payload:{
   request_id:id,assignee_id:person.value,title:title.value,instruction:instruction.value,due_on:due.value,priority:priority.value,
   expected_result:expected.value,advice_key:initial?.key||null,photo_path:initial?.photoPath||null,
  }}),()=>{form.remove();refresh();});
 };
 panel.querySelector('[data-director-draft]').append(form);form.scrollIntoView({block:'nearest'});title.focus();
}
function renderCard(task,context){
 const card=node('article','s268-director-card');card.dataset.directorTask=task.task_id;
 const headline=node('div','s268-director-heading');headline.append(node('b','',task.title));
 const displayState=task.state==='sent'&&task.read_at?'Прочитано':stateLabels[task.state];
 const status=node('span','s268-pill '+(task.overdue?'warn':'good'),task.overdue?'Просрочено · '+displayState:displayState);
 headline.append(status);card.append(headline,node('p','s268-muted',[task.assignee,'до '+fmtDate(task.due_on),task.priority==='средний'?'обычный':task.priority].filter(Boolean).join(' · ')));
 card.append(node('small','',task.read_at?'Прочитано '+fmtTime(task.read_at):'Ещё не прочитано'));
 if(!context.chat){card.append(node('p','',task.instruction),node('p','s268-muted','Результат · '+task.expected_result));}
 if(task.proposed_due_on)card.append(node('p','','Просит перенести до '+fmtDate(task.proposed_due_on)+' · '+task.proposed_reason));
 if(task.result)card.append(node('p','','Отчёт · '+task.result));
 if(task.field_task)card.append(node('p','s268-muted','Менеджер · '+task.field_task.manager+' · '+
  (task.field_task.done?'Задача выполнена':task.field_task.due_on?'Визит '+fmtDate(task.field_task.due_on):'Ожидает визита')));
 const actions=node('div','s268-director-actions');
 const apply=async(action,request,payload)=>call(context.db,action,{p_task_id:task.task_id,p_payload:{request_id:request,revision:task.revision,...payload}});
 const act=(action,caption,settings={})=>{
  if(!settings.date&&!settings.note&&!settings.delegate){
   const id=requestId();
   actions.append(button(caption,async event=>{
    const pressed=event.currentTarget;if(pressed.disabled)return;
    pressed.disabled=true;
    try{context.changed(await apply(action,id,{}));}
    catch(error){
     let message=card.querySelector('[data-director-error]');
     if(!message){message=node('p','s268-muted');message.dataset.directorError='1';message.setAttribute('role','status');card.append(message);}
     message.textContent=error.message||'Не удалось сохранить статус.';
    }finally{pressed.disabled=false;}
   },settings.primary));
   return;
  }
  actions.append(button(caption,()=>{
   if(card.querySelector('form'))return;
   const form=node('form','s268-director-form');
   const controlsInput={};
   if(settings.date)controlsInput.due_on=label(form,settings.date,dateInput('due_on'));
   if(settings.note)controlsInput.note=label(form,settings.note,field('note','textarea','',2000));
   if(settings.delegate){
    controlsInput.title=label(form,'Задача менеджеру',field('title','text',task.title,160));
    controlsInput.instruction=label(form,'Что сделать',field('instruction','textarea',task.instruction,2000));
   }
   const controls=actionArea(form,caption,()=>form.remove());
   const id=requestId();
   form.onsubmit=e=>{e.preventDefault();const values=Object.fromEntries(Object.entries(controlsInput).map(([k,v])=>[k,v.value]));
    void submitForm(form,controls,()=>apply(action,id,values),next=>{form.remove();context.changed(next);});};
   card.append(form);(form.querySelector('input,textarea')||controls.submit).focus();
  },settings.primary));
 };
 if(task.assignee_id===context.actor){
  if(task.state==='sent')act('accept','Взять в работу',{primary:true});
  if(['sent','in_progress'].includes(task.state))act('postpone','Отложить',{date:'Новый срок',note:'Причина переноса'});
  if(task.state==='in_progress'){
   act('complete','Выполнено',{primary:true,note:'Фактический результат'});
   if(task.can_delegate)act('delegate','Передать менеджеру',{delegate:true});
  }
 }
 if(task.author_id===context.actor){
  if(task.state==='postponement'){
   act('approve_postpone','Согласовать перенос',{primary:true});
   act('reject_postpone','Отклонить перенос');
  }
  if(task.state==='completed')act('reopen','Вернуть на доработку',{date:'Новый срок',note:'Что необходимо доработать'});
 }
 if(context.chat)actions.append(button('Открыть стенд',()=>window.crmOpenStandDetail?.(task.placement_id).catch(error=>alert(error.message))));
 else if(context.openChat)actions.append(button('Открыть чат',()=>context.openChat(task.room_id)));
 card.append(actions);
 if(task.history?.length){
  const details=node('details','s268-director-history');details.append(node('summary','','История · '+task.history.length));
  for(const item of task.history)details.append(node('p','s268-muted',[fmtTime(item.created_at),
   item.actor_id===task.author_id?task.author_name:item.actor_id===task.assignee_id?task.assignee:'CRM',
   eventLabels[item.action]||item.action,item.note].filter(Boolean).join(' · ')));
  card.append(details);
 }
 return card;
}
function mountStand(host,id,db,actor){
 const context={id,db,actor,directors:[]};
 let loading=false,data=null,draft=null,lastSignature='';
 const draftZone=node('div');draftZone.dataset.directorDraft='1';
 const status=node('p','s268-muted');status.setAttribute('role','status');
 const list=node('div','s268-director-list');
 const header=node('div','s268-director-heading');header.append(node('h3','','Поручения директора'));
 const create=button('Поручить директору филиала',()=>openDraft(),true);create.hidden=true;header.append(create);
 host.replaceChildren(header,draftZone,status,list);
 async function refresh(){
  if(loading||!host.isConnected)return;
  loading=true;
  try{
   data=await call(db,'list',{p_placement_id:id});
   if(!host.isConnected)return;
   context.directors=data.directors;create.hidden=!data.can_create;
   status.textContent=data.tasks.length?'':'Поручений пока нет.';
   const signature=JSON.stringify(data.tasks);
   if(signature!==lastSignature&&!list.querySelector('form')){
    const expanded=new Set([...list.querySelectorAll('details[open]')].map(e=>e.closest('[data-director-task]')?.dataset.directorTask));
    list.replaceChildren(...data.tasks.map(task=>{
     const card=renderCard(task,{db,actor,changed:()=>void refresh(),
      openChat:async room=>{if(await window.crmConnectOpenRoom136?.(room))host.closest('#s268-overlay')?.remove();}});
     if(expanded.has(task.task_id)){const history=card.querySelector('details');if(history)history.open=true;}
     return card;
    }));
    lastSignature=signature;
   }
   if(draft&&data.can_create){createDraft(host,context,draft,()=>void refresh());draft=null;}
  }catch(error){status.textContent=error.message||'Поручения временно недоступны.';}
  finally{loading=false;}
 }
 function openDraft(initial={}){
  if(data?.can_create){createDraft(host,context,initial,()=>void refresh());return;}
  draft=initial;void refresh();
 }
 refresh();
 const ticker=setInterval(()=>{
  if(!host.isConnected){clearInterval(ticker);return;}
  if(document.visibilityState==='visible'&&!host.querySelector('form'))void refresh();
 },15000);
 return {openDraft};
}
const reads=new Set();
let chatGeneration=0;
async function syncChat(host,room,db,actor,active){
 const generation=++chatGeneration;
 try{
  const data=await call(db,'chat',{p_room_id:room});
  if(generation!==chatGeneration||!active()||!host.isConnected)return;
  for(const task of data.tasks){
   const bubble=host.querySelector('[data-message="'+task.message_id+'"]');if(!bubble)continue;
   const old=bubble.querySelector('[data-director-task]');
   const key=JSON.stringify([task.revision,task.read_at,task.overdue,task.history?.length,task.field_task]);
   bubble.querySelector('.c216-receipt')?.remove();
   if(old?.querySelector('form'))continue;
   let card=old;
   if(!old||old.dataset.signature!==key){
    card=renderCard(task,{db,actor,chat:true,changed:()=>{
     card.remove();void syncChat(host,room,db,actor,active);
    }});
    card.dataset.signature=key;old?old.replaceWith(card):bubble.append(card);
   }
   if(task.assignee_id===actor&&!task.read_at&&!reads.has(task.task_id)&&typeof IntersectionObserver==='function'){
    const observer=new IntersectionObserver(entries=>{
     const visible=entries.find(x=>x.isIntersecting);
     if(!visible||document.visibilityState!=='visible'||!active()||!card.isConnected)return;
     const rect=visible.intersectionRect;
     if(!card.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2)))return;
     observer.disconnect();if(reads.has(task.task_id))return;reads.add(task.task_id);
     call(db,'read',{p_task_id:task.task_id}).then(()=>{reads.delete(task.task_id);void syncChat(host,room,db,actor,active);}).catch(()=>reads.delete(task.task_id));
    },{root:host,threshold:0.1});
    observer.observe(card);
    setTimeout(()=>observer.disconnect(),20000);
   }
  }
 }catch(_){/* Ordinary chats remain usable while task state is temporarily unavailable. */}
}
window.crmStandDirectorWorkflow=Object.freeze({mountStand,syncChat});
})();
