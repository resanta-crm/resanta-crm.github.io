/* Payment executor starts directly in the cashless queue. RPCs enforce access. */
(function(){
'use strict';
if(window.RESANTA_PAYMENT_EXECUTOR_ONLY_V23692)return;

function isPaymentExecutor(){
  try{return String(currentProfile?.role||'').toLowerCase()==='payment_executor'}
  catch(_){return false}
}
const pageName='payment-registry';
const title='Реестр безналичных оплат';
let navWrapped=false;

function lockMenus(){
  if(!isPaymentExecutor())return;
  document.querySelectorAll('.nav-item').forEach(el=>{
    el.style.display=['nav-payment-registry','nav-warehouse-control'].includes(el.id)?'flex':'none';
  });
  document.querySelectorAll('.nav-section,.mobile-nav-item,.bottom-nav-item,.bn-item').forEach(el=>{
    el.style.display=['bn-all-sections','bn-payment-registry','bn-warehouse-control'].includes(el.id)?'flex':'none';
  });
}

async function start(){
  if(!isPaymentExecutor())return false;
  const registry=window.RESANTA_PAYMENT_REGISTRY_V23623;
  if(!registry?.prepare||!registry?.open)return false;
  const login=document.getElementById('login-wrap'),app=document.getElementById('app');
  if(login)login.style.display='none';
  if(app)app.style.display='flex';
  const name=document.getElementById('user-name');
  if(name)name.textContent=currentProfile.name||currentProfile.email||'';
  const overlay=document.getElementById('loading-overlay');
  if(overlay)overlay.style.display='none';
  registry.prepare();
  if(!navWrapped&&typeof goPage==='function'){
    const navigate=goPage;
    goPage=function(page,pageTitle){
      if(!isPaymentExecutor())return navigate.apply(this,arguments);
      if(page==='warehouse-control'&&window.crmWarehouseDemandV1?.allowed('chekhov'))return navigate.call(this,page,pageTitle);
      if(document.getElementById('page-payment-registry')?.classList.contains('active')&&page!==pageName){
        lockMenus();
        return;
      }
      const result=navigate.call(this,pageName,title);
      lockMenus();
      return result;
    };
    navWrapped=true;
  }
  if(!document.querySelector('#page-payment-registry.active,#page-warehouse-control.active'))goPage(pageName,title);
  lockMenus();
  return registry.open();
}

const baseStart=typeof startApp==='function'?startApp:window.startApp;
if(typeof baseStart==='function'){
  const startForRole=function(){
    if(isPaymentExecutor())return start();
    return baseStart.apply(this,arguments);
  };
  window.startApp=startForRole;
  if(typeof startApp==='function')startApp=startForRole;
}
if(isPaymentExecutor())start();
window.addEventListener('focus',lockMenus);
window.RESANTA_PAYMENT_EXECUTOR_ONLY_V23692=Object.freeze({
  version:'v23.6.92-executor-start',role:'payment_executor',paymentRegistryOnly:false,start
});
})();
