import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../assets/38-payment-registry-v23623.js',import.meta.url),'utf8');
const sql=readFileSync(new URL('../supabase/migrations/20261111094500_payment_registry_history_readonly_v1.sql',import.meta.url),'utf8');
const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');

test('registry new UI is syntactically valid, keeps existing operations and correct numbers',()=>{
 assert.doesNotThrow(()=>new vm.Script(source));
 assert.match(source,/function paymentHelp\(d\)/);
 assert.match(source,/function historyView\(result\)/);
 assert.match(source,/function openHistory\(id\)/);
 assert.match(source,/payment_registry_history_v1/);
 assert.match(source,/function createPayment\(submit\)/);
 assert.match(source,/payment_registry_create_v2/);
 assert.match(source,/payment_registry_decide_v1/);
 assert.match(source,/payment_registry_mark_paid_v1/);
 assert.match(source,/payment_registry_list_v2/);
 assert.match(source,/payment_registry_dashboard_v2/);
 assert.match(source,/pr-status-filter/);
 assert.match(source,/pr-rows-toggle/);
 assert.match(source,/data-history/);
 assert.match(source,/role="dialog" aria-modal="true"/);
 assert.match(source,/Оплачено · <b>/);
 assert.doesNotMatch(source,/Лера · Что важно|Этапы оплаты/);
 assert.match(index,/38-payment-registry-v23623\.js\?v=20261111-history360-1/);
});

test('history is fetched on user click only, with server-side authorization',()=>{
 const a=source.indexOf("async function openHistory(id)");
 const b=source.indexOf("function renderShell()",a);
 const fn=source.slice(a,b);
 assert.match(fn,/if\(!ctx\?\.can_view\|\|!id\)return/);
 assert.match(fn,/readRpc\('payment_registry_history_v1',\{p_id:id\}\)/);
 assert.match(source,/querySelectorAll\('\[data-history\]'\)/);
 assert.match(source,/const esc=v=>/);
 assert.match(sql,/if auth\.uid\(\) is null or not public\.payment_registry_can_view\(\)/);
 assert.match(sql,/where p\.id=p_id/);
 assert.match(sql,/where a\.payment_id=p_id/);
 assert.match(sql,/where f\.payment_id=p_id/);
 assert.match(sql,/revoke all on function public\.payment_registry_history_v1\(uuid\) from public, anon/);
 assert.match(sql,/grant execute on function public\.payment_registry_history_v1\(uuid\) to authenticated, service_role/);
 assert.doesNotMatch(sql,/\b(?:update|delete|insert|truncate)\s+public\./i);
});

test('current approval, payment and document rights stay in original server RPCs',()=>{
 assert.match(source,/function localMaybeAllowed\(\)/);
 assert.match(source,/ctx\?\.can_create/);
 assert.match(source,/ctx\?\.can_approve/);
 assert.match(source,/ctx\?\.can_pay/);
 assert.match(source,/function openFile\(path\)/);
 assert.match(source,/createSignedUrl\(path,300\)/);
 assert.doesNotMatch(sql,/create\s+policy|grant\s+select\s+on/i);
});

test('carrier cards expose the ratio independently of hidden invoice columns on phones',()=>{
 const summary=source.slice(source.indexOf('async function loadTransportSummary'),source.indexOf('async function loadTransportRows'));
 assert.match(summary,/<article class="pr-transport-carrier">/);
 assert.match(summary,/Доля расхода <strong/);
 assert.match(summary,/transportMark\(c\)/);
 assert.doesNotMatch(summary,/class="pr-table"|<td/);
});

const executorSource=readFileSync(new URL('../assets/76-payment-executor-only-v23692.js',import.meta.url),'utf8');
const core=readFileSync(new URL('../assets/01-crm-core.js',import.meta.url),'utf8');
const {parseHTML}=await import(process.env.CRM_DOM_MODULE||'linkedom');
const settle=async()=>{for(let i=0;i<35;i++)await Promise.resolve()};

function executorFixture(){
 const {window:dom,document}=parseHTML('<html><head></head><body><div id="login-wrap"></div><div id="app">'+
  '<span id="user-name"></span><span id="topbar-title"></span><button id="nav-budgets" class="nav-item"></button>'+
  '<div id="loading-overlay"></div><div id="main-content"></div></div></body></html>');
 const window={addEventListener:dom.addEventListener.bind(dom)};
 const calls=[];
 let paid=false,failDashboard=false,transientFailure=false,timeoutFailure=false;
 const base={id:'test-payment',description:'Проверочный счёт',amount:100,currency:'BYN',expense_type:'office'};
 const ctx=vm.createContext({
  window,document,Date,Intl,AbortController,CSS:{escape:id=>id},console,
  setTimeout:(fn,ms)=>{if(ms===700||(ms===24000&&timeoutFailure))queueMicrotask(fn);return 1},clearTimeout(){},
  currentProfile:{id:'executor',name:'Исполнитель',role:'payment_executor',region:'Витебск'},
  currentUser:{id:'executor'},clearRestoredMainSearches(){},
  goPage(name){for(const page of document.querySelectorAll('.page'))page.classList.toggle('active',page.id==='page-'+name)},
  db:{async rpc(name,args){
   calls.push([name,args]);
   if(name==='payment_registry_context_v1')return {data:{can_view:true,can_pay:true}};
   if(name==='payment_registry_bootstrap_v1'){
    if(timeoutFailure){timeoutFailure=false;return new Promise(()=>{})}
    if(transientFailure){transientFailure=false;return {error:{message:'Failed to fetch'}}}
    if(failDashboard){failDashboard=false;return {error:{message:'Временный обрыв'}}}
    const status=paid?'paid':'approved',selection=args.p_status??'approved';
    return {data:{context:{can_view:true,can_pay:true},status:selection,dashboard:{total_count:1,approved_count:Number(!paid),paid_count:Number(paid)},list:{rows:!selection||selection===status?[{...base,status}]:[]}}};
   }
   if(name==='payment_registry_dashboard_v2'){
    if(failDashboard){failDashboard=false;return {error:{message:'Временный обрыв'}}}
    return {data:{total_count:1,approved_count:Number(!paid),paid_count:Number(paid)}};
   }
   if(name==='payment_registry_list_v2'){
    const status=paid?'paid':'approved';
    return {data:{rows:args.p_status===status?[{...base,status}]:[]}};
   }
   if(name==='payment_registry_mark_paid_v1'){paid=true;return {data:{ok:true,status:'paid'}}}
   throw new Error(name);
  }}
 });
 window.crmFastBootstrapV22733=()=>{throw new Error('Общая загрузка не нужна для исполнителя')};
 vm.runInContext(source,ctx);
 const startApp=core.slice(core.indexOf('async function startApp()'),core.indexOf('// Кнопка "Повторить загрузку"'));
 vm.runInContext(startApp,ctx);
 vm.runInContext(executorSource,ctx);
 const start=async()=>{await ctx.startApp();await settle()};
 return {window,document,calls,start,breakNextDashboard:()=>{failDashboard=true},breakNextRead:()=>{transientFailure=true},timeoutNextRead:()=>{timeoutFailure=true}};
}

test('executor initial login opens the approved queue and survives a failed refresh',async()=>{
 const f=executorFixture();await f.start();
 assert.equal(f.document.getElementById('loading-overlay').style.display,'none');
 assert(f.document.getElementById('page-payment-registry').classList.contains('active'));
 assert.equal(f.document.getElementById('nav-budgets').style.display,'none');
 assert(f.document.querySelector('#pr-body [data-paid]'));
 assert.equal(f.document.querySelector('[data-approve],#pr-create-submit'),null);
 f.breakNextDashboard();
 await f.window.RESANTA_PAYMENT_REGISTRY_V23623.open(true);
 assert.match(f.document.getElementById('pr-feedback').textContent,/Временный обрыв/);
 assert(f.document.querySelector('#pr-body [data-paid]'));
 assert.equal(f.document.getElementById('nav-payment-registry').style.display,'flex');
 await f.document.getElementById('pr-retry').onclick();
 await settle();
 assert.equal(f.document.getElementById('pr-retry'),null);
});

test('payment follows in-page confirmation once and then appears under the paid status filter',async()=>{
 const f=executorFixture();await f.start();
 f.document.querySelector('#pr-body [data-paid]').onclick();
 assert.equal(f.calls.filter(([name])=>name==='payment_registry_mark_paid_v1').length,0);
 f.document.getElementById('pr-paid-comment').value='Поручение №1';
 const confirm=f.document.getElementById('pr-confirm-paid').onclick;
 await Promise.all([confirm(),confirm()]);
 await settle();
 assert.equal(f.calls.filter(([name])=>name==='payment_registry_mark_paid_v1').length,1);
 assert.equal(f.document.querySelector('#pr-body [data-paid]'),null);
 const filter=f.document.getElementById('pr-status-filter');
 filter.querySelector('[value="paid"]').setAttribute('selected','');
 filter.querySelector('[value="approved"]').removeAttribute('selected');
 filter.onchange();
 await settle();
 assert.match(f.document.getElementById('pr-body').textContent,/Проверочный счёт/);
});

test('transient transport error retries the combined read automatically, never the paid mutation',async()=>{
 const f=executorFixture();await f.start();const before=f.calls.filter(([name])=>name==='payment_registry_bootstrap_v1').length;
 f.breakNextRead();await f.window.RESANTA_PAYMENT_REGISTRY_V23623.open(true);await settle();
 assert(f.document.querySelector('#pr-body [data-paid]'));
 assert.equal(f.calls.filter(([name])=>name==='payment_registry_bootstrap_v1').length-before,2);
 assert.equal(f.calls.filter(([name])=>name==='payment_registry_mark_paid_v1').length,0);
 assert.equal(f.document.getElementById('pr-retry'),null);
});

test('a hung read times out, retries once and restores the approved queue',async()=>{
 const f=executorFixture();await f.start();const before=f.calls.filter(([name])=>name==='payment_registry_bootstrap_v1').length;
 f.timeoutNextRead();await f.window.RESANTA_PAYMENT_REGISTRY_V23623.open(true);await settle();
 assert(f.document.querySelector('#pr-body [data-paid]'));
 assert.equal(f.calls.filter(([name])=>name==='payment_registry_bootstrap_v1').length-before,2);
});

test('only Krishtal can open the payment registry from the Triovist manager router',()=>{
 const tri=readFileSync(new URL('../assets/03-triovist-routes.js',import.meta.url),'utf8');
 const start=tri.indexOf('const baseGoPage=goPage;goPage=function(p,title)');
 const router=tri.slice(start,tri.indexOf(';const baseBuildDashboard=buildDashboard',start));
 const calls=[];let email='krishtal_na@resanta.ru';
 const ctx=vm.createContext({goPage:(p)=>calls.push(p),window:{},triIsManager:()=>true,triEmail:()=>email,TRI_KRISHTAL_EMAIL:'krishtal_na@resanta.ru',triApplyAccessUi(){},triLoaded:false});
 vm.runInContext(router,ctx);ctx.goPage('payment-registry','Оплаты');assert.equal(calls.at(-1),'payment-registry');
 email='aleksandrenko_av@resanta.ru';ctx.goPage('payment-registry','Оплаты');assert.equal(calls.at(-1),'triovist');
});
