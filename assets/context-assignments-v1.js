/* One contextual assignment action for existing CRM pages and CONNECT direct chats. */
(() => {
 'use strict';
 const app=document.getElementById('app');
 const standaloneGps=!app&&document.body?.hasAttribute('data-gps-compact');
 if(!app&&!standaloneGps)return;
 const dbClient=()=>typeof db==='undefined'?null:db;
 const profile=()=>typeof currentProfile==='undefined'?null:currentProfile;
 const node=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=String(text);return el;};
 const labels={delivered:'Доставлено',in_progress:'Взято в работу',completed:'Выполнено',overdue:'Просрочено'};
 const utc=id=>new Date(id).toLocaleString('ru-RU',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
 const localInput=date=>{
  const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date);
  const get=kind=>parts.find(p=>p.type===kind)?.value||'00';
  return get('year')+'-'+get('month')+'-'+get('day')+'T'+get('hour')+':'+get('minute');
 };
 const isVisible=el=>!!el&&el.getClientRects().length>0&&!el.disabled;
 const button=(caption,run,cls='btn-secondary')=>{const el=node('button',cls,caption);el.type='button';el.addEventListener('click',run);return el;};
 let lastSelection=null,dialog=null,directory=null,directoryActor=null,opening=false;
 const activePage=()=>app?.dataset.activePage||'';
 const actor=()=>standaloneGps?null:profile()?.id;
 const currentSection=()=>standaloneGps?'gps-control':activePage();
 const activeTitle=()=>standaloneGps?'GPS-контроль':document.getElementById('topbar-title')?.textContent?.trim()||currentSection();
 const ownPage=()=>document.getElementById('page-'+activePage());
 const skipTags=new Set(['password','file','hidden']);
 const controls=()=>{
  const page=ownPage();if(!page)return [];
  return [...page.querySelectorAll('input,select')].filter(el=>isVisible(el)&&!skipTags.has(el.type)&&
   (el.id||el.name)&&!el.closest('[data-context-assignment]')&&
   (el.tagName==='SELECT'||['date','datetime-local','month','search','text','number','checkbox','radio'].includes(el.type))&&
   (!['checkbox','radio'].includes(el.type)||el.checked)&&String(el.value||'').length<=100)
   .slice(0,20).map(el=>({key:el.id||el.name,by:el.id?'id':'name',value:el.value}));
 };
 function selectedObject(){
  if(!lastSelection||lastSelection.section!==currentSection())return null;
  return lastSelection.object;
 }
 function objectText(record){
  const copy=record.cloneNode(true);
  copy.querySelectorAll('[data-context-assignment]').forEach(action=>action.remove());
  const clean=value=>String(value||'').replace(/\s+/g,' ').trim().slice(0,240);
  const title=copy.querySelector('.cc-name,[data-client-name],.card-title,td:first-child,th:first-child,h2,h3,h4,strong,b');
  return {text:clean(title?.textContent||copy.textContent),signature:clean(copy.textContent)};
 }
 function pickObject(el){
  const closest=el.closest('tr,[data-client-id],[data-client],[data-task-id],[data-product-id],[data-sku],[data-id],[data-manager-id],[data-stop-seq],.client-card,.visit-card,.route-task-item,.user-row,.promo-card,.budget-card,article,.card');
  if(!closest||closest.closest('[data-context-assignment]'))return null;
  let attr='',value='';
  for(const name of ['data-stop-seq','data-client-id','data-client','data-task-id','data-product-id','data-sku','data-manager-id','data-id','id']){
   const next=closest.getAttribute(name);
   if(next&&next.length<=120&&/^[\p{L}\p{N}_.:-]+$/u.test(next)){attr=name;value=next;break;}
  }
  if(!attr&&closest.classList.contains('client-card')){
   const clientId=closest.getAttribute('onclick')?.match(/openClient\('([0-9a-f-]{36})'\)/i)?.[1];
   if(clientId){attr='data-client-id';value=clientId;}
  }
  const {text,signature}=objectText(closest);
  return text?{attr,value,text,signature}:null;
 }
 if(app)document.addEventListener('click',event=>{
  if(event.target.closest('[data-context-assignment],.topbar,.sidebar,.bn-nav'))return;
  if(!event.target.closest('.page.active')&&!event.target.closest('[role="dialog"],.modal,.overlay'))return;
  const object=pickObject(event.target);
  if(object)lastSelection={section:currentSection(),element:event.target,object};
 },true);
 if(app)document.addEventListener('change',event=>{
  if(event.target.closest('.page.active')&&!event.target.closest('[data-context-assignment]'))lastSelection=null;
 },true);
 function contextFor(override){
  if(override)return override;
  const section=currentSection();
  const object=selectedObject();
  const filters=controls();
  const title=activeTitle();
  const label=[title,object?.text?.slice(0,90)].filter(Boolean).join(' · ').slice(0,300);
  const employee=filters.find(x=>/manager|employee|user|staff/i.test(x.key))?.value||'';
  const date=filters.find(x=>/date|day|month|period/i.test(x.key))?.value||'';
  const client=object&&/client/i.test(object.attr)?object.value:null;
  const product=object&&/product|sku/i.test(object.attr)?object.value:null;
  return {section,label,href:'/index.html',object,filters,employee,date,client,product,
   ...(section==='connect'?{room_id:document.getElementById('c126-messages')?.dataset.roomId||null}:{})};
 }
 async function getDirectory(){
  const id=actor()||'gps';
  if(directory&&directoryActor===id)return directory;
  const {data,error}=await dbClient().rpc('crm_context_assignment_v1',{p_action:'directory'});
  if(error)throw error;
  directory=data?.staff||[];directoryActor=id;return directory;
 }
 function errorText(error){return error?.message||'Не удалось выполнить действие.';}
 function closeDialog(){if(!dialog)return;const focus=dialog.dataset.returnFocus;dialog.remove();dialog=null;if(focus)document.getElementById(focus)?.focus();}
 function openDraft(override){
  if(dialog||opening)return;
  const context=contextFor(override);
  opening=true;
  void getDirectory().then(staff=>{
   opening=false;
   if(!staff.length)throw Error('Нет сотрудников с доступом к личным чатам.');
   dialog=node('dialog','cca-dialog');dialog.dataset.contextAssignment='1';
   dialog.setAttribute('aria-labelledby','cca-title');
   const form=node('form','cca-form');form.method='dialog';
   const heading=node('h3','', 'Дать поручение');heading.id='cca-title';
   const hint=button('?',()=>{const p=form.querySelector('.cca-help');p.hidden=!p.hidden;},'cca-help-button');
   hint.title='Как работает поручение';hint.setAttribute('aria-label','Подсказка о поручении');
   const intro=node('div','cca-heading');intro.append(heading,hint);
   const help=node('p','cca-help','Поручение появится в личном чате сотрудника. Контекст выбранного объекта, дата и фильтры сохранятся. Статус можно изменить в чате.');help.hidden=true;
   const target=node('select');target.required=true;target.name='assignee';
   target.append(new Option('Выберите сотрудника',''));
   for(const person of staff)target.append(new Option(person.name,person.id));
   const match=staff.find(p=>p.id===context.employee||p.name===context.employee||p.name?.toLowerCase()===context.employee?.toLowerCase())||
    staff.find(p=>context.object?.signature&&new RegExp('(^|\\W)'+p.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(\\W|$)','i').test(context.object.signature));
   if(match)target.value=match.id;
   const instruction=node('textarea');instruction.required=true;instruction.maxLength=2000;instruction.rows=3;instruction.placeholder='Что нужно сделать';
   const due=node('input');due.type='datetime-local';due.required=true;due.min=localInput(new Date());due.value=localInput(new Date(Date.now()+60*60*1000));
   const line=(caption,control)=>{const label=node('label','cca-field');label.append(node('span','',caption),control);return label;};
   const meta=node('p','cca-context',context.label);
   const status=node('p','cca-status');status.setAttribute('role','status');
   const send=button('Отправить поручение',()=>form.requestSubmit(),'btn-primary');
   const cancel=button('Отмена',closeDialog);
   const actions=node('div','cca-actions');actions.append(cancel,send);
   form.append(intro,help,meta,line('Исполнитель',target),line('Текст поручения',instruction),line('Исполнить до (Минск)',due),status,actions);
   const requestId=crypto.randomUUID();
   form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!form.reportValidity()||send.disabled)return;
    const deadline=new Date(due.value+':00+03:00');
    if(!Number.isFinite(deadline.valueOf())||deadline<=new Date()){status.textContent='Укажите будущее время исполнения.';return;}
    send.disabled=true;cancel.disabled=true;status.textContent='Отправляю…';
    try{
     const {data,error}=await dbClient().rpc('crm_context_assignment_v1',{p_action:'create',p_payload:{
      request_id:requestId,assignee_id:target.value,instruction:instruction.value.trim(),due_at:deadline.toISOString(),context
     }});
     if(error)throw error;
     closeDialog();
     await window.crmConnectOpenRoom136?.(data.room_id);
    }catch(error){status.textContent=errorText(error);send.disabled=false;cancel.disabled=false;}
   });
   dialog.append(form);dialog.addEventListener('cancel',event=>{event.preventDefault();closeDialog();});
   (app||document.body).append(dialog);dialog.showModal();target.focus();
  }).catch(error=>{opening=false;alert(errorText(error));});
 }
 function hydrateFilters(context){
  const page=document.getElementById('page-'+context.section);if(!page)return;
  for(const f of context.filters||[]){
   const el=f.by==='id'?document.getElementById(f.key):[...page.querySelectorAll('[name]')].find(x=>x.name===f.key);
   if(!el||!page.contains(el)||!isVisible(el)||el.value===f.value)continue;
   el.value=f.value;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
  }
 }
 function focusObject(context){
  const o=context.object;if(!o?.text)return false;
  const page=document.getElementById('page-'+context.section);if(!page)return false;
  const allowedAttrs=new Set(['data-stop-seq','data-client-id','data-client','data-task-id','data-product-id','data-sku','data-manager-id','data-id','id']);
  const found=(allowedAttrs.has(o.attr)&&o.value?[...page.querySelectorAll('['+o.attr+']')].find(x=>x.getAttribute(o.attr)===o.value):null)||
   (o.attr==='data-client-id'&&o.value?[...page.querySelectorAll('.client-card')].find(x=>x.getAttribute('onclick')?.includes(o.value)):null)||
   [...page.querySelectorAll('tr,article,.card,.client-card,.visit-card,.route-task-item,.user-row,.promo-card,.budget-card,[data-id]')]
    .find(x=>{const current=objectText(x);return (o.signature&&current.signature===o.signature)||current.text===o.text;});
  if(!found)return false;
  found.scrollIntoView({block:'center',behavior:'smooth'});
  found.classList.add('cca-focused');setTimeout(()=>found.classList.remove('cca-focused'),4500);
  return found;
 }
 async function openContext(context){
  if(!context)return;
  const href=String(context.href||'');
  if(href.startsWith('/assets/gps-viewer-v2360.html?')){window.open(new URL(href,location.origin),'_blank','noopener');return;}
  if(!app)return window.open(new URL(href,location.origin),'_blank','noopener');
  if(context.section==='connect'&&context.room_id){await window.crmConnectOpenRoom136?.(context.room_id);return;}
  if(!document.getElementById('page-'+context.section))throw Error('Раздел больше недоступен.');
  window.goPage?.(context.section,context.section==='gps-control'?'GPS-контроль':context.label.split(' · ')[0]);
  let detailOpened=false;
  for(const delay of [100,550,1400])setTimeout(()=>{
   if(activePage()!==context.section)return;
   hydrateFilters(context);
   const found=focusObject(context);
   if(found&&!detailOpened){
    const open=[...found.querySelectorAll('button,a')].find(el=>/^(Открыть|Карточка|Подробнее|Просмотр)/i.test(el.textContent?.trim()||''));
    if(open){detailOpened=true;open.click();}
   }
  },delay);
 }
 function card(task,db,actor,refresh){
  const root=node('article','cca-card');root.dataset.contextTask=task.task_id;
  const head=node('div','cca-card-head');head.append(node('b','',task.context?.label||task.title),node('span','cca-status-pill '+task.status,labels[task.status]||task.status));
  root.append(head,node('p','',task.instruction),node('small','',task.assignee_name+' · до '+utc(task.due_at)));
  const actions=node('div','cca-actions');
  const act=(caption,status)=>{
   const id=crypto.randomUUID();
   actions.append(button(caption,async event=>{
    const pressed=event.currentTarget;if(pressed.disabled)return;pressed.disabled=true;
    try{const response=await db.rpc('crm_context_assignment_v1',{p_action:'status',p_task_id:task.task_id,
     p_payload:{request_id:id,revision:task.revision,status}});
     if(response.error)throw response.error;await refresh();
    }catch(error){root.querySelector('.cca-card-error').textContent=errorText(error);pressed.disabled=false;}
   },status==='completed'?'btn-primary':'btn-secondary'));
  };
  if(actor===task.assignee_id&&task.state==='delivered')act('Взять в работу','in_progress');
  if(actor===task.assignee_id&&task.state==='in_progress')act('Выполнено','completed');
  actions.append(button('Открыть',()=>void openContext(task.context).catch(error=>root.querySelector('.cca-card-error').textContent=errorText(error))));
  root.append(actions,node('p','cca-card-error'));
  return root;
 }
 let generation=0;
 async function syncChat(host,room,client,viewer,active){
  const token=++generation;
  try{
   const {data,error}=await client.rpc('crm_context_assignment_v1',{p_action:'chat',p_room_id:room});
   if(error)throw error;
   if(token!==generation||!active()||!host.isConnected)return;
   for(const task of data.tasks||[]){
    const bubble=[...host.querySelectorAll('[data-message]')].find(x=>x.dataset.message===task.message_id);
    if(!bubble)continue;
    const prior=bubble.querySelector('[data-context-task]');
    if(prior?.querySelector('button:disabled'))continue;
    const key=task.revision+':'+task.status;
    if(prior?.dataset.signature===key)continue;
    const next=card(task,client,viewer,()=>syncChat(host,room,client,viewer,active));next.dataset.signature=key;
    prior?prior.replaceWith(next):bubble.append(next);
   }
  }catch(_){/* Normal chat messages remain available if assignment state cannot load. */}
 }
 let linkedOpening=false;
 async function openLinkedTask(){
  const id=location.hash.match(/^#crm-assignment=([0-9a-f-]{36})$/i)?.[1];
  if(linkedOpening||!id||!app||!dbClient()||!profile()?.id||app.style.display==='none')return;
  linkedOpening=true;
  try{
   const {data,error}=await dbClient().rpc('crm_context_assignment_v1',{p_action:'read',p_task_id:id});
   if(error||!data?.context)return;
   history.replaceState(null,'',location.pathname+location.search);
   await openContext(data.context);
  }finally{linkedOpening=false;}
 }
 if(app){
  const topbar=app.querySelector('.topbar');
  const create=button('Дать поручение',()=>openDraft(),'btn-secondary cca-top-action');create.dataset.contextAssignment='1';
  const hint=button('?',()=>{const text='Нажмите «Дать поручение» прямо в строке или карточке. Кнопка вверху создаёт поручение по текущему разделу и фильтрам. Ссылка сохраняется в личном чате.';alert(text);},'cca-help-button');hint.dataset.contextAssignment='1';hint.title='Как дать поручение';
  topbar?.insertBefore(create,topbar.querySelector('.user-badge'));
  create.after(hint);
  const paint=()=>{const allowed=profile()?.role==='boss'&&app.style.display!=='none'&&!!activePage();create.hidden=!allowed;hint.hidden=!allowed;};
  let decorateQueued=false;
  const decorate=()=>{
   decorateQueued=false;
   if(profile()?.role!=='boss'||app.style.display==='none')return;
   const page=ownPage();if(!page)return;
   const selector='tbody tr,.client-card,.visit-card,.route-task-item,.user-row,.promo-card,.budget-card,article[data-client-id],article[data-product-id],article[data-task-id]';
   for(const record of page.querySelectorAll(selector)){
    if(record.dataset.ccaReady||!isVisible(record)||record.closest('[data-context-assignment]'))continue;
    if(record.matches('tr')&&!record.querySelector('td'))continue;
    const object=pickObject(record);if(!object?.text)continue;
    const place=record.matches('tr')?record.querySelector('td:last-child'):record;
    const action=button('Дать поручение',event=>{
     event.stopPropagation();lastSelection={section:currentSection(),element:record,object:pickObject(record)||object};openDraft();
    },'cca-inline-action');
    action.dataset.contextAssignment='1';action.title='Поручение по этой записи';
    place.append(action);record.dataset.ccaReady='1';
   }
  };
  const scheduleDecorate=()=>{if(decorateQueued)return;decorateQueued=true;requestAnimationFrame(decorate);};
  new MutationObserver(()=>{paint();scheduleDecorate();void openLinkedTask();}).observe(app,{attributes:true,attributeFilter:['style','data-active-page']});
  new MutationObserver(scheduleDecorate).observe(app,{subtree:true,childList:true});
  window.addEventListener('hashchange',()=>void openLinkedTask());
  setInterval(()=>{paint();scheduleDecorate();void openLinkedTask();},3000);
  paint();scheduleDecorate();void openLinkedTask();
 }
 if(standaloneGps)void getDirectory().then(()=>{document.body.dataset.ccaAllowed='1';}).catch(()=>{});
 window.crmContextAssignmentsV1=Object.freeze({openDraft,syncChat,openContext});
})();
