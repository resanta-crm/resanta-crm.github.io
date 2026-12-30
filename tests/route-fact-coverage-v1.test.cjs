const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../assets/322-route-fact-coverage-v1.js'),'utf8');

test('both director views share the same unique-point coverage and one scoped RPC',async()=>{
 const period={from:'2026-11-01',to:'2026-11-30',cutoff:'2026-11-30',manager:'all'};
 const payload={version:'route-period-coverage-v1',period,base_clients:691,routed_clients:336,call_only_clients:2,original_planned_points:440,excused_points:22,planned_points:418,covered_points:390,
  due_points:418,due_covered_points:390,actual_points:390,offplan_points:0,
  physical_reports:538,confirmed_reports:511,unconfirmed_reports:27,unresolved_reports:1,
  manager_rows:[{manager:'Руднев',planned:149,covered:128,actual:128}],
  missing_due:[{manager:'Руднев',client:'Тестовая ТТ',first_due:'2026-11-20'}]};
 const window={},calls=[];
 const document={getElementById:()=>null,createElement:()=>({}),head:{appendChild(){}}};
 const client={rpc:async(name,args)=>{calls.push({name,args});return {data:payload};}};
 vm.runInNewContext(source,{window,document,currentProfile:{role:'boss',id:'director'},db:client});
 const route={innerHTML:'',isConnected:true},gps={innerHTML:'',isConnected:true};
 window.RESANTA_ROUTE_FACT_COVERAGE_V1.attach(route,period);
 window.RESANTA_ROUTE_FACT_COVERAGE_V1.attach(gps,period);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.length,1);
 assert.equal(calls[0].name,'crm_route_period_coverage_v1');
 assert.equal(route.innerHTML,gps.innerHTML);
 assert.match(route.innerHTML,/390 \/ 418 · 93,3%/);
 assert.match(route.innerHTML,/418 ТТ к выполнению · исключено по отпуску или больничному 22/);
 const zero=window.RESANTA_ROUTE_FACT_COVERAGE_V1.render({...payload,planned_points:0,covered_points:0,due_points:0,due_covered_points:0,missing_due:[],manager_rows:[{manager:'МПП',planned:0,excused:1}]});
 assert.match(zero,/0 \/ 0 · —/);
 assert.match(zero,/К этой дате нет ТТ к выполнению/);
 assert.match(route.innerHTML,/Охват базы маршрутами.*48,6%.*336 из 691/);
 assert.match(route.innerHTML,/Осталось от плана.*6,7%.*28 из 418/);
 assert.doesNotMatch(route.innerHTML,/Отчётов о физических визитах|Как считается/);
 assert.match(route.innerHTML,/Не посещены по утверждённому плану к дате · 28/);
});
