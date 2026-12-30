/* Локальная оценка времени по кодам экранов. Поля ввода и содержимое CRM не читаются. */
;(() => {
 'use strict'
 if (window.__resantaUsageV1 || typeof db==='undefined' || !db?.rpc) return
 window.__resantaUsageV1=true
 const byId=id=>document.getElementById(id)
 const sections={
  alerts:30,'section-boss':0,'meeting-planner':4,'calendar':4,analytics:0,pdz:1,stock:3,inventory:3,
  dashboard:0,debt:1,falling:2,'meeting-planner':4,tasks:5,abc:31,sales:8,
  route:9,'my-routes':9,'routes-boss':9,promotions:10,stands:11,triovist:12,
  clients:14,budgets:15,visits:16,control:17,managers:18,connect:19,'warehouse-control':20,
  'payment-registry':21,negotiations:22,'gps-control':23,markdown:24,users:25,
  'vip-actions':26,vip:27,'sales-price':28,workday:29
 }
 const root=byId('app')
 if(!root)return
 let user='',allowed=false,ready=false,clockOffset=0,stamp=0,last=0,section=30,front=false,platform=0,signal=0
 let queue=[],pending=[],busy=false,activeReport=null,checking=0,retry=0,nextCheck=0,prevPage='',generation=0
 const epoch=()=>Math.floor(((performance.timeOrigin||Date.now()-performance.now())+performance.now())/1000)
 const now=()=>epoch()+clockOffset
 const actor=()=>{
   try{return currentUser?.id && currentUser.id===currentProfile?.id && currentProfile.role!=='auditor_pending' ? currentUser.id:''}catch{return ''}
 }
 const hasFocus=()=>document.visibilityState==='visible' && document.hasFocus() && root.getClientRects().length>0
 const platformId=()=>{
   try{if(window.Capacitor?.isNativePlatform?.()&&window.Capacitor.getPlatform()==='android')return 2}catch{}
   return /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)|| (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1)?1:0
 }
 const page=()=>document.querySelector('.page.active')?.id.slice(5)||''
 function area(p){
   if(activeReport)return 17
   if(document.querySelector('#modal-client.open'))return 14
   if(document.querySelector('#modal-ai.open,#crm-ai360-panel.open,#ai360-panel.open'))return 7
   if(document.querySelector('#modal-task.open'))return 5
   if(document.querySelector('#modal-visit.open'))return 16
   if(p==='triovist'){
    const sub=document.querySelector('#tr14-shell [data-tr14].on')?.dataset.tr14
    if(sub==='stock')return 3
    if(['cards','competitors','parser','21vek'].includes(sub))return 13
    if(sub==='tasks')return 5
   }

   if(p==='warehouse-control'&&document.querySelector('#wc-inventory-v236139:not([hidden])')?.getClientRects().length)return 3
   if(p==='debt')return 1
   if(p==='falling')return 2
   return sections[p]??30
 }
 const dayKey=t=>Math.floor((t+10800)/86400)
 function append(a,b,seen){
  if(b<=a)return
  const prev=queue.at(-1),code=seen?signal:0
  if(prev&&prev[1]===a&&prev[3]===section&&prev[4]===platform&&!code&&!!prev[2]===!!seen&&b-a<300&&b-prev[0]<=300&&dayKey(prev[0])===dayKey(a)&&(!seen||b-prev[2]<=60)){
    prev[1]=b
  }else queue.push([a,b,seen,section,platform,code])
  if(seen)signal=0
 }
 function sample(incoming,forceOff=false){
  const t=now()
  if(!user||!ready||actor()!==user)return
  if(front&&stamp&&t>stamp&&t-stamp<=11){
   const cut=Math.min(t,last+60)
   if(last&&cut>stamp)append(stamp,cut,last)
   if(t>Math.max(cut,stamp))append(Math.max(cut,stamp),t,0)
  }
  stamp=t
  const p=page()
  const next=area(p)
  front=!!p&&!forceOff&&hasFocus()
  if(next!==section){signal=0;section=next}
  if(!front){last=0;signal=0}
  else if(incoming){last=t;signal=incoming===2?2:signal||1}
  if(queue.length>=120)void flush()
 }
 function pack(){
  while(queue.length){
   const d=dayKey(queue[0][0]),parts=[]
   while(queue.length&&parts.length<128&&dayKey(queue[0][0])===d){
    const row=queue.shift(),midnight=(d+1)*86400-10800
    if(row[1]>midnight){
     queue.unshift([midnight,row[1],row[2],row[3],row[4],0])
     row[1]=midnight
    }
    parts.push(row)
   }
   pending.push({batch:(crypto.randomUUID?.()||'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(Number(c)^crypto.getRandomValues(new Uint8Array(1))[0]&15>>Number(c)/4).toString(16))),parts})
  }
  // Максимум 24 отложенных пакета в оперативной памяти.
  while(pending.length>24)pending.shift()
 }
 async function flush(){
  if(!ready||!user||user!==actor())return
  pack()
  if(busy||!pending.length||!navigator.onLine||now()<retry)return
  busy=true
  const ver=generation
  try{
   for(let i=0;i<3&&pending.length&&ver===generation&&actor()===user;i++){
    const packet=pending[0]
    const {data,error}=await db.rpc('crm_usage360_write_v1',packet)
    if(ver!==generation)return
    if(error){
     if(error.code==='22023'||error.code==='22P02')pending.shift()
     if(error.code==='42501'||error.code==='PGRST202'){clear();return}
     retry=now()+180
     return
    }
    if(!data){clear();return}
    if(pending[0]===packet)pending.shift()
   }
  }catch{retry=now()+180}
  finally{busy=false}
 }
 function close(){
  if(activeReport){
   const {dialog,frame,channel}=activeReport
   activeReport=null
   channel?.close()
   frame.remove()
   dialog.remove()
  }
 }
 function removeEntries(){
  byId('nav-usage360')?.remove()
  byId('crm-usage-open')?.remove()
  document.querySelectorAll('[data-source="usage360"]').forEach(node=>node.remove())
 }
 function clear(){
  generation++;close()
  removeEntries()
  allowed=ready=front=false
  user='';last=signal=stamp=retry=0;prevPage=''
  queue=[];pending=[]
 }
 function open(){
   if(!allowed||!user||actor()!==user||activeReport)return
   sample(1)
   const dialog=document.createElement('dialog')
   dialog.id='crm-usage-dialog'
   dialog.setAttribute('aria-label','Активность CRM')
   dialog.style.cssText='inset:0;position:fixed;max-height:none;max-width:none;width:100%;height:100%;height:100dvh;padding:0;border:none;margin:0;background:#f6f8fb;box-sizing:border-box;z-index:2147483645'
   const frame=document.createElement('iframe')
   frame.title='Личная аналитика CRM'
   frame.referrerPolicy='no-referrer'
   frame.style.cssText='display:block;width:100%;height:100%;border:0'
   const ctx={frame,dialog,originPage:page(),key:user,channel:null}
   activeReport=ctx
   dialog.oncancel=e=>{e.preventDefault();close()}
   dialog.addEventListener('close',()=>{if(activeReport===ctx)close()})
   const valid=()=>activeReport===ctx&&actor()===ctx.key&&user===ctx.key&&allowed&&page()===ctx.originPage&&hasFocus()
   frame.addEventListener('load',()=>{
    if(!valid()||frame.contentWindow.location.href!==frame.src){close();return}
    ctx.channel?.close()
    const bus=new MessageChannel()
    ctx.channel=bus.port1
    let reading=false
    bus.port1.onmessage=async({data:cmd})=>{
      if(ctx.channel!==bus.port1)return
      if(cmd==='close'||!valid()){close();return}
      if(cmd==='activity'){sample(1);return}
      if(cmd==='check'){
        try{const r=await db.rpc('crm_usage360_status_v1');if(!r.data?.personal||r.error){allowed=false;close();removeEntries()}}catch{close()}
      }
      if(cmd!=='read'||reading)return
      reading=true
      try{
        const r=await db.rpc('crm_usage360_report_v1')
        if(ctx.channel!==bus.port1||!valid()||r.error||!Array.isArray(r.data?.people))throw Error()
        bus.port1.postMessage({ok:true,payload:r.data})
      }catch{if(activeReport===ctx)bus.port1.postMessage({ok:false})}
      finally{reading=false}
    }
    frame.contentWindow.postMessage('crm-usage-init',new URL(frame.src).origin,[bus.port2])
   })
   frame.src=new URL('index.html?compact=20261230-1',baseURL).href
   dialog.append(frame)
   document.body.append(dialog)
   try{dialog.showModal();frame.focus()}catch{close()}
 }
 const baseURL=new URL('./usage360-v3/',document.currentScript.src)
 function accessButton(){
  if(!allowed||!user||user!==actor())return
  const anchor=byId('nav-gps-control')||byId('nav-tasks')
  if(anchor&&!byId('nav-usage360')){
    const item=document.createElement('button')
    item.id='nav-usage360'
    item.type='button'
    item.className='nav-item'
    item.textContent='Активность CRM'
    item.onclick=e=>{e.stopPropagation();open()}
    anchor.after(item)
  }
  const place=byId('page-control')
  if(!place||!allowed||user!==actor()||byId('crm-usage-open'))return
  const b=document.createElement('button')
  b.type='button';b.id='crm-usage-open'
  b.textContent='Активность CRM　›'
  b.style.cssText='display:block;width:100%;padding:12px 16px;margin:0 0 14px;text-align:left;background:#e6f1fb;color:#0c447c;border:1px solid #cce1f6;border-radius:12px;font-size:15px;font-weight:650;cursor:pointer'
  b.onclick=open
  place.prepend(b)
 }
 async function sync(){
  const id=actor()
  if(id!==user){clear();user=id;nextCheck=0}
  if(!id)return
  if(!root.getClientRects().length){if(activeReport)close();sample(0,true);return}
  if(epoch()>=nextCheck&&(!checking||epoch()-checking>45)){
   checking=epoch();nextCheck=checking+90
   const gen=generation
   try{
    const r=await db.rpc('crm_usage360_status_v1')
    if(gen!==generation||id!==actor())return
    if(r.error||!r.data?.enabled){clear();nextCheck=epoch()+300;return}
    clockOffset=r.data.t-epoch()
    ready=true
    allowed=r.data.personal===true
    if(!allowed){close();removeEntries()}
    nextCheck=epoch()+900
    platform=platformId()
   }catch{if(gen===generation){close();allowed=false;removeEntries()}}
   finally{checking=0}
  }
  if(!ready)return
  if(activeReport&&page()!==activeReport.originPage)close()
  if(allowed)accessButton()
  sample(0)
 }
 function input(e){
  if(!e.isTrusted||!ready||!hasFocus()||actor()!==user)return
  if((e.type==='wheel'||e.type==='keydown')&&now()===last)return
  sample(e.type==='change'&&e.target?.matches?.('select,input[type="checkbox"],input[type="radio"]')?2:1)
 }
 for(const evt of ['pointerdown','keydown','wheel','touchstart','change'])document.addEventListener(evt,input,{capture:true,passive:true})
 const sleep=()=>{sample(0,true);void flush()}
 for(const type of ['pagehide','blur','freeze'])window.addEventListener(type,sleep)
 document.addEventListener('visibilitychange',()=>{if(document.hidden)sleep();else void sync()})
 document.addEventListener('pause',sleep)
 if(typeof MutationObserver!=='undefined'){
  const ob=new MutationObserver(()=>{
   if(ready)sample(0)
   if(allowed)accessButton()
   if(activeReport&&page()!==activeReport.originPage)close()
  })
  document.querySelectorAll('.page').forEach(p=>ob.observe(p,{attributes:true,attributeFilter:['class']}))
 }
 for(const evt of ['online','pageshow','focus'])window.addEventListener(evt,()=>{void sync()})
 document.addEventListener('resume',()=>{void sync()})
 const poll=()=>{if(!document.hidden)void sync().catch(()=>{})}
 setInterval(poll,4000)
 setInterval(()=>{if(!document.hidden)void flush()},150000)
 setTimeout(()=>{if(!document.hidden)void flush()},60000)
 try{db.auth.onAuthStateChange((kind,session)=>{
  if(kind==='SIGNED_OUT'||(user&&session?.user?.id&&session.user.id!==user))clear()
  setTimeout(poll,150)
 })}catch{}
 poll()
})()
