/* RESANTA CRM v23.6.68 · MODULE CONTRACT ROOT
 * Explicit page-scoped module contracts.
 * Fixes the hidden dependency chain where unrelated business modules were
 * accidentally loaded through the old GPS bridge.
 * No business data writes. No polling. No MutationObserver.
 */
(function(){
'use strict';
if(window.RESANTA_PERFORMANCE_ROOT_V23657)return;

// The asset query is a cache token, not the canonical application release.
// Keep this marker aligned with data/app-version.json; tests enforce parity.
const FRONTEND_VERSION='23.7.12';
const V=(()=>{try{return new URL(document.currentScript?.src||'',location.href).searchParams.get('v')||'23.6.122'}catch(_){return'23.6.122'}})().replace(/^v/,''),flights=new Map(),contractFlights=new Map();
const VERSIONED_GUARDS=Object.freeze({RESANTA_ROUTE_VISIT_EVIDENCE_V23629:'v23.6.264',RESANTA_TRIOVIST_21VEK_CONTROL_V236107:'v23.6.403-parser-workspace',RESANTA_PROMOTIONS_CLOSE_V23656:'v23.6.361',RESANTA_PROMOTIONS_STABLE_RENDER_V23671:'v23.6.364',RESANTA_TRIOVIST_AI_PLANS_V2348:'v23.6.103',RESANTA_WAREHOUSE_COMPACT_V23637:'v23.6.320',RESANTA_WAREHOUSE_CONTROL_V23620:'v23.6.320',RESANTA_WAREHOUSE_INVENTORY_V236139:'v23.6.153',RESANTA_WAREHOUSE_RECEIVING_V236154:'v23.6.155',RESANTA_WAREHOUSE_ORDERS_V1:'v23.6.242',RESANTA_WAREHOUSE_ORDERS_TAB_V1:'v23.6.177',RESANTA_MARKDOWN_V23687:'v23.6.245',RESANTA_TRIOVIST_TASK_MONTH_SAFE_V23651:'v23.6.382-decisions360-fact-v1',RESANTA_TRIOVIST_STOCK_UPLOAD_TRUTH_V23551:'v23.6.249-warehouse-chekhov4',RESANTA_TRIOVIST_AUTH_EXPORT_V236221:'v23.6.326',RESANTA_TRIOVIST_COMPETITORS_V236218:'v23.6.414-position-reply'});

function activePage(){
  try{return typeof crmActivePage==='function'?crmActivePage():(document.getElementById('app')?.dataset?.activePage||'')}
  catch(_){return''}
}
function profile(){
  try{return typeof currentProfile!=='undefined'?currentProfile:(window.currentProfile||null)}
  catch(_){return window.currentProfile||null}
}
function isBoss(){
  const p=profile(),r=String(p?.role||'').toLowerCase(),e=String(p?.email||'').toLowerCase();
  return r==='boss'||e==='payushin_ar@resanta.ru';
}
function canWarehouseReceiving(){
  const e=String(profile()?.email||'').toLowerCase();
  return ['payushin_ar@resanta.ru','vitebsk@resanta.ru','sidarovich_kn@resanta.ru'].includes(e);
}
function loaded(guard){
  if(!(guard&&window[guard]))return false;
  const expected=VERSIONED_GUARDS[guard];
  return !expected||String(window[guard]?.version||'')===expected;
}
function attrName(marker){return 'data-'+marker}
function waitGuard(guard,ms=1400){
  if(!guard||loaded(guard))return Promise.resolve(true);
  return new Promise(resolve=>{
    const started=Date.now();
    const check=()=>{
      if(loaded(guard)){resolve(true);return}
      if(Date.now()-started>=ms){resolve(false);return}
      setTimeout(check,50);
    };
    check();
  });
}
const merchandiseAssets=new Set([
  'assets/36-warehouse-control-v23620.js','assets/37-warehouse-weekly-v23621.js',
  'assets/48-warehouse-freshness-v23633.js','assets/51-warehouse-compact-days-v23637.js',
  'assets/54-warehouse-stock-truth-v23641.js','assets/55-warehouse-smart-excess-v23642.js',
  'assets/74-markdown-v23687.js','assets/92-warehouse-inventory-v236139.js','assets/94-warehouse-receiving-v236154.js'
]);
function inject(path,marker,guard){
  return new Promise(resolve=>{
    const s=document.createElement('script');
    s.src='./'+path+'?v='+(path==='assets/29-promotions-decision-ui-v2368.js'?'20261130-live-fact':path==='assets/72-promotions-stable-render-v23671.js'?'20261130-early-shipments':path==='assets/35-visits-quality-mpp-v23615.js'?'20261130-workday':path==='assets/38-payment-registry-v23623.js'?'20261111-history360-1&executor=20261130':path==='assets/76-payment-executor-only-v23692.js'?'20261130-queue':path==='assets/39-office-manager-payments-only-v23624.js'?'20261115-calendar-v2':path==='assets/21-gps-control-performance-v2357.js'?'20261229-gps-timing':path==='assets/51-warehouse-compact-days-v23637.js'?'20261109-warehouse-abc-excel2':path==='assets/82-triovist-group-dynamics-v236120.js'?'20261123-groups-sticky':path==='assets/32-triovist-v23611.js'?'20261123-single-router':path==='assets/80-triovist-21vek-control-v236107.js'?'20261215-mrc-card-recheck3':path==='assets/19-triovist-stock-upload-truth-v23551.js'?'20261207-chekhov-org2':path==='assets/106-triovist-competitors-v236218.js'?'20261214-market-search-order':path==='assets/61-triovist-task-month-safe-v23651.js'?'20261123-task-focus1&directorClose=20261201':V);
    if(['assets/48-warehouse-freshness-v23633.js','assets/82-triovist-group-dynamics-v236120.js'].includes(path))s.src+='&review=20261202-sales-ops';
    if(path==='assets/82-triovist-group-dynamics-v236120.js')s.src+='&beforeAfter=20261215&skuMovement=20261215-fact-only&groupsFrom1c=20261216';
    if(path==='assets/106-triovist-competitors-v236218.js')s.src+='&compatibility=20261215&marketAssortment=20261216&marketEvidence=20261217';
    if(path==='assets/39-office-manager-payments-only-v23624.js')s.src+='&priceCatalog=20261215';
    if(/^(?:assets\/13-triovist-seasonal-stock|assets\/61-triovist-task-month)/.test(path))s.src+='&crmReview=20261201';
    if(path==='assets/38-payment-registry-v23623.js')s.src+='&transportOM=20261217&registryRecovery=20261222';
    if(path==='assets/42-payment-registry-nav-root-v23627.js')s.src+='&registryRecovery=20261222';
    if(path==='assets/36-warehouse-control-v23620.js')s.src+='&overlimit=20261217c';
    if(merchandiseAssets.has(path))s.src+=path.startsWith('assets/74-')?'&workspace=20261201&kufarInventory=20261229-extension-status':'&workspace=20261201-2';
    if(/^assets\/(?:19-triovist-stock-upload|36-warehouse-control|37-warehouse-weekly|39-office-manager|48-warehouse-freshness|51-warehouse-compact|76-payment-executor)/.test(path))s.src+='&warehouseDemand=20261203-2';
    if(/^assets\/(?:36-warehouse-control|38-payment-registry|39-office-manager|61-triovist-task-month|74-markdown|75-service-manager|76-payment-executor|94-warehouse-receiving|95-warehouse-orders)\b/.test(path))s.src+='&actionCounts=20261214';
    s.async=false;
    s.setAttribute(attrName(marker),'1');
    s.onload=async()=>resolve(await waitGuard(guard,1400));
    s.onerror=()=>{console.warn('ROOT '+V+' module failed:',path);resolve(false)};
    document.head.appendChild(s);
  });
}
function load(path,marker,guard){
  if(loaded(guard))return Promise.resolve(true);
  if(flights.has(path))return flights.get(path);
  const selector='script['+attrName(marker)+']';
  const file=path.split('/').pop();
  const existing=document.querySelector(selector)||[...document.scripts].find(s=>String(s.src||'').includes('/'+file));
  const p=(async()=>{
    if(existing){
      const ok=await waitGuard(guard,250);
      if(ok)return true;
      // Existing legacy/failed script must not block the contract forever.
      // Load one fresh cache-busted copy and wait for its guard.
      return await inject(path,marker,guard);
    }
    return await inject(path,marker,guard);
  })();
  flights.set(path,p);
  return p.finally(()=>flights.delete(path));
}
async function serial(items){
  for(const x of items){
    const ok=await load(x.path,x.marker,x.guard);
    if(!ok&&!loaded(x.guard))throw new Error('Не загрузился модуль '+x.path);
  }
  return true;
}
function onceContract(key,fn){
  if(contractFlights.has(key))return contractFlights.get(key);
  const p=Promise.resolve().then(fn).finally(()=>contractFlights.delete(key));
  contractFlights.set(key,p);return p;
}

const CONTRACT={
  promotions:[
    {path:'assets/25-promotions-boss-substitute-v2363.js',marker:'perf-promo-flow-v23671',guard:'RESANTA_PROMOTIONS_BOSS_SUBSTITUTE_V2363'},
    {path:'assets/29-promotions-decision-ui-v2368.js',marker:'perf-promo-decision-v23671',guard:'RESANTA_PROMOTIONS_DECISION_UI_V2368'},
    {path:'assets/41-promotions-work-filter-v23626.js',marker:'perf-promo-work-v23671',guard:'RESANTA_PROMOTIONS_WORK_FILTER_V23626'},
    {path:'assets/45-promotions-budget-truth-v23630.js',marker:'perf-promo-budget-truth-v23671',guard:'RESANTA_PROMOTIONS_BUDGET_TRUTH_V23630'},
    {path:'assets/46-promotions-budget-dfs-override-v23631.js',marker:'perf-promo-budget-override-v23671',guard:'RESANTA_PROMOTIONS_BUDGET_DFS_OVERRIDE_V23631'},
    {path:'assets/47-promotions-budget-snapshot-v23632.js',marker:'perf-promo-budget-snapshot-v23671',guard:'RESANTA_PROMOTIONS_BUDGET_SNAPSHOT_V23632'},
    {path:'assets/63-promotions-management-v23654.js',marker:'perf-promo-management-v23671',guard:'RESANTA_PROMOTIONS_MANAGEMENT_V23654'},
    {path:'assets/65-promotions-close-v23656.js',marker:'perf-promo-close-v23671',guard:'RESANTA_PROMOTIONS_CLOSE_V23656'},
    {path:'assets/72-promotions-stable-render-v23671.js',marker:'perf-promo-stable-render-v23671',guard:'RESANTA_PROMOTIONS_STABLE_RENDER_V23671'}
  ],
  warehouseShell:[
    {path:'assets/36-warehouse-control-v23620.js',marker:'perf-warehouse-shell-v23671-overlimit20261217',guard:'RESANTA_WAREHOUSE_CONTROL_V23620'},
    {path:'assets/94-warehouse-receiving-v236154.js',marker:'perf-warehouse-receiving-v236154',guard:'RESANTA_WAREHOUSE_RECEIVING_V236154'},
    {path:'assets/95-warehouse-orders-v1.js',marker:'perf-warehouse-orders-v236177',guard:'RESANTA_WAREHOUSE_ORDERS_V1'}
  ],
  warehouse:[
    {path:'assets/37-warehouse-weekly-v23621.js',marker:'perf-warehouse-weekly-v23671',guard:'RESANTA_WAREHOUSE_WEEKLY_V23622'},
    {path:'assets/48-warehouse-freshness-v23633.js',marker:'perf-warehouse-fresh-v23671',guard:'RESANTA_WAREHOUSE_FRESHNESS_V23633'},
    {path:'assets/51-warehouse-compact-days-v23637.js',marker:'perf-warehouse-compact-v23671',guard:'RESANTA_WAREHOUSE_COMPACT_V23637'},
    {path:'assets/54-warehouse-stock-truth-v23641.js',marker:'perf-warehouse-stock-truth-v23671',guard:'RESANTA_WAREHOUSE_STOCK_TRUTH_V23641'},
    {path:'assets/55-warehouse-smart-excess-v23642.js',marker:'perf-warehouse-smart-v23671',guard:'RESANTA_WAREHOUSE_SMART_EXCESS_V23645'},
    {path:'assets/92-warehouse-inventory-v236139.js',marker:'perf-warehouse-inventory-v236139',guard:'RESANTA_WAREHOUSE_INVENTORY_V236139'}
  ]
};

async function ensurePromotionData(){
  if(typeof window.v2273EnsureFeature==='function')await window.v2273EnsureFeature('promotions');
  return true;
}
function promoOverlay(show,text){
  const root=document.getElementById('page-promotions');if(!root)return;
  let el=document.getElementById('promo-contract-loading-v23671');
  if(!show){el?.remove();return}
  if(!root.style.position)root.style.position='relative';
  if(!el){
    el=document.createElement('div');
    el.id='promo-contract-loading-v23671';
    el.style.cssText='position:absolute;inset:0;z-index:120;background:rgba(249,250,251,.992);display:flex;align-items:flex-start;justify-content:center;padding-top:34px;min-height:520px';
    el.innerHTML='<div class="card" style="width:min(620px,calc(100% - 32px));padding:22px;text-align:center"><div style="font-size:20px;font-weight:800;margin-bottom:7px">🎯 Акции</div><div id="promo-contract-loading-text-v23671" style="font-size:13px;color:var(--sub)">Загружаю актуальные акции…</div></div>';
    root.appendChild(el);
  }
  const t=document.getElementById('promo-contract-loading-text-v23671');if(t&&text)t.textContent=text;
}
let promotionsReady=false;
function promotionsGuardsReady(){return CONTRACT.promotions.every(x=>loaded(x.guard))}
async function loadPromotions(){
  return onceContract('promotions',async()=>{
    await Promise.all([ensurePromotionData(),serial(CONTRACT.promotions)]);
    // Substitution refresh is useful but must never block opening the page.
    Promise.resolve(window.crmPromotionSubstitutionsReadyV23671).catch(()=>{});
    promotionsReady=promotionsGuardsReady();
    return promotionsReady;
  });
}
async function ensurePromotionsReady(epoch){
  if(promotionsReady&&promotionsGuardsReady()){
    promoOverlay(false);
    return true;
  }
  promoOverlay(true,'Загружаю актуальные акции, бюджеты и продажи из 1С…');
  const ok=await loadPromotions();
  if(!ok)throw new Error('Не весь стек Акций загрузился');
  promotionsReady=promotionsGuardsReady();
  if(promotionsReady)promoOverlay(false);
  if(epoch!=null&&window.__crmNavEpoch!=null&&activePage()==='promotions'&&Number(epoch)!==Number(window.__crmNavEpoch))return true;
  return true;
}
window.crmPromotionsReadyV23671=()=>promotionsReady&&promotionsGuardsReady();
window.crmEnsurePromotionsReadyV23671=ensurePromotionsReady;
window.crmPromotionGateOverlayV23671=promoOverlay;

let warehousePickRoleFlight=null;
async function ensureWarehousePickerRole(){
 const p=profile(),email=String(p?.email||'').trim().toLowerCase(),r=String(p?.role||'').toLowerCase();
 if(!email||!['warehouse','warehouse_manager','storekeeper','inventory'].includes(r))return false;
 if(window.RESANTA_WAREHOUSE_PICKER_SESSION_V1?.email===email&&window.RESANTA_WAREHOUSE_PICKER_SESSION_V1?.role==='warehouse')return true;
 if(warehousePickRoleFlight)return warehousePickRoleFlight;
 warehousePickRoleFlight=(async()=>{
   try{
    const d=typeof db!=='undefined'?db:window.db;
    if(!d?.rpc)return false;
    const {data,error}=await d.rpc('warehouse_pick_role_v1');
    if(error||data!=='warehouse')return false;
    window.RESANTA_WAREHOUSE_PICKER_SESSION_V1=Object.freeze({role:'warehouse',email});
    return true;
   }catch(_){return false}
 })().finally(()=>warehousePickRoleFlight=null);
 return warehousePickRoleFlight;
}
async function loadWarehouseShell(){
 const normal=isBoss()||canWarehouseReceiving();
 const picker=!normal&&await ensureWarehousePickerRole();
 const stock=window.crmWarehouseDemandV1?.allowed('chekhov',profile());
 if(!normal&&!picker&&!stock)return false;
 const items=normal?CONTRACT.warehouseShell:CONTRACT.warehouseShell.filter(x=>
   x.path.startsWith('assets/36-warehouse-control-')||(picker&&x.path==='assets/95-warehouse-orders-v1.js'));
 return onceContract(normal?'warehouse-shell':picker?'warehouse-shell-picker':'warehouse-shell-stock',()=>serial(items));
}
async function loadWarehouse(){
  if(!isBoss())return false;
  return onceContract('warehouse',async()=>{
    await loadWarehouseShell();
    await serial(CONTRACT.warehouse);
    return true;
  });
}

window.crmLoadWarehouseStockUploadV1=()=>load('assets/19-triovist-stock-upload-truth-v23551.js',
  'perf-tri-upload-v23671','RESANTA_TRIOVIST_STOCK_UPLOAD_TRUTH_V23551');
window.crmLoadWarehouseShellV1=loadWarehouseShell;

async function loadTriovist(){
  await Promise.all([
    load('assets/11-triovist-ai-plans-v2348.js','perf-tri-ai-v23671','RESANTA_TRIOVIST_AI_PLANS_V2348'),
    load('assets/13-triovist-seasonal-stock-v2350.js','perf-tri-stock-v23671','RESANTA_TRIOVIST_SEASONAL_STOCK_V2350'),
    load('assets/32-triovist-v23611.js','perf-tri-root-v23671','RESANTA_TRIOVIST_SINGLE_V23611'),
    load('assets/61-triovist-task-month-safe-v23651.js','perf-tri-month-v23671','RESANTA_TRIOVIST_TASK_MONTH_SAFE_V23651'),
    load('assets/78-triovist-hide-recommendations-v23699.js','perf-tri-hide-recs-v23699','RESANTA_TRIOVIST_RECOMMENDATIONS_HIDDEN_V23699'),
    load('assets/80-triovist-21vek-control-v236107.js','perf-tri-21vek-control-v236107','RESANTA_TRIOVIST_21VEK_CONTROL_V236107'),
    load('assets/107-triovist-auth-export-v236221.js','perf-tri-21vek-export-v236326','RESANTA_TRIOVIST_AUTH_EXPORT_V236221'),
    load('assets/82-triovist-group-dynamics-v236120.js','perf-tri-groups-v236120','RESANTA_TRIOVIST_GROUP_DYNAMICS_V236120'),
    load('assets/106-triovist-competitors-v236218.js','perf-tri-competitors-v236384','RESANTA_TRIOVIST_COMPETITORS_V236218')
  ]);
  await window.crmLoadWarehouseStockUploadV1();
  await load('assets/20-triovist-partner-forecast-v2356.js','perf-tri-forecast-v23671','RESANTA_TRIOVIST_PARTNER_FORECAST_V2356');
}
async function loadVisitSafety(){
  await load('assets/18-visit-gps-truth-v2354.js','perf-visit-gps-truth-v23684','RESANTA_VISIT_GPS_TRUTH_V2354');
  await load('assets/43-visits-single-submit-v23628.js','perf-visit-single-submit-v23684','RESANTA_VISITS_SINGLE_SUBMIT_V23628');
  await load('assets/44-route-visit-evidence-v23629.js','perf-route-visit-evidence-v23684','RESANTA_ROUTE_VISIT_EVIDENCE_V23629');
  return true;
}
async function loadRoutes(){
  await Promise.all([
    Promise.all([
      load('assets/14-routes-yandex-ui-v2351.js','perf-routes-yandex-v23684','RESANTA_ROUTES_YANDEX_UI_V2351'),
      load('assets/15-routes-yandex-key-modal-v23511.js','perf-routes-key-v23684','RESANTA_YANDEX_KEY_MODAL_V23511'),
      load('assets/33-triovist-shell-guard-v23613.js','perf-route-tabs-v23684','RESANTA_ROUTE_MONTH_TABS_SYNC_V23635')
    ]),
    loadVisitSafety()
  ]);
  return true;
}
async function loadGps(){
  await Promise.all([
    load('assets/17-gps-reliability-v2353.js','perf-gps-reliability-v23684','RESANTA_GPS_RELIABILITY_V2353'),
    loadVisitSafety()
  ]);
  if(activePage()==='gps-control'){
    await load('assets/21-gps-control-performance-v2357.js','perf-gps-director-v23684','RESANTA_GPS_CONTROL_PERFORMANCE_V2357');
  }
  return true;
}
async function loadVisits(){
  await loadVisitSafety();
  await load('assets/35-visits-quality-mpp-v23615.js','perf-visits-quality-v23684','RESANTA_VISITS_QUALITY_MPP_V23615');
  return true;
}
function paymentEligible(){
  const p=profile(),r=String(p?.role||'').toLowerCase(),e=String(p?.email||'').toLowerCase();
  return r==='boss'||r==='office_manager'||r==='payment_executor'||e==='payushin_ar@resanta.ru'||e==='sidarovich_kn@resanta.ru'||e==='nesterov_py@resanta.ru'||(r==='manager'&&e==='krishtal_na@resanta.ru');
}
async function loadPaymentRegistry(){
  if(!paymentEligible())return false;
  const p=profile(),r=String(p?.role||'').toLowerCase();
  await load('assets/38-payment-registry-v23623.js','perf-payment-registry-v23671','RESANTA_PAYMENT_REGISTRY_V23623');
  if(r==='office_manager'||String(p?.access_scope||'').toLowerCase()==='payments_only'){
    await load('assets/39-office-manager-payments-only-v23624.js','perf-office-payments-v23671','RESANTA_OFFICE_MANAGER_PAYMENTS_ONLY_V23624');
    if(String(p?.email||'').trim().toLowerCase()==='vitebsk@resanta.ru')loadWarehouseShell().catch(e=>console.warn('ROOT '+V+' office warehouse',e));
  }
  if(r==='payment_executor'||String(p?.email||'').toLowerCase()==='nesterov_py@resanta.ru'){
    if(!await load('assets/76-payment-executor-only-v23692.js','perf-payment-executor-v23692','RESANTA_PAYMENT_EXECUTOR_ONLY_V23692'))return false;
    if(activePage()!=='payment-registry')await window.RESANTA_PAYMENT_EXECUTOR_ONLY_V23692?.start?.();
  }
  await load('assets/42-payment-registry-nav-root-v23627.js','perf-payment-nav-v23692','RESANTA_PAYMENT_REGISTRY_NAV_ROOT_V23627');
  return true;
}
function maybeLoadPaymentRegistry(){if(paymentEligible())loadPaymentRegistry().catch(e=>console.warn('ROOT '+V+' payment registry',e))}
function maybeLoadWarehouseShell(){
 const role=String(profile()?.role||'').toLowerCase();
 if(window.crmWarehouseDemandV1?.allowed('chekhov',profile())||isBoss()||canWarehouseReceiving()||['warehouse','warehouse_manager','storekeeper','inventory'].includes(role))
   loadWarehouseShell().catch(e=>console.warn('ROOT '+V+' warehouse shell',e));
}

async function loadForPage(page,epoch){
  checkFrontendVersion(false).catch(()=>{});
  const p=String(page||activePage()||'');
  try{
    if(p==='triovist')return await loadTriovist();
    if(p==='promotions')return await ensurePromotionsReady(epoch);
    if(p==='budgets')return await loadPromotions();
    if(p==='warehouse-control'){
      if(isBoss())await loadWarehouse();else await loadWarehouseShell();
      if(activePage()==='warehouse-control')await window.crmWarehouseControlV1?.open?.(false);
      return true;
    }
    if(p==='payment-registry')return await loadPaymentRegistry();
    if(p==='payments'||p==='debt')return await load('assets/12-finance-data-root-v2349.js','perf-finance-20261201','RESANTA_FINANCE_DATA_ROOT_V2349');
    if(p==='managers'){
      await load('assets/07-ai-manager-plans.js','perf-manager-ai-v23671','RESANTA_AI_MANAGER_PLANS_V2320');
      await load('assets/08-manager-gap-sources.js','perf-manager-gap-v23671','RESANTA_MANAGER_GAP_SOURCES_V2322');
      return await load('assets/10-manager-plans-root-v2330.js','perf-manager-plans-v23671','RESANTA_MANAGER_PLANS_ROOT_V2330');
    }
    if(p==='sales'){await load('assets/49-manager-sales-yoy-v23634.js','perf-manager-yoy-v23671','RESANTA_MANAGER_SALES_YOY_V23634');return await load('assets/118-sales-analytics-v236374.js','perf-sales-analytics-v236374','RESANTA_SALES_ANALYTICS_V236374');}
    if(p==='markdown'){
      const ok=await load('assets/74-markdown-v23687.js','perf-markdown-v23687','RESANTA_MARKDOWN_V23687');
      if(ok&&activePage()==='markdown')await window.crmMarkdownOpenV23687?.(false);
      return ok;
    }
    if(p==='visits')return await loadVisits();
    if(['routes-boss','my-routes','route'].includes(p))return await loadRoutes();
    if(p==='gps-control'){
      await loadGps();
      if(activePage()==='gps-control')setTimeout(()=>Promise.resolve(window.v19RenderGpsControl?.(false)).catch(e=>console.warn('ROOT '+V+' gps refresh',e)),0);
      return true;
    }
    if(p==='workday')return await loadGps();
  }catch(e){
    if(p==='promotions'){
      promoOverlay(true,'Ошибка загрузки модулей Акций. Повторите открытие раздела.');
      console.error('ROOT '+V+' promotions contract',e);
    }else console.warn('ROOT '+V+' lazy page '+p,e);
    return false;
  }
  return true;
}

const baseOpen=window.crmUltraPageOpenedV22734;
window.crmUltraPageOpenedV22734=function(page,epoch){
  const out=typeof baseOpen==='function'?baseOpen.apply(this,arguments):undefined;
  setTimeout(()=>loadForPage(page,epoch),0);
  return out;
};

const baseResponsiveOpen=window.crmResponsivePageOpenedV227325;
window.crmResponsivePageOpenedV227325=function(page,epoch){
  const p=String(page||'');
  if(p==='promotions'){
    if(promotionsReady&&promotionsGuardsReady())promoOverlay(false);
    else promoOverlay(true,'Загружаю актуальные акции, бюджеты и продажи из 1С…');
  }
  const out=typeof baseResponsiveOpen==='function'?baseResponsiveOpen.apply(this,arguments):undefined;
  setTimeout(()=>loadForPage(page,epoch),0);
  return out;
};

window.crmPerformanceLoadPageV23657=loadForPage;

/* currentProfile is assigned immediately before startApp(). Hook that exact lifecycle
 * so the boss-only warehouse shell cannot be lost because an auth event fired too early. */
try{
  const baseStartApp=window.startApp||(typeof startApp==='function'?startApp:null);
  if(typeof baseStartApp==='function'&&!baseStartApp.__moduleContractV23668){
    const wrappedStartApp=function(){
      setTimeout(maybeLoadWarehouseShell,0);
      [600,1500,3200,5800].forEach(ms=>setTimeout(maybeLoadWarehouseShell,ms));
      setTimeout(maybeLoadPaymentRegistry,0);
      return baseStartApp.apply(this,arguments);
    };
    wrappedStartApp.__moduleContractV23668=true;
    window.startApp=wrappedStartApp;try{startApp=wrappedStartApp}catch(_){}
  }
}catch(e){console.warn('ROOT '+V+' startApp hook',e)}

window.crmModuleContractCheckV23671=function(){
  return {
    version:'v'+V,
    promotions:Object.fromEntries(CONTRACT.promotions.map(x=>[x.guard,loaded(x.guard)])),
    warehouseShell:Object.fromEntries(CONTRACT.warehouseShell.map(x=>[x.guard,loaded(x.guard)])),
    warehouse:Object.fromEntries(CONTRACT.warehouse.map(x=>[x.guard,loaded(x.guard)])),
    warehouseNav:!!document.getElementById('nav-warehouse-control'),
    activePage:activePage()
  };
};

let lastFrontendVersionCheck=0,frontendReloading=false;
async function checkFrontendVersion(force=false){
  if(frontendReloading)return false;
  const now=Date.now();
  if(!force&&now-lastFrontendVersionCheck<60000)return false;
  lastFrontendVersionCheck=now;
  try{
    const r=await fetch('./data/app-version.json?ts='+now,{cache:'no-store'});
    if(!r.ok)return false;
    const j=await r.json(),remote=String(j?.version||'').replace(/^v/,'');
    if(remote&&remote!==FRONTEND_VERSION){
      const reloadKey='crm_frontend_reload_target_v236119';
      let attempted='';
      try{attempted=sessionStorage.getItem(reloadKey)||''}catch(_){}
      if(attempted===remote){
        console.warn('CRM version mismatch persisted after one reload:',{loaded:FRONTEND_VERSION,remote});
        const b=document.getElementById('crm-update-banner');
        if(b)b.classList.remove('show');
        return false;
      }
      try{sessionStorage.setItem(reloadKey,remote)}catch(_){}
      frontendReloading=true;
      const b=document.getElementById('crm-update-banner');
      if(b){b.textContent='CRM обновлена. Загружаем новую версию…';b.classList.add('show')}
      setTimeout(()=>location.reload(),250);
      return true;
    }
    try{sessionStorage.removeItem('crm_frontend_reload_target_v236119')}catch(_){}
  }catch(_){}
  return false;
}
window.crmCheckFrontendVersionV236103=checkFrontendVersion;
window.addEventListener('focus',()=>checkFrontendVersion(false),{passive:true});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkFrontendVersion(false)},{passive:true});

function boot(){
  // Login safety is global by nature and tiny; everything business-related stays page-scoped.
  setTimeout(()=>load('assets/40-login-safety-v23625.js','perf-login-safety-v23684','RESANTA_LOGIN_SAFETY_V23625').catch(()=>{}),0);
  setTimeout(()=>loadForPage(activePage(),window.__crmNavEpoch),0);
  setTimeout(maybeLoadPaymentRegistry,120);
  setTimeout(maybeLoadWarehouseShell,180);
  // Profile may resolve after the auth event; bounded checks avoid a permanently hidden Office Manager warehouse nav.
  [850,1900,3800,6500].forEach(ms=>setTimeout(maybeLoadWarehouseShell,ms));
  try{
    const d=typeof db!=='undefined'?db:window.db;
    d?.auth?.onAuthStateChange?.(()=>{
      setTimeout(maybeLoadPaymentRegistry,0);
      setTimeout(maybeLoadWarehouseShell,0);
    });
  }catch(_){}
}
window.addEventListener('pageshow',()=>{
  setTimeout(maybeLoadPaymentRegistry,0);
  setTimeout(maybeLoadWarehouseShell,0);
},{passive:true});

if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();

window.RESANTA_PERFORMANCE_ROOT_V23657=Object.freeze({
  version:'v'+V,
  explicitModuleContracts:true,
  promotionsStack:['25','29','41','45','46','47','63','65','72'],
  promotionsDataBeforeFinalRender:true,promotionsSingleFinalRender:true,promotionsBoundedModuleWait:true,promotionsDuplicatePaintGuard:true,
  warehouseShell:'36',
  warehouseStack:['37','48','51','54','55'],
  warehouseIndependentOfGps:true,
  pageScopedModules:true,
  markdownPageScoped:true,markdownNoGlobalPrefetch:true,
  gpsModulesPageScoped:true,
  visitsSafetyExplicit:true,
  deprecatedGpsCascadeDisabled:true,
  paymentRegistryLazy:true,
  officeManagerPaymentsOnly:true,
  noPolling:true,
  noMutationObserver:true,
  noBusinessDataWrites:true,
  loginSafetyExplicit:true
});
})();
