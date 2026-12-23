import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {buildSlides,proposals,slideSeconds,timeline,draw}=require('../assets/client-year-story-v1.js');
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
 assert.ok(brands.rows.some(x=>x.name==='Eurolux'&&x.value>0));assert.equal(brands.rows.at(-1).name,'Бренд не указан');
 assert.ok(Math.abs(brands.rows.reduce((sum,row)=>sum+row.value,0)-1)<1e-10);
});

test('client-facing share values total exactly 100 percent and animation keeps facts fixed',()=>{
 const d={...data,sales:{...data.sales,brands:[{name:'Ресанта',qty:1512},{name:'Huter',qty:1508},{name:'Вихрь',qty:1307},{name:'Без маркировки',qty:1245},{name:'Eurolux',qty:224}]}};
 const slides=buildSlides(d,options), share=slides.find(x=>x.eyebrow==='БРЕНДЫ ГОДА');
 assert.equal(Math.round(share.rows.reduce((n,x)=>n+x.percent,0)*10),1000);
 const texts=[];const noop=()=>{};
 const context=new Proxy({measureText:s=>({width:s.length*10}),createLinearGradient:()=>({addColorStop:noop}),fillText:s=>texts.push(String(s))},{get:(target,key)=>target[key]??noop});
 const fakeCanvas={getContext:()=>context};
 for(const slide of [share,slides.find(x=>x.kind==='comparison')]){
   texts.length=0;draw(fakeCanvas,slide,0,slides.length,.3,.2);const early=texts.slice();
   texts.length=0;draw(fakeCanvas,slide,0,slides.length,1,3.8);assert.deepEqual(early,texts);
 }
});

test('reading time for plans and detail cards is retained in the shared export timeline',()=>{
 const slides=buildSlides(data,options),{segments,total}=timeline(slides);
 assert.equal(segments[0].start,0);assert.equal(segments.at(-1).end,total);
 slides.forEach((s,i)=>{assert.equal(segments[i].end-segments[i].start,slideSeconds(s));if(i)assert.equal(segments[i].start,segments[i-1].end);});
 assert.ok(slideSeconds(slides.find(s=>s.kind==='plan'))>=8);
 assert.ok(slideSeconds(slides.find(s=>s.kind==='comparison'))>4);
 assert.ok(slideSeconds(slides.at(-1))>=6);
});

test('uncertain or return-only sales produce a valid neutral greeting without quantitative claims',()=>{
 const unsafe={...data,sales:{...data.sales,quality_reason:'historical_mismatch',legacy_mismatch:true}};
 const slides=buildSlides(unsafe,{money:true,plan:proposals(unsafe)});
 assert.ok(slides.every(x=>!['metric','comparison','months','shares','products'].includes(x.kind)));
 assert.ok(slides.filter(x=>x.kind==='plan').every(x=>Object.keys(x.groupFacts).length===0));
 assert.ok(!JSON.stringify(slides).includes('12345'));
 const prospect={...data,sales:{...data.sales,total_qty:null,quality_reason:'no_history'},activity:{}};
 const general=buildSlides(prospect,{plan:proposals(prospect)});
 assert.ok(!JSON.stringify(general).includes('Спасибо за доверие'));
 assert.ok(!general.some(x=>x.kind==='metric'));
 const returnOnly=buildSlides({...data,sales:{...data.sales,total_qty:-5,quality_reason:'nonpositive'}},options);
 assert.ok(!returnOnly.some(x=>x.kind==='metric'));
});

test('current verified sales remain available when prior year or historical SKU codes require reconciliation',()=>{
 const d={...data,sales:{...data.sales,quality_reason:'verified',prior_verified:false}};
 const slides=buildSlides(d,options);
 assert.ok(slides.some(x=>x.kind==='metric'));assert.ok(!slides.some(x=>x.kind==='comparison'));
 assert.ok(!slides.some(x=>x.eyebrow==='РАЗВИВАЕМ АССОРТИМЕНТ'));
 const missingPriorSku=buildSlides({...data,sales:{...data.sales,prior_verified:true,prior_sku_without_code:4}},options);
 assert.ok(!missingPriorSku.some(x=>x.eyebrow==='РАЗВИВАЕМ АССОРТИМЕНТ'));
});
