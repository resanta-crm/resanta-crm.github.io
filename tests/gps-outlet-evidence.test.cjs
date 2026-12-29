const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {gunzipSync}=require('node:zlib')
const {profile,style}=require('../assets/territory/outlet-profile.js')
const {catalog}=require('../assets/territory/watch.js')
const [rows,,stats]=JSON.parse(gunzipSync(fs.readFileSync('assets/territory/shops.bin')))
const proofs=require('../tools/gps-outlet-sources.json')
const fields=r=>({ref:r[0],name:r[3],tag:r[4],brand:r[11],goods:r[12],verified:r[13]})
const data={clients:[],events:[],visits:[],plan:[]}

test('raw map categories, ambiguous names, repair services and nontrade meanings do not establish stock',()=>{
 for(const [name,tag,goods] of [
   ['Клубничка','hardware'],['Родны кут','hardware'],['Ресанта','doityourself'],
   ['Хозтоварищ','garden_centre'],['Сантехника','bathroom_furnishing'],['Ягоды','garden_centre'],
   ['Салон музыкальных инструментов','hardware'],['Ремонт сотовых телефонов','hardware','инструмент'],
   ['Сварочные работы','hardware'],['Магазин услуг по ремонту электроинструмента','hardware'],
   ['Парогенераторы','electronics'],['Ремонт стартеров и генераторов','car_parts'],
   ['Свет для концертов','hifi','освещение'],['Фото','photo_studio','освещение'],
   ['Прокат','tool_hire','электроинструмент'],['Медицинский инструмент','hardware'],
   ['Насосы','hardware','Насосы не продаём'],['Продуктовый','grocery','электроинструмент']
 ]){
   const p=profile({name,tag,goods});assert.equal(p.eligible,false,name);assert.deepEqual(p.groups,[],name)
 }
 assert.equal(profile({name:'Прокат и продажа электроинструмента',tag:'tool_hire'}).eligible,true)
 const real=fields(rows.find(r=>r[0]==='n4693779289'))
 assert.equal(real.name,'Клубничка');assert.equal(profile(real).review,true)
})
test('every positive in the distributed directory names its evidence, all 11 groups are represented',()=>{
 const names=new Set();let matches=0,review=0
 for(const r of rows){
   const outlet=fields(r),p=profile(outlet)
   if(p.eligible&&outlet.name){
     matches++;assert.ok(p.evidence.length,outlet.ref)
     for(const e of p.evidence)assert.ok([outlet.goods,outlet.name,outlet.verified?.goods].some(v=>v?.startsWith(e.value)),outlet.ref)
     p.groups.forEach(g=>names.add(g[0]))
   }else{review++;assert.ok(p.review||!outlet.name&&p.eligible,outlet.ref)}
 }
 assert.equal(names.size,11);assert.ok(review>0);assert.equal(matches,stats.matches);assert.equal(review,stats.review)
 assert.equal(stats.examined>=matches+review,true);assert.match(stats.snapshot,/^\d{4}-\d{2}-\d{2}$/)
 for(const [ref,proof] of Object.entries(proofs)){
   const row=rows.find(r=>r[0]===ref);assert.ok(row,ref)
   assert.equal(row[13].address,proof.address);assert.equal(row[13].source,proof.source)
   assert.equal(profile(fields(row)).evidence[0].source,'Каталог поставщика или магазина')
 }
})
test('branch evidence keeps ambiguous points grey and matches legal aliases to the correct CRM/1C account',()=>{
 const store=rows.find(r=>r[0]==='w369653471'),xy=store.slice(1,3)
 const client={id:'a',name:store[13].legal+' УЧП',lat:xy[0],lng:xy[1],last_sale:'2026-12-01'}
 const linked=catalog({...data,clients:[client]},[store],xy,1000)
 assert.equal(linked.length,1);assert.equal(linked[0].appearance.key,'crm-active');assert.equal(linked[0].osm,store[0])
 const other={...client,id:'b'}
 const mixed=catalog({...data,clients:[client,other]},[store],xy,1000)
 assert.equal(mixed.find(p=>p.ref===store[0]).appearance.key,'review')
 const red=catalog(data,[store],xy,1000)[0];assert.equal(red.appearance.key,'new')
 assert.deepEqual(red.profile.groups.map(g=>g[0]),['Строительные материалы'])
 const broad=rows.find(r=>r[0]==='n4693779289')
 const grey=catalog(data,[broad],broad.slice(1,3),200)[0]
 assert.equal(style(grey).key,'review');assert.equal(grey.ai.score,null);assert.equal(grey.ai.offer,'')
})
