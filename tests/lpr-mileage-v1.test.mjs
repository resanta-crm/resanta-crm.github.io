import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
const f=p=>fs.readFileSync(p,'utf8');
const sql=f('supabase/migrations/20261029_lpr_birthdays_private_v1.sql');
const service=f('supabase/functions/crm-lpr-birthdays-v1/index.ts');
const mileage=f('supabase/functions/crm-my-mileage-v1/index.ts');
const ui=f('assets/149-lpr-v1.js');
const gpsui=f('assets/150-my-mileage-v1.js');
test('LPR dates and sending logs are private, no change to client or GPS tables',()=>{
 for(const table of ['crm_lpr_contacts_v1','crm_lpr_birthday_delivery_v1']){
  assert.ok(sql.includes('alter table public.'+table+' enable row level security'));
  assert.ok(sql.includes('revoke all on public.'+table+' from anon,authenticated'));
 }
 assert.match(sql,/unique\(lpr_id,recipient_user_id,event_date,event_kind\)/);
 assert.match(sql,/birth_day smallint/);assert.match(sql,/birth_month smallint/);
 assert.doesNotMatch(sql,/birth_year/);
});
test('Exact identities and client/LPR ownership are checked by the shared rules and HTTP handler',()=>{
 const rules=f('supabase/functions/crm-lpr-birthdays-v1/domain.mjs');
 for(const id of ['19dd9943-99ae-47c4-a39c-4f82a11059a6','3d935a76-c6fe-44b6-b248-fcbe58c6bf1c','4fd79fa0-232d-4768-8099-25f47923cc4f'])assert.ok(rules.includes(id));
 assert.match(service,/SVC.auth.getUser\(token\)/);assert.match(service,/principal\(auth.data.user,p\)/);
 assert.match(service,/canRead\(u,old,ctx.ids\)/);assert.match(service,/contact_client_cannot_change/);
 assert.match(service,/validDate\(birth_month,birth_day\)/);assert.match(rules,/user.email_confirmed_at/);
});
test('Birthday events are one day and same day, with claimed delivery and an explicit unknown state',()=>{
 const rules=f('supabase/functions/crm-lpr-birthdays-v1/domain.mjs');
 assert.match(rules,/'birthday':'1_day'/);assert.match(service,/crm_lpr_delivery_claim_v2/);
 assert.match(service,/x-crm-dispatch-secret/);assert.match(service,/delivery_unknown/);
 assert.doesNotMatch(service,/Only VIP gets Telegram/);
});
test('Personal mileage does not read other users or write GPS',()=>{
 for(const s of ['SVC.auth.getUser(token)',".eq('manager_name',u.name)",
  "user_id.eq.'+uid+',user_id.is.null",'gps_workdays',
  'gps_fuel_vehicle_settings','my_gps_mileage_v1'])
  assert.ok(mileage.includes(s),s);
 for(const s of ['.insert(','.update(','.delete(', 'body.manager_name'])
  assert.ok(!mileage.includes(s),s);
});
test('A connection failure preserves an active GPS session and a delayed reply cannot reopen a closed day',async()=>{
 const source=f('assets/02-mobile-gps-base.js');
 const workday=source.slice(source.indexOf('async function v19LoadMyWorkday()'),source.indexOf('function v19ApplyGpsMenus()'));
 const state=source.slice(source.indexOf('let v19MyWorkday='),source.indexOf('let v19GpsControlRows='));
 const set=source.slice(source.indexOf('function v19SetMyWorkday('),source.indexOf('async function v19LoadMyWorkday()'));
 const stop=source.slice(source.indexOf('async function v19StopWorkday()'),source.indexOf('function v19UnknownWorkdayNotice()'));
 const replies=[];
 const calls=[];
 const active={id:'workday-1'};
 const scope={
  currentUser:{id:'manager-1'},currentProfile:{role:'manager'},
  db:{
   rpc(name){calls.push(name);return replies.shift()();},
   from(){const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:null})};return query;},
  },
  console:{warn(){}},confirm:()=>true,alert(){},getGeoNow:async()=>null,
  v19RpcRow:row=>row,v19NativeTracker:()=>({stop(){calls.push('stop-tracker');}}),
  document:{getElementById:()=>null},v19RenderManagerWorkday(){},v19RenderWorkdayCard(){},
 };
 const app=runInNewContext(state+set+workday+stop+
  '({load:v19LoadMyWorkday,finish:v19StopWorkday,day:()=>v19MyWorkday})',scope);
 replies.push(async()=>({data:active}));
 assert.equal(await app.load(),active);
 replies.push(async()=>({error:Error('connection failed')}));
 assert.equal(await app.load(),active);
 replies.push(async()=>({error:Error('server did not confirm close')}));
 await app.finish();
 assert.equal(app.day(),active);
 assert.ok(!calls.includes('stop-tracker'));
 let respond;
 replies.push(()=>new Promise(resolve=>{respond=resolve;}));
 const delayed=app.load();
 replies.push(async()=>({error:null}));
 await app.finish();
 respond({data:active});
 await delayed;
 assert.equal(app.day(),null);
 assert.deepEqual(calls.slice(-2),['gps_finish_my_workday','stop-tracker']);

 replies.push(async()=>({data:active}));
 assert.equal(await app.load(),active);
 scope.currentUser={id:'manager-2'};
 replies.push(async()=>({error:Error('connection failed')}));
 assert.equal(await app.load(),null);
});
test('UI only loads private endpoints after click; no old CRM data source changed',()=>{
 assert.match(ui,/crmLprV1/);
 assert.match(gpsui,/crmMyMileageV1/);
 assert.match(ui,/crm-lpr-birthdays-v1/);
 assert.match(gpsui,/crm-my-mileage-v1/);
 const core=f('assets/148-resanta-ai360-staff-identity-v1.js');
 assert.match(core,/149-lpr-v1\.js/);
 assert.match(core,/150-my-mileage-v1\.js/);
 assert.match(f('assets/134-resanta-voice-ai360-pilot-v1.js'),/crmLprV1\?\.voice/);
 assert.match(f('assets/144-resanta-ai360-branch-voice-v1.js'),/crmLprV1\?\.voice/);
});


test('LPR director reads hundreds of clients in bounded, ownership-safe requests', async()=>{
 const match=service.match(/async function fetchScopedLprContacts\(ids,svc=SVC\)\{[^\n]+\}/);
 assert.ok(match,'scoped batch reader present');
 const load=new Function('SVC','return ('+match[0]+');')({});
 const ids=Array.from({length:685},(_,i)=>'client-'+String(i).padStart(4,'0'));
 const queries=[];
 const svc={from(table){
  assert.equal(table,'crm_lpr_contacts_v1');
  const q={select(){return q},in(field,part){assert.equal(field,'client_id');q.ids=part;return q},
   eq(field,value){assert.equal(field,'active');assert.equal(value,true);return q},
   order(){return q},limit(n){assert.equal(n,2500);queries.push(q.ids);
    return Promise.resolve({data:[{client_id:q.ids[0],full_name:'Test '+q.ids[0]},
      {client_id:'unowned-client',full_name:'Secret'}],error:null});}};
  return q;
 }};
 const result=await load(ids,svc);
 assert.equal(queries.length,Math.ceil(ids.length/75));
 assert.ok(queries.every(q=>q.length>0&&q.length<=75));
 assert.deepEqual(new Set(queries.flat()),new Set(ids));
 assert.equal(result.length,queries.length);
 assert.ok(result.every(row=>ids.includes(row.client_id)));
 const small=await load(ids.slice(0,2),svc);
 assert.equal(small.length,1);
});
test('LPR batch reader surfaces failed database requests instead of displaying partial list',async()=>{
 const match=service.match(/async function fetchScopedLprContacts\(ids,svc=SVC\)\{[^\n]+\}/);
 assert.ok(match);
 const load=new Function('SVC','return ('+match[0]+');')({});
 const failing={from(){const q={select(){return q},in(){return q},eq(){return q},order(){return q},limit(){return Promise.resolve({data:null,error:{code:'PGRST'}})}};return q;}};
 await assert.rejects(load(['some-client'],failing),/lpr_read_unavailable/);
});
