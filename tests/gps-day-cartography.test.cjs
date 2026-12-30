const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {gunzipSync}=require('node:zlib')
const {observations,deviations}=require('../assets/territory/day-trace.js')
const line=[{line:[[54,28],[54,28.05]]}]
const fixes=(lat=54)=>[[lat,28.01,100],[lat,28.011,130],[lat,28.012,160]]
test('compares measured fixes with the original road and subtracts uncertainty',()=>{
  assert.deepEqual(deviations(observations(fixes(54.002)),line),[])
  const [outside]=deviations(observations(fixes(54.003)),line)
  assert.equal(outside.start,100);assert.equal(outside.end,160)
  assert.ok(outside.peak>=280&&outside.peak<290)
})
test('missing roads, isolated fixes, gaps and jumps do not yield off-route intervals',()=>{
  assert.equal(deviations(observations(fixes()),[]),null)
  for(const rows of [[[55,29,100]],[[55,29,100],[55,29,200]],[[54.003,28,100],[55,29,160]]]){
    assert.deepEqual(deviations(observations(rows),line),[])
  }
})
test('unreliable, mock and repaired aggregate timestamps split the recorded track',()=>{
  const point=s=>({lat:54.003,lng:28.012,t:new Date(s*1000).toISOString(),accuracy:15})
  for(const fields of [{accuracy:90},{time_repaired:true},{is_mock:true},{valid:false}]){
    const trace=observations([point(100),{...point(130),...fields},point(160)])
    assert.equal(trace.runs.length,2);assert.equal(trace.points.length,2);assert.equal(trace.breaks,1)
    assert.deepEqual(deviations(trace,line),[])
  }
})
test('country and street names come from readable packs for both example cities',()=>{
  const read=name=>JSON.parse(gunzipSync(fs.readFileSync('assets/territory/carto/'+name+'.bin')))
  const places=read('places')
  for(const name of ['Орша','Витебск','Минск'])assert.ok(places.some(p=>p[2]===name))
  const [labels,context]=read('30-55')
  assert.ok(labels.some(n=>/улица|проспект/i.test(n[2])))
  for(const kind of ['r','w','p','b','t'])assert.ok(context.some(p=>p[0]===kind))
  assert.ok(read('overview').some(p=>p[0]==='h'))
})
test('partial plans only draw roads between consecutive stops with coordinates',async()=>{
  const vm=require('node:vm')
  let answer
  const calls=[]
  const ctx=vm.createContext({self:{postMessage:v=>{answer=v}},mockNetwork:async points=>{
    calls.push(points);return [[null,{line:points}]]
  }})
  vm.runInContext(fs.readFileSync('assets/territory/roads.js','utf8')+'\nnetwork=mockNetwork',ctx)
  const a=[53.9,27.56],b=[53.91,27.57],c=[54.1,27.7]
  await ctx.self.onmessage({data:{knownLegs:true,stops:[a,b,null,c].map(xy=>({xy}))}})
  assert.equal(answer.partial,true);assert.equal(calls.length,1);assert.deepEqual(Array.from(calls[0]),[a,b])
})
const {profile,style}=require('../assets/territory/outlet-profile.js')
const {catalog}=require('../assets/territory/watch.js')
test('specialist retail evidence is required for discovery across all eleven channels',()=>{
  const names=['Электроинструмент','Ручной инструмент','Строительные материалы','Хозяйственные товары','Садовая техника','Сварочное оборудование','Генераторы','Насосное оборудование','Электротовары','Климатическая техника','Крепёж и абразив']
  for(const name of names)assert.equal(profile({name,tag:'kiosk'}).eligible,true,name)
  for(const name of ['Ремонт сотовых телефонов','Мобильная техника','Торговый центр','Рынок','Ремонт компьютеров','Музыкальные инструменты','Техника'])assert.equal(profile({name,tag:'electronics'}).eligible,false,name)
  assert.equal(profile({name:'Банкомат Стройрынок',tag:'atm'}).eligible,false)
  assert.equal(profile({name:'Павильон №8',tag:'kiosk',goods:'генераторы и насосы'}).eligible,true)
})
test('unrelated public shops never enter the candidate catalogue and CRM identity survives reconciliation',()=>{
  const xy=[53.1,29.2],customer={id:'a',name:'Инструменты у дома',status:'Потенциальный',lat:xy[0],lng:xy[1]}
  const input={clients:[customer],events:[],visits:[],plan:[]}
  const out=catalog(input,[['n1',...xy,'Ремонт сотовых телефонов','electronics'],['n2',...xy,customer.name,'hardware'],['n3',53.11,29.2,'Садовая техника','garden_machinery']],xy,3000)
  assert.equal(out.length,2);assert.equal(out.find(p=>p.ref==='ca').appearance.key,'crm-lead')
  assert.equal(out.find(p=>p.ref==='n3').appearance.key,'new');assert.equal(out.find(p=>p.ref==='n3').appearance.mark,'+ТТ')
  assert.equal(style({linked:[{}],type:'lost'}).key,'crm-lost')
})
test('confirmed departure adds only the local road leg into the chosen first visit',()=>{
  const {solve}=require('../assets/territory/roads.js')
  const stops=[0,1,2].map(()=>({open:540,close:1080,stay:25,priority:1}))
  const arcs=stops.map((_,i)=>stops.map((_,j)=>({min:i===j?0:10,km:i===j?0:5,line:[]})))
  const settings={start:540,end:1080,reserve:20,openEnds:true,approach:[{min:25,km:18},{min:4,km:1.2},{min:19,km:10}]}
  const {best,original}=solve(stops,arcs,settings)
  assert.equal(original.startLeg.drive,30);assert.equal(best.order[0],1);assert.equal(best.startLeg.drive,5);assert.equal(best.drive,29)
  assert.equal(best.eta[0],545);assert.equal(best.legs.length,2)
  assert.equal(solve(stops,arcs,{start:540,end:1080,reserve:20}).original.startLeg,null)
})

test('fuel comparison uses only complete observed legs, excluding travel before and after the stops',()=>{
 const {mileage}=require('../assets/territory/day-trace.js')
 const gps=observations([[53,27,10],[53.001,27,20],[53.002,27,30],[53.003,27,40]])
 const stops=[{start:10,end:20,xy:[53.001,27]},{start:30,xy:[53.002,27]}]
 const road={legs:[{km:.1}]}
 const result=mileage(gps,stops,road)
 assert.equal(result.pairs.length,1)
 assert.ok(result.km>.33&&result.pairs[0].km<.112)
 assert.equal(mileage(gps,stops,{...road,partial:true}).pairs.length,0)
 assert.equal(mileage(gps,stops.slice().reverse(),road).pairs.length,0)
 assert.equal(mileage(gps,stops.map(s=>({...s,xy:null})),road).pairs.length,0)
 const broken=observations([[53.001,27,20],[53.0015,27,25],[53.002,27,160]])
 assert.equal(mileage(broken,[stops[0],{...stops[1],start:160}],road).pairs.length,0)
})
