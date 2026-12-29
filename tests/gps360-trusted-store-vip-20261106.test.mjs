import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const get=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const core=get('assets/01-crm-core.js');
const imp=get('import_sales.py');
const map=get('assets/26-gps-visit-order-v2364.js');
const server=get('supabase/migrations/20261106142000_gps360_exact_physical_store_read_v1.sql');
const vipSql=get('supabase/migrations/20261106143500_gps360_vip_new_clients_guard_v1.sql');
const begin=core.indexOf('async function gpsResolveRoutePointForVisit(');
const end=core.indexOf('// Записать замер и пересчитать эталон.',begin);
assert.ok(begin>0&&end>begin);
const source=core.slice(begin,end);
const client={id:'client-1',city:'Витебск',address:'Ленина 1',
  gps_lat:55,gps_lng:30,gps_verified_at:'2026-10-22T10:00:00Z'};
const route={physical_point_id:'store-1',route_lat:99,route_lng:99};
const phone={lat:55,lng:30,accuracy:18};

function harness({point={id:'store-1',city:'Витебск',address:'Ленина 1',lat:null,lng:null},
  links=['store-1'],peers=['client-1'],verified=true}={}){
  const from=table=>({
    select(){return{eq(){return{
      maybeSingle(){return{data:point,error:null}},
      limit(){return {data:(table==='route_physical_point_clients'
        ? (calls++===0?links.map(point_id=>({point_id})):peers.map(client_id=>({client_id})))
        : []),error:null}}
    }}}}
  });
  let calls=0;
  const ctx={db:{from},console,Promise,Math,Number,GPS_RADIUS_VERIFIED:150,
    gpsDistance:(a,b,c,d)=>Math.round(Math.sqrt((a-c)**2+(b-d)**2)*111000),
    clientGeofence:()=>({lat:55,lng:30,radius:150,verified})};
  vm.createContext(ctx);
  vm.runInContext(source,ctx);
  return ctx;
}
test('trusted physical TT: exact reciprocal link, matching address, prior verified GPS',async()=>{
  const h=harness(),p=await h.gpsResolveRoutePointForVisit(client,route);
  assert.equal(p.gps_anchor_verified,true);
  assert.equal(p.gps_anchor_linked_exact,true);
  assert.equal(p.gps_anchor_lat,55);
  assert.equal(p.route_lat,null); // original route snapshot must not be trusted
  const chk=h.gpsCheckAgainstClient(client,phone,p);
  assert.equal(chk.status,'confirmed');
  assert.match(chk.note,/длительность отдельно проверяется/);
});
test('different pavilion linked to the same physical point cannot inherit GPS',async()=>{
  const h=harness({peers:['client-1','client-2']});
  const p=await h.gpsResolveRoutePointForVisit(client,route);
  assert.equal(p.gps_anchor_verified,false);
  assert.equal(h.gpsCheckAgainstClient(client,phone,p).status,'unverified');
});
test('legal entity with several physical shops cannot donate its GPS anchor',async()=>{
  const h=harness({links:['store-1','store-2']});
  const p=await h.gpsResolveRoutePointForVisit(client,route);
  assert.equal(p.gps_anchor_linked_exact,false);
  assert.equal(h.gpsCheckAgainstClient(client,phone,p).status,'unverified');
});
test('address mismatch, missing verification or conflicting current coordinate never count',async()=>{
  for (const params of [
    {point:{id:'store-1',city:'Витебск',address:'Ленина 2',lat:null,lng:null}},
    {point:{id:'store-1',city:'Витебск',address:'Ленина 1',lat:56,lng:30}},
    {verified:false}
  ]){
    const h=harness(params),p=await h.gpsResolveRoutePointForVisit(client,route);
    assert.equal(p.gps_anchor_verified,false);
    assert.equal(h.gpsCheckAgainstClient(client,phone,p).status,'unverified');
  }
});
test('independent native session is never inferred from one browser GPS fix',()=>{
  assert.match(source,/длительность отдельно проверяется по треку/);
  assert.match(source,/gps_anchor_verified===true/);
  assert.doesNotMatch(source,/return.*gps_session.*true/);
  assert.equal(harness().gpsCheckAgainstClient(client,null,route).status,'no_gps');
});
test('VIP 1C import blocks accidental ordinary Triovist client, keeps sales source intact',()=>{
  assert.match(imp,/def protected_vip_import_keys\(\)/);
  assert.match(imp,/canonical_client_key\("Триовист ООО"\)/);
  assert.match(imp,/vip_membership_v236429/);
  assert.match(imp,/if canonical_client_key\(name\) in protected_vip:/);
  assert.match(imp,/skipped_vip\.append\(name\)/);
  assert.match(imp,/replace_month\(month, rows\)/); // financial history still imported
});
test('map distinguishes confirmed visit numbers from stops/reports',()=>{
  assert.doesNotThrow(()=>new vm.Script(map));
  assert.match(map,/z\.no=z\.confirmed\?\+\+actualNumber:null/);
  assert.match(map,/const proven=ev\.filter\(x=>x\.confirmed\)/);
  assert.match(map,/const pending=ev\.filter\(x=>!x\.confirmed\)/);
  assert.match(map,/setVisitOrder\(ev\.filter\(x=>x\.confirmed&&x\.kind==='p'\)\)/);
});

test('server still requires independent GPS sessions and never uses an unverified legal-store location',()=>{
  assert.match(server,/verified_exact_store_link/);
  assert.match(server,/other_pc\.client_id=c\.id and other_pc\.point_id<>r\.physical_point_id/);
  assert.match(server,/other_client\.point_id=r\.physical_point_id and other_client\.client_id<>c\.id/);
  assert.match(server,/lower\(btrim\(c\.address\)\)=lower\(btrim\(pp\.address\)\)/);
  assert.match(server,/b\.verified_exact_store_link then b\.client_gps_lat/);
  assert.match(server,/b\.verified_exact_store_link then b\.client_gps_lng/);
  assert.match(server,/where rn=1 and point_count>=2 and minutes>=2/);
  assert.match(server,/g\.is_mock,false\)=false/);
  assert.doesNotMatch(server,/\b(DELETE\s+FROM|TRUNCATE|UPDATE\s+public\.gps_track_points|UPDATE\s+public\.visits|UPDATE\s+public\.route_plans)\b/i);
});

test('VIP cleanup excludes false new client but never edits historical sales',()=>{
 assert.match(vipSql,/crm_manager_new_clients_detail_v236135/);
 assert.match(vipSql,/crm_client_key\(ph\.client_name\)<>public\.crm_client_key\('Триовист ООО'\)/);
 assert.match(vipSql,/c\.auto_created IS TRUE/);
 assert.match(vipSql,/c\.reviewed IS FALSE/);
 assert.match(vipSql,/SET manager_name=NULL/);
 assert.match(vipSql,/is_archived=TRUE/);
 assert.doesNotMatch(vipSql,/\bDELETE\s+FROM\b|\bUPDATE\s+public\.purchase_history\b/i);
});

test('mobile check-in uses the selected physical point and never shifts its anchor from a distant phone',async()=>{
 const mobile=get('assets/02-mobile-gps-base.js');
 const start=mobile.indexOf('  checkinHere=async function(');
 const code=mobile.slice(start,mobile.indexOf("  window.addEventListener('online'",start));
 const selected={id:'exact',manager_name:'Шкуран'},wrong={id:'similar',manager_name:'Шкуран'};
 const route={id:'route',client_id:'exact',physical_point_id:'shop'};
 const point={...route,gps_anchor_linked_exact:true};
 let samples=0,observation={status:'far',distance:1417,note:'Вне геозоны'};const alerts=[],events=[];
 const context={allClients:[wrong,selected],allRoutePlans:[route],clientForRoutePlan:()=>selected,
  checkinHere:null,currentProfile:{name:'Шкуран'},document:{getElementById:()=>null},window:{dispatchEvent:e=>events.push(e)},
  CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}},
  getGeoNow:async()=>({lat:52,lng:30,accuracy:2}),gpsResolveRoutePointForVisit:async(c,r)=>{assert.equal(c,selected);assert.equal(r,route);return point;},
  gpsCheckAgainstClient:(c,geo,p)=>{assert.equal(c,selected);assert.equal(p,point);return observation;},
  gpsSaveSample:async()=>{samples++;return {ok:true};},runRequest:async()=>({}),alert:x=>alerts.push(x),renderMyRoutes(){},console};
 vm.runInNewContext(code,context);
 await context.checkinHere(wrong.id,null,'my-routes',route.id);
 assert.equal(samples,0);assert.equal(events.length,0);assert.match(alerts[0],/1417 м/);assert.match(alerts[0],/Координата ТТ не изменена/);
 observation={status:'confirmed',distance:12,note:'На точке'};
 await context.checkinHere(wrong.id,null,'my-routes',route.id);
 assert.equal(samples,1);assert.equal(events[0].detail.route_plan_id,route.id);
});
