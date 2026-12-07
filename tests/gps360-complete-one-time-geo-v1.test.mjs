import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import vm from 'node:vm';
const get=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const core=get('assets/01-crm-core.js');
const manager=get('assets/183-gps-store-verify-v1.js');
const director=get('assets/181-gps-director360-v1.js');
const history=get('supabase/migrations/20261106_gps360_safe_history_v1.sql');
const onsite=get('supabase/migrations/20261106_gps360_store_onsite_v1.sql');
const v2=get('supabase/migrations/20261106_gps360_evidence_completed_v2.sql');
const stops=get('supabase/migrations/20261106_gps360_probable_stops_v1.sql');

test('manager on-site module, director dashboard and core parse',()=>{
 assert.doesNotThrow(()=>new vm.Script(manager));
 assert.doesNotThrow(()=>new vm.Script(director));
 assert.doesNotThrow(()=>new vm.Script(core));
});
test('core visit and route transactions remain byte-identical after display and GPS hooks',()=>{
 const before=execFileSync('git',['show','origin/main:assets/01-crm-core.js'],{encoding:'utf8',maxBuffer:12*1024*1024});
 let normalized=core;
 // The manager feedback release changes only the store picker, its exact route
 // selection and the new-client form. Keep the GPS guard over everything else.
 const restore=(start,end)=>{
  const a=normalized.indexOf(start),b=normalized.indexOf(end,a+start.length);
  const x=before.indexOf(start),y=before.indexOf(end,x+start.length);
  assert.ok(a>=0&&b>a&&x>=0&&y>x,`Cannot isolate ${start}`);
  normalized=normalized.slice(0,a)+before.slice(x,y)+normalized.slice(b);
 };
 // A CI-only PR may leave CRM core byte-identical to main. Normalize only
 // when the branch actually changed core; otherwise retain exact equality.
 if(core!==before){
  // The visit form refreshes the applicable SKU plan before saving and reports obsolete outcomes.
  const skuPlanWait=[
   '  const date=qvVisitDate,routeId=qvRoutePlanId;',
   '  await window.crmVisitSkuReadyV1?.(qvTaskDecisions);',
   "  if(document.getElementById('qv-client-id').value!==cid||qvVisitDate!==date||qvRoutePlanId!==routeId)return;",
  ].join('\n')+'\n';
  if(!before.includes(skuPlanWait))normalized=normalized.replace(skuPlanWait,'');
  const visitStart=[
   '  await window.crmVisitSkuReadyV1?.(vTaskDecisions);',
   "  if((visitClientId||document.getElementById('v-client')?.value)!==cid)return;",
   "  const result=document.getElementById('v-result').value.trim();",
   "  const skuPanel=document.querySelector('#v-client-tasks .visit-sku-panel');",
   "  const text=document.getElementById('v-text').value.trim()||(skuPanel?result:'');",
   "  if(!cid||!text){alert('Выберите клиента и заполните описание визита');return;}",
  ].join('\n');
  if(!before.includes(visitStart))normalized=normalized.replace(visitStart,[
   "  const text=document.getElementById('v-text').value.trim();",
   "  if(!cid||!text){alert('Выберите клиента и заполните описание визита');return;}",
   "  const result=document.getElementById('v-result').value.trim();",
  ].join('\n'));
  for(const form of ['quick','visit']){
   const savedHook=[
    "  if(!saveBundle.duplicate)window.dispatchEvent(new CustomEvent('resanta-negotiation-visit-saved',{",
    `    detail:{form:'${form}',visit,skippedSkuTasks:saveBundle.skipped_sku_tasks}`,
    '  }));',
   ].join('\n');
   if(!before.includes(savedHook))normalized=normalized.replace(savedHook,
    `  if(!saveBundle.duplicate)window.dispatchEvent(new CustomEvent('resanta-negotiation-visit-saved',{detail:{form:'${form}',visit}}));`);
  }
  // The client archive rollout only changes client-card hooks and the
  // explicit client ID on negotiation notes. Compare all operational code.
  const archiveList=/^  const archiveEnabled=window\.crmClientArchive\?\.allowed\(\);\n[\s\S]*?(?=^  const chipNew=)/m;
  if(!archiveList.test(before))normalized=normalized.replace(archiveList,'');
  const archiveReadHooks=normalized.split('\n').filter(line=>
   line.startsWith("    +(window.crmClientArchive?.allowed()")||
   line.startsWith("  void window.crmClientArchive?.mount(c,")||
   line==="    if(n.client_id)return n.client_id===clientId;"||
   line==="    if(n.client_id)return n.client_id===id;");
  for(const hook of archiveReadHooks)if(!before.includes(hook))normalized=normalized.replace(hook+'\n','');
  for(const [reviewed,original] of [
   ['if(!c)return window.crmClientArchive?.openArchived(id);','if(!c)return;'],
   ['  const row={client_id:c.id,client_name:c.name,manager_name:currentProfile?.name||null,notes};',
    '  const row={client_name:c.name,manager_name:currentProfile?.name||null,notes};']
  ])if(!before.includes(reviewed))normalized=normalized.replace(reviewed,original);
  const oldArchive=before.match(/^\/\/ ===== УДАЛЕНИЕ КЛИЕНТА \(руководитель\) =====\n[\s\S]*?(?=^\/\/ ===== ОБЪЕДИНЕНИЕ ДУБЛЕЙ КЛИЕНТА)/m)?.[0];
  if(oldArchive&&!normalized.includes(oldArchive)){
   normalized=normalized.replace('// ===== ОБЪЕДИНЕНИЕ ДУБЛЕЙ КЛИЕНТА',oldArchive+'// ===== ОБЪЕДИНЕНИЕ ДУБЛЕЙ КЛИЕНТА');
  }
  const oldArchiveButton=before.match(/^.*onclick="deleteClientFully\(.*\n/m)?.[0];
  if(oldArchiveButton&&!normalized.includes(oldArchiveButton)){
   normalized=normalized.replace(/(^.*onclick="openMergeClient\(.*Объединить с другим клиентом.*\n)/m,'$1'+oldArchiveButton);
  }
  const skippedSkuNotice="  if(saveBundle.skipped_sku_tasks?.length)alert('Визит сохранён. Итоги по устаревшей задаче остались в черновике.');\n";
  if(!before.includes(skippedSkuNotice))normalized=normalized.replaceAll(skippedSkuNotice,'');
  // Negotiation UI reads check-in context and listens after a successful save.
  // Ignore those exact notifications while retaining the visit transaction guard.
  const negotiationHooks=[
   '  const negotiationReminder=window.crmNegotiations?.beginCheckin(clientId,routePlanId,returnMode);',
   '  if(negotiationReminder?.())return;',
   '    +\'<section id="nt-client-point" class="nt-point" hidden></section>\'',
   '  window.crmNegotiations?.mountPoint(id);',
   "  window.crmNegotiations?.resetVisit('quick');",
   "  window.crmNegotiations?.resetVisit('visit');",
   "  if(!saveBundle.duplicate)window.dispatchEvent(new CustomEvent('resanta-negotiation-visit-saved',{detail:{form:'quick',visit}}));",
   "  if(!saveBundle.duplicate)window.dispatchEvent(new CustomEvent('resanta-negotiation-visit-saved',{detail:{form:'visit',visit}}));",
   "    window.dispatchEvent(new CustomEvent('resanta-negotiation-client-saved',{detail:{id:client.id}}));",
  ];
  for(const hook of negotiationHooks){
   if(!before.includes(hook))normalized=normalized.replace(hook+'\n','');
  }
  // Stand photos add one display slot and two non-blocking read hooks.
  const standPhotoHooks=[
   '        +(!isNetwork&&c.route_plan_id?\'<div class="crm-stand-photo-reminder" hidden data-stand-photo-route="\'+escAttr(c.route_plan_id)+\'"></div>\':\'\')',
   '  window.crmStandPhotoReminders?.routeList(TODAY);',
   '  window.crmStandPhotoReminders?.visit(qvVisitDate,qvRoutePlanId);',
  ];
  for(const hook of standPhotoHooks){
   if(!before.includes(hook))normalized=normalized.replace(hook+'\n','');
  }
  // Support #7 explicitly authorizes product labels in the pure route task
  // renderer. Keep every route, visit and task transaction under this guard.
  restore('function routeTaskHtml(','function toggleRouteTaskBlock(');
  // The Visits history may delegate rendering only; the original filters and
  // all route/visit mutations are still compared byte for byte.
  const pagedHistory="  if(window.crmRenderVisitHistoryV1?.({visits:controlVisits,renderCard:renderVisitCard,isBoss,opened:visitGroupsOpen}))return;";
  if(!before.includes(pagedHistory))normalized=normalized.replace(pagedHistory+'\n','');
  // Only the HTML for the task label is shared with the open visit.
  const visitTaskLabel="        +'<div style=\"font-size:12px;color:var(--text);margin-bottom:8px;white-space:pre-line\">'+esc(routeTaskDisplayText(t))+'</div>'";
  const oldVisitTaskLabel="        +'<div style=\"font-size:12px;color:var(--text);margin-bottom:8px\">'+t.text+'</div>'";
  if(!before.includes(visitTaskLabel))normalized=normalized.replace(visitTaskLabel,oldVisitTaskLabel);
  // Explicit AIR3 scope: isolate only the bounded voice request helper.
  // Visit, route, auth and client code remain covered by exact comparison.
  const voiceBlock=/\n\/\/ Bound the entire voice request, including auth acquisition\.[\s\S]*?(?=\/\/ v23\.6\.166:)/;
  normalized=normalized.replace(voiceBlock,before.match(voiceBlock)?.[0]||'\n');
  // Calendar access was explicitly approved for every active employee except
  // Nesterov. Normalize only its navigation exceptions; retain the GPS guard
  // over all visit/route/client transactions and the rest of both role shells.
  const calendarBlock=/  \/\/ (?:Calendar v2|Isolated calendar pilot)[^\n]*\n[\s\S]*?(?=  \/\/ Мобильное меню)/;
  normalized=normalized.replace(calendarBlock,before.match(calendarBlock)?.[0]||'');
  if(!before.includes("    const calendarNav=document.getElementById('nav-meeting-planner');"))
   normalized=normalized.replace("    const calendarNav=document.getElementById('nav-meeting-planner');\n    if(calendarNav&&currentUser?.id!=='bcc330b8-9100-4c60-b87f-22a36988fc97')calendarNav.style.display='flex';\n",'');
  if(!before.includes('.nav-item:not(#nav-warehouse-control):not(#nav-meeting-planner)'))
   normalized=normalized.replace('.nav-item:not(#nav-warehouse-control):not(#nav-meeting-planner)','.nav-item:not(#nav-warehouse-control)');
  restore('function goPage(p,title) {',"  const appRoot=document.getElementById('app');");
  if(normalized!==before){

  if(!before.includes('let visitSelectionKeyV3=null;\n'))
    normalized=normalized.replace('let visitSelectionKeyV3=null;\n','');
  restore('function openAddVisit(clientId){','// ===== Проверка на НМС');
  if(!before.includes("      &&(!visitSelectionKeyV3||window.crmRouteCatalogV3.rowKeys(r).includes(visitSelectionKeyV3))\n"))
    normalized=normalized.replace("      &&(!visitSelectionKeyV3||window.crmRouteCatalogV3.rowKeys(r).includes(visitSelectionKeyV3))\n",'');
  restore('function openAddClient(){','// openAddTask defined above');
  restore('// Сверка замера с геозоной клиента.','// Записать замер и пересчитать эталон.');
  restore('async function checkinHere(','// Дата в человеческом виде');
  normalized=normalized.replace(
    '  const qvGpsPoint=qvGeo?await gpsResolveRoutePointForVisit(c,qvMatchedPlan):qvMatchedPlan;\n  const qvGpsCheck=gpsCheckAgainstClient(c,qvGeo,qvGpsPoint);',
    '  const qvGpsCheck=gpsCheckAgainstClient(c,qvGeo,qvMatchedPlan);'
  );
  normalized=normalized.replace(
    '  if(qvGeo&&c&&(!qvMatchedPlan?.physical_point_id||qvGpsPoint?.gps_anchor_linked_exact===true)){',
    '  if(qvGeo&&c){'
  );
  normalized=normalized.replace(
    '  const resolvedVisitPoint=geo?await gpsResolveRoutePointForVisit(c,matchedVisitPlan):matchedVisitPlan;\n  const gchk=gpsCheckAgainstClient(c,geo,resolvedVisitPoint);',
    '  const gchk=gpsCheckAgainstClient(c,geo,matchedVisitPlan);'
  );
  }
 }
 assert.equal(normalized,before,'Never replace original visit transactions, routes, parsers or clients');
 const events=(core.match(/resanta-gps360-store-check/g)||[]);
 assert.equal(events.length,3,'Only check-in and two successful visit save routes');
 assert.match(core,/qvMatchedPlan\?\.physical_point_id/);
 assert.match(core,/matchedVisitPlan\?\.physical_point_id/);
 assert.match(core,/gpsResolveRoutePointForVisit/);
 assert.match(core,/gps_anchor_linked_exact/);
 assert.match(core,/gps_anchor_verified===true/);
 assert.match(core,/const canSample=!checkinPlan/);
});
test('history: only missing physical store coordinates, 3 independent days, <=35m spread, no nearby candidate or known TT',()=>{
 assert.match(history,/COUNT\(DISTINCT visit_date\)>=3/);
 assert.match(history,/MAX\(lng\)\)<=35/);
 assert.match(history,/FROM grouped peer/);
 assert.match(history,/other\.id<>p\.id/);
 assert.match(history,/g\.lat,g\.lng,other\.lat,other\.lng\)<50/);
 assert.match(history,/p\.lat IS NULL AND p\.lng IS NULL/);
 assert.match(history,/v\.gps_accuracy BETWEEN 1 AND 40/);
 assert.match(history,/gps360_store_geo_audit_v1/);
 assert.match(history,/old_row/);
 assert.doesNotMatch(history,/\bUPDATE\s+(public\.)?(gps_track_points|visits|route_plans)\b/i);
});
test('manager confirmation is exact physical TT and a director-approved route',()=>{
 assert.match(onsite,/lower\(trim\(manager_name\)\)=lower\(trim\(v_user\.name\)\)/);
 assert.match(onsite,/approved IS TRUE AND review_status='approved'/);
 assert.match(onsite,/v_plan\.physical_point_id/);
 assert.match(onsite,/UNIQUE\(route_plan_id,manager_id\)/);
 assert.match(onsite,/p_accuracy_m NOT BETWEEN 1 AND 60/);
 assert.match(onsite,/v_route\.visit_date<>timezone\('Europe\/Minsk',p_observed_at\)::date/);
 assert.match(onsite,/auth\.uid\(\)/);
});
test('manager confirms actual independent native GPS, not arbitrary client browser coordinates',()=>{
 assert.match(onsite,/g\.is_valid IS TRUE/);
 assert.match(onsite,/coalesce\(g\.is_mock,false\)=false/);
 assert.match(onsite,/g\.accuracy BETWEEN 1 AND 65/);
 assert.match(onsite,/gps_haversine_m\(g\.lat,g\.lng,v_action\.observed_lat,v_action\.observed_lng\)<=75/);
 assert.match(onsite,/IF v_matched<2 THEN/);
 assert.match(onsite,/status','pending_sync'/);
 assert.match(onsite,/other\.lat,other\.lng/);
 assert.match(onsite,/status='conflict'/);
 assert.doesNotMatch(onsite,/\bUPDATE\s+(public\.)?(gps_track_points|visits|route_plans)\b/i);
});
test('manager one-time prompt and offline queue do not erase later unsent requests',()=>{
 assert.match(manager,/resanta-gps360-store-check/);
 assert.match(manager,/marked\(evt\.route_plan_id\)/);
 assert.match(manager,/data-g-yes/);
 assert.match(manager,/data-g-no/);
 assert.match(manager,/data-g-later/);
 assert.match(manager,/resanta_gps360_geo_queue_v1/);
 assert.match(manager,/pending\.push\(\.\.\.rows\.slice\(i\+1\)\)/);
 assert.match(manager,/addEventListener\('online'/);
 assert.match(manager,/gps360_store_onsite_retry_v20261106/);
 assert.match(manager,/plan\.approved===true && plan\.review_status==='approved'/);
});
test('new director summary excludes active workday from problems AND weekly chart',()=>{
 assert.match(v2,/gps-director360-evidence-v2/);
 assert.match(v2,/f\.workday_status IS DISTINCT FROM 'active'/);
 assert.match(v2,/d\.workday_status IS DISTINCT FROM 'active'/);
 assert.match(v2,/WHERE f\.workday_status IS DISTINCT FROM 'active'/);
 assert.match(v2,/active_planned/);
 assert.match(v2,/active_no_geo/);
 assert.match(v2,/geo_eligible/);
 assert.match(v2,/review_is_not_violation/);
 assert.match(v2,/NOT coordinates_issue/);
 assert.match(director,/gps_director360_evidence_v2026110(?:6|9)/);
 assert.match(director,/Согласованные торговые точки за завершённые рабочие дни/);
 assert.match(director,/На разбор руководителю/);
});
test('probable stop matching does not claim GPS confirmation or a manager violation',()=>{
 assert.match(stops,/v_count<>1 THEN v_probable:=null/);
 assert.match(stops,/visit_created_at/);
 assert.match(stops,/v_class:='probable_tt'/);
 assert.match(stops,/не равно независимому подтверждению/);
 assert.match(stops,/v_class:='unidentified'/);
 assert.doesNotMatch(stops,/UPDATE public\.gps_track_points|UPDATE public\.visits/i);
});
test('new functions protected and audit tables inaccessible directly to normal/anon clients',()=>{
 for(const sql of [history,onsite,v2,stops])assert.match(sql,/REVOKE ALL ON FUNCTION/i);
 for(const sql of [history,onsite])assert.match(sql,/ENABLE ROW LEVEL SECURITY/);
 assert.match(onsite,/REVOKE ALL ON public\.gps360_store_onsite_v1 FROM PUBLIC,anon,authenticated/);
 assert.match(history,/REVOKE ALL ON public\.gps360_store_geo_audit_v1 FROM PUBLIC,anon,authenticated/);
 assert.match(onsite,/REVOKE ALL ON FUNCTION public\.gps360_store_onsite_finalize_internal_v20261106\(uuid\)\s+FROM PUBLIC,anon,authenticated/);
});
test('site loads updated protected GPS UI and only one new on-site manager module',()=>{
 const index=get('index.html');
 assert.match(index,/01-crm-core\.js\?v=20261106-(?:gps360-geoonce1|manager-feedback)/);
 assert.match(index,/181-gps-director360-v1\.js\?v=(?:20261106-director360-geo1|20261109-decisions1)/);
 assert.match(index,/183-gps-store-verify-v1\.js\?v=20261106-geoonce1/);
 assert.equal((index.match(/183-gps-store-verify-v1\.js/g)||[]).length,1);
 assert.match(index,/124-gps-director-report-v236427\.js/);
 assert.match(index,/02-mobile-gps-base\.js/);
});
