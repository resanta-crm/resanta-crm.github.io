/* Opaque-origin frame. Only the licensed JS key and a quantised public map viewport enter here. */
(function(){
'use strict'
const origin=new URL(location.href).origin,nonce=location.hash.slice(1)
let api,map,start=false,last
const send=(kind,seq)=>parent.postMessage({kind,seq,nonce},origin)
function position(camera){
  if(!map)return
  const proj=map.options.get('projection')||api.projection.wgs84Mercator
  const centre=proj.fromGlobalPixels([camera.x,camera.y],camera.z)
  map.container.fitToViewport()
  Promise.resolve(map.setCenter(centre,camera.z,{duration:0})).then(()=>{if(last===camera)send('drawn',camera.seq)},()=>send('failure'))
}
addEventListener('message',e=>{
  if(e.source!==parent||e.origin!==origin||e.data?.nonce!==nonce)return
  const msg=e.data
  if(msg.kind==='camera'){
    if(!Number.isInteger(msg.z)||msg.z<7||msg.z>19||!Number.isInteger(msg.x)||!Number.isInteger(msg.y)||msg.x%32||msg.y%32||!Number.isInteger(msg.seq))return
    last=msg;position(msg);return
  }
  if(msg.kind!=='init'||start||typeof msg.key!=='string'||msg.key.length>250)return
  start=true
  const sdk=document.createElement('script');sdk.referrerPolicy='origin'
  sdk.src='https://api-maps.yandex.ru/2.1/?lang=ru_RU&apikey='+encodeURIComponent(msg.key)
  sdk.onerror=()=>send('failure')
  sdk.onload=()=>window.ymaps?.ready(()=>{
    try{
      api=window.ymaps
      map=new api.Map('base',{center:[53.9,27.56],zoom:7,controls:[],behaviors:[]},{suppressMapOpenBlock:false,autoFitToViewport:'always'})
      if(last)position(last)
    }catch{send('failure')}
  })
  document.head.append(sdk)
})
send('ready')
})()
