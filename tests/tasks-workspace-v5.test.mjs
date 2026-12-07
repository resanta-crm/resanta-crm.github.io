import test from 'node:test';import assert from 'node:assert/strict';
import {workspaceAction,validatePlan,climateProduct,winterDate} from '../supabase/functions/crm-tasks-assistant-v4/workspace-v5.mjs';
import {quarterlyMasterList} from '../supabase/functions/crm-tasks-assistant-v4/assortment.mjs';
import {draftStore,fixtureScope} from './helpers/task-route-draft-store.mjs';
const plan={title:'Отгрузить выбранный товар',basis:'История покупок',expected_result:'Отгрузить две штуки',stage:'shipment',items:[{sku:'75/6/1',qty:2}]};
function setup(kind='Рабочий',overrides={}){const calls=[],modelCalls=[];const rows={clients:{id:'c',name:'Клиент',client_status:kind,manager_name:'Руднев',role_type:'C'},users:{role:'boss',region:'Витебск'},route_plans:{id:'r',client_id:'another',linked_client_ids:['c'],manager_name:'Руднев',approved:true,visit_date:'2026-11-18'},purchase_history:[{sku:'75/6/1',qty:3}],stock_balances:[{report_date:new Date().toISOString().slice(0,10),sku:'75/6/1',qty_avail:5}],price_list:[{sku:'75/6/1',product:'Каноническое название',subgroup:'Инструмент'}],tasks:{id:'t',client_id:'c'},crm_task_assignments_v5:{task_id:'t',client_id:'c',kind:'potential'},...overrides};const caller={from(name){const q={select(){return q},eq(){return q},single(){return q},order(){return q},limit(){return q},gt(){return q},range(){return q},then(f){return Promise.resolve({data:rows[name]||[],error:null}).then(f)}};return q;},async rpc(name,args){if(name==='crm_task_route_existing_v1')return {data:{scope:fixtureScope(rows.route_plans,rows.clients),existing:null,draft_ref:null}};if(name==='crm_visit_review_context_v2')return {data:{reviews:overrides.visitReviews||[]}};if(name==='crm_task_planning_feedback_v1')return {data:overrides.planningFeedback||{negotiations:[],outcomes:[]}};if(name==='crm_task_outlet_rules_v6')return {data:{on_shelf:[],history:[],markdown:[],...overrides.outletRules}};calls.push({name,args});return {data:{task:{id:'t'}}}}};return {caller,svc:draftStore(),user:{id:'boss'},secret:'test-only',calls,modelCalls,async model(instructions,facts){modelCalls.push(facts);return modelCalls.length===1&&kind==='Рабочий'?{subgroups:['Инструмент']}:kind==='Рабочий'?plan:{...plan,stage:'proposal',items:[]}}};}
const input={action:'prepare_plan_v5',client_id:'c',route_id:'r',transcript:'Подготовь задачу'};
test('linked route client is planned from facts with canonical SKU; no unconfirmed writes',async()=>{const h=setup(),r=await workspaceAction({...h,input});assert.equal(r.draft.items[0].product,'Каноническое название');assert.equal(r.draft.client_id,'c');assert.equal(h.modelCalls.length,2);assert.deepEqual(h.calls,[]);const done=await workspaceAction({...h,input:{...input,action:'commit_workspace_v5',draft:r.draft,approval_token:r.approval_token,confirmation:'подтверждаю'}});assert.equal(done.created,1);assert.equal(h.calls[0].name,'crm_task_create_v5');assert.equal(h.calls[0].args.p_client,'c');});
test('potential proposal uses known stage without SKU quota',async()=>{const h=setup('Потенциальный'),r=await workspaceAction({...h,input});assert.equal(r.draft.stage,'proposal');assert.deepEqual(r.draft.items,[]);assert.deepEqual(h.calls,[]);});
test('network and unlinked points never call model or write',async()=>{for(const route of [{is_network_point:true},{client_id:'other',linked_client_ids:[]}]){const h=setup('Рабочий',{route_plans:{approved:true,manager_name:'Руднев',client_id:'c',...route}});await assert.rejects(workspaceAction({...h,input}),/ROUTE_REQUIRED/);assert.deepEqual(h.modelCalls,[]);assert.deepEqual(h.calls,[]);}});
test('modified signed plan is rejected before RPC',async()=>{const h=setup(),r=await workspaceAction({...h,input});await assert.rejects(workspaceAction({...h,input:{...input,action:'commit_workspace_v5',draft:{...r.draft,title:'Подменённый план'},approval_token:r.approval_token,confirmation:'подтверждаю'}}),/CONFIRMATION/);assert.deepEqual(h.calls,[]);});
test('invalid quantities and duplicates cannot be approved',()=>{for(const items of [[{sku:'75/6/1',qty:6}],[{sku:'75/6/1',qty:0}],[{sku:'75/6/1',qty:2},{sku:'75/6/1',qty:1}],[{sku:'unknown',qty:1}]])assert.throws(()=>validatePlan({...plan,items},{client_status:'Рабочий'},[{sku:'75/6/1',product:'Товар'}],[{sku:'75/6/1',qty_avail:5}]),/INVALID/);});
test('Lera profile recording is signed and confirmed before saving',async()=>{const h=setup('Потенциальный');h.model=async()=>({operation:'profile',profile:{role_type:'C',assortment:'Инструмент',sku_count:40,sku_our:2},summary:'Категория C, 40 SKU, наших 2'});const r=await workspaceAction({...h,input:{...input,action:'prepare_record_v5',task_id:'t',transcript:'Запиши категорию C'}});assert.deepEqual(h.calls,[]);await workspaceAction({...h,input:{...input,action:'commit_workspace_v5',draft:r.draft,approval_token:r.approval_token,confirmation:'подтверждаю'}});assert.equal(h.calls[0].name,'crm_task_profile_v5');assert.equal(h.calls[0].args.p_profile.sku_count,40);});
test('work plan completion remains exact shipment even when model proposes only negotiation',()=>{const r=validatePlan({...plan,title:'Получить решение',expected_result:'Обсудить предложение'},{client_status:'Рабочий'},[{sku:'75/6/1',product:'Товар'}],[{sku:'75/6/1',qty_avail:5}]);assert.match(r.expected_result,/1С: 75\/6\/1 — 2 шт/);assert.match(r.title,/отгрузить/);});

test('invalid paid proposal remains editable and unsigned; free correction needs no third model call',async()=>{const h=setup();let n=0;h.model=async()=>{if(++n===1)return {subgroups:['Инструмент']};if(n>2)throw Error('unexpected paid repair');return {...plan,items:[{sku:'75/6/1',qty:50}]};};const r=await workspaceAction({...h,input});assert.equal(n,2);assert.equal(r.mode,'editable');assert.equal(r.draft.items[0].qty,50);assert.equal(r.approval_token,undefined);assert.match(r.validation_error,/доступно 5/);assert.deepEqual(h.calls,[]);await assert.rejects(workspaceAction({...h,input:{...input,action:'commit_workspace_v5',draft:r.draft,confirmation:'подтверждаю'}}),/CONFIRMATION/);const fixed=await workspaceAction({...h,input:{...input,action:'validate_plan_v5',expected_draft_revision:r.persistence.revision,plan:{...r.draft,items:[{sku:'75/6/1',qty:2}]}}});assert.equal(fixed.mode,'prepared');assert.ok(fixed.approval_token);assert.equal(n,2);assert.deepEqual(h.calls,[]);});
test('manual invalid edits remain editable and persisted without model repair or business write',async()=>{const h=setup();const result=await workspaceAction({...h,input:{...input,action:'validate_plan_v5',plan:{...plan,items:[{sku:'75/6/1',qty:50}]}}});assert.equal(result.mode,'editable');assert.match(result.validation_error,/INVALID/);assert.equal(result.persistence.state,'ready');assert.deepEqual(h.modelCalls,[]);assert.deepEqual(h.calls,[]);});
test('repeated price rows produce one candidate and invalid result cannot be signed or silently retried',async()=>{const h=setup('Рабочий',{price_list:[{sku:'75/6/1',product:'Товар',subgroup:'Инструмент'},{sku:'75/6/1',product:'Товар',subgroup:'Инструмент'}]});let n=0;h.model=async(_,facts)=>{if(++n===1)return {subgroups:['Инструмент']};assert.equal(facts.candidates.length,1);return {...plan,items:[{sku:'75/6/1',qty:50}]};};const r=await workspaceAction({...h,input});assert.equal(r.mode,'editable');assert.equal(r.approval_token,undefined);assert.equal(n,2);assert.deepEqual(h.calls,[]);});

test('winter priority recognizes actual heater name even with wrong imported category',()=>{assert.equal(winterDate('2026-11-17'),true);assert.equal(winterDate('2027-01-17'),true);assert.equal(winterDate('2027-06-17'),false);assert.equal(climateProduct({category:'Насосы',product:'Тепловая электрическая пушка ТЭПК-2000К Ресанта'}),true);assert.equal(climateProduct({category:'Климатическое оборудование',product:'Лампа светодиодная'}),false);});
test('winter candidates prioritize climate and exclude historical summer washers',async()=>{const h=setup('Рабочий',{price_list:[{sku:'67/1/1',product:'Тепловая электрическая пушка',category:'Насосы',subgroup:'Тепло'},{sku:'70/8/1',product:'Мойка Huter',subgroup:'Сад'}],stock_balances:[{report_date:new Date().toISOString().slice(0,10),sku:'67/1/1',qty_avail:5},{sku:'70/8/1',qty_avail:5}],purchase_history:[{sku:'70/8/1',qty:4,month:'2026-06'}]});let n=0;h.model=async(_,facts)=>{if(++n===1){assert.equal(facts.season.winter,true);assert.equal(facts.winter_products[0].sku,'67/1/1');return {subgroups:['Тепло','Сад']};}assert.deepEqual(facts.candidates.map(x=>x.sku),['67/1/1']);assert.equal(facts.candidates[0].winter_priority,true);return {...plan,items:[{sku:'67/1/1',qty:2}]};};const r=await workspaceAction({...h,input});assert.equal(r.draft.items[0].sku,'67/1/1');assert.deepEqual(h.calls,[]);});
test('manual winter exception requires a recorded reason and is signed without inventing approval',async()=>{const h=setup('Рабочий',{price_list:[{sku:'75/6/1',product:'Мойка Huter'}]});const invalid=await workspaceAction({...h,input:{...input,action:'validate_plan_v5',plan}});assert.equal(invalid.mode,'editable');assert.match(invalid.validation_error,/SEASON_REASON/);const r=await workspaceAction({...h,input:{...input,action:'validate_plan_v5',plan,expected_draft_revision:invalid.persistence.revision,season_exception:'Клиент подтвердил заказ для автомойки'}});assert.match(r.draft.basis,/Клиент подтвердил/);assert.deepEqual(h.calls,[]);});
test('catalog search returns canonical stock without model calls or writes',async()=>{const h=setup();const r=await workspaceAction({...h,input:{...input,action:'catalog_search_v5',query:'75/6'}});assert.equal(r.items[0].available,5);assert.deepEqual(h.modelCalls,[]);assert.deepEqual(h.calls,[]);});

test('only final plan generation receives the strict stock-bound response format; direction selection stays unchanged',async()=>{
 const h=setup(),formats=[];
 h.model=async(_,facts,options)=>{formats.push(options?.format);return facts.candidates?{title:plan.title,basis:plan.basis,items:plan.items,question:null}:{subgroups:['Инструмент']};};
 const result=await workspaceAction({...h,input});assert.equal(result.mode,'prepared');assert.equal(formats.length,2);assert.equal(formats[0],undefined);assert.equal(formats[1].type,'json_schema');assert.equal(formats[1].strict,true);
 assert.equal(formats[1].schema.properties.items.items.anyOf[0].properties.sku.enum[0],'75/6/1');assert.equal(formats[1].schema.properties.items.items.anyOf[0].properties.qty.maximum,5);assert.deepEqual(h.calls,[]);
 assert.equal(formats[1].schema.properties.stage,undefined);assert.equal(formats[1].schema.properties.expected_result,undefined);assert.equal(result.draft.stage,'shipment');assert.match(result.draft.expected_result,/1С: 75\/6\/1 — 2 шт/);
});


test('legacy task report can be prepared without a new assignment and needs confirmation',async()=>{
 const h=setup('Рабочий',{tasks:{id:'old',client_id:'c',title:'Старая задача'},crm_task_assignments_v5:null});
 h.model=async(_,facts)=>{assert.equal(facts.selected_task.id,'old');return {operation:'report',fact:'Клиент попросил перезвонить',next:'Позвонить клиенту',date:'2026-11-20'};};
 const r=await workspaceAction({...h,input:{...input,action:'prepare_record_v5',task_id:'old'}});
 assert.match(r.summary,/2026-11-20/);assert.equal(r.draft.task_id,'old');assert.deepEqual(h.calls,[]);
 await workspaceAction({...h,input:{...input,action:'commit_workspace_v5',draft:r.draft,approval_token:r.approval_token,confirmation:'подтверждаю'}});
 assert.equal(h.calls[0].name,'crm_task_report_v4');assert.equal(h.calls[0].args.p_task,'old');
});
test('recording a task belonging to another client fails before model',async()=>{const h=setup('Рабочий',{tasks:{id:'t',client_id:'other'}});await assert.rejects(workspaceAction({...h,input:{...input,action:'prepare_record_v5',task_id:'t'}}),/TASK_CLIENT_SCOPE/);assert.deepEqual(h.modelCalls,[]);assert.deepEqual(h.calls,[]);});
test('incomplete report is not signed or saved',async()=>{const h=setup();h.model=async()=>({operation:'report',fact:'Перезвонить',next:'Позвонить'});const r=await workspaceAction({...h,input:{...input,action:'prepare_record_v5',task_id:'t'}});assert.equal(r.mode,'needs_details');assert.equal(r.approval_token,undefined);assert.deepEqual(h.calls,[]);});

test('master list follows four quarters and switches on day 46 including October winter',()=>{
 const ledger=[
  {sku:'old-q4',month:'2025-10',qty:2,revenue:50},
  {sku:'current-q4',month:'2026-11',qty:3,revenue:100},
  {sku:'q2',month:'2026-04',qty:2,revenue:160},
  {sku:'returns-only',month:'2026-11',qty:-1,revenue:-20}
 ];
 const early=quarterlyMasterList(ledger,'2026-11-14');
 assert.deepEqual(early.periods.map(p=>p.year),[2026,2026,2026,2025]);
 assert(early.rank.has('old-q4'));
 assert(!early.rank.has('current-q4'));
 const late=quarterlyMasterList(ledger,'2026-11-15');
 assert(late.rank.has('current-q4'));
 assert(!late.rank.has('old-q4'));
 assert(!late.rank.has('returns-only'));
 assert.deepEqual(quarterlyMasterList(ledger,'2026-04-28').periods.map(p=>p.year),[2026,2025,2025,2025]);
 assert.equal(winterDate('2026-10-01'),true);
 assert.equal(winterDate('2026-04-01'),false);
});

test('outlet stock filter shows existing products and only eligible SKUs can enter plans',async()=>{
 const catalog=['67/3/16','67/3/22','67/3/23'].map(sku=>({sku,product:'Масляный радиатор '+sku,subgroup:'Радиаторы'}));
 const h=setup('Рабочий',{
  price_list:catalog,
  stock_balances:catalog.map(c=>({...c,report_date:new Date().toISOString().slice(0,10),qty_avail:5})),
  outletRules:{on_shelf:['67/3/16'],history:[{sku:'67/3/22',eligible:false}]}
 });
 const search={...input,action:'catalog_search_v5',query:'67/3'};
 assert.deepEqual((await workspaceAction({...h,input:search})).items.map(item=>item.sku),['67/3/23']);
 const inStock=await workspaceAction({...h,input:{...search,on_shelf:true}});
 assert.equal(inStock.items[0].sku,'67/3/16');
 assert.equal(inStock.items[0].on_shelf,true);
 const result=await workspaceAction({...h,input:{...input,action:'validate_plan_v5',plan:{...plan,items:[{sku:'67/3/16',qty:1}]}}});
 assert.equal(result.mode,'editable');
 assert.match(result.validation_error,/уже есть в ТТ/);
 assert.equal(h.modelCalls.length,0);
});

test('potential client gets the standard visit steps and matching available offers',async()=>{
 const h=setup('Потенциальный',{
  clients:{id:'c',manager_name:'Руднев',client_status:'Потенциальный',assortment:'конвекторы'},
  price_list:[{sku:'67/4/1',product:'Конвектор ОК-1000'},{sku:'67/4/4',product:'Конвектор ОК-2000'}],
  stock_balances:[{sku:'67/4/1',qty_avail:5,report_date:new Date().toISOString().slice(0,10)}],
  outletRules:{markdown:[{sku:'67/4/2',product:'Конвектор уценённый'},{sku:'75/6/1',product:'Шуруповёрт уценённый'}]}
 });
 const result=await workspaceAction({...h,input});
 assert.equal(result.mode,'prepared');
 for(const word of ['Презентовать компанию','новинках','акциях','уценки','договора'])assert(result.draft.expected_result.includes(word));
 assert.match(result.draft.basis,/67\/4\/1/);
 assert.match(result.draft.basis,/67\/4\/2/);
 assert.doesNotMatch(result.draft.basis,/67\/4\/4|75\/6\/1/);
 assert.deepEqual(result.draft.items,[]);
});

test('confirmed director outcome is used in both direction and exact SKU proposal',async()=>{
 const agreement='В следующем визите вернуться к пробной партии после сверки остатков.';
 const h=setup('Рабочий',{visitReviews:[{id:'review',discussed_on:'2026-11-16',fact:'Обсудили запас',objection:'Много товара на полке',agreement,scope:'point'}]});
 const reply=await workspaceAction({...h,input:{action:'prepare_plan_v5',client_id:'c',route_id:'r'}});
 assert.equal(reply.mode,'prepared');
 assert.equal(h.modelCalls.length,2);
 for(const facts of h.modelCalls){
  assert.equal(facts.director_reviews[0].agreement,agreement);
  assert.equal(facts.director_reviews[0].scope,'point');
 }
 assert.deepEqual(h.calls,[]);
});

test('an approved route is a complete request, and empty saved plans can be repaired without a paid replay',async()=>{
 const sku='75/6/1',fullReturn='75/6/2',onShelf='75/6/3';
 const h=setup('Рабочий',{
  purchase_history:[{sku,month:'2026-10-01',qty:17,revenue:1200}],
  price_list:[sku,fullReturn,onShelf].map(sku=>({sku,product:'Шлифмашина '+sku,subgroup:'Инструмент'})),
  stock_balances:[sku,fullReturn,onShelf].map(sku=>({sku,qty_avail:5,report_date:new Date().toISOString().slice(0,10)})),
  outletRules:{on_shelf:[onShelf],history:[
   {sku,shipped:20,returned:3,kept_pct:85,eligible:true},
   {sku:fullReturn,shipped:20,returned:20,kept_pct:0,eligible:false},
   {sku:onShelf,shipped:20,returned:0,kept_pct:100,eligible:true}
  ]}
 });
 const prepare={...input,transcript:''};
 let calls=0;
 h.model=async(_,facts)=>{
  assert.match(facts.request,/утверждённому визиту/);
  if(++calls===1)return {subgroups:['Инструмент']};
  return {title:'No route task specified',basis:'Insufficient information was provided to identify a valid routing plan',items:[],question:null};
 };
 const first=await workspaceAction({...h,input:prepare});
 assert.equal(first.mode,'prepared');
 assert.deepEqual(first.draft.items.map(item=>item.sku),[sku]);
 assert.match(first.draft.items[0].reason,/отгружено 20 шт., возврат — 3 шт./);
 const stored=h.svc.rows.get('r|c');
 stored.proposal={...stored.proposal,title:'No route task specified',basis:'Insufficient information was provided to identify a valid routing plan',items:[],_eligible_skus:[sku,fullReturn,onShelf]};
 const restored=await workspaceAction({...h,input:prepare});
 assert.equal(restored.mode,'prepared');
 assert.equal(restored.persistence.revision,first.persistence.revision);
 assert.deepEqual(restored.draft.items,first.draft.items);
 assert.match(restored.draft.basis,/Маст-лист · 1 кв\..*4 кв\./);
 assert.equal(calls,2);
 assert.deepEqual(h.calls,[]);
 const checked=await workspaceAction({...h,input:{...prepare,action:'validate_plan_v5',plan:restored.draft,expected_draft_revision:restored.persistence.revision}});
 assert.equal(checked.mode,'prepared');
 await workspaceAction({...h,input:{...prepare,action:'commit_workspace_v5',draft:checked.draft,approval_token:checked.approval_token,confirmation:'подтверждаю'}});
 assert.equal(h.calls[0].args.p_items[0].sku,sku);
 assert.equal(calls,2);
});

test('saved SKU rationale is readable and preserves actual quantities and ratios',()=>{
 const r=validatePlan({...plan,basis:'Маст-лист: Q4-2026',items:[{sku:'75/6/1',qty:2,reason:'История с kept_pct_6m 85%'}]},
  {client_status:'Рабочий'},[{sku:'75/6/1',product:'Товар'}],[{sku:'75/6/1',qty_avail:5}]);
 assert.equal(r.basis,'Маст-лист: 4 кв. 2026');
 assert.equal(r.items[0].reason,'История с долей после вычета возвратов 85%');
 assert.equal(r.items[0].qty,2);
});

test('potential route still has a complete visit task when its single model request is unavailable',async()=>{
 const h=setup('Потенциальный');
 let calls=0;
 h.model=async()=>{calls++;throw Error('budget_unavailable');};
 const r=await workspaceAction({...h,input:{...input,transcript:''}});
 assert.equal(r.mode,'prepared');
 assert.equal(r.draft.stage,'profile');
 assert.deepEqual(r.draft.items,[]);
 for(const word of ['Презентовать компанию','новинках','акциях','уценки','договора'])assert(r.draft.expected_result.includes(word));
 const reopened=await workspaceAction({...h,input:{...input,transcript:''}});
 assert.equal(reopened.mode,'prepared');
 assert.equal(calls,1);
 assert.deepEqual(h.calls,[]);
});

test('rotation adds a recommendation without adding a shelf item to the shipment target',async()=>{
 const slowSku='75/6/2';
 const h=setup('Рабочий',{
  price_list:[{sku:'75/6/1',product:'Шлифмашина'},{sku:slowSku,product:'Шлифмашина 2'}],
  outletRules:{on_shelf:[slowSku],rotation:[{sku:slowSku,rotation_reason:'marked_slow'}]}
 });
 let r=await workspaceAction({...h,input:{...input,action:'validate_plan_v5',plan}});
 for(let n=0;n<2;n++){
  assert.equal(r.mode,'prepared');
  assert.deepEqual(r.draft.items.map(x=>x.sku),['75/6/1']);
  assert.match(r.draft.basis,/Ротация полки по этой ТТ.*75\/6\/2.*Неликвид/);
  assert.equal(r.draft.basis.match(/Ротация полки/g).length,1);
  const edited=n===0?{...r.draft,basis:r.draft.basis+'\nСверить ценники.'}:r.draft;
  r=await workspaceAction({...h,input:{...input,action:'validate_plan_v5',expected_draft_revision:r.persistence.revision,plan:edited}});
 }
 assert.match(r.draft.basis,/Сверить ценники\./);
 assert.doesNotMatch(r.draft.expected_result,/75\/6\/2/);
 assert.deepEqual(h.modelCalls,[]);
});

test('both planning stages receive manager negotiations and the decision to close without 1C', async () => {
 const feedback={
  negotiations:[{id:'note-1',author:'Руднев',created_at:'2026-11-17T11:00:00Z',notes:'Клиент попросил уточнить сроки следующего заказа.'}],
  outcomes:[
   {id:'event-2',kind:'director_closed',author:'Руководитель',scope:'point',created_at:'2026-11-17T12:00:00Z',details:{comment:'Возобновить обсуждение после инвентаризации.'}},
   {id:'event-1',kind:'manager_report',author:'Руднев',scope:'point',created_at:'2026-11-17T11:00:00Z',details:{fact:'Провели переговоры.',next:'Уточнить остаток',next_date:'2026-11-18'}}
  ]
 };
 const f=setup('Рабочий',{planningFeedback:feedback});
 await workspaceAction({...f,input:{action:'prepare_plan_v5',route_id:'r',client_id:'c'}});
 assert.equal(f.modelCalls.length,2);
 for(const facts of f.modelCalls)assert.deepEqual(facts.planning_feedback,feedback);
 assert.deepEqual(f.calls,[]);
});

test('archived clients cannot use a saved draft or start another paid preparation', async () => {
 const f=setup('Рабочий',{clients:{id:'c',is_archived:true,client_status:'Рабочий'}});
 await assert.rejects(workspaceAction({...f,input:{action:'prepare_plan_v5',route_id:'r',client_id:'c'}}),/CLIENT_ARCHIVED/);
 assert.equal(f.modelCalls.length,0);
});

test('updated negotiation evidence requires a free review of an existing signed proposal', async () => {
 const notes=[];
 const f=setup('Рабочий',{planningFeedback:{negotiations:notes,outcomes:[]}});
 const route={route_id:'r',client_id:'c'};
 const prepared=await workspaceAction({...f,input:{...route,action:'prepare_plan_v5'}});
 assert.equal(prepared.mode,'prepared');
 notes.push({id:'new-note',author:'Руднев',notes:'Обновить сроки поставки',created_at:'2026-11-18'});
 await assert.rejects(workspaceAction({...f,input:{...route,action:'commit_workspace_v5',draft:prepared.draft,
  approval_token:prepared.approval_token,confirmation:'подтверждаю'}}),/TASK_PLANNING_FEEDBACK_CHANGED/);
 const reviewed=await workspaceAction({...f,input:{...route,action:'prepare_plan_v5'}});
 assert.equal(reviewed.mode,'editable');
 assert.equal(f.modelCalls.length,2);
});
