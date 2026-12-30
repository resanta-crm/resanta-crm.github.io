/* One GPS day, with independently selectable recorded fixes and planned roads. */
(function(){
'use strict'
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const valid=p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Math.abs(p[0])<=85&&Math.abs(p[1])<=180
const time=s=>new Date(s*1000).toLocaleTimeString('ru-RU',{timeZone:'Europe/Minsk',hour:'2-digit',minute:'2-digit',second:'2-digit'})
const by=id=>document.getElementById(id)
function create(){
  // The app may close the day during zoom. Apply the zoom immediately so Leaflet cannot finish a transition on a removed map.
  const view=L.map('map',{crs:L.CRS.EPSG3395,minZoom:7,maxZoom:19,zoomAnimation:false,preferCanvas:true,scrollWheelZoom:true,touchZoom:true,attributionControl:false})
  const stopStreets=crmDayBasemap.create(view),yandex=crmYandexBase.create(view)
  L.control.scale({imperial:false}).addTo(view)
  // Separate panes keep both strokes visible along the same road, regardless of update order.
  for(const [name,z] of [['savedRoads',405],['observedTrack',415],['outsidePlan',420]]){
    view.createPane(name).style.zIndex=z
  }
  const lines=L.layerGroup().addTo(view),trace=L.layerGroup().addTo(view),diff=L.layerGroup().addTo(view)
  const directions=L.layerGroup().addTo(view)
  const base=L.layerGroup().addTo(view),stops=L.layerGroup(),outlets=L.layerGroup().addTo(view),planned=L.layerGroup().addTo(view)
  let currentRows=[],planClick,actualOrder=new Map(),state={},plan=[],observed={points:[],runs:[],breaks:0},comparison=null
  let pinned=false,selectedRef=null,showStops=false,observer,mode='both',showGaps=true,showOutlets=true,activeFix=null,cursor=null
  let lastBase,lastTrace,historyRows=[],framedItinerary=false
  const controls=by('gd-map-tools'),slider=by('gd-fix'),reports=by('gd-deviations')
  if(typeof ResizeObserver==='function'){observer=new ResizeObserver(()=>view.invalidateSize({pan:false}));observer.observe(view.getContainer())}
  const pin=(xy,cls,icon,title,group,onClick)=>{
    if(!valid(xy))return null
    const wide=cls.includes('cluster')||cls.includes('stack'),size=wide?[44,26]:[25,25]
    const mark=L.marker(xy,{title,alt:title,keyboard:true,icon:L.divIcon({className:'gd-pin '+cls,html:escape(icon),iconSize:size,iconAnchor:[size[0]/2,13]})}).addTo(group)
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
  function chooseAt(xy,group,label,select){
    const list=document.createElement('div');list.className='gc-pick'
    for(const item of group){
      const button=document.createElement('button');button.type='button';button.textContent=label(item)
      button.onclick=()=>{view.closePopup();select?.(item)};list.append(button)
    }
    L.popup({maxWidth:290}).setLatLng(xy).setContent(list).openOn(view)
  }
  function drawOutlets(){
    outlets.clearLayers()
    if(!showOutlets||!view._loaded)return
    const {items=[],onSelect}=state,zoom=view.getZoom(),groups=[],bounds=view.getBounds().pad(.1)
    const radius=zoom<14?66:zoom<16?50:26
    for(const p of items){
      if(!valid(p.xy)||!bounds.contains(p.xy))continue
      const pos=view.latLngToContainerPoint(p.xy)
      const group=p.ref===selectedRef?null:groups.find(g=>g.points[0].appearance.key===p.appearance.key&&!g.selected&&pos.distanceTo(g.pos)<radius)
      if(group){group.points.push(p);continue}
      groups.push({points:[p],pos,selected:p.ref===selectedRef})
    }
    const occupied=mode==='gps'?[]:plan.map(xy=>view.latLngToContainerPoint(xy))
    for(const {points:group,pos} of groups){
      const p=group[0]
      if(group.length>1){
        const label=group.length+' '+p.appearance.cluster
        const offsets=[[0,0],[0,-24],[27,14],[-27,14],[0,29]]
        const at=offsets.map(([x,y])=>L.point(pos.x+x,pos.y+y)).find(q=>occupied.every(c=>Math.abs(q.x-c.x)>32||Math.abs(q.y-c.y)>20))||pos
        occupied.push(at)
        const anchor=view.containerPointToLatLng(at)
        pin([anchor.lat,anchor.lng],'gd-cluster go-'+p.appearance.key,label,p.label+' · '+group.length,outlets,()=>{
          if(zoom<17)view.setView(p.xy,Math.min(18,zoom+2))
          else chooseAt(p.xy,group,q=>q.name+' · '+q.label,onSelect)
        })?.bindTooltip(escape(p.label)+' · '+group.length)
        continue
      }
      const kind=p.label||'Торговая точка'
      const mark=pin(p.xy,(p.linked?.length?'gd-crm':'gd-new')+' go-'+p.appearance.key,p.appearance.mark,p.name+' · '+kind,outlets,()=>onSelect?.(p))
      mark?.bindTooltip(escape(p.name)+' · '+escape(kind),{permanent:p.ref===selectedRef,direction:'top',offset:[0,-10]})
    }
    view.fire('daypinschange')
  }
  function drawPlan(rows,select){
    currentRows=rows;planClick=select;planned.clearLayers();plan=rows.map(p=>p.xy).filter(valid)
    if(!view._loaded||mode==='gps')return
    const cells=new Map()
    for(const p of rows){
      if(!valid(p.xy))continue
      const px=view.latLngToContainerPoint(p.xy),cell=Math.round(px.x/19)+','+Math.round(px.y/19)
      if(!cells.has(cell))cells.set(cell,[])
      cells.get(cell).push(p)
    }
    const label=p=>p.name+(p.originalNo?' · визит № '+p.idx+' · план CRM № '+p.originalNo:' · план № '+p.idx)+(actualOrder.has(String(p.id))?' · факт № '+actualOrder.get(String(p.id)):'')
    const pick=p=>select?select(p):focus(p.xy,label(p),p.note)
    for(const group of cells.values()){
      const p=group[0],many=group.length>1
      pin(p.xy,many?'gd-plan gd-stack':'gd-plan',many?'№ '+p.idx+'…':p.idx,many?'Точки плана · '+group.length:label(p),planned,
        ()=>many?chooseAt(p.xy,group,label,pick):pick(p))?.bindTooltip(escape(many?'Точки плана · '+group.length:label(p)))
    }
  }
  function locationLine(){
    const cities=[...new Set(currentRows.map(r=>r.city?.trim()).filter(Boolean))]
    by('gd-locality').textContent=cities.join(' · ')
  }
  function showFix(index,pan=false){
    const p=observed.points[index]
    if(cursor){cursor.remove();cursor=null}
    if(!p||mode==='plan')return
    activeFix=p[2];slider.value=index
    by('gd-fix-time').textContent=time(p[2])+' · '+(index+1)+' / '+observed.points.length
    cursor=L.circleMarker(p,{pane:'outsidePlan',radius:7,color:'#fff',weight:2,fillColor:'#116d63',fillOpacity:1})
      .bindTooltip('Отметка GPS · '+time(p[2])).addTo(view)
    if(pan){pinned=true;view.panTo(p,{animate:false})}
  }
  function drawDirections(){
    directions.clearLayers()
    if(mode==='plan'||!view._loaded)return
    const box=view.getBounds().pad(.1)
    let count=0
    for(const run of observed.runs){
      let travel=0
      for(let i=1;i<run.length&&count<45;i++){
        if(!box.contains(run[i])){travel=0;continue}
        const a=view.latLngToLayerPoint(run[i-1]),b=view.latLngToLayerPoint(run[i]),d=a.distanceTo(b)
        if(d<1)continue
        travel+=d
        if(travel<100)continue
        const u=(b.x-a.x)/d,v=(b.y-a.y)/d,tip=L.point(b.x,b.y)
        const left=L.point(b.x-6*u-3.5*v,b.y-6*v+3.5*u),right=L.point(b.x-6*u+3.5*v,b.y-6*v-3.5*u)
        L.polyline([left,tip,right].map(pt=>view.layerPointToLatLng(pt)),{pane:'observedTrack',color:'#07594b',weight:2,interactive:false}).addTo(directions)
        count++;travel=0
      }
    }
  }
  function extent(){
    const lines=observed.runs.filter(run=>run.length>1)
    return [...plan,...(displayedRoute()?.startLeg?.line||[]),...(lines.length?lines.flat():observed.points)]
  }
  function drawMileage(){
    const node=by('gd-mileage')
    if(!node)return
    node.hidden=!historyRows.length&&!observed.points.length
    node.replaceChildren()
    const road=state.base,km=x=>x.toLocaleString('ru-RU',{maximumFractionDigits:1,minimumFractionDigits:1})+' км'
    const ordered=historyRows.slice().sort((a,b)=>a.idx-b.idx)
    const matching=state.rows?.length===ordered.length&&state.rows.every((r,i)=>
      r.id!=null&&String(r.id)===String(ordered[i].id)&&r.xy&&ordered[i].xy&&crmDayTrace.metres(r.xy,ordered[i].xy)<50)
    const result=crmDayTrace.mileage(observed,ordered,matching?road:null)
    const line=document.createElement('div')
    const fullPlan=!road?.partial&&road?.legs?.length&&state.rows?.length===road.legs.length+1&&state.rows.every(r=>r.xy)&&road.legs.every(l=>Number.isFinite(l.km))
    const distance=fullPlan?km(road.legs.reduce((s,l)=>s+l.km,0)):'—'
    line.textContent='План между ТТ · '+distance+'   /   Вся запись GPS · '+(observed.runs.some(r=>r.length>1)?km(result.km):'—')
    node.append(line)
    const subtitle=document.createElement('small')
    subtitle.textContent='План по дорогам без пробок. Весь записанный путь GPS включает подъезд к первой ТТ. Разрывы пропущены.'
    node.append(subtitle)
    const totals=result.pairs.reduce((t,p)=>({plan:t.plan+p.plan,km:t.km+p.km}),{plan:0,km:0})
    const status=document.createElement('div')
    status.textContent=!fullPlan?'Сравнение пробега · —':result.pairs.length?'Между подтверждёнными остановками · план '+km(totals.plan)+' · GPS '+km(totals.km)+' · разница '+(totals.km>totals.plan?'+':'')+km(totals.km-totals.plan):
      'Для сравнения пробега нужны две соседние ТТ с подтверждёнными остановками и непрерывным GPS.'
    node.append(status)
    for(const pair of result.pairs){
      const b=document.createElement('button')
      b.type='button';b.className='gc-interval'
      b.textContent='№ '+pair.from+' → № '+pair.to+' · '+time(pair.start)+' – '+time(pair.end)+' · план '+km(pair.plan)+' · GPS '+km(pair.km)
      b.onclick=()=>{mode='both';redraw();fit(observed.points.filter(p=>p[2]>=pair.start&&p[2]<=pair.end))}
      node.append(b)
    }
  }
  function drawActual(){
    trace.clearLayers();if(cursor){cursor.remove();cursor=null}
    if(mode==='plan')return
    const tail=observed.points.at(-1)
    if(tail&&observed.points.length>1)L.circleMarker(tail,{pane:'observedTrack',radius:10,color:'#fff',weight:3,fillColor:'#086659',fillOpacity:1})
      .bindTooltip('GPS · '+time(tail[2]),{permanent:true,direction:'top',offset:[0,-10]}).addTo(trace)
    for(const run of observed.runs){
      if(run.length===1){
        L.circleMarker(run[0],{pane:'observedTrack',radius:3,color:'#16796b',weight:1,fillOpacity:1})
          .bindTooltip('Отметка GPS · '+time(run[0][2])).addTo(trace);continue
      }
      L.polyline(run,{pane:'observedTrack',color:'#077967',weight:3.5,opacity:.98,smoothFactor:.4})
        .addTo(trace).on('click',e=>{
          let best=Infinity,closest=run[0]
          for(const fix of run){const d=crmDayTrace.metres(fix,[e.latlng.lat,e.latlng.lng]);if(d<best){best=d;closest=fix}}
          showFix(observed.points.indexOf(closest));cursor?.openTooltip()
        })
    }
    if(observed.points.length>1)L.circleMarker(observed.points[0],{pane:'observedTrack',radius:5,color:'#085548',weight:2,fillColor:'#fff',fillOpacity:1})
      .bindTooltip('Первая отметка GPS · '+time(observed.points[0][2])).addTo(trace)
    const i=activeFix!==null?observed.points.findIndex(p=>p[2]===activeFix):-1
    showFix(i>=0?i:observed.points.length-1)
  }
  function displayedRoute(){return state.itinerary&&!state.compare?state.order:state.base}
  function drawLines(){
    lines.clearLayers()
    for(const z of state.zones||[]){
      const dx=state.area/(111195*Math.cos(state.center[0]*Math.PI/180))
      L.rectangle([[z.low,state.center[1]-dx],[z.high,state.center[1]+dx]],{color:'#53785e',weight:1,fillOpacity:.15})
        .bindTooltip(escape(z.title)).on('click',()=>state.onZone(z)).addTo(lines)
    }
    const shown=displayedRoute()
    by('gd-plan-key').textContent=state.itinerary&&!state.compare?'Маршрут визитов':'Дорога по плану'
    if(mode!=='gps'){
      for(const leg of [shown?.startLeg,...(shown?.legs||[])].filter(l=>l?.line?.length))L.polyline(leg.line,{pane:'savedRoads',color:'#4975b4',weight:mode==='both'?8:5,opacity:.76,interactive:false}).addTo(lines)
      if(state.compare)for(const leg of [state.order?.startLeg,...(state.order?.legs||[])].filter(l=>l?.line?.length))L.polyline(leg.line,{pane:'savedRoads',color:'#633e98',weight:3,dashArray:'8 7',interactive:false}).addTo(lines)
    }
    if(showOutlets)for(const leg of state.detour||[])L.polyline(leg.line,{pane:'outsidePlan',color:'#8a4c88',weight:4,dashArray:'5 6',interactive:false}).addTo(lines)
    by('gd-rec-key').hidden=!state.compare||mode==='gps'
  }
  function drawDifference(){
    diff.clearLayers()
    if(!showGaps||mode!=='both')return
    for(const row of comparison||[]){
      L.polyline(row.points,{pane:'outsidePlan',color:'#b35715',weight:4,dashArray:'3 6',interactive:false}).addTo(diff)
    }
  }
  function updateComparison(){
    if(lastBase===state.base&&lastTrace===observed)return
    lastBase=state.base;lastTrace=observed
    drawMileage()
    comparison=state.base?.partial||state.rows?.some(r=>!r.xy)?null:crmDayTrace.deviations(observed,state.base?.legs)
    by('gd-deviations').hidden=comparison==null||!observed.points.length||!!state.base?.partial
    by('gd-diff-status').textContent=comparison==null?'':!observed.runs.some(run=>run.length>1&&run.at(-1)[2]-run[0][2]>=45)?'Недостаточно непрерывных отметок GPS для сравнения.':
      comparison.length?'В стороне от плана · '+comparison.length:'На доступных отрезках расхождений по критерию не найдено.'
    by('gd-diff-list').replaceChildren()
    for(const row of comparison||[]){
      const b=document.createElement('button');b.type='button';b.className='gc-interval'
      b.textContent=time(row.start)+' – '+time(row.end)+' · от '+Math.floor(row.peak/10)*10+' м'
      b.onclick=()=>{mode='both';showGaps=true;pinned=true;redraw();fit(row.points);showFix(observed.points.indexOf(row.points[0]))}
      by('gd-diff-list').append(b)
    }
    drawDifference()
  }
  function redraw(){
    for(const b of controls.querySelectorAll('[data-layer]'))b.setAttribute('aria-pressed',String(b.dataset.layer===mode))
    by('gd-outlet-toggle').setAttribute('aria-pressed',String(showOutlets))
    by('gd-diff-toggle').checked=showGaps;by('gd-playback').hidden=mode==='plan'||!observed.points.length
    drawPlan(currentRows,planClick);drawLines();drawActual();drawDirections();drawDifference();drawOutlets()
  }
  controls.onclick=e=>{
    const b=e.target.closest('button');if(!b)return
    if(b.dataset.layer){mode=b.dataset.layer;redraw()}
    if(b.id==='gd-outlet-toggle'){showOutlets=!showOutlets;redraw()}
    if(b.dataset.step)showFix(Math.max(0,Math.min(observed.points.length-1,+slider.value+Number(b.dataset.step))),true)
  }
  by('gd-diff-toggle').onchange=e=>{showGaps=e.target.checked;drawDifference()}
  slider.oninput=()=>showFix(+slider.value,true)
  view.on('moveend zoomend',()=>{drawPlan(currentRows,planClick);drawOutlets();drawDirections()})
  view.on('zoomend',()=>view.getContainer().setAttribute('aria-label','Карта рабочего дня · масштаб '+view.getZoom()))
  return {
    focus,fit,checkBasemap:yandex.check,
    setVisitOrder(rows){actualOrder=new Map(rows.map(x=>[String(x.p.route_plan_id),x.no]));drawPlan(currentRows,planClick)},
    update(a,clean){
      base.clearLayers();stops.clearLayers()
      const rows=a.scopedTrack||a.display_route_points||a.route_points||[]
      if(observed.points.at(-1)?.[2]===activeFix)activeFix=null
      observed=crmDayTrace.observations(rows)
      const first=observed.points[0],last=observed.points.at(-1),count=observed.points.length
      slider.max=Math.max(0,count-1);slider.disabled=count<2
      by('gd-track-range').textContent=count?time(first[2])+' – '+time(last[2])+' · '+count+' отм.'+(observed.breaks?' · разрывы '+observed.breaks:'')+(a.scopedTrack?.length>=6000?' · первые 6000 отметок':''):'За день ещё нет качественных отметок GPS'
      const live=a.workday_status==='active',age=count?Math.max(0,Math.floor((Date.now()/1000-last[2])/60)):0
      by('focusNow').textContent='Последняя позиция'
      by('focusNow').disabled=!count
      by('mapStatus').textContent=count?(live?(age>5?'Нет новых координат · '+age+' мин':'GPS обновляется'):'Запись GPS')+' · '+time(last[2]):'Нет надёжных координат GPS'
      by('mapStatus').classList.toggle('warn',!!(live&&(!count||age>5)))
      by('gd-track-range').textContent+=count&&observed.breaks?' · интервалы без записи: '+observed.runs.slice(1).map((run,i)=>time(observed.runs[i].at(-1)[2])+'–'+time(run[0][2])).slice(0,4).join(', '):''
      historyRows=(a.planned_points||[]).map((p,i)=>({id:p.route_plan_id,xy:coord(p.lat,p.lng),idx:p.sort_order||i+1,name:p.client_name,city:p.city,start:Date.parse(visitArrival(p))/1000,end:Date.parse(p.stop_end_at)/1000,note:visitPresentation(p,a).title}))
      if(!state.rows?.length)drawPlan(historyRows)
      if(!pinned){
        const pts=extent()
        if(pts.length){fit(pts);pinned=true}else if(!view._loaded)view.setView([53.70,27.8],7)
      }
      for(const v of a.offplan_visits||[]){const xy=coord(v.lat,v.lng);pin(xy,'gd-report','○',v.client_name||'Вне плана',base,()=>focus(xy,v.client_name,'Отчёт вне плана · '+tm(v.created_at)))}
      for(const s of a.physical_stops||[]){const xy=coord(s.lat,s.lng);pin(xy,'gd-stop','·','Остановка '+s.seq,stops,()=>focus(xy,'Остановка '+s.seq,tm(s.start_at)+'–'+tm(s.end_at)))}
      locationLine();redraw();updateComparison()
    },
    advice(next){
      state=next
      const numbered=next.itinerary&&!next.compare?next.order.order.map((k,i)=>({...next.rows[k],originalNo:next.rows[k].idx,idx:i+1})):next.rows
      drawPlan(numbered?.length?numbered:historyRows,next.onPlan)
      if(next.itinerary&&!framedItinerary&&plan.length){
        framedItinerary=true;fit([...extent(),...(displayedRoute()?.legs||[]).flatMap(l=>l.line)]);pinned=true
      }
      if(!pinned&&plan.length){fit(extent());pinned=true}
      locationLine();drawLines();drawOutlets();updateComparison()
    },
    select(p,pan=true){selectedRef=p?.ref||null;if(p&&pan)focus(p.xy,p.name,p.label||p.fact?.state);drawOutlets()},
    here(){const p=observed.points.at(-1);if(p){if(mode==='plan'){mode='both';redraw()}showFix(observed.points.length-1);focus(p,'Последняя отметка GPS',time(p[2]))}},
    showPlan(){fit([...plan,...(displayedRoute()?.startLeg?.line||[])])},showRoute(){fit(extent())},
    toggle(){showStops=!showStops;if(showStops)stops.addTo(view);else stops.remove();return showStops},
    clearAdvice(){state={};selectedRef=null;lines.clearLayers();outlets.clearLayers();drawPlan(historyRows);updateComparison()},
    destroy(){observer?.disconnect();controls.onclick=slider.oninput=by('gd-diff-toggle').onchange=null;reports.open=false;by('gd-diff-list').replaceChildren();yandex.destroy();stopStreets();view.remove()}
  }
}
window.crmLocalDayMap={create}
})()
