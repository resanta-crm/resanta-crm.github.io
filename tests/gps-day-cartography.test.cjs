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
