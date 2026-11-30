import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const {parseHTML}=await import(process.env.CRM_DOM_MODULE||'linkedom');
const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const director={id:'director',role:'boss',region:'Витебск'};
const manager={id:'manager',name:'Руднев',role:'manager',region:'Витебск'};
const day='2026-11-30';
const client={id:'client',name:'Тестовый магазин',address:'Адрес 1',manager_name:manager.name,region:'Витебск'};
const visit={id:'visit',client_id:client.id,date:day,manager_name:manager.name,result:'Переговоры',text:'Обсудили сроки закупки.'};
const plan={id:'plan',client_id:client.id,visit_date:day,manager_name:manager.name,address:client.address,approved:true};
const snapshot={ledger:{visits:[visit],plans:[plan],visitMatches:new Map([[visit.id,{plan}]]),planMatches:new Map([[plan.id,{visit}]])}};

function harness(profile=director){
 const {document,window}=parseHTML('<html><body><main id="page-visits" class="active"><div id="visits-desk-v1"></div><div id="visits-legacy-v1"></div></main><div id="task-report"></div></body></html>');
 let saved=null;
 const calls=[];
 class FixtureDate extends Date{
  constructor(...args){super(...(args.length?args:[day+'T12:00:00Z']));}
 }
 class FixtureFormData{
  constructor(form){this.fields=[...form.querySelectorAll('textarea')].map(field=>[field.getAttribute('name'),field.value]);}
  [Symbol.iterator](){return this.fields[Symbol.iterator]();}
 }
 const ctx=vm.createContext({
  document,currentProfile:profile,Date:FixtureDate,FormData:FixtureFormData,crypto:globalThis.crypto,
  addEventListener:window.addEventListener.bind(window),dispatchEvent:window.dispatchEvent.bind(window),CustomEvent:window.CustomEvent,
  allClients:[client],allUsers:[director,manager],visitManagerName:v=>v.manager_name,visitDate:v=>v.date,
  visitResultEvidence:()=>({ok:true}),routePlanExcusedByAbsence:()=>false,
  weekBounds:()=>({start:day,end:'2026-12-06'}),
  db:{rpc:async(name,args={})=>{
   calls.push({name,args});
   if(name==='crm_visit_review_list_v2')return {data:saved?[saved]:[]};
   if(name==='crm_visit_review_get_v2')return {data:{review:saved,visit:args.p_task?null:visit,
    can_close:true,potential_open:Boolean(args.p_task),history:{visits:[{id:'older',date:'2026-11-17',text:'Запросили остатки',scope:'client'}]}}};
   if(name==='crm_visit_review_save_v2'){
    saved={id:'review',visit_id:args.p_visit,task_id:args.p_task,client_name:client.name,manager_name:manager.name,source_day:day,
      fact:args.p_fact,objection:args.p_objection,agreement:args.p_agreement,closed_at:args.p_close?day+'T12:10:00Z':null};
    return {data:{review:saved,potential_closed:Boolean(args.p_task&&args.p_close)}};
   }
   return {data:{reviews:saved?.closed_at?[{...saved,discussed_on:day}]:[]}};
  }}
 });
 ctx.window=ctx;
 ctx.renderVisits=()=>ctx.crmVisitsDeskV1.render(snapshot);
 for(const asset of ['assets/312-visits-desk-v1.js','assets/313-visit-review-v2.js'])vm.runInContext(read(asset),ctx);
 const selector=value=>document.querySelector(value);
 const click=value=>selector(value).dispatchEvent(new window.Event('click',{bubbles:true}));
 const submit=(root,value)=>{
  const form=selector(root+' form'),event=new window.Event('submit',{bubbles:true,cancelable:true});
  Object.defineProperty(event,'submitter',{value:form.querySelector('button[value='+value+']')});
  form.dispatchEvent(event);
 };
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 return {ctx,selector,click,submit,flush,calls};
}

test('director records agreement directly on the visit; weekly view and journal stay accessible',async()=>{
 const {ctx,selector,click,submit,flush,calls}=harness();
 const index=read('index.html');
 assert.match(index,/id="visits-desk-v1" hidden[\s\S]*id="visits-legacy-v1"[\s\S]*id="visits-list"/);
 assert(!index.includes('visit-desk-route-followups'));
 assert.equal(ctx.renderVisits(),true);
 await flush();
 assert.match(selector('.vd-detail').textContent,/Обсудили сроки закупки/);
 assert.equal(selector('.vd-detail input[type=date]'),null);
 assert.doesNotMatch(selector('.vd-detail').textContent,/Назначить следующий шаг/);
 selector('[name=fact]').value='Директор и менеджер обсудили запас';
 submit('.vd-detail','close');
 assert.equal(calls.filter(x=>x.name==='crm_visit_review_save_v2').length,0);
 selector('[name=agreement]').value='Сверить потребность перед пробной поставкой';
 submit('.vd-detail','draft');
 await flush();
 assert.equal(calls.find(x=>x.name==='crm_visit_review_save_v2').args.p_close,false);
 submit('.vd-detail','close');
 await flush();
 const request=calls.filter(x=>x.name==='crm_visit_review_save_v2').at(-1).args;
 assert.equal(request.p_agreement,'Сверить потребность перед пробной поставкой');
 assert.equal(request.p_visit,visit.id);
 assert.equal(request.p_close,true);
 assert.match(selector('.vd-detail').textContent,/разбор закрыт/u);
 click('[data-view=week]');
 assert.match(selector('.vd-week').textContent,/Подтверждено по маршруту1 из 1/);
 click('[data-view=journal]');
 assert.equal(selector('#visits-legacy-v1').hidden,false);
 assert.equal(ctx.renderVisits(),false);
});

test('potential task without current visit shows older contacts and can close without a date',async()=>{
 const {ctx,selector,submit,flush,calls}=harness();
 ctx.crmVisitReviewV2.mount(selector('#task-report'),{taskId:'potential'});
 await flush();
 assert.match(selector('#task-report').textContent,/пока нет записи визита/);
 assert.match(selector('#task-report').textContent,/17.11.2026.*Запросили остатки/s);
 assert.equal(selector('#task-report input[type=date]'),null);
 selector('#task-report [name=fact]').value='Менеджер показал товар';
 selector('#task-report [name=agreement]').value='Обсудили пробную закупку';
 submit('#task-report','close');
 await flush();
 assert.equal(calls.find(call=>call.name==='crm_visit_review_save_v2').args.p_task,'potential');
 assert.match(await ctx.crmVisitReviewV2.routeHistory('next','client'),/Обсудили пробную закупку/);
});

test('manager keeps the existing visits journal and cannot see a director close button',async()=>{
 const {ctx,selector,flush,calls}=harness(manager);
 assert.equal(ctx.renderVisits(),false);
 assert.equal(selector('#visits-legacy-v1').hidden,false);
 assert.deepEqual(calls,[]);
 ctx.crmVisitReviewV2.mount(selector('#task-report'),{taskId:'potential'});
 await flush();
 assert.equal(selector('#task-report form'),null);
});
