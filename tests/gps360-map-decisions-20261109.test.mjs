import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const file=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const gps=file('assets/181-gps-director360-v1.js');
const details=file('assets/127-gps-director-case-review-v236440.js');
const brief=file('assets/124-gps-director-report-v236427.js');
const order=file('assets/26-gps-visit-order-v2364.js');
const viewer=file('assets/gps-viewer-v2360.html');
const track=file('assets/316-gps-track-display-v1.js');
const map=file('assets/197-gps-map-unified-v1.js');
const migration=file('supabase/migrations/20261109_gps360_director_decisions_recheck_v1.sql');
const index=file('index.html');
test('all changed scripts and viewer inline application compile',()=>{
 for(const src of [gps,details,brief,order,map])assert.doesNotThrow(()=>new vm.Script(src));
 const scripts=[...viewer.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(x=>x[1]).filter(x=>x.trim());
 assert.ok(scripts.length>=1);
 for(const src of scripts)assert.doesNotThrow(()=>new vm.Script(src));
});
test('map focus never returns silently when unavailable, caller passes workday and stop/plan',()=>{
 assert.match(map,/function open\(workday,opts=/);
 assert.match(map,/window\.alert/);
 assert.match(map,/window\.confirm/);
 assert.match(map,/gps-viewer-v2360\.html/);
 assert.match(order,/pendingFocus=Number\(no\)/);
 assert.match(order,/setTimeout\(\(\)=>window\.focusVisitV2364/);
 assert.match(order,/GPS-событие не найдено/);
 assert.match(gps,/data-g360-map-seq/);
 assert.match(gps,/crmGpsOpenFocusV20261109/);
 assert.match(details,/crmGpsOpenFocusV20261109/);
});
test('a 100 km GPS jump or long gap cannot become a direct blue line',()=>{
 const window={};
 vm.runInNewContext(track,{window});
 const points=[
  {lat:52,lng:30,t:'2026-11-04T10:00:00Z',accuracy:10,valid:true},
  {lat:52.0001,lng:30.0001,t:'2026-11-04T10:00:10Z',accuracy:10,valid:true},
  {lat:53,lng:31,t:'2026-11-04T10:00:20Z',accuracy:10,valid:true},
  {lat:53.0001,lng:31.0001,t:'2026-11-04T10:00:30Z',accuracy:10,valid:true},
  {lat:53.0102,lng:31.0102,t:'2026-11-04T10:03:00Z',accuracy:10,valid:true},
  {lat:53.0003,lng:31.0003,t:'2026-11-04T10:03:12Z',accuracy:10,is_mock:true},
 ];
 const coords=window.crmGpsTrackDisplayV1.segments({route_points:[],display_route_points:points});
 assert.equal(coords.breaks,2);
 assert.equal(coords.segments.length,2);
 assert.equal(coords.valid.length,5);
 assert.equal(coords.gaps.length,1);
 assert.equal(coords.skipped,1);
 const scoped={};
 vm.runInNewContext(file('assets/territory/day-trace.js'),{window:scoped});
 const measured=scoped.crmDayTrace.observations(points);
 assert.deepEqual(Array.from(measured.runs,r=>r.length),[2,2,1]);
 assert.equal(measured.points.length,5);
 assert.match(file('assets/territory/day-map.js'),/for\(const run of observed\.runs\)/);
 assert.match(file('assets/gps-viewer-osm-v23616.html'),/for\(const line of clean\.segments\)/);
});
test('an accepted GPS report is displayed explicitly without adding independently confirmed visits',()=>{
 const window={};
 vm.runInNewContext(track,{window});
 const view=window.crmGpsTrackDisplayV1.reportNear({state:'report_nearby',report_distance_to_tt:491});
 assert.match(view.note,/491 м/);
 assert.doesNotMatch(view.title,/GPS подтверждён/);
 assert.equal(window.crmGpsTrackDisplayV1.reportNear({state:'report_no_gps',report_distance_to_tt:501}),null);
 assert.doesNotMatch(order,/const visited=.*report_nearby/);
});
test('original GPS, manager visit and director decision remain independent',()=>{
 assert.match(migration,/gps_director_case_recheck_v20261109/);
 assert.match(migration,/gps_proximity_evidence/);
 assert.match(migration,/v_anchor_verified/);
 assert.match(migration,/p\.is_valid IS TRUE AND p\.is_mock IS NOT TRUE/);
 assert.match(migration,/p\.accuracy BETWEEN 0 AND 35/);
 assert.match(migration,/interval '2 minutes'/);
 assert.match(migration,/v_ambiguous/);
 assert.match(migration,/gps_status_changed',false/);
 assert.doesNotMatch(migration,/\b(?:UPDATE|DELETE FROM|TRUNCATE|DROP TABLE)\s+(?:public\.)?(?:gps_track_points|gps_points|gps_workdays|visits|route_plans)\b/i);
});
test('historic director case closure appears as closed without pretending GPS-confirmed',()=>{
 assert.match(migration,/resolved_verified','resolved_technical/);
 assert.match(migration,/closed_by_director/);
 assert.match(migration,/gps_verified_by_decision',false/);
 assert.match(gps,/caseState=x=>/);
 assert.match(gps,/closedCount/);
 assert.match(gps,/openReview\(\)/);
 assert.match(gps,/Закрытые/);
 assert.match(details,/Управленческий разбор закрыт/);
 assert.match(details,/gps_proximity_evidence/);
 assert.match(details,/resanta-gps-decision-updated/);
});
test('forgotten end of GPS day closes review only with actual corroboration and director authority',()=>{
 assert.match(migration,/gps_director360_stop_close_v20261109/);
 assert.match(migration,/p_action <> 'forgot_end_day'/);
 assert.match(migration,/distance_to_home_m/);
 assert.match(migration,/v_day\.status='active'/);
 assert.match(migration,/p_stop_seq/);
 assert.match(migration,/gps_director360_stop_reviews_v1/);
 assert.match(gps,/Забыл завершить GPS-день/);
 assert.match(gps,/stopClosed=x=>/);
 assert.match(gps,/gps_director360_stop_close_v20261109/);
});
test('published hooks and historical modules preserve their roles',()=>{
 for(const script of ['197-gps-map-unified-v1.js?v=20261109-map1',
 '181-gps-director360-v1.js?v=20261109-decisions1',
 '127-gps-director-case-review-v236440.js?v=20261109-decisions1'])assert.ok(index.includes(script),script);
 assert.match(order,/Внеплановые GPS-визиты без отчёта/);
 assert.match(brief,/resanta-gps-decision-updated/);
});


test('Normal highway travel is continuous and duplicate callbacks do not break the line',()=>{
 const window={}; vm.runInNewContext(track,{window});
 const points=[
  {lat:52,lng:30,t:'2026-12-17T10:00:00Z',accuracy:2,valid:true},
  {lat:52,lng:30.006,t:'2026-12-17T10:00:15Z',accuracy:2,valid:true},
  {lat:52,lng:30.006,t:'2026-12-17T10:00:15Z',accuracy:2,valid:true},
  {lat:52,lng:30.012,t:'2026-12-17T10:00:30Z',accuracy:2,valid:true},
  {lat:52,lng:30.01202,t:'2026-12-17T10:04:30Z',accuracy:2,valid:true},
  {lat:52,lng:30.018,t:'2026-12-17T10:04:45Z',accuracy:2,valid:true},
 ];
 const result=window.crmGpsTrackDisplayV1.segments({display_route_points:points});
 assert.equal(result.breaks,0);
 assert.equal(result.gaps.length,0);
 assert.equal(result.segments.length,1);
 assert.equal(result.skipped,1);
 const low=window.crmGpsTrackDisplayV1.segments({display_route_points:points.slice(0,2).concat([{...points[3],accuracy:120},{...points[5],time_repaired:true}])});
 assert.equal(low.lowAccuracy,2);
 assert.equal(low.gaps.length,2);
 assert.equal(low.segments.length,1);
});
