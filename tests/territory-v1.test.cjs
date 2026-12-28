const {test}=require('node:test')
const assert=require('node:assert/strict')
const {solve,evaluate,insert}=require('../assets/territory/roads.js')
const {catalog,assess,reconcile,nearTrack}=require('../assets/territory/watch.js')
const stop=(i)=>({open:540,close:1080,stay:25,priority:1,xy:[55+i/100,30]})
const day={start:540,end:1080,reserve:20}
const stops=[0,3,1,2,4].map(stop)
const arcs=stops.map(a=>stops.map(b=>({min:Math.round(Math.abs(a.xy[0]-b.xy[0])*1000),km:Math.abs(a.xy[0]-b.xy[0])*100})))
test('Advisory order preserves membership, endpoints, locked work and original input',()=>{
 const copy=JSON.stringify(stops)
 const {original,best}=solve(stops,arcs,day)
 assert.ok(best.drive<original.drive)
 assert.deepEqual(best.order,[0,2,3,1,4])
 assert.equal(copy,JSON.stringify(stops))
 assert.equal(solve(stops.map((p,i)=>({...p,fixed:i===1})),arcs,day).best.order[1],1)
})
test('Keep all travel and show exceeded shifts and appointment windows',()=>{
 const r=solve(stops,arcs,{...day,end:600})
 assert.ok(r.best.over>0)
 assert.equal(r.best.drive,48)
 assert.equal(evaluate([0,1],arcs,stops,day).drive,36)
 assert.ok(evaluate([0],arcs,[{...stop(0),close:550}],day).late>0)
 assert.throws(()=>solve(stops,arcs.map((r,i)=>i===0?r.map(()=>null):r),day))
})
test('Extra visit remains a separate simulation',()=>{
 const r=insert(stops,arcs,day,[0,2,1,4])
 assert.equal(r.order.length,5)
 assert.equal(r.order.at(-1),4)
 assert.equal(r.order[0],0)
})
test('Same legal person at two addresses does not collapse both outlets',()=>{
 const x={name:'Магазин стройки',tax:'111111111',xy:[55,30]}
 const a={...x,id:'a'},b={...x,id:'b',xy:[55.01,30]}
 assert.equal(reconcile(x,[a,b]).same.id,'a')
 assert.equal(reconcile(x,[b]).same,null)
 assert.equal(reconcile({...x,tax:'111111112'},[a]).same,null)
 assert.equal(reconcile(x,[a,{...a,id:'b'}]).same,null)
})
test('GPS pass or missing evidence alone never confirms a meeting',()=>{
 const p={ids:[],xy:[55,30],events:[],history:[]}
 const ctx={gps:[[55,29.999,1],[55,30.001,15]],day:'2020-12-01',plan:[],radius:100}
 assert.equal(assess(p,ctx).visited,false)
 assert.ok(nearTrack(p.xy,ctx.gps)<5)
 assert.ok(nearTrack(p.xy,[ctx.gps[0],[55,30.001,600]])>50)
 assert.ok(!assess(p,{...ctx,gps:[]}).missed)
 p.events.push({kind:'visit',day:ctx.day,note:'Сверка'})
 assert.equal(assess(p,ctx).visited,false)
 p.events[0].duration=4
 assert.equal(assess(p,ctx).visited,true)
})
test('OSM shop and 1C-linked CRM point are reconciled locally',()=>{
 const client={id:'a',name:'Тестовый инструмент',lat:55,lng:30,last_sale:'2026-12-01'}
 const list=catalog({clients:[client],events:[],visits:[],plan:[]},[['n111',55,30,client.name,'hardware']], [55,30],200)
 assert.equal(list.length,1);assert.equal(list[0].type,'active')
 assert.equal(list[0].osm,'n111')
})
