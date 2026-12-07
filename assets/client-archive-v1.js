(function(){
 'use strict';
 const bucket='client-archive-photos';
 const formats={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif'};
 const labels={CLIENT_ARCHIVED:'Торговая точка уже в архиве.',CLIENT_ARCHIVE_ALREADY_PENDING:'Заявка на архив уже на согласовании.',
  CLIENT_ARCHIVE_PHOTO_REQUIRED:'Загрузите фото торговой точки.',CLIENT_ARCHIVE_COMMENT_REQUIRED:'Укажите причину от 5 до 2 000 символов.',
  CLIENT_ARCHIVE_REVIEW_CHANGED:'Заявку уже рассмотрели. Откройте карточку заново.',
  CLIENT_ARCHIVE_ADDRESS_CHANGED:'Адрес точки изменился после подачи заявки. Верните заявку на доработку.',
  CLIENT_ARCHIVE_FORBIDDEN:'Архивирование доступно ответственному менеджеру или руководителю.',
  CLIENT_ARCHIVE_REVIEW_FORBIDDEN:'Подтверждение доступно руководителю филиала.'};
 const listState=new Map();
 let listOwner;
 const text=value=>esc(String(value??''));
 const date=value=>value?new Date(value).toLocaleDateString('ru-RU',{timeZone:'Europe/Minsk'}):'';
 const boss=()=>currentProfile?.role==='boss';
 const allowed=()=>['boss','manager'].includes(currentProfile?.role)&&!['triovist','payment_executor','service_manager'].includes(currentProfile?.access_scope);
 function scopedLists(){
  if(listOwner!==currentProfile?.id){listOwner=currentProfile?.id;listState.clear();}
  return listState;
 }
 async function rpc(name,args){
  const {data,error}=await db.rpc(name,args);
  if(error)throw error;
  return data;
 }
 function status(node,message){if(node)node.textContent=message;}
 function errorMessage(error){return labels[error.message]||'Не удалось сохранить или загрузить данные. Повторите попытку.';}
 function list(mode,filter){
  const holder=document.getElementById('clients-grid'),count=document.getElementById('clients-count');
  if(!holder||!count)return;
  const lists=scopedLists();
  if(!lists.has(mode)){
   const owner=listOwner, state={loading:true};
   lists.set(mode,state);
   rpc('crm_client_archive_list_v1',{p_view:mode}).then(rows=>{state.rows=rows||[];})
    .catch(error=>{state.error=error;}).finally(()=>{
     state.loading=false;
     if(owner===currentProfile?.id&&statusFilter===mode&&lists.get(mode)===state)renderClients();
    });
  }
  const state=lists.get(mode), rows=(state.rows||[]).filter(filter);
  count.textContent=state.loading?'Загружаю клиентов…':'Найдено: '+rows.length+' клиентов';
  holder.innerHTML=state.loading?'':state.error?'<p role="status">'+text(errorMessage(state.error))+'</p>':
   rows.map(c=>'<button type="button" class="client-card ca-list-card" data-ca-client="'+text(c.client_id)+'"><b>'+text(c.name)+'</b>'+
    '<span>'+[c.manager_name,c.city,c.address].filter(Boolean).map(text).join(' · ')+'</span>'+
    '<span class="tag '+(mode==='archived'?'tag-gray':'tag-v')+'">'+
    (mode==='archived'?'Архив'+(c.archived_at?' · '+date(c.archived_at):''):'На согласовании')+'</span></button>').join('')||
    '<p role="status">'+(mode==='archived'?'В архиве нет клиентов по этим фильтрам.':'Нет заявок по этим фильтрам.')+'</p>';
  if(!state.loading){
   const refresh=document.createElement('button');
   refresh.type='button';refresh.className='btn-secondary';refresh.textContent='Обновить';
   refresh.addEventListener('click',()=>{lists.delete(mode);renderClients();});
   count.append(' ',refresh);
  }
  holder.querySelectorAll('[data-ca-client]').forEach(button=>button.addEventListener('click',()=>openClient(button.dataset.caClient)));
 }
 async function mount(client,slot){
  if(!slot||!allowed()||!boss()&&client.manager_name!==currentProfile?.name)return;
  const owner=currentProfile?.id;
  slot.textContent='Проверяю статус архива…';
  let request;
  try{
   const {data,error}=await db.from('crm_client_archive_requests_v1').select('*').eq('client_id',client.id)
    .order('requested_at',{ascending:false}).limit(1).maybeSingle();
   if(error)throw error;
   if(!slot.isConnected||owner!==currentProfile?.id)return;
   request=data;
  }catch(error){status(slot,errorMessage(error));return;}
  if(request?.state==='pending'||client.is_archived){
   renderDecision(slot,client,request);
  }else renderSubmit(slot,client,request);
 }
 function renderSubmit(slot,client,previous){
  slot.innerHTML='<label class="ca-check"><input type="checkbox" data-ca-check> Архив</label>'+
   (previous?.state==='rejected'?'<p>Заявка возвращена'+(previous.review_comment?' · '+text(previous.review_comment):'')+'</p>':'')+
   '<form class="ca-form" hidden><label>Фото закрытой торговой точки<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" required></label>'+
   '<label>Причина<textarea maxlength="2000" required>ТТ закрыта навсегда</textarea></label>'+
   '<button class="btn-primary" type="submit">Отправить на согласование</button><p class="ca-message" role="status"></p></form>';
  const checkbox=slot.querySelector('[data-ca-check]'), form=slot.querySelector('form');
  const fileInput=form.querySelector('input'), controls=[checkbox,...form.querySelectorAll('input,textarea,button')];
  let upload;
  checkbox.addEventListener('change',()=>{form.hidden=!checkbox.checked;});
  form.addEventListener('submit',async event=>{
   event.preventDefault();
   const note=form.querySelector('textarea').value.trim(),file=fileInput.files[0],message=form.querySelector('.ca-message');
   if(note.length<5){status(message,labels.CLIENT_ARCHIVE_COMMENT_REQUIRED);return;}
   if(!file||!formats[file.type]||file.size>12000000){status(message,'Выберите фото JPEG, PNG, WebP или HEIC до 12 МБ.');return;}
   for(const control of controls)control.disabled=true;
   status(message,'Загружаю фото…');
   if(!upload||upload.file!==file){
    const id=crypto.randomUUID();
    upload={id,file,path:client.id+'/'+currentProfile.id+'/'+id+'.'+formats[file.type],stored:false};
   }
   try{
    if(!upload.stored){
     const result=await db.storage.from(bucket).upload(upload.path,file,{upsert:false,contentType:file.type});
     if(result.error&&!/duplicate|already exists/i.test(result.error.message))throw result.error;
     upload.stored=true;
    }
    const request=await rpc('crm_client_archive_submit_v1',{p_client:client.id,p_request:upload.id,p_photo_path:upload.path,p_comment:note});
    scopedLists().delete('pending');
    if(statusFilter==='pending')renderClients();
    if(slot.isConnected)renderDecision(slot,client,request);
   }catch(error){
    status(message,errorMessage(error));
   }finally{
    for(const control of controls)control.disabled=false;
   }
  });
 }
 function renderDecision(slot,client,request){
  const archived=client.is_archived||request?.state==='approved';
  slot.innerHTML='<b>'+(archived?'Торговая точка в архиве':'Архив · на согласовании')+'</b>'+
   (request?'<p>'+[request.requested_name,date(request.requested_at),request.address_at_request].filter(Boolean).map(text).join(' · ')+'</p>'+
    '<p>'+text(request.comment)+'</p><div data-ca-proof></div>'+
    (request.reviewed_at?'<p>Решение · '+text(request.reviewed_name||'Руководитель')+' · '+date(request.reviewed_at)+'</p>':'')+
    (request.review_comment?'<p>'+text(request.review_comment)+'</p>':''):'')+
   (!archived&&boss()?'<form class="ca-form"><label>Комментарий к решению<textarea maxlength="2000"></textarea></label>'+
    '<div class="ca-actions"><button class="btn-primary" type="submit" value="approved" disabled>Перенести в архив</button>'+
    '<button class="btn-secondary" type="submit" value="rejected">Вернуть на доработку</button></div><p class="ca-message" role="status"></p></form>':'');
  if(!request)return;
  const proof=slot.querySelector('[data-ca-proof]'),form=slot.querySelector('form');
  const confirmation=form?.querySelector('[value=approved]');
  const owner=currentProfile?.id;
  db.storage.from(bucket).createSignedUrl(request.photo_path,300).then(({data,error})=>{
   if(!slot.isConnected||owner!==currentProfile?.id)return;
   if(error||!data?.signedUrl){status(proof,'Фото не загрузилось. Откройте карточку заново.');return;}
   const link=document.createElement('a'),img=document.createElement('img');
   link.href=data.signedUrl;link.target='_blank';link.rel='noopener noreferrer';
   img.alt='Фото торговой точки для согласования архива';img.className='ca-photo';
   img.addEventListener('load',()=>{if(confirmation)confirmation.disabled=false;},{once:true});
   img.addEventListener('error',()=>{
    link.textContent='Открыть файл фото';
    link.addEventListener('click',()=>{if(confirmation)confirmation.disabled=false;},{once:true});
   },{once:true});
   link.append(img);proof.append(link);img.src=data.signedUrl;
  }).catch(()=>status(proof,'Фото временно недоступно.'));
  form?.addEventListener('submit',async event=>{
   event.preventDefault();
   const decision=event.submitter?.value;
   if(!decision)return;
   const note=form.querySelector('textarea').value.trim(),message=form.querySelector('.ca-message');
   if(decision==='rejected'&&note.length<5){status(message,'Укажите, что нужно уточнить перед повторной заявкой.');return;}
   const buttons=[...form.querySelectorAll('button')],wasDisabled=buttons.map(button=>button.disabled);
   buttons.forEach(button=>button.disabled=true);
   status(message,'Сохраняю решение…');
   try{
    const result=await rpc('crm_client_archive_review_v1',{p_request:request.id,p_decision:decision,p_comment:note});
    scopedLists().clear();
    if(decision==='approved'){
     rememberArchived({...client,is_archived:true,archived_at:result.request.reviewed_at,client_status:'Закрыт'});
     await updateAfterArchive(client,result);
     if(slot.isConnected)await openArchived(client.id);
    }else if(slot.isConnected){
     renderSubmit(slot,client,result.request);
    }
    renderClients();
   }catch(error){status(message,errorMessage(error));}
   finally{buttons.forEach((button,index)=>button.disabled=wasDisabled[index]);}
  });
 }
 const recentArchived=new Map();
 function rememberArchived(client){recentArchived.set(client.id,{owner:currentProfile?.id,client});}
 async function updateAfterArchive(client,result){
  const id=client.id,changedTasks=new Set(result.task_ids||[]);
  allClients=allClients.filter(c=>c.id!==id);
  for(const task of allTasks)if(changedTasks.has(task.id))Object.assign(task,{closed_by:'Архив клиента',review_status:'stale_review'});
  _clientNameMatchCache=null;_phClientMatchCache=null;_phNameSet=null;
  const routeIds=result.route_ids||[];
  if(routeIds.length){
   // Refresh the affected visits only. The server may have retained a visit
   // for another active client linked to the same physical point.
   const rows=[];
   for(let start=0;start<routeIds.length;start+=100){
    const {data,error}=await db.from('route_plans').select('*').in('id',routeIds.slice(start,start+100));
    if(!error)rows.push(...(data||[]));
   }
   const updated=new Map(rows.map(route=>[route.id,route]));
   const changed=new Set(routeIds);
   allRoutePlans=allRoutePlans.map(route=>updated.get(route.id)||(changed.has(route.id)?{...route,removed:true}:route));
  }
  window.dispatchEvent(new CustomEvent('crm-client-archived',{detail:{...result,client_id:id,client:recentArchived.get(id)?.client}}));
  window.dispatchEvent(new Event('crm-tasks-updated'));
  updateTasksAlertDot?.();updateRoutesAlertDot?.();
 }
 async function openArchived(id){
  const entry=recentArchived.get(id);
  const lists=scopedLists();
  const archived=lists.get('archived')?.rows?.find(row=>row.client_id===id);
  const pending=lists.get('pending')?.rows?.find(row=>row.client_id===id);
  const known=archived||pending;
  if(!known&&entry?.owner!==currentProfile?.id)return;
  const c=known?{...known,id,is_archived:!!archived}:entry.client;
  const modal=document.getElementById('modal-client'),content=document.getElementById('modal-client-content');
  content.innerHTML='<div class="modal-head"><div class="modal-title">'+text(c.name)+'</div>'+
   '<button class="modal-close" type="button" aria-label="Закрыть карточку">×</button></div>'+
   '<p>'+[c.manager_name,c.city,c.address].filter(Boolean).map(text).join(' · ')+'</p>'+
   '<section class="ca-panel"></section><div data-ca-history role="status"></div>';
  content.querySelector('.modal-close').onclick=()=>closeModal('modal-client');
  modal.classList.add('open');
  const history=content.querySelector('[data-ca-history]');
  void mount(c,content.querySelector('.ca-panel'));
  const [tasks,visits]=await Promise.all([
   db.from('tasks').select('title,text,due_date,done,done_comment,fact_result,review_comment').eq('client_id',id).order('due_date',{ascending:false}).limit(20),
   db.from('visits').select('date,text,agreements').eq('client_id',id).eq('is_duplicate',false).order('date',{ascending:false}).limit(20)
  ]);
  if(!history.isConnected)return;
  if(tasks.error||visits.error){status(history,'История временно недоступна.');return;}
  history.innerHTML='<details><summary>Последние задачи и визиты</summary>'+
   (tasks.data||[]).map(t=>'<p><b>'+text(t.due_date||'')+' · '+text(t.title||t.text)+'</b><br>'+text(t.fact_result||t.done_comment||t.review_comment||'')+'</p>').join('')+
   (visits.data||[]).map(v=>'<p><b>'+text(v.date)+'</b> '+text(v.agreements||v.text||'')+'</p>').join('')+'</details>';
 }
 window.crmClientArchive=Object.freeze({list,mount,openArchived,allowed});
})();
