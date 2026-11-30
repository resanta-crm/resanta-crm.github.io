import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const {parseHTML}=await import(process.env.CRM_DOM_MODULE||'linkedom');
const source=readFileSync(new URL('../assets/312-visits-desk-v1.js',import.meta.url),'utf8');
const index=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const director={id:'director',name:'Руководитель',role:'boss',region:'Витебск'};
const manager={id:'m1',name:'Руднев',role:'manager',region:'Витебск'};
const fixtureDay='2026-11-30';
const client={id:'client',name:'Тестовый магазин',address:'Адрес 1',manager_name:manager.name};
const visit={id:'visit',client_id:client.id,date:fixtureDay,manager_name:manager.name,result:'Переговоры',text:'Уточнили сроки закупки.'};
const plan={id:'plan',client_id:client.id,visit_date:fixtureDay,manager_name:manager.name,address:client.address,approved:true};
const snapshot={visits:[visit],plans:[plan],ledger:{
  visits:[visit],plans:[plan],visitMatches:new Map([[visit.id,{plan}]]),planMatches:new Map([[plan.id,{visit}]])
}};

function harness(profile=director){
 const {document,window}=parseHTML('<html><body><main id="page-visits" class="active"><div id="visits-desk-v1"></div><div id="visits-legacy-v1"></div></main><div id="modal-quick-visit"><input id="qv-client-id"><section id="visit-desk-route-followups"></section></div></body></html>');
 let saved;
 const calls=[];
 class FixtureDate extends Date{
  constructor(...args){super(...(args.length?args:[fixtureDay+'T12:00:00Z']));}
 }
 class FixtureFormData{
  constructor(form){this.fields=[...form.querySelectorAll('[name]')].map(field=>[field.name||field.getAttribute('name'),field.value]);}
  [Symbol.iterator](){return this.fields[Symbol.iterator]();}
 }
 const ctx=vm.createContext({
  document,currentProfile:profile,Date:FixtureDate,FormData:FixtureFormData,crypto:globalThis.crypto,
  allClients:[client],allUsers:[director,manager],visitManagerName:v=>v.manager_name,visitDate:v=>v.date,
  visitResultEvidence:()=>({ok:true,reasons:[]}),routePlanExcusedByAbsence:()=>false,
  weekBounds:()=>({start:fixtureDay,end:'2026-12-06'}),
  db:{rpc:async(name,args={})=>{
   calls.push({name,args});
   if(name==='crm_visit_desk_evidence_v1')return {data:{orders:[],growth:[]}};
   if(name==='crm_visit_desk_list_v1')return {data:saved&&(!args.p_route||args.p_route===plan.id)?[saved]:[]};
   if(name==='crm_visit_desk_assign_v1'){
    saved={id:'f1',source_kind:args.p_kind,source_id:args.p_source,reason:args.p_reason,client_id:args.p_client,
      client_name:client.name,manager_name:manager.name,source_day:fixtureDay,state:'assigned',revision:1,action:args.p_action,due_date:args.p_due};
   }else if(args.p_command==='report'){
    saved={...saved,state:'reported',revision:2,report_outcome:args.p_outcome,report_note:args.p_note,report_next:args.p_next,report_date:args.p_next_date};
   }else{
    saved={...saved,state:'accepted',revision:3};
   }
   return {data:saved};
  }},
  openQuickVisit(clientId){
   document.getElementById('qv-client-id').value=clientId;
   document.getElementById('modal-quick-visit').classList.add('open');
  }
 });
 ctx.window=ctx;
 ctx.renderVisits=()=>ctx.crmVisitsDeskV1.render(snapshot);
 vm.runInContext(source,ctx);
 const selector=value=>document.querySelector(value);
 const click=value=>selector(value).dispatchEvent(new window.Event('click',{bubbles:true}));
 const submit=value=>selector(value).dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 return {ctx,selector,click,submit,flush,calls};
}

test('CRM includes the new visit desk and route form beside the existing journal and quick visit',()=>{
 assert.match(index,/id="visits-desk-v1" hidden[\s\S]*id="visits-legacy-v1"[\s\S]*id="visits-list"/);
 assert.match(index,/id="modal-quick-visit"[\s\S]*id="visit-desk-route-followups" hidden[\s\S]*id="qv-open-tasks"/);
 assert(index.lastIndexOf('312-visits-desk-v1.js')>index.lastIndexOf('287-tasks-route-v4.js'));
});

test('supervisor assigns a dated action, manager responds in the visit, supervisor accepts into history',async()=>{
 const {ctx,selector,click,submit,flush,calls}=harness();
 assert.equal(ctx.renderVisits(),true);
 await flush();
 assert.match(selector('.vd-detail').textContent,/Тестовый магазин.*следующего контакта/s);
 click('[data-view=week]');
 assert.match(selector('.vd-week').textContent,/Подтверждено по плану1 из 1/);
 click('[data-view=journal]');
 assert.equal(selector('#visits-legacy-v1').hidden,false);
 assert.equal(ctx.renderVisits(),false);
 click('[data-view=queue]');
 selector('[name=action]').value='Согласовать точную дату закупки';
 submit('form[data-form=assign]');
 await flush();
 assert.match(selector('.vd-detail').textContent,/Ждём ответ.*Согласовать точную дату закупки/s);
 assert.equal(calls.find(x=>x.name==='crm_visit_desk_assign_v1').args.p_source,visit.id);

 ctx.currentProfile=manager;
 ctx.renderVisits();
 await flush();
 assert.equal(selector('[data-view=week]'),null);
 ctx.openQuickVisit(client.id,fixtureDay,plan.id);
 await flush();
 const modal=selector('#visit-desk-route-followups');
 assert.match(modal.textContent,/Согласовать точную дату закупки/);
 const outcome=modal.querySelector('select');
 outcome.querySelector('option:nth-child(3)').selected=true;
 modal.querySelector('[name=note]').value='Клиент подтвердил закупку';
 modal.querySelector('[name=next]').value='Проверить поступление';
 submit('#visit-desk-route-followups form');
 await flush();
 assert.match(modal.textContent,/Ответ передан руководителю|Клиент подтвердил закупку/);
 const reported=calls.find(x=>x.args.p_command==='report');
 assert.equal(reported.args.p_outcome,'Переговоры');
 assert.equal(reported.args.p_note,'Клиент подтвердил закупку');
 assert.equal(reported.args.p_revision,1);

 ctx.currentProfile=director;
 ctx.renderVisits();
 await flush();
 click('[data-stage=follow]');
 assert.match(selector('.vd-detail').textContent,/Клиент подтвердил закупку/);
 click('[data-accept=f1]');
 await flush();
 assert.match(selector('.vd-detail').textContent,/Разбор завершён/);
 assert.equal(calls.find(x=>x.args.p_command==='accept').args.p_revision,2);
});

test('restricted roles keep the journal and make no new desk requests',async()=>{
 const {ctx,selector,flush,calls}=harness({...manager,access_scope:'triovist'});
 assert.equal(ctx.renderVisits(),false);
 await flush();
 assert.equal(selector('#visits-desk-v1').hidden,true);
 assert.equal(selector('#visits-legacy-v1').hidden,false);
 assert.deepEqual(calls,[]);
});
