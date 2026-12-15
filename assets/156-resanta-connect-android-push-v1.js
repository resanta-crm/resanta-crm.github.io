/* RESANTA CONNECT #138: native Android FCM registration (staged until Firebase setup).
 * No background permissions requested without an explicit user click.
 * Authorization and device ownership are enforced by connect_push_register_v1.
 */
(function(){
 'use strict';
 if(window.crmConnectPush138)return;
 const $=id=>document.getElementById(id);
 let setup=null,registered=false,registering=false,currentToken=null,registeredUser=null,registrationActor=null;
 const push=()=>window.Capacitor?.Plugins?.PushNotifications||null;
 const native=()=>window.Capacitor?.isNativePlatform?.()===true&&window.Capacitor?.getPlatform?.()==='android';
 const dbClient=()=>typeof db!=='undefined'?db:null;
 const profile=()=>typeof currentProfile!=='undefined'?currentProfile:null;
 const status=(s,bad)=>{
  for(const id of ['c138-status','c216-notification-status']){
   const target=$(id);
   if(target){target.textContent=String(s);target.style.color=bad?'#b42318':'#1763a3';}
  }
 };
 function buildButton(){
  if(!native()||!push()||$('c138-enable'))return;
  const bar=$('page-connect')?.querySelector('.c126-top');
  if(!bar)return;
  const b=document.createElement('button');b.type='button';b.id='c138-enable';
  b.className='c126-btn';b.textContent='🔔 Push на Android';
  b.addEventListener('click',enable);
  const txt=document.createElement('span');txt.id='c138-status';txt.className='c138-status';
  bar.append(b,txt);
 }
 async function checkRights(id){
  const client=dbClient();
  if(!client)throw Error('CRM ещё не загружена.');
  const auth=await client.auth.getUser();
  if(auth.error||auth.data?.user?.id!==id||profile()?.id!==id)throw Error('Войдите в CRM.');
  const right=await client.from('connect_permissions_v1').select('chat_enabled')
    .eq('user_id',id).maybeSingle();
  if(right.error||!right.data?.chat_enabled)throw Error('У вас нет права на чаты CONNECT.');
  return client;
 }
 async function saveToken(token,id){
  if(!token||!id||id!==profile()?.id)return;
  const client=await checkRights(id);
  const result=await client.rpc('connect_push_register_v1',{p_token:token});
  if(result.error)throw result.error;
  if(id!==profile()?.id||registrationActor!==id)return;
  registeredUser=id;currentToken=token;registered=true;
  status('Push-уведомления подключены к вашей учётной записи.');
 }
 async function enable(){
  if(registering)return;
  registering=true;const btn=$('c138-enable');if(btn)btn.disabled=true;
  try{
   if(!native()||!push())throw Error('Эта функция доступна в обновлённом Android APK.');
   const id=profile()?.id;if(!id)throw Error('Сначала войдите в CRM.');
   await checkRights(id);
   await listeners();
   const permission=await push().requestPermissions();
   if(permission.receive!=='granted')throw Error('Уведомления запрещены в настройках Android.');
   await push().createChannel?.({id:'resanta_connect',name:'РЕСАНТА CONNECT',
     description:'Сообщения и входящие вызовы',importance:4,visibility:1,
     vibration:true});
   status('Получаем разрешённый Firebase-токен устройства…');
   registrationActor=id;
   await push().register();
  }catch(e){status(String(e?.message||e),true);}
  finally{registering=false;if(btn)btn.disabled=false;}
 }
 function listeners(){
  if(setup||!push())return setup;
  setup=Promise.all([push().addListener('registration',async result=>{
   try{await saveToken(result.value,registrationActor);}catch(e){status('Не удалось зарегистрировать устройство: '+String(e?.message||e),true);}
  }),push().addListener('registrationError',()=>status('Не удалось подключить Firebase на этом устройстве.',true)),
  push().addListener('pushNotificationActionPerformed',result=>{
   const info=result?.notification?.data||{};
   const id=String(info.room_id||'');
   if(/^[0-9a-f-]{36}$/i.test(id)&&profile()?.id&&(!info.account_id||info.account_id===profile().id)){
    window.crmConnectOpenRoom136?.(id,false);
   }
  })]).catch(error=>{setup=null;throw error;});
  return setup;
 }
 async function beforeSignOut(){
  const token=currentToken;
  if(token&&dbClient()){
   // Best-effort remove CRM server delivery target BEFORE Supabase revokes the JWT.
   try{await dbClient().rpc('connect_push_unregister_v1',{p_token:token});}catch(_){}
  }
  registered=false;registeredUser=null;currentToken=null;registrationActor=null;
  try{await push()?.unregister?.();}catch(_){}
  status('Push отключены после выхода из CRM.');
 }
 async function onSignedOut(){
  // When account sessions disappear unexpectedly, at least remove native Firebase token.
  if(registered)await beforeSignOut();
 }
 function init(){
  if(!native()||!push())return;
  buildButton();
  const resume=async()=>{
   const id=profile()?.id;
   if(!id||registeredUser===id||registering)return;
   registering=true;
   try{
    await checkRights(id);
    await listeners();
    const permission=await push().checkPermissions();
    if(permission.receive==='granted'&&profile()?.id===id){
     registrationActor=id;
     await push().register();
    }
   }catch(_){}finally{registering=false;}
  };
  void resume();
  // Register click handlers on every APK startup, not only after requesting permission.
  // This permits notification taps to open the chat when Android resumes a closed WebView.
  listeners().catch(()=>{});
  const app=$('app');
  if(app&&typeof MutationObserver!=='undefined'){
   const observer=new MutationObserver(()=>{if(app.style.display==='none')onSignedOut();else {buildButton();void resume();}});
   observer.observe(app,{attributes:true,attributeFilter:['style','data-active-page']});
  }
  const client=dbClient();
  if(client?.auth?.onAuthStateChange){
   client.auth.onAuthStateChange((event)=>{
    if(event==='SIGNED_OUT')setTimeout(onSignedOut,0);
    else if(event==='SIGNED_IN')setTimeout(resume,0);
   });
  }
 }
 async function sendForMessage(messageId){
  if(!messageId||!dbClient())return {ok:false,dispatched:0};
  try{
   const result=await dbClient().functions.invoke('connect-fcm-send',{body:{message_id:messageId}});
   // Sending push must never interrupt chat or call invitation delivery.
   if(result.error||result.data?.ok!==true){
    console.warn('CONNECT push dispatch unavailable');
    return {ok:false,dispatched:0};
   }
   return {ok:true,dispatched:Number(result.data.dispatched)||0};
  }catch(_){
   console.warn('CONNECT push dispatch temporarily unavailable');
   return {ok:false,dispatched:0};
  }
 }
 window.crmConnectPush138={init,sendForMessage,beforeSignOut,native,supported:()=>native()&&!!push(),enable,
  isRegistered:()=>!!registeredUser&&registeredUser===profile()?.id};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});
 else init();
})();
