import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {webcrypto} from 'node:crypto';
import {analysisValue,digestText,cleanContext,INSTRUCTIONS,attachmentMime} from '../supabase/functions/crm-support-worker-v1/domain.mjs';
const {parseHTML}=await import(process.env.CRM_DOM_MODULE||'linkedom');
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r))};
function fixture(options={}){const {document}=parseHTML('<html><body><div id="app"><div class="topbar"><span id="topbar-title">Задачи</span></div><div class="sidebar"></div></div></body></html>');const calls=[],intervals=[];const ctx={document,console,Date,Intl,Map,Set,Promise,URL,URLSearchParams,Blob,FormData,crypto:webcrypto,navigator:{userAgent:'test'},location:{search:''},setTimeout,clearTimeout,setInterval:f=>intervals.push(f),currentProfile:{id:'employee'},db:{rpc:async(name,args)=>{calls.push({name,args});if(options.rpc)return options.rpc(name,args);return {data:{allowed:true,approver:!!options.boss}}},from:(table)=>{if(options.from)return options.from(table);const chain=new Proxy({},{get:(o,k)=>k==='then'?resolve=>resolve({data:[],count:0}):()=>chain});return chain}}};ctx.window=ctx;vm.createContext(ctx);vm.runInContext(fs.readFileSync('assets/288-support-v1.js','utf8'),ctx);return {ctx,document,calls,intervals}}
test('malformed analysis cannot become an approvable plan',()=>{assert.throws(()=>analysisValue({summary:'x'}));assert.throws(()=>analysisValue({summary:'x',proposal:'',verification:'x',questions:''}));assert.equal(analysisValue({summary:' x ',proposal:'check',verification:'test',questions:''}).summary,'x')});
test('context excludes tokens and arbitrary payload',()=>assert.deepEqual(cleanContext({page:'tasks',token:'secret',url:'?token=secret'}),{page:'tasks'}));
test('model treats tickets as untrusted and cannot approve',()=>{assert.match(INSTRUCTIONS,/недоверенные данные/);assert.match(INSTRUCTIONS,/Не вызывай инструменты/);assert.match(INSTRUCTIONS,/Никто кроме Александра/)});
test('digest fits Telegram',()=>{const t=Array.from({length:100},(_,i)=>({id:String(i),number:i,section:'Задачи',description:'x'.repeat(300),revision:1}));assert.ok(digestText('2026-11-16',t,[]).length<=3900);assert.match(digestText('2026-11-16',[],[]),/Открытых обращений нет/)});
test('denied user has no entry and cannot open via JS',async()=>{const f=fixture({rpc:()=>({error:{message:'FORBIDDEN'}})});await flush();assert.equal(f.document.getElementById('nav-support-v1'),null);await f.ctx.crmSupportV1.open();assert.equal(f.document.getElementById('support-v1'),null)});
test('employee quick form carries page and has no approval UI',async()=>{const f=fixture();await flush();await f.ctx.crmSupportV1.open(true);assert.match(f.document.getElementById('support-v1').textContent,/Страница: Задачи/);assert.equal(f.document.querySelector('[data-reports]'),null);assert.ok(f.document.querySelector('[name=description]'));});
test('approver has reports',async()=>{const f=fixture({boss:true});await flush();await f.ctx.crmSupportV1.open(true);assert.ok(f.document.querySelector('[data-reports]'));});
test('account switch removes previous open support',async()=>{const f=fixture();await flush();await f.ctx.crmSupportV1.open(true);f.ctx.currentProfile={id:'other'};await f.intervals[0]();assert.equal(f.document.getElementById('support-v1'),null)});
test('late access response cannot attach UI to another account',async()=>{let done;const f=fixture({rpc:()=>new Promise(r=>done=r)});f.ctx.currentProfile={id:'other'};done({data:{allowed:true,approver:true}});await flush();assert.equal(f.document.getElementById('nav-support-v1'),null)});
test('module leaves business navigation and data alone',()=>{const s=fs.readFileSync('assets/288-support-v1.js','utf8');assert.doesNotMatch(s,/goPage\s*=|from\(['"](?:tasks|clients|route_plans)['"]\)\.(?:update|delete|insert)/);assert.match(s,/epoch/)});

test('opening a changed ticket synchronizes its list status',async()=>{const ticket={id:'t1',number:1,status:'new',reporter_id:'employee',reporter_name:'Tester',description:'Test ticket',created_at:new Date().toISOString()};const f=fixture({from:table=>{let single=false;const chain=new Proxy({},{get:(o,k)=>k==='then'?resolve=>resolve({data:table==='crm_support_tickets_v1'?(single?{...ticket,status:'closed'}:[ticket]):[],count:1}):(...args)=>{if(k==='single')single=true;return chain}});return chain}});await flush();await f.ctx.crmSupportV1.open();const row=f.document.querySelector('[data-ticket]');assert.equal(row.querySelector('.sp-badge').textContent,'Принято');await row.onclick();assert.equal(row.querySelector('.sp-badge').textContent,'Подтверждено')});
test('attachment transport is a Blob for Supabase functions.invoke',()=>{const s=fs.readFileSync('supabase/functions/crm-support-worker-v1/index.ts','utf8');assert.match(s,/new Response\(blob,\{headers:.*'Content-Type':'application\/octet-stream'/)});

test('Excel attachment accepts Android generic MIME and validates the container signature',async()=>{
 const file=(bytes,name,type)=>Object.assign(new Blob([Uint8Array.from(bytes)],{type}),{name});
 assert.equal(await attachmentMime(file([0x50,0x4b,3,4],'Отгрузки.XLSX','application/octet-stream')),
   'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
 assert.equal(await attachmentMime(file([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1],'Отгрузки.xls','')),
   'application/vnd.ms-excel');
 assert.equal(await attachmentMime(file([1,2,3,4],'wrong.xlsx','application/zip')),null);
 assert.equal(await attachmentMime(file([1,2,3,4],'photo.jpg','image/jpeg')),'image/jpeg');
 const f=fixture();await flush();await f.ctx.crmSupportV1.open(true);
 assert.match(f.document.querySelector('[name=file]').getAttribute('accept'),/\.xlsx,\.xls/);
});

test('Lera opens the visible ticket by exact number without taking it into work',async()=>{
 const ticket={
  id:'ticket-11',number:11,status:'new',description:'Сверка остатков',
  reporter_id:'employee',reporter_name:'Менеджер',created_at:new Date().toISOString()
 };
 const filters=[];
 const f=fixture({from:table=>{
  let single=false,exact=false;
  const chain=new Proxy({},{get:(_,key)=>{
   if(key==='then')return resolve=>resolve({data:table==='crm_support_tickets_v1'?
    (single?ticket:exact?[ticket]:[]):[],count:exact?1:0});
   return (...args)=>{
    if(key==='single')single=true;
    if(key==='eq'||key==='ilike'){
     filters.push([table,key,...args]);
     if(key==='eq'&&args[0]==='number'&&args[1]===11)exact=true;
    }
    return chain;
   };
  }});
  return chain;
 }});
 await flush();
 await f.ctx.crmSupportV1.open(true);
 f.ctx.currentUser={id:'employee'};
 f.ctx.crmAI360GreetingV1=()=>({id:'employee'});
 vm.runInContext(fs.readFileSync('assets/221-lera360-voice-navigation-v1.js','utf8'),f.ctx);
 const out=[];
 assert.equal(f.ctx.crmAI360NavigateV1('Открой обращение № 11',{answer:message=>out.push(message)}),true);
 await flush();
 assert.equal(f.document.getElementById('sp-search').value,'№ 11');
 assert.match(f.document.querySelector('#sp-detail h3').textContent,/Обращение № 11/);
 assert.ok(filters.some(([table,method,column,value])=>
  table==='crm_support_tickets_v1'&&method==='eq'&&column==='number'&&value===11));
 assert.ok(filters.every(([,method])=>method!=='ilike'));
 assert.deepEqual(f.calls.map(x=>x.args.p_action),['access']);
 assert.match(out[0],/№ 11/);
});
