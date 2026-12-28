/* RESANTA CRM v23.6.87 · OFFICE MANAGER = PAYMENTS + MARKDOWN
 * Dedicated lightweight shell for office_manager.
 * No clients, sales, GPS, routes or Triovist bootstrap/prefetch.
 * Server-side access is additionally enforced in Supabase.
 */
(function(){
'use strict';
if(window.RESANTA_OFFICE_MANAGER_PAYMENTS_ONLY_V23624)return;
const V='v23.6.178';

function profile(){
  try{return typeof currentProfile!=='undefined'?currentProfile:(window.currentProfile||null)}catch(_){return window.currentProfile||null}
}
function isOM(){
  const p=profile();
  return String(p?.role||'').toLowerCase()==='office_manager'||String(p?.access_scope||'').toLowerCase()==='payments_only';
}
function canOfficeWarehouse(){return isOM()&&window.crmWarehouseDemandV1?.allowed('chekhov',profile())}
function clearHeavyState(){
  try{allClients=[]}catch(_){} try{allTasks=[]}catch(_){} try{allVisits=[]}catch(_){}
  try{allRoutePlans=[]}catch(_){} try{allNegotiations=[]}catch(_){} try{allPurchases=[]}catch(_){}
  try{allPurchaseItems=[]}catch(_){} try{allPurchaseHistory=[]}catch(_){} try{allClientPhotos=[]}catch(_){}
  try{allVipSales=[]}catch(_){} try{allVipPromotions=[]}catch(_){} try{allPromotions=[]}catch(_){}
  try{allPromotionBudgets=[]}catch(_){} try{allClientDebt=[]}catch(_){} try{allStock=[]}catch(_){}
  try{allPrice=[]}catch(_){} try{allImportStatus=[]}catch(_){} try{allUsers=profile()?[profile()]:[]}catch(_){}
}

const baseBootstrap=window.crmFastBootstrapV22733;
if(typeof baseBootstrap==='function'){
  window.crmFastBootstrapV22733=async function(){
    if(!isOM())return baseBootstrap.apply(this,arguments);
    clearHeavyState();
    return true;
  };
}
const baseWarm=window.crmWarmDashboardV22733;
if(typeof baseWarm==='function')window.crmWarmDashboardV22733=function(){if(isOM())return Promise.resolve(true);return baseWarm.apply(this,arguments)};
const baseEnsure=window.crmEnsurePageDataV22733;
if(typeof baseEnsure==='function')window.crmEnsurePageDataV22733=function(){if(isOM())return Promise.resolve(true);return baseEnsure.apply(this,arguments)};
const basePrefetch=window.crmUltraPrefetchPageV22734;
if(typeof basePrefetch==='function')window.crmUltraPrefetchPageV22734=function(){if(isOM())return;return basePrefetch.apply(this,arguments)};

function lockMenus(){
  if(!isOM())return false;
  const allowed=new Set(['nav-acts','nav-payment-registry','nav-markdown','nav-meeting-planner']);
  if(canOfficeWarehouse())allowed.add('nav-warehouse-control');
  if(window.RESANTA_CRM_SALES_PRICE?.priceOnly(profile()))allowed.add('nav-sales-price');
  document.querySelectorAll('.nav-item').forEach(el=>{el.style.display=allowed.has(el.id)?'flex':'none'});
  document.querySelectorAll('.nav-section').forEach(el=>el.style.display='none');
  document.querySelectorAll('.mobile-nav-item,.bottom-nav-item,.bn-item').forEach(el=>{el.style.display=['bn-all-sections','bn-markdown','bn-payment-registry','nav-payment-registry','bn-warehouse-control'].includes(el.id)?'flex':'none'});
  const onCalendar=!!document.getElementById('page-meeting-planner')?.classList.contains('active');
  const onMarkdown=!!document.getElementById('page-markdown')?.classList.contains('active');
  const onWarehouse=canOfficeWarehouse()&&!!document.getElementById('page-warehouse-control')?.classList.contains('active');
  if(document.querySelector('#page-sales-price.active'))return true;
  const t=document.querySelector('.topbar-title');if(t)t.textContent=onCalendar?'Календарь и совещания':onWarehouse?'Склад':onMarkdown?'Уценка':'Безналичные оплаты';
  return true;
}
function enterPayments(){
  if(!isOM())return false;
  clearHeavyState();lockMenus();
  if(document.querySelector('#page-meeting-planner.active,#page-sales-price.active'))return true;
  if(document.getElementById('page-markdown')?.classList.contains('active')||(canOfficeWarehouse()&&document.getElementById('page-warehouse-control')?.classList.contains('active')))return true;
  const nav=document.getElementById('nav-payment-registry');
  const page=document.getElementById('page-payment-registry');
  if(nav){nav.style.display='flex';if(!page?.classList.contains('active'))nav.click();else nav.onclick&&setTimeout(()=>{try{nav.onclick()}catch(_){}},0);return true;}
  return false;
}

try{
  if(typeof goPage==='function'){
    const baseGoPage=goPage;
    goPage=function(p,title){
      if(isOM()&&!(['payment-registry','markdown','meeting-planner','sales-price'].includes(p)||(canOfficeWarehouse()&&p==='warehouse-control'))){p='payment-registry';title='Безналичные оплаты'}
      const out=baseGoPage.call(this,p,title);
      if(isOM())setTimeout(lockMenus,0);
      return out;
    };
  }
}catch(_){}
try{
  if(typeof buildDashboard==='function'){
    const baseBuildDashboard=buildDashboard;
    buildDashboard=function(){
      if(isOM()){setTimeout(enterPayments,0);return;}
      return baseBuildDashboard.apply(this,arguments);
    };
  }
}catch(_){}

let tries=0;
(function settle(){
  if(isOM()){enterPayments();return;}
  if(++tries<80)setTimeout(settle,150);
})();
window.addEventListener('pageshow',()=>{if(isOM())setTimeout(enterPayments,0)});
window.addEventListener('focus',()=>{if(isOM())setTimeout(lockMenus,0)});

window.RESANTA_OFFICE_MANAGER_PAYMENTS_ONLY_V23624=Object.freeze({version:V,paymentsAndMarkdownOnly:false,markdownVisible:true,warehouseForVitebskOnly:true,noHeavyBootstrap:true,noPrefetch:true,serverEnforced:true});
})();