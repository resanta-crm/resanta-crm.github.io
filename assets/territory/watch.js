;(function routeTerritory(){
/* Одна сессия раздела, без localStorage, телеметрии и внешних геокодеров. */
'use strict'
const esc=x=>String(x??'').replace(/[&<>"']/g,k=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[k])
const clean=s=>String(s||'').toLowerCase().replace(/ё/g,'е').replace(/[^а-яa-z0-9]/g,'')
const phone=s=>String(s||'').replace(/\D/g,'').slice(-9)
const point=(y,x)=>Number(y)>=51&&Number(y)<=57&&Number(x)>=23&&Number(x)<=33?[+y,+x]:null
const metres=(a,b)=>a&&b?Math.hypot((a[0]-b[0])*111195,(a[1]-b[1])*111195*Math.cos((a[0]+b[0])*Math.PI/360)):Infinity
const coords=c=>point(c.lat,c.lng)
const today=()=>new Date(Date.now()+10800000).toISOString().slice(0,10)
const month=d=>d.slice(0,7)
const round=n=>Number(n).toFixed(1).replace('.',',')
const sum=(a,f)=>a.reduce((s,p)=>s+f(p),0)
const clock=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')
const minutes=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5))
const lexicon=[
 [/garden|садов|газон|триммер|дач|агро|мотоблок|косил|снегоубор|культ[ие]в/, 'Huter','садовая техника, цепи и триммерная леска','сезонный спрос и обслуживание техники'],
 [/свар|электрод|металл|маск/, 'Ресанта','маски, электроды и расходные материалы','регулярные закупки расходников'],
 [/насос|сантех|водо|heating|отопл|климат|тепл|кондиц/, 'Вихрь, Ресанта','насосы, конвекторы и тепловые пушки','мощность и сезонный запас'],
 [/electr|генерат|электр|кабел|lighting|свет|стабилиз|энерг/, 'Ресанта, Eurolux','стабилизаторы и резервное питание','тип сети и нагрузка покупателей'],
 [/hardware|инструмент|doityourself|крепеж|стро|будаўн|дрел|пил[аы]|шурупов|шлиф|trade|ремонт/, 'Вихрь, Ресанта','оснастка, ручной инструмент и дрели','оборот ходовых размеров и место на полке'],
 [/house|хоз|рынок|сад|mall|павильон|marketplace/, 'Вихрь, Huter','хозинвентарь, садовый инструмент','ассортимент отдела и условия поставок']
]
function predict(p,clients){
  const words=[p.name,p.tag,p.goods].join(' ').toLowerCase().replace(/ё/g,'е')
  const interests=lexicon.filter(([pattern])=>pattern.test(words))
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
    advice:group?'Обсудить '+group[3]+'. Предложить тестовую выкладку и согласовать повторный контакт.':'Проверить специализацию и выяснить, кто принимает решение о закупке.'}
}
function reconcile(p,clients){
  const matches=[]
  for(const c of clients){
    const dist=metres(p.xy,c.xy)
    const tax=/^[0-9a-zа-я]{9}$/i.test(clean(p.tax))&&clean(p.tax)===clean(c.tax)
    const name=clean(p.name).length>=4&&[c.shop,c.name].some(v=>clean(v)===clean(p.name))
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
function catalog(data,shops,center,radius){
  const points=[],byId=new Map(),add=p=>{points.push(p);byId.set(p.ref,p)}
  const clients=data.clients.map(c=>({...c,xy:point(c.gps_lat,c.gps_lng)||coords(c)}))
  for(const c of clients){
    const xy=c.xy
    if(!xy||metres(xy,center)>radius)continue
    const id=c.point?'m'+c.point:'c'+c.id
    if(byId.has(id)){byId.get(id).linked.push(c);continue}
    const type=c.last_sale?'active':/закрыт|потерян/i.test(c.status)?'lost':/потенциал/i.test(c.status)?'lead':'check'
    add({...c,ref:id,name:c.shop||c.name,linked:[c],type,source:'CRM · '+today()})
  }
  for(const [ref,y,x,title,tag,address,hours,number,site,tax,image,brand,goods] of shops){
    if(metres(center,[y,x])>radius)continue
    const p={ref,name:title||'Точка без названия',xy:[y,x],tag,address,hours,phone:number,site,tax,image,brand,goods,source:'OSM · 27.12.2026'}
    const {same,matches}=reconcile(p,clients)
    const owner=same&&byId.get(same.point?'m'+same.point:'c'+same.id)
    if(owner&&!owner.osm){
      owner.osm=ref
      for(const field of ['tag','address','hours','phone','site','image','brand','goods','tax'])owner[field] ||=p[field]
      owner.source+=' · '+p.source
      continue
    }
    const duplicate=points.find(q=>q.tag===tag&&clean(q.name)===clean(title)&&metres(q.xy,p.xy)<30)
    if(duplicate)continue
    p.type=matches.length||!title?'check':'lead';p.matches=matches
    add(p)
  }
  for(const e of data.events){
    if(e.kind==='plan'||e.kind==='survey'||byId.has(e.ref))continue
    if(metres(coords(e),center)<=radius||e.day===data.day||e.followup===data.day)
      add({ref:e.ref,name:e.title,xy:coords(e),source:'CRM · '+e.day,type:'check'})
  }
  for(const p of points){
    p.events=data.events.filter(e=>e.ref===p.ref||e.ref===p.osm)
    p.ids=(p.linked||[]).map(c=>c.id)
    p.history=data.visits.filter(v=>p.ids.includes(v.client_id))
    const ship=p.linked?.map(c=>c.last_sale).filter(Boolean).sort().at(-1)
    if(ship){p.type='active';p.last_sale=ship;p.first_sale=p.linked.map(c=>c.first_sale).filter(Boolean).sort()[0]||null}
    p.ai=predict(p,clients)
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
function assess(p,data){
  const day=p.events.filter(e=>e.day===data.day)
  const task=p.events.some(e=>e.kind==='order'&&e.followup===data.day)
  const assigned=data.plan.some(r=>p.ids.includes(r.client_id)&&(!r.physical_point_id||r.physical_point_id===p.point))||task
  const contact=p.history.find(v=>v.date===data.day&&v.gps_accuracy>0&&v.gps_accuracy<=60&&v.gps_status==='confirmed'&&metres(point(v.gps_lat,v.gps_lng),p.xy)<=100&&v.result)
  const logged=day.find(e=>e.kind==='visit'&&e.duration)
  const near=nearTrack(p.xy,data.gps)
  const visited=!!(logged||contact)
  const reported=day.some(e=>e.kind==='visit')||p.history.some(v=>v.date===data.day&&metres(point(v.gps_lat,v.gps_lng),p.xy)<=100)
  const check=!!(assigned||near<=data.radius||reported||visited)
  const missed=check&&!visited&&!reported&&data.day<today()&&(near<=data.radius||assigned&&data.gps.length)
  return {assigned,near,visited,reported,missed,check,state:visited?'Посещение подтверждено':reported?'Сверить отчёт':missed?'Проверить пропуск':near<=data.radius?'Рядом с GPS':assigned?'По плану':'Без отметок'}
}
if(typeof module!=='undefined')module.exports={catalog,reconcile,predict,nearTrack,assess}

else (()=>{
const rootPath='./assets/territory/'
const status={active:'Действующий',lead:'Потенциальный',lost:'Потерянный',check:'Уточнить'}
const labels={plan:'Участок назначен',survey:'Обследование',visit:'Переговоры',reason:'Причина',order:'Поручение',review:'Проверка',confirm:'Подтверждено вручную',card:'Карточка'}
const color={lead:'#ce313b',lost:'#db7216',check:'#737c8a',active:'#14804e'}
const chip=(label,action,id='',active=false)=>`<button type="button" class="chip ${active?'active':''}" data-do="${action}" data-id="${esc(id)}">${esc(label)}</button>`
const text=(name,value)=>`<div><small>${esc(name)}</small><b>${esc(value??'—')}</b></div>`
const message=s=>`<p class="tw-hint">${esc(s)}</p>`
const options=(a,v)=>a.map(k=>`<option ${k===v?'selected':''}>${esc(k)}</option>`).join('')
const input=(k,name,v,type='number',attrs='')=>`<label>${esc(name)}<input type="${type}" data-key="${k}" value="${esc(v)}" ${attrs}></label>`
const delta=(a,b)=>a-b>0?'−'+(a-b):a===b?'0':'+'+(b-a)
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
   return {id:r.id,idx:i+1,name:r.client_name,city:r.city||c?.city,xy,
   open:540,close:1080,stay:Math.max(15,Number(r.planned_minutes)||30),fixed:i<=last||i===0||i===rows.length-1,
   locked:i<=last||i===0||i===rows.length-1,priority:/^a|^а|vip|обяз/i.test(r.category)?3:1}
 })
}
function brief(x){
 const drive=round(x.km)+' км · '+x.drive+' мин'
 return drive+' · до '+clock(x.finish)+(x.over?' (+'+x.over+' мин)':'')+(x.late?' · вне окон '+x.late+' мин':'')
}
function complaint(x){
 if(x.over||x.late)return message('Маршрут требует согласования. '+(x.over?'Превышение смены '+x.over+' мин. ':'')+(x.late?'Нарушены окна точек. ':'')+'Согласуйте время с клиентами или передайте часть визитов коллеге. Все точки сохранены.')
 return ''
}
let inventory
async function directory(){
 if(inventory)return inventory
 const r=await fetch(rootPath+'shops.bin')
 if(!r.ok||!window.DecompressionStream)throw Error('Для офлайн-карты обновите браузер и проверьте доступность справочника.')
 const listing=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json()
 const h=await fetch(rootPath+'homes.bin')
 if(!h.ok)throw Error('Нет локальной сетки.')
 inventory=listing
 inventory.push(await new Response(h.body.pipeThrough(new DecompressionStream('gzip'))).json())
 return inventory
}
function sections(places,xy,range,count){
 const center=places.filter(v=>metres(xy,[v[1],v[2]])<range).sort((a,b)=>metres(xy,a.slice(1,3))-metres(xy,b.slice(1,3)))[0]
 let blocks=places.filter(v=>metres(xy,v.slice(1,3))<range).map(v=>({xy:v.slice(1,3),weight:Number(v[3])||1}))
 const nearby=(inventory?.[2]||[]).filter(p=>Math.abs(p[0]-xy[0])<range/111195&&metres(xy,p)<range)
 const usingHomes=nearby.length>=count
 if(usingHomes)blocks=nearby.map(v=>({xy:v.slice(0,2),weight:Math.max(1,v[2])}))
 if(!blocks.length)blocks=[{xy,weight:1}]
 const axis=0,known=!usingHomes&&blocks.every(a=>a.weight>1)
 if(!usingHomes&&!known)blocks.forEach(a=>a.weight=1)
 blocks.sort((a,b)=>a.xy[axis]-b.xy[axis])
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
function mount(root){
 const body=root.querySelector('.tw-body'),$=s=>body.querySelector(s)
 let data,auth,agent,day=today(),rows=[],items=[],focus=null,selected=null,screen='day',order,base,added,corridor=[],zones=[],area=6000,units=4,band=500,extra=25,search='',filter='all'
 let run=0,solver,uid,job=0,pending=false,points=[],messageText='',zoom=1,shift=[0,0],draw=()=>{},center
 let settings={start:540,end:1080,reserve:20}
 const same=()=>root.open&&uid&&uid===currentUser?.id
 const isLead=()=>['df','dfs'].includes(auth.role)
 function clear(){
   run++;job++;uid=null
   solver?.terminate();solver=null;data=auth=agent=order=base=added=selected=focus=center=undefined
   points=[];rows=[];items=[];zones=[];corridor=[];body.replaceChildren();draw=()=>{}
   screen='day';search='';filter='all';pending=false;zoom=1;shift=[0,0];messageText=''
 }
 async function request(manager,date,event=null){
   const {data:answer,error}=await db.rpc('crm_route_watch_v1',{p_worker:manager,p_day:date,p_event:event})
   if(error)throw Error(({WATCH_DUPLICATE:'Уже назначено или подтверждено. Обновите день.',WATCH_EVIDENCE:'Сначала сохраните результат проверки или дождитесь объяснения.',WATCH_PLAN:'Требуется назначение участка.',WATCH_DATE:'Проверьте срок повторного визита.',WATCH_INVALID:'Проверьте роль, дату и заполнение полей.'})[error.message]||'Не удалось выполнить операцию. Проверьте права и подключение.')
   if(!same()||answer?.uid&&answer.uid!==uid)throw Error('Сессия изменилась')
   return answer
 }
 function fail(e){
   body.innerHTML=message(e.message)+chip('Повторить','reload')
 }
 async function open(){
   clear()
   if(!root.open||!currentUser?.id)return
   uid=currentUser.id
   const version=run
   day=document.getElementById('rb-date-filter')?.value&&root.closest('#page-routes-boss')?document.getElementById('rb-date-filter').value:today()
   body.innerHTML=message('Проверяем права…')
   try{
     const info=await request(null,day)
     if(!same()||version!==run)return
     auth=info
     if(!auth.staff.length)throw Error('Нет доступных сотрудников.')
     const active=document.getElementById('mrl-manager')?.value
     agent=auth.staff.includes(active)?active:auth.staff[0]
     await loadDay()
   }catch(e){if(version===run)fail(e)}
 }
 async function loadDay(keep=false){
   const version=++run
   job++;solver?.terminate();solver=null;selected=null;messageText='';order=null;base=null;added=null;corridor=[];draw=()=>{}
   zoom=1;shift=[0,0];body.innerHTML=message('Загружаем маршрут и точки…')
   try{
     const [answer,dict,leaders]=await Promise.all([request(agent,day),directory(),isLead()?request(null,day):null])
     if(!same()||version!==run)return
     if(leaders)auth=leaders;data={...answer,day,radius:band}
     rows=routeStops(data)
     const first=rows.find(p=>p.xy),t=data.events.find(e=>e.day===day&&e.kind==='plan')
     center=keep&&focus||(screen==='zones'?coords(t||{}):null)||first?.xy||coords(t||{})||data.gps[0]?.slice(0,2)||data.clients.map(c=>point(c.gps_lat,c.gps_lng)||coords(c)).find(Boolean)
     focus=center
     if(!center){body.innerHTML=input('day','День',day,'date')+'<input type="search" data-key="city" list="tw-places-'+root.closest('.page').id+'" placeholder="Населённый пункт"><datalist id="tw-places-'+root.closest('.page').id+'"></datalist>'+message('Для карты нужен адрес с подтверждёнными координатами. Выберите другой день в CRM.')+chip('Обновить','reload');return}
     collect()
     render()
     if(rows.length>=2)compute()
   }catch(e){if(version===run)fail(e)}
 }
 function collect(){
   const [shops,places]=inventory
   const pool=new Map()
   for(const xy of [center,...rows.map(p=>p.xy)].filter(Boolean)){
     if(xy!==center&&metres(xy,center)<area-500)continue
     for(const p of catalog(data,shops,xy,xy===center?area:Math.max(band,800)))pool.set(p.ref,p)
   }
   items=[...pool.values()]
   zones=sections(places,center,area,units)
   refresh()
 }
 function refresh(){
   data.radius=band
   for(const p of items){
     p.fact=assess(p,data)
     p.away=nearTrack(p.xy,corridor)
   }
   items.sort((a,b)=>Number(b.fact.missed)-Number(a.fact.missed)||Number(b.fact.assigned)-Number(a.fact.assigned)||b.ai.score-a.ai.score||a.away-b.away)
 }
 function route(list=rows,seq){
   solver ||=new Worker(rootPath+'roads.js?v=1')
   const client=solver
   return new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>{client.terminate();if(client===solver)solver=null;reject(Error('Карта не успела загрузиться. Повторите расчёт.'))},60000)
     client.onmessage=e=>{clearTimeout(timer);e.data.error?reject(Error(e.data.error)):resolve(e.data)}
     client.onerror=()=>{clearTimeout(timer);client.terminate();if(client===solver)solver=null;reject(Error('Дорожный граф недоступен.'))}
     client.postMessage({stops:list.map(({xy,stay,priority,open,close,fixed})=>({xy,stay,priority,open,close,fixed})),config:settings,order:seq})
   })
 }
 async function compute(){
   const version=++job
   if(pending){solver?.terminate();solver=null}
   order=base=added=null;corridor=[];pending=false
   const bad=rows.filter(v=>!v.xy)
   if(bad.length)messageText='Нужны координаты для '+bad.map(p=>'№ '+p.idx).join(', ')+'. Все визиты сохранены.'
   else if(settings.start>=settings.end||rows.some(p=>p.stay<15||p.stay>540||!Number.isInteger(p.stay)||p.close-p.open<p.stay))
     messageText='Проверьте время смены, окна и длительность визитов.'
   else if(rows.length<2||rows.length>20)messageText='Для сравнения нужно от 2 до 20 точек.'
   else{
     messageText='Считаем по дорогам…';pending=true;render()
     try{
       const result=await route()
       if(version!==job||!same())return
       base=result.original;order=result.best;messageText=result.exact?'':'Длинный день · приведён лучший найденный порядок.'
       corridor=order.legs.flatMap(l=>l.line)
       // Add only businesses along a computed road, even outside endpoint districts.
       const sample=[]
       for(const xy of corridor)if(!sample.length||metres(sample.at(-1),xy)>800)sample.push(xy)
       const along=inventory[0].filter(v=>sample.some(xy=>Math.abs(xy[0]-v[1])<.025&&metres(xy,[v[1],v[2]])<band+1500))
       for(const p of catalog(data,along,center,900000))if(!items.some(q=>q.ref===p.ref||q.osm===p.ref))items.push(p)
     }catch(e){if(version!==job)return;messageText=e.message}
   }
   pending=false;refresh();render()
 }
 function view(){
   let a=items.filter(p=>data.events.some(e=>e.ref===p.ref&&e.kind==='order')||p.fact.check||p.away<=band||metres(p.xy,center)<=area)
   if(filter==='close')a=a.filter(p=>p.away<=band)
   else if(filter==='miss')a=a.filter(p=>p.fact.missed)
   else if(filter==='visit')a=a.filter(p=>p.fact.visited)
   else if(filter==='order')a=a.filter(p=>p.events.some(e=>e.kind==='order'&&(!p.events.some(v=>v.kind==='visit'&&v.day>=e.followup))))
   else if(filter!=='all')a=a.filter(p=>p.type===filter)
   if(search)a=a.filter(p=>clean([p.name,p.tag,p.address,p.goods,p.city,p.ai.offer,p.tax,p.phone,p.brand].join(' ')).includes(clean(search)))
   return a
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
   ${message('Визит берётся из плана, минимум 15 мин. Если CRM заполнила всю смену, укажите согласованную длительность и окна клиентов. Первая, последняя и пройденная часть зафиксированы. Для учёта выезда и возврата сократите доступную смену.')}
   ${editable}</details>`
 }
 function recommendation(){
   if(!order)return ''
   const itinerary=x=>x.order.map((k,i)=>esc((rows[k]?.idx||'+')+' · '+clock(x.eta[i]))).join(' → ')
   return `<div class="tw-kpi">${text('Текущий порядок',round(base.km)+' км')+text('Рекомендация',round(order.km)+' км')+text('Изменение дороги',delta(base.drive,order.drive)+' мин')+text('Для клиентов',order.late||order.over?'Сверить':Math.max(0,base.finish-order.finish)+' мин*')}</div>
    <div><small>Как запланировано</small>${esc(brief(base))}</div>
    <div><small>Рекомендация · ${round(base.km-order.km)} км расчётной экономии</small><strong>${esc(brief(order))}</strong></div>
    ${complaint(order)}
    <div class="tw-line">${order.order.map((k,i)=>`<div><b>${clock(order.eta[i])}</b> ${esc(rows[k].name)} <small>№ ${rows[k].idx} · ${rows[k].stay} мин</small></div>`).join('')}</div>
    <details><summary>Сравнить время и порядок</summary>${message('Исходно '+itinerary(base))}${message('Предложение '+itinerary(order))}${message('Ожидание до окон '+base.wait+' → '+order.wait+' мин. * Резерв от более раннего окончания внутри тех же границ. Оценка учитывает все визиты.')}
    ${message('Дороги OSM · без живых пробок. Учтены односторонние дороги, ограничения скорости, подходы, 4 мин на манёвр и запас. Ремонт, повороты и погода требуют проверки. Решение принимает менеджер. Согласованный день остаётся в CRM.')}</details>`
 }
 function orders(){
   const list=data.events.filter(e=>e.kind==='order'&&(!data.events.some(t=>t.ref===e.ref&&t.day>=e.followup&&t.kind==='visit')||month(e.followup)===month(day)))
   return list.map(e=>{
     const done=data.events.some(t=>t.ref===e.ref&&t.day>=e.followup&&t.kind==='visit')
     return `<div class="tw-row"><span><b>${esc(e.title)}</b> · ${esc(e.followup)}<small>${esc(e.note)} · ${done?'Есть отчёт':e.followup<today()?'Срок прошёл':'Ждёт отчёта'}</small></span>${chip('К сроку','pickday',e.followup)}</div>`
   }).join('')||message('Нет открытых поручений.')
 }
 function listPanel(){
   return `<div class="tw-flex"><input type="search" data-key="search" aria-label="Найти точку" placeholder="Товар, адрес, УНП" value="${esc(search)}">
    ${input('band','Радиус, м',band,'number','min="50" max="2000" step="50"')}
    <button class="chip" data-do="filter" data-id="all">Все</button>
    ${Object.entries(status).map(([k,v])=>chip(v,'filter',k,k===filter)).join('')}
    ${chip('У дороги','filter','close',filter==='close')+chip('Сверить пропуск','filter','miss',filter==='miss')+chip('Посещены','filter','visit',filter==='visit')+chip('Поручения','filter','order',filter==='order')}</div><div class="tw-list"></div>`
 }
 function fillList(){
   const subset=view()
   const section=$('.tw-list')
   if(!section)return
   section.innerHTML=message('В выборке '+subset.length+'. Кандидаты по профилю и коридору маршрута. Близость к треку не подтверждает визит.')+subset.map(p=>`<button type="button" class="tw-row" data-do="card" data-id="${esc(p.ref)}"><span class="tw-dot" style="background:${color[p.type]}">${p.type==='lead'?'!':'•'}</span><span><b>${esc(p.name||p.title)}</b><small>${esc(p.city)} ${esc(p.address)} · ${status[p.type]} · ${p.ai.score}/100</small></span><span>${p.away<Infinity?Math.round(p.away)+' м':''}<small>${esc(p.fact.state)}</small></span></button>`).join('')
 }
 function eventLog(events){
   return events.slice().reverse().map(e=>`<div class="tw-row"><span><b>${esc(e.day)} · ${esc(labels[e.kind])}</b> ${esc(e.note)}<small>${esc(e.author)} ${e.followup?'→ '+esc(e.followup):''} ${e.duration?e.duration+' мин остановки с отчётом':''}</small></span></div>`).join('')
 }
 function editor(p,kinds){
   return `<form class="tw-form"><label>Запись<select name="kind">${kinds.map(k=>`<option value="${k}">${labels[k]}</option>`).join('')}</select></label>
    <label>Результат, причина или основание<textarea name="note" rows="2" required maxlength="950"></textarea></label>
    <div class="tw-flex">${input('followup','Срок / следующий шаг','','date','name="followup" min="'+today()+'"')}<button class="btn-primary" type="submit">Сохранить</button></div>
    <small>Поручение требует срока. Проверку и подтверждение руководитель регистрирует вручную с обоснованием. Автоматических санкций нет.</small></form>`
 }
 function card(p){
   const ai=p.ai
   const near=p.fact?.near
   const header=`<div class="tw-row"><b>${esc(p.name)}</b>${chip('Закрыть','close')}</div>`
   if(p.zone){
     const e=data.events.filter(e=>e.ref===p.ref)
     return header+message(p.bounds||p.note)+eventLog(e)+(isLead()?editor(p,['plan']):e.some(x=>x.kind==='plan'&&x.day===day)?editor(p,['survey']):message('Дождитесь назначения на выбранный день.'))
   }
   const compare=p.matches?.slice(0,6).map(m=>esc(m.c.shop||m.c.name)+' · '+esc(m.reasons.join(', '))).join('<br>')
   const recent=p.history.map(v=>`<div>${esc(v.date)} · ${esc(v.result||'Отчёт CRM')} · ${esc(v.gps_status)}</div>`).join('')
   const feedback=p.events.filter(e=>e.kind==='reason'||e.kind==='review')
   const allowed=isLead()?['order','review',...(feedback.some(e=>e.day===day)?['confirm']:[])]:['visit','reason','card']
   return header+`<p>${status[p.type]} · ${esc(agent)} · ${esc(p.fact.state)} ${Number.isFinite(near)?' · GPS '+Math.round(near)+' м':''}</p>
   <div class="tw-kpi">${text('Приоритет',ai.rank+' · '+ai.score)+text('Продажа 1С',p.last_sale)+text('Отклонение',p.away<Infinity?Math.round(p.away)+' м':null)+text('УНП',p.tax)}</div>
   <p>${esc([p.city,p.address].filter(Boolean).join(', ')||'Адрес уточняется')} · ${p.xy.map(x=>Number(x).toFixed(5)).join(', ')}<br>${esc(p.phone||'Телефон уточняется')} · ${esc(p.hours||'Часы уточняются')}<br>${anchor(p.site,'Сайт')} · ${anchor(p.image,'Фото')} · ${esc(p.source)}</p>
   ${p.linked?.length?message('Карточки CRM: '+p.linked.map(c=>c.name).join(' · ')):''}
   ${compare?'<b>Возможное совпадение</b><div>'+compare+'</div>':''}
   ${message('Ассортимент по источнику: '+(p.goods||p.tag||'нет данных')+(p.brand?' · '+p.brand:''))}
   <details open><summary>Локальная оценка · ${ai.score}/100</summary>
   <p>${esc(ai.brands||'Уточнить профиль')} · ${esc(ai.offer||'Согласовать ассортимент')}<br>${esc(ai.advice)}</p>
   ${message(ai.reason+'. Оценка по профилю, полноте контактов и сходству с клиентами. Предложение требует проверки спроса и наличия.')}</details>
   ${order&&p.away<=band&&!rows.some(v=>metres(v.xy,p.xy)<15)?`<div class="tw-flex">${input('extra','Предел отклонения, мин',extra,'number','min="0" max="180"')+chip('Проверить заезд','insert')}</div><div class="tw-extra"></div>`:''}
   <details open><summary>Контакты и поручения</summary>
   ${eventLog(p.events)}${recent||(!p.events.length?message('Нет истории за выбранный период.'):'')}</details>
   ${editor(p,allowed)}`
 }
 function sector(){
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
 function alerts(){
   const due=data.events.filter(e=>e.kind==='order'&&e.followup<=day&&!data.events.some(z=>z.ref===e.ref&&z.kind==='visit'&&z.day>=e.followup))
   const sectors=data.events.filter(e=>e.kind==='plan'&&e.day===day)
   if(!due.length&&!sectors.length)return ''
   return '<div class="tw-flex">'+(due.length?chip('Поручения · '+due.length,'pending'):'')+(sectors.length?chip('Обследовать · '+sectors.length,'tab','zones'):'')+'</div>'
 }
 function monthlySummary(){
  if(!isLead()||!auth.monthly?.length)return ''
  return '<h4>По сотрудникам · '+month(day)+'</h4>'+auth.monthly.map(r=>'<div class="tw-row"><span><b>'+esc(r.name)+'</b><small>План / визиты CRM с подтверждением '+(r.plan||0)+' / '+(r.visits||0)+' · обследования '+(r.done||0)+' из '+(r.zones||0)+'</small><small>Переговоры по точкам '+(r.contacts||0)+' · просрочено '+(r.late||0)+' · подтверждения '+(r.confirmed||0)+'</small></span>'+chip('Показать','staff',r.name)+'</div>').join('')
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

 function paint(){
   const canvas=$('canvas')
   if(!canvas)return
   const c=canvas.getContext('2d')
   const saved=data.events.filter(e=>e.day===day&&e.kind==='plan')
   const path=screen==='day'?(order?.legs.flatMap(l=>l.line)||[]):[]
   points=screen==='zones'?zones:screen==='day'?items.filter(p=>p.away<=band||p.fact.assigned||p.fact.near<=band):view()
   const track=screen==='day'?[]:data.gps
   const fit=screen==='day'?[...rows.map(p=>p.xy).filter(Boolean),...path]:[]
   let ox=center[1],oy=center[0],rx=area,ry=area
   if(fit.length>1){
     let left=Infinity,top=-Infinity,right=-Infinity,bottom=Infinity
     for(const [y,x] of fit){left=Math.min(left,x);right=Math.max(right,x);top=Math.max(top,y);bottom=Math.min(bottom,y)}
     ox=(left+right)/2;oy=(top+bottom)/2;rx=Math.max(350,(right-left)*33500+band);ry=Math.max(350,(top-bottom)*57000+band)
   }
   let hit=[]
   draw=()=>{
     const w=canvas.clientWidth,h=canvas.clientHeight,ratio=Math.min(2,window.devicePixelRatio||1)
     canvas.width=w*ratio;canvas.height=h*ratio;c.scale(ratio,ratio)
     const scale=Math.min((w-30)/rx,(h-30)/ry)*.5*zoom,dx=Math.cos(oy*Math.PI/180)*111195
     const X=x=>w/2+(x-ox)*scale*dx+shift[0],Y=y=>h/2-(y-oy)*scale*111195+shift[1]
     hit=[]
     c.fillStyle='#eef4ef';c.fillRect(0,0,w,h)
     const step=[50,100,250,500,1000,2500,5000,10000,25000].find(n=>n*scale>45)||50000
     c.strokeStyle='#dbe5e1';c.lineWidth=1;c.beginPath()
     for(let x=X(ox)%(step*scale);x<w;x+=step*scale){c.moveTo(x,0);c.lineTo(x,h)}
     for(let y=Y(oy)%(step*scale);y<h;y+=step*scale){c.moveTo(0,y);c.lineTo(w,y)}
     c.stroke()
     function line(seq,stroke,thickness,dashed=false){
       let last
       c.beginPath();c.setLineDash(dashed?[5,5]:[]);c.lineWidth=thickness;c.strokeStyle=stroke
       for(const p of seq){
         if(!p){last=null;continue}
         const x=X(p[1]),y=Y(p[0])
         if(!last||p[2]&&last[2]&&(p[2]-last[2]>120||p[2]<=last[2]||metres(p,last)>42*(p[2]-last[2])))c.moveTo(x,y)
         else c.lineTo(x,y)
         last=p
       }
       c.stroke();c.setLineDash([])
     }
     if(screen==='zones'){
       for(const [i,z] of zones.entries()){
         const y=Y(z.high),end=Y(z.low)
         const verified=data.events.some(e=>e.ref===z.ref&&e.kind==='survey'&&month(e.day)===month(day))
         c.fillStyle=verified?'#b9e8d1':i%2?'#f7e6c6':'#f3eddf'
         c.fillRect(X(ox)-area*scale,y,area*scale*2,end-y-1)
         c.fillStyle='#173951';c.font='bold 12px system-ui';c.fillText(String(i+1),X(ox)-area*scale+8,(y+end)/2)
       }
     }
     if(screen!=='zones'){
       for(const l of base?.legs||[])line(l.line,'#8a98ab',3,true)
       for(const l of order?.legs||[])line(l.line,'#2064bd',4)
       for(const l of added?.legs||[])line(l.line,'#8b51c7',3)
     }
     if(screen==='map'||screen==='report'||screen==='zones')line(track,'#007967',2)
     c.font='12px system-ui';c.textAlign='center'
     function marker(q,fill,label,obj,rad){
       const x=X(q[1]),y=Y(q[0])
       if(x<-20||y<-20||x>w+20||y>h+20)return
       c.beginPath();c.arc(x,y,rad,0,Math.PI*2);c.fillStyle=fill;c.strokeStyle=selected===obj?'#0c1525':'white';c.lineWidth=selected===obj?3:1.6;c.fill();c.stroke()
       c.fillStyle='#fff';c.fillText(label,x,y+4)
       if(obj)hit.push([x,y,obj])
     }
     for(const p of points){
       const z=p.zone,verified=z&&data.events.some(e=>e.ref===p.ref&&e.kind==='survey'&&month(e.day)===month(day))
       marker(p.xy,z?verified?'#14804e':'#ac6921':color[p.type],z?String(zones.indexOf(p)+1):p.type==='lead'?'!':'',p,p.type==='lead'||z?9:6)
     }
     if(screen!=='zones')for(const [i,p]of rows.entries())if(p.xy)marker(p.xy,'#163c67',String(i+1),items.find(q=>metres(q.xy,p.xy)<35),11)
     if(selected?.xy)marker(selected.xy,'#132a42','•',selected,11)
     c.fillStyle='#17384e';c.fillRect(14,h-14,step*scale,3);c.textAlign='left';c.fillText(step>=1000?step/1000+' км':step+' м',14,h-21)
   }
   let drag
   canvas.onpointerdown=e=>{drag=[e.clientX,e.clientY,...shift];canvas.setPointerCapture(e.pointerId)}
   canvas.onpointermove=e=>{if(drag){shift=[drag[2]+e.clientX-drag[0],drag[3]+e.clientY-drag[1]];draw()}}
   canvas.onpointerup=e=>{
     if(drag&&Math.hypot(e.clientX-drag[0],e.clientY-drag[1])<6){
       const b=canvas.getBoundingClientRect()
       const dist=([x,y])=>Math.hypot(x-e.clientX+b.left,y-e.clientY+b.top)
       const closest=hit.filter(p=>dist(p)<19).sort((a,b)=>dist(a)-dist(b))[0]
       if(closest)show(closest[2])
     }
     drag=null
   }
   canvas.onpointercancel=()=>drag=null
   draw()
 }
 function show(p){
   if(!p)return
   selected=p;added=null
   const el=$('.tw-card');el.hidden=false;el.innerHTML=card(p)
   draw();el.scrollIntoView({block:'nearest'})
 }
 function render(){
   if(!same()||!data)return
   const other=[['day','Оптимизация'],['map','Точки'],['zones','Участки'],['report','Контроль']]
   body.innerHTML=`<div class="tw-flex">
    ${auth.staff.length>1?'<label>МПП<select data-key="agent">'+options(auth.staff,agent)+'</select></label>':'<b>'+esc(agent)+'</b>'}
    ${input('day','День',day,'date')}
    <label>Населённый пункт<input type="search" data-key="city" list="tw-places-${root.closest('.page').id}" placeholder="Поиск по Беларуси"></label><datalist id="tw-places-${root.closest('.page').id}"></datalist>${chip('Обновить','reload')}</div>
    <div class="tw-flex">${other.map(([k,n])=>chip(n,'tab',k,k===screen)).join('')}</div>
    <div class="tw-grid"><div class="tw-map"><canvas aria-label="Интерактивная схема дорог, точек и GPS"></canvas>
    <div class="tw-zoom">${chip('＋','zoom','1.65')+chip('−','zoom','0.61')+chip('Сброс','home')}</div>
    <small>© OpenStreetMap contributors · ODbL 1.0 · 27.12.2026 · <a href="./assets/territory/NOTICE.txt" target="_blank" rel="noopener">Источник</a></small>
    <small>Синий — рекомендация · пунктир — порядок CRM · бирюзовый — GPS в контроле · фиолетовый — заезд</small>
    <div class="tw-flex">${Object.entries(status).map(([k,v])=>`<span style="color:${color[k]}">${k==='lead'?'❗':'●'} ${v}</span>`).join('')}</div>
    <small>Схема по координатам. Для детального просмотра используйте масштаб и перетаскивание.</small></div>
    <div class="tw-col"><div class="tw-card" hidden></div>
    ${alerts()}${messageText?message(messageText):''}
    ${screen==='day'?settingsPanel()+recommendation()+chip('Пересчитать','solve')+(order?chip('Показать рядом','near'):''):screen==='map'?listPanel():screen==='zones'?sector():stats()}
    </div></div><div class="tw-error" role="status"></div>`
   fillList();paint()
   if(selected){$('.tw-card').hidden=false;$('.tw-card').innerHTML=card(selected)}
 }
 const handleKey=e=>{
   const el=e.target,k=el.dataset.key
   if(!same()||!k)return
   const v=el.value
   if(k==='agent'||k==='day'){
     if(!v||k==='day'&&!/^\d{4}-\d\d-\d\d$/.test(v))return
     if(k==='agent'){agent=v;focus=null;screen='day';search='';filter='all'}
     else day=v
     loadDay();return
   }
   if(k==='city'){
     const choice=inventory[1].find(a=>a[0]+' · '+a[1]+', '+a[2]===v)
     if(choice){center=focus=choice.slice(1,3);filter='all';screen='map';shift=[0,0];zoom=1;collect();render()}
     return
   }
   if(!el.checkValidity()||!v){el.reportValidity();return}
   if(k==='units'||k==='area'||k==='band'){
     if(k==='units')units=+v
     if(k==='area')area=+v
     if(k==='band')band=+v
     selected=null;collect();render();return
   }
   if(k==='extra'){extra=+v;added=null;$('.tw-extra').textContent='';draw();return}
   if(k==='followup'||k==='search')return
   const row=el.hasAttribute('data-i')?rows[Number(el.dataset.i)]:settings
   if(!Object.hasOwn(row,k))return
   row[k]=el.type==='time'?minutes(v):el.type==='checkbox'?el.checked:Number(v)
   compute()
 }
 body.addEventListener('change',handleKey)
 body.addEventListener('input',e=>{
   const el=e.target
   if(!same())return
   if(el.dataset.key==='search'){search=el.value;fillList();paint()}
   if(el.dataset.key==='city'){
     const list=$('datalist')
     if(list)list.innerHTML=el.value.trim().length<2?'':options(inventory[1].filter(a=>clean(a[0]).includes(clean(el.value))).sort((a,b)=>(Number(b[3])||0)-(Number(a[3])||0)).slice(0,30).map(a=>a[0]+' · '+a[1]+', '+a[2]),null)
   }
 })
 body.addEventListener('click',async e=>{
   const btn=e.target.closest('button[data-do]')
   if(!btn||!root.open)return
   const id=btn.dataset.id,action=btn.dataset.do
   if(action==='reload'){await open();return}
   if(!same()){clear();return}
   switch(action){
    case 'tab':screen=id;selected=null;zoom=1;shift=[0,0];added=null;render();break
    case 'near':screen='map';filter='close';search='';render();break
    case 'zoom':zoom=Math.max(.15,Math.min(150,zoom*Number(id)));draw();break
    case 'home':zoom=1;shift=[0,0];draw();break
    case 'solve':if(!pending)compute();break
    case 'pending':screen='map';filter='order';selected=null;search='';render();break
    case 'staff':if(auth.staff.includes(id)){agent=id;focus=null;loadDay()}break
    case 'filter':filter=id;selected=null;render();break
    case 'card':show(items.find(p=>p.ref===id));break
    case 'close':selected=null;added=null;$('.tw-card').hidden=true;draw();break
    case 'zone':show(zones.find(z=>z.ref===id));break
    case 'pickday':day=id;loadDay(true);break
    case 'print':document.body.classList.add('tw-print');window.print();document.body.classList.remove('tw-print');break
    case 'insert':{
     if(!order||!selected||pending)return
     const p=selected,out=$('.tw-extra'),version=job
     btn.disabled=true;out.textContent='Проверяем все позиции…'
     try{
       const r=await route([...rows,{xy:p.xy,stay:25,priority:1,open:settings.start,close:settings.end}],order.order)
       if(!same()||job!==version||p!==selected)return
       added=r.extra
       if(!added){out.textContent='Проверьте подъезд по дороге.';return}
       const idx=added.order.indexOf(rows.length),time=added.drive-order.drive
       const wait=added.finish-order.finish,km=added.km-order.km
       out.innerHTML=message((time<=extra&&!added.over&&!added.late?'Вариант для менеджера':'Вне условий')+' · после № '+rows[added.order[idx-1]].idx+' в '+clock(added.eta[idx])+'. Изменение '+round(km)+' км, '+time+' мин в дороге, '+wait+' мин всего с визитом 25 мин.')+complaint(added)
       draw()
     }catch(err){out.textContent=err.message}finally{btn.disabled=false}
    }
   }
 })
 body.addEventListener('submit',async e=>{
   e.preventDefault()
   if(!same()||!selected)return
   const form=e.target,save=form.querySelector('button[type="submit"]')
   if(save.disabled)return
   const fields=new FormData(form),kind=fields.get('kind'),note=String(fields.get('note')||'').trim(),followup=fields.get('followup')||null
   const p=selected,version=run,out=document.createElement('p');out.className='tw-hint';form.append(out)
   if(!note||kind==='confirm'&&note.length<12){out.textContent='Введите обоснование. Для подтверждения нужно не менее 12 знаков.';return}
   if(kind==='order'&&!followup){out.textContent='Укажите срок поручения.';return}
   if(kind==='confirm'&&!confirm('Вручную внести подтверждение в реестр за '+day+'?'))return
   save.disabled=true
   try{
     await request(agent,day,{ref:p.ref,title:p.title||p.name,kind,note,followup,lat:p.xy[0],lng:p.xy[1]})
     if(version!==run||!same())return
     await loadDay(true)
     if(same()&&$('.tw-error'))$('.tw-error').textContent='Запись сохранена. Откройте карточку для просмотра истории.'
   }catch(error){out.textContent=error.message;save.disabled=false}
 })
 root.addEventListener('toggle',()=>root.open?open():clear())
 window.addEventListener('resize',()=>{if(same())draw()})
 return ()=>{if(uid!==currentUser?.id){root.open=false;clear()}}
}
function install(){
 const guards=[]
 for(const page of ['routes-boss','my-routes']){
   const host=document.getElementById('page-'+page)
   if(!host||host.querySelector('.tw'))continue
   const box=document.createElement('details')
   box.id='tw-'+page;box.className='card tw';box.hidden=true
   box.innerHTML='<summary>Оптимизировать маршрут и проверить территорию</summary><div class="tw-body"></div>'
   const heading=host.querySelector('.page-title')
   if(!heading)continue
   ;(page==='my-routes'?heading.parentElement:heading).after(box)
   const guard=mount(box)
   function visible(){
     guard()
     const role=currentProfile?.role
     box.hidden=!currentUser?.id||!['boss','manager'].includes(role)
     if(!host.classList.contains('active')&&box.open)box.open=false
   }
   visible()
   guards.push(visible)
 }
 if(guards.length){
   db.auth.onAuthStateChange((event,session)=>{if(!session||session.user?.id!==currentUser?.id)document.querySelectorAll('.tw').forEach(el=>{el.open=false;el.querySelector('.tw-body').replaceChildren()})})
   const obs=new MutationObserver(()=>{for(const guard of guards)guard()})
   for(const el of document.querySelectorAll('#page-routes-boss,#page-my-routes'))obs.observe(el,{attributes:true,attributeFilter:['class','style']})
 }
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true})
else install()
})()
})()

