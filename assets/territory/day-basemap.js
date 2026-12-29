/* Named Belarus basemap. Geographic labels live above road strokes and below CRM pins. */
(function(){
'use strict'
const merc=y=>Math.log(Math.tan(Math.PI/4+y*Math.PI/360))
function create(map){
  const worker=new Worker('./territory/street-tiles.js?v=4'),pending=new Map()
  const labelPane=map.createPane('cartoNames')
  labelPane.style.zIndex=430;labelPane.style.pointerEvents='none'
  const labels=L.layerGroup().addTo(map),grid=L.gridLayer({keepBuffer:1,updateWhenIdle:true,maxNativeZoom:18})
  let serial=0,labelId,queued,redraw,lastLabels
  function askNames(){
    if(!map._loaded)return
    const box=map.getBounds()
    labelId=++serial
    worker.postMessage({id:labelId,names:true,zoom:map.getZoom(),west:box.getWest(),east:box.getEast(),north:box.getNorth(),south:box.getSouth()})
  }
  function queueNames(){cancelAnimationFrame(queued);queued=requestAnimationFrame(askNames)}
  const canvas=document.createElement('canvas'),measure=canvas.getContext('2d')
  function drawNames(result){
    const frame=map.getContainer().getBoundingClientRect()
    const used=Array.from(map.getContainer().querySelectorAll('.gd-pin'),pin=>{
      const r=pin.getBoundingClientRect()
      return [r.left-frame.left-2,r.top-frame.top-2,r.right-frame.left+2,r.bottom-frame.top+2]
    })
    const occupied=used.length,placed=new Map(),size=map.getSize(),zoom=map.getZoom()
    labels.clearLayers()
    document.getElementById('gd-area').textContent=result.nearby?'Ориентир на карте · '+result.nearby:'Беларусь'
    function add(row,place){
      const [x,y,text,z]=row,xy=[y/1e5,x/1e5],pt=map.latLngToContainerPoint(xy)
      const kind=place?(z<=9?'city':'place'):row[5]==='s'?'shield':row[5]==='r'?'water':'street'
      const fontSize=kind==='city'?16:place?13:12
      const angle=place||kind==='shield'?0:Math.min(52,Math.max(-52,row[4]))
      const rad=Math.abs(angle*Math.PI/180),pad=place?9:4
      measure.font=(place?'650 ':'500 ')+fontSize+'px system-ui'
      const width=measure.measureText(text).width+2*pad,height=fontSize+5
      const rx=(width*Math.cos(rad)+height*Math.sin(rad))/2,ry=(width*Math.sin(rad)+height*Math.cos(rad))/2
      const repeat=placed.get(text)
      if(repeat?.some(p=>p.distanceTo(pt)<(place?210:320)))return
      // Place names may shift above/below their anchor to leave the centre free for map pins.
      const offsets=place?[[0,-19],[0,19],[0,-37],[0,37],[-35,-26],[35,-26],[-40,22],[40,22]]:[[0,0]]
      for(const [dx,dy] of offsets){
        const ax=pt.x+dx,ay=pt.y+dy,b=[ax-rx,ay-ry,ax+rx,ay+ry]
        if(b[0]<2||b[1]<2||b[2]>size.x-2||b[3]>size.y-2||used.some(c=>b[0]<c[2]&&b[2]>c[0]&&b[1]<c[3]&&b[3]>c[1]))continue
        const caption=document.createElement('span')
        caption.className='gc-label gc-'+kind;caption.textContent=text
        caption.style.transform='translate(-50%, -50%) translate('+dx+'px,'+dy+'px) rotate('+angle+'deg)'
        const icon=L.divIcon({className:'gc-anchor',html:caption,iconSize:[0,0],iconAnchor:[0,0]})
        L.marker(xy,{icon,pane:'cartoNames',interactive:false,keyboard:false}).addTo(labels)
        used.push(b);if(!repeat)placed.set(text,[pt]);else repeat.push(pt)
        return
      }
    }
    for(const place of result.places)if(used.length-occupied<100)add(place,true)
    for(const name of result.names)if(used.length-occupied<(zoom<14?85:150))add(name,false)
  }
  grid.createTile=(tile,done)=>{
    const node=document.createElement('canvas'),id=++serial,ratio=Math.min(2,window.devicePixelRatio||1)
    node.width=node.height=256*ratio
    const a=map.unproject([tile.x*256,tile.y*256],tile.z),b=map.unproject([(tile.x+1)*256,(tile.y+1)*256],tile.z)
    const area={west:a.lng,east:b.lng,north:a.lat,south:b.lat}
    node.dataset.tileId=id;pending.set(id,{node,done,area,ratio})
    worker.postMessage({id,zoom:tile.z,...area})
    return node
  }
  grid.on('tileunload',e=>pending.delete(Number(e.tile.dataset.tileId)))
  const unavailable=()=>{const s=document.getElementById('streetStatus');if(s)s.textContent='Не удалось загрузить часть карты. Обновите карточку при восстановлении связи.'}
  worker.onmessage=({data})=>{
    if(data.id===labelId){if(data.labels){lastLabels=data.labels;drawNames(lastLabels)}else unavailable();return}
    const item=pending.get(data.id)
    if(!item)return
    pending.delete(data.id)
    const {node,done,area,ratio}=item
    if(data.error){done(Error('Карта недоступна'),node);return}
    const ctx=node.getContext('2d'),v=data.edges,top=merc(area.north)
    const dy=256/(top-merc(area.south)),dx=256/(area.east-area.west)
    const X=x=>(x-area.west)*dx,Y=y=>(top-merc(y))*dy
    ctx.scale(ratio,ratio);ctx.lineJoin='round';ctx.lineCap='round'
    ctx.fillStyle='#f2f1e9';ctx.fillRect(0,0,256,256)
    const styles={p:['#d4e5cb'],w:['#aed5e8'],b:['#ded9ce','#cfc8ba',.8],r:[null,'#9cc9df',2.2],
      t:[null,'#b4aaa1',1.2],m:[null,'#e1c999',1.5],h:[null,'#e9b869',2.6]}
    for(const [kind,[fill,stroke,weight]] of Object.entries(styles)){
      ctx.beginPath()
      for(const [type,flat] of data.paths){
        if(type!==kind)continue
        ctx.moveTo(X(flat[0]/1e5),Y(flat[1]/1e5))
        for(let i=2;i<flat.length;i+=2)ctx.lineTo(X(flat[i]/1e5),Y(flat[i+1]/1e5))
        if(fill)ctx.closePath()
      }
      if(fill){ctx.fillStyle=fill;ctx.fill()}
      if(stroke){ctx.setLineDash(kind==='t'?[4,3]:[]);ctx.lineWidth=weight;ctx.strokeStyle=stroke;ctx.stroke()}
    }
    ctx.setLineDash([])
    for(const major of [false,true]){
      ctx.beginPath()
      for(let i=0;i<v.length;i+=5){
        if((v[i+4]>=30)!==major)continue
        ctx.moveTo(X(v[i]),Y(v[i+1]));ctx.lineTo(X(v[i+2]),Y(v[i+3]))
      }
      ctx.lineWidth=major?5.8:3.6;ctx.strokeStyle=major?'#d4bb91':'#d7d4cb';ctx.stroke()
      ctx.lineWidth=major?4:2.4;ctx.strokeStyle=major?'#ffe9b7':'#ffffff';ctx.stroke()
    }
    done(null,node)
  }
  worker.onerror=()=>{unavailable();for(const {node,done} of pending.values())done(Error('Карта недоступна'),node);pending.clear()}
  grid.on('tileerror',unavailable).addTo(map)
  const pinsChanged=()=>{cancelAnimationFrame(redraw);if(lastLabels)redraw=requestAnimationFrame(()=>drawNames(lastLabels))}
  map.on('load moveend zoomend resize',queueNames).on('daypinschange',pinsChanged)
  return ()=>{cancelAnimationFrame(queued);cancelAnimationFrame(redraw);map.off('daypinschange',pinsChanged);map.off('load moveend zoomend resize',queueNames);grid.remove();labels.remove();worker.terminate();pending.clear()}
}
window.crmDayBasemap={create}
})()
