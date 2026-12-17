/* RESANTA CRM v23.6.200 · SAFE LAZY BUSINESS UPGRADES LOADER */
(function(){
'use strict';
if(window.RESANTA_SAFE_UPGRADES_LOADER_V236200)return;
const V='23.7.9-uni205',flights=new Map();
function active(id){const name=String(id||'').replace(/^page-/,'');return !!document.getElementById(id)?.classList.contains('active')||String(document.getElementById('app')?.dataset?.activePage||'')===name}
function load(path,guard){
 if(window[guard])return Promise.resolve(true);
 if(flights.has(path))return flights.get(path);
 const p=new Promise(resolve=>{
   const s=document.createElement('script');
   // Version refreshed sections independently so unrelated CRM assets retain their cache.
   const v=path.startsWith('assets/268-stands360-uniai-unix-v2.js')?'20261112-stands360-feedback-v3':path==='assets/106-triovist-competitors-v236218.js'?'20261214-market-search-order':path==='assets/176-triovist-parser-uniai-unix-v1.js'?'20261123-parser-order1':path==='assets/82-triovist-group-dynamics-v236120.js'?'20261123-groups-sticky&review=20261202-sales-ops':path==='assets/104-safe-triovist-v236200.js'?'20261123-bonus-controls':path==='assets/80-triovist-21vek-control-v236107.js'?'20261215-mrc-card-recheck3':V;
   const separator=path.includes('?')?'&':'?';
   s.src='./'+path+separator+'v='+v;
   if(path.startsWith('assets/110-markdown-service-sales')||path.startsWith('assets/117-promotions-approval-sync'))s.src+='&actionCounts=20261214';
   if(path==='assets/82-triovist-group-dynamics-v236120.js')s.src+='&beforeAfter=20261215&skuMovement=20261215-fact-only&groupsFrom1c=20261216';
   if(path==='assets/106-triovist-competitors-v236218.js')s.src+='&compatibility=20261215&marketAssortment=20261216&marketEvidence=20261217';
   if(/^(?:assets\/(?:83-promotions|114-promotions|119-promotions|115-stands|268-stands))/.test(path))s.src+='&branchReview=20261201';
   if(/^(?:assets\/130-route-month-ai-audit|assets\/132-route-ai-action)/.test(path))s.src+='&crmReview=20261201-followup';
   s.async=true;
   s.onload=()=>resolve(!!window[guard]);
   s.onerror=()=>{console.warn('SAFE '+V+' module failed',path);resolve(false)};
   document.head.appendChild(s);
 }).finally(()=>flights.delete(path));
 flights.set(path,p);return p;
}
function loadMarkdownService(){return load('assets/110-markdown-service-sales-v236233.js','RESANTA_MARKDOWN_SERVICE_SALES_V236233');}
function loadRouteAudit(){return load('assets/130-route-month-ai-audit-v1.js','RESANTA_ROUTE_MONTH_AI_AUDIT_V1');}
function loadStands(){return load('assets/268-stands360-uniai-unix-v2.js?standsMoney=20261201&archive=20261217-director-workflow','RESANTA_STANDS_360_V1');}
window.crmOpenStandDetail=async id=>{
 if(!await loadStands())throw Error('Не удалось загрузить карточку стенда');
 await window.RESANTA_STANDS_360_V1.openDetail(id);
};
window.crmOpenStandVisitPhoto=async id=>{
 if(!await loadStands())throw Error('Не удалось загрузить карточку стенда');
 return window.RESANTA_STANDS_360_V1.openVisitPhoto(id);
};
function route(){
 try{
   if(active('page-debt')){load('assets/102-safe-vip-pdz-v236200.js','RESANTA_SAFE_VIP_PDZ_V236200');load('assets/113-pdz-control-v236275.js','RESANTA_PDZ_CONTROL_V236277');}
   if(active('page-promotions'))load('assets/83-promotions-mo2-selector-v236123.js','RESANTA_PROMOTIONS_MO2_SELECTOR_V236123').then(()=>load('assets/114-promotions-ai-precheck-v236373.js','RESANTA_PROMOTIONS_AI_PRECHECK_V236373')).then(()=>load('assets/117-promotions-approval-sync-v236373.js','RESANTA_PROMOTIONS_APPROVAL_SYNC_V236373')).then(()=>load('assets/119-promotions-quantity-cycle-v236375.js','RESANTA_PROMOTIONS_QUANTITY_CYCLE_V236375'));
   if(active('page-stands')){
    load('assets/115-stands-v236367.js?v=20261112-stand360-v3&standsMoney=20261201','RESANTA_STANDS_V236367');
    loadStands();
   }
   if(active('page-triovist')){load('assets/80-triovist-21vek-control-v236107.js','RESANTA_TRIOVIST_21VEK_CONTROL_V236403');load('assets/104-safe-triovist-v236200.js','RESANTA_SAFE_TRIOVIST_V236200');load('assets/106-triovist-competitors-v236218.js','RESANTA_TRIOVIST_COMPETITORS_V236218');load('assets/107-triovist-auth-export-v236221.js','RESANTA_TRIOVIST_AUTH_EXPORT_V236221');load('assets/108-triovist-plan-server-v236231.js','RESANTA_TRIOVIST_PLAN_SERVER_V236231');load('assets/109-triovist-task-target-v236232.js','RESANTA_TRIOVIST_TASK_TARGET_EDITOR_V236232');load('assets/111-triovist-db-queue-v236251.js','RESANTA_TRIOVIST_DB_QUEUE_V236251');load('assets/116-triovist-own-positions-v236351.js','RESANTA_TRIOVIST_OWN_POSITIONS_V236351');if(document.querySelector('#tr14-shell [data-tr14="parser"].on'))load('assets/176-triovist-parser-uniai-unix-v1.js','RESANTA_TRIOVIST_OWN_HOURLY_V1');}
   if(active('page-routes-boss')){load('assets/131-route-boss-toolbar-v1.js','RESANTA_ROUTE_BOSS_TOOLBAR_V1');loadRouteAudit();}
   if(active('page-gps-control'))load('assets/133-gps-unused-time-v1.js','RESANTA_GPS_UNUSED_TIME_V1');
   if(active('page-markdown'))loadMarkdownService();
 }catch(e){console.warn('SAFE '+V+' route',e)}
}
function boot(){
 document.addEventListener('click',e=>{
   if(e.target.closest?.('.nav-item,.bn-item,[data-page],#tr14-shell [data-tr14]'))setTimeout(route,140);
 },true);
 window.addEventListener('hashchange',()=>setTimeout(route,80));
 route();
}
if(document.readyState==='complete')setTimeout(boot,0);else window.addEventListener('load',boot,{once:true});
window.RESANTA_SAFE_UPGRADES_LOADER_V236200=Object.freeze({version:V,lazy:true,noPolling:true,loadRouteAudit,loadMarkdownService});
})();
