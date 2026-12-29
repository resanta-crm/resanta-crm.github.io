/* One local map for planned stops, observed movement and suggested outlets. */
(function(){
'use strict'
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const valid=p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Math.abs(p[0])<=85&&Math.abs(p[1])<=180
function streets(map){
  const worker=new Worker('./territory/street-tiles.js?v=1'),pending=new Map()
  let serial=0
  const grid=L.gridLayer({keepBuffer:1,updateWhenIdle:true,maxNativeZoom:18})
  const merc=y=>Math.log(Math.tan(Math.PI/4+y*Math.PI/360))
  grid.createTile=(tile,done)=>{
    const node=document.createElement('canvas'),id=++serial
    node.width=node.height=256
    const a=map.unproject([tile.x*256,tile.y*256],tile.z),b=map.unproject([(tile.x+1)*256,(tile.y+1)*256],tile.z)
    const area={west:a.lng,east:b.lng,north:a.lat,south:b.lat}
    node.dataset.tileId=id
    pending.set(id,{node,done,area})
    worker.postMessage({id,zoom:tile.z,...area})
    return node
  }
  grid.on('tileunload',e=>pending.delete(Number(e.tile.dataset.tileId)))
  worker.onmessage=({data})=>{
    const item=pending.get(data.id)
    if(!item)return
    pending.delete(data.id)
    const {node,done,area}=item
    if(data.error){done(Error('Локальные дороги недоступны'),node);return}
    const ctx=node.getContext('2d'),v=data.edges
    const top=merc(area.north),dy=256/(top-merc(area.south)),dx=256/(area.east-area.west)
    for(const major of [false,true]){
      ctx.beginPath()
      for(let i=0;i<v.length;i+=5){
        if((v[i+4]>=30)!==major)continue
        ctx.moveTo((v[i]-area.west)*dx,(top-merc(v[i+1]))*dy)
        ctx.lineTo((v[i+2]-area.west)*dx,(top-merc(v[i+3]))*dy)
      }
      ctx.lineWidth=major?5:3.3;ctx.strokeStyle=major?'#c5c9bb':'#d0dad9';ctx.stroke()
      ctx.lineWidth=major?3.5:2;ctx.strokeStyle=major?'#fff5d5':'#fff';ctx.stroke()
    }
    done(null,node)
  }
  worker.onerror=()=>{for(const {node,done} of pending.values())done(Error('Не удалось прочитать карту'),node);pending.clear()}
  grid.on('tileerror',()=>{const el=document.getElementById('streetStatus');if(el)el.textContent='Подложка улиц недоступна · показаны точки и трек'})
  grid.addTo(map)
  return ()=>{grid.remove();worker.terminate();pending.clear()}
}
function create(){
  const view=L.map('map',{minZoom:7,maxZoom:19,preferCanvas:true,scrollWheelZoom:true,touchZoom:true,attributionControl:false})
  const stopStreets=streets(view)
  L.control.scale({imperial:false}).addTo(view)
  const base=L.layerGroup().addTo(view),lines=L.layerGroup().addTo(view),trace=L.layerGroup().addTo(view),
    stops=L.layerGroup(),outlets=L.layerGroup().addTo(view),planned=L.layerGroup().addTo(view)
  let actualOrder=new Map(),currentRows=[],onPlanClick,state={},last=[],plan=[],pinned=false,selectedRef=null,showStops=false,observer
  if(typeof ResizeObserver==='function'){observer=new ResizeObserver(()=>view.invalidateSize({pan:false}));observer.observe(view.getContainer())}
  const pin=(xy,cls,icon,title,group,onClick)=>{
    if(!valid(xy))return null
    const mark=L.marker(xy,{title,alt:title,keyboard:true,icon:L.divIcon({className:'gd-pin '+cls,html:escape(icon),iconSize:[25,25],iconAnchor:[12,12]})}).addTo(group)
    if(onClick)mark.on('click',onClick)
    return mark
  }
  function fit(coords){
    const points=coords.filter(valid)
    if(!points.length)return
    if(points.length===1)view.setView(points[0],15)
    else view.fitBounds(L.latLngBounds(points),{padding:[35,35],maxZoom:16,animate:false})
  }
  function focus(xy,title,note){
    if(!valid(xy))return false
    pinned=true;view.setView(xy,Math.max(16,view.getZoom()),{animate:false})
    if(title)L.popup().setLatLng(xy).setContent('<b>'+escape(title)+'</b>'+(note?'<br>'+escape(note):'')).openOn(view)
    return true
  }
  function drawOutlets(){
    outlets.clearLayers()
    const {items=[],onSelect}=state,zoom=view.getZoom(),groups=new Map()
    const bounds=view.getBounds().pad(.1)
    for(const p of items){
      if(!valid(p.xy)||!bounds.contains(p.xy))continue
      const pos=view.latLngToContainerPoint(p.xy)
      const key=zoom>=16||p.ref===selectedRef?p.ref:Math.floor(pos.x/42)+','+Math.floor(pos.y/42)
      if(!groups.has(key))groups.set(key,[])
      groups.get(key).push(p)
    }
    for(const group of groups.values()){
      const p=group[0]
      if(group.length>1){
        pin(p.xy,'gd-cluster',group.length,'Точки рядом · '+group.length,outlets,()=>view.setView(p.xy,Math.min(18,zoom+2)));continue
      }
      const kind=p.label||'Торговая точка'
      const mark=pin(p.xy,p.linked?.length?'gd-crm':'gd-new',p.linked?.length?'▤':'◆',p.name+' · '+kind,outlets,()=>onSelect?.(p))
      if(mark)mark.bindTooltip(escape(p.name)+' · '+escape(kind),{permanent:zoom>=15||p.ref===selectedRef,direction:'top',offset:[0,-10]})
    }
  }
  view.on('moveend zoomend',drawOutlets)
  view.on('zoomend',()=>view.getContainer().setAttribute('aria-label','Карта рабочего дня · масштаб '+view.getZoom()))
  function drawPlan(rows,select){
    currentRows=rows;onPlanClick=select;planned.clearLayers();plan=rows.map(p=>p.xy).filter(valid)
    for(const p of rows){
      const no=actualOrder.get(String(p.id)),label=p.name+' · план № '+p.idx+(no?' · факт № '+no:'')
      pin(p.xy,'gd-plan',p.idx,label,planned,()=>select?select(p):focus(p.xy,label,p.note))?.bindTooltip(escape(label))
    }
  }
  return {
    focus,fit,
    setVisitOrder(rows){actualOrder=new Map(rows.map(x=>[String(x.p.route_plan_id),x.no]));drawPlan(currentRows,onPlanClick)},
    update(a,clean){
      trace.clearLayers();base.clearLayers();stops.clearLayers()
      for(const gap of clean.gaps)L.polyline(gap,{color:'#778393',weight:2,dashArray:'4 7',interactive:false}).addTo(trace)
      for(const segment of clean.segments)L.polyline(segment,{color:'#08745f',weight:4,interactive:false}).addTo(trace)
      last=clean.valid.at(-1)||[]
      if(valid(last))L.circleMarker(last,{radius:6,color:'#fff',weight:2,fillColor:'#08745f',fillOpacity:1}).bindTooltip('Последняя отметка GPS').addTo(trace)
      const historical=a.planned_points||[]
      if(!state.rows?.length)drawPlan(historical.map((p,i)=>({id:p.route_plan_id,xy:coord(p.lat,p.lng),idx:p.sort_order||i+1,name:p.client_name,note:visitPresentation(p,a).title})))
      for(const v of a.offplan_visits||[]){const xy=coord(v.lat,v.lng);pin(xy,'gd-report','○',v.client_name||'Вне плана',base,()=>focus(xy,v.client_name,'Отчёт вне плана · '+tm(v.created_at)))}
      for(const s of a.physical_stops||[]){const xy=coord(s.lat,s.lng);pin(xy,'gd-stop','·','Остановка '+s.seq,stops,()=>focus(xy,'Остановка '+s.seq,tm(s.start_at)+'–'+tm(s.end_at)))}
      if(!pinned&&!state.rows?.length){if(plan.length||clean.valid.length){fit([...plan,...clean.valid]);pinned=true}else if(view.getZoom()==null)view.setView([53.9,27.56],12)}
    },
    advice(next){
      const initial=!state.rows?.length
      state=next;lines.clearLayers()
      const key=document.querySelector('.gd-key')
      if(key){key.firstElementChild.textContent=next.compare?'━ План CRM':next.order&&String(next.order.order)!==String(next.base?.order)?'━ Рекомендация':'━ Маршрут по плану';key.querySelector('[data-comparison]')?.remove();if(next.compare){const l=document.createElement('span');l.dataset.comparison='1';l.style.color='#7854ae';l.textContent='┄ Рекомендация';key.append(l)}}
      for(const z of next.zones||[]){
        const dx=next.area/(111195*Math.cos(next.center[0]*Math.PI/180))
        L.rectangle([[z.low,next.center[1]-dx],[z.high,next.center[1]+dx]],{color:'#53785e',weight:1,fillOpacity:.15}).bindTooltip(escape(z.title)).on('click',()=>next.onZone(z)).addTo(lines)
      }
      if(next.rows.length)drawPlan(next.rows,next.onPlan)
      for(const leg of (next.compare?next.base:next.order||next.base)?.legs||[])L.polyline(leg.line,{color:'#416ea7',weight:4,opacity:.88,interactive:false}).addTo(lines)
      if(next.compare)for(const leg of next.order?.legs||[])L.polyline(leg.line,{color:'#7854ae',weight:3,dashArray:'8 7',interactive:false}).addTo(lines)
      for(const leg of next.detour||[])L.polyline(leg.line,{color:'#905099',weight:4,dashArray:'5 6',interactive:false}).addTo(lines)
      trace.eachLayer(l=>l.bringToFront?.())
      if(initial&&!pinned){fit([...plan,...(valid(last)?[last]:[])]);if(plan.length)pinned=true}
      drawOutlets()
    },
    select(p,pan=true){selectedRef=p?.ref||null;if(p&&pan)focus(p.xy,p.name,p.label||p.fact?.state);drawOutlets()},
    here(){if(valid(last))focus(last,'Последняя отметка GPS')},
    showPlan(){fit(plan)},showRoute(points){fit(points.length?points:plan)},
    toggle(){showStops=!showStops;if(showStops)stops.addTo(view);else stops.remove();return showStops},
    clearAdvice(){state={};selectedRef=null;lines.clearLayers();outlets.clearLayers();planned.clearLayers()},
    destroy(){observer?.disconnect();stopStreets();view.remove()}
  }
}
window.crmLocalDayMap={create}
})()
