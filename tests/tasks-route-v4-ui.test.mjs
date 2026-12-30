import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const modulePath=process.env.CRM_DOM_MODULE||'linkedom';
const {parseHTML}=await import(modulePath);
const source=fs.readFileSync(new URL('../assets/287-tasks-route-v4.js',import.meta.url),'utf8');
const skuFieldsSource=fs.readFileSync(new URL('../assets/offline/crm-visit-sku-fields-v1.js',import.meta.url),'utf8');
const cid='11111111-1111-4111-8111-111111111111',rid='22222222-2222-4222-8222-222222222222',tid='33333333-3333-4333-8333-333333333333';
function harness(role='boss',extra={}){
 const {window:domWindow,document}=parseHTML('<html><body><div id="page-tasks" class="active"><div>Legacy</div></div><div id="aiweek-result"></div></body></html>');
 const events=new domWindow.EventTarget();
 const window={document,Event:domWindow.Event,CustomEvent:domWindow.CustomEvent,
  addEventListener:events.addEventListener.bind(events),dispatchEvent:events.dispatchEvent.bind(events)};
 const start=Date.parse(role==='manager'?'2026-11-18T12:00:00Z':'2026-11-15T12:00:00Z');
 class FixedDate extends Date{constructor(...args){super(...(args.length?args:[start]))}static now(){return start}}
 const calls=[],timers=[];
 const tasks=[{id:tid,client_id:cid,manager_name:'Руднев',title:'Отгрузить SKU',source:'must_list',review_status:'approved',due_date:'2026-11-18',done:false,ai_stock_items:[{sku:'75/6/1',product:'Шлифмашина',qty:2}]}];
 const routes=[{id:rid,client_id:cid,client_name:'Тест Клиент',manager_name:'Руднев',visit_date:'2026-11-18',approved:true,address:'ТТ 1'},{id:'other',client_id:'other',client_name:'ЧУЖОЙ КЛИЕНТ',manager_name:'Шкуран',visit_date:'2026-11-18',approved:true}];
 const contract={task_id:tid,client_id:cid,manager_name:'Руднев',week_start:'2026-11-16',route_id:rid,route_day:'2026-11-18',control_at:'2026-11-20T12:00:00Z',state:'in_progress',progress:[{sku:'75/6/1',product:'Шлифмашина',target:2,actual:1,remaining:1}]};
 const data={tasks,route_plans:routes,users:[{name:'Руднев'},{name:'Шкуран'}],crm_task_assignments_v5:[{task_id:tid,client_id:cid,route_id:rid,manager_name:'Руднев',kind:'work',week_start:'2026-11-16',route_day:'2026-11-18'}],crm_task_contracts_v4:[contract],crm_shelf_scans_v4:[],price_list:[{sku:'75/6/1',product:'Шлифмашина'}]};
 const db={from(name){let offset=0,end=499,visitJoin=false;const filters=[];
  const b={select(columns){visitJoin=columns?.includes('task:tasks!')||false;return b},range(a,z){offset=a;end=z;return b},in(){return b},gte(){return b},lte(){return b},eq(key,value){filters.push([key,value]);return b},order(k){if(name==='crm_task_contracts_v4')assert.ok(['approved_at','task_id'].includes(k));return b},limit(){return b},then(resolve){
   const rows=data[name]||[];
   const selected=visitJoin?rows.filter(row=>filters.every(([key,value])=>row[key]===value))
    .map(row=>({...row,task:data.tasks.find(task=>task.id===row.task_id)})):rows;
   return Promise.resolve({data:selected.slice(offset,end+1),error:null}).then(resolve);
  }};return b;},async rpc(name,args){calls.push({name,args});
  if(name==='crm_task_workspace_snapshot_v1'||name==='crm_task_overdue_workspace_v1'){
   await Promise.resolve();
   const managers=(data.users||[]).map(row=>row.name).filter(name=>role==='boss'||name==='Руднев');
   const weekEnd=args.p_week?new Date(Date.parse(args.p_week+'T12:00:00Z')+6*86400000).toISOString().slice(0,10):null;
   const tasks=data.tasks.filter(t=>{
    if(!managers.includes(t.manager_name))return false;
    if(!args.p_week)return true;
    const week=data.crm_task_assignments_v5.find(a=>a.task_id===t.id)?.week_start||
      data.crm_task_contracts_v4.find(c=>c.task_id===t.id)?.week_start;
    return week?week===args.p_week:t.due_date>=args.p_week&&t.due_date<=weekEnd;
   });
   const taskIds=new Set(tasks.map(t=>t.id));
   const assignments=data.crm_task_assignments_v5.filter(a=>taskIds.has(a.task_id));
   const contracts=data.crm_task_contracts_v4.filter(c=>taskIds.has(c.task_id));
   return {data:{version:'tasks.workspace.snapshot.1',managers,tasks,assignments,contracts,clients:data.clients||[],shelf_plans:data.crm_shelf_plans_v4||[]},error:null};
  }
  return {data:name==='crm_task_route_coverage_v1'?(data.route_plans||[]).filter(r=>r.manager_name===args.p_manager&&!r.removed&&!r.is_network_point&&r.visit_date>=args.p_week&&r.visit_date<=new Date(Date.parse(args.p_week+'T12:00:00Z')+6*86400000).toISOString().slice(0,10)).flatMap(r=>[...new Set([r.client_id,...(r.linked_client_ids||[])].filter(Boolean))].map(client_id=>{const a=(data.crm_task_assignments_v5||[]).find(x=>x.route_id===r.id&&x.client_id===client_id&&!x.cancelled);return {route_id:r.id,client_id,legal_key:'client:'+client_id,existing:a?{reason:'route_assignment',task_id:a.task_id,route_id:r.id,route_day:r.visit_date}:null,draft_ref:null}})):name==='crm_tasks_feed_status_v4'?{report_day:'2026-11-15',source_message_at:'2026-11-15T11:51:06Z',row_count:0}:{saved:true},error:null}},functions:{async invoke(name,args){calls.push({name,args});return {data:{items:[{sku:'75/6/1',product:'Шлифмашина',shelf_qty:2,reserve_qty:null}],answer:'Подтверждено 1 из 2; осталось отгрузить 1.'},error:null}}}};
 const store=new Map();const storage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)};
 const ctx={window,document,console,Map,Set,Date:FixedDate,Intl,Promise,JSON,Math,String,Number,Array,Error,RegExp,URL,AbortController,performance:{now:()=>0},sessionStorage:storage,navigator:{},setTimeout:(fn,delay)=>{if(delay<10000)timers.push(fn);return timers.length},clearTimeout(){},setInterval(){},db,currentProfile:{id:role==='boss'?'boss':'manager',role,region:'Витебск',name:role==='boss'?'Александр Паюшин':'Руднев'},allTasks:tasks,allClients:[{id:cid,name:'Тест Клиент',client_status:'Рабочий',manager_name:'Руднев'}],allRoutePlans:routes,openAddTask(){calls.push('legacy-add')},openAIWeekPlan(){calls.push('generate')},alert(){},prompt(){return null}};
 Object.assign(ctx,extra);for(const name of ['cleanupDuplicateOpenTasks','cleanupLegacyTaskBacklog','repairReportedTasks','cleanupPendingAutoTasks','renderOpenTasksBlock','validateOpenTasksBlock','v2264TaskPayload'])if(extra[name])window[name]=extra[name];vm.runInNewContext(skuFieldsSource,ctx);vm.runInNewContext(source,ctx);while(timers.length)timers.shift()();
 const settle=async()=>{for(let i=0;i<40;i++)await Promise.resolve()};
 const click=async(action,value)=>{const selector='[data-tr="'+action+'"]'+(value?'[data-value="'+value+'"]':'');const b=document.querySelector(selector);assert.ok(b,selector);b.dispatchEvent(new window.Event('click',{bubbles:true}));await settle();};
 const input=(field,value)=>{const el=document.querySelector('[data-tr-field="'+field+'"]');assert.ok(el,field);el.value=value;el.dispatchEvent(new window.Event('input',{bubbles:true}));};
 const openSummary=()=>{const d=document.querySelector('.tr-summary');d.open=true;d.dispatchEvent(new window.Event('toggle',{bubbles:true}));};
 return {window,document,calls,settle,click,input,openSummary,ctx,db,data,timers,api:window.RESANTA_TASKS_ROUTE_V4};
}
test('route client shows explicit SKU plan/fact and has no manual fulfillment',async()=>{const h=harness();await h.settle();assert.match(h.document.getElementById('tasks-route-v4').textContent,/75\/6\/1/);assert.match(h.document.getElementById('tasks-route-v4').textContent,/Факт: 1/);assert.ok(!h.document.querySelector('[data-tr="done"]'));});
test('assigned manager sees own route, not another manager',async()=>{const h=harness('manager');await h.settle();assert.doesNotMatch(h.document.getElementById('tasks-route-v4').textContent,/ЧУЖОЙ КЛИЕНТ/);});
test('a stalled request ends with a retry even when the adapter ignores cancellation',async()=>{
 const h=harness();
 await h.settle();
 const rpc=h.db.rpc,setTimer=h.ctx.setTimeout;
 let expire;
 h.ctx.setTimeout=(fn,delay)=>{
  if(delay===12000)expire=fn;
  return setTimer(fn,delay);
 };
 h.db.rpc=(name,args)=>name==='crm_task_workspace_snapshot_v1'?new Promise(()=>{}):rpc(name,args);
 const pending=h.api.refresh();
 assert.ok(expire);
 expire();
 await pending;
 assert.match(h.document.querySelector('[role="alert"]').textContent,/Загрузка задач заняла слишком много времени/);
 assert.ok(h.document.querySelector('[data-tr="select"][data-value="t:'+tid+'"]'));
 h.db.rpc=rpc;
 await h.api.refresh();
 assert.equal(h.document.querySelector('[role="alert"]'),null);
});
test('approved assignments open on the visit day in Minsk while weekly targets and 1C results are retained',async()=>{
 let now=Date.parse('2026-11-17T20:59:59Z');
 class ClockDate extends Date{
  constructor(...args){super(...(args.length?args:[now]));}
  static now(){return now;}
 }
 const h=harness('manager',{Date:ClockDate});
 const [shipment]=h.data.tasks;
 h.data.tasks.push(
  {...shipment,id:'lead',title:'Задача по визиту к потенциальному клиенту',due_date:'2026-11-19'},
  {...shipment,id:'manual',source:'manual',title:'Обычное поручение',due_date:'2026-11-20'}
 );
 h.data.crm_task_assignments_v5.push({...h.data.crm_task_assignments_v5[0],task_id:'lead',kind:'potential',route_day:'2026-11-19'});
 await h.settle();
 assert.ok(h.document.querySelector('[data-tr="select"][data-value="t:manual"]'));
 assert.equal(h.document.querySelector('[data-value="t:'+tid+'"]'),null);
 assert.equal(h.api.visitSkuPlan(shipment,'2026-11-18',h.data.crm_task_contracts_v4[0]),null);
 h.openSummary();await h.settle();
 assert.match(h.document.querySelector('.tr-summary').textContent,/Задачи по потенциальным клиентам0%0 из 1/);
 now=Date.parse('2026-11-17T21:00:00Z');
 h.api.paint();
 await h.click('deadline','today');
 assert.ok(h.document.querySelector('[data-tr="select"][data-value="t:'+tid+'"]'));
 assert.equal(h.document.querySelector('[data-value="t:lead"]'),null);
 assert.ok(h.api.visitSkuPlan(shipment,'2026-11-18',h.data.crm_task_contracts_v4[0]));
 assert.equal(h.api.visitSkuPlan(shipment,'2026-11-17',h.data.crm_task_contracts_v4[0]),null);
 shipment.done=true;shipment.closed_by='Проверка 1С';
 h.data.crm_task_contracts_v4[0].state='verified';
 await h.api.refresh();await h.settle();
 await h.click('view','history');
 assert.match(h.document.querySelector('[data-value="t:'+tid+'"]').textContent,/подтверждено 1С/);
 const director=harness('boss',{Date:ClockDate});
 now=Date.parse('2026-11-17T20:59:59Z');
 await director.settle();
 assert.ok(director.document.querySelector('[data-tr="select"][data-value="t:'+tid+'"]'));
});
test('deadline filters distinguish planned work, todays control and overdue obligations',async()=>{
 class Wednesday extends Date {
  constructor(...args){super(...(args.length?args:['2026-11-18T12:00:00Z']));}
  static now(){return Date.parse('2026-11-18T12:00:00Z');}
 }
 const h=harness('boss',{Date:Wednesday}),task=h.data.tasks[0],contract=h.data.crm_task_contracts_v4[0];
 h.data.tasks.push({...task,id:'today',title:'Проверка сегодня',due_date:'2026-11-16'},
  {...task,id:'overdue',title:'Просроченная проверка',due_date:'2026-11-18'},
  {...task,id:'cancelled',title:'Отменённая проверка',due_date:'2026-11-16'});
 h.data.crm_task_contracts_v4.push({...contract,task_id:'today',control_at:'2026-11-18T13:00:00Z'},
  {...contract,task_id:'overdue',control_at:'2026-11-17T17:00:00Z'},
  {...contract,task_id:'cancelled',state:'cancelled',control_at:'2026-11-17T17:00:00Z'});
 await h.settle();
 await h.click('deadline','today');
 assert.deepEqual([...h.document.querySelectorAll('.tr-client')].map(x=>x.dataset.value),['t:today']);
 await h.click('deadline','upcoming');
 assert.deepEqual([...h.document.querySelectorAll('.tr-client')].map(x=>x.dataset.value),['t:'+tid]);
 await h.click('deadline','overdue');
 assert.deepEqual([...h.document.querySelectorAll('.tr-client')].map(x=>x.dataset.value),['t:overdue']);
});
test('shelf filters combine manager, name, address and route date without mixing trading points',async()=>{
 const h=harness();
 h.ctx.allClients.push({id:'other',name:'Ёлка ООО',client_status:'Рабочий',manager_name:'Шкуран'});
 h.data.route_plans[1].address='Лесная улица, 9';
 h.data.route_plans.push({...h.data.route_plans[1],id:'second-outlet',visit_date:'2026-11-19',address:'Лесная улица, 19'});
 const mounts=[];
 h.window.crmShelfCount={eligible:c=>Boolean(c),mount:(_host,{client,route})=>mounts.push([client.id,route.id]),stopRecording(){}};
 const find=key=>h.document.querySelector('[data-tr-shelf-'+key+']');
 const change=(select,value)=>{
  const option=[...select.options].find(x=>x.value===value);
  assert.ok(option,value);
  option.selected=true;
  select.dispatchEvent(new h.window.Event('change',{bubbles:true}));
 };
 await h.settle();
 const week=h.document.querySelector('[data-tr-week]');
 week.value='2026-11-18';
 week.dispatchEvent(new h.window.Event('change',{bubbles:true}));
 await h.settle();
 await h.click('view','shelf');
 assert.equal(h.document.querySelector('[data-tr-manager]'),null);
 assert.match(find('route').textContent,/Тест Клиент/);
 change(find('manager'),'Шкуран');
 assert.doesNotMatch(find('route').textContent,/Тест Клиент/);
 assert.equal(find('host'),null);
 const search=find('search');
 search.value='елка лесная';
 search.dispatchEvent(new h.window.Event('input',{bubbles:true}));
 assert.equal(find('search'),search);
 assert.match(find('route').textContent,/Лесная улица, 9.*Лесная улица, 19/);
 change(find('day'),'2026-11-19');
 assert.deepEqual([...find('route').options].map(option=>option.value),['','second-outlet']);
 change(find('route'),'second-outlet');
 assert.deepEqual(mounts.at(-1),['other','second-outlet']);
 const selected=find('host');
 search.value='елка 19';
 search.dispatchEvent(new h.window.Event('input',{bubbles:true}));
 assert.equal(find('host'),selected);
 search.value='нет такого клиента';
 search.dispatchEvent(new h.window.Event('input',{bubbles:true}));
 assert.equal(find('host'),null);
 assert.ok(find('route').disabled);
 assert.match(find('status').textContent,/торговых точек нет/);
});
test('voice transcript is reviewed before shelf is saved with route and client',async()=>{const h=harness();await h.settle();await h.click('shelf');h.input('transcript','75/6/1 две штуки');await h.click('parse-shelf');assert.equal(h.calls.filter(c=>c.name==='crm_shelf_save_v4').length,0);await h.click('save-shelf');const call=h.calls.find(c=>c.name==='crm_shelf_save_v4');assert.equal(call.args.p_client,cid);assert.equal(call.args.p_route,rid);assert.equal(call.args.p_items[0].reserve_qty,null);});
test('manager report keeps next action/date and never closes shipment',async()=>{const h=harness('manager');await h.settle();await h.click('report');h.input('fact','Закупщик согласовал часть заказа');h.input('next','Уточнить вторую позицию');h.input('nextDate','2026-11-19');await h.click('save-report');const c=h.calls.find(c=>c.name==='crm_task_report_v4');assert.equal(c.args.p_next,'Уточнить вторую позицию');assert.equal(c.args.p_next_date,'2026-11-19');assert.ok(!Object.hasOwn(c.args,'done'));});
test('the manager report does not offer director-only prospect completion',async()=>{
 const h=harness('manager');
 h.data.crm_task_contracts_v4.length=0;
 h.data.crm_task_assignments_v5[0].kind='potential';
 h.ctx.allClients[0].client_status='Потенциальный';
 await h.settle();
 await h.click('report');
 assert.ok(h.document.querySelector('[data-tr="save-report"]'));
 assert.equal(h.document.querySelector('[data-tr="complete-potential"]'),null);
});
test('a confirmed prospect profile shows where to record the visit without completing the task',async()=>{
 const h=harness('manager');
 h.data.crm_task_contracts_v4.length=0;
 h.data.crm_task_assignments_v5[0].kind='potential';
 h.ctx.allClients[0].client_status='Потенциальный';
 const original=h.db.rpc;
 h.db.rpc=async(name,args)=>{
  if(name!=='crm_task_profile_v5')return original(name,args);
  h.calls.push({name,args});
  h.data.crm_task_assignments_v5[0].profile_confirmed_at='2026-11-18T12:00:00Z';
  return {data:{saved:true}};
 };
 await h.settle();
 await h.click('profile');
 h.input('category','с');
 h.input('assortment','Электротовары');
 h.input('skuCount','30');
 h.input('skuOur','0');
 await h.click('save-profile');
 const sent=h.calls.find(c=>c.name==='crm_task_profile_v5');
 assert.deepEqual(JSON.parse(JSON.stringify(sent.args.p_profile)),{
  role_type:'C',assortment:'Электротовары',sku_count:30,sku_our:0
 });
 assert.match(h.document.body.textContent,/Профиль подтверждён.*Перейти к итогу разговора/s);
 assert.equal(h.data.tasks[0].done,false);
 assert.ok(!h.calls.some(c=>c.name==='crm_visit_review_save_v2'||c.name==='crm_task_complete_potential_v5'));
});
test('a visit shows the managed sales plan and keeps manual controls for other tasks',async()=>{
 const h=harness('manager',{qvVisitDate:'2026-11-18',renderOpenTasksBlock(_client,containerId){
  h.document.getElementById(containerId).innerHTML='<div>Результат</div><div data-task-id="'+tid+'"><div>75/6/1 Шлифмашина — 2 шт.</div><button>Выполнено</button></div><div data-task-id="other-task"><div>Обновить контакт</div><button>Выполнено</button></div>';
 }});
 await h.settle();
 const host=h.document.createElement('div');
 host.id='visit-test';
 h.document.body.append(host);
 const decisions={};
 h.window.renderOpenTasksBlock(cid,host.id,'qv',decisions);
 await h.window.crmVisitSkuReadyV1(decisions);
 assert.match(host.textContent,/75\/6\/1 · Шлифмашина/);
 assert.match(host.textContent,/План 2 шт. · Факт 1С 1 шт./);
 assert.equal(host.querySelector('[data-task-id="'+tid+'"]'),null);
 assert.ok(host.querySelector('[data-task-id="other-task"] button'));
});
test('a sales visit submits each SKU outcome with the same task payload and leaves legacy validation intact',async()=>{
 const h=harness('manager',{
  qvVisitDate:'2026-11-18',
  renderOpenTasksBlock(){},
  validateOpenTasksBlock(){return null;},
  v2264TaskPayload(){return [{task_id:'legacy',done:true}];},
 });
 await h.settle();
 const host=h.document.createElement('div');
 const result=h.document.createElement('input');
 host.id='qv-open-tasks';
 result.id='qv-result-val';
 h.document.body.append(host,result);
 const decisions={};
 h.data.tasks.push({...h.data.tasks[0],id:'old',done:true,
  criteria:'Автоматическая сверка SKU и количеств с дневными реализациями 1С',
  ai_stock_items:[{sku:'67/1/32',product:'Старая задача',qty:1}]});
 h.data.crm_task_contracts_v4.push({...h.data.crm_task_contracts_v4[0],task_id:'old',week_start:'2026-11-09',state:'not_achieved'});
 h.window.renderOpenTasksBlock(cid,host.id,'qv',decisions);
 await h.window.crmVisitSkuReadyV1(decisions);
 assert.match(host.textContent,/План 2 шт. · Факт 1С 1 шт./);
 assert.doesNotMatch(host.textContent,/67\/1\/32|Старая задача/);
 result.value='❌ Не застал';
 assert.equal(h.window.validateOpenTasksBlock(host.id,decisions),null);
 assert.equal(h.window.v2264TaskPayload(decisions).length,1);
 result.value='🤝 Переговоры';
 assert.match(h.window.validateOpenTasksBlock(host.id,decisions),/Выберите итог по артикулу/);
 const select=host.querySelector('select'), [reason,date,note]=host.querySelectorAll('input');
 select.querySelector('[value="follow_up"]').selected=true;
 assert.match(h.window.validateOpenTasksBlock(host.id,decisions),/дату следующего контакта/);
 select.querySelector('[value="refused"]').selected=true;
 assert.match(h.window.validateOpenTasksBlock(host.id,decisions),/причину отказа/);
 reason.value='Есть запас';
 assert.equal(h.window.validateOpenTasksBlock(host.id,decisions),null);
 assert.deepEqual(JSON.parse(JSON.stringify(h.window.v2264TaskPayload(decisions))),[
  {task_id:'legacy',done:true},
  {task_id:tid,sku_outcomes:[{sku:'75/6/1',result:'refused',reason:'Есть запас',next_date:null,comment:null}]},
 ]);
 h.window.renderOpenTasksBlock('another-client',host.id,'qv',decisions);
 assert.equal(h.window.v2264TaskPayload(decisions).length,1);
});
test('ordinary Lera context is scoped to selected client',async()=>{const h=harness();await h.settle();assert.equal(h.api.context().client_id,cid);assert.equal(h.api.context().route_id,rid);h.document.getElementById('page-tasks').classList.remove('active');assert.equal(h.api.context(),null);});
test('draft survives switching between shelf and task',async()=>{const h=harness();await h.settle();await h.click('shelf');h.input('transcript','75/6/1 две штуки');await h.click('shipment');await h.click('shelf');assert.equal(h.document.querySelector('[data-tr-field="transcript"]').value,'75/6/1 две штуки');});
test('before Friday deadline outstanding work is not called failure',async()=>{const h=harness();await h.settle();await h.click('view','control');assert.doesNotMatch(h.document.querySelector('.tr-list').textContent,/Не выполнено|Просрочено/);assert.match(h.document.body.textContent,/Контроль выполнения/);});

test('changed transcript cannot save stale extracted quantities',async()=>{const h=harness();await h.settle();await h.click('shelf');h.input('transcript','75/6/1 две штуки');await h.click('parse-shelf');h.input('transcript','75/6/1 пять штук');await h.click('save-shelf');assert.equal(h.calls.filter(c=>c.name==='crm_shelf_save_v4').length,0);assert.match(h.document.body.textContent,/актуальную диктовку/);});
test('concurrent transcript edit invalidates in-flight parse result',async()=>{const h=harness();await h.settle();await h.click('shelf');let resolve;h.db.functions.invoke=()=>new Promise(r=>resolve=r);h.input('transcript','75/6/1 две штуки');await h.click('parse-shelf');h.input('transcript','75/6/1 пять штук');resolve({data:{items:[{sku:'75/6/1',shelf_qty:2}]}});await h.settle();await h.click('save-shelf');assert.equal(h.calls.filter(c=>c.name==='crm_shelf_save_v4').length,0);});
test('Lera prepares selected route and waits for confirmation before creation',async()=>{const h=harness();await h.settle();h.db.functions.invoke=async(name,{body})=>{h.calls.push({name,args:body});return {data:body.action==='prepare_plan_v5'?{mode:'prepared',summary:'75/6/1 — 2 шт.',draft:{action:'route_task_v4',client_id:cid,route_id:rid,items:[{sku:'75/6/1',qty:2}]},approval_token:'signed'}:{mode:'created_task',created:1}}};h.input('question','Поставь задачу 75/6/1 — 2 шт.');await h.click('ask-lera');assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);assert.match(h.document.body.textContent,/Ничего не создано/);await h.click('confirm-agent-task');const c=h.calls.find(c=>c.args?.action==='commit_workspace_v5');assert.equal(c.args.client_id,cid);assert.equal(c.args.route_id,rid);assert.equal(c.args.confirmation,'подтверждаю');});
test('manager Lera never enters boss plan-create path',async()=>{const h=harness('manager');await h.settle();assert.equal(h.api.prepareAgentTask('Поставь задачу 75/6/1 — 2 шт.'),null);});
test('failed audio fragments retain FIFO order and retry without losing clips',async()=>{
 let time=0;const recorders=[],tracks={stopped:0,stop(){this.stopped++}};
 class Recorder{static isTypeSupported(){return true}constructor(){this.state='inactive';this.mimeType='audio/webm';recorders.push(this)}start(){this.state='recording'}stop(){if(this.state==='inactive')return;this.state='inactive';time+=1000;this.ondataavailable({data:new Blob(['a'.repeat(1000)],{type:'audio/webm'})});this.onstop();}}
 const h=harness('manager',{MediaRecorder:Recorder,Blob,File,FormData,performance:{now:()=>time},navigator:{mediaDevices:{async getUserMedia(){return {getTracks:()=>[tracks]}}}}});await h.settle();let fail=true,n=0;h.db.functions.invoke=async()=>fail?{error:{message:'offline'}}:{data:{text:'Фрагмент '+(++n)}};
 await h.click('shelf');await h.click('shelf-voice');assert.equal(h.api.recording(),true);
 recorders[0].stop();await h.settle();await h.settle();assert.ok(tracks.stopped>0);assert.match(h.document.body.textContent,/Повторить распознавание · 2/);
 fail=false;await h.click('retry-voice');await h.settle();assert.equal(h.document.querySelector('[data-tr-field="transcript"]').value,'Фрагмент 1 Фрагмент 2');assert.equal(h.api.recording(),false);assert.doesNotMatch(h.document.body.textContent,/Повторить распознавание ·/);
});
test('microphone denial does not leave Lera stuck recording',async()=>{class Recorder{}const h=harness('manager',{MediaRecorder:Recorder,navigator:{mediaDevices:{async getUserMedia(){throw Error('permission denied')}}}});await h.settle();await h.click('shelf');await h.click('shelf-voice');assert.equal(h.api.recording(),false);assert.match(h.document.body.textContent,/permission denied/);});
test('missed cutoff is visible without mislabelling an open week',async()=>{const h=harness();await h.settle();h.data.crm_task_contracts_v4[0].state='not_achieved';h.data.crm_task_contracts_v4[0].progress_pct=0;await h.click('refresh');assert.match(h.document.body.textContent,/Отгрузка к сроку не подтверждена 1С/);});
test('manager chart counts potential and work tasks separately',async()=>{const h=harness();await h.settle();h.data.tasks.push({id:'lead-task',client_id:cid,manager_name:'Руднев',title:'Потенциальный этап',done:true});h.data.crm_task_assignments_v5.push({task_id:'lead-task',client_id:cid,route_id:rid,manager_name:'Руднев',kind:'potential',week_start:'2026-11-16',completed_at:'2026-11-15T12:00:00Z'});await h.click('refresh');h.openSummary();const bars=[...h.document.querySelectorAll('[data-tr="bar-manager"]')].map(x=>x.textContent);assert.equal(bars.length,2);assert.match(bars[0],/Рабочие.*0% · 0\/1/);assert.match(bars[1],/Потенциальные.*100% · 1\/1/);});

function batchFixture(){const h=harness();h.data.crm_task_assignments_v5=[];h.ctx.allClients.push({id:'lead',name:'Потенциальный клиент',client_status:'Потенциальный',manager_name:'Руднев'},{id:'network',name:'Сеть',client_status:'Рабочий',manager_name:'Руднев'});h.ctx.allRoutePlans.push({id:'linked',client_id:'lead',linked_client_ids:['lead'],manager_name:'Руднев',visit_date:'2026-11-18',approved:true},{id:'network-route',client_id:'network',manager_name:'Руднев',visit_date:'2026-11-18',approved:true,is_network_point:true});h.db.functions.invoke=async(name,{body})=>{h.calls.push({name,args:body});return {data:body.action==='commit_workspace_v5'?{mode:'created_task',task:{id:'created-'+body.client_id}}:{mode:'prepared',draft:body.plan||{title:'Согласовать и отгрузить',basis:'История покупок',expected_result:'Проверяемый результат',stage:body.client_id==='lead'?'profile':'shipment',items:body.client_id==='lead'?[]:[{sku:'75/6/1',product:'Товар',qty:2}],client_id:body.client_id,route_id:body.route_id},approval_token:'signed'}};};return h;}
test('generation opens manager/day selector and prepares whole selected route without writes',async()=>{const h=batchFixture();await h.settle();await h.click('generate');assert.equal(h.api.snapshot().view,'tasks');assert.ok(h.document.querySelector('[role="dialog"]'));assert.ok(!h.document.querySelector('[data-tr="view"][data-value="generate"]'));assert.equal(h.calls.filter(x=>x.args?.action).length,0);await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');await h.settle();const calls=h.calls.filter(x=>x.args?.action==='prepare_plan_v5');assert.deepEqual(calls.map(x=>x.args.client_id),[cid,'lead']);assert.equal(h.calls.filter(x=>x.args?.action==='commit_workspace_v5').length,0);assert.match(h.document.querySelector('[role="dialog"]').textContent,/Готово к утверждению: 2/);await h.click('batch-approve');await h.settle();assert.equal(h.calls.filter(x=>x.args?.action==='validate_plan_v5').length,2);assert.equal(h.calls.filter(x=>x.args?.action==='commit_workspace_v5').length,2);await h.click('batch-approve');assert.equal(h.calls.filter(x=>x.args?.action==='commit_workspace_v5').length,2);});
test('one failed proposal does not lose other clients and retry only prepares failures',async()=>{const h=batchFixture(),original=h.db.functions.invoke;let failed=false;h.db.functions.invoke=async(n,args)=>{if(args.body.action==='prepare_plan_v5'&&args.body.client_id===cid&&!failed){failed=true;return {error:{message:'offline'}};}return original(n,args);};await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');assert.match(h.document.querySelector('[role="dialog"]').textContent,/offline/);await h.click('batch-retry');assert.equal(h.calls.filter(x=>x.args?.action==='prepare_plan_v5'&&x.args.client_id==='lead').length,1);assert.match(h.document.querySelector('[role="dialog"]').textContent,/Готово к утверждению: 2/);});
test('unselected proposals are not committed and edited quantities are revalidated',async()=>{const h=batchFixture();await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');const check=h.document.querySelector('[data-batch-field="selected"][data-row="1"]');check.checked=false;check.dispatchEvent(new h.window.Event('input',{bubbles:true}));const qty=h.document.querySelector('[data-batch-field="qty"]');qty.value='3';qty.dispatchEvent(new h.window.Event('input',{bubbles:true}));await h.click('batch-approve');await h.settle();const commits=h.calls.filter(x=>x.args?.action==='commit_workspace_v5');assert.equal(commits.length,1);assert.equal(commits[0].args.draft.items[0].qty,3);});

test('all historical states and missing clients remain reachable across dates without writes',async()=>{const h=harness();h.data.crm_task_assignments_v5=[];h.data.crm_task_contracts_v4=[];h.data.tasks.push(...[{id:'old-done',done:true,review_status:'approved'},{id:'old-open',done:false,review_status:'approved'},{id:'old-review',done:false,review_status:'stale_review'},{id:'old-pending',done:false,review_status:'pending'}].map(x=>({...x,client_id:'archived-client',manager_name:'Руднев',text:'Сохранённое поручение '+x.id,due_date:'2026-07-01',created_at:'2026-06-29T12:00:00Z',fact_result:'Исходный результат'})));await h.settle();await h.click('view','history');const text=h.document.querySelector('.tr-list').textContent;for(const id of ['old-done','old-open','old-review','old-pending'])assert.match(text,new RegExp(id));assert.match(text,/сохранённая отметка/);assert.doesNotMatch(h.document.body.textContent,/Прежние поручения/);assert.equal(h.calls.filter(c=>!['crm_tasks_feed_status_v4','crm_task_workspace_snapshot_v1'].includes(c.name)).length,0);});
test('center overdue destination uses exact same records including old carry-over',async()=>{const h=harness();h.data.tasks.push({id:'old-overdue',client_id:cid,manager_name:'Руднев',title:'Просроченное обязательство',due_date:'2026-07-01',done:false,review_status:'approved'});h.api.ensure();await h.settle();const expected=h.api.overview().filter(h.api.overdue).map(t=>t.id);h.api.openOverdue();await h.settle();const rendered=[...h.document.querySelectorAll('.tr-list [data-tr="select"]')].map(x=>x.dataset.value.slice(2));assert.deepEqual(rendered,Array.from(expected));assert.deepEqual(rendered,['old-overdue']);});
test('history loads beyond 500 records and next page keeps all identities',async()=>{const h=harness();h.data.crm_task_assignments_v5=[];h.data.crm_task_contracts_v4=[];h.data.tasks.splice(0,h.data.tasks.length,...Array.from({length:601},(_,i)=>({id:'historic-'+i,client_id:cid,manager_name:'Руднев',title:'Архив '+i,due_date:'2026-07-01',created_at:'2026-07-01T12:00:00Z',done:true,review_status:'approved'})));await h.settle();assert.equal(h.calls.some(c=>c.args?.p_week===null),false);await h.click('view','history');assert.equal(h.document.querySelectorAll('.tr-list [data-tr="select"]').length,50);await h.click('more');assert.equal(h.document.querySelectorAll('.tr-list [data-tr="select"]').length,100);assert.match(h.document.body.textContent,/История всех задач · 601/);});
test('25 of 50 approved work tasks is 50 percent; partial and cancelled do not count as done',async()=>{const h=harness();h.data.tasks.splice(0);h.data.crm_task_assignments_v5.splice(0);h.data.crm_task_contracts_v4.splice(0);for(let i=0;i<50;i++){const id='weekly-'+i;h.data.tasks.push({id,client_id:cid,manager_name:'Руднев',title:'Задача',due_date:'2026-11-20',done:false,review_status:'approved'});h.data.crm_task_assignments_v5.push({task_id:id,client_id:cid,route_id:rid,manager_name:'Руднев',kind:'work',week_start:'2026-11-16',cancelled:i===49});h.data.crm_task_contracts_v4.push({task_id:id,state:i<25?'verified':i===49?'cancelled':'in_progress',progress_pct:i<25?100:50});}await h.settle();h.openSummary();assert.match(h.document.querySelector('[data-tr="metric"][data-value="work"]').textContent,/50%25 из 50/);await h.click('metric','work');assert.equal(h.document.querySelectorAll('.tr-list [data-tr="select"]').length,50);});
test('review can replace, add and remove canonical SKU before any creation',async()=>{const h=batchFixture(),original=h.db.functions.invoke;h.db.functions.invoke=async(n,args)=>args.body.action==='catalog_search_v5'?{data:{items:[{sku:'67/4/21',product:'Конвектор',available:9}]}}:original(n,args);await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');await h.click('batch-edit','0');await h.click('batch-replace','0:0');await h.click('batch-catalog','0');await h.click('batch-pick','0:0');assert.match(h.document.querySelector('[role="dialog"]').textContent,/67\/4\/21/);assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);await h.click('batch-remove','0:0');assert.doesNotMatch(h.document.querySelector('[role="dialog"]').textContent,/67\/4\/21/);await h.click('batch-catalog','0');await h.click('batch-pick','0:0');await h.click('batch-approve');await h.settle();const commit=h.calls.find(c=>c.args?.action==='commit_workspace_v5');assert.equal(commit.args.draft.items[0].sku,'67/4/21');});

test('system-replaced historical tasks are not counted as successful sales or overdue',async()=>{const h=harness();h.data.tasks.push({id:'replaced',client_id:cid,manager_name:'Руднев',due_date:'2026-11-18',done:true,closed_by:'CRM',fact_result:'Заменена более новой актуальной задачей без потери истории.'});await h.settle();await h.click('view','history');assert.match(h.document.querySelector('.tr-list').textContent,/Заменено другой задачей/);assert.equal(h.api.overview().filter(h.api.overdue).length,0);h.openSummary();assert.match(h.document.querySelector('[data-tr="metric"][data-value="work"]').textContent,/0%0 из 2/);});
test('automatic legacy cleanup respects the scoped history-preservation gate',async()=>{let called=0;const names=['cleanupDuplicateOpenTasks','cleanupLegacyTaskBacklog','repairReportedTasks','cleanupPendingAutoTasks'];const h=harness('boss',Object.fromEntries(names.map(n=>[n,async()=>++called])));await h.settle();for(const n of names)assert.equal(await h.window[n](),0);assert.equal(called,0);h.ctx.currentProfile.region='Другой филиал';await h.window[names[0]]();assert.equal(called,1);});

test('history browsing retains list position and navigates without finding the task again',async()=>{
 const h=harness();h.data.tasks.push({...h.data.tasks[0],id:'second',title:'Другая задача',created_at:'2026-11-01'});await h.settle();await h.click('view','history');
 const list=h.document.querySelector('.tr-list');list.scrollTop=230;
 await h.click('next');assert.equal(h.document.querySelector('.tr-list').scrollTop,230);assert.match(h.document.querySelector('.tr-task-nav').textContent,/2 из 2/);
 await h.click('previous');assert.match(h.document.querySelector('.tr-task-nav').textContent,/1 из 2/);
 assert.ok(h.document.querySelector('[data-tr="previous"]').hasAttribute('disabled'));
});
test('typing filters the entire history without a search button and reset restores it',async()=>{
 const h=harness();h.data.tasks.push({...h.data.tasks[0],id:'second',title:'Уникальная задача'});await h.settle();await h.click('view','history');
 const el=h.document.querySelector('[data-tr-search]');el.value='Уникальная';el.dispatchEvent(new h.window.Event('input',{bubbles:true}));while(h.timers.length)h.timers.shift()();await h.settle();
 assert.equal(h.document.querySelectorAll('.tr-client').length,1);assert.match(h.document.querySelector('.tr-client').textContent,/Уникальная/);
 await h.click('clear-filters');assert.equal(h.document.querySelectorAll('.tr-client').length,2);
});
test('long historical text remains available without filling the initial card',async()=>{
 const h=harness();h.data.crm_task_contracts_v4=[];h.data.crm_task_assignments_v5=[];h.data.tasks[0].text='Сохранённое описание. '.repeat(60);await h.settle();
 const detail=h.document.querySelector('.tr-full-text');assert.ok(detail);assert.equal(detail.hasAttribute('open'),false);assert.equal(detail.querySelector('p').textContent,h.data.tasks[0].text);
 assert.equal(h.document.querySelector('.tr-summary').hasAttribute('open'),false);await h.click('view','control');assert.ok(h.document.querySelector('.tr-metrics'));assert.equal(h.document.querySelector('.tr-summary'),null);
});
test('Lera answer stays attached to its task when browsing and returning',async()=>{
 const h=harness();h.data.tasks.push({...h.data.tasks[0],id:'second',title:'Другая задача'});await h.settle();await h.click('brief');
 assert.match(h.document.querySelector('.tr-detail-panel').textContent,/Подтверждено 1 из 2/);
 const selected=h.document.querySelector('.tr-client[aria-current="true"]').dataset.value;const other=[...h.document.querySelectorAll('.tr-client')].find(x=>x.dataset.value!==selected).dataset.value;
 await h.click('select',other);assert.doesNotMatch(h.document.querySelector('.tr-detail-panel').textContent,/Подтверждено 1 из 2/);
 await h.click('select',selected);assert.match(h.document.querySelector('.tr-detail-panel').textContent,/Подтверждено 1 из 2/);
});

test('confirmed Lera report updates the result form instead of retaining stale draft fields',async()=>{
 const h=harness();await h.settle();let body;
 h.db.functions.invoke=async(_,args)=>{body=args.body;return {data:body.action==='prepare_record_v5'?{mode:'prepared',draft:{version:5,operation:'report',client_id:cid,task_id:tid,fact:'Новый результат',next:'Позвонить',date:'2026-11-20'},approval_token:'signed',summary:'Проверьте результат'}:{mode:'saved_task',updated:1}};};
 h.input('question','Запиши новый результат');await h.click('ask-lera');await h.click('confirm-agent-task');await h.click('report');
 assert.equal(h.document.querySelector('[data-tr-field="fact"]').value,'Новый результат');assert.equal(h.document.querySelector('[data-tr-field="nextDate"]').value,'2026-11-20');
});

test('ready proposals remain editable while next client is preparing',async()=>{const h=batchFixture();await h.settle();const original=h.db.functions.invoke;let release,n=0;h.db.functions.invoke=async(name,args)=>args.body.action==='prepare_plan_v5'&&++n===2?await new Promise(r=>release=()=>original(name,args).then(r)):original(name,args);await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');await h.settle();const qty=h.document.querySelector('[data-batch-field="qty"]');assert.ok(qty);assert.equal(qty.hasAttribute('disabled'),false);qty.value='4';qty.dispatchEvent(new h.window.Event('input',{bubbles:true}));await h.click('batch-edit','0');assert.ok(h.document.querySelector('[data-batch-field="request"]'));release();await h.settle();await h.settle();assert.equal(h.document.querySelector('[data-batch-field="qty"]').value,'4');assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);});
 test('All status includes completed tasks and unfinished filter excludes them',async()=>{const h=harness();h.data.tasks.push({...h.data.tasks[0],id:'complete',done:true});await h.settle();await h.click('clear-filters');assert.equal(h.document.querySelectorAll('.tr-client').length,2);await h.click('view','tasks');assert.equal(h.document.querySelectorAll('.tr-client').length,1);});
 test('voice route opens explicitly requested manager and date despite selected old task',async()=>{const h=batchFixture();await h.settle();h.data.route_plans=h.ctx.allRoutePlans;h.data.clients=h.ctx.allClients;await h.api.openAgentRoute({manager:'Руднев',date:'2026-11-18',route_ids:[rid]});await h.settle();assert.equal(h.api.snapshot().week,'2026-11-16');assert.match(h.document.querySelector('[role="dialog"]').textContent,/Руднев/);assert.ok(h.calls.some(c=>c.args?.action==='prepare_plan_v5'));assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);});

test('voice resumes unprepared clients without regenerating reviewed proposals',async()=>{const h=batchFixture(),original=h.db.functions.invoke;let failed=false;h.db.functions.invoke=async(n,args)=>{if(args.body.action==='prepare_plan_v5'&&args.body.client_id===cid&&!failed){failed=true;return {error:{message:'offline'}};}return original(n,args);};await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');assert.match(h.document.querySelector('[role="dialog"]').textContent,/Остались неподготовленные/);h.data.route_plans=h.ctx.allRoutePlans;h.data.clients=h.ctx.allClients;await h.api.openAgentRoute({manager:'Руднев',date:'2026-11-18',route_ids:[rid]});await h.settle();await h.settle();assert.match(h.document.querySelector('[role="dialog"]').textContent,/Готово к утверждению: 2/);assert.equal(h.calls.filter(x=>x.args?.action==='prepare_plan_v5'&&x.args.client_id==='lead').length,1);assert.equal(h.calls.filter(x=>x.args?.action==='commit_workspace_v5').length,0);});

function filter(h,attribute,value){const el=h.document.querySelector('['+attribute+']');if(el.tagName==='SELECT'){for(const o of el.querySelectorAll('option')){o.removeAttribute('selected');if(o.value===value)o.setAttribute('selected','');}}else el.value=value;el.dispatchEvent(new h.window.Event('change',{bubbles:true}));}
test('All managers and new week never reopen old route; explicit return preserves edits',async()=>{const h=batchFixture();h.ctx.allClients.push({id:'other',name:'Другой клиент',client_status:'Рабочий',manager_name:'Шкуран'});await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');const qty=h.document.querySelector('[data-batch-field="qty"]');qty.value='7';qty.dispatchEvent(new h.window.Event('input',{bubbles:true}));await h.click('batch-close');filter(h,'data-tr-manager','');filter(h,'data-tr-week','2026-11-23');await h.settle();await h.click('generate');assert.match(h.document.querySelector('[role="dialog"]').textContent,/1. Выберите менеджера/);assert.doesNotMatch(h.document.querySelector('[role="dialog"]').textContent,/Согласовать и отгрузить/);await h.click('batch-manager','Руднев');assert.equal(h.document.querySelectorAll('[data-tr="batch-day"]').length,0);await h.click('batch-close');filter(h,'data-tr-week','2026-11-16');await h.settle();await h.click('generate');await h.click('batch-manager','Шкуран');await h.click('batch-day','2026-11-18');assert.match(h.document.querySelector('[role="dialog"]').textContent,/Другой клиент/);assert.doesNotMatch(h.document.querySelector('[role="dialog"]').textContent,/Тест Клиент/);await h.click('batch-back');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');assert.equal(h.document.querySelector('[data-batch-field="qty"]').value,'7');assert.equal(h.calls.filter(x=>x.args?.action==='prepare_plan_v5'&&x.args.client_id===cid).length,1);assert.equal(h.calls.filter(x=>x.args?.action==='commit_workspace_v5').length,0);});
test('reopening while stopped request completes waits then shows manager selector',async()=>{const h=batchFixture();await h.settle();const original=h.db.functions.invoke;let release;h.db.functions.invoke=async(n,a)=>a.body.action==='prepare_plan_v5'?await new Promise(r=>release=()=>original(n,a).then(r)):original(n,a);await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');await h.click('batch-close');await h.click('generate');assert.match(h.document.querySelector('[role="dialog"]').textContent,/Завершаю текущую операцию/);release();await h.settle();assert.match(h.document.querySelector('[role="dialog"]').textContent,/1. Выберите менеджера/);assert.equal(h.calls.filter(x=>x.args?.action==='prepare_plan_v5').length,1);});

test('manager sees saved route clients before a sales task is created',async()=>{const h=harness('manager');h.data.tasks=[];h.data.crm_task_assignments_v5=[];h.data.crm_task_contracts_v4=[];await h.settle();filter(h,'data-tr-week','2026-11-16');await h.settle();const agenda=h.document.querySelector('.tr-route-agenda');assert.ok(agenda);assert.match(agenda.textContent,/Тест Клиент/);assert.doesNotMatch(agenda.textContent,/ЧУЖОЙ КЛИЕНТ/);assert.match(agenda.textContent,/Задача ещё не поставлена/);assert.equal(h.document.querySelectorAll('.tr-client').length,0);});

function batchInput(h,field,value,row=0,item=null){const el=h.document.querySelector('[data-batch-field="'+field+'"][data-row="'+row+'"]'+(item==null?'':'[data-item="'+item+'"]'));assert.ok(el,field);el.value=value;el.dispatchEvent(new h.window.Event('input',{bubbles:true}));}
async function reviewRoute(h){await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');await h.settle();}
const zeroUsage={input_tokens:0,output_tokens:0,cached_input_tokens:0,model_calls:0,cost_usd:0};
function recoveryTransport(h,prepare){const original=h.db.functions.invoke;h.db.functions.invoke=async(name,args)=>{
 const b=args.body;if(b.client_id!==cid)return original(name,args);
 h.calls.push({name,args:b});
 if(b.action==='prepare_plan_v5')return prepare(b);
 if(b.action==='catalog_search_v5')return {data:{items:[{sku:'67/4/21',product:'Конвектор Ресанта',available:4}],usage:zeroUsage}};
 if(b.action==='validate_plan_v5')return {data:{mode:'prepared',draft:b.plan,approval_token:'validated-without-ai',usage:zeroUsage}};
 throw Error('Unexpected recovery action '+b.action);
};}
test('editable zero-stock proposal keeps canonical products and can be repaired without a paid regeneration',async()=>{
 const h=batchFixture();recoveryTransport(h,()=>({data:{mode:'editable',draft:{version:5,operation:'create',client_id:cid,route_id:rid,manager_name:'Руднев',route_day:'2026-11-18',title:'Согласовать отгрузку',basis:'История клиента',expected_result:'Отгрузить по SKU',stage:'shipment',items:[{sku:'67/4/1',product:'Тепловая пушка',qty:8}]},validation_error:'TASK_TARGETS_INVALID: 67/4/1: доступно 0 шт.',usage:{...zeroUsage,input_tokens:1200,output_tokens:150,model_calls:1,cost_usd:.0012}}}));
 await reviewRoute(h);const checkbox=h.document.querySelector('[data-batch-field="selected"][data-row="0"]');assert.equal(checkbox.hasAttribute('checked'),false);assert.ok(h.document.querySelector('[data-batch-field="query"][data-row="0"]'));assert.match(h.document.querySelector('[role="dialog"]').textContent,/Тепловая пушка.*доступно 0/s);
 const paidBefore=h.calls.filter(c=>c.args?.action==='prepare_plan_v5').length;
 await h.click('batch-retry');assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5').length,paidBefore);
 await h.click('batch-replace','0:0');await h.click('batch-catalog','0');await h.click('batch-pick','0:0');batchInput(h,'qty','3',0,0);await h.click('batch-validate','0');
 const validated=h.calls.filter(c=>c.args?.action==='validate_plan_v5').at(-1);assert.equal(validated.args.plan.items[0].sku,'67/4/21');assert.equal(validated.args.plan.items[0].product,'Конвектор Ресанта');assert.equal(validated.args.plan.items[0].qty,3);
 assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5').length,paidBefore);assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);assert.equal(h.calls.filter(c=>c.name==='crm_shelf_save_v4').length,0);
 assert.equal(h.document.querySelector('[data-batch-field="selected"][data-row="0"]').hasAttribute('checked'),true);assert.match(h.document.querySelector('.tr-batch-cost').textContent,/0,001200 \$/);
});
for(const scenario of ['oversize','no-data'])test('manual recovery after '+scenario+' starts empty and validates without model calls or shelf changes',async()=>{
 const h=batchFixture(),shelfKey='crm-task-v4:boss:'+cid+'|'+rid,shelfDraft=JSON.stringify({transcript:'Исходная сверка полки, ещё не сохранена',items:[{sku:'75/6/1',shelf_qty:2,reserve_qty:null}]});h.ctx.sessionStorage.setItem(shelfKey,shelfDraft);
 recoveryTransport(h,()=>scenario==='oversize'?{error:{message:'HTTP 400',context:{json:async()=>({error:'TASK_CONTEXT_TOO_LARGE',usage:zeroUsage})}}}:{data:{mode:'needs_details',question:'Уточните товарный профиль клиента',usage:zeroUsage}});
 await reviewRoute(h);assert.ok(h.document.querySelector('[data-tr="batch-manual"][data-value="0"]'));await h.click('batch-manual','0');
 assert.equal(h.document.querySelector('[data-batch-field="title"][data-row="0"]').value,'');assert.equal(h.document.querySelectorAll('[data-batch-field="qty"][data-row="0"]').length,0);assert.equal(h.document.querySelector('[data-batch-field="selected"][data-row="0"]').hasAttribute('checked'),false);
 const paidBefore=h.calls.filter(c=>c.args?.action==='prepare_plan_v5').length;
 batchInput(h,'title','Согласовать заказ');batchInput(h,'basis','Клиент подтвердил интерес');batchInput(h,'expected_result','Отгрузить выбранные товары');
 await h.click('batch-catalog','0');await h.click('batch-pick','0:0');await h.click('batch-validate','0');
 assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5').length,paidBefore);assert.equal(h.calls.filter(c=>c.args?.action==='validate_plan_v5').length,1);assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);assert.equal(h.calls.filter(c=>c.name==='crm_shelf_save_v4').length,0);
 await h.click('batch-close');assert.equal(h.ctx.sessionStorage.getItem(shelfKey),shelfDraft);
});
test('validation returning an unsigned editable draft never reaches commit and never retries AI',async()=>{
 const h=batchFixture(),original=h.db.functions.invoke;h.db.functions.invoke=async(n,a)=>{if(a.body.action==='validate_plan_v5'&&a.body.client_id===cid){h.calls.push({name:n,args:a.body});return {data:{mode:'editable',draft:a.body.plan,validation_error:'TASK_TARGETS_INVALID: доступно 0',usage:zeroUsage}};}return original(n,a);};
 await reviewRoute(h);await h.click('batch-approve');assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5'&&c.args.client_id===cid).length,0);assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5'&&c.args.client_id===cid).length,1);assert.equal(h.document.querySelector('[data-batch-field="selected"][data-row="0"]').hasAttribute('checked'),false);assert.ok(h.document.querySelector('[data-batch-field="query"][data-row="0"]'));
});
test('route usage totals reflect this opening and cached responses add zero',async()=>{
 const h=batchFixture(),original=h.db.functions.invoke;h.db.functions.invoke=async(n,a)=>{const r=await original(n,a);if(a.body.action==='prepare_plan_v5'){r.data.usage={input_tokens:1000,output_tokens:200,cached_input_tokens:100,model_calls:1,cost_usd:.0015};if(a.body.client_id==='lead')r.data.cache_hit=true;}return r;};
 await reviewRoute(h);let text=h.document.querySelector('.tr-batch-cost').textContent;assert.match(text,/0,001500 \$/);assert.match(text,/Вызовов модели: 1 · вход: 1000 · выход: 200 · из кеша: 100/);
 await h.click('batch-edit','0');batchInput(h,'request','Увеличь предложение с учётом заказа клиента');await h.click('batch-replan','0');text=h.document.querySelector('.tr-batch-cost').textContent;assert.match(text,/0,003000 \$/);assert.match(text,/Вызовов модели: 2/);
 await h.click('batch-close');await h.click('generate');assert.doesNotMatch(h.document.querySelector('.tr-batch-cost').textContent,/0,003000/);
});
test('whole week prepares only missing route/client obligations and retains distinct linked points',async()=>{
 const h=batchFixture();h.ctx.allClients.push({id:'point2',name:'Тест Клиент · вторая карточка ТТ',client_status:'Рабочий',manager_name:'Руднев'});h.ctx.allRoutePlans[0].linked_client_ids=[cid,'point2'];h.ctx.allRoutePlans.push({id:'day19',client_id:'point2',client_name:'Вторая ТТ',manager_name:'Руднев',visit_date:'2026-11-19',approved:true,address:'ТТ 2'});
 h.data.crm_task_assignments_v5=[{task_id:'existing',route_id:rid,client_id:cid,cancelled:false},{task_id:'cancelled',route_id:'day19',client_id:'point2',cancelled:true}];
 await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');
 assert.match(h.document.querySelector('[data-tr="batch-day"][data-value="week"]').textContent,/Вся неделя · 2 без задачи · 1 связанных визитов/);assert.match(h.document.querySelector('[data-tr="batch-day"][data-value="2026-11-18"]').textContent,/2 без задачи/);assert.match(h.document.querySelector('[data-tr="batch-day"][data-value="2026-11-19"]').textContent,/1 без задачи/);
 await h.click('batch-day','week');const prepares=h.calls.filter(c=>c.args?.action==='prepare_plan_v5');assert.equal(prepares.length,2);assert.equal(prepares.filter(c=>c.args.client_id===cid&&c.args.route_id===rid).length,0);assert.equal(prepares.filter(c=>c.args.client_id==='point2').length,1);assert.ok(prepares.some(c=>c.args.client_id==='point2'&&c.args.route_id===rid));assert.equal(prepares.some(c=>c.args.client_id==='point2'&&c.args.route_id==='day19'),false);assert.ok(h.document.querySelector('[data-tr="batch-open-draft"]'));assert.ok(prepares.every(c=>!c.args.regenerate));assert.match(h.document.querySelector('[role="dialog"]').textContent,/ТТ 2/);
 batchInput(h,'qty','7',0,0);await h.click('batch-back');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-18');assert.equal(h.document.querySelector('[data-batch-field="qty"][data-row="0"]').value,'7');assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5').length,2);assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);
});
test('week review cache includes the selected week and never reopens another week drafts',async()=>{
 const h=batchFixture();await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','week');batchInput(h,'qty','6',0,0);await h.click('batch-close');filter(h,'data-tr-week','2026-11-23');await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');assert.equal(h.document.querySelector('[data-tr="batch-day"][data-value="week"]'),null);assert.doesNotMatch(h.document.querySelector('[role="dialog"]').textContent,/Согласовать и отгрузить/);
 await h.click('batch-close');filter(h,'data-tr-week','2026-11-16');await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','week');assert.equal(h.document.querySelector('[data-batch-field="qty"][data-row="0"]').value,'6');assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5'&&c.args.client_id===cid).length,1);
});
test('server existing legal-week result skips AI review and preserves the current visit identity',async()=>{
 const h=batchFixture(),original=h.db.functions.invoke;h.db.functions.invoke=async(n,a)=>{if(a.body.action==='prepare_plan_v5'&&a.body.client_id===cid){h.calls.push({name:n,args:a.body});return {data:{mode:'existing',task_id:'already',existing:{reason:'legal_week',task_id:'already',route_id:'different-visit',route_day:'2026-11-20'},usage:zeroUsage}};}return original(n,a);};
 await reviewRoute(h);assert.match(h.document.querySelector('[role="dialog"]').textContent,/У юрлица уже есть задача на этой неделе/);assert.match(h.document.querySelector('[role="dialog"]').textContent,/ТТ 1/);assert.equal(h.document.querySelector('[data-batch-field="qty"][data-row="0"]'),null);assert.equal(h.document.querySelector('[data-tr="batch-manual"][data-value="0"]'),null);await h.click('batch-retry');assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5'&&c.args.client_id===cid).length,1);assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);
});
test('a fresh page restores persisted paid drafts without another model call',async()=>{
 const persisted=new Map();let paid=0;
 function mount(){const h=batchFixture(),original=h.db.functions.invoke;h.db.functions.invoke=async(n,a)=>{const b=a.body;if(b.action==='prepare_plan_v5'){h.calls.push({name:n,args:b});const key=b.route_id+'|'+b.client_id,stored=persisted.get(key);if(stored)return {data:{...structuredClone(stored),cache_hit:true,usage:zeroUsage,persistence:{revision:1,state:'ready',reused:true}}};paid++;const value={mode:b.client_id===cid?'editable':'prepared',draft:{version:5,operation:'create',route_id:b.route_id,client_id:b.client_id,title:'Сохранённое предложение',basis:'История',expected_result:'Проверяемый результат',stage:b.client_id===cid?'shipment':'profile',items:b.client_id===cid?[{sku:'67/4/21',product:'Конвектор из сохранённого черновика',qty:3}]:[]},approval_token:b.client_id===cid?undefined:'signed',validation_error:b.client_id===cid?'TASK_TARGETS_INVALID: проверьте количество':undefined};persisted.set(key,structuredClone(value));return {data:{...value,usage:{...zeroUsage,model_calls:1,cost_usd:.001},persistence:{revision:1,state:'ready',reused:false}}};}if(b.action==='validate_plan_v5'){h.calls.push({name:n,args:b});return {data:{mode:'prepared',draft:b.plan,approval_token:'validated',usage:zeroUsage,persistence:{revision:2,state:'ready',reused:false}}};}return original(n,a);};return h;}
 const first=mount();await reviewRoute(first);assert.equal(paid,2);const reloaded=mount();await reviewRoute(reloaded);assert.equal(paid,2);assert.match(reloaded.document.querySelector('[role="dialog"]').textContent,/Конвектор из сохранённого черновика/);assert.match(reloaded.document.querySelector('.tr-batch-cost').textContent,/0,000000 \$/);assert.equal(reloaded.document.querySelector('[data-batch-field="selected"][data-row="0"]').hasAttribute('checked'),false);await reloaded.click('batch-validate','0');assert.equal(reloaded.calls.find(c=>c.args?.action==='validate_plan_v5').args.expected_draft_revision,1);assert.equal(paid,2);assert.equal(reloaded.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);
});
test('explicit paid regeneration requires changed instructions and reuses request identity after a network error',async()=>{
 const h=batchFixture(),original=h.db.functions.invoke;let fail=true;h.db.functions.invoke=async(n,a)=>{const b=a.body;if(b.action==='prepare_plan_v5'&&b.client_id===cid&&b.regenerate){h.calls.push({name:n,args:b});if(fail){fail=false;return {error:{message:'network lost'}};}return {data:{mode:'prepared',draft:{title:'Изменённый план',basis:'Заказ',expected_result:'Отгрузка',stage:'shipment',items:[{sku:'67/4/21',product:'Конвектор',qty:2}]},approval_token:'signed',usage:zeroUsage,persistence:{revision:8,state:'ready'}}};}const r=await original(n,a);if(b.action==='prepare_plan_v5')r.data.persistence={revision:7,state:'ready'};return r;};
 await reviewRoute(h);await h.click('batch-edit','0');await h.click('batch-replan','0');assert.equal(h.calls.filter(c=>c.args?.regenerate).length,0);batchInput(h,'request','Добавь подтверждённый клиентом конвектор');await h.click('batch-replan','0');await h.click('batch-replan','0');let forced=h.calls.filter(c=>c.args?.regenerate);assert.equal(forced.length,2);assert.equal(forced[0].args.request_id,forced[1].args.request_id);assert.match(forced[0].args.request_id,/^[0-9a-f-]{36}$/);assert.equal(forced[0].args.expected_draft_revision,7);await h.click('batch-replan','0');assert.equal(h.calls.filter(c=>c.args?.regenerate).length,2);batchInput(h,'request','Измени количество по новому заказу');await h.click('batch-replan','0');forced=h.calls.filter(c=>c.args?.regenerate);assert.equal(forced.length,3);assert.notEqual(forced[2].args.request_id,forced[1].args.request_id);assert.equal(forced[2].args.expected_draft_revision,8);assert.ok(forced.every(c=>c.args.client_id===cid));assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);
});
test('authoritative legal-week coverage removes already assigned aliases before any paid preparation',async()=>{
 const h=batchFixture(),rpc=h.db.rpc;h.db.rpc=async(n,a)=>{const r=await rpc(n,a);if(n==='crm_task_route_coverage_v1')r.data=r.data.map(x=>x.client_id===cid?{...x,existing:{reason:'legal_week',task_id:'task-on-friday',route_day:'2026-11-20'}}:x);return r;};
 await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');assert.match(h.document.querySelector('[data-tr="batch-day"][data-value="week"]').textContent,/1 без задачи/);await h.click('batch-day','week');const prepares=h.calls.filter(c=>c.args?.action==='prepare_plan_v5');assert.deepEqual(prepares.map(c=>c.args.client_id),['lead']);assert.ok(h.calls.some(c=>c.name==='crm_task_route_coverage_v1'&&c.args.p_week==='2026-11-16'));assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);
});
test('a failed free coverage check blocks preparation until the director retries it',async()=>{
 const h=batchFixture(),rpc=h.db.rpc;let failed=false;h.db.rpc=async(n,a)=>{if(n==='crm_task_route_coverage_v1'&&!failed){failed=true;h.calls.push({name:n,args:a});return {error:{message:'coverage offline'}};}return rpc(n,a);};
 await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');assert.equal(h.document.querySelector('[data-tr="batch-day"]'),null);assert.match(h.document.querySelector('[role="dialog"]').textContent,/coverage offline/);assert.equal(h.calls.filter(c=>c.args?.action).length,0);await h.click('batch-coverage');assert.ok(h.document.querySelector('[data-tr="batch-day"][data-value="week"]'));assert.equal(h.calls.filter(c=>c.args?.action).length,0);
});
test('a linked visit opens its paid original draft without approving or preparing unrelated clients',async()=>{
 const h=batchFixture(),rpc=h.db.rpc,invoke=h.db.functions.invoke;h.ctx.allRoutePlans.push({id:'original-draft-route',client_id:cid,manager_name:'Руднев',visit_date:'2026-11-19',approved:true,address:'Исходная ТТ'});const ref={route_id:'original-draft-route',client_id:cid,route_day:'2026-11-19',manager_name:'Руднев',revision:3,state:'ready'};
 h.db.rpc=async(n,a)=>{const r=await rpc(n,a);if(n==='crm_task_route_coverage_v1')r.data=r.data.map(x=>x.client_id===cid?{...x,draft_ref:ref}:x);return r;};
 h.db.functions.invoke=async(n,a)=>{if(a.body.client_id===cid&&a.body.route_id==='original-draft-route'){h.calls.push({name:n,args:a.body});return {data:{mode:'prepared',draft:{title:'Исходный оплаченный черновик',basis:'История',expected_result:'Заказ',items:[{sku:'67/4/21',product:'Конвектор',qty:2}]},approval_token:'signed',usage:zeroUsage,cache_hit:true,persistence:{revision:3,state:'ready',reused:true}}};}return invoke(n,a);};
 await reviewRoute(h);assert.ok(h.document.querySelector('[data-tr="batch-open-draft"][data-value="0"]'));assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5'&&c.args.client_id===cid).length,0);await h.click('batch-open-draft','0');assert.match(h.document.querySelector('[role="dialog"]').textContent,/Исходный оплаченный черновик/);const original=h.calls.filter(c=>c.args?.action==='prepare_plan_v5'&&c.args.client_id===cid);assert.equal(original.length,1);assert.equal(original[0].args.route_id,'original-draft-route');assert.equal(original[0].args.regenerate,undefined);assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);
});
test('pending preparation continues with the same request ID and no paid regeneration flag',async()=>{
 const h=batchFixture(),invoke=h.db.functions.invoke;let first=true;h.db.functions.invoke=async(n,a)=>{if(a.body.action==='prepare_plan_v5'&&a.body.client_id===cid){h.calls.push({name:n,args:a.body});if(first){first=false;return {data:{mode:'pending',usage:zeroUsage,persistence:{revision:1,state:'preparing'}}};}return {data:{mode:'editable',draft:{title:'Сохранённый черновик',basis:'История',expected_result:'Заказ',items:[]},validation_error:'TASK_SKU_TARGETS_REQUIRED',usage:zeroUsage,persistence:{revision:2,state:'ready',reused:true}}};}return invoke(n,a);};
 await reviewRoute(h);assert.match(h.document.querySelector('[role="dialog"]').textContent,/Подготовка уже идёт/);assert.equal(h.document.querySelector('[data-tr="batch-manual"][data-value="0"]'),null);await h.click('batch-retry');const calls=h.calls.filter(c=>c.args?.action==='prepare_plan_v5'&&c.args.client_id===cid);assert.equal(calls.length,2);assert.equal(calls[0].args.request_id,calls[1].args.request_id);assert.ok(calls.every(c=>!c.args.regenerate));assert.match(h.document.querySelector('[role="dialog"]').textContent,/Сохранённый черновик/);assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5').length,0);
});
test('same route ID moved to a new date restores an unselected editable proposal until free review',async()=>{
 const h=batchFixture(),invoke=h.db.functions.invoke;h.ctx.allRoutePlans.find(r=>r.id===rid).visit_date='2026-11-19';
 h.db.functions.invoke=async(n,a)=>{const b=a.body;if(b.client_id!==cid)return invoke(n,a);h.calls.push({name:n,args:b});const validate=b.action==='validate_plan_v5';assert.ok(validate||b.action==='prepare_plan_v5');return {data:{mode:'prepared',draft:b.plan||{version:5,operation:'create',route_id:rid,client_id:cid,route_day:'2026-11-19',title:'Сохранённое предложение до переноса',basis:'Покупки клиента',expected_result:'Заказ',stage:'shipment',items:[{sku:'67/4/21',product:'Конвектор',qty:2}]},approval_token:'current-date-signature',cache_hit:true,usage:zeroUsage,persistence:{revision:validate?4:3,reused:true,scope_changed:!validate,created_at:'2026-11-16T12:00:00Z'}}};};
 await h.settle();await h.click('generate');await h.click('batch-manager','Руднев');await h.click('batch-day','2026-11-19');assert.match(h.document.querySelector('[role="dialog"]').textContent,/Визит перенесён\. Проверьте сохранённое предложение/);assert.equal(h.document.querySelector('[data-batch-field="selected"][data-row="0"]').hasAttribute('checked'),false);assert.ok(h.document.querySelector('[data-batch-field="query"][data-row="0"]'));assert.equal(h.calls.find(c=>c.args?.action==='prepare_plan_v5').args.route_id,rid);
 await h.click('batch-retry');assert.equal(h.calls.filter(c=>c.args?.action==='prepare_plan_v5').length,1);await h.click('batch-validate','0');const check=h.calls.find(c=>c.args?.action==='validate_plan_v5');assert.equal(check.args.expected_draft_revision,3);assert.equal(check.args.plan.route_day,'2026-11-19');assert.equal(h.document.querySelector('[data-batch-field="selected"][data-row="0"]').hasAttribute('checked'),true);assert.match(h.document.querySelector('[role="dialog"]').textContent,/Восстановлен сохранённый проект/);assert.equal(h.calls.filter(c=>c.args?.action==='commit_workspace_v5'||c.args?.regenerate).length,0);assert.match(h.document.querySelector('.tr-batch-cost').textContent,/0,000000 \$/);
});
test('parallel identical external voice preparation shares one request and changed commands stay separate',async()=>{
 const h=harness();await h.settle();const pending=[];h.db.functions.invoke=(n,a)=>{h.calls.push({name:n,args:a.body});return new Promise(resolve=>pending.push(resolve));};
 const first=h.api.prepareAgentTask('Запиши результат: клиент попросил звонок завтра'),duplicate=h.api.prepareAgentTask('  Запиши результат: клиент попросил звонок завтра  ');assert.equal(h.calls.filter(c=>c.args?.action==='prepare_record_v5').length,1);
 const changed=h.api.prepareAgentTask('Запиши результат: клиент попросил звонок в пятницу');assert.equal(h.calls.filter(c=>c.args?.action==='prepare_record_v5').length,2);for(const resolve of pending)resolve({data:{mode:'needs_details',question:'Уточните время'}});await Promise.all([first,duplicate,changed]);
 const next=h.api.prepareAgentTask('Запиши результат: клиент попросил звонок завтра');assert.equal(h.calls.filter(c=>c.args?.action==='prepare_record_v5').length,3);pending.at(-1)({data:{mode:'needs_details',question:'Уточните время'}});await next;
});
test('failed shared voice preparation clears its entry and a later retry can succeed',async()=>{
 const h=harness();await h.settle();let reject,invokes=0;h.db.functions.invoke=()=>{invokes++;return invokes===1?new Promise((_,no)=>reject=no):Promise.resolve({data:{mode:'needs_details',question:'Уточните дату'}});};
 const first=h.api.prepareAgentTask('Запиши результат: позвонить клиенту'),duplicate=h.api.prepareAgentTask('Запиши результат: позвонить клиенту');reject(Error('offline'));const results=await Promise.allSettled([first,duplicate]);assert.equal(invokes,1);assert.ok(results.every(x=>x.status==='rejected'));assert.equal((await h.api.prepareAgentTask('Запиши результат: позвонить клиенту')).mode,'needs_details');assert.equal(invokes,2);
});
test('identical voice text attached to another selected task is not merged',async()=>{
 const h=harness();h.data.tasks.push({...h.data.tasks[0],id:'another-task',title:'Другая задача'});await h.settle();const pending=[];h.db.functions.invoke=(n,a)=>{h.calls.push({name:n,args:a.body});return new Promise(resolve=>pending.push(resolve));};
 const first=h.api.prepareAgentTask('Запиши результат: позвонить завтра');await h.click('select','t:another-task');const second=h.api.prepareAgentTask('Запиши результат: позвонить завтра');assert.deepEqual(h.calls.filter(c=>c.args?.action==='prepare_record_v5').map(c=>c.args.task_id),[tid,'another-task']);for(const resolve of pending)resolve({data:{mode:'needs_details',question:'Уточните дату'}});await Promise.all([first,second]);
});
test('automatic review runs once for an unchanged saved result and reruns for changed content',async()=>{
 const h=harness('manager');await h.settle();let reviews=0;h.db.functions.invoke=async(n,a)=>{h.calls.push({name:n,args:a.body});reviews++;return {data:{answer:'Оценка результата '+reviews}};};await h.click('report');h.input('fact','Клиент согласовал часть заказа');h.input('reason','Нужно уточнить количество');h.input('next','Позвонить закупщику');h.input('nextDate','2026-11-19');await h.click('save-report');await h.api.refresh();await h.settle();await h.click('save-report');assert.equal(reviews,1);assert.match(h.document.querySelector('.tr-detail-panel').textContent,/Оценка результата 1/);
 h.input('fact','Клиент согласовал весь заказ');await h.click('save-report');assert.equal(reviews,2);assert.match(h.document.querySelector('.tr-detail-panel').textContent,/Оценка результата 2/);assert.equal(h.calls.filter(c=>c.name==='crm_task_report_v4').length,3);
 const restored=harness('manager',{sessionStorage:h.ctx.sessionStorage});await restored.settle();let restoredReviews=0;restored.db.functions.invoke=async()=>{restoredReviews++;return {data:{answer:'Лишняя новая оценка'}};};await restored.click('report');await restored.click('save-report');assert.equal(restoredReviews,0);assert.match(restored.document.querySelector('.tr-detail-panel').textContent,/Оценка результата 2/);
});
test('saved report review follows contract, shelf and fresh client facts while ignoring refresh metadata',async()=>{
 const h=harness('manager');h.data.crm_shelf_scans_v4=[{id:'scan-1',client_id:cid,route_id:rid,created_at:'2026-11-15T09:00:00Z',items:[{sku:'75/6/1',shelf_qty:2,reserve_qty:0}],merchandising_note:'Выкладка сверена'}];await h.settle();let reviews=0;h.db.functions.invoke=async()=>({data:{answer:'Оценка '+(++reviews)}});await h.click('report');h.input('fact','Клиент согласовал заказ');h.input('next','Проверить отгрузку');h.input('nextDate','2026-11-19');await h.click('save-report');assert.equal(reviews,1);
 h.data.crm_task_contracts_v4[0].checked_at='2026-11-15T10:00:00Z';h.data.crm_task_contracts_v4[0].revision=9;h.data.crm_shelf_scans_v4[0].id='same-business-facts-new-event-id';await h.api.refresh();await h.settle();await h.click('save-report');assert.equal(reviews,1);
 h.data.crm_task_contracts_v4[0].progress[0].actual=2;h.data.crm_task_contracts_v4[0].progress[0].remaining=0;h.data.crm_task_contracts_v4[0].state='verified';await h.api.refresh();await h.settle();await h.click('save-report');assert.equal(reviews,2);
 h.data.crm_shelf_scans_v4.push({id:'scan-2',client_id:cid,route_id:rid,created_at:'2026-11-15T11:00:00Z',items:[{sku:'75/6/1',shelf_qty:0,reserve_qty:0}],merchandising_note:'Полка опустела'});await h.api.refresh();await h.settle();await h.click('save-report');assert.equal(reviews,3);
 h.data.clients=[{...h.ctx.allClients[0],assortment:'Климатическое оборудование',sku_our:5,updated_at:'2026-11-15T11:05:00Z'}];await h.api.refresh();await h.settle();await h.click('save-report');assert.equal(reviews,4);assert.equal(h.ctx.allClients[0].assortment,undefined);
 h.data.clients[0].updated_at='2026-11-15T11:06:00Z';await h.api.refresh();await h.settle();await h.click('save-report');assert.equal(reviews,4);
});
test('saved report review expires when control passes or the business day changes',async()=>{
 let now=Date.parse('2026-11-20T11:59:00Z');class ClockDate extends Date{constructor(...args){super(...(args.length?args:[now]))}static now(){return now;}}
 const h=harness('manager',{Date:ClockDate});await h.settle();let reviews=0;h.db.functions.invoke=async()=>({data:{answer:'Оценка '+(++reviews)}});await h.click('report');h.input('fact','Отгрузка ещё не подтверждена');h.input('next','Дождаться сверки 1С');h.input('nextDate','2026-11-20');await h.click('save-report');await h.click('save-report');assert.equal(reviews,1);
 now=Date.parse('2026-11-20T12:01:00Z');await h.click('save-report');assert.equal(reviews,2);now=Date.parse('2026-11-21T09:00:00Z');await h.click('save-report');assert.equal(reviews,3);
});

test('manager reuses shelf count from Tasks and route Visit, parses voice and saves once',async()=>{
 const {window:domWindow,document}=parseHTML('<html><body><div id="page-tasks" class="active"></div>'+
  '<div id="modal-quick-visit"><input id="qv-client-id"><div id="qv-open-tasks"></div><div id="qv-sku-block"></div></div></body></html>');
 const calls=[], cache=new Map(), listeners=new Map();
 const mockClient={id:cid,name:'Рабочий клиент',role_type:'А',client_status:'Рабочий',manager_name:'Руднев'};
 const otherClient={id:'large',name:'Руд Буд ЧТУП',role_type:'AAA',client_status:'Рабочий',manager_name:'Руднев'};
 const smallRoute={id:rid,client_id:cid,manager_name:'Руднев',approved:true,address:'Два адреса',visit_date:'2026-11-26'};
 const largeRoute={...smallRoute,id:'large-route',client_id:otherClient.id};
 const nextRoute={...smallRoute,id:'next-visit-route',visit_date:'2026-12-15'};
 const products=[{sku:'67/2/21',product:'Тепловентилятор',category:'Климатическое оборудование',subgroup:'Тепловентиляторы',last_month:'2026-11-01'},
  {sku:'75/6/1',product:'Шлифмашина',category:'Инструмент',subgroup:'Шлифмашины',last_month:'2026-10-01'},
  {sku:'63/6/1',product:'Стабилизатор',category:'Стабилизаторы, ЛАТРы',subgroup:'Стабилизаторы',last_month:'2026-11-01'},
  {sku:'63/6/63',product:'Стабилизатор',category:'Стабилизаторы, ЛАТРы',subgroup:'Стабилизаторы',last_month:'2026-11-01'}];
 let now=0,releaseCount=0, saveAttempts=0;
 let savedShelf;
 class Recorder {
  static isTypeSupported(){return true;}
  constructor(){this.mimeType='audio/webm';}
  start(){this.state='recording';}
  stop(){this.state='inactive';this.ondataavailable({data:new Blob(['clip'])});void this.onstop();}
 }
 const window={
  document,Event:domWindow.Event,navigator:{onLine:true,mediaDevices:{async getUserMedia(){return {getTracks:()=>[{stop(){releaseCount++;}}]}}}},
  MediaRecorder:Recorder,crypto:{randomUUID:()=> '5ff2aeb9-8bbc-42a0-966c-943def5dfb83'},
  addEventListener(name,fn){listeners.set(name,fn);},dispatchEvent(event){listeners.get(event.type)?.(event);},
  openQuickVisit(client){
   document.getElementById('qv-client-id').value=client;
   document.getElementById('modal-quick-visit').classList.add('open');
  }
 };
 const listData={route_plans:[smallRoute,largeRoute,nextRoute],clients:[mockClient,otherClient],users:[{name:'Руднев'}]};
 const db={
  from(table){
   const query={};
   for(const key of ['select','eq','gte','lte','range','in','order'])query[key]=()=>query;
   query.then=resolve=>Promise.resolve({data:listData[table]||[]}).then(resolve);
   return query;
  },
  async rpc(name,args){
   calls.push({name,args});
   if(name==='crm_shelf_visit_context_v6'){
    const previous=args.p_client===cid?savedShelf:null;
    return {data:{eligible:true,shelf_due:!previous,last_scan_at:previous?.at,next_due_on:previous?.next_due_on,monthly_items:previous?.items,address:'Пионерская, 35',legal_history:true,items:products,rotation:[{sku:'75/6/1',product:'Шлифмашина',rotation_reason:'marked_slow'}]}};
   }
   if(name==='crm_shelf_visit_save_v6' && ++saveAttempts===1)return {error:{message:'timeout'}};
   if(name==='crm_shelf_visit_save_v6'){
    savedShelf={saved:true,at:'2026-11-26T11:00:00Z',next_due_on:'2027-01-26',items:args.p_items};
    return {data:savedShelf};
   }
   return {data:null};
  },
  functions:{async invoke(name){assert.equal(name,'crm-voice-transcribe-v1');return {data:{text:'67/2/21 — 2 штуки, запас 1'}};}}
 };
 class FixedDate extends Date{constructor(...args){super(...(args.length?args:['2026-11-26T12:00:00Z']))}}
 const ctx=vm.createContext({window,document,Date:FixedDate,Intl,db,console,Blob,FormData,AbortController,performance:{now:()=>now},
  currentProfile:{id:'manager',role:'manager',region:'Витебск',name:'Руднев'},allTasks:[],allClients:[mockClient,otherClient],
  allRoutePlans:[smallRoute,largeRoute,nextRoute],routeClients:[],
  sessionStorage:{getItem:key=>cache.get(key),setItem:(key,value)=>cache.set(key,value)},
  setTimeout:()=>1,clearTimeout(){},setInterval(){}
 });
 const shelfSource=fs.readFileSync(new URL('../assets/306-shelf-route-count-v1.js',import.meta.url),'utf8');
 vm.runInContext(shelfSource,ctx);
 vm.runInContext(source,ctx);
 const wait=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
 const click=async selector=>{const b=document.querySelector(selector);assert.ok(b,selector);b.click();await wait();};
 window.RESANTA_TASKS_ROUTE_V4.paint();
 await wait();
 await click('[data-tr="view"][data-value="shelf"]');
 assert.match(document.querySelector('#tasks-route-v4').textContent,/Пионерская, 35/);
 assert.match(document.querySelector('#tasks-route-v4').textContent,/Отгрузки 1С по юрлицу/);
 assert.match(document.querySelector('[data-tr-shelf-route]').textContent,/Руд Буд/);
 await click('#tasks-route-v4 [data-shelf-action="record"]');
 now=1200;
 await click('#tasks-route-v4 [data-shelf-action="record"]');
 assert.equal(releaseCount,1);
 assert.equal(document.querySelector('#tasks-route-v4 [data-shelf-text]').value,'67/2/21 — 2 штуки, запас 1');
 await click('#tasks-route-v4 [data-shelf-action="parse"]');
 const row=document.querySelector('#tasks-route-v4 [data-sku="67/2/21"]');
 assert.equal(row.querySelector('select').value,'in_stock');
 assert.equal(row.querySelector('[data-shelf-line="reserve_qty"]').value,'1');
 window.openQuickVisit(cid,smallRoute.visit_date);
 await wait();
 const visit=document.getElementById('qv-shelf-count');
 assert.equal(visit.nextElementSibling.id,'qv-open-tasks');
 assert.match(visit.querySelector('summary').textContent,/Пересчёт полки.*Пора пересчитать/);
 assert.match(visit.querySelector('[data-shelf-rotation]').textContent,/75\/6\/1.*Неликвид/);
 assert.equal(visit.querySelector('[data-sku="67/2/21"] [data-shelf-line="shelf_qty"]').value,'2');
 assert.deepEqual(Array.from(visit.querySelector('[data-sku="67/2/21"] [data-shelf-line="status"]').options,option=>option.textContent),
  ['Выберите итог','Есть на ТТ','Брали под заказ','Неликвид','Отгрузили','Нет на складе','Нет в ТТ']);
 const groups=visit.querySelector('[data-shelf-category]');
 groups.querySelector('option[value="Климатическое оборудование"]').selected=true;
 groups.dispatchEvent(new window.Event('change',{bubbles:true}));
 assert.deepEqual(Array.from(visit.querySelector('[data-shelf-subgroup]').options,o=>o.textContent),['Все подгруппы','Тепловентиляторы']);
 assert.equal(visit.querySelector('[data-sku="75/6/1"]'),null);
 groups.querySelector('option[value=""]').selected=true;
 groups.dispatchEvent(new window.Event('change',{bubbles:true}));
 assert.equal(visit.querySelector('[data-sku="67/2/21"] [data-shelf-line="status"]').value,'in_stock');
 const transcript=visit.querySelector('[data-shelf-text]');
 transcript.value='67/2/21 — 3 штуки, запас 1';
 transcript.dispatchEvent(new window.Event('input',{bubbles:true}));
 await click('#qv-shelf-count [data-shelf-action="save"]');
 assert.match(visit.querySelector('[data-shelf-save]').textContent,/Диктовка изменена/);
 assert.equal(calls.filter(call=>call.name==='crm_shelf_visit_save_v6').length,0);
 await click('#qv-shelf-count [data-shelf-action="parse"]');
 const search=visit.querySelector('[data-shelf-search]');
 search.value='75/6/1';
 search.dispatchEvent(new window.Event('input',{bubbles:true}));
 const otherResult=visit.querySelector('[data-sku="75/6/1"] select');
 otherResult.querySelector('option[value="slow_moving"]').selected=true;
 otherResult.dispatchEvent(new window.Event('change',{bubbles:true}));
 search.value='';
 search.dispatchEvent(new window.Event('input',{bubbles:true}));
 for(const [sku,status] of [['63/6/1','not_in_warehouse'],['63/6/63','not_in_stock']]){
  const select=visit.querySelector('[data-sku="'+sku+'"] select');
  select.querySelector('option[value="'+status+'"]').selected=true;
  select.dispatchEvent(new window.Event('change',{bubbles:true}));
 }
 await click('#qv-shelf-count [data-shelf-action="save"]');
 assert.match(visit.querySelector('[data-shelf-save]').textContent,/Повторите/);
 await click('#qv-shelf-count [data-shelf-action="save"]');
 const saves=calls.filter(call=>call.name==='crm_shelf_visit_save_v6');
 assert.equal(saves.length,2);
 assert.equal(saves[1].args.p_request,saves[0].args.p_request);
 assert.equal(saves[1].args.p_route,rid);
 assert.equal(saves[1].args.p_items[0].shelf_qty,3);
 assert.equal(saves[1].args.p_items[1].status,'slow_moving');
 assert.equal(saves[1].args.p_items[1].shelf_qty,null);
 assert.equal(saves[1].args.p_items[2].status,'not_in_warehouse');
 assert.equal(saves[1].args.p_items[2].shelf_qty,null);
 assert.equal(saves[1].args.p_items[3].status,'not_in_stock');
 assert.equal(saves[1].args.p_items[3].shelf_qty,0);
 assert.equal(visit.querySelector('.crm-shelf-count').open,false);
 assert.equal(visit.querySelector('[data-shelf-badge]').textContent,'');
 assert.match(visit.querySelector('[data-shelf-month]').textContent,/Следующий пересчёт · 26\.01\.2027/);
 window.openQuickVisit(cid,nextRoute.visit_date,nextRoute.id);
 await wait();
 assert.equal(visit.querySelector('[data-shelf-badge]').textContent,'');
 assert.equal(visit.querySelector('[data-shelf-body]').hidden,true);
 assert.match(visit.querySelector('[data-shelf-month]').textContent,/Следующий пересчёт · 26\.01\.2027/);
});

test('shelf Excel accepts variable headers and multi-sheet files without guessing conflicting counts',()=>{
 const window={};
 vm.runInNewContext(fs.readFileSync(new URL('../assets/307-shelf-excel-v1.js',import.meta.url),'utf8'),{window,document:{}});
 const rows=window.crmShelfExcel.inspectSheets([
  [['Отчёт на сегодня'],['Товар','Артикул поставщика','Цена','Остаток','Запас'],
   ['Стабилизатор','63 / 6 / 1','39,50','1 234','2'],['Нет остатков','63/6/63',50,0,'']],
  [['SKU','Остаток Витебск','Остаток Гомель'],['72/14/40',3,6]],
  [['67/1/55','Тепловая пушка',7]]
 ]);
 assert.deepEqual(JSON.parse(JSON.stringify(rows)),[
  {sku:'63/6/1',qty:1234,reserve:2},{sku:'63/6/63',qty:0,reserve:null},
  {sku:'72/14/40',qty:null,reserve:null},{sku:'67/1/55',qty:7,reserve:null}
 ]);
 const alternate=[
  [['Наш артикул','Кол-во, шт.','Начальный остаток','Запас'],['70/8/17','5 шт.',10,2]],
  [['Артикул','Остаток Витебск','Остаток Гомель'],['74/2/1',7,0]]
 ];
 assert.deepEqual(JSON.parse(JSON.stringify(window.crmShelfExcel.inspectSheets(alternate))),[
  {sku:'70/8/17',qty:5,reserve:2},{sku:'74/2/1',qty:null,reserve:null}
 ]);
 assert.deepEqual(JSON.parse(JSON.stringify(window.crmShelfExcel.inspectSheets([alternate[1]],{quantityColumn:2}))),[
  {sku:'74/2/1',qty:0,reserve:null}
 ]);
});

test('a visit saves all resolved Excel rows with manual rows, including after reopening a partial scan',async()=>{
 const storage=new Map(),calls=[];
 const filename='Сверка.xlsx';
 const fileRows=Array.from({length:340},(_,i)=>['67/4/'+(i+1),i,999]);
 const manual={sku:'63/6/37',product:'Стабилизатор'};
 const source=fs.readFileSync(new URL('../assets/306-shelf-route-count-v1.js',import.meta.url),'utf8');
 const excel=fs.readFileSync(new URL('../assets/307-shelf-excel-v1.js',import.meta.url),'utf8');
 const previous={id:'partial-scan',at:'2026-12-03T12:50:36Z',items:[manual]};
 const open=async()=>{
  const {window:dom,document}=parseHTML('<html><body><div id="shelf"></div></body></html>');
  const window={navigator:{onLine:true},crypto:{randomUUID:()=> '5ff2aeb9-8bbc-42a0-966c-943def5dfb83'},
   localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},addEventListener(){}};
  const db={async rpc(name,args){
   if(name==='crm_shelf_visit_context_v6')return {data:{eligible:true,shelf_due:false,excel_enabled:true,
    saved:previous,review_scan_id:previous.id,items:[manual],last_scan_at:previous.at,next_due_on:'2027-02-03'}};
   if(name==='crm_shelf_price_catalog_v2')return {data:args.p_skus.map(sku=>({sku,product:'Товар '+sku}))};
   calls.push({name,args});
   return {data:{id:'saved-scan',at:'2026-12-04T06:16:00Z',items:args.p_items}};
  }};
  const vmContext=vm.createContext({window,document,db,sessionStorage:window.localStorage,
   currentProfile:{id:'manager'},Intl,Date,console});
  vm.runInContext(excel,vmContext);
  window.crmShelfExcel.open=async()=>[{name:'Точка',grid:[['Артикул','Остаток Мозырь','Остаток Калинковичи'],...fileRows]}];
  vm.runInContext(source,vmContext);
  const settle=async()=>{for(let i=0;i<60;i++)await Promise.resolve();};
  const host=document.getElementById('shelf');
  window.crmShelfCount.mount(host,{client:{id:cid},route:{id:rid,city:'Мозырь',address:'Гагарина 83'},inVisit:true});
  await settle();
  const find=name=>host.querySelector(name);
  const click=async name=>{find('[data-shelf-action="'+name+'"]').click();await settle();};
  const change=async element=>{element.dispatchEvent(new dom.Event('change',{bubbles:true}));await settle();};
  return {find,click,change,settle};
 };
 const before=await open();
 await before.click('review');
 assert.equal(before.find('[data-shelf-body]').hidden,false);
 const input=before.find('[data-shelf-excel]');
 Object.defineProperty(input,'files',{value:[{name:filename}]});
 await before.change(input);
 assert.match(before.find('[data-shelf-excel-info]').textContent,/остаток требует уточнения: 340/);
 await before.click('save');
 assert.equal(calls.length,0);
 const quantity=before.find('[data-shelf-excel-quantity]');
 quantity.querySelector('option[value="1"]').selected=true;
 await before.change(quantity);
 assert.match(before.find('[data-shelf-excel-info]').textContent,/Готово: 340/);

 const restored=await open();
 assert.match(restored.find('[data-shelf-excel-info]').textContent,/Готово: 340/);
 const status=restored.find('[data-shelf-line="status"]');
 status.querySelector('option[value="in_stock"]').selected=true;
 await restored.change(status);
 await restored.click('save');
 assert.equal(calls.length,1);
 const [{name,args}]=calls;
 assert.equal(name,'crm_shelf_visit_save_v9');
 assert.equal(args.p_revises,'partial-scan');
 assert.equal(args.p_route,rid);
 assert.equal(args.p_items.length,341);
 assert.equal(args.p_items.find(row=>row.sku==='67/4/1').shelf_qty,0);
 assert.equal(args.p_items.find(row=>row.sku==='67/4/340').shelf_qty,339);
 assert.equal(args.p_items.find(row=>row.sku===manual.sku).status,'in_stock');
});

test('visit SKU draft restores only for the same account, date and route and clears after save',()=>{
 const {window:domWindow,document}=parseHTML('<html></html>');
 const window={},storage=new Map();
 vm.runInNewContext(skuFieldsSource,{window,document,Event:domWindow.Event,
  localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}});
 const fields=window.crmVisitSkuFields;
 const date='2026-11-30',items=[{sku:'75/3/2',product:'Перфоратор',qty:2}];
 const draftKey=fields.draftKey('manager',cid,date,rid,tid);
 const first=fields.create(items,date,{draftKey});
 const firstSelect=first.element.querySelector('select');
 firstSelect.querySelector('[value="refused"]').selected=true;
 firstSelect.dispatchEvent(new domWindow.Event('change',{bubbles:true}));
 first.element.querySelector('input').value='Есть запас';
 first.element.querySelector('input').dispatchEvent(new domWindow.Event('input',{bubbles:true}));
 const restored=fields.create(items,date,{draftKey});
 assert.equal(restored.values()[0].reason,'Есть запас');
 const other=fields.create(items,date,{draftKey:fields.draftKey('manager',cid,date,'other',tid)});
 other.showHistory([{visit_date:'2026-11-28',same_visit:false,items:[{sku:'75/3/2',result:'sent_to_1c'}]}]);
 assert.equal(other.values().length,0);
 assert.match(other.element.textContent,/Сохранённые итоги по артикулам/);
 restored.clearDraft();
 assert.equal(fields.create(items,date,{draftKey}).values().length,0);
});

test('assigned week and overdue filter survive reload without reopening recorded work',async()=>{
 class Monday extends Date {
  constructor(...args){super(...(args.length?args:['2026-12-07T10:53:00Z']));}
  static now(){return Date.parse('2026-12-07T10:53:00Z');}
 }
 const first=harness('boss',{Date:Monday});
 const initialize=h=>{
  const task=h.data.tasks[0], assignment=h.data.crm_task_assignments_v5[0], contract=h.data.crm_task_contracts_v4[0];
  Object.assign(task,{due_date:'2026-12-10',done:true,closed_by:'Руднев'});
  Object.assign(assignment,{week_start:'2026-11-30',route_day:'2026-12-04'});
  Object.assign(contract,{week_start:assignment.week_start,control_at:'2026-12-04T12:00:00Z',state:'partial'});
  h.data.tasks.push(
   {...task,id:'historical-lead',done:true},
   {...task,id:'unconfirmed-lead',done:false},
   {...task,id:'replacement',done:true,closed_by:'CRM',done_comment:'Системно закрыта как заменённая'},
   {...task,id:'shipment-confirmed',done:false});
  h.data.crm_task_assignments_v5.push(
   {...assignment,task_id:'historical-lead',kind:'potential'},
   {...assignment,task_id:'unconfirmed-lead',kind:'potential'},
   {...assignment,task_id:'replacement'},
   {...assignment,task_id:'shipment-confirmed'});
  h.data.crm_task_contracts_v4.push({...contract,task_id:'replacement'},{...contract,task_id:'shipment-confirmed',state:'verified'});
 };
 initialize(first);
 await first.settle();
 filter(first,'data-tr-week','2026-11-30');
 await first.settle();
 const manager=first.document.querySelector('[data-tr-manager]');
 const option=[...manager.options].find(item=>item.textContent==='Руднев');
 option.setAttribute('value','Руднев');
 filter(first,'data-tr-manager','Руднев');
 await first.click('deadline','overdue');
 const ids=h=>[...h.document.querySelectorAll('.tr-client')].map(element=>element.dataset.value);
 assert.deepEqual(ids(first),['t:unconfirmed-lead']);
 await first.click('refresh');
 assert.deepEqual(ids(first),['t:unconfirmed-lead']);
 const reloaded=harness('boss',{Date:Monday,sessionStorage:first.ctx.sessionStorage});
 initialize(reloaded);
 await reloaded.settle();
 assert.equal(reloaded.document.querySelector('[data-tr-week]').value,'2026-11-30');
 assert.match(reloaded.document.querySelector('[data-tr-manager] option[selected]').textContent,/Руднев/);
 assert.equal(reloaded.document.querySelector('[data-tr-range] option[selected]').value,'week');
 assert.equal(reloaded.document.querySelector('[data-tr-status] option[selected]').value,'overdue');
 assert.deepEqual(ids(reloaded),['t:unconfirmed-lead']);
 filter(reloaded,'data-tr-status','done');
 assert.match(reloaded.document.querySelector('[data-value="t:historical-lead"]').textContent,/сохранённая отметка/);
 assert.match(reloaded.document.querySelector('[data-value="t:'+tid+'"]').textContent,/сохранённая отметка/);
 assert.match(reloaded.document.querySelector('[data-value="t:shipment-confirmed"]').textContent,/подтверждено 1С/);
});

test('a visit completion wins over a task snapshot already in flight',async()=>{
 const h=harness();
 const task=h.data.tasks[0], assignment=h.data.crm_task_assignments_v5[0];
 assignment.kind='potential';
 h.data.crm_task_contracts_v4=[];
 await h.settle();
 const rpc=h.db.rpc;
 let release;
 h.db.rpc=async(name,args)=>{
  const reply=await rpc(name,args);
  if(name==='crm_task_workspace_snapshot_v1'&&!release){
   const old=JSON.parse(JSON.stringify(reply));
   return new Promise(resolve=>{release=()=>resolve(old);});
  }
  return reply;
 };
 const pending=h.api.refresh();
 await h.settle();
 assert.ok(release);
 const completed={...task,done:true,done_at:'2026-11-15T12:00:00Z',closed_by:'Руководитель'};
 Object.assign(task,completed);
 assignment.completed_at=completed.done_at;
 h.window.dispatchEvent(new h.window.CustomEvent('crm-visit-review-saved',{detail:{potential_closed:true,task:completed}}));
 release();
 await pending;
 await h.settle();
 assert.ok(!h.document.querySelector('[data-value="t:'+tid+'"]'));
 filter(h,'data-tr-status','done');
 assert.match(h.document.querySelector('[data-value="t:'+tid+'"]').textContent,/итог разбора/);
});

test('director can close overdue shipment with a comment, with no change to 1C evidence',async()=>{
 class Saturday extends Date {
  constructor(...args){super(...(args.length?args:['2026-11-21T12:00:00Z']));}
  static now(){return Date.parse('2026-11-21T12:00:00Z');}
 }
 const manager=harness('manager',{Date:Saturday});
 await manager.settle();
 assert.equal(manager.document.querySelector('[data-tr="director-close"]'),null);
 const h=harness('boss',{Date:Saturday});
 await h.settle();
 const rpc=h.db.rpc;
 h.db.rpc=async(name,args)=>{
  if(name!=='crm_task_director_close_v1')return rpc(name,args);
  h.calls.push({name,args});
  const task=h.data.tasks[0];
  Object.assign(task,{done:true,done_at:'2026-11-21',closed_by:'Руководитель · без 1С',done_comment:args.p_comment});
  return {data:{task},error:null};
 };
 await h.click('deadline','overdue');
 assert.ok(h.document.querySelector('[data-value="t:'+tid+'"]'));
 h.input('directorCloseComment','Согласовано продолжить после сверки полки');
 await h.click('director-close');
 assert.equal(h.document.querySelector('[data-value="t:'+tid+'"]'),null);
 assert.equal(h.data.crm_task_contracts_v4[0].state,'in_progress');
 assert.equal(h.calls.find(x=>x.name==='crm_task_director_close_v1').args.p_task,tid);
 filter(h,'data-tr-status','done');
 assert.match(h.document.getElementById('tasks-route-v4').textContent,/Закрыта руководителем/);
 assert.match(h.document.getElementById('tasks-route-v4').textContent,/Согласовано продолжить после сверки полки/);
 assert.doesNotMatch(h.document.getElementById('tasks-route-v4').textContent,/Выполнено · подтверждено 1С/);
});

test('archive removes open work from Tasks and retains it in History',async()=>{
 const h=harness();
 await h.settle();
 h.ctx.allClients[0].is_archived=true;
 h.data.route_plans[0].removed=true;
 h.data.crm_task_assignments_v5[0].cancelled=true;
 h.window.dispatchEvent(new h.window.CustomEvent('crm-client-archived',{
  detail:{client_id:cid,client:h.ctx.allClients[0],task_ids:[tid]}
 }));
 await h.settle();
 filter(h,'data-tr-status','');
 assert.equal(h.document.querySelector('[data-value="t:'+tid+'"]'),null);
 await h.click('view','history');
 assert.match(h.document.querySelector('[data-value="t:'+tid+'"]').textContent,/Отменено/);
});

test('successive official absences defer both route tasks and shipment control without closing history',async()=>{
 let now=Date.parse('2026-12-18T09:00:00Z');
 class ClockDate extends Date{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}}
 const core=fs.readFileSync(new URL('../assets/01-crm-core.js',import.meta.url),'utf8');
 const graceSource=core.slice(core.indexOf('function taskAbsenceGraceDate('),core.indexOf('// CRM запущена'));
 const absences=[{manager_name:'Руднев',date_from:'2026-12-04',date_to:'2026-12-11',status:'active'},
  {manager_name:'Руднев',date_from:'2026-12-14',date_to:'2026-12-18',status:'active'},
  {manager_name:'Руднев',date_from:'2026-12-21',date_to:'2026-12-31',status:'cancelled'}];
 const grace=vm.runInNewContext(graceSource+'\ntaskAbsenceGraceDate',{allManagerAbsences:absences,normalizePersonName:String,taskManagerName:t=>t.manager_name,
  addLocalDays:(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10)});
 assert.equal(grace({manager_name:'Руднев',due_date:'2026-12-04'}),'2026-12-20');
 assert.equal(grace({manager_name:'Руднев',due_date:'2026-12-11'}),'2026-12-20');
 assert.equal(grace({manager_name:'Руднев',due_date:'2026-12-03'}),null);
 const h=harness('manager',{Date:ClockDate,taskAbsenceGraceDate:grace});
 await h.settle();
 const t=h.data.tasks[0],a=h.data.crm_task_assignments_v5[0],c=h.data.crm_task_contracts_v4[0];
 Object.assign(t,{due_date:'2026-12-11'});Object.assign(a,{week_start:'2026-12-07',route_day:'2026-12-09'});
 Object.assign(c,{week_start:'2026-12-07',route_day:'2026-12-09',control_at:'2026-12-11T15:00:00Z',state:'not_achieved'});
 h.data.tasks.push({...t,id:'potential',title:'Визит во время больничного'},{...t,id:'prior',source:'manual',due_date:'2026-12-03'});
 h.data.crm_task_assignments_v5.push({...a,task_id:'potential',kind:'potential'});
 h.api.ensure(true);await h.settle();
 assert.deepEqual(Array.from(h.api.overview().filter(h.api.overdue).map(r=>r.id)),['prior']);
 h.api.openOverdue();await h.settle();
 h.api.ensure(true);await h.settle();
 assert.deepEqual([...h.document.querySelectorAll('.tr-list [data-tr="select"]')].map(e=>e.dataset.value),['t:prior']);
 now=Date.parse('2026-12-21T09:00:00Z');h.api.paint();
 assert.deepEqual(Array.from(h.api.overview().filter(h.api.overdue).map(r=>r.id)).sort(),['potential','prior',tid].sort());
 assert.equal(t.done,false);assert.equal(c.control_at,'2026-12-11T15:00:00Z');
});

test('chat deadlines use the Minsk clock, with the same task IDs before and after navigating from the badge',async()=>{
 const h=harness('manager');
 await h.settle();
 const task=h.data.tasks[0];
 const chat=(id,manager_name,due_at)=>({...task,id,title:'Поручение',source:'context_assignment',client_id:null,
  manager_name,due_date:'2026-11-18',ai_selection_context:{due_at}});
 h.data.tasks.push(chat('late','Руднев','2026-11-18T11:00:00Z'),chat('on-time','Руднев','2026-11-18T13:00:00Z'),
  chat('other-owner','Шкуран','2026-11-18T10:00:00Z'),chat('no-time','Руднев',null),
  {...chat('closed','Руднев','2026-11-18T10:00:00Z'),done:true});
 h.api.ensure(true);await h.settle();
 const badge=()=>Array.from(h.api.overview().filter(h.api.overdue),t=>t.id).sort();
 assert.deepEqual(badge(),['late']);
 h.api.openOverdue();await h.settle();
 const list=[...h.document.querySelectorAll('.tr-list .tr-client')];
 assert.deepEqual(list.map(b=>b.dataset.value),['t:late']);
 assert.deepEqual(badge(),['late']);
 assert.match(list[0].textContent,/Истёк срок поручения из чата/);
 assert.match(list[0].textContent,/18\.11\.2026, 14:00 \(Минск\)/);
 assert.match(list[0].textContent,/Ответственный · Руднев/);
 assert.equal(h.document.querySelector('[data-tr-director-for]'),null);
 assert.ok(!h.calls.some(c=>c.name==='crm_task_director_facts_v1'));
});

test('overdue rows and details present the decision supported by the current task facts',async()=>{
 const h=harness();await h.settle();
 const task=h.data.tasks[0],assignment=h.data.crm_task_assignments_v5[0],contract=h.data.crm_task_contracts_v4[0];
 const ids=['superseded','refused','submitted','absent','prospect','confirmed','sku','item-out','item-in'];
 h.data.tasks=ids.map(id=>({...task,id,due_date:'2026-11-01',...(id.startsWith('item')?{source:'markdown_sale',client_id:null,ai_selection_context:{markdown_item_id:id}}:{})}));
 h.data.crm_task_assignments_v5=ids.filter(id=>!id.startsWith('item')).map(id=>({...assignment,task_id:id,
  kind:['prospect','confirmed','absent'].includes(id)?'potential':'work',stage:'profile',week_start:'2026-11-02',route_day:'2026-11-04',
  profile_confirmed_at:id==='confirmed'?'2026-11-04T10:00:00Z':null}));
 h.data.crm_task_contracts_v4=['superseded','refused','submitted','sku'].map(id=>({...contract,task_id:id,control_at:'2026-11-06T12:00:00Z',
  cutoff_state:'partial',progress_pct:25,route_day:'2026-11-04'}));
 Object.assign(h.ctx.allClients[0],{role_type:'A',assortment:'инструмент',sku_count:3,sku_our:0});
 const cases={superseded:{next_week:'2026-11-09',all_refused:true},refused:{all_refused:true},submitted:{sent_to_1c:true},
  absent:{absent_route:true},prospect:{visit_day:'2026-11-04'},confirmed:{visit_day:'2026-11-05'},sku:{}};
 const rpc=h.db.rpc;
 h.db.rpc=async(name,args)=>{
  if(name==='crm_task_director_facts_v1')return {data:args.p_tasks.map(task_id=>({task_id,...cases[task_id]}))};
  if(name==='markdown_item_detail_v1')return {data:{item:args.p_item_id==='item-out'?{quantity:'0',is_active:false,status:'archived'}:
   {quantity:1,is_active:true,status:'active'},assignments:[{task_id:args.p_item_id,manager_name:task.manager_name}]}};
  return rpc(name,args);
 };
 h.api.openOverdue();await h.settle();
 const row=id=>h.document.querySelector('.tr-list [data-value="t:'+id+'"]');
 assert.equal(h.document.querySelectorAll('.tr-list .tr-client').length,9);
 assert.match(row('superseded').textContent,/На неделю с 09\.11\.2026/);
 assert.match(row('sku').textContent,/только часть плана отгрузки.*25%/);
 assert.match(row('sku').textContent,/06\.11\.2026, 15:00 \(Минск\)/);
 assert.match(row('refused').textContent,/отказ по всем позициям/);
 assert.match(row('submitted').textContent,/передача заявки в 1С/);
 assert.match(row('absent').textContent,/оформлено отсутствие/);
 assert.match(row('prospect').textContent,/04\.11\.2026.*Поля карточки заполнены/);
 assert.match(row('confirmed').textContent,/Профиль подтверждён/);
 assert.match(row('item-out').textContent,/Экземпляр в архиве, остаток 0/);
 assert.match(row('item-in').textContent,/Экземпляр доступен, остаток 1/);
 await h.click('select','t:refused');
 const detail=h.document.querySelector('.tr-detail-panel .tr-overdue-info').textContent;
 assert.match(detail,/Дата в карточке 01\.11\.2026/);
 assert.match(detail,/Ответственный · Руднев.*Директору.*отказ по всем позициям/);
 assert.ok(h.data.tasks.every(t=>!t.done));
});

test('opening the overdue badge reads only the scoped queue and history still reads every date',async()=>{
 const h=harness();await h.settle();
 const from=h.db.from,reads=[];
 h.db.from=name=>{reads.push(name);return from(name);};
 h.data.tasks.push({id:'old',manager_name:'Руднев',due_date:'2026-07-14',title:'Сохранённая задача',done:false});
 h.api.openOverdue();await h.settle();
 assert.equal(h.document.querySelector('.tr-client-panel h3').textContent,'Просрочены · 1');
 assert.ok(h.calls.some(c=>c.name==='crm_task_overdue_workspace_v1'));
 assert.ok(!reads.includes('tasks'));
 await h.click('view','history');await h.settle();
 assert.ok(reads.includes('tasks'));
});
