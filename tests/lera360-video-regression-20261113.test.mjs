import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read=p=>fs.readFileSync(p,'utf8');
const turn=read('assets/220-lera360-turn-taking-v1.js');
const voice=read('assets/135-resanta-voice-capture-fix-v2.js');
const gate=read('assets/216-lera360-silence-gate-v1.js');
const staff=read('assets/146-resanta-ai360-branch-premium-voice-v1.js');
const nav=read('assets/221-lera360-voice-navigation-v1.js');
const owner=read('assets/215-lera360-personal-greeting-v1.js');
const branch=read('assets/144-resanta-ai360-branch-voice-v1.js');
const actions=read('assets/219-lera360-agent-actions-v1.js');
const server=read('supabase/functions/crm-ai360-actions-v1/index.ts');
const stt=read('supabase/functions/crm-voice-transcribe-v1/index.ts');
const page=read('index.html');
test('long interrupted meeting request waits for continuation, then composes all speech',()=>{
 const c={window:{}};vm.runInNewContext(turn,c);const t=c.window.crmAI360TurnTakingV1;
 assert.equal(t.pauseMs>=3000,true);
 assert.ok(t.maxSegments>=8,'long voice utterances need more than three clips');
 assert.equal(t.merge('а'.repeat(700),'б'.repeat(700)).length,1401,'joining long speech must not truncate at 900 characters');
 for(const question of ['Лера, у меня завтра встреча с','Я хотел рассказать, что','Посмотри продажи, и','Подожди','Я ещё не закончил']){
  assert.equal(t.detect(question),'more',question);
 }
 assert.equal(t.detect('Назначь встречу на завтра в десять.'),'ready');
 assert.equal(t.detect('Всё, теперь отвечай'),'done');
 assert.equal(t.detect('Отмена'),'cancel');
 assert.equal(t.merge('Завтра встреча с клиентом,','хочу обсудить продажи'),'Завтра встреча с клиентом, хочу обсудить продажи');
 assert.ok(t.isolatedWake('Али'));
 assert.equal(t.isolatedWake('Али, мы с ним говорили'),false);
});
test('speech silence gate respects the requested 3300ms instead of clipping at 2600ms',()=>{
 const context={window:{}};
 vm.runInNewContext(gate,context);
 const detector=context.window.crmAI360CreateSilenceGateV1({pauseMs:3300,noSpeechMs:5400});
 detector.observe(.008,400);
 assert.equal(detector.observe(.0001,2800).stop,false);
 assert.equal(detector.observe(.0001,3450).stop,false);
 assert.equal(detector.observe(.0001,3890).stop,true);
 assert.ok(page.includes('216-lera360-silence-gate-v1.js?v=2&lera=20261113-turntaking'));
});
test('Mac and staff now listen longer and join not-final fragments',()=>{
 assert.match(voice,/pauseMs=window\.crmAI360TurnTakingV1\?\.pauseMs\|\|3300/);
 assert.match(voice,/async function recognizeTurn\(/);
 assert.match(voice,/await recognizeTurn\(clip,epoch,mode\)/);
 assert.match(voice,/await recognizeTurn\(second,epoch,'manual'\)/);
 assert.ok(!voice.includes('completeTurn('),'do not recapture speech after the continuous collector');
 assert.match(staff,/lastLoud>\(root\.crmAI360TurnTakingV1\?\.pauseMs\|\|3300\)/);
 assert.match(staff,/async function recognizeTurn\(/);
 assert.match(staff,/await recognizeTurn\(next,run/);
 assert.match(staff,/onQuestion\?\.\('Лера'\)/);
 assert.ok(!voice.includes('после примерно двух секунд тишины'));
});
test('approved personal greetings, verified per account',()=>{
 const ids=[
 ['544fb1e2-ef70-44de-bc62-e0e1596a4bfc','Александр Паюшин','boss','Витебск','Александр'],
 ['ba55dfe5-7e48-4f1f-b40e-674c7752fe1a','Сидарович К.Н.','boss','Витебск','Кирилл'],
 ['19dd9943-99ae-47c4-a39c-4f82a11059a6','Руднев','manager','Витебск','Александр'],
 ['3d935a76-c6fe-44b6-b248-fcbe58c6bf1c','Ачинович','manager','Витебск','Екатерина'],
 ['4fd79fa0-232d-4768-8099-25f47923cc4f','Шкуран','manager','Витебск','Татьяна'],
 ['6efa656e-45c6-473b-a853-89eccb9ee43a','Александренко','manager','Триовист / 21vek.by','Александр'],
 ['9076ccde-a8cc-47e3-b71e-c31170b693ff','Кришталь','manager','Триовист / 21vek.by','Наталья'],
 ['a24954b8-2fe1-4852-b629-d8f351e1bd36','Руководство компании','boss','Все филиалы','Виталий']
 ];
 for(const [id,name,role,region,expected] of ids){
  const window={};
  const globals={window,currentUser:{id,email:id==='a24954b8-2fe1-4852-b629-d8f351e1bd36'?'petrovichev@resanta.ru':'x@resanta.by',
   email_confirmed_at:new Date().toISOString()},
   currentProfile:{name,role,region,email:id==='a24954b8-2fe1-4852-b629-d8f351e1bd36'?'petrovichev@resanta.ru':'x@resanta.by',access_scope:'standard'},
   document:{getElementById:()=>({style:{display:'block'}})}};
  vm.runInNewContext(owner,globals);
  const g=window.crmAI360GreetingV1();
  assert.equal(g?.address,expected,name);
  assert.equal(g?.greeting,'Привет, '+expected+', чем помочь?');
 }
 for(const approved of ['Александр','Кирилл','Александр','Екатерина','Татьяна','Александр','Наталья','Виталий']){
  assert.ok(owner.includes("address:'"+approved+"'"),approved);
 }
});
test('real protected CRM page opens on Mac without Android gate',()=>{
 let current='';const pageNode={classList:{contains:x=>x==='active'&&current==='markdown'},style:{}};
 const navNode={style:{display:'block'}};
 const doc={getElementById:id=>id==='page-markdown'?pageNode:id==='nav-markdown'?navNode:null};
 const root={crmAI360GreetingV1:()=>({id:'user-one'}),goPage:id=>{current=id}};
 const context={window:root,document:doc,currentUser:{id:'user-one'},getComputedStyle:()=>({display:'block'})};
 vm.runInNewContext(nav,context);
 const out=[];
 assert.equal(root.crmAI360NavigateV1('Открой Уценку',{answer:s=>out.push(s)}),true);
 assert.equal(current,'markdown');
 assert.match(out[0],/Открыла раздел/);
 assert.equal(root.crmAI360NavigateV1('Нет, не оценки, а уценки',{answer:s=>out.push(s)}),true);
 assert.equal(current,'markdown');
 assert.equal(root.crmAI360NavigateV1('Покажи аналитику по падению оборота',{answer:s=>out.push(s)}),false);
});
function commandFixture(role='boss'){
 const nodes=new Map(),observers=new Set(),answers=[],opened=[],inputEvents=[];
 let page='',owner='operator';
 const controls=new Map();
 const makeNode=(selector,props={})=>({
  style:{},querySelectorAll:s=>controls.get(selector)?.get(s)||[],...props
 });
 const document={body:makeNode('body'),getElementById:id=>nodes.get(id),querySelectorAll:s=>controls.get('document')?.get(s)||[]};
 const window={
  crmAI360GreetingV1:()=>({id:owner}),
  currentUser:{id:owner},currentProfile:{id:owner,role},
  __resantaLeraDialogueV2:true,__crmNavEpoch:0,Event,
  MutationObserver:class{
   constructor(callback){this.callback=callback;}
   observe(){observers.add(this.callback);}
   disconnect(){observers.delete(this.callback);}
  },
  setTimeout:()=>1,clearTimeout:()=>{}
 };
 vm.runInNewContext(nav,{window,document});
 return {
  window,answers,opened,inputEvents,
  addPage(id,{hidden=false}={}){
   nodes.set('page-'+id,makeNode(id,{classList:{contains:c=>c==='active'&&page===id}}));
   nodes.set('nav-'+id,makeNode('nav-'+id,{hidden,click(){
    opened.push(id);page=id;window.__crmNavEpoch++;
   }}));
  },
  addControl(scope,selector,props={}){
   if(!controls.has(scope))controls.set(scope,new Map());
   const node=makeNode(selector,{value:'',dispatchEvent:event=>inputEvents.push(event.type),...props});
   const container=controls.get(scope);
   container.set(selector,[...container.get(selector)||[],node]);
   return node;
  },
  submit(text){return window.crmAI360NavigateV1(text,{answer:msg=>answers.push(msg)});},
  deliver(){[...observers].forEach(callback=>callback());},
  switchAccount(){owner='another';window.currentUser={id:owner};window.currentProfile={id:owner,role};}
 };
}

test('local commands open the same sections as CRM navigation',()=>{
 const f=commandFixture();
 for(const [command,page,title] of [
  ['Лера, открой поступления','payments','Поступления'],
  ['Открой склад','warehouse-control','Склад'],
  ['Перейди в Триовист','triovist','Триовист'],
  ['Открой падающих клиентов','falling','Падающие клиенты'],
  ['Открой безналичную оплату','payment-registry','Безналичная оплата'],
  ['Открой ГПС-контроль','gps-control','GPS-контроль']
 ]){
  f.addPage(page);
  assert.equal(f.submit(command),true);
  assert.equal(f.opened.at(-1),page);
  assert.equal(f.answers.at(-1),'Открыла раздел «'+title+'».');
 }
 assert.equal(f.submit('Покажи продажи за ноябрь'),false);
 assert.equal(f.submit('Какая погода в Витебске?'),false);
});

test('article command selects the native sales tab and reads with normalized SKU',()=>{
 const f=commandFixture();
 f.addPage('sales');
 let selected=false,searches=0;
 f.addControl('sales','[data-branch-view="products"]',{
  click:()=>{selected=true;},getAttribute:key=>key==='aria-pressed'?String(selected):null
 });
 const field=f.addControl('sales','[data-nom-search]');
 f.addControl('sales','.s360-nom-filters button[type="submit"]',{click:()=>searches++});
 assert.equal(f.submit('Лера: найди артикул 67 дробь 3 дробь 16'),true);
 assert.equal(selected,true);
 assert.equal(field.value,'67/3/16');
 assert.equal(searches,1);
 assert.match(f.answers[0],/67\/3\/16/);
});

test('client search prefers the visible registry and preserves the name',()=>{
 const f=commandFixture();
 f.addPage('clients');
 const hidden=f.addControl('clients','#uc-search, #client-search',{parentElement:{hidden:true}});
 const visible=f.addControl('clients','#uc-search, #client-search');
 f.submit('Найди клиента ООО Всё для дома');
 assert.equal(visible.value,'ООО Всё для дома');
 assert.equal(hidden.value,'');
 assert.deepEqual(f.inputEvents,['input']);
});

test('explicit client lookup survives the native anti-autofill reset',()=>{
 const f=commandFixture();
 f.addPage('clients');
 let apply,query='';
 f.window.RESANTA_V2262={isolatedClientSearchState:true};
 f.window.crmSchedulePageHook=(page,callback,delay)=>{
  assert.equal(page,'clients');
  assert.ok(delay>5);
  apply=callback;
 };
 const field=f.addControl('clients','#uc-search, #client-search',{
  id:'client-search',dataset:{crmActivated:'0'},readOnly:true,dispatchEvent:event=>{
   assert.equal(event.type,'input');
   if(field.dataset.crmActivated==='1')query=field.value;
   else field.value='';
  }
 });
 assert.equal(f.submit('Найди клиента Старовойтов'),true);
 assert.equal(field.value,'');
 assert.equal(f.answers.length,0);
 apply();
 assert.equal(query,'Старовойтов');
 assert.equal(field.readOnly,false);
 assert.match(f.answers[0],/Старовойтов/);
});

test('Lera uses the actual Triovist tabs mounted alongside its page',()=>{
 const f=commandFixture();
 f.addPage('triovist');
 let selected=false;
 f.addControl('document','#tr14-shell [data-tr14="groups"]',{
  click:()=>{selected=true;},classList:{contains:state=>state==='on'&&selected}
 });
 assert.equal(f.submit('Открой товарные группы Триовиста'),true);
 assert.equal(selected,true);
 assert.match(f.answers[0],/Открыла раздел «Товарные группы Триовиста»/);
});

test('semantic navigation resolves a known display name and never widens the visible menu',()=>{
 const f=commandFixture('manager');
 f.addPage('clients');
 f.addPage('payment-registry',{hidden:true});
 const field=f.addControl('clients','#uc-search, #client-search');
 const ui={answer:message=>f.answers.push(message)};
 const open=f.window.crmAI360OpenWorkspaceV1;
 const data={mode:'agent360_workspace_v1',protocol:'lera_dialogue_v2',
  intent:'open_crm_workspace',read_only:true,answer_verified:false,created:0};
 assert.equal(open({...data,workspace:{title:'Клиенты',search:'ООО «Могилёв»'}},ui),true);
 assert.equal(field.value,'ООО «Могилёв»');
 assert.deepEqual(f.opened,['clients']);
 assert.equal(open({...data,workspace:{title:'Безналичная оплата',search:null}},ui),true);
 assert.match(f.answers.at(-1),/недоступен/);
 assert.deepEqual(f.opened,['clients']);
 assert.equal(open({...data,created:1,workspace:{title:'Клиенты',search:null}},ui),false);
 assert.equal(open({...data,workspace:{title:'https://example.com',search:null}},ui),false);
});

test('start and repeat controls are exact and preserve the original question',()=>{
 const f=commandFixture();
 assert.equal(f.window.crmAI360ConversationControlV1('Лера, стоп!'),'stop');
 assert.equal(f.window.crmAI360ConversationControlV1('Лера: Повтори последний ответ'),'repeat');
 assert.equal(f.window.crmAI360ConversationControlV1('Стоп продажам без договора'),'');
 assert.equal(f.window.crmAI360DialogueQuestionV1('Привет, Лера: ООО «Ерёмин», 15:30?'),'ООО «Ерёмин», 15:30?');
});

test('staff sees available commands and cannot navigate to route approval or finance',()=>{
 const f=commandFixture('manager');
 f.addPage('tasks');
 f.addPage('my-routes');
 f.addPage('routes-boss',{hidden:true});
 f.addPage('budgets',{hidden:true});
 f.submit('Команды CRM');
 assert.match(f.answers.at(-1),/Сверку полки|сверку полки/);
 assert.doesNotMatch(f.answers.at(-1),/Бюджеты|Поставь Шкурану/);
 f.submit('Утверди маршрут');
 assert.match(f.answers.at(-1),/недоступен/);
 f.submit('Открой согласование маршрутов');
 assert.match(f.answers.at(-1),/недоступен/);
 f.submit('Открой бюджеты');
 assert.match(f.answers.at(-1),/недоступен/);
 assert.deepEqual(f.opened,[]);
 f.submit('Открой маршруты');
 assert.deepEqual(f.opened,['my-routes']);
});

test('payment command fills an empty form without submitting or modifying a draft',()=>{
 const f=commandFixture();
 f.addPage('payment-registry');
 const description=f.addControl('payment-registry','#pr-desc');
 const amount=f.addControl('payment-registry','#pr-amount');
 assert.equal(f.submit('Подготовь платёж: ИП Ермашкевич на 320,15 BYN'),true);
 assert.equal(description.value,'ИП Ермашкевич');
 assert.equal(amount.value,'320.15');
 assert.deepEqual(f.inputEvents,['input','input']);
 amount.value='';
 f.submit('Подготовь платёж: ООО Тест на 15,21 BYN');
 assert.equal(description.value,'ИП Ермашкевич');
 assert.equal(amount.value,'');
 assert.deepEqual(f.inputEvents,['input','input']);
 assert.deepEqual(f.opened,['payment-registry']);
});

test('colloquial requests open the actual payable invoices filter while totals stay analytical',()=>{
 const f=commandFixture();
 f.addPage('payment-registry');
 const status=f.addControl('payment-registry','#pr-status-filter',{
  options:[{value:''},{value:'approved'},{value:'paid'}]
 });
 for(const question of [
  'Лера, перекинь меня к счетам, которые ещё ждут оплаты.',
  'Где можно найти счета, которые нам нужно оплатить?',
  'Покажи счета к оплате'
 ]){
  status.value='paid';
  assert.equal(f.submit(question),true);
  assert.equal(status.value,'approved');
  assert.match(f.answers.at(-1),/с фильтром «К оплате»/);
 }
 assert.deepEqual(f.opened,['payment-registry']);
 assert.deepEqual(f.inputEvents,['change','change','change']);
 for(const question of [
  'Покажи, сколько счетов к оплате',
  'Покажи счета, которые ещё не оплатили клиенты',
  'Выведи счета к оплате и скажи их сумму'
 ])assert.equal(f.submit(question),false);
 assert.deepEqual(f.inputEvents,['change','change','change']);
 const staff=commandFixture('manager');
 staff.addPage('payment-registry',{hidden:true});
 assert.equal(staff.submit('Покажи счета к оплате'),true);
 assert.match(staff.answers.at(-1),/недоступен/);
 assert.deepEqual(staff.opened,[]);
 assert.deepEqual(staff.inputEvents,[]);
});

test('promotion voice tab confirms only when the selected view has loaded',()=>{
 const f=commandFixture();
 f.addPage('promotions');
 const target=f.addControl('promotions','#promotions360-root',{dataset:{p360Mode:'active'}});
 let requested='';
 f.window.RESANTA_PROMOTIONS360_V1={enabled:true,openMode:mode=>{requested=mode;return true;}};
 f.submit('Открой акции на согласовании');
 assert.equal(requested,'pending');
 assert.equal(f.answers.length,0);
 target.dataset.p360Mode='pending';
 f.deliver();
 assert.match(f.answers[0],/Акции на согласовании/);
});

test('late native tab never opens after another command or an account switch',()=>{
 const f=commandFixture();
 f.addPage('tasks');
 f.addPage('sales');
 f.submit('Открой сверку полки');
 assert.deepEqual(f.answers,[]);
 let actions=0;
 f.addControl('tasks','[data-tr="view"][data-value="shelf"]',{click:()=>actions++});
 f.submit('Покажи продажи за ноябрь');
 f.deliver();
 assert.equal(actions,0);
 const g=commandFixture();
 g.addPage('tasks');
 g.submit('Открой сверку полки');
 g.switchAccount();
 g.addControl('tasks','[data-tr="view"][data-value="shelf"]',{click:()=>actions++});
 g.deliver();
 assert.equal(actions,0);
 assert.equal(g.answers.length,0);
});

test('confirmed actions are not free-form writes or fake meeting status',()=>{
 assert.match(actions,/да создай/);
 assert.match(actions,/created_meeting/);
 assert.match(actions,/created_visit/);
 assert.match(actions,/created_chat/);
 assert.match(actions,/conflict_meeting/);
 assert.match(actions,/requires_confirmation/);
 assert.match(server,/await verifyToken\(secret,actor\.id,draft,token\)/);
 assert.match(server,/client360_create_route_v1/);
 assert.match(server,/crm_ai360_meetings_v1/);
 assert.match(server,/explicit_confirmation_required/);
 assert.match(server,/caller\.from\('crm_ai360_meetings_v1'\)\.insert/);
 assert.match(server,/const FIELD_MANAGERS=/);
 assert.doesNotMatch(server,/\.from\('visits'\)\.insert/);
 assert.doesNotMatch(server,/gps_status:'verified'/);
 assert.match(stt,/keywords\[\]','Лера'/);
 assert.ok(page.indexOf('220-lera360-turn-taking-v1.js')<page.indexOf('137-resanta-ai360-lazy-launch-v1.js'));
 assert.ok(page.indexOf('221-lera360-voice-navigation-v1.js')<page.indexOf('144-resanta-ai360-branch-voice-v1.js'));
});
