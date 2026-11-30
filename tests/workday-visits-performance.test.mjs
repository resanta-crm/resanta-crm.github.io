import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=name=>readFileSync(new URL('../assets/'+name,import.meta.url),'utf8');
const analytics=source('04-business-analytics.js').split('/* ===== ORIGINAL INLINE SCRIPT 37 ===== */')[0];
const routes=source('03-triovist-routes.js');
const matcher=routes.slice(routes.indexOf('  window.routeClientMatchesVisit=function('),routes.indexOf('  function visitForPlan('));
const core=source('01-crm-core.js');
const {parseHTML}=await import(process.env.CRM_DOM_MODULE||'linkedom');
const day='2026-11-30';

function harness({clients=[],visits=[],plans=[]}={}){
 const {document,window:dom}=parseHTML('<html><body><div id="visits-list"></div></body></html>');
 const role={id:'test',role:'boss'};
 const ctx=vm.createContext({
  allClients:clients,document,console,queueMicrotask,
  managerLooseMatch:(a,b)=>!a||!b||a===b||a.includes(b)||b.includes(a),
  activeRouteRows:rows=>rows.filter(r=>!r.removed&&!['pending','rejected'].includes(r.review_status)),
  dedupeRoutePlansForTruth:rows=>rows,
  routeTruthIdentity:r=>r.id,
  matchClientByName:name=>clients.find(c=>c.name===name),
  clientNameVariants:c=>[c.name,...(c.aliases||[])],
  canonicalSalesClientName:s=>String(s||'').toLowerCase().replaceAll('ё','е').replace(/[^\p{L}\p{N}]/gu,''),
  visitDate:v=>v.date,visitManagerName:v=>v.manager_name, isControlExcludedManager:()=>false,
  visibleVisitsForCurrentUser:()=>visits,routePlansForCurrentUser:()=>plans,
  VISIT_CONTROL_START_DATE:'2026-07-20',TODAY:day,currentProfile:role,
  weekBounds:()=>({start:'2026-11-30',end:'2026-12-06'})
 });
 ctx.window=ctx;
 vm.runInContext(matcher,ctx);
 vm.runInContext('const original=routeClientMatchesVisit; var comparisons=0; routeClientMatchesVisit=(r,v)=>{comparisons++;return original(r,v)};',ctx);
 vm.runInContext(analytics,ctx);
 return {ctx,document,dom};
}

function plan(id,client,day,extra={}){
 return {id,client_id:client,visit_date:day,manager_name:'Руднев',...extra};
}
function visit(id,client,day,extra={}){
 return {id,client_id:client,date:day,manager_name:'Руднев',...extra};
}

test('first explicit link, exact alias, then nearest late plan preserve original matching and tie order',()=>{
 const clients=[
  {id:'a',name:'Розница',aliases:['Старое имя']},
  {id:'b',name:'Старое имя'},
  {id:'c',name:'Центр'},
  {id:'d',name:'Склад'}
 ];
 const plans=[
  plan('explicit-first','a','2026-11-23',{linked_visit_id:'linked'}),
  plan('explicit-second','d',day,{manager_name:'Другой'}),
  plan('alias','a',day),
  plan('old','d','2026-11-25'),
  plan('near-1','d','2026-11-28'),
  plan('near-2','d','2026-11-28',{manager_name:'Руднев П.'}),
  plan('linked-client','missing',day,{linked_client_ids:['c']}),
  plan('unresolved','missing',day)
 ];
 const visits=[
  visit('linked','d',day,{route_plan_id:'explicit-second',manager_name:'Заместитель'}),
  visit('exact-alias','b',day),
  visit('late-one','d',day),
  visit('late-two','d',day),
  visit('merged','c',day,{manager_name:'Руднев В.'}),
  visit('duplicate','d',day,{is_duplicate:true})
 ];
 const {ctx}=harness({clients,plans,visits});
 const ledger=ctx.v22710RouteVisitLedger(visits,plans);
 assert.equal(JSON.stringify(ledger.matches.map(({plan,visit,matchKind})=>[plan.id,visit.id,matchKind])),JSON.stringify([
  ['explicit-first','linked','explicit'],
  ['alias','exact-alias','exact'],
  ['linked-client','merged','exact'],
  ['near-1','late-one','late'],
  ['near-2','late-two','late']
 ]));
 assert.equal(ledger.unresolvedRouteRows[0].id,'unresolved');
 assert.equal(ledger.planMatches.has('old'),false);
 assert.equal(ledger.visitMatches.has('duplicate'),false);
});

test('one client comparison per exact visit on a large route and repeated badges reuse the ledger',()=>{
 const clients=Array.from({length:1200},(_,i)=>({id:'c'+i,name:'Клиент '+i}));
 const plans=clients.map((c,i)=>plan('p'+i,c.id,day));
 const visits=clients.map((c,i)=>visit('v'+i,c.id,day));
 const {ctx}=harness({clients,plans,visits});
 const metrics=ctx.v22710WithVisitLedger(()=>{
  const out=ctx.routeTruthMetrics(visits,plans);
  for(const v of visits.slice(0,80))assert(ctx.v22710RouteFactForVisit(v,plans));
  return out;
 });
 assert.equal(metrics.verifiedDue.length,visits.length);
 assert(ctx.comparisons<=visits.length);
});

test('closed manager groups render zero cards; opening and scrolling load bounded batches',()=>{
 const clients=[{id:'x',name:'Клиент X'}];
 const visits=Array.from({length:151},(_,i)=>visit('v'+i,'x',day));
 const plans=[plan('p','x',day)];
 const {ctx,document,dom}=harness({clients,visits,plans});
 const opened=new Set();
 let cards=0;
 const renderCard=v=>{
  assert.equal(ctx.v22710RouteFactForVisit(v,plans)?.plan.id,v.id==='v0'?'p':undefined);
  cards++;
  return '<article>'+v.id+'</article>';
 };
 const root=document.getElementById('visits-list');
 ctx.v22710WithVisitLedger(()=>ctx.crmRenderVisitHistoryV1({visits,renderCard,isBoss:true,opened}));
 assert.equal(cards,0);
 const group=root.querySelector('details');
 group.open=true;
 group.dispatchEvent(new dom.Event('toggle'));
 assert.equal(root.querySelectorAll('article').length,40);
 root.querySelector('button').click();
 assert.equal(root.querySelectorAll('article').length,80);
 assert.equal(ctx.comparisons,1,'Opening another batch does not repeat route comparison');
 assert(opened.has('Руднев'));
 group.open=false;
 group.dispatchEvent(new dom.Event('toggle'));
 assert.equal(root.querySelectorAll('article').length,0);
 assert(!opened.has('Руднев'));
 ctx.v22710WithVisitLedger(()=>ctx.crmRenderVisitHistoryV1({visits,renderCard,isBoss:false,opened}));
 assert.equal(root.querySelectorAll('article').length,40);
 assert.match(root.querySelector('button').textContent,/40 из 151/);
 assert.match(core,/window\.crmRenderVisitHistoryV1\?\.\(\{visits:controlVisits,renderCard:renderVisitCard,isBoss,opened:visitGroupsOpen\}\)/);
});

test('visit quality queues one refresh after the shared read settles and none when hidden',async()=>{
 const {document}=parseHTML('<html><body><div id="page-visits" class="active"></div></body></html>');
 let renders=0,reads=0,scheduled=0,scopedRows=[{visit_id:'one',resolution:'Тест'}];
 const query={select:()=>query,order:()=>query,limit:async()=>({data:scopedRows})};
 const ctx=vm.createContext({
  document,console,Date,currentProfile:{role:'boss',id:'test'},allVisitQualityReviews:[],
  db:{from(){reads++;return query}},
  visitQualityReview:()=>null,renderVisits(){renders++},
  crmSingleRenderMarkPageV227327(){},
  crmSingleRenderRequestV227327(page){assert.equal(page,'visits');scheduled++}
 });
 ctx.window=ctx;
 vm.runInContext(source('35-visits-quality-mpp-v23615.js'),ctx);
 ctx.renderVisits();ctx.renderVisits();
 for(let i=0;i<20;i++)await Promise.resolve();
 assert.deepEqual([reads,renders,scheduled],[1,2,1]);
 ctx.renderVisits();
 document.getElementById('page-visits').classList.remove('active');
 ctx.renderVisits();
 for(let i=0;i<20;i++)await Promise.resolve();
 assert.deepEqual([reads,renders,scheduled],[1,4,1]);
});
