;(function routeTerritory(){
/* Одна сессия раздела, без localStorage, телеметрии и внешних геокодеров. */
'use strict'
const esc=x=>String(x??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[k])
const clean=s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z0-9]/g,'')
const phone=s=>String(s||'').replace(/\D/g,'').slice(-9)
const legal=s=>clean(String(s||'').replace(/(?:^|\s)(?:ООО|ОАО|ЗАО|ЧУП|УЧП|УЧТП|ЧТУП|ИП)(?=\s|$)/gi,' '))
const point=(y,x)=>Number(y)>=51&&Number(y)<=57&&Number(x)>=23&&Number(x)<=33?[+y,+x]:null
const metres=(a,b)=>a&&b?Math.hypot((a[0]-b[0])*111195,(a[1]-b[1])*111195*Math.cos((a[0]+b[0])*Math.PI/360)):Infinity
const coords=c=>point(c.lat,c.lng)
const today=()=>new Date(Date.now()+10800000).toISOString().slice(0,10)
const month=d=>d.slice(0,7)
const round=n=>Number(n).toFixed(1).replace('.',',')
const sum=(a,f)=>a.reduce((s,p)=>s+f(p),0)
const clock=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5))
const outletRules=typeof module!=='undefined'&&module.exports?require('./outlet-profile.js'):window.crmOutletProfile
function predict(p,clients){
  if(p.profile&&!p.profile.eligible)return {score:null,rank:'Профиль уточняется',brands:'',offer:'',reason:p.profile.reason,advice:'Уточнить ассортимент по карточке магазина.'}
  const words=[p.name,p.tag,p.goods].join(' ').toLowerCase().replace(/ё/g,'е')
  const interests=(p.profile||outletRules.profile(p)).groups
  const tokens=s=>new Set(s.toLowerCase().split(/[^а-яa-z0-9]+/).filter(w=>w.length>=4))
  const features=tokens(words)
  // Local nearest neighbours: compare only outlets in the authorised CRM selection.
  const neighbors=clients.filter(c=>c.goods&&c.shop).map(c=>{
    const f=tokens(c.shop+' '+c.goods),common=[...f].filter(w=>features.has(w)).length
    return {similarity:common/(features.size+f.size-common||1),sold:!!c.last_sale}
  }).filter(x=>x.similarity>=.15).sort((a,b)=>b.similarity-a.similarity).slice(0,5)
  const success=neighbors.filter(x=>x.sold).length
  const score=Math.min(100,(interests.length?38:0)+Math.min(24,12*Math.max(0,interests.length-1))+(p.address?8:0)+(p.phone?8:0)+(p.hours?6:0)+(neighbors.length>=3?Math.round(success/neighbors.length*16):0))
  const group=interests[0]
  return {score:Math.max(score,0),rank:score>=65?'Высокий':score>=38?'Средний':'Уточнить профиль',
    brands:[...new Set(interests.map(a=>a[1]))].join(' · '),offer:interests.slice(0,2).map(a=>a[2]).join(' · '),
    reason:neighbors.length>=3?success+' из '+neighbors.length+' сходных карточек с продажами 1С':'Мало аналогов с описанием',
    advice:group?'Уточнить спрос в группе «'+group[0]+'» и согласовать ассортимент первой презентации.':'Проверить специализацию и выяснить, кто принимает решение о закупке.'}
}
function reconcile(p,clients){
  const matches=[]
  for(const c of clients){
    const dist=metres(p.xy,c.xy)
    const tax=/^[0-9a-zа-я]{9}$/i.test(clean(p.tax))&&clean(p.tax)===clean(c.tax)
    const name=clean(p.name).length>=4&&[c.shop,c.name].some(v=>clean(v)===clean(p.name))||
      !!p.verified?.legal&&legal(p.verified.legal)===legal(c.name)
    const tel=phone(p.phone).length===9&&phone(c.phone)===phone(p.phone)
    const address=c.address&&p.address&&clean(p.address).length>5&&(clean(p.address)===clean(c.address)||clean(p.address)===clean((c.city||'')+c.address))
    if(dist>160&&!tax&&!name&&!tel&&!address)continue
    const reasons=[tax&&'УНП',tel&&'телефон',name&&'название',address&&'адрес',dist<=160&&Math.round(dist)+' м'].filter(Boolean)
    const strong=(tax||tel||name)&&(dist<65||address&&(!c.xy||dist<180))&&!(p.tax&&c.tax&&!tax)
    matches.push({c,strong,reasons})
  }
  const exact=matches.filter(m=>m.strong)
  return {same:exact.length===1?exact[0].c:null,matches}
}
function catalog(data,shops,center,radius,include=()=>true,snapshot=''){
  const points=[],byId=new Map(),add=p=>{points.push(p);byId.set(p.ref,p)}
  const clients=data.clients.map(c=>({...c,xy:point(c.gps_lat,c.gps_lng)||coords(c)}))
  for(const c of clients){
    const xy=c.xy
    if(!xy||metres(xy,center)>radius||!include(xy))continue
    const id=c.point?'m'+c.point:'c'+c.id
    if(byId.has(id)){byId.get(id).linked.push(c);continue}
    const type=/закрыт|потерян|утерян/i.test(c.status)?'lost':c.last_sale||/действующ|активн/i.test(c.status)?'active':/потенциал/i.test(c.status)?'lead':'check'
    add({...c,ref:id,name:c.shop||c.name,linked:[c],type,source:'CRM · '+today()})
  }
  for(const [ref,y,x,title,tag,address,hours,number,site,tax,image,brand,goods,verified] of shops){
    if(metres(center,[y,x])>radius||!include([y,x]))continue
    const p={ref,name:title||'Точка без названия',xy:[y,x],tag,address:verified?.address||address,hours,phone:number,site,tax,image,brand,goods,verified,source:'OpenStreetMap'+(snapshot?' · '+snapshot.split('-').reverse().join('.'):'')}
    p.profile=outletRules.profile(p)
    if(!p.profile.eligible&&!p.profile.review)continue
    const {same,matches}=reconcile(p,clients)
    const owner=same&&byId.get(same.point?'m'+same.point:'c'+same.id)
    if(owner&&!owner.osm){
      owner.osm=ref
      for(const field of ['tag','address','hours','phone','site','image','brand','goods','tax','verified'])owner[field] ||=p[field]
      owner.source+=' · '+p.source
      continue
    }
    const duplicate=points.find(q=>q.tag===tag&&clean(q.name)===clean(title)&&metres(q.xy,p.xy)<30)
    if(duplicate)continue
    p.matches=matches.filter(m=>m.reasons.some(v=>!/^\d+ м$/.test(v))||metres(p.xy,m.c.xy)<=25)
    p.type=p.matches.length||!title||!p.profile.eligible?'check':'lead'
    add(p)
  }
  for(const e of data.events){
    if(e.kind==='plan'||e.kind==='survey'||byId.has(e.ref)||points.some(p=>p.osm===e.ref))continue
    if(metres(coords(e),center)<=radius||e.day===data.day||e.followup===data.day)
      add({ref:e.ref,name:e.title,xy:coords(e),source:'CRM · '+e.day,type:'check'})
  }
  for(const p of points){
    p.events=data.events.filter(e=>e.ref===p.ref||e.ref===p.osm)
    p.ids=(p.linked||[]).map(c=>c.id)
    p.history=data.visits.filter(v=>p.ids.includes(v.client_id))
    const ship=p.linked?.map(c=>c.last_sale).filter(Boolean).sort().at(-1)
    if(ship){if(p.type!=='lost')p.type='active';p.last_sale=ship;p.first_sale=p.linked.map(c=>c.first_sale).filter(Boolean).sort()[0]||null}
    p.profile=outletRules.profile(p);p.appearance=outletRules.style(p);p.ai=predict(p,clients)
  }
  return points
}
function nearTrack(q,track){
  let best=Infinity
  const k=Math.cos(q[0]*Math.PI/180)*111195
  for(let i=0;i<track.length;i++){
    const a=track[i],b=track[i+1]
    if(!a)continue
    best=Math.min(best,metres(a,q))
    if(!b||a[2]&&b[2]&&(b[2]-a[2]>120||b[2]<=a[2]||metres(a,b)>42*(b[2]-a[2])))continue
    const x=(a[1]-q[1])*k,y=(a[0]-q[0])*111195,u=(b[1]-a[1])*k,v=(b[0]-a[0])*111195
    const f=Math.min(1,Math.max(0,-(x*u+y*v)/(u*u+v*v||1)))
    best=Math.min(best,Math.hypot(x+u*f,y+v*f))
  }
  return best
}
function stopAtPoint(xy,gps,reportTimes=[]){
  let start=0,last=0,count=0,best=null,matched=null
  function finish(){
    if(count>=4&&last-start>=180){
      const stop={start,end:last,minutes:Math.floor((last-start)/60)}
      if(!best||stop.minutes>best.minutes)best=stop
      if(reportTimes.some(t=>t>=start-300&&t<=last+300))matched=stop
    }
    start=last=count=0
  }
  for(const sample of gps){
    if(!sample||!Number.isFinite(sample[2])||metres(xy,sample)>50){finish();continue}
    const t=sample[2]
    if(last&&(t<=last||t-last>60))finish()
    if(!count)start=t
    last=t;count++
  }
  finish()
  return {best,matched}
}
function coveredShift(data){
  const first=Date.parse(data.workday?.started_at)/1000,last=Date.parse(data.workday?.ended_at)/1000,gps=data.gps
  return last>first&&gps.length>=4&&gps.length<6000&&Math.abs(first-gps[0][2])<=180&&Math.abs(last-gps.at(-1)[2])<=180&&
    gps.every((p,i)=>!i||p[2]>gps[i-1][2]&&p[2]-gps[i-1][2]<=180&&metres(p,gps[i-1])<=42*(p[2]-gps[i-1][2]))
}
function drovePast(xy,gps){
  return gps.some((p,i)=>{
    const a=gps[i-1],seconds=a&&p[2]-a[2]
    if(!a||seconds<=0||seconds>120)return false
    const d=metres(a,p)
    return d>=35&&d>=2*seconds&&d<=42*seconds&&nearTrack(xy,[a,p])<=100
  })
}
function openingWindow(hours,day){
  const value=String(hours||'').trim()
  if(value==='24/7')return [0,1440]
  if(!value)return null
  const days=['Su','Mo','Tu','We','Th','Fr','Sa'],weekday=new Date(day+'T12:00:00Z').getUTCDay()
  const matches=[]
  for(const entry of value.split(';')){
    const rule=entry.trim().match(/^(?:(Su|Mo|Tu|We|Th|Fr|Sa)(?:-(Su|Mo|Tu|We|Th|Fr|Sa))?\s+)?(?:(\d{2}:\d{2})-(\d{2}:\d{2})|(off))$/)
    if(!rule)return null
    if(rule[1]){
      const first=days.indexOf(rule[1]),last=days.indexOf(rule[2]||rule[1])
      if((weekday-first+7)%7>(last-first+7)%7)continue
    }
    if(rule[5])return []
    const start=minutes(rule[3]),end=minutes(rule[4])
    if(start>=end||end>1440)return null
    matches.push([start,end])
  }
  return matches.length>1?null:matches[0]||[]
}
function assess(p,data){
  const events=p.events.filter(e=>e.day===data.day)
  const task=p.events.find(e=>e.kind==='order'&&e.followup===data.day)
  const plans=data.plan.filter(r=>p.planId===r.id||(p.ids.includes(r.client_id)||p.point&&r.physical_point_id===p.point)&&(!r.physical_point_id||r.physical_point_id===p.point))
  const assigned=!!(plans.length||task)
  const near=nearTrack(p.xy,data.gps)
  const reports=p.history.filter(v=>v.date===data.day&&(plans.some(r=>r.id===v.route_plan_id)||
    metres(point(v.gps_lat,v.gps_lng),p.xy)<=60))
  const reported=events.some(e=>e.kind==='visit')||reports.length>0
  const logged=events.find(e=>e.kind==='visit'&&e.duration>=3)
  const trusted=reports.filter(v=>plans.some(r=>r.id===v.route_plan_id)||!v.route_plan_id&&v.result&&new Set((data.clients||[]).filter(c=>c.id===v.client_id&&c.point).map(c=>c.point)).size<=1&&Number(data.visit_times?.[v.id]?.accuracy)>0&&Number(data.visit_times[v.id].accuracy)<=50&&v.gps_status==='confirmed')
  const times=trusted.map(v=>Date.parse(data.visit_times?.[v.id]?.at)/1000).filter(Number.isFinite)
  const {best,matched}=near<=60?stopAtPoint(p.xy,data.gps,times):{best:null,matched:null}
  const recorded=plans.map(r=>data.recorded?.get(String(r.id))).find(v=>['gps_and_report','confirmed'].includes(v?.state)&&v.stop_start_at&&v.stop_end_at&&v.report_exists&&!v.gps_warning)
  const visited=!!(logged||recorded||matched)
  const evidence=recorded?{start:Date.parse(recorded.stop_start_at)/1000,end:Date.parse(recorded.stop_end_at)/1000,minutes:Math.round((Date.parse(recorded.stop_end_at)-Date.parse(recorded.stop_start_at))/60000)}:matched||(logged?null:best)
  const closed=data.workday?.status==='completed'||!!data.workday?.ended_at
  const check=!!(assigned||near<=data.radius||reported||visited)
  const missed=!!(assigned&&closed&&!reported&&!visited&&data.traceComplete)
  const state=visited?'Визит подтверждён':reported?'Есть отчёт · сверить GPS':best?'Остановка рядом · нужен отчёт':near<=100?(drovePast(p.xy,data.gps)?'Проехал рядом':'GPS рядом · визит не подтверждён'):closed&&!data.traceComplete?'Недостаточно данных GPS':missed?'Требует проверки':task?'Заезд запланирован':assigned?'По плану':p.appearance?.key==='review'?'Ожидает сверки':'Предложено'
  return {assigned,near,visited,reported,missed,check,state,evidence,duration:logged?.duration||evidence?.minutes,task}
}

function wholeShiftSlots(plan,start,end){
  if(!plan.length||!plan.every(r=>r.planned_start&&r.planned_end))return false
  const slots=plan.map(r=>[minutes(r.planned_start),minutes(r.planned_end),Number(r.planned_minutes)]).sort((a,b)=>a[0]-b[0])
  return slots[0][0]===start&&slots.at(-1)[1]===end&&slots.every(([from,to,stay],i)=>stay>0&&to-from===stay&&(!i||slots[i-1][1]===from))
}
if(typeof module!=='undefined')module.exports={catalog,reconcile,predict,nearTrack,assess,openingWindow,coveredShift,wholeShiftSlots}

else (()=>{
const rootPath='./territory/'
const status={active:'Действующий',lead:'Потенциальный',lost:'Потерянный',check:'Уточнить'}
const labels={plan:'Участок назначен',survey:'Обследование',visit:'Переговоры',reason:'Причина',order:'Поручение',review:'Проверка',confirm:'Подтверждено вручную',card:'Карточка'}

const chip=(label,action,id='',active=false)=>`<button type="button" class="chip ${active?'active':''}" data-do="${action}" data-id="${esc(id)}">${esc(label)}</button>`
const text=(name,value)=>`<div><small>${esc(name)}</small><b>${esc(value??'—')}</b></div>`
const message=s=>`<p class="tw-hint">${esc(s)}</p>`
const options=(a,v)=>a.map(k=>`<option ${k===v?'selected':''}>${esc(k)}</option>`).join('')
const input=(k,name,v,type='number',attrs='')=>`<label>${esc(name)}<input type="${type}" data-key="${k}" value="${esc(v)}" ${attrs}></label>`
const anchor=(v,label)=>{try{
 const u=new URL(v)
 if(u.protocol==='https:'&&!u.username&&!u.password)return `<a rel="noopener noreferrer" target="_blank" referrerpolicy="no-referrer" href="${esc(u.href)}">${label}</a>`
}catch{}
 return esc(v)||'—'}
function routeStops(data){
 const rows=data.plan.slice()
 let last=-1
 rows.forEach((v,i)=>{if(v.visited||data.visits.some(e=>e.route_plan_id===v.id))last=i})
 return rows.map((r,i)=>{
   const c=data.clients.find(c=>r.physical_point_id?c.point===r.physical_point_id:c.id===r.client_id)
   const xy=point(r.route_lat,r.route_lng)||coords(c||{})||point(c?.gps_lat,c?.gps_lng)
   return {id:r.id,client:r.client_id,point:r.physical_point_id,idx:i+1,name:r.client_name,city:r.city||c?.city,address:r.address||c?.address,done:i<=last,xy,
   open:540,close:1080,stay:Math.max(15,Number(r.planned_minutes)||30),fixed:i<=last||data.day<=today()&&(i===0||i===rows.length-1),
   locked:i<=last||data.day<=today()&&(i===0||i===rows.length-1),priority:/^a|^а|vip|обяз/i.test(r.category)?3:1}
 })
}
function brief(x){
 const drive=round(x.km)+' км · '+x.drive+' мин'
 return drive+' · до '+clock(x.finish)+(x.over?' (+'+x.over+' мин)':'')+(x.late?' · вне окон '+x.late+' мин':'')
}
let inventory,loadingDirectory,snapshotDate=''
function directory(){
 if(!loadingDirectory)loadingDirectory=readDirectory().catch(e=>{loadingDirectory=null;throw e})
 return loadingDirectory
}
async function readDirectory(){
 if(inventory)return inventory
 const r=await fetch(rootPath+'shops.bin?v=evidence2')
 if(!r.ok||!window.DecompressionStream)throw Error('Для офлайн-карты обновите браузер и проверьте доступность справочника.')
 const listing=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json()
 inventory=[listing[0],listing[1],[]]
 snapshotDate=listing[2]?.snapshot||''
 return inventory
}
let loadingHomes
function readHomes(){
 if(!loadingHomes)loadingHomes=(async()=>{
   await directory()
   const h=await fetch(rootPath+'homes.bin')
   if(!h.ok)throw Error('Нет локальной сетки.')
   inventory[2]=await new Response(h.body.pipeThrough(new DecompressionStream('gzip'))).json()
 })().catch(e=>{loadingHomes=null;throw e})
 return loadingHomes
}
function sections(places,xy,range,count){
 const center=places.filter(v=>metres(xy,[v[1],v[2]])<range).sort((a,b)=>metres(xy,a.slice(1,3))-metres(xy,b.slice(1,3)))[0]
 let blocks=places.filter(v=>metres(xy,v.slice(1,3))<range).map(v=>({xy:v.slice(1,3),weight:Number(v[3])||1}))
 const nearby=(inventory?.[2]||[]).filter(p=>Math.abs(p[0]-xy[0])<range/111195&&metres(xy,p)<range)
 const usingHomes=nearby.length>=count
 if(usingHomes)blocks=nearby.map(v=>({xy:v.slice(0,2),weight:Math.max(1,v[2])}))
 if(!blocks.length)blocks=[{xy,weight:1}]
 const known=!usingHomes&&blocks.every(a=>a.weight>1)
 if(!usingHomes&&!known)blocks.forEach(a=>a.weight=1)
 blocks.sort((a,b)=>a.xy[0]-b.xy[0])
 const total=sum(blocks,a=>a.weight),parts=[]
 let bottom=xy[0]-range/111195,next=0,used=0
 count=Math.min(count,blocks.length)
 for(let i=1;i<=count;i++){
   const start=used
   while(next<blocks.length&&(used<i*total/count||i===count||used===start))used+=blocks[next++].weight
   while(next<blocks.length&&blocks[next-1].xy[0]===blocks[next].xy[0])used+=blocks[next++].weight
   if(used===start)continue
   const top=next===blocks.length?xy[0]+range/111195:(blocks[next-1].xy[0]+blocks[next].xy[0])/2
   parts.push({zone:true,title:(center?.[0]||'Участок')+' · '+i,ref:'z'+xy[0].toFixed(4)+'-'+xy[1].toFixed(4)+'-'+range+'-'+count+'-'+i,low:bottom,high:top,xy:[(top+bottom)/2,xy[1]],share:Math.round(100*(used-start)/total),proxy:usingHomes?'жилой площади':known?'населения':'поселений'})
   bottom=top
 }
 return parts
}
function mount(body,io){
 const $=s=>body.querySelector(s)
 const agent=io.worker,day=io.day,uid=io.uid
 const isLead=()=>['df','dfs'].includes(io.role)
 let data,auth={role:io.role},rows=[],items=[],zones=[],center,selected,base,order,corridor=[]
 let screen='day',search='',area=6000,units=4,band=500,extra=25,compare=false,showReview=false
 let settings={start:540,end:1080,reserve:20},sequence=0,active=true,worker,task,queue=Promise.resolve()
 let shiftFromPlan=false,shiftEdited=false
 let draftIds=null,itineraryBusy=false
 const future=day>today(),baseCity=window.crmRouteBaseCities?.[agent]?.city
 let routeKey='',messageText='',calculating=false,detours=new Map(),saving=false,formKind='',listLimit=12
 const same=()=>active&&io.valid()
 const map=io.map
 function route(list,orderIndices,version,knownLegs=false){
   const work=async()=>{
     if(!same()||version!==sequence)throw Error('Расчёт обновлён')
     worker ||=new Worker(rootPath+'roads.js?v=5')
     const target=worker
     return new Promise((resolve,reject)=>{
       const end=(error,result)=>{clearTimeout(timer);task=null;target.onmessage=target.onerror=null;error?reject(error):resolve(result)}
       const fail=()=>{target.terminate();if(worker===target)worker=null;end(Error('Не удалось рассчитать путь по локальным дорогам.'))}
       const timer=setTimeout(fail,60000)
       task=()=>end(Error('Расчёт обновлён'))
       target.onerror=fail
       target.onmessage=e=>end(e.data.error?Error(e.data.error):null,e.data)
       const ids=draftIds||data.itinerary?.order||[]
       const preference=ids.map(id=>rows.findIndex(r=>r.id===id))
       const configured=future?{...settings,openEnds:true,origin:io.role==='self'?data.itinerary?.origin:null}:settings
       target.postMessage({preference:future&&!orderIndices&&!knownLegs&&preference.length===rows.length&&preference.every(i=>i>=0)?preference:null,stops:list.map(({xy,stay,priority,open,close,fixed,done})=>({xy,stay,priority,open,close,fixed,done})),config:configured,order:orderIndices,knownLegs})
     })
   }
   const next=queue.then(work);queue=next.catch(()=>{});return next
 }
 function tag(p){return p.appearance.title}
 function collect(){
   if(!data)return
   const basis=rows.map(r=>r.xy).filter(Boolean)
   center ||=basis[0]||data.gps.at(-1)?.slice(0,2)||data.events.filter(e=>e.day===day||e.followup===day).map(coords).find(Boolean)
   if(!center){items=[];zones=[];return}
   const [shops,places]=inventory||[[],[]],distance=new Map(),samples=corridor.length?corridor:basis
   const limits=coords=>{
     if(!coords.length)return null
     let west=180,east=-180,south=90,north=-90
     for(const p of coords){west=Math.min(west,p[1]);east=Math.max(east,p[1]);south=Math.min(south,p[0]);north=Math.max(north,p[0])}
     return [west-.04,east+.04,south-.025,north+.025]
   }
   const box=limits(samples),actual=limits(data.gps)
   const within=(xy,b)=>b&&xy[1]>=b[0]&&xy[1]<=b[1]&&xy[0]>=b[2]&&xy[0]<=b[3]
   function away(xy){
     const key=xy.join(',')
     if(!distance.has(key))distance.set(key,!within(xy,box)?Infinity:corridor.length?nearTrack(xy,corridor):Math.min(Infinity,...basis.map(r=>metres(r,xy))))
     return distance.get(key)
   }
   const last=data.gps.at(-1),age=last?Date.now()/1000-last[2]:Infinity
   const fresh=day===today()&&data.workday?.status==='active'&&age>=-30&&age<=1800
   const include=xy=>metres(center,xy)<=area||away(xy)<=band||fresh&&metres(last,xy)<=band||within(xy,actual)&&nearTrack(xy,data.gps)<=100
   items=catalog(data,shops,center,900000,include,snapshotDate)
   for(const p of items){
     p.away=away(p.xy);p.label=tag(p);p.fact=assess(p,data)
     p.fromLast=fresh?metres(last,p.xy):Infinity
     p.atLast=fresh&&p.fromLast<=band
   }
   zones=screen==='zones'?sections(places,center,area,units):[]
   if(selected&&!selected.zone)selected=items.find(p=>p.ref===selected.ref)||null
 }
 function planned(p){return rows.some(r=>r.point&&p.point?r.point===p.point:r.client&&p.ids.includes(r.client)&&(!p.point||metres(r.xy,p.xy)<60))}
 function possible(){
   return mapItems().filter(p=>p.appearance.key!=='review'&&!p.profile.excluded&&(p.appearance.key==='new'||p.linked?.length&&p.type!=='active')||p.fact.assigned||p.fact.reported)
 }
 function nearbyReview(p){return p.appearance.key==='review'&&!planned(p)&&(p.atLast||p.away<=band)&&!p.fact.assigned&&!p.fact.reported}
 function mapItems(){
   return items.filter(p=>!planned(p)&&(p.fact.assigned||p.fact.reported||(p.appearance.key==='review'?showReview&&nearbyReview(p):p.fact.near<=100||(p.atLast||p.away<=band)&&(p.linked?.length||p.profile.eligible))))
     .sort((a,b)=>Number(a.fact.visited||a.fact.reported)-Number(b.fact.visited||b.fact.reported)||Number(b.fact.assigned)-Number(a.fact.assigned)||
       Number(b.atLast)-Number(a.atLast)||(a.atLast&&b.atLast?a.fromLast-b.fromLast:0)||a.away-b.away||b.ai.score-a.ai.score)
 }
 function proximity(p){
   if(p.atLast)return 'От последней GPS-отметки '+Math.round(p.fromLast)+' м по прямой'
   if(Number.isFinite(p.away)&&p.away<=band)return (corridor.length?'От дороги ':'От плановой точки ')+Math.round(p.away)+' м по прямой'
   return ''
 }
 function suggest(p){
   if(!order||!p||p.profile?.excluded||(!p.linked?.length&&p.appearance?.key!=='new')||planned(p)||p.away>band||detours.has(p.ref)||rows.every(r=>r.done))return
   const version=sequence,key=p.ref,stay=25
   const now=new Date(Date.now()+10800000)
   const earliest=day===today()?now.getUTCHours()*60+now.getUTCMinutes():0
   const hours=openingWindow(p.hours,day)
   if(hours&&(!hours.length||hours[1]-hours[0]<stay)){detours.set(key,{error:'По справочнику магазин закрыт или времени для визита недостаточно'});updateList();if(selected?.ref===key)updateDetail();return}

   detours.set(key,{pending:true})
   return route([...rows,{xy:p.xy,stay,priority:1,open:Math.max(settings.start,earliest,hours?.[0]??0),close:Math.min(settings.end,hours?.[1]??1440)}],order.order,version).then(result=>{
     if(!same()||sequence!==version)return
     const x=result.extra,slot=x?.order.indexOf(rows.length)
     if(!x||slot<1){detours.set(key,{error:'Доступный заезд не найден'});return}
     const add=x.drive-order.drive
     detours.set(key,{result:x,after:future?order.order.indexOf(x.order[slot-1])+1:rows[x.order[slot-1]].idx,time:x.eta[slot],drive:add,stay,slack:settings.end-x.finish,
       km:x.km-order.km,fits:!x.over&&!x.late&&add<=extra,legs:x.legs.slice(slot-1,slot+1)})
   }).catch(e=>{if(sequence===version)detours.set(key,{error:e.message})}).finally(()=>{
     if(same()&&version===sequence){updateList();if(selected?.ref===key&&!formKind&&!body.querySelector('textarea:focus'))updateDetail();paint()}
   })
 }
 async function compute(){
   const version=++sequence
   base=order=null;detours=new Map();corridor=[];calculating=false
   for(const r of rows){
     if(r.manualWindow)continue
     const outlet=items.find(p=>r.point&&p.point?r.point===p.point:r.client&&p.ids.includes(r.client)&&metres(r.xy,p.xy)<60)
     const hours=openingWindow(outlet?.hours,day)
     r.open=hours?.[0]??(hours?1440:settings.start);r.close=hours?.[1]??(hours?0:settings.end)
   }
   const missing=rows.filter(v=>!v.xy)
   if(!rows.length)messageText='На этот день полевые визиты не запланированы.'
   else if(missing.length)messageText='Уточните координаты точек '+missing.map(p=>'№ '+p.idx).join(', ')+'. Сравнение пока недоступно.'
   else if(rows.length>60)messageText='В дне больше 60 визитов. Все обязательные точки показаны, расчёт времени недоступен.'
   else if(settings.start>=settings.end||rows.some(p=>p.close-p.open<p.stay))messageText='Обязательный визит не помещается в доступное окно. Согласуйте время или перенос визита.'
   else{
     messageText='Рассчитываем порядок по дорогам…';calculating=true;render()
     try{
       const r=await route(rows,null,version)
       if(!same()||version!==sequence)return
       base=r.original;order=r.best;corridor=order.legs.flatMap(l=>l.line)
       messageText=''
     }catch(e){if(version!==sequence)return;messageText=e.message}
   }
   if(!same()||version!==sequence)return
   if(!base&&rows.length<=60&&rows.some((r,i)=>i>0&&r.xy&&rows[i-1].xy)){
     try{
       const known=await route(rows,null,version,true)
       if(!same()||version!==sequence)return
       if(known.legs.length)base=known
     }catch{if(!same()||version!==sequence)return}
   }
   calculating=false;collect();render()
   const shortlist=possible().filter(p=>p.away<=band).slice(0,3)
   for(const p of shortlist){if(!same()||version!==sequence)break;await suggest(p)}
 }
 function update(answer,a){
   if(!same()||answer.uid!==uid||answer.worker!==agent||answer.day!==day)return
   data={...answer,radius:band,recorded:new Map((a?.planned_points||[]).map(p=>[String(p.route_plan_id),p]))}
   data.traceComplete=coveredShift(data)
   if(!shiftEdited){
     const starts=data.plan.map(r=>r.planned_start).filter(Boolean).map(minutes)
     const ends=data.plan.map(r=>r.planned_end).filter(Boolean).map(minutes)
     shiftFromPlan=starts.length>0&&ends.length>0&&Math.min(...starts)<Math.max(...ends)
     if(shiftFromPlan){settings.start=Math.min(...starts);settings.end=Math.max(...ends)}
   }
   const next=routeStops(data)
   if(draftIds&&(draftIds.length!==next.length||draftIds.some(id=>!next.some(r=>r.id===id))))draftIds=null
   const signature=JSON.stringify([next,settings.start,settings.end,data.itinerary?.origin,data.itinerary?.revision])
   if(signature!==routeKey){rows=next;routeKey=signature;center=null;collect();void compute()}
   else{collect();render()}
 }
 function detourText(p){
   const d=detours.get(p.ref)
   if(!d)return proximity(p)
   if(d.pending)return 'Считаем заезд по дорогам…'
   if(d.error)return d.error
   return (d.fits?'После № '+d.after:'Вне условий дня')+' · '+(d.drive>0?'+':'')+d.drive+' мин в дороге'
 }
 function visitItinerary(){
   const stored=data.itinerary?.order||[]
   if(!future&&!stored.length)return ''
   const editable=future&&io.role==='self'&&!data.itinerary?.unavailable
   const savedView=!draftIds&&stored.length>0
   const savedIndices=stored.map(id=>rows.findIndex(r=>r.id===id)).filter(i=>i>=0)
   const indices=savedView?savedIndices:future&&order?order.order:rows.map((_,i)=>i)
   const timed=future&&order&&String(indices)===String(order.order)
   const start=order?.startLeg
   const city=baseCity?' · '+esc(baseCity):''
   const origin=start?'Подтверждённый старт'+city+' → первая ТТ · '+round(start.km)+' км · '+start.drive+' мин':
     data.itinerary?.origin?'Подтверждённый старт'+city+' · дорога до первой ТТ пока не рассчитана.':
     baseCity?'Город выезда'+city+'. Пробег рассчитан между точками плана.':'Пробег рассчитан между точками плана.'
   if(!rows.length)return '<p class="tw-hint">Утверждённых визитов на этот день пока нет.</p>'
   return '<section class="gd-itinerary"><h3>'+(future?'Маршрут визитов':'Порядок менеджера')+'</h3><small>'+origin+'</small><ol>'+
     indices.map((k,i)=>{const r=rows[k];return '<li><div><b>'+esc(r.name)+'</b><small>'+esc([r.city,r.address].filter(Boolean).join(', '))+(timed?' · '+clock(order.eta[i]):'')+'</small></div>'+
       (editable&&order?'<span>'+(i&& !r.locked&&!rows[indices[i-1]].locked?chip('↑','visitUp',i):'')+(i+1<indices.length&&!r.locked&&!rows[indices[i+1]].locked?chip('↓','visitDown',i):'')+'</span>':'')+'</li>'}).join('')+'</ol>'+
     (editable&&order?chip('Сохранить порядок визитов','saveOrder'):'')+
     (stored.length&&!draftIds?'<small>Порядок менеджера сохранён</small>':'')+'</section>'
 }
 function summary(){
   if(!order)return message(messageText)
   const diff=base.drive-order.drive,changed=String(base.order)!==String(order.order)
   const slack=settings.end-order.finish
   const slots=wholeShiftSlots(data.plan,settings.start,settings.end)&&rows.reduce((n,r)=>n+r.stay,0)===settings.end-settings.start
   return '<div class="gd-summary"><strong>'+(future&&(draftIds||data.itinerary?.order?.length)?'Выбранный порядок':changed?'Рекомендуемый порядок':'Порядок плана подходит')+'</strong><span>'+round(order.km)+' км · '+order.drive+' мин в дороге'+(diff>0?' · на '+diff+' мин меньше':'')+'</span><b class="'+(slack<0||order.late?'gd-risk':'gd-ok')+'">'+(slack<0?(slots?'В плане нет времени на дорогу · расчётный дефицит '+(-slack)+' мин':'Расчётное окончание '+clock(order.finish)+' · на '+(-slack)+' мин позже '+clock(settings.end)):'Запас до конца смены '+slack+' мин')+'</b>'+
     (slots?'<span>Вся смена распределена между ТТ. Если использовать каждый слот целиком, маршрут закончится в '+clock(order.finish)+'. Уточните длительность визитов.</span>':'')+
     (order.over||order.late?'<span>Расчёт всего маршрута с начала дня. Согласуйте перенос части визитов или другое окно.</span>':'')+chip(compare?'Закрыть сравнение':'Сравнить порядок визитов','compare')+'</div>'+
     (compare?'<div class="gd-compare"><small>'+(!shiftEdited&&shiftFromPlan?'Границы дня из плана':'Границы расчёта')+' · '+clock(settings.start)+'–'+clock(settings.end)+'</small><b>План CRM</b><p>'+esc(brief(base))+'</p>'+base.order.map(i=>rows[i].idx).join(' → ')+'<p><b>Порядок для поездки</b></p>'+esc(brief(order))+'<ol>'+order.order.map((k,i)=>'<li>'+esc(rows[k].name)+' · '+clock(order.eta[i])+'</li>').join('')+'</ol><small>Без текущих пробок.</small></div>':'')
 }
 function updateList(){
   const el=$('.gd-list');if(!el)return
   const matchesSearch=p=>!search||clean([p.name,p.address,p.city,p.label].join(' ')).includes(clean(search))
   const list=possible().filter(matchesSearch)
   const review=items.filter(nearbyReview).filter(matchesSearch).sort((a,b)=>a.away-b.away)
   const row=p=>'<button class="gd-outlet go-'+p.appearance.key+'" data-do="card" data-id="'+esc(p.ref)+'"><b>'+esc(p.name)+'</b><small>'+esc(p.label)+(p.appearance.key==='review'?'':' · '+esc(p.fact.state))+'</small><span>'+esc([detours.has(p.ref)&&proximity(p),detourText(p)].filter(Boolean).join(' · '))+'</span></button>'
   el.innerHTML=list.slice(0,listLimit).map(row).join('')+
     (list.length>listLimit?chip('Показать ещё · '+(list.length-listLimit),'more'):'')+
     (!list.length?message(search?'Среди рекомендаций совпадений нет.':corridor.length?'Подходящих точек рядом не найдено.':'Точек по пути с подтверждённым положением пока нет.'):'')+
     (review.length?'<div class="gd-review">'+chip((showReview?'Скрыть':'Проверить профиль')+' · '+review.length,'reviewPoints','',showReview)+
       (showReview?message('Точки для сверки ассортимента или совпадения с CRM.')+review.slice(0,listLimit).map(row).join('')+(review.length>listLimit?chip('Показать ещё для сверки','more'):''):'')+'</div>':'')
 }
 function paint(){
   const choices=mapItems(),d=detours.get(selected?.ref)
   const stored=data.itinerary?.order||[]
   const itinerary=future&&order&&(!stored.length||!!draftIds||stored.length===rows.length)
   map.advice({rows,order,base,compare,itinerary,detour:d?.legs||[],items:screen==='zones'?[]:choices,onSelect:p=>show(p,false),onPlan:r=>{
     const p=items.find(q=>r.point&&q.point?r.point===q.point:q.ids.includes(r.client)&&(!q.point||metres(q.xy,r.xy)<60))
     if(p){show(p,false);return}
     map.focus(r.xy,r.name,data.recorded.get(String(r.id))?.state==='gps_and_report'?'Есть GPS и отчёт':'Плановая точка · '+r.stay+' мин')
   },zones:screen==='zones'?zones:[],area,center,onZone:z=>show(z,false)})
 }
 function show(p,pan=true){
   if(!p||!same())return
   selected=p;formKind='';map.select(p,pan)
   updateDetail();paint()
   if(!p.zone)void suggest(p)
   const el=$('.gd-detail')
   if(el&&matchMedia('(max-width:760px), (pointer:coarse)').matches)el.scrollIntoView({block:'nearest'})
 }
 function evidence(p){
   const f=p.fact,e=f.evidence
   const stamp=t=>new Date(t*1000).toLocaleTimeString('ru-RU',{timeZone:'Europe/Minsk',hour:'2-digit',minute:'2-digit'})
   return '<p class="gd-evidence"><b>'+esc(f.state)+'</b>'+
     (e&&Number.isFinite(e.start)&&Number.isFinite(e.end)?'<small>Остановка у точки · '+stamp(e.start)+'–'+stamp(e.end)+' · '+e.minutes+' мин</small>':f.duration?'<small>Остановка у точки · '+f.duration+' мин</small>':'')+
     (f.reported||f.visited?'<small>Есть отчёт по этой точке</small>':'')+'</p>'
 }
 function profileEvidence(p){
   const profile=p.profile,source=p.verified,ref=/^([nw])(\d+)$/.exec(p.osm||p.ref)
   const links=[]
   if(source?.source)links.push(anchor(source.source,'Каталог или дилер'))
   if(source?.branch&&source.branch!==source.source)links.push(anchor(source.branch,'Адрес магазина'))
   if(ref)links.push(anchor('https://www.openstreetmap.org/'+(ref[1]==='n'?'node/':'way/')+ref[2],'Запись на карте'))
   const lines=(profile.evidence||[]).map(e=>'<span>'+esc(e.source)+' · '+esc(e.value)+'</span>').join('')
   return '<div class="gd-proof"><b>'+(profile.eligible?'Основание подбора':'Основание для сверки')+'</b>'+
     (lines||'<span>'+esc(profile.reason)+'</span>')+(profile.groups.length?'<span>Профиль · '+esc(profile.groups.map(g=>g[0]).join(', '))+'</span>':'')+
     (p.appearance.key==='new'?'<small>В доступных карточках CRM совпадений не найдено.</small>':'')+
     (source?.date?'<small>Источник сверен '+esc(source.date.split('-').reverse().join('.'))+'</small>':'')+
     (links.length?'<small>'+links.join(' · ')+'</small>':'')+'</div>'
 }
 function canSchedule(p){return !!p&&!p.zone&&!p.profile.excluded&&(!!p.linked?.length||p.appearance.key==='new')&&!planned(p)}
 function repeatVisit(p){return !!p&&!p.zone&&!p.profile.excluded&&(!!p.linked?.length||p.appearance.key==='new')&&
   (day<today()||data.workday?.ended_at||data.workday?.status==='completed')&&(planned(p)||p.fact.assigned||p.fact.reported||p.fact.visited)}
 function fitsDay(p){const d=detours.get(p.ref);return !!d?.result&&d.fits&&!data.workday?.ended_at&&data.workday?.status!=='completed'&&day>=today()}
 function orderDate(p){
   if(day<today())return today()
   return fitsDay(p)?day:new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10)
 }
 function updateDetail(){
   const el=$('.gd-detail');if(!el)return
   if(!selected){el.hidden=true;el.replaceChildren();return}
   el.hidden=false
   const p=selected
   if(p.zone){el.innerHTML=card(p);return}
   const d=detours.get(p.ref),candidate=canSchedule(p),fits=fitsDay(p)
   const actions=isLead()&&repeatVisit(p)?chip('Поручить повторный заезд','assign'):
     candidate&&!d?.pending&&!p.fact.task&&!p.fact.visited&&!p.fact.reported?(isLead()?chip(fits?'Поручить заезд':'Поручить на другую дату','assign'):fits?chip('Заехать на презентацию','accept'):''):''
   el.innerHTML='<div class="gd-kind go-'+p.appearance.key+'">'+esc(p.label)+chip('Закрыть','close')+'</div><h3>'+esc(p.name)+'</h3>'+
     '<p>'+esc([p.city,p.address].filter(Boolean).join(', ')||'Адрес уточняется')+'</p>'+
     (d?.result?'<b>После точки № '+d.after+' · '+clock(d.time)+'</b><p>Дорога '+round(d.km)+' км · '+d.drive+' мин дополнительно<br>На визит '+d.stay+' мин · '+(d.slack<0?'весь маршрут выйдет за конец смены на '+(-d.slack)+' мин':'останется '+d.slack+' мин')+'</p>'+(!d.fits?message('Заезд выходит за согласованные условия дня.'):''):message(detourText(p)))+
     (!p.hours&&candidate?'<small>Часы работы уточните перед заездом.</small>':'')+profileEvidence(p)+evidence(p)+actions+(!isLead()&&day<=today()&&(candidate||p.fact.assigned||planned(p))?chip('Записать результат презентации','visit'):'')+
     (formKind?editor(p,formKind==='order'?['order']:['visit','reason'],formKind==='visit'):'')+
     '<details><summary>Карточка, история и оценка</summary>'+card(p,true)+'</details>'
 }

 function settingsPanel(){
   if(!rows.length)return message('Полевых визитов на этот день нет. Выберите день с планом или укажите населённый пункт для мониторинга.')
   const editable=rows.map((p,i)=>`<div class="tw-stop">
    <strong>${p.idx}. ${esc(p.name)} ${p.xy?'':'· нет GPS'}</strong>
    ${input('open','Открытие',clock(p.open),'time','data-i="'+i+'"')}
    ${input('close','Закрытие',clock(p.close),'time','data-i="'+i+'"')}
    ${input('stay','Визит, мин',p.stay,'number','min="15" max="540" data-i="'+i+'"')}
    <label>Приоритет<select data-key="priority" data-i="${i}">${[1,2,3].map(n=>`<option value="${n}" ${n===p.priority?'selected':''}>${['Обычный','Важный','Срочный'][n-1]}</option>`).join('')}</select></label>
    <label><input data-key="fixed" data-i="${i}" type="checkbox" ${p.fixed?'checked':''} ${p.locked?'disabled':''}> Закрепить</label>
   </div>`).join('')
   return `<details class="tw-slots"><summary>Условия · ${clock(settings.start)}–${clock(settings.end)} · запас ${settings.reserve}%</summary>
   <div class="tw-flex">${input('start','Начало',clock(settings.start),'time')}${input('end','Конец',clock(settings.end),'time')}${input('reserve','Запас, %',settings.reserve,'number','min="0" max="100"')}</div>
   ${message('Визит берётся из плана, минимум 15 мин. Если CRM заполнила всю смену, укажите согласованную длительность и окна клиентов. Первая, последняя и пройденная часть зафиксированы. Обратная дорога после последнего визита в расчёт не входит.')}
   ${editable}</details>`
 }
 function orders(){
   const list=data.events.filter(e=>e.kind==='order'&&(!data.events.some(t=>t.ref===e.ref&&t.day>=e.followup&&t.kind==='visit')||month(e.followup)===month(day)))
   return list.map(e=>{
     const done=data.events.some(t=>t.ref===e.ref&&t.day>=e.followup&&t.kind==='visit')
     return `<div class="tw-row"><span><b>${esc(e.title)}</b> · ${esc(e.followup)}<small>${esc(e.note)} · ${done?'Есть отчёт':e.followup<today()?'Срок прошёл':'Ждёт отчёта'}</small></span>${chip('К сроку','pickday',e.followup)}</div>`
   }).join('')||message('Нет открытых поручений.')
 }
 function eventLog(events){
   return events.slice().reverse().map(e=>`<div class="tw-row"><span><b>${esc(e.day)} · ${esc(labels[e.kind])}</b> ${esc(e.note)}<small>${esc(e.author)} ${e.followup?'→ '+esc(e.followup):''} ${e.duration?e.duration+' мин остановки с отчётом':''}</small></span></div>`).join('')
 }
 function editor(p,kinds,presentation=false){
   const due=kinds.length===1&&kinds[0]==='order'?orderDate(p):''
   return `<form class="tw-form"><label>${presentation?'Итог визита':'Запись'}<select name="kind" ${presentation?'data-presentation="1"':''}>${kinds.map(k=>`<option value="${k}">${presentation?(k==='visit'?'Презентация проведена':'Заезд не состоялся'):labels[k]}</option>`).join('')}</select></label>
    <label>Результат, причина или основание<textarea name="note" rows="2" required maxlength="950"></textarea></label>
    <div class="tw-flex">${input('followup','Срок / следующий шаг',due,'date','name="followup" min="'+(due||today())+'"')}<button class="btn-primary" type="submit">Сохранить</button></div>
    <small>Поручение требует срока. Проверку и подтверждение руководитель регистрирует вручную с обоснованием. Автоматических санкций нет.</small></form>`
 }
 function card(p,full=false){
   const ai=p.ai
   const near=p.fact?.near
   const header=`<div class="tw-row"><b>${esc(p.name||p.title)}</b>${chip('Закрыть','close')}</div>`
   if(p.zone){
     const e=data.events.filter(e=>e.ref===p.ref)
     return header+message(p.bounds||p.note)+eventLog(e)+(isLead()?editor(p,['plan']):e.some(x=>x.kind==='plan'&&x.day===day)?editor(p,['survey']):message('Дождитесь назначения на выбранный день.'))
   }
   const compare=p.matches?.slice(0,6).map(m=>esc(m.c.shop||m.c.name)+' · '+esc(m.reasons.join(', '))).join('<br>')
   const recent=p.history.map(v=>`<div>${esc(v.date)} · ${esc(v.result||'Отчёт CRM')} · ${esc(v.gps_status)}</div>`).join('')
   const feedback=p.events.filter(e=>e.kind==='reason'||e.kind==='review')
   const allowed=isLead()?['review',...(feedback.some(e=>e.day===day)?['confirm']:[])]:['card','reason']
   return (full?'':header)+`<p>${status[p.type]} · ${esc(agent)} · ${esc(p.fact.state)} ${Number.isFinite(near)?' · GPS '+Math.round(near)+' м':''}</p>
   <div class="tw-kpi">${text('Приоритет',ai.score==null?ai.rank:ai.rank+' · '+ai.score)+text('Продажа 1С',p.last_sale)+text('Отклонение',p.away<Infinity?Math.round(p.away)+' м':null)+text('УНП',p.tax)}</div>
   <p>${esc([p.city,p.address].filter(Boolean).join(', ')||'Адрес уточняется')} · ${p.xy.map(x=>Number(x).toFixed(5)).join(', ')}<br>${esc(p.phone||'Телефон уточняется')} · ${esc(p.hours||'Часы уточняются')}<br>${anchor(p.site,'Сайт')} · ${anchor(p.image,'Фото')} · ${esc(p.source)}</p>
   ${p.linked?.length?message('Карточки CRM: '+p.linked.map(c=>c.name).join(' · ')):''}
   ${compare?'<b>Возможное совпадение</b><div>'+compare+'</div>':''}
   ${ai.score==null?'':`<details><summary>Локальная оценка · ${ai.score}/100</summary>
   <p>${esc(ai.brands||'Уточнить профиль')} · ${esc(ai.offer||'Согласовать ассортимент')}<br>${esc(ai.advice)}</p>
   ${message(ai.reason+'. Оценка по профилю, полноте контактов и сходству с клиентами. Предложение требует проверки спроса и наличия.')}</details>`}
   <details open><summary>Контакты и поручения</summary>
   ${eventLog(p.events)}${recent||(!p.events.length?message('Нет истории за выбранный период.'):'')}</details>
   ${editor(p,allowed)}`
 }
 function sector(){
   if(!center)return message('Выберите населённый пункт для мониторинга.')
   const plans=data.events.filter(e=>e.kind==='plan'&&month(e.day)===month(day))
   const mapList=zones.map(z=>{
     const users=items.filter(p=>metres(center,p.xy)<=area&&p.xy[0]>=z.low&&p.xy[0]<z.high)
     const checked=users.filter(p=>p.fact.visited)
     const done=plans.find(p=>p.ref===z.ref)
     z.bounds=z.low.toFixed(5)+'–'+z.high.toFixed(5)+'° с. ш. · радиус '+area+' м'
     return `<div class="tw-row"><span><b>${esc(z.title)}</b> · ${z.share+'% '+z.proxy}<small>${esc(z.bounds)} · ${checked.length} из ${users.length} точек за день · ${users.length?Math.round(100*checked.length/users.length)+'%':'—'} · ${done?done.day:'Без назначения'}</small></span>${chip(isLead()?'Назначить':'Карта','zone',z.ref)}</div>`
   })
   const agenda=data.events.filter(e=>['survey','plan','order'].includes(e.kind)&&(month(e.day)===month(day)||month(e.followup||'')===month(day))).sort((a,b)=>(a.followup||a.day).localeCompare(b.followup||b.day))
   return `<div class="tw-flex">${input('area','Радиус участка, м',area,'number','min="500" max="25000"')+input('units','Участков',units,'number','min="1" max="15"')}</div>
   ${message('Участки от юга к северу. Оценка населения по площади жилых зданий и этажности OSM. При нехватке данных используются население или число поселений. Это приближённая оценка.')}
   ${mapList.join('')}<h4>Календарь · ${month(day)}</h4>${agenda.map(e=>`<div class="tw-row"><span>${esc(labels[e.kind])} · ${esc(e.title)}<small>${esc(e.note)}</small></span>${chip(e.followup||e.day,'pickday',e.followup||e.day)}</div>`).join('')||message('На месяц пока нет назначений.')}`
 }
 function monthlySummary(){
  if(!isLead()||!auth.monthly?.length)return ''
  return '<h4>По сотрудникам · '+month(day)+'</h4>'+auth.monthly.map(r=>'<div class="tw-row"><span><b>'+esc(r.name)+'</b><small>План / визиты CRM с подтверждением '+(r.plan||0)+' / '+(r.visits||0)+' · обследования '+(r.done||0)+' из '+(r.zones||0)+'</small><small>Переговоры по точкам '+(r.contacts||0)+' · просрочено '+(r.late||0)+' · подтверждения '+(r.confirmed||0)+'</small></span>'+'</div>').join('')
 }
 function stats(){
   const plan=items.filter(p=>p.fact.assigned),caught=items.filter(p=>p.fact.visited)
   const check=items.filter(p=>p.fact.missed),e=data.events.filter(v=>month(v.day)===month(day))
   const planned=e.filter(x=>x.kind==='plan'),done=planned.filter(x=>e.some(y=>y.kind==='survey'&&y.ref===x.ref&&y.day===x.day))
   const confirmed=e.filter(x=>x.kind==='confirm')
   const reasons=check.map(p=>`<div class="tw-row"><span>${esc(p.name)}<small>${esc(p.events.filter(v=>v.day===day&&v.kind==='reason').at(-1)?.note||'Причина уточняется')}</small></span>${chip('Проверить','card',p.ref)}</div>`)
   const first=items.filter(p=>p.first_sale&&month(p.first_sale)===month(day)&&p.events.some(v=>v.kind==='visit'&&v.day<=p.first_sale))
   return `<div class="tw-kpi">${text('В плане с координатами',plan.length)+text('Факт по плану',plan.filter(p=>p.fact.visited).length)+text('Нужна сверка',check.length)+text('Потенциальные',items.filter(p=>p.type==='lead').length)}</div>
    <p>${esc(agent)} · ${day} · ${data.gps.length} отсчётов GPS. Всего подтверждено ${caught.length}. Выявлено на карте ${items.length}. За месяц обследовано участков по отчётам ${done.length} из ${planned.length}. Зарегистрировано переговоров ${e.filter(t=>t.kind==='visit').length}. Первая видимая продажа 1С после контакта у ${first.length} точек.</p>
    ${message('Сначала проверьте '+check.length+' сигналов. '+(!data.gps.length?'GPS отсутствует. ':'')+'Близость, отсутствие отметки и пробел в справочнике требуют проверки. 1С: отгрузки за доступный период по ключу юрлица. У одного юрлица бывает несколько магазинов.')}
    ${order?message('Предложение · '+round(base.km-order.km)+' км и '+(base.drive-order.drive)+' мин расчётной разницы. Фактическая экономия требует сверки.'):''}
    <details open><summary>Пропуски для проверки · ${check.length}</summary>${reasons.join('')||message('Нет сигналов за выбранную дату.')}</details>
    <details><summary>Повторные посещения и сроки</summary>${orders()}</details>
    <details><summary>Реестр подтверждений руководителя · ${confirmed.length}</summary>${eventLog(confirmed)}</details>
    ${monthlySummary()}<details><summary>Отчёт за месяц</summary>${eventLog(e)}</details>${chip('Печать карты и отчёта','print')}`
 }

 function render(){
   if(!same()||!data)return
   const other=[['day','По пути'],['zones','Участки'],['report','Контроль']]
   body.innerHTML='<div class="gd-detail" hidden></div>'+visitItinerary()+summary()+
     '<div class="gd-tabs">'+other.map(([k,n])=>chip(n,'tab',k,k===screen)).join('')+'</div>'+
     (screen==='day'?'<h3>'+ (day<today()?'Точки у маршрута':'Куда заехать на презентацию')+'</h3>'+(day<today()?'<small>По доступному сейчас справочнику. Состояние точки на выбранную дату требует подтверждения.</small>':'')+'<label class="gd-search">Найти точку по пути<input type="search" data-key="search" value="'+esc(search)+'" placeholder="Название или адрес"></label><div class="gd-list"></div>'+
       '<details><summary>Условия маршрута</summary>'+input('band','Радиус поиска, м',band,'number','min="50" max="2000" step="50"')+
       input('extra','Допустимый заезд в дороге, мин',extra,'number','min="0" max="180"')+settingsPanel()+'</details>':
       screen==='zones'?'<label>Населённый пункт<input type="search" data-key="city" list="gd-places"><datalist id="gd-places"></datalist></label>'+sector():stats())+
     '<p class="gd-feedback" role="status"></p>'
   updateList();updateDetail();paint()
 }
 function feedback(note){const el=$('.gd-feedback');if(el)el.textContent=note}
 async function save(p,kind,note,followup){
   if(saving||!same())return
   saving=true
   try{
     await io.save({kind,ref:p.ref,title:p.title||p.name,lat:p.xy[0],lng:p.xy[1],note,followup})
     if(!same())return
     formKind='';await io.refresh()
     if(same())feedback('Сохранено в карточке этой точки.')
   }catch(e){if(same())feedback(e.message)}finally{saving=false}
 }
 body.onclick=async e=>{
   const b=e.target.closest('button[data-do]')
   if(!b||!same())return
   const act=b.dataset.do,id=b.dataset.id
   if(act==='visitUp'||act==='visitDown'){
     if(!future||isLead()||!order||itineraryBusy)return
     const seq=order.order.slice(),i=Number(id),j=i+(act==='visitUp'?-1:1)
     if(!rows[seq[i]]||!rows[seq[j]]||rows[seq[i]].locked||rows[seq[j]].locked)return
     ;[seq[i],seq[j]]=[seq[j],seq[i]]
     draftIds=seq.map(k=>rows[k].id);void compute();return
   }
   if(act==='saveOrder'){
     if(!future||isLead()||!order||itineraryBusy||!io.saveOrder)return
     itineraryBusy=true;b.disabled=true
     try{
       const saved=await io.saveOrder(order.order.map(k=>rows[k].id),data.itinerary?.revision||0)
       if(!same())return
       data.itinerary=saved;draftIds=null;render();feedback('Порядок визитов сохранён.')
     }catch(e){if(same())feedback(e.message)}finally{itineraryBusy=false;if(b.isConnected)b.disabled=false}
     return
   }
   if(act==='compare'){compare=!compare;render()}
   if(act==='more'){listLimit+=12;updateList()}
   if(act==='reviewPoints'){showReview=!showReview;if(!showReview&&selected?.appearance?.key==='review'){selected=null;formKind='';map.select(null,false)}updateList();updateDetail();paint()}
   if(act==='card')show(items.find(p=>p.ref===id))
   if(act==='close'){selected=null;formKind='';map.select(null,false);updateDetail();paint()}
   if(act==='zone')show(zones.find(z=>z.ref===id))
   if(act==='tab'){
     screen=id;selected=null;map.select(null,false);if(id==='zones')collect();render()
     if(id==='zones'){try{await readHomes();if(same()&&screen==='zones'){collect();render()}}catch{if(same())feedback('Показана оценка по населённым пунктам.')}}
     if(id==='report'&&isLead()&&!auth.monthly&&io.roster){
       try{const roster=await io.roster();if(same()&&roster.uid===uid){auth=roster;if(screen==='report')render()}}catch{if(same())feedback('Месячный отчёт недоступен.')}
     }
   }
   if(act==='pickday'&&/^\d{4}-\d{2}-\d{2}$/.test(id))io.goDay(id)
   if(act==='print')window.print()
   if(act==='assign'&&isLead()&&(canSchedule(selected)||repeatVisit(selected))||act==='visit'&&!isLead()&&selected&&day<=today()&&(canSchedule(selected)||selected.fact.assigned||planned(selected))){formKind=act==='assign'?'order':'visit';updateDetail();$('.gd-detail textarea')?.focus()}
   if(act==='accept'&&!isLead()&&canSchedule(selected)&&fitsDay(selected)){b.disabled=true;await save(selected,'accept',null,null);if(b.isConnected)b.disabled=false}
 }
 body.onsubmit=async e=>{
   e.preventDefault()
   if(!selected||!same()||saving)return
   const form=e.target,fields=new FormData(form),kind=fields.get('kind'),note=String(fields.get('note')||'').trim(),when=fields.get('followup')||null
   if(!note||kind==='confirm'&&note.length<12){feedback('Введите результат или основание проверки.');return}
   if(kind==='order'&&(!isLead()||!(canSchedule(selected)||repeatVisit(selected))||!when||when<orderDate(selected))){feedback('Выберите доступную дату заезда.');return}
   if(kind==='confirm'&&!confirm('Вручную подтвердить результат проверки за '+day+'?'))return
   const button=form.querySelector('button[type="submit"]');button.disabled=true
   const presentation=form.querySelector('[data-presentation]')
   const result=presentation?(kind==='visit'?'Презентация проведена. ':'Заезд не состоялся. ')+note:note
   await save(selected,kind,result,when)
   if(button.isConnected)button.disabled=false
 }
 body.oninput=e=>{
   const el=e.target
   if(el.dataset.key==='search'){search=el.value;listLimit=12;updateList()}
   if(el.dataset.key==='city'&&inventory){
     const labels=inventory[1].filter(a=>el.value.trim().length>1&&clean(a[0]).includes(clean(el.value))).slice(0,30)
     $('#gd-places').innerHTML=options(labels.map(a=>a[0]+' · '+a[1]+', '+a[2]),null)
   }
 }
 body.onchange=e=>{
   const el=e.target,k=el.dataset.key
   if(!same()||!k||k==='search'||k==='followup')return
   if(k==='city'){
     const choice=inventory?.[1].find(a=>a[0]+' · '+a[1]+', '+a[2]===el.value)
     if(choice){center=choice.slice(1,3);collect();map.focus(center);render()}
     return
   }
   if(!el.value||!el.checkValidity()){el.reportValidity();return}
   if(k==='extra'){extra=+el.value;void compute();return}
   if(['band','area','units'].includes(k)){
     if(k==='area')area=+el.value
     if(k==='units')units=+el.value
     if(k==='band')band=+el.value
     data.radius=band;collect();render()
     if(k==='band')void compute()
     return
   }
   const row=el.hasAttribute('data-i')?rows[Number(el.dataset.i)]:settings
   if(!row||!Object.hasOwn(row,k))return
   if(row===settings&&(k==='start'||k==='end'))shiftEdited=true
   if(row!==settings&&(k==='open'||k==='close'))row.manualWindow=true
   row[k]=el.type==='time'?minutes(el.value):el.type==='checkbox'?el.checked:Number(el.value)
   void compute()
 }
 return {update,destroy(){
   active=false;sequence++;task?.();worker?.terminate();body.onclick=body.oninput=body.onchange=body.onsubmit=null;body.replaceChildren()
 }}
}
function track(samples){
 const valid=samples.map(p=>p.slice(0,2)),segments=[],gaps=[]
 let line=[]
 for(let i=0;i<samples.length;i++){
   const prev=samples[i-1],p=samples[i]
   if(prev&&(p[2]<=prev[2]||p[2]-prev[2]>90||metres(p,prev)>(p[2]-prev[2])*42)){
     if(line.length>1)segments.push(line)
     if(p[2]>prev[2]&&metres(p,prev)<(p[2]-prev[2])*42)gaps.push([valid[i-1],valid[i]])
     line=[]
   }
   line.push(valid[i])
 }
 if(line.length>1)segments.push(line)
 return {valid,segments,gaps,breaks:gaps.length}
}
function personal(data){
 data.traceComplete=coveredShift(data);data.radius=500
 const rows=routeStops(data),visits=data.visits.filter(v=>v.date===data.day)
 const plans=rows.map(r=>{
   const linked=data.clients.filter(c=>r.point?c.point===r.point:c.id===r.client)
   const ids=linked.map(c=>c.id),ref=r.point?'m'+r.point:'c'+r.client
   const fact=r.xy?assess({xy:r.xy,ids,planId:r.id,point:r.point,history:visits.filter(v=>ids.includes(v.client_id)||v.route_plan_id===r.id),
     events:data.events.filter(e=>e.ref===ref)},data):null
   return {route_plan_id:r.id,client_name:r.name,sort_order:r.idx,lat:r.xy?.[0],lng:r.xy?.[1],address:r.address,city:r.city,
     state:!r.xy?'no_coordinates':fact?.visited?'gps_and_report':'pending',visit_created_at:data.visit_times?.[visits.find(v=>v.route_plan_id===r.id)?.id]?.at,dayFact:fact}
 })
 return {manager_name:data.worker,work_date:data.day,workday_status:data.workday?.status||'planned',
   gps_enabled_at:data.workday?.started_at,distance_m:data.workday?.distance_m,raw_points:data.workday?.raw_points,valid_points:data.gps.length,
   source_last_point_at:data.workday?.last_point_at,planned_points:plans,planned_count:plans.length,scopedTrack:data.gps,
   planned_report_count:plans.filter(p=>p.dayFact?.reported).length,visit_total:visits.length,
   offplan_visits:visits.filter(v=>!plans.some(p=>p.route_plan_id===v.route_plan_id)).map(v=>({lat:v.gps_lat,lng:v.gps_lng,
     client_name:data.clients.find(c=>c.id===v.client_id)?.shop||data.clients.find(c=>c.id===v.client_id)?.name,created_at:data.visit_times[v.id]?.at,result:v.result,gps_status:v.gps_status}))}
}
window.crmGpsTerritory={mount,directory,track,personal}
})()
})()
