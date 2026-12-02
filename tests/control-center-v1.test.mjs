import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {normalizeAgentRequest} from '../supabase/functions/crm-ai360-agent-v1/contract.mjs';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const source=read('assets/283-control-center-v1.js');
const css=read('assets/283-control-center-v1.css');
const flush=async()=>{for(let i=0;i<12;i++)await new Promise(r=>setImmediate(r));};
const sampleKpi={version:'kpi360-sales-v1',month:'2026-11',latest_sales_month:'2026-11',sales:[
 {manager_name:'Шкуран',shipment:100,shipment_plan:200},
 {manager_name:'Руднев',shipment:200,shipment_plan:300},
 {manager_name:'Ачинович',shipment:300,shipment_plan:500}
]};
const sampleTri={version:'control.triovist.month.1',month:'2026-11',actual:800,plan:1000};
const samplePdz={version:'pdz360.daily.1',report_date:'2026-11-13',metrics:{amount:72000},series:[{report_date:'2026-11-10',total:74000},{report_date:'2026-11-13',total:72000}],rows:[{client_id:'c1',client_name:'Клиент <script>bad()</script>',manager_name:'Руднев',overdue:72000,days_overdue:12}]};
function node(id=''){
 const classes=new Set();
 return {id,innerHTML:'',textContent:'',dataset:{},style:{},events:{},attrs:{},classList:{contains:k=>classes.has(k),add:k=>classes.add(k),remove:k=>classes.delete(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)},setAttribute(k,v){this.attrs[k]=v},addEventListener(k,v){this.events[k]=v},querySelector:()=>null,prepend(){},scrollIntoView(){this.scrolled=true}};
}
function fixture(options={}){
 const nodes=new Map(['page-dashboard','page-alerts','topbar-title','nav-dashboard','nav-alerts','bn-alerts','app'].map(id=>[id,node(id)]));
 const page=nodes.get('page-dashboard');page.classList.add('active');page.prepend=x=>nodes.set(x.id,x);
 const calls=[],navigate=[],coreCalls=[];let baseCalls=0,routeCalls=0,nativeCalls=0;
 const profile={id:'owner',role:'boss',name:'Александр Паюшин',email:'payushin_ar@resanta.ru',region:'Витебск',access_scope:'standard',...options.profile};
 const statuses=Object.fromEntries(['tasks','visits','routes','absences'].map(x=>[x,{status:'ready',error:'',loadedAt:1}]));
 if(options.coreError)statuses.tasks={status:'error',error:'network'};
 const data={crm_control_sales_summary_v1:options.kpi||structuredClone(sampleKpi),crm_control_triovist_month_v1:options.tri||structuredClone(sampleTri),crm_pdz360_daily_v1:options.pdz||structuredClone(samplePdz)};
 const document={readyState:'complete',getElementById:id=>nodes.get(id)||null,createElement:()=>{const el=node();el.insertAdjacentElement=(_p,x)=>nodes.set(x.id,x);return el;},addEventListener(){}};
 const context={document,currentProfile:profile,currentUser:{id:profile.id},setTimeout:options.setTimeout||setTimeout,clearTimeout:options.clearTimeout||clearTimeout,AbortController,TODAY:'2026-11-13',ROUTE_CONTROL_START_LABEL:'13.08.2026',console,Date:options.Date||Date,Map,Set,Promise,sessionStorage:options.sessionStorage,
  allTasks:[{id:'t1',manager_name:'Руднев',due_date:'2026-11-12',text:'call'},{id:'t2',manager_name:'Шкуран',due_date:'2026-11-15'}],allClients:[],
  buildDashboard:()=>{baseCalls++},goPage:(page,title)=>navigate.push({page,title}),goToTasksFiltered:filter=>navigate.push({page:'tasks',filter}),
  canonicalActiveTasks:x=>x,canonicalTasksForManager:name=>context.allTasks.filter(t=>t.manager_name===name),isTaskOverdue:t=>t.due_date<'2026-11-13',visibleVisitsForCurrentUser:()=>[],routePlansForCurrentUser:()=>[],
  routeTruthMetrics:()=>{routeCalls++;return {verifiedDue:Array(140).fill({}),duePlans:Array(148).fill({}),wb:{start:'2026-11-09',end:'2026-11-15'},offRouteWeek:[],markedOnlyWeek:[],overdue:Array(218).fill({})};},
  crmDashboardNativeHooksV1:()=>nativeCalls++,
  crmCoreResourceStatusV1:k=>statuses[k],crmEnsurePageDataV22733:async()=>{coreCalls.push('ensure')},crmCoreRefreshV22733:async()=>{coreCalls.push('refresh')},
  crmControlCenterChecksV1:options.checks,acknowledgePartialReview:options.review,openClient:options.openClient,openPromotionDetail:options.openPromotion,
  RESANTA_TRIOVIST:{fullAccessEmails:['payushin_ar@resanta.ru','sidarovich_kn@resanta.ru']},
  db:{rpc:async(name,args)=>{calls.push({name,args});if(options.rpc)return options.rpc(name,args);if(options.fail===name)return{error:{message:'fixture denied'}};return{data:data[name]};},
    from:table=>{assert.equal(table,'cash_receipts_1c');let start=0,end=999;const filters=[];const q={select:()=>q,gte:()=>q,lt:()=>q,order:()=>q,range:(a,b)=>{start=a;end=b;return q},eq:(k,v)=>{filters.push([k,v]);return q},then:resolve=>{calls.push({table,start,end,filters});return Promise.resolve({data:(options.receipts||[{id:'r1',amount:1234,document_at:'2026-11-12T12:00:00+03:00',imported_at:'2026-11-13T10:00:00Z'}]).slice(start,end+1)}).then(resolve)}};return q;}}
 };
 context.window=context;
 vm.createContext(context);vm.runInContext(source,context);
 const root=()=>nodes.get('control-center-v1');
 function click(label){
  const html=root().innerHTML;
  const escaped=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const match=html.match(new RegExp('<button[^>]*data-cc-action="([^"]+)"[^>]*>'+escaped+'<\\/button>'));
  assert.ok(match,'button exists: '+label);
  root().events.click({target:{closest:()=>({hasAttribute:k=>k==='data-cc-action',dataset:{ccAction:match[1]}})}});
 }
 return {context,root,nodes,page,calls,navigate,statuses,coreCalls,click,baseCalls:()=>baseCalls,routeCalls:()=>routeCalls,nativeCalls:()=>nativeCalls};
}
const checksSnapshot=()=>({at:Date.now(),historyChecked:true,sources:Object.fromEntries(['vip','sales','promotions','photos','partial'].map(k=>[k,{status:'ready'}])),truth:{
 vipDrops:[{matched:{id:'vip1',name:'ВИП <script>'},period_cur:'2026-10',period_prev:'2025-10',growth_pct:-35}],
 promotionIssues:[{promotion:{id:'promo1',name:'Акция 1'},metric:{reason:'Нет итогового отчёта'}}],
 partialReviews:[{id:'review1',manager_name:'Руднев',fact_result:'Часть работы',reason:'Причина 1'},{id:'review2',manager_name:'Шкуран',reason:'Причина 2'}],
 unassigned:[{id:'unassigned1',name:'Без ответственного'}],noMaster:[]}});
function controlClick(f,attribute,dataset={}){f.root().events.click({target:{closest:()=>({hasAttribute:k=>k===attribute,dataset})}});}
test('merged checks are lazy, hide redundant desktop/mobile entries and preserve old route',async()=>{
 let loads=0;const f=fixture({checks:async()=>{loads++;return checksSnapshot();}});await flush();
 assert.equal(loads,0);assert.match(f.root().innerHTML,/Не проверено/);
 assert.ok(f.nodes.get('nav-alerts').classList.contains('cc-merged-signals'));
 assert.ok(f.nodes.get('bn-alerts').classList.contains('cc-merged-signals'));
 f.context.goPage('alerts','Сигналы');await flush();
 assert.equal(loads,1);assert.equal(f.navigate.at(-1).page,'dashboard');
 assert.match(f.root().innerHTML,/Падение продаж ВИП/);assert.match(f.root().innerHTML,/Нет итогового отчёта/);
 assert.match(f.root().innerHTML,/Часть работы/);assert.match(f.root().innerHTML,/Без ответственного/);
 assert.doesNotMatch(f.root().innerHTML,/<script>/);
 f.context.goPage('sales','Продажи');assert.equal(f.navigate.at(-1).page,'sales');
});
test('existing specialist audiences retain original signals routing and navigation',()=>{
 const f=fixture({profile:{role:'manager',name:'Кришталь',access_scope:'triovist'}});
 assert.equal(f.nodes.get('nav-alerts').classList.contains('cc-merged-signals'),false);
 f.context.goPage('alerts','Сигналы');assert.equal(f.navigate.at(-1).page,'alerts');
});
test('failed and partial checks never claim a healthy empty category',async()=>{
 const snap=checksSnapshot();snap.sources.photos.status='error';snap.historyChecked=false;
 const f=fixture({checks:async()=>snap});controlClick(f,'data-cc-checks');await flush();
 assert.match(f.root().innerHTML,/Проверено частично/);assert.match(f.root().innerHTML,/Источник недоступен/);
 assert.doesNotMatch(f.root().innerHTML,/Нет итогового отчёта/);
 assert.match(f.root().innerHTML,/Сопоставление маст-листа не проверено/);
 const g=fixture({checks:async()=>{throw Error('timeout')}});controlClick(g,'data-cc-checks');await flush();
 assert.match(g.root().innerHTML,/Не удалось проверить дополнительные источники/);
 assert.match(g.root().innerHTML,/Не проверено/);
});
test('late checks cannot cross a login boundary',async()=>{
 let done;const f=fixture({checks:()=>new Promise(resolve=>{done=resolve})});
 controlClick(f,'data-cc-checks');await flush();
 f.context.currentUser={id:'new'};f.context.currentProfile={...f.context.currentProfile,id:'new',name:'Руднев',role:'manager'};
 f.context.buildDashboard();done(checksSnapshot());await flush();
 assert.doesNotMatch(f.root().innerHTML,/Часть работы|Без ответственного|ВИП &lt;script/);
 assert.match(f.root().innerHTML,/Не проверено/);
});
test('partial reviews retain unique IDs and invoke only the existing explicit review handler',async()=>{
 const reviewed=[],f=fixture({checks:async()=>checksSnapshot(),review:async id=>reviewed.push(id)});
 controlClick(f,'data-cc-checks');await flush();assert.equal(reviewed.length,0);
 const matches=[...f.root().innerHTML.matchAll(/data-cc-action="([^"]+)"[^>]*>Разобрать задачу/g)];
 assert.equal(matches.length,2);assert.notEqual(matches[0][1],matches[1][1]);
 controlClick(f,'data-cc-action',{ccAction:matches[0][1]});await flush();assert.deepEqual(reviewed,['review1']);
});
test('promotion and data-quality rows retain direct existing detail actions',async()=>{
 const opened=[],f=fixture({checks:async()=>checksSnapshot(),openClient:id=>opened.push(['client',id]),openPromotion:id=>opened.push(['promotion',id])});
 controlClick(f,'data-cc-checks');await flush();
 const keys=[...f.root().innerHTML.matchAll(/data-cc-action="([^"]+)"/g)].map(x=>x[1]);
 const promo=keys.find(x=>JSON.parse(decodeURIComponent(x))[6]==='promo1');
 const client=keys.find(x=>{const a=JSON.parse(decodeURIComponent(x));return a[0]==='clients'&&a[2]==='unassigned1'});
 assert.ok(promo);assert.ok(client);assert.equal(opened.length,0);
 controlClick(f,'data-cc-action',{ccAction:promo});controlClick(f,'data-cc-action',{ccAction:client});
 assert.deepEqual(opened,[['promotion','promo1'],['client','unassigned1']]);
});
test('all additional findings remain reachable after the first ten',async()=>{
 const snap=checksSnapshot();snap.truth.partialReviews=Array.from({length:12},(_,i)=>({id:'r'+i,manager_name:'Руднев',reason:'Задача '+i}));
 const f=fixture({checks:async()=>snap});controlClick(f,'data-cc-checks');await flush();
 assert.match(f.root().innerHTML,/Показать ещё · 10 из 12/);assert.doesNotMatch(f.root().innerHTML,/Задача 11/);
 controlClick(f,'data-cc-more',{ccMore:'tasks'});await flush();assert.match(f.root().innerHTML,/Задача 11/);
});
test('Lera voice command opens the merged checks despite the hidden old menu',async()=>{
 const f=fixture({checks:async()=>checksSnapshot()}),spoken=[];
 f.context.crmAI360GreetingV1=()=>({id:f.context.currentUser.id});
 f.context.getComputedStyle=el=>({display:el.classList.contains('cc-merged-signals')?'none':'block'});
 vm.runInContext(read('assets/221-lera360-voice-navigation-v1.js'),f.context);
 assert.equal(f.context.crmAI360NavigateV1('Открой сигналы',{answer:x=>spoken.push(x)}),true);
 await flush();assert.equal(f.navigate.at(-1).page,'dashboard');
 assert.match(spoken.at(-1),/Открыла раздел «Центр управления»/);
 assert.match(f.root().innerHTML,/Часть работы/);
});
test('read-only source bridge rejects a switched login and does not serve pending old data',async()=>{
 const full=read('assets/06-root-fixes.js');
 const bridge=full.slice(full.indexOf('window.crmControlCenterChecksV1=async function(){'),full.indexOf('window.crmSignalsRefreshV227329=async function(){'));
 let loads=0,resolveOld;const state={promise:new Promise(resolve=>{resolveOld=resolve}),sources:{sales:{status:'ready'}},loadedAt:123};
 const c={state,currentUser:{id:'one'},currentProfile:{id:'one',role:'boss'},allPurchaseHistory:[],buildSignalTruth:()=>({vipDrops:[]}),loadSignals:async()=>{loads++}};
 c.window=c;vm.createContext(c);vm.runInContext(bridge,c);
 const pending=c.crmControlCenterChecksV1();c.currentUser={id:'two'};c.currentProfile={id:'two',role:'boss'};resolveOld();
 await assert.rejects(pending,/actor_changed/);assert.equal(loads,0);
 state.promise=null;const result=await c.crmControlCenterChecksV1();assert.equal(loads,1);
 assert.equal(result.sources.sales.status,'ready');assert.equal(result.historyChecked,false);
});
test('home entry is last, versioned, and unrelated sections have no new CSS selectors',()=>{
 const index=read('index.html');
 assert.ok(index.indexOf('assets/283-control-center-v1.js')>index.indexOf('assets/198-budgets-client360-v1.js'));
 assert.match(index,/283-control-center-v1.css\?v=20261114-1/);
 assert.match(index,/05-performance-core.js\?v=20261116-air3-native-bootstrap-3/);
 assert.doesNotThrow(()=>new Function(source));
 assert.doesNotMatch(css,/#page-(?:clients|tasks|sales|triovist|debt)\b/);
 assert.doesNotMatch(source,/\.from\([^)]*\)\.(?:insert|update|delete|upsert)|\.auth\.|signOut|setInterval|localStorage|\.fetch\(/);
});
test('real sources add Triovist exactly once and keep the approved weekly route evidence',async()=>{
 const f=fixture();await flush();const html=f.root().innerHTML;
 assert.match(html,/Триовист: проверить выполнение плана/);
 assert.match(html,/Интернет-магазин/);assert.match(html,/80%/);
 assert.match(html,/140 \/ 148/);assert.match(html,/8 точек требуют проверки/);
 assert.match(html,/aria-valuemax="148" aria-valuenow="140"/);
 assert.match(html,/Дневной план не рассчитывается/);
 const api=f.context.RESANTA_CONTROL_CENTER_V1;
 const total=api.totals(api.salesRows(sampleKpi,sampleTri,'2026-11'));
 assert.equal(total.actual,1400);assert.equal(total.plan,2000);
 assert.equal(f.calls.filter(x=>x.name==='crm_control_triovist_month_v1').length,1);
 assert.ok(f.page.classList.contains('cc-installed'));
 assert.ok(!html.includes('<script>bad()'));assert.match(html,/&lt;script&gt;bad\(\)&lt;\/script&gt;/);
});
test('initial/failed core resources cannot claim no overdue tasks or completed routes',async()=>{
 const f=fixture({coreError:true});await flush();
 assert.match(f.root().innerHTML,/Не удалось обновить данные/);
 assert.ok(!f.root().innerHTML.includes('Всё в срок'));
 f.statuses.routes={status:'idle',error:''};f.context.buildDashboard();
 assert.match(f.root().innerHTML,/— \/ —/);
 assert.equal(f.baseCalls(),0,'hidden legacy dashboard is never rendered');
});
test('missing monthly sales and plans remain unknown, not fabricated zero or 100 percent',()=>{
 const f=fixture();const api=f.context.RESANTA_CONTROL_CENTER_V1;
 const noMonth={...sampleKpi,latest_sales_month:'2026-10'};
 const rows=api.salesRows(noMonth,{...sampleTri,actual:null},'2026-11');
 assert.ok(rows.every(x=>x.actual===null));assert.equal(api.totals(rows).actual,null);
 const absentPlan=api.salesRows(sampleKpi,{...sampleTri,plan:null},'2026-11');
 assert.equal(api.totals(absentPlan).plan,null);
});
test('denied Triovist source never produces a partial figure presented as the total',async()=>{
 const f=fixture({fail:'crm_control_triovist_month_v1'});await flush();
 assert.match(f.root().innerHTML,/Всего · неполные данные/);
 assert.match(f.root().innerHTML,/Данные недоступны|не удалось прочитать/);
 assert.ok(!f.root().innerHTML.includes('Триовист: проверить выполнение плана'));
});
test('field manager reads their sales source without requesting Triovist or receipts',async()=>{
 const f=fixture({profile:{id:'field',role:'manager',name:'Шкуран',email:'shkuran@resanta.ru'},kpi:{...sampleKpi,sales:[sampleKpi.sales[0]],scope:'manager'}});await flush();
 assert.equal(f.calls.filter(x=>x.name==='crm_control_triovist_month_v1').length,0);
 assert.equal(f.calls.filter(x=>x.table).length,0);
 assert.match(f.root().innerHTML,/Мои результаты/);
 assert.ok(!f.root().innerHTML.includes('Триовист:'));
});
test('executive without existing Triovist permissions keeps those restrictions',async()=>{
 const f=fixture({profile:{email:'petrovichev@resanta.ru'}});await flush();
 assert.equal(f.calls.filter(x=>x.name==='crm_control_triovist_month_v1').length,0);
 assert.ok(!f.root().innerHTML.includes('Триовист</strong>'));
});
for(const p of [{role:'auditor'},{role:'executive_viewer'},{role:'office_manager'},{role:'manager',access_scope:'triovist'},{role:'manager',access_scope:'standard',name:'Другой менеджер'}])test('special start page and permissions are retained: '+JSON.stringify(p),async()=>{
 const f=fixture({profile:p});await flush();assert.equal(f.root(),undefined);assert.equal(f.calls.length,0);f.context.buildDashboard();assert.equal(f.baseCalls(),1);assert.ok(!f.page.classList.contains('cc-installed'));
});
test('all navigation uses existing goPage, and original dashboard is recoverable',async()=>{
 const f=fixture();await flush();f.click('Открыть маршруты');assert.equal(f.navigate.at(-1).page,'routes-boss');
 f.click('Открыть продажи');assert.equal(f.navigate.at(-1).page,'sales');
 const b={hasAttribute:k=>k==='data-cc-legacy'};f.root().events.click({target:{closest:()=>b}});
 assert.ok(!f.page.classList.contains('cc-installed'));assert.match(f.root().innerHTML,/Вернуться в Центр управления/);
 f.root().events.click({target:{closest:()=>b}});assert.ok(f.page.classList.contains('cc-installed'));
});
test('Home shows operational work and does not request receipts or the annual sales chart',async()=>{
 const f=fixture({receipts:Array.from({length:1003},(_,i)=>({id:'r'+i,amount:1,document_at:'2026-11-12T12:00:00Z'}))});await flush();
 assert.equal(f.calls.filter(x=>x.table).length,0);
 assert.doesNotMatch(f.root().innerHTML,/Поступления|cc-year-chart/);
 assert.match(f.root().innerHTML,/Просроченные задачи/);
 assert.match(f.root().innerHTML,/Просроченная задолженность/);
});
test('new month clears previous source data and sends the exact month to both sales sources',async()=>{
 const f=fixture();await flush();f.root().events.change({target:{matches:()=>true,value:'2026-10'}});await flush();
 assert.ok(f.calls.some(x=>x.name==='crm_control_sales_summary_v1'&&x.args.p_month==='2026-10'));
 assert.ok(f.calls.some(x=>x.name==='crm_control_triovist_month_v1'&&x.args.p_month==='2026-10-01'));
 assert.match(f.root().innerHTML,/октябрь 2026/);
 assert.match(f.root().innerHTML,/не удалось прочитать/,'wrong-month fixture responses are rejected');
});
test('late response after logout/account switch cannot paint or chain reads into the new session',async()=>{
 let resolve;const waiting=new Promise(r=>resolve=r);
 const f=fixture({rpc:(name)=>name==='crm_control_sales_summary_v1'?waiting:Promise.resolve({data:sampleTri})});
 f.context.currentUser={id:'next'};f.context.currentProfile={id:'next',role:'auditor'};f.page.classList.remove('active');resolve({data:sampleKpi});await flush();
 assert.equal(f.calls.filter(x=>x.name==='crm_pdz360_daily_v1').length,0);
 assert.equal(f.calls.filter(x=>x.table).length,0);
 assert.ok(!f.root().innerHTML.includes('1 400'));
});
test('leaving home stops subsequent source requests; repeated home renders share loaded results',async()=>{
 const f=fixture();await flush();const count=f.calls.length;f.context.buildDashboard();await flush();assert.equal(f.calls.length,count);
 let resolve;const wait=new Promise(r=>resolve=r);const other=fixture({rpc:name=>name==='crm_control_sales_summary_v1'?wait:Promise.resolve({data:sampleTri})});
 other.page.classList.remove('active');resolve({data:sampleKpi});await flush();assert.equal(other.calls.filter(x=>x.name==='crm_pdz360_daily_v1').length,0);
});
test('core readiness accessor is read-only and preserves refresh errors instead of treating cache fallback as success',()=>{
 const code=read('assets/05-performance-core.js');const start=code.indexOf('window.crmCoreResourceStatusV1=function'),end=code.indexOf('\n};',start)+3;
 const ctx={window:{},states:new Map([['tasks',{status:'ready',loadedAt:3,refreshing:false,error:Error('offline')} ]])};vm.runInNewContext(code.slice(start,end),ctx);
 const before=ctx.states.get('tasks');assert.equal(ctx.window.crmCoreResourceStatusV1('tasks').error,'offline');assert.equal(ctx.window.crmCoreResourceStatusV1('missing').status,'idle');assert.equal(ctx.states.size,1);assert.equal(ctx.states.get('tasks'),before);
});
test('three financial arrivals reuse one route calculation and never build hidden legacy lists',async()=>{
 const f=fixture();await flush();assert.equal(f.routeCalls(),1);assert.equal(f.baseCalls(),0);
 assert.equal(f.calls.filter(x=>x.name||x.table).length,3);
 f.context.buildDashboard();await flush();assert.equal(f.baseCalls(),0);assert.equal(f.nativeCalls(),1);
 f.context.buildDashboard();await flush();assert.equal(f.nativeCalls(),1,'native/GPS hooks are not restarted on every render');
 const legacy={hasAttribute:k=>k==='data-cc-legacy'};f.root().events.click({target:{closest:()=>legacy}});assert.equal(f.baseCalls(),1);
});
test('selected month and aggregate scope reach Lera without any browser financial facts',async()=>{
 const f=fixture();await flush();const api=f.context.RESANTA_CONTROL_CENTER_V1;
 const result=api.prepareAgentRequest('Почему здесь такой процент?',{manager:'Руднев',month:'2026-01'});
 assert.equal(result.memory.month,'2026-11');assert.equal(result.memory.branch,'Витебск');assert.equal(result.memory.manager,'');
 assert.match(result.question,/Триовист/);assert.match(result.question,/не подтверждение цифр/);
 assert.doesNotMatch(result.question,/140|148|72000|1.?400|Клиент|<script>/);
 assert.equal(api.prepareAgentRequest('Какие здесь продажи за октябрь 2026?',{}).memory.month,'2026-10');
 assert.equal(api.prepareAgentRequest('Привет, как дела?',{}).question,'Привет, как дела?');
 assert.equal(api.prepareAgentRequest('Мне здесь грустно',{}).question,'Мне здесь грустно');
 assert.equal(api.prepareAgentRequest('Создай здесь задачу',{}).question,'Создай здесь задачу');
 assert.ok(api.prepareAgentRequest('Почему здесь процент? '+'а'.repeat(2350),{}).question.length<=2400);
 f.page.classList.remove('active');const m={month:'2025-01'};assert.equal(api.prepareAgentRequest('Почему здесь такой процент?',m).memory,m);
});
test('field context never adds colleagues or Triovist to the question',async()=>{
 const f=fixture({profile:{id:'field',role:'manager',name:'Шкуран',email:'shkuran@resanta.ru'},kpi:{...sampleKpi,sales:[sampleKpi.sales[0]]}});await flush();
 const r=f.context.RESANTA_CONTROL_CENTER_V1.prepareAgentRequest('Что здесь по плану?',{});assert.match(r.question,/Только мои показатели/);assert.doesNotMatch(r.question,/Триовист|Руднев|Ачинович/);
});
test('all three existing adapters pass prepared context through the same JWT-protected endpoint',()=>{
 for(const p of ['assets/143-resanta-ai360-unified-dialog-v1.js','assets/147-resanta-ai360-staff-unified-dialog-v1.js','assets/210-resanta-agent360-single-entry-v1.js']){
  const code=read(p);assert.match(code,/prepareAgentRequest/);assert.match(code,/functions.invoke\(ENDPOINT/);assert.doesNotMatch(code,/service_role|skipAuth|bypass/);
 }
 assert.match(read('assets/221-lera360-voice-navigation-v1.js'),/центр\(\?:а\|е\)\?/);
 const native=read('assets/02-mobile-gps-base.js');assert.match(native,/window.crmDashboardNativeHooksV1=v19DashboardNativeHooks/);
 assert.match(native,/buildDashboard=function\(\)\{_v19BuildDashboardBase\(\);v19DashboardNativeHooks\(\);\}/);
});
test('previous compact result paints immediately after reload, is marked stale, and is bound to actor/region',async()=>{
 const values=new Map();const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 let clock=Date.now();class Clock extends Date{static now(){return clock}}
 const first=fixture({sessionStorage:storage,Date:Clock});await flush();
 const saved=JSON.parse(values.get('crm_control_center_v2:owner'));assert.equal(saved.version,3);assert.ok(values.get('crm_control_center_v2:owner').length<32000);
 clock+=240000;
 const next=fixture({sessionStorage:storage,Date:Clock,rpc:()=>new Promise(()=>{}),setTimeout:()=>1,clearTimeout(){}});
 assert.match(next.root().innerHTML,/80%/);assert.match(next.nodes.get('cc-refresh-status').innerHTML,/последние данные/);
 const other=fixture({sessionStorage:storage,Date:Clock,profile:{id:'other'},rpc:()=>new Promise(()=>{}),setTimeout:()=>1,clearTimeout(){}});assert.ok(!/>80%</.test(other.root().innerHTML));
 const changed=fixture({sessionStorage:storage,Date:Clock,profile:{region:'Другой филиал'},rpc:()=>new Promise(()=>{}),setTimeout:()=>1,clearTimeout(){}});assert.ok(!/>80%</.test(changed.root().innerHTML));
});
test('timeouts finish loading, abort the request, allow explicit retry and ignore a late old response',async()=>{
 const timers=new Map();let timerId=0,salesCalls=0,resolveOld;
 const old=new Promise(r=>resolveOld=r);
 const f=fixture({setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId},clearTimeout:id=>timers.delete(id),rpc:name=>{
  if(name==='crm_control_sales_summary_v1'){salesCalls++;return salesCalls===1?old:Promise.resolve({data:sampleKpi});}
  return Promise.resolve({data:name==='crm_control_triovist_month_v1'?sampleTri:samplePdz});
 }});await flush();
 for(const [id,t] of [...timers]){timers.delete(id);t.fn();}await flush();
 assert.match(f.nodes.get('cc-refresh-status').innerHTML,/Повторить загрузку/);
 f.context.buildDashboard();await flush();assert.equal(salesCalls,1,'timeout has cooldown, not a retry storm');
 f.nodes.get('cc-refresh-status').events.click({target:{closest:()=>({hasAttribute:k=>k==='data-cc-refresh'})}});await flush();assert.equal(salesCalls,2);assert.match(f.root().innerHTML,/80%/);
 resolveOld({data:{...sampleKpi,sales:[{manager_name:'Шкуран',shipment:99999999,shipment_plan:1}]}});await flush();assert.ok(!f.root().innerHTML.includes('99999999'));
});
test('an explicit permission denial removes the cached source instead of showing it as a network fallback',async()=>{
 let denied=false;const values=new Map();const storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 const f=fixture({sessionStorage:storage,rpc:name=>Promise.resolve(denied&&name==='crm_control_sales_summary_v1'?{error:{code:'42501',message:'Нет доступа'}}:{data:name==='crm_control_sales_summary_v1'?sampleKpi:name==='crm_control_triovist_month_v1'?sampleTri:samplePdz})});
 await flush();denied=true;f.context.RESANTA_CONTROL_CENTER_V1.refresh();await flush();
 assert.match(f.root().innerHTML,/Всего · неполные данные/);assert.equal(JSON.parse(values.get('crm_control_center_v2:owner')).slots.sales,undefined);
});
for(const tier of ['director','staff'])test('real '+tier+' bridge sends selected screen month through the existing normalized server contract',async()=>{
 const owner='544fb1e2-ef70-44de-bc62-e0e1596a4bfc',field='4fd79fa0-232d-4768-8099-25f47923cc4f';
 const f=fixture({profile:tier==='director'?{id:owner}:{id:field,role:'manager',name:'Шкуран',email:'shkuran@resanta.ru'}});await flush();
 let captured;const c=f.context;c.navigator={userAgent:'Mac'};c.addEventListener=()=>{};
 c.crmAI360GreetingV1=()=>c.currentProfile;c.crmAI360StaffIdentityV1=()=>({...c.currentProfile,tier:'field_manager'});
 c.db.auth={getSession:async()=>({data:{session:{access_token:'own-session-fixture'}}})};c.db.functions={invoke:async(endpoint,args)=>{assert.equal(endpoint,'crm-ai360-agent-v1');captured=args.body;return {error:{message:'captured-fixture'}}}};
 vm.runInContext(read(tier==='director'?'assets/143-resanta-ai360-unified-dialog-v1.js':'assets/147-resanta-ai360-staff-unified-dialog-v1.js'),c);
 const ui={answer(){},textStatus(){},authorized:()=>true,show(){},setStatus(){}};
 (tier==='director'?c.crmAI360UnifiedDialogHandleV1:c.crmAI360BranchUnifiedHandleV1)('Почему здесь такой процент?',ui);await flush();
 assert.equal(captured.memory.month,'2026-11');assert.match(captured.question,/Контекст интерфейса/);
 const normalized=normalizeAgentRequest(captured,{tier:tier==='director'?'network_director':'field_manager',endpoint:'existing-jwt-gateway'});
 assert.equal(normalized.payload.memory.month,'2026-11');assert.match(normalized.payload.question||normalized.payload.message,/Контекст интерфейса/);
 if(tier==='staff')assert.doesNotMatch(captured.question,/Триовист/);
});

test('task counter and click use the unified task service instead of old hidden filters',async()=>{const f=fixture();let opened=0;f.context.RESANTA_TASKS_ROUTE_V4={preserveHistory:()=>true,ensure(){},ready:()=>true,revision:()=>991,overview:()=>[{id:'old-a'},{id:'old-b'},{id:'new-c'}],overdue:t=>t.id!=='new-c',openOverdue(){opened++;}};f.context.RESANTA_CONTROL_CENTER_V1.refresh();await flush();assert.match(f.root().innerHTML,/Просроченные задачи<\/span><strong>2<\/strong>/);const match=f.root().innerHTML.match(/data-cc-action="([^"]+)"[^>]*><span>Просроченные задачи/);assert.ok(match);controlClick(f,'data-cc-action',{ccAction:match[1]});assert.equal(opened,1);});
