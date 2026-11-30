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
    el.style.display=el.id==='nav-payment-registry'?'flex':'none';
  });
  document.querySelectorAll('.nav-section,.mobile-nav-item,.bottom-nav-item,.bn-item').forEach(el=>{
    el.style.display=el.id==='bn-payment-registry'?'flex':'none';
  });
}

async function start(){
  if(!isPaymentExecutor())return false;
  const registry=window.RESANTA_PAYMENT_REGISTRY_V23623;
  if(!registry?.prepare||!registry?.open)return false;
  registry.prepare();
  if(!navWrapped&&typeof goPage==='function'){
    const navigate=goPage;
    goPage=function(page,pageTitle){
      if(!isPaymentExecutor())return navigate.apply(this,arguments);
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
  if(!document.getElementById('page-payment-registry')?.classList.contains('active'))goPage(pageName,title);
  lockMenus();
  return registry.open();
}

window.addEventListener('focus',lockMenus);
window.RESANTA_PAYMENT_EXECUTOR_ONLY_V23692=Object.freeze({
  version:'v23.6.92-executor-start',role:'payment_executor',paymentRegistryOnly:true,start
});
})();
