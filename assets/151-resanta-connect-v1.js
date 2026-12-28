/* RESANTA CONNECT №126. Native, lazy loaded inside existing CRM.
 * Uses existing db, Supabase Auth and goPage(). No requests during login.
 * All access restrictions are enforced by Postgres RLS/RPC.
 */
(function(){
 'use strict';
 if(window.crmConnect126Active)return;
 window.crmConnect126Active=true;
 const $=id=>document.getElementById(id);
 const node=(tag,css,text)=>{const n=document.createElement(tag);if(css)n.className=css;if(text!==undefined)n.textContent=String(text??'');return n;};
 let staff=[],rooms=[],members=[],actor=null,roomId=null,channel=null;
 let active=false,opening=null,sending=false,saving=false,ticker=null,dialogMode='create',myPermissions=null;
 let filterText='',refreshing=null,oldest=null,loadingOlder=false,pendingRoom=null,dialogTrigger=null;
 const drafts=new Map(),previews=new Map(),pendingMessages=new Map();
 const messageColumns='id,room_id,sender_id,body,created_at,call_id,reply_to_id,context_client_id';
 const dbClient=()=>typeof db!=='undefined'?db:null;
 const profile=()=>typeof currentProfile!=='undefined'?currentProfile:null;
 const isOpen=()=>$('app')?.dataset?.activePage==='connect'&&$('app')?.style?.display!=='none'&&!!profile();
 const sameActor=id=>!!id&&actor===id&&profile()?.id===id&&$('app')?.style?.display!=='none';
 const chatGrid=()=>$('page-connect').querySelector('.c126-grid');
 function recentRooms(list){
  return list.slice().sort((a,b)=>{
   const aLast=previews.get(a.id)?.created_at,bLast=previews.get(b.id)?.created_at;
   return Number(!!bLast)-Number(!!aLast)||
    Date.parse(bLast||b.created_at)-Date.parse(aLast||a.created_at)||
    b.id.localeCompare(a.id);
  });
 }
 const staffName=id=>staff.find(x=>x.id===id)?.name||'Сотрудник';
 const ownMember=id=>members.find(x=>x.user_id===actor&&x.room_id===id);
 const roomLabel=r=>{
  if(r.kind!=='direct')return r.title||'Групповой чат';
  const other=members.find(x=>x.room_id===r.id&&x.user_id!==actor);
  return other?staffName(other.user_id):r.title||'Личный чат';
 };
 const textErr=e=>String(e?.message||e?.error_description||e||'Ошибка сервиса');
 function ensure(res){if(res.error)throw res.error;return res.data;}
 function notice(t,bad){
  const n=$('c126-status');if(n){n.textContent=String(t);n.classList.toggle('error',!!bad);
   n.classList.toggle('c360-important',!!t&&!['Загружаем чаты…','Сообщение отправлено.','Чат готов.','Обновляем чаты…','Сотрудник добавлен.','Чаты обновлены.'].includes(String(t)));}
 }
 function dialogError(text=''){
  const error=$('c126-dialog-error');error.hidden=!text;error.textContent=text;
 }
 function button(label,cls,fn){
  const b=node('button',cls,label);b.type='button';b.addEventListener('click',fn);return b;
 }
 function dateTime(x){
  const d=new Date(x);
  return Number.isFinite(d.valueOf())?d.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'';
 }
 function compactStamp(value){
  const d=new Date(value);
  if(!Number.isFinite(d.getTime()))return '';
  return d.toDateString()===new Date().toDateString()
   ?d.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'})
   :d.toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'});
 }
 function resetRoom(){
  window.crmConnectVideo131?.chatChanged(null);
  roomId=null;
  snapshots.clear();
  if($('c360-photo')){
   drawPin();
   $('c360-photo').hidden=true;$('c360-more').hidden=true;showQuote();
   if($('c360-origin').open)$('c360-origin').close();
   $('c360-original').replaceChildren();
  }
  oldest=null;
  stopSub();
  chatGrid()?.classList.remove('c216-room-open');
  $('c126-name').textContent='Выберите чат';
  $('c126-info').textContent='Только сотрудники CRM';
  $('c126-compose').hidden=true;
  $('c126-invite').hidden=true;
  $('c126-text').value='';
  $('c126-messages').dataset.roomId='';
  $('c126-messages').dataset.latestMessage='';
  $('c216-older').hidden=true;
  $('c216-new-messages').hidden=true;
  if($('c131-start'))$('c131-start').hidden=true;
  $('c126-messages').replaceChildren(node('div','c126-empty','Создайте первый чат с коллегой.'));
 }
 function stopSub(){
  if(channel&&dbClient())dbClient().removeChannel(channel);
  channel=null;
 }
 // Per-account UI state. Everything is dropped on logout; never persist message bodies in browser storage.
 let chatTab='all',searchMode='rooms',searchEpoch=0,searchTimer=0;
 const replyDrafts=new Map(), snapshots=new Map(), observed=new Map();
 const normalize=s=>String(s||'').trim().toLocaleLowerCase('ru-RU').replaceAll('ё','е');
 const chatType=r=>r.kind==='direct'?'Личный':r.kind==='channel'?'Канал':'Группа';
 const staffMatch=(u,phrase)=>normalize(u.name||u.email).includes(phrase);
 const unreadFor=id=>window.crmConnectNotify128?.roomCount?.(id)||0;
 const initials=name=>name.split(/\s+/).filter(Boolean).slice(0,2).map(s=>[...s][0]).join('').toLocaleUpperCase('ru-RU');
 const isActive=(who,id)=>sameActor(who)&&isOpen()&&roomId===id;
 function giveTitle(b,label){b.title=label;b.setAttribute('aria-label',label);return b;}
 function roomPicture(r){
  const n=node('span','c360-avatar',initials(roomLabel(r)));
  n.dataset.color=String([...r.id].reduce((v,c)=>v+c.charCodeAt(0),0)%5);
  n.setAttribute('aria-hidden','true');
  if(r.kind!=='direct'){
   n.dataset.group='true';
   n.textContent=r.kind==='channel'?'#':initials(roomLabel(r))||'ГР';
  }
  return n;
 }
 function matchesRoom(r){
  if(chatTab==='unread'&&!unreadFor(r.id))return false;
  if(chatTab==='direct'&&r.kind!=='direct')return false;
  if(chatTab==='group'&&r.kind==='direct')return false;
  if(!filterText||searchMode==='messages')return true;
  return normalize(roomLabel(r)).includes(filterText)||
   members.some(m=>m.room_id===r.id&&m.user_id!==actor&&normalize(staffName(m.user_id)).includes(filterText));
 }
 function clearSearch(){
  ++searchEpoch;clearTimeout(searchTimer);
  $('c360-results').replaceChildren();$('c360-results').hidden=true;
  $('c126-rooms').hidden=false;
 }
 function chooseTab(code){
  chatTab=code;
  for(const tab of $('c360-tabs').children)tab.setAttribute('aria-pressed',String(tab.dataset.tab===code));
  renderRooms();scheduleSearch();
 }
 function scheduleSearch(){
  clearSearch();
  if(!filterText||!isOpen()||!sameActor(actor))return;
  const host=$('c360-results'),expected=actor;
  if(searchMode==='rooms'){
   if(chatTab==='unread'||chatTab==='group')return;
   const available=staff.filter(u=>u.id!==actor&&staffMatch(u,filterText)&&
    !rooms.some(r=>r.kind==='direct'&&ownMember(r.id)&&members.some(m=>m.room_id===r.id&&m.user_id===u.id)));
   if(!available.length)return;
   if(!$('c126-rooms').querySelector('.c126-room'))$('c126-rooms').hidden=true;
   host.hidden=false;host.append(node('small','c360-heading','Сотрудники'));
   for(const u of available){
    const row=button(u.name||u.email,'c360-person',async event=>{
     await openDialog(false,event.currentTarget);
     if(!sameActor(expected)||!isOpen()||$('c126-overlay').hidden)return;
     const radio=Array.from($('c126-people').querySelectorAll('input')).find(i=>i.value===u.id);
     if(radio){radio.checked=true;$('c126-save').focus();}
    });
    row.prepend(node('span','c360-avatar',initials(u.name||u.email)));host.append(row);
   }
   return;
  }
  $('c126-rooms').hidden=true;host.hidden=false;
  if(filterText.length<2){host.append(node('div','c126-empty','Введите ещё один символ'));return;}
  host.append(node('div','c126-empty','Ищем сообщения…'));
  const epoch=searchEpoch,term=filterText;
  const current=()=>epoch===searchEpoch&&sameActor(expected)&&isOpen();
  const scope=rooms.filter(r=>ownMember(r.id)&&matchesRoom(r)).map(r=>r.id);
  const hits=new Set();
  async function loadMore(){
   if(!current())return;
   const offset=hits.size;
   try{
    if(!scope.length){host.textContent='Нет доступных чатов';return;}
    const r=await dbClient().rpc('connect_find_text_v3',{p_term:term,p_rooms:scope,p_offset:offset});
    if(!current())return;
    const rows=ensure(r)||[];
    if(!offset)host.replaceChildren();
    for(const m of rows.slice(0,20)){
     const room=rooms.find(x=>x.id===m.room_id);
     if(!room||!ownMember(room.id)||hits.has(m.id))continue;
     hits.add(m.id);
     const item=button('','c360-result',async()=>{
      if(!current())return;
      try{
       await selectRoom(m.room_id);
       if(isActive(expected,m.room_id))await locate(m.id);
      }catch(e){if(current())notice(textErr(e),true);}
     });
     item.dataset.resultRoom=room.id;
     item.append(node('b','',roomLabel(room)),node('time','',dateTime(m.created_at)),node('span','',m.snippet));
     host.append(item);
    }
    if(!hits.size)host.append(node('div','c126-empty','Совпадений нет'));
    if(rows.length>20&&hits.size>offset)host.append(button('Ещё результаты','c126-btn',e=>{e.currentTarget.remove();loadMore();}));
   }catch(e){if(current())host.replaceChildren(node('div','c126-empty','Поиск недоступен. Измените запрос или повторите позже.'));}
  }
  searchTimer=setTimeout(loadMore,320);
 }
 function mode(next){
  searchMode=next;
  $('c360-mode').textContent=next==='rooms'?'Чаты':'Текст';
  giveTitle($('c360-mode'),next==='rooms'?'Перейти к поиску сообщений':'Искать чаты и сотрудников');
  $('c360-mode').setAttribute('aria-pressed',String(next==='messages'));
  $('c360-mode').setAttribute('aria-label',$('c360-mode').title);
  $('c126-filter').placeholder=next==='rooms'?'Найти чат или сотрудника':'Поиск по сообщениям';
  $('c126-filter').setAttribute('aria-label',$('c126-filter').placeholder);
  renderRooms();scheduleSearch();$('c126-filter').focus();
 }
 function searchReset(){
  clearSearch();
  filterText='';chatTab='all';searchMode='rooms';
  $('c126-filter').value='';
  $('c360-mode').textContent='Чаты';
  giveTitle($('c360-mode'),'Перейти к поиску сообщений');
  $('c360-mode').setAttribute('aria-pressed','false');
  $('c360-mode').setAttribute('aria-label',$('c360-mode').title);
  $('c126-filter').placeholder='Найти чат или сотрудника';
  $('c126-filter').setAttribute('aria-label',$('c126-filter').placeholder);
  for(const tab of $('c360-tabs').children)tab.setAttribute('aria-pressed',String(tab.dataset.tab==='all'));
 }
 function canPin(r){
  return !!r&&!!ownMember(r.id)&&(r.kind==='direct'||ownMember(r.id).role==='owner');
 }
 function drawPin(){
  const strip=$('c360-pin');if(!strip)return;
  strip.replaceChildren();strip.hidden=true;
  const r=rooms.find(x=>x.id===roomId);
  if(!r?.pinned_message_id||!ownMember(r.id))return;
  const m=snapshots.get(r.pinned_message_id);
  const title=button('','c360-pinned',()=>locate(r.pinned_message_id));
  title.append(node('b','','Закреплено'),node('span','',m?.room_id===r.id?m.body.slice(0,170):'Открыть закреплённое сообщение'));
  strip.append(title);
  if(canPin(r))strip.append(giveTitle(button('×','c360-icon',()=>pin(r.id,null)),'Открепить сообщение'));
  strip.hidden=false;
 }
 let pinBusy=false;
 async function pin(id,next){
  const who=actor,r=rooms.find(x=>x.id===id);
  if(pinBusy||!isActive(who,id)||!canPin(r))return;
  const previous=r.pinned_message_id||null;
  if(previous===next)return;
  pinBusy=true;
  try{
   const res=await dbClient().rpc('connect_pin_v3',{p_room_id:id,p_message_id:next,p_previous:previous});
   if(!sameActor(who)||!isOpen())return;
   if(!ensure(res)){notice('Закрепление изменилось. Обновите чат.',true);return;}
   const current=rooms.find(x=>x.id===id);
   if(current){current.pinned_message_id=next;if(roomId===id)drawPin();}
  }catch(e){if(isActive(who,id))notice('Не удалось изменить закрепление. '+textErr(e),true);}
  finally{pinBusy=false;}
 }

 function showQuote(){
  const item=replyDrafts.get(roomId),box=$('c360-quote');
  if(!box)return;
  box.hidden=!item;box.replaceChildren();
  if(!item)return;
  const label=node('div','');
  label.append(node('b','',item.sender_id?staffName(item.sender_id):'CRM'),node('span','',item.body.slice(0,135)));
  box.append(label,giveTitle(button('×','c360-icon',()=>{replyDrafts.delete(roomId);showQuote();$('c126-text').focus();}),'Отменить ответ'));
 }
 function answer(m){
  if(!isActive(actor,m.room_id)||!ownMember(roomId))return;
  replyDrafts.set(roomId,m);showQuote();$('c126-text').focus();
 }
 async function locate(id){
  const host=$('c126-messages'),expected=actor,request=roomId;
  const found=Array.from(host.querySelectorAll('[data-message]')).find(el=>el.dataset.message===id);
  if(found){
   host.querySelector('.c360-focus')?.classList.remove('c360-focus');
   found.classList.add('c360-focus');found.scrollIntoView({block:'center'});
   setTimeout(()=>found.classList.remove('c360-focus'),2200);
   return;
  }
  // Old messages outside the loaded page must not move the pagination or read cursor.
  try{
   const row=ensure(await dbClient().from('connect_messages_v1').select(messageColumns)
    .eq('room_id',request).eq('id',id).maybeSingle());
   if(!isActive(expected,request))return;
   if(!row||row.room_id!==request||!ownMember(request))throw Error('Сообщение недоступно.');
   const dlg=$('c360-origin');
   $('c360-original').replaceChildren(node('b','',row.sender_id?staffName(row.sender_id):'CRM'),
    node('p','',row.body),node('time','',dateTime(row.created_at)),button('Ответить','c126-btn primary',()=>{dlg.close();answer(row);}));
   dlg.showModal();
  }catch(e){if(isActive(expected,request))notice('Не удалось открыть оригинал. '+textErr(e),true);}
 }
 function decorateBubble(m,bubble){
  snapshots.set(m.id,m);
  const body=bubble.querySelector('div');
  body.classList.add('c360-body');
  if(m.sender_id===null){
   bubble.classList.add('c360-system');
   bubble.firstElementChild.textContent='Уведомление CRM';
   if(m.context_client_id){
    const id=m.context_client_id;
    const lookup=()=>typeof allClients==='undefined'||!Array.isArray(allClients)?null:allClients.find(c=>c.id===id);
    const open=button('Открыть карточку клиента','c126-btn',()=>{
     if(!isActive(actor,m.room_id))return;
     if(!lookup()||typeof openClient!=='function'){notice('Карточка недоступна для вашей учётной записи.',true);return;}
     openClient(id);
    });
    bubble.append(open);
    if(profile()?.role==='boss'&&window.crmContextAssignmentsV1?.openDraft){
     bubble.append(button('Дать поручение','c126-btn',()=>{
      if(!isActive(actor,m.room_id)||profile()?.role!=='boss')return;
      const c=lookup();if(!c){notice('Нет доступа к карточке клиента.',true);return;}
      window.crmContextAssignmentsV1.openDraft({section:'connect',label:('Чаты · '+c.name).slice(0,280),
       href:'/index.html',client:id,room_id:m.room_id,filters:[],object:null,employee:c.manager_id||c.manager_name||''});
     }));
    }
   }
  }
  if(m.reply_to_id){
   const ref=snapshots.get(m.reply_to_id);
   const preview=ref?((ref.sender_id?staffName(ref.sender_id):'CRM')+' · '+ref.body.slice(0,120)):'Показать исходное сообщение';
   const jump=button(preview,'c360-citation',()=>locate(m.reply_to_id));
   jump.title='К исходному сообщению';body.before(jump);
  }
  const action=giveTitle(button('↩','c360-answer',()=>answer(m)),'Ответить на сообщение');
  const toolbar=node('div','c360-actions');
  const r=rooms.find(x=>x.id===m.room_id);
  if(canPin(r)){
   const pinButton=giveTitle(button('⚑','c360-pin-action',()=>pin(m.room_id,m.id)),'Закрепить сообщение');
   toolbar.append(pinButton);
  }
  toolbar.append(action);bubble.append(toolbar);
 }
 function seenOnDevice(m){
  if(!m||m.sender_id===actor||!isActive(actor,m.room_id)||!ownMember(roomId))return;
  const expected=actor,requested=m.room_id,ts=Date.parse(m.created_at);
  const last=Math.max(observed.get(requested)||0,Date.parse(ownMember(requested).received_at)||0,Date.parse(ownMember(requested).last_read_at)||0);
  if(!Number.isFinite(ts)||ts<=last)return;
  observed.set(requested,ts);
  const failed=()=>{if(sameActor(expected)&&observed.get(requested)===ts)observed.delete(requested);};
  Promise.resolve(dbClient().rpc('connect_received_v3',{p_room_id:requested,p_message_id:m.id})).then(r=>{
   if(r.error||!r.data)failed();
  }).catch(failed);
 }
 function enhanceChat(){
  if(!$('c360-tabs'))return;
  const help=$('c360-help');
  giveTitle(help,'Справка по чатам');
  $('c126-text').placeholder='Напишите сообщение…';
  $('c126-text').enterKeyHint='send';
  giveTitle($('c126-refresh'),'Обновить список чатов');
  $('c360-mode').setAttribute('aria-label','Перейти к поиску сообщений');
  $('c126-text').addEventListener('keydown',e=>{
   if(e.key==='Escape'&&replyDrafts.has(roomId)){replyDrafts.delete(roomId);showQuote();}
  });
  window.addEventListener('crm-connect-unread-change',()=>{
   if(isOpen()&&sameActor(actor)&&chatTab==='unread'){renderRooms();scheduleSearch();}
  });
  const texts={'c127-attach':'Прикрепить файл','c127-mic':'Записать аудио','c126-send':'Отправить'};
  for(const [id,title] of Object.entries(texts))if($(id))giveTitle($(id),title);
  for(const tab of $('c360-tabs').children)tab.addEventListener('click',()=>chooseTab(tab.dataset.tab));
  $('c126-filter').addEventListener('keydown',e=>{if(e.key==='Escape'){searchReset();renderRooms();}});
  $('c360-mode').addEventListener('click',()=>mode(searchMode==='rooms'?'messages':'rooms'));
  $('c360-staff').addEventListener('input',e=>{
   const term=normalize(e.target.value);
   const options=Array.from($('c126-people').querySelectorAll('label'));
   for(const el of options)el.hidden=!normalize(el.textContent).includes(term);
   const hint=$('c360-staff-empty');
   hint.hidden=!options.length||options.some(el=>!el.hidden);
   // Ignore a hidden radio in direct mode, keep checked group members across searches.
   for(const el of options)if(el.hidden){
    const radio=el.querySelector('input[type=radio]');if(radio)radio.checked=false;
   }
  });
  $('c360-more').addEventListener('click',e=>{
   const panel=$('c126-name').closest('.c126-head');
   e.currentTarget.setAttribute('aria-expanded',String(panel.classList.toggle('c360-expanded')));
  });
  $('c360-origin-close').addEventListener('click',()=>$('c360-origin').close());
  $('c360-help').addEventListener('click',()=>$('c360-guide').showModal());
  $('c360-done').addEventListener('click',()=>$('c360-guide').close());
 }

 function renderRooms(){
  const host=$('c126-rooms');
  const focused=host.contains(document.activeElement)?document.activeElement.dataset.roomId:null;
  const scroll=host.scrollTop;host.replaceChildren();
  const visible=recentRooms(rooms.filter(r=>ownMember(r.id)&&matchesRoom(r)));
  if(!visible.length){host.append(node('div','c126-empty',filterText?'Чаты не найдены':chatTab==='unread'?'Все сообщения прочитаны':chatTab==='all'?'Пока нет чатов':'Нет чатов в этом фильтре'));return;}
  visible.forEach(r=>{
   const b=button('','c126-room'+(r.id===roomId?' active':''),()=>selectRoom(r.id).catch(e=>notice(textErr(e),true)));
   b.dataset.roomId=r.id;
   if(r.id===roomId)b.setAttribute('aria-current','true');
   const title=node('b','',roomLabel(r));
   const preview=previews.get(r.id);
   const detail=node('small','',chatType(r));
   b.title=roomLabel(r)+' · '+chatType(r);
   const snippet=node('span','c216-preview',preview?.body?.slice(0,85)||'Нет сообщений');
   if(preview?.sender_id===actor)snippet.prepend('Вы: ');
   if(preview?.sender_id===null)snippet.prepend('CRM · ');
   if(r.kind==='group'&&preview?.sender_id&&preview.sender_id!==actor)snippet.prepend(staffName(preview.sender_id).split(' ')[0]+': ');
   const stamp=node('time','',preview?compactStamp(preview.created_at):'');
   if(preview)stamp.title=dateTime(preview.created_at);
   b.append(roomPicture(r),title,detail,snippet,stamp);
   host.append(b);
  });
  host.scrollTop=scroll;
  if(focused)host.querySelector('[data-room-id="'+focused+'"]')?.focus({preventScroll:true});
  window.crmConnectNotify128?.paint();
 }
 async function getDirectory(){
  const expected=actor;const res=await dbClient().rpc('connect_directory_v1');if(!sameActor(expected))return;
  const directory=ensure(res)||[];
  if(!directory.some(u=>u.id===actor))throw Error('Нет доступа к списку сотрудников CRM.');
  staff=directory;
 }
 async function getRooms(){
  const expected=actor;const results=await Promise.all([
   dbClient().from('connect_rooms_v1').select('id,kind,title,created_at,pinned_message_id').order('created_at',{ascending:false}),
   dbClient().from('connect_room_members_v1').select('room_id,user_id,role,last_read_at,received_at'),
   Promise.resolve(dbClient().rpc('connect_room_previews_v2')).catch(()=>null)
  ]);
  if(!sameActor(expected)||!isOpen())return;
  const nextRooms=ensure(results[0])||[],nextMembers=ensure(results[1])||[];
  const hasPreviews=Array.isArray(results[2]?.data)&&!results[2].error;
  if(hasPreviews){
   for(const row of results[2].data)updatePreview(row);
   const ids=new Set(nextRooms.map(room=>room.id));
   for(const id of previews.keys())if(!ids.has(id))previews.delete(id);
  }
  const lost=rooms.some(r=>ownMember(r.id)&&!nextMembers.some(x=>x.room_id===r.id&&x.user_id===actor));
  rooms=nextRooms;
  members=nextMembers;
  if(lost&&$('c360-tabs')){searchReset();for(const id of observed.keys())if(!ownMember(id))observed.delete(id);}
  if(roomId&&ownMember(roomId))drawPin();
  for(const id of replyDrafts.keys())if(!ownMember(id))replyDrafts.delete(id);
  if(roomId&&!ownMember(roomId))resetRoom();
  renderRooms();
  return hasPreviews;
 }
 function updatePreview(message){
  const previous=previews.get(message.room_id);
  if(!previous||message.created_at>=previous.created_at)previews.set(message.room_id,message);
 }
 function receipt(message){
  const created=Date.parse(message.created_at);
  const others=members.filter(x=>x.room_id===message.room_id&&x.user_id!==actor);
  const read=m=>Date.parse(m.last_read_at)>=created;
  if(others.length&&others.every(read))return others.length>1?'Прочитано всеми':'Прочитано';
  if(others.length&&others.every(m=>read(m)||Date.parse(m.received_at)>=created))
   return others.length>1?'Доставлено всем':'Доставлено';
  return 'Отправлено';
 }
 function paintReceipt(el,m){
  const label=receipt(m);
  el.textContent=label;
  el.toggleAttribute('data-confirmed',label!=='Отправлено');
  el.toggleAttribute('data-read',label.startsWith('Прочитано'));
 }
 function updateCall(message,bubble){
  if(!message.call_id||!myPermissions?.video_enabled)return;
  let state=bubble.querySelector('.c216-call-state');if(state?.dataset.final==='1'||state?.dataset.busy==='1')return;
  if(!state){state=node('small','c216-call-state','Проверяем состояние звонка…');bubble.append(state);}state.dataset.busy='1';
  dbClient().rpc('connect_call_action_v2',{p_room_id:message.room_id,p_action:'get',p_call_id:message.call_id}).then(r=>{if(!bubble.isConnected)return;const c=r.data?.call;const active=c&&['ringing','active'].includes(c.status);state.textContent=c?({ringing:'Ожидает ответа',active:'Звонок идёт',ended:'Звонок завершён',missed:'Пропущенный звонок'}[c.status]||'Звонок'):'Состояние недоступно';if(c&&!active){bubble.querySelector('button')?.remove();state.dataset.final='1';}}).catch(()=>{state.textContent='Состояние временно недоступно';}).finally(()=>{state.dataset.busy='';});
 }
 function appendMsg(message,prepend=false){
  window.crmConnectVideo131?.rememberIncoming?.(message);
  const host=$('c126-messages');
  if(!host||message.room_id!==roomId||!sameActor(actor)||!isOpen())return;
  const atBottom=host.scrollHeight-host.scrollTop-host.clientHeight<80;
  const existing=host.querySelector('[data-message="'+message.id+'"]');if(existing){const r=existing.querySelector('.c216-receipt');if(r)paintReceipt(r,message);updateCall(message,existing);return;}
  host.querySelector('.c126-empty')?.remove();
  const bubble=node('article','c126-bubble'+(message.sender_id===actor?' mine':''));
  bubble.dataset.message=message.id;
  bubble.dataset.createdAt=message.created_at;
  const sender=message.sender_id===null?'Ресанта CRM':staffName(message.sender_id);
  bubble.append(node('b','',sender),node('div','',message.body),node('time','',dateTime(message.created_at)));
  bubble.querySelector('time').textContent=compactStamp(message.created_at);
  bubble.querySelector('time').title=dateTime(message.created_at);
  decorateBubble(message,bubble);
  const incomingCall=!!message.call_id&&
    message.sender_id!==actor&&myPermissions?.video_enabled===true&&
    Date.now()-Date.parse(message.created_at||'')<4*60*1000&&
    Date.now()-Date.parse(message.created_at||'')>=0;
  if(incomingCall){
    const enter=button('📹 Присоединиться к видеозвонку','c126-btn',()=>{
      if(roomId===message.room_id)window.crmConnectVideo131?.join?.({incoming:true});
    });
    enter.title='Подключиться к звонку этого чата';
    bubble.append(enter);
  }
  updateCall(message,bubble);
  if(message.sender_id===actor){
   const state=node('small','c216-receipt');
   paintReceipt(state,message);bubble.append(state);
  }
  if(prepend)host.prepend(bubble);
  else{
   let next=host.lastElementChild;
   while(next&&(next.dataset.createdAt>message.created_at||
     (next.dataset.createdAt===message.created_at&&next.dataset.message>message.id)))next=next.previousElementSibling;
   if(next)next.after(bubble);else host.prepend(bubble);
   host.dataset.latestMessage=host.lastElementChild.dataset.message;
   if(atBottom)host.scrollTop=host.scrollHeight;else if(!bubble.nextElementSibling)$('c216-new-messages').hidden=false;
  }
 }
 function syncStandAssignments(id,expected){
  if(profile()?.role==='boss')void window.crmStandDirectorWorkflow?.syncChat($('c126-messages'),id,dbClient(),expected,
   ()=>isOpen()&&sameActor(expected)&&roomId===id);
  void window.crmContextAssignmentsV1?.syncChat($('c126-messages'),id,dbClient(),expected,
   ()=>isOpen()&&sameActor(expected)&&roomId===id);
 }
 async function getMessages(){
  const requested=roomId,expected=actor;if(!requested)return;
  const res=await dbClient().from('connect_messages_v1').select(messageColumns).eq('room_id',requested).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100);
  if(roomId!==requested||!sameActor(expected)||!isOpen())return;
  const rows=ensure(res)||[];
  const host=$('c126-messages');const initial=host.dataset.roomId!==requested;
  if(initial){host.dataset.roomId=requested;oldest=rows.at(-1)||null;$('c216-older').hidden=rows.length<100;$('c216-new-messages').hidden=true;}
  if(!rows.length&&!host.dataset.latestMessage)host.replaceChildren(node('div','c126-empty','Напишите первое сообщение.'));
  rows.slice().reverse().forEach(m=>appendMsg(m));
  if(initial){drawPin();host.scrollTop=host.scrollHeight;}
  seenOnDevice(rows.find(m=>m.sender_id!==actor));
  syncStandAssignments(requested,expected);
  window.crmConnectNotify128?.markRead(requested);
  await window.crmConnectMedia127?.sync(requested,rows.map(x=>x.id));
 }
 async function getOlder(){
  if(loadingOlder||!oldest||!roomId)return;loadingOlder=true;const requested=roomId,expected=actor,boundary=oldest,host=$('c126-messages'),height=host.scrollHeight,scroll=host.scrollTop;
  try{const r=await dbClient().from('connect_messages_v1').select(messageColumns).eq('room_id',requested).or('created_at.lt.'+boundary.created_at+',and(created_at.eq.'+boundary.created_at+',id.lt.'+boundary.id+')').order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100);
   const rows=ensure(r)||[];if(roomId!==requested||actor!==expected||profile()?.id!==expected)return;
   for(const m of rows)appendMsg(m,true);if(rows.length)oldest=rows.at(-1);$('c216-older').hidden=rows.length<100;host.scrollTop=scroll+host.scrollHeight-height;
   syncStandAssignments(requested,expected);
   await window.crmConnectMedia127?.sync(requested,rows.map(x=>x.id));
  }catch(e){notice(textErr(e),true);}finally{loadingOlder=false;}
 }
 function subscribe(id){
  stopSub();
  const expected=actor;
  channel=dbClient().channel('crm-connect-'+id)
   .on('postgres_changes',{event:'INSERT',schema:'public',table:'connect_messages_v1',filter:'room_id=eq.'+id},e=>{
    if(isOpen()&&sameActor(expected)&&roomId===id&&e.new){
     appendMsg(e.new);seenOnDevice(e.new);
     syncStandAssignments(id,expected);
     updatePreview(e.new);renderRooms();
     if(e.new.sender_id!==actor){
      window.setTimeout(()=>window.crmConnectMedia127?.syncOne(e.new.id,e.new.room_id),800);
      window.crmConnectNotify128?.markRead(id);
     }
    }
   }).subscribe(status=>{
    if(['CHANNEL_ERROR','TIMED_OUT'].includes(status)&&isOpen()&&sameActor(expected)&&roomId===id)
     notice('Онлайн-связь прервалась. Чат обновится автоматически. Можно нажать «Обновить».',true);
   });
 }
 async function selectRoom(id){
  const room=rooms.find(x=>x.id===id);
  if(!room||!ownMember(id)||!isOpen()||!sameActor(actor))throw Error('Чат недоступен.');
  window.crmConnectVideo131?.chatChanged(id);
  if(roomId)drafts.set(actor+':'+roomId,$('c126-text').value);
  const changed=roomId!==id;roomId=id;chatGrid()?.classList.add('c216-room-open');
  if(changed){
   $('c360-pin')?.replaceChildren();
   if($('c360-pin'))$('c360-pin').hidden=true;
   snapshots.clear();
   const panel=$('c126-name').closest('.c126-head');
   panel?.classList.remove('c360-expanded');
   if($('c360-more'))$('c360-more').setAttribute('aria-expanded','false');
   if($('c360-origin')?.open)$('c360-origin').close();
   $('c360-original')?.replaceChildren();
   oldest=null;
   $('c126-text').value=drafts.get(actor+':'+id)||'';
   const host=$('c126-messages');
   host.dataset.roomId='';host.dataset.latestMessage='';
   host.replaceChildren(node('div','c126-empty','Загружаем сообщения…'));
   $('c216-older').hidden=true;$('c216-new-messages').hidden=true;
  }
  window.crmConnectMedia127?.discardIfNeeded();
  $('c126-name').textContent=roomLabel(room);
  const n=members.filter(x=>x.room_id===id).length;
  $('c126-info').textContent=room.kind==='direct'?'Личная переписка':chatType(room)+' · '+n+' уч.';
  if($('c360-photo')){
   $('c360-photo').replaceChildren(roomPicture(room));$('c360-photo').hidden=false;
   $('c360-more').hidden=false;showQuote();
  }
  if($('c216-mute'))$('c216-mute').textContent=window.crmConnectDeliveryV2?.isMuted?.(id)?'Уведомления чата: выкл.':'Уведомления чата: вкл.';
  $('c126-invite').hidden=room.kind==='direct'||ownMember(id)?.role!=='owner';
  $('c126-compose').hidden=false;
  if($('c131-start'))$('c131-start').hidden=!myPermissions?.video_enabled;
  renderRooms();
  if(changed||!channel)subscribe(id);
  try{await getMessages();}
  catch(error){if(roomId===id&&isOpen())notice('Не удалось загрузить сообщения. Нажмите «Обновить». '+textErr(error),true);}
 }
 function syncKind(){
  const direct=$('c126-kind').value==='direct';
  if($('c360-staff')&&$('c360-staff').value){
   $('c360-staff').value='';$('c360-staff-empty').hidden=true;
   for(const label of $('c126-people').querySelectorAll('label'))label.hidden=false;
  }
  const invite=dialogMode==='invite';
  $('c126-title-label').hidden=direct||invite;
  $('c126-title').required=!direct&&!invite;
  $('c126-title').minLength=direct||invite?0:3;
  $('c126-people').querySelectorAll('input').forEach(i=>i.type=direct||invite?'radio':'checkbox');
 }
 async function openDialog(isInvite,trigger){
  if(!sameActor(actor)||!isOpen()||saving||!$('c126-overlay').hidden)return;
  const expected=actor;
  if(!staff.length){
   trigger.disabled=true;
   try{await getDirectory();}
   catch(error){if(sameActor(expected)&&isOpen())notice('Не удалось загрузить список сотрудников. Попробуйте ещё раз. '+textErr(error),true);return;}
   finally{trigger.disabled=false;}
  }
  if(!sameActor(expected)||!isOpen()||!$('c126-overlay').hidden)return;
  dialogTrigger=trigger;
  dialogMode=isInvite?'invite':'create';
  $('c126-dialog-title').textContent=isInvite?'Пригласить коллегу':'Создать чат';
  $('c126-kind-label').hidden=isInvite;
  $('c126-kind').value=isInvite?'group':'direct';
  $('c126-title').value='';
  $('c126-kind').querySelector('option[value=channel]').disabled=profile()?.role!=='boss';
  const current=new Set(members.filter(x=>x.room_id===roomId).map(x=>x.user_id));
  const host=$('c126-people');host.replaceChildren();
  staff.filter(u=>u.id!==actor&&(!isInvite||!current.has(u.id))).forEach(u=>{
   const label=node('label');
   const input=node('input');input.type='radio';input.name='c126-employee';input.value=u.id;
   label.append(input,node('span','',u.name||u.email));host.append(label);
  });
  if(!host.childElementCount)host.append(node('div','c126-empty',isInvite?'Все доступные коллеги уже в чате.':'Нет доступных коллег для нового чата.'));
  $('c126-save').textContent=isInvite?'Пригласить':'Создать';
  if($('c360-staff')){$('c360-staff').value='';$('c360-staff-empty').hidden=true;}
  $('c126-save').disabled=!host.querySelector('input');
  dialogError();
  syncKind();
  $('c126-overlay').hidden=false;
  (isInvite?host.querySelector('input')||$('c126-close'):$('c126-kind')).focus();
 }
 function closeDialog(){
  $('c126-overlay').hidden=true;
  if(isOpen()&&dialogTrigger?.isConnected)dialogTrigger.focus({preventScroll:true});
  dialogTrigger=null;
 }
 async function saveDialog(e){
  e.preventDefault();if(saving||!isOpen()||!sameActor(actor))return;
  const expected=actor,targetRoom=roomId,invite=dialogMode==='invite';
  const selected=Array.from($('c126-people').querySelectorAll('input:checked')).map(x=>x.value);
  const kind=$('c126-kind').value,title=$('c126-title').value.trim();
  if(invite&&selected.length!==1){dialogError('Выберите одного сотрудника.');return;}
  if(!invite&&((kind==='direct'&&selected.length!==1)||(kind!=='direct'&&selected.length<1))){dialogError('Выберите участников чата.');return;}
  if(!invite&&kind!=='direct'&&[...title].length<3){dialogError('Введите название из трёх или более символов.');return;}
  dialogError();
  saving=true;
  const controls=[...$('c126-overlay').querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')];
  controls.forEach(control=>{control.disabled=true;});
  let savedRoom;
  try{
   if(invite){
    ensure(await dbClient().rpc('connect_invite_member_v1',{p_room_id:targetRoom,p_user_id:selected[0]}));
    savedRoom=targetRoom;
   }else{
    savedRoom=ensure(await dbClient().rpc('connect_create_room_v1',{
     p_kind:kind,p_title:title,p_other_members:selected
    }));
   }
  }catch(error){
   if(sameActor(expected)&&isOpen())dialogError((invite?'Не удалось пригласить сотрудника. ':'Не удалось создать чат. ')+textErr(error));
   return;
  }finally{
   saving=false;
   controls.forEach(control=>{control.disabled=false;});
  }
  if(!sameActor(expected))return;
  closeDialog();
  if($('c360-tabs'))searchReset();
  pendingRoom=savedRoom;
  if(!isOpen())return;
  notice(invite?'Сотрудник добавлен.':'Чат готов.');
  try{
   await refresh();
   if(pendingRoom===savedRoom)await refresh();
  }
  catch(error){if(isOpen()&&sameActor(expected))notice((invite?'Сотрудник добавлен. ':'Чат сохранён. ')+'Нажмите «Обновить», чтобы продолжить.',true);}
 }
 async function send(e){
  e.preventDefault();if(sending||!roomId)return;
  const input=$('c126-text'),original=input.value,body=original.trim(),targetRoom=roomId,targetActor=actor;
  if(!body||!isOpen()||!sameActor(targetActor))return;
  if(!ownMember(targetRoom))return;
  const key=targetActor+':'+targetRoom,previous=pendingMessages.get(key);
  const reply=replyDrafts.get(targetRoom);
  const messageId=previous?.body===body&&previous?.replyId===reply?.id?previous.id:window.crypto?.randomUUID?.();
  if(messageId)pendingMessages.set(key,{id:messageId,body,replyId:reply?.id});
  sending=true;$('c126-send').disabled=true;
  try{
   const record={room_id:targetRoom,sender_id:targetActor,body};
   if(reply)record.reply_to_id=reply.id;
   if(messageId)record.id=messageId;
   let result=await dbClient().from('connect_messages_v1').insert(record).select(messageColumns).single();
   if(result.error&&messageId&&sameActor(targetActor)){
    // The write may have committed before the connection dropped.
    const saved=await dbClient().from('connect_messages_v1').select(messageColumns)
     .eq('id',messageId).eq('room_id',targetRoom).eq('sender_id',targetActor).maybeSingle();
    if(saved.data?.body===body&&(saved.data.reply_to_id||null)===(reply?.id||null))result=saved;
   }
   const message=ensure(result);
   if(!message)throw Error('Сервер не подтвердил отправку.');
   if(!sameActor(targetActor))return;
   pendingMessages.delete(key);
   if(reply&&replyDrafts.get(targetRoom)===reply){replyDrafts.delete(targetRoom);if(roomId===targetRoom)showQuote();}
   if(drafts.get(key)===original)drafts.delete(key);
   updatePreview(message);
   if(roomId===targetRoom){appendMsg(message);if(input.value===original)input.value='';}
   if(isOpen()){renderRooms();notice('Сообщение отправлено.');}
  }catch(e){
   if(sameActor(targetActor)&&isOpen()&&roomId===targetRoom)
    notice('Не удалось подтвердить отправку. Черновик сохранён. Повторите отправку. '+textErr(e),true);
  }
  finally{sending=false;$('c126-send').disabled=false;}
 }
 function refresh(){
  if(!isOpen()||!sameActor(actor))return;
  if(refreshing)return refreshing;
  refreshing=(async()=>{
   const expected=actor;
   await getRooms();
   if(!sameActor(expected)||!isOpen())return;
   if(pendingRoom&&ownMember(pendingRoom)){
    const id=pendingRoom;pendingRoom=null;await selectRoom(id);
   }else if(roomId)await getMessages();
   window.crmConnectNotify128?.refresh();
  })().finally(()=>{refreshing=null;});
  return refreshing;
 }
 function open(preferredRoom=null){
  if(!opening)opening=openChat(preferredRoom).finally(()=>{opening=null;});
  return opening;
 }
 async function openChat(preferredRoom){
  if(typeof goPage!=='function'||!$('page-connect'))return;
  const expected=profile()?.id,navigation=window.__crmNavEpoch;
  let entered=false;
  try{
   if(!dbClient())throw Error('Система авторизации ещё загружается.');
   const response=await dbClient().auth.getUser();
   if(response.error||!response.data?.user)throw Error('Войдите в CRM.');
   if(!profile()||response.data.user.id!==profile().id)throw Error('Не удалось подтвердить учётную запись CRM.');
   const rights=await dbClient().from('connect_permissions_v1').select('chat_enabled,video_enabled')
    .eq('user_id',response.data.user.id).maybeSingle();
   if(rights.error)throw rights.error;
   if(!rights.data?.chat_enabled)throw Error('Доступ к корпоративным чатам для вашей учётной записи не предоставлен.');
   if(profile()?.id!==expected||$('app')?.style?.display==='none'||window.__crmNavEpoch!==navigation)return false;
   myPermissions=rights.data;
   goPage('connect','Чаты');
   entered=true;
   notice('Загружаем чаты…');
   if(actor!==response.data.user.id){
    actor=response.data.user.id;rooms=[];members=[];staff=[];pendingRoom=null;drafts.clear();previews.clear();pendingMessages.clear();
    replyDrafts.clear();snapshots.clear();observed.clear();if($('c360-tabs'))searchReset();
   }else if(roomId){
    drafts.set(actor+':'+roomId,$('c126-text').value);
   }
   resetRoom();renderRooms();
   const [directory,loaded]=await Promise.allSettled([getDirectory(),getRooms()]);
   if(!sameActor(expected)||!isOpen())return false;
   if(loaded.status==='rejected')throw loaded.reason;
   renderRooms();
   notice(directory.status==='rejected'?'Список сотрудников пока недоступен. Его можно загрузить при создании чата.':'',directory.status==='rejected');
   if(filterText)scheduleSearch();
   if(preferredRoom){
    if(ownMember(preferredRoom))await selectRoom(preferredRoom);
    else notice('Этот чат недоступен для вашей учётной записи.',true);
   }else if(loaded.value){
    const latest=recentRooms(rooms).find(room=>ownMember(room.id));
    if(latest&&!window.matchMedia?.('(max-width:710px)')?.matches)await selectRoom(latest.id);
   }else if(rooms.length&&directory.status!=='rejected'){
    notice('Не удалось определить последнюю переписку. Выберите чат из списка или нажмите «Обновить».',true);
   }
   if(!ticker)ticker=window.setInterval(()=>{
    if(isOpen()&&sameActor(actor)&&document.visibilityState==='visible')refresh()?.catch(e=>notice(textErr(e),true));
   },25000);
   active=true;
   window.crmConnectAccess136?.refreshForUser?.();
   return true;
  }catch(e){
   active=false;
   const failure='Чаты пока недоступны. '+textErr(e);
   if(isOpen()&&profile()?.id===expected)notice(failure,true);
   else if(!entered&&profile()?.id===expected&&window.__crmNavEpoch===navigation)window.alert(failure);
   window.crmConnectAccess136?.refreshForUser?.();
   return false;
  }
 }
 function init(){
  const host=$('page-connect');if(!host)return;
  enhanceChat();
  const mute=button('Уведомления чата: вкл.','c126-btn',async()=>{if(!roomId)return;const value=!window.crmConnectDeliveryV2?.isMuted?.(roomId);const r=await dbClient().rpc('connect_set_mute_v2',{p_room_id:roomId,p_muted:value});if(r.error){notice(textErr(r.error),true);return;}window.crmConnectDeliveryV2?.setMuted?.(roomId,value);mute.textContent=value?'Уведомления чата: выкл.':'Уведомления чата: вкл.';});mute.id='c216-mute';$('c126-info').parentElement?.append(mute);
  const back=button('← Все чаты','c126-btn',()=>{
   if(roomId)drafts.set(actor+':'+roomId,$('c126-text').value);
   resetRoom();renderRooms();$('c126-new').focus();
  });
  giveTitle(back,'К списку чатов');back.textContent='←';
  const mobileActions=node('div','c216-mobile-actions');

  mobileActions.append(back);$('c126-name').parentElement?.prepend(mobileActions);
  const messages=$('c126-messages');const older=button('Загрузить предыдущие сообщения','c126-btn',getOlder);older.id='c216-older';older.hidden=true;messages.before(older);
  const next=button('Новые сообщения ↓','c126-btn',()=>{messages.scrollTop=messages.scrollHeight;next.hidden=true;window.crmConnectNotify128?.markRead(roomId);});next.id='c216-new-messages';next.hidden=true;messages.after(next);
  messages.addEventListener('scroll',()=>{if(messages.scrollHeight-messages.scrollTop-messages.clientHeight<80){next.hidden=true;window.crmConnectNotify128?.markRead(roomId);}});
  $('c126-refresh').addEventListener('click',()=>{
   if(!active){void open();return;}
   const loadingText='Обновляем чаты…';
   notice(loadingText);
   refresh()?.then(()=>{
    if(isOpen()&&$('c126-status').textContent===loadingText)notice(pendingRoom?'Чат сохранён. Повторите обновление.':'Чаты обновлены.',!!pendingRoom);
   }).catch(e=>{if(isOpen())notice('Не удалось обновить чаты. '+textErr(e),true);});
  });
  $('c126-new').addEventListener('click',event=>openDialog(false,event.currentTarget));
  $('c126-invite').addEventListener('click',event=>openDialog(true,event.currentTarget));
  $('c126-kind').addEventListener('change',()=>{syncKind();dialogError();});
  $('c126-close').addEventListener('click',()=>{if(!saving)closeDialog();});
  $('c126-cancel').addEventListener('click',()=>{if(!saving)closeDialog();});
  $('c126-overlay').addEventListener('keydown',event=>{
   if(event.key==='Escape'&&!saving){event.preventDefault();closeDialog();}
  });
  $('c126-room-form').addEventListener('submit',saveDialog);
  $('c126-compose').addEventListener('submit',send);
  $('c126-text').addEventListener('keydown',e=>{
   if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!e.repeat){e.preventDefault();$('c126-compose').requestSubmit();}
  });
  $('c126-filter').addEventListener('input',e=>{
   filterText=normalize(e.target.value);renderRooms();scheduleSearch();
  });
  window.crmConnectMedia127?.init({
   client:dbClient,roomId:()=>roomId,actor:()=>actor,isOpen,
   notify:notice,onMessage:appendMsg
  });
  window.crmConnectAccess136?.init({client:dbClient,profile,notify:notice});
  window.crmConnectVideo131?.init({
   client:dbClient,roomId:()=>roomId,actor:()=>actor,
   actorName:()=>staffName(actor),roomName:()=>roomLabel(rooms.find(r=>r.id===roomId)||{}),isOpen,
   // Keep an active meeting when switching pages; end it immediately on sign-out/account change.
   isSignedIn:expectedId=>!!expectedId && $('app')?.style?.display!=='none' &&
    profile()?.id===expectedId && typeof currentUser!=='undefined' && currentUser?.id===expectedId,
   notify:notice,onMessage:appendMsg
  });
  document.addEventListener('visibilitychange',()=>{
   if(document.hidden)stopSub();
   else if(isOpen()&&roomId&&active){
    subscribe(roomId);
    refresh()?.catch(e=>notice(textErr(e),true));
   }
  });
  new MutationObserver(()=>{
   if(isOpen())return;
   stopSub();
   if($('c360-tabs')){
    clearSearch();
    for(const id of ['c360-origin','c360-guide'])if($(id).open)$(id).close();
    if(profile()?.id!==actor||$('app')?.style?.display==='none'){
     searchReset();replyDrafts.clear();observed.clear();snapshots.clear();
     $('c360-original').replaceChildren();$('c126-rooms').replaceChildren();
     $('c126-people').replaceChildren();$('c126-messages').replaceChildren();
     $('c126-text').value='';$('c360-quote').replaceChildren();$('c360-pin').replaceChildren();
     $('c126-name').textContent='Выберите чат';$('c360-photo').replaceChildren();
     actor=null;roomId=null;pendingRoom=null;active=false;
     staff=[];members=[];rooms=[];drafts.clear();previews.clear();pendingMessages.clear();
    }
   }
   if(!$('c126-overlay').hidden)closeDialog();
   window.crmConnectMedia127?.discardIfNeeded();
  }).observe($('app'),{attributes:true,attributeFilter:['style','data-active-page']});
 }
 // Notification "Open / Join" routes to the exact invited room, not the first recent chat.
 async function openInvitedRoom(id,joinVideo=false){
  if(!id||!await open(id)||!sameActor(actor)||!ownMember(id)||!isOpen())return false;
  if(roomId!==id)await selectRoom(id);
  if(joinVideo&&isOpen()&&roomId===id&&myPermissions?.video_enabled)await window.crmConnectVideo131?.join?.({incoming:true});
  return isOpen()&&roomId===id;
 }
 window.crmConnectRoomState216={roomId:()=>roomId,lastMessageId:()=>($('c126-messages')?.dataset.latestMessage||null),atBottom:()=>{const e=$('c126-messages');return !!e?.clientHeight&&e.scrollHeight-e.scrollTop-e.clientHeight<80;}};
 window.crmConnectOpenRoom136=openInvitedRoom;
 window.crmConnectOpen126=open;
 // defer scripts execute while readyState is 'interactive'; later CONNECT modules
 // (media/notifications) are not defined yet. Wait for DOMContentLoaded so the
 // attachment and microphone handlers are registered exactly once.
 if(document.readyState==='complete')init();
 else document.addEventListener('DOMContentLoaded',init,{once:true});
})();
