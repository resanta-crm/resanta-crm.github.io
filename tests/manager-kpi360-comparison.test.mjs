import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const window={};
const document={readyState:'loading',addEventListener(){}};
const source=readFileSync(new URL('../assets/160-manager-kpi360-visual-v2.js',import.meta.url),'utf8');
vm.runInNewContext(source,{window,document});
const {summarizePeriod}=window.RESANTA_KPI360_VISUAL_V2;

function snapshot(month,entries,sales,shipmentPlan){
 const manager_name='Менеджер';
 const clients=entries.map(([client_key,type])=>({client_key,type,manager_name}));
 const first=clients.filter(client=>client.type==='first').length;
 const returned=clients.filter(client=>client.type==='returned').length;
 const summary={akb:clients.length,first,returned,bonus:first+returned};
 return {month,latest_sales_month:'2026-11',summary,clients,
  sales:[{manager_name,shipment:sales,shipment_plan:shipmentPlan,akb_plan:8}],
  managers:[{manager_name,...summary}]};
}
const range={from:'2025-11',to:'2026-01'};
const november=snapshot('2025-11',[['a','first'],['b','returned'],['d','active']],100,105);
const december=snapshot('2025-12',[['a','active'],['b','active'],['c','first']],50,100);
const january=snapshot('2026-01',[['a','active'],['c','active'],['e','returned']],88,0);

test('the same client is counted once per period, including across years',()=>{
 const main=summarizePeriod(range,[november,december,january]);
 const previous=summarizePeriod({from:'2025-11',to:'2025-11'},[november]);
 assert.equal(main.available,true);
 assert.equal(main.totals.akb,5);
 assert.equal(main.totals.first,2);
 assert.equal(main.totals.returned,2);
 assert.equal(main.rows[0].bonus,4);
 assert.equal(main.rows[0].akb_for_plan,9);
 assert.equal(main.totals.first-previous.totals.first,1);
 assert.equal(main.totals.sales,238);
 assert.equal(main.totals.sales_plan,null);
});

test('incomplete clients do not turn into false zeroes or hide valid sales',()=>{
 const missingClients={...december,clients:december.clients.slice(1)};
 const comparison=summarizePeriod(range,[november,missingClients,january]);
 assert.equal(comparison.totals.first,null);
 assert.equal(comparison.rows[0].returned,null);
 assert.equal(comparison.totals.sales,238);
 assert.equal(summarizePeriod(range,[november,december]).available,false);
});

const displaySource=readFileSync(new URL('../assets/sales-display-v1.js',import.meta.url),'utf8');

async function selectedComparison(base,compare,scope='director'){
 const {parseHTML}=await import(process.env.CRM_DOM_MODULE||'linkedom');
 const {document,window:dom}=parseHTML('<html><head></head><body><main id="page-managers" class="active">'+
  '<input id="manager-kpi-month" value="2026-08"><input id="manager-kpi-base">'+
  '<input id="manager-kpi-compare"></main></body></html>');
 document.getElementById('manager-kpi-base').value=base;
 document.getElementById('manager-kpi-compare').value=compare;
 const old=snapshot('2025-08',[['a','first'],['b','first']],923441.46,0);
 const current=snapshot('2026-08',[['b','returned'],['c','active'],['d','first']],1374539.77,1636357);
 const found={
  '2025-08':{...old,field_sales:scope==='director'?940991.59:null},
  '2026-08':{...current,field_sales:scope==='director'?1374539.77:null},
  '2026-09':{...current,month:'2026-09',field_sales:scope==='director'?100000:null,sales:[{...current.sales[0],shipment:100000}]}
 };
 const w={currentProfile:{id:'actor',role:scope==='director'?'boss':'manager'},db:{async rpc(_,args){
  return {data:{...found[args.p_month],version:'kpi360-visual-v2',scope}};
 }}};
 vm.runInNewContext(displaySource,{window:w});
 vm.runInNewContext(source,{window:w,document,Event:dom.Event,console});
 await w.RESANTA_KPI360_VISUAL_V2.load();
 for(let i=0;i<20;i++)await Promise.resolve();
 const table=document.querySelector('.kv-compare-table');
 assert.ok(table,document.querySelector('[data-kv-compare-result]')?.textContent);
 const cells=[...table.querySelectorAll('tbody tr')].map(tr=>[...tr.querySelectorAll('td')].map(td=>td.textContent.replace(/\s/g,' ')));
 const classes=[...table.querySelectorAll('tbody tr')].map(row=>row.querySelector('td:last-child span')?.className);
 const sales=document.querySelector('[data-kv-period-rankings] [aria-label="Продажи по менеджерам"] tbody tr').textContent.replace(/\s/g,' ');
 return {cells,classes,sales,headers:[...table.querySelectorAll('th')].map(th=>th.textContent)};
}

test('KPI compares newer period to earlier regardless of selection order',async()=>{
 const forward=await selectedComparison('2025-08','2026-08');
 assert.deepEqual(await selectedComparison('2026-08','2025-08'),forward);
 assert.deepEqual(forward.headers,['Показатель','Авг 2025','Авг 2026','Изменение']);
 const rows=new Map(forward.cells.map(([label,...values])=>[label,values]));
 assert.deepEqual(rows.get('Полевые продажи по 1С'),['940 991,59','1 374 539,77','+433 548,18']);
 assert.deepEqual(rows.get('Продажи по менеджерам'),['923 441,46','1 374 539,77','+451 098,31']);
 assert.deepEqual(rows.get('Продажи без привязки к полевому менеджеру'),['17 550,13','0,00','-17 550,13']);
 assert.deepEqual(rows.get('Выполнение плана'),['—','84%','—']);
 assert.deepEqual(rows.get('АКБ'),['2','3','+1']);
 assert.deepEqual(rows.get('Новые клиенты'),['2','1','-1']);
 assert.deepEqual(rows.get('Вернувшиеся клиенты'),['0','1','+1']);
 assert.equal(forward.classes[0],'kv-green');
 assert.equal(forward.classes[5],'kv-red');
 assert.match(forward.sales,/1 374 539,77Было 923 441,46\+451 098,31/);
});

test('a real decrease stays negative and identical periods show zero',async()=>{
 const loss=await selectedComparison('2026-09','2026-08','manager');
 assert.deepEqual(loss.cells[0],['Продажи','1 374 539,77','100 000,00','-1 274 539,77']);
 assert.equal(loss.classes[0],'kv-red');
 const equal=await selectedComparison('2026-08','2026-08','manager');
 assert.deepEqual(equal.cells[0],['Продажи','1 374 539,77','1 374 539,77','0,00']);
 assert.equal(equal.classes[0],'');
});
