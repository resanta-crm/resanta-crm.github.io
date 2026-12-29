/* Optional commercial Tiles entitlement. Only a public XYZ tile grid reaches Yandex. */
(function(){
'use strict'
function mount(map,key,onDrawn,onFailure){
  const node=map.getContainer()
  const pane=map.getPane('yandexTiles')||map.createPane('yandexTiles')
  pane.style.zIndex=205
  pane.style.pointerEvents='none'
  const url='https://tiles.api-maps.yandex.ru/v1/tiles/?lang=ru_RU&l=map&projection=wgs84_mercator'+
    '&scale='+(window.devicePixelRatio>1?2:1)+'&x={x}&y={y}&z={z}&apikey='+encodeURIComponent(key)
  const layer=L.tileLayer(url,{pane:'yandexTiles',minZoom:7,maxZoom:19,noWrap:true,
    keepBuffer:1,updateWhenIdle:true,updateWhenZooming:false,referrerPolicy:'origin',opacity:0})
  const credit=L.control({position:'bottomright'})
  function link(label,url){
    const a=document.createElement('a')
    a.href=url;a.textContent=label;a.target='_blank';a.rel='noopener noreferrer';a.referrerPolicy='no-referrer'
    return a
  }
  credit.onAdd=()=>{
    const box=L.DomUtil.create('div','gy-credits')
    const logo=link('','https://yandex.ru/maps/')
    const img=document.createElement('img')
    img.src='./territory/yandex-tiles-logo.svg';img.alt='Яндекс';img.width=88;img.height=48;logo.append(img)
    box.append(link('Открыть в Картах','https://yandex.ru/maps/'),logo)
    L.DomEvent.disableClickPropagation(box);L.DomEvent.disableScrollPropagation(box)
    return box
  }
  let visible=false,disposed=false,loaded=0,timer
  function fail(){if(!disposed)onFailure()}
  layer.on('loading',()=>{clearTimeout(timer);timer=setTimeout(fail,15000)})
  layer.on('tileload',()=>{loaded++})
  layer.on('tileerror',fail)
  layer.on('load',()=>{
    if(disposed||!loaded)return
    clearTimeout(timer)
    if(visible)return
    visible=true;layer.setOpacity(1);credit.addTo(map)
    node.classList.add('gy-tiles-visible');onDrawn()
  })
  layer.addTo(map)
  return ()=>{
    disposed=true;clearTimeout(timer);layer.off();layer.remove()
    if(visible)credit.remove()
    node.classList.remove('gy-tiles-visible')
  }
}
window.crmYandexTiles={mount}
})()
