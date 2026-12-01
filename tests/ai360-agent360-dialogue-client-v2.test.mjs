import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const OWNER='544fb1e2-ef70-44de-bc62-e0e1596a4bfc';
const PEER='a24954b8-2fe1-4852-b629-d8f351e1bd36';
const tick=()=>new Promise(r=>setImmediate(r));
function director(invoke,search='?leraPilot=dialogue2'){
 const user={id:OWNER},calls=[],answers=[],prepared=[],signals=[];
 const w={location:{search},addEventListener(){},crmAI360GreetingV1:()=>({id:user.id}),
  crmAI360ActionPrepareV2:q=>{prepared.push(q);return true;}};
 const context={window:w,currentUser:user,navigator:{userAgent:'Mac'},
  document:{getElementById:()=>({style:{display:'block'}}),addEventListener(){}},
  db:{auth:{getSession:async()=>({data:{session:{access_token:'test'}}})},
   functions:{invoke:async(name,{body,signal})=>{calls.push(body);signals.push(signal);return {data:{protocol:'lera_dialogue_v2',...await invoke(body)}};}}},
  console,Date,AbortController};
 vm.runInNewContext(fs.readFileSync('assets/143-resanta-ai360-unified-dialog-v1.js','utf8'),context);
 return {w,user,calls,answers,prepared,signals,ui:{answer:text=>answers.push(text),textStatus(){}}};
}
const chat={mode:'agent360_free_conversation_v1',answer:'Готова помочь, Александр.',
 answer_verified:false,read_only:true,intent:'free_conversation',domains_used:[]};
test('20 consecutive turns keep CRM context through casual replies with bounded history',async()=>{
 let n=0;
 const f=director(async()=>++n%2?{answer:'Проверены продажи Руднева за октябрь',memory:{domain:'sales',manager:'Руднев',month:'2026-10'}}:chat);
 for(let i=0;i<20;i++){
  assert.equal(f.w.crmAI360UnifiedDialogHandleV1(i===0?'Продажи Руднева за октябрь':i%2?'Спасибо, как дела?':'Сравни с сентябрём',f.ui),true);
  await tick();
 }
 assert.equal(f.answers.length,20);assert.equal(f.calls.length,20);
 assert.ok(f.calls.every(x=>x.protocol==='lera_dialogue_v2'&&x.history.length<=12));
 assert.equal(f.calls[2].memory.manager,'Руднев');
 assert.ok(f.calls[2].history.some(x=>x.content.includes('Руднева')));
});
test('semantic action opens existing preparation, never a commit',async()=>{
 const f=director(async()=>({mode:'agent360_action_request_v2',protocol:'lera_dialogue_v2',
  requires_confirmation:true,created:0,read_only:true,action_question:'Поставь Рудневу задачу проверить клиента'}));
 f.w.crmAI360UnifiedDialogHandleV1('Пусть он проверит этого клиента',f.ui);await tick();
 assert.deepEqual(f.prepared,['Поставь Рудневу задачу проверить клиента']);assert.equal(f.answers.length,0);
});
test('an old reply and conversation never cross into a different signed-in account',async()=>{
 let release;
 const f=director(()=>new Promise(resolve=>{release=resolve;}));
 f.w.crmAI360UnifiedDialogHandleV1('Продажи моего клиента',f.ui);await tick();
 f.user.id=PEER;
 release({answer:'PRIVATE OLD ANSWER',memory:{client:'PRIVATE CLIENT'}});await tick();
 assert.equal(f.answers.length,0);
 f.w.crmAI360UnifiedDialogHandleV1('Привет',f.ui);await tick();
 assert.equal(f.calls[1].history.length,0);assert.equal(f.calls[1].memory.client,undefined);
 release(chat);await tick();assert.equal(f.answers.length,1);
});
test('owner uses unified dialogue on the ordinary CRM URL',async()=>{
 const f=director(async()=>chat,'');f.w.crmAI360UnifiedDialogHandleV1('Привет',f.ui);await tick();
 assert.equal(f.calls[0].protocol,'lera_dialogue_v2');assert.equal(f.w.__resantaLeraDialogueV2,true);
});
test('approved executive uses unified dialogue without impersonating owner',async()=>{
 const f=director(async()=>chat);f.user.id=PEER;
 f.w.crmAI360UnifiedDialogHandleV1('Привет',f.ui);await tick();
 assert.equal(f.calls[0].protocol,'lera_dialogue_v2');assert.equal(f.w.__resantaLeraDialogueV2,true);
});
test('pilot analytical show requests reach the agent instead of being consumed as navigation',()=>{
 const calls=[],root={__resantaLeraDialogueV2:true};
 vm.runInNewContext(fs.readFileSync('assets/221-lera360-voice-navigation-v1.js','utf8'),{
 window:root,document:{getElementById:()=>null},currentUser:{id:OWNER}});
 assert.equal(root.crmAI360NavigateV1('Покажи продажи за сентябрь',{answer:x=>calls.push(x)}),false);
 assert.equal(root.crmAI360NavigateV1('Покажи проблемных клиентов',{answer:x=>calls.push(x)}),false);
 assert.equal(calls.length,0);
 const voice=fs.readFileSync('assets/134-resanta-voice-ai360-pilot-v1.js','utf8');
 const pilot=voice.indexOf('if(window.__resantaLeraDialogueV2===true&&');
 assert.ok(pilot>voice.indexOf('crmAI360ActionHandleV1?.'));
 assert.ok(pilot<voice.indexOf("typeof window.crmAI360TaskDraftsHandleV1"));
});

test('owner refuses a silent downgrade to the legacy chat',async()=>{const f=director(async()=>({protocol:'legacy',answer:'WRONG'}),'');f.w.crmAI360UnifiedDialogHandleV1('Продажи',f.ui);await tick();assert.equal(f.answers.includes('WRONG'),false);assert.match(f.answers[0],/Единый агент/);});

test('route preparation response opens exact batch and never generic write action',async()=>{const opened=[];const f=director(async()=>({mode:'route_task_prepare_v5',read_only:true,created:0,requires_confirmation:true,manager:'Руднев',date:'2026-11-17',route_ids:['r'],answer:'Подготавливаю маршрут',memory:{route_task_prepare:null}}));f.w.RESANTA_TASKS_ROUTE_V4={openAgentRoute:async d=>opened.push(d)};f.w.crmAI360UnifiedDialogHandleV1('Ты можешь поставить задачи Рудневу на 17 число?',f.ui);await tick();assert.equal(opened.length,1);assert.equal(opened[0].manager,'Руднев');assert.equal(opened[0].date,'2026-11-17');assert.deepEqual(f.prepared,[]);assert.match(f.answers[0],/Подготавливаю/);});

const workspace={mode:'agent360_workspace_v1',route_tier:'network_director',read_only:true,created:0,
 answer_verified:false,intent:'open_crm_workspace',workspace:{title:'Сверка полки',search:null}};
test('a successfully opened workspace becomes the conversational subject',async()=>{
 let turn=0;
 const f=director(async()=>++turn===1?workspace:chat);
 const opened=[];
 f.w.crmAI360OpenWorkspaceV1=(data,ui)=>{
  opened.push(data.workspace.title);
  ui.onWorkspace({page:'tasks',title:data.workspace.title,message:'Открыла «Сверка полки».'});
  return true;
 };
 f.w.crmAI360WorkspaceMemoryV1=()=>({domain:'tasks'});
 f.w.crmAI360UnifiedDialogHandleV1('Где внести остатки в торговой точке?',f.ui);
 await tick();
 f.w.crmAI360UnifiedDialogHandleV1('А как там загрузить файл?',f.ui);
 await tick();
 assert.deepEqual(opened,['Сверка полки']);
 assert.equal(f.calls[0].workspace_v1,true);
 assert.equal(f.calls[1].memory.domain,'tasks');
 assert.equal(f.calls[1].history[1].content,'Открыла «Сверка полки».');
 assert.deepEqual(f.prepared,[]);
});

test('stop aborts the current turn and ignores even a late successful workspace',async()=>{
 let complete;
 const f=director(()=>new Promise(resolve=>{complete=resolve;}));
 const opened=[];
 f.w.crmAI360OpenWorkspaceV1=data=>{opened.push(data);return true;};
 f.w.crmAI360UnifiedDialogHandleV1('Где внести остатки в торговой точке?',f.ui);
 await tick();
 assert.equal(f.w.crmAI360UnifiedCancelV1(),true);
 assert.equal(f.signals[0].aborted,true);
 complete(workspace);
 await tick();
 assert.deepEqual(opened,[]);
 assert.deepEqual(f.answers,[]);
 assert.equal(f.w.__resantaAI360PendingV1,false);
});

function staff(tier,invoke){
 const identity={id:'staff-actor',tier,name:'Шкуран'},calls=[],answers=[];
 const window={addEventListener(){},crmAI360StaffIdentityV1:()=>identity};
 const context={window,currentUser:{id:identity.id},navigator:{userAgent:'Mac'},AbortController,console,
  db:{auth:{getSession:async()=>({data:{session:{access_token:'test'}}})},functions:{
   invoke:async(name,options)=>{calls.push(options);return {data:{protocol:'lera_dialogue_v2',...await invoke(options.body)}};}
  }}};
 vm.runInNewContext(fs.readFileSync('assets/147-resanta-ai360-staff-unified-dialog-v1.js','utf8'),context);
 return {window,calls,answers,ui:{authorized:()=>true,show:text=>answers.push(text)}};
}

test('a branch director can open a scoped route for review; a field manager cannot',async()=>{
 const opened=[];
 for(const tier of ['branch_director','field_manager']){
  const f=staff(tier,async()=>({mode:'route_task_prepare_v5',route_tier:tier,read_only:true,created:0,
   requires_confirmation:true,answer:'Маршрут для проверки',route_ids:['r'],manager:'Шкуран',date:'2026-12-02'}));
  f.window.RESANTA_TASKS_ROUTE_V4={openAgentRoute:async data=>opened.push(data.route_tier)};
  f.window.crmAI360BranchUnifiedHandleV1('Сформируй задачи из маршрута на завтра',f.ui);
  await tick();
  if(tier==='branch_director')assert.equal(f.answers[0],'Маршрут для проверки');
  else assert.doesNotMatch(f.answers[0],/^Маршрут для проверки$/u);
 }
 assert.deepEqual(opened,['branch_director']);
});

test('staff receives the read-only answer for the selected task from its own scope',async()=>{
 const f=staff('field_manager',async()=>({mode:'task_context_v4',route_tier:'field_manager',
  read_only:true,answer:'По задаче был отказ клиента.'}));
 f.window.crmAI360BranchUnifiedHandleV1('Что произошло по этой задаче?',f.ui);
 await tick();
 assert.deepEqual(f.answers,['По задаче был отказ клиента.']);
});
