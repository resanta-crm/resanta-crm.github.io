/* Isolated official Maps SDK. This page has no CRM session, overlay data or geolocation. */
(function(){
'use strict'
const origin=new URL(location.href).origin,nonce=location.hash.slice(1)
let api,map,started=false,latest,applied,acknowledged,loadStatus
const send=(kind,seq)=>parent.postMessage({kind,seq,nonce},origin)
function drawn(){
  if(!map||!applied||applied!==latest||acknowledged===latest.seq)return
  const collection=map.layers.get(0)
  const baseLayer=collection?.get?.(0)||collection
  const tiles=baseLayer?.getTileStatus?.()||loadStatus
  if(tiles?.totalTileNumber>0&&tiles.readyTileNumber===tiles.totalTileNumber){
    acknowledged=latest.seq;send('drawn',latest.seq)
  }
}
function position(camera){
  if(!map)return
  applied=null
  const projection=map.options.get('projection')||api.projection.wgs84Mercator
  const centre=projection.fromGlobalPixels([camera.x,camera.y],camera.z)
  map.container.fitToViewport()
  Promise.resolve(map.setCenter(centre,camera.z,{duration:0})).then(()=>{
    if(latest===camera){applied=camera;requestAnimationFrame(drawn)}
  },()=>{if(latest===camera)send('failure')})
}
function initialize(){
  if(!api||!latest||map)return
  try{
    const centre=api.projection.wgs84Mercator.fromGlobalPixels([latest.x,latest.y],latest.z)
    map=new api.Map('base',{center:centre,zoom:latest.z,controls:[],behaviors:[]},
      {suppressMapOpenBlock:false,suppressObsoleteBrowserNotifier:true,autoFitToViewport:'always'})
    map.layers.events.add('tileloadchange',event=>{
      loadStatus={totalTileNumber:event.get('totalTileNumber'),readyTileNumber:event.get('readyTileNumber')}
      drawn()
    })
    position(latest)
  }catch{send('failure')}
}
addEventListener('message',e=>{
  if(e.source!==parent||e.origin!==origin||e.data?.nonce!==nonce)return
  const msg=e.data
  if(msg.kind==='camera'){
    if(!Number.isInteger(msg.z)||msg.z<7||msg.z>19||!Number.isInteger(msg.x)||!Number.isInteger(msg.y)||msg.x%32||msg.y%32||!Number.isInteger(msg.seq))return
    if(latest&&msg.seq<=latest.seq)return
    latest=msg
    if(map)position(msg);else initialize()
    return
  }
  if(msg.kind!=='init'||started||typeof msg.key!=='string'||!msg.key||msg.key.length>250)return
  started=true
  const sdk=document.createElement('script');sdk.referrerPolicy='origin'
  sdk.src='https://enterprise.api-maps.yandex.ru/2.1/?lang=ru_RU&apikey='+encodeURIComponent(msg.key)
  sdk.onerror=()=>send('failure')
  sdk.onload=()=>{
    if(!window.ymaps?.ready){send('failure');return}
    window.ymaps.ready(()=>{api=window.ymaps;initialize()},()=>send('failure'))
  }
  document.head.append(sdk)
})
send('ready')
})()
