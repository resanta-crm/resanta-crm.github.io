import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {buildSlides,proposals}=require('../assets/client-year-story-v1.js');
const data={name:'Клиент',year:2026,through:'2026-12-22',sales:{available_months:12,total_qty:121,total_revenue:12345,purchase_months:2,known_sku:2,new_known_sku:1,prior_sku_without_code:3,months:[{month:'2026-01-01',available:true,comparable:true,qty:20,prior_qty:10,revenue:200,prior_revenue:100},{month:'2026-12-01',available:true,comparable:false,qty:101,prior_qty:null,revenue:12145,prior_revenue:null}],categories:[{name:'РУЧНОЙ ИНСТРУМЕНТ',qty:121}],brands:[{name:'Бренд не определён',qty:21},{name:'Вихрь',qty:100}],products:[{product:'Товар Вихрь',sku:'1',qty:100}]},activity:{visits:2,visited_points:1,promotions:0,visits_from:'2026-06-29'}};
const options={plan:proposals(data),signature:'Менеджер',greeting:'С Новым годом!'};
test('current period, real figures and comparable completed months; amounts hidden by default',()=>{
 const s=buildSlides(data,options), metric=s.find(x=>x.kind==='metric'),comp=s.find(x=>x.kind==='comparison');
 assert.equal(metric.value,'121');assert.equal(comp.value,'+100%');assert.deepEqual(comp.compare.map(x=>x.qty),[10,20]);assert.ok(!JSON.stringify(s).includes('12345'));assert.ok(!JSON.stringify(s).includes('отгрузки за год'));assert.equal(s.find(x=>x.eyebrow==='БРЕНДЫ ГОДА').title,'Вихрь');
 assert.ok(s.some(x=>x.kind==='activity'));assert.equal(s.at(-1).title,'2027');
});
test('money is explicit; no fabricated sales, visits or brands for a new client',()=>{
 const money=buildSlides(data,{...options,money:true}).find(x=>x.kind==='metric');assert.ok(money.facts.some(x=>x.title.endsWith('BYN')));
 const empty=buildSlides({name:'Новый',year:2026,sales:{available_months:12,total_qty:null},activity:{}},{plan:[]});assert.deepEqual(empty.map(x=>x.kind),['cover','wish']);
});
test('unidentified brands do not generate a favorite brand',()=>{
 const s=buildSlides({...data,sales:{...data.sales,brands:[{name:'Бренд не определён',qty:121}]}},options);
 assert.ok(!s.some(x=>x.eyebrow==='БРЕНДЫ ГОДА'));
});

test('all purchased groups get editable plans and Eurolux is shown even below unbranded rows',()=>{
 const groups=Array.from({length:12},(_,i)=>({name:`Группа ${i+1}`,qty:100-i}));
 const d={...data,sales:{...data.sales,categories:groups,brands:[{name:'Без маркировки',qty:900},{name:'Huter',qty:100},{name:'Ресанта',qty:90},{name:'Вихрь',qty:80},{name:'Eurolux',qty:20}]}};
 const plan=proposals(d);assert.equal(plan.length,12);
 const slides=buildSlides(d,{...options,plan});const plans=slides.filter(x=>x.kind==='plan');
 assert.equal(plans.length,4);assert.deepEqual(plans.flatMap(x=>x.items),plan);
 assert.equal(plans[3].groupFacts['Группа 12'],89);
 const brands=slides.find(x=>x.eyebrow==='БРЕНДЫ ГОДА');assert.equal(brands.title,'Huter');
 assert.ok(brands.rows.some(x=>x.name==='Eurolux'&&x.value>0));assert.equal(brands.rows.at(-1).name,'Товары без маркировки');
 assert.ok(Math.abs(brands.rows.reduce((sum,row)=>sum+row.value,0)-1)<1e-10);
});
