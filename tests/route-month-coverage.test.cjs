const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/territory/month-coverage.js'),'utf8');

test('monthly summary uses the selected manager, counts unique planned stores, and fetches outlet details only on opening a month',async()=>{
 const month='2026-08',window={},calls=[],body={innerHTML:''},list={innerHTML:''};
 const host={isConnected:true,querySelector:s=>s==='.mc-scroll tbody'?body:s==='[data-mc-list]'?list:null};
 const state={role:'boss',id:'actor'};
 const db={rpc:async(name,p)=>{
  calls.push({name,p});
  return {data:{uid:'actor',period:{from:p.p_month,to:month+'-31',cutoff:month+'-31',manager:p.p_manager},
   original_planned_points:4,excused_points:1,planned_points:3,covered_points:1,offplan_points:2,manager_rows:[{manager:'МПП',actual:3,planned:3,covered:1}],
   excused_outlets:p.p_detail?[{client:'Учебный В',due:month+'-02',manager:'МПП'}]:undefined,
   outlets:p.p_detail?[{client:'Учебный А',due:month+'-02',visited:month+'-03',manager:'МПП'},
    {client:'<Учебный Б>',due:month+'-04',visited:null,manager:'МПП'}]:undefined}};
 }};
 vm.runInNewContext(source,{window,currentProfile:state,db,Date,Intl,Math,Number,Map,WeakMap});
 window.crmMonthlyRouteCoverage.attach(host,'МПП',2026);
 const flush=()=>new Promise(r=>setImmediate(r));
 await flush();
 assert.ok(calls.length>0&&calls.every(x=>x.name==='crm_route_month_coverage_v1'&&x.p.p_manager==='МПП'&&!x.p.p_detail));
 assert.match(body.innerHTML,/33,3%/);
 host.onclick({target:{closest:s=>s==='[data-mc-month]'?{dataset:{mcMonth:month}}:null}});await flush();
 assert.equal(calls.filter(x=>x.p.p_detail).length,1);assert.match(host.innerHTML,/&lt;Учебный Б&gt;/);
 host.onchange({target:{matches:s=>s==='[data-mc-status]',value:'due'}});
 assert.match(list.innerHTML,/Учебный Б/);assert.doesNotMatch(list.innerHTML,/Учебный А/);
 assert.doesNotMatch(list.innerHTML,/Учебный В/);
 assert.match(list.innerHTML,/#day=2026-08-04&amp;worker=/);
 host.onchange({target:{matches:s=>s==='[data-mc-status]',value:'excused'}});
 assert.match(list.innerHTML,/Учебный В/);assert.doesNotMatch(list.innerHTML,/Учебный [АБ]/);
});
