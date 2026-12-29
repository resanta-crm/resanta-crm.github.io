/* Only a public map viewport enters the SDK frame. All CRM geometry stays in Leaflet. */
(function(){
'use strict'
function create(map){
  const node=map.getContainer(),wrap=document.createElement('div')
  const label=document.getElementById('gd-provider'),note=document.getElementById('gd-provider-note')
  let frame=null,nonce='',credential=null,ready=false,alive=true,settling=false,pending=false
  let inMotion=false,drawnSeq=0,revision=null,seq=0,request=0,lease=0,lastCheck=0,expiryTimer,drawTimer,animation,lastCamera=''
  let readCurrent=null,recheckTimer,stopTiles=null,activeKey=null
  wrap.className='gy-wrap';node.before(wrap);wrap.append(node)
  function status(provider,detail=''){label.textContent=provider;note.textContent=detail}
  function release(){
    clearTimeout(drawTimer);clearTimeout(expiryTimer);clearTimeout(recheckTimer);cancelAnimationFrame(animation)
    if(stopTiles){stopTiles();stopTiles=null}
    frame?.remove();frame=null;credential=null;activeKey=null;ready=false;lease=0;lastCamera='';revision=null
    wrap.classList.remove('gy-visible','gy-moving')
  }
  function fallback(detail){
    release()
    status('Резервная карта · OpenStreetMap',detail)
  }
  function timeout(){clearTimeout(drawTimer);drawTimer=setTimeout(()=>fallback('Яндекс Карты не ответили. Подключение можно повторить кнопкой «Обновить сейчас».'),15000)}
  function sendCamera(final){
    if(!alive||!ready||!map._loaded||settling)return
    if(Date.now()>=lease){fallback('Срок подключения Яндекс Карт истёк.');return}
    const z=map.getZoom(),centre=map.project(map.getCenter(),z)
    const x=Math.round(centre.x/32)*32,y=Math.round(centre.y/32)*32
    if(final&&(Math.abs(x-centre.x)>.6||Math.abs(y-centre.y)>.6)){
      settling=true
      try{map.setView(map.unproject([x,y],z),z,{animate:false})}finally{settling=false}
    }
    const size=map.getSize(),key=[x,y,z,size.x,size.y,final].join('/')
    if(key===lastCamera){if(final&&drawnSeq===seq)wrap.classList.remove('gy-moving');return}
    lastCamera=key
    frame.contentWindow.postMessage({kind:'camera',nonce,seq:++seq,x,y,z},'*')
    timeout()
  }
  function startMove(){if(ready&&!settling){inMotion=true;wrap.classList.add('gy-moving')}}
  function moving(){
    if(!ready||settling)return
    wrap.classList.add('gy-moving')
    cancelAnimationFrame(animation);animation=requestAnimationFrame(()=>sendCamera(false))
  }
  function settled(){
    if(!ready||settling)return
    inMotion=false;cancelAnimationFrame(animation);sendCamera(true)
  }
  function message(e){
    if(!alive||!frame||e.source!==frame.contentWindow||e.origin!=='null'||e.data?.nonce!==nonce)return
    if(e.data.kind==='ready'&&credential){
      frame.contentWindow.postMessage({kind:'init',nonce,key:credential},'*')
      credential=null;ready=true;settled()
    }else if(e.data.kind==='drawn'&&e.data.seq===seq&&ready){
      drawnSeq=seq;clearTimeout(drawTimer);wrap.classList.add('gy-visible')
      if(!inMotion&&lastCamera.endsWith('/true'))wrap.classList.remove('gy-moving')
      status('Яндекс Карты')
    }else if(e.data.kind==='failure'){
      fallback('Не удалось загрузить Яндекс Карты. Повторите кнопкой «Обновить сейчас».')
    }
  }
  function activate(product,key,until,version){
    if((frame||stopTiles)&&(revision!==version||activeKey!==key))release()
    revision=version;activeKey=key
    lease=until
    clearTimeout(recheckTimer)
    recheckTimer=setTimeout(()=>{if(!document.hidden&&readCurrent)void check(readCurrent,true)},Math.max(1,Math.min(300000,until-Date.now())))
    clearTimeout(expiryTimer);expiryTimer=setTimeout(()=>fallback('Срок подключения Яндекс Карт истёк.'),Math.min(2147483647,until-Date.now()))
    if(frame||stopTiles)return
    status('Подключаем Яндекс Карты')
    if(product==='tiles'){
      stopTiles=crmYandexTiles.mount(map,key,()=>status('Яндекс Карты'),()=>
        fallback('Не удалось загрузить Яндекс Карты. Повторите кнопкой «Обновить сейчас».'))
      return
    }
    credential=key;nonce=crypto.randomUUID();frame=document.createElement('iframe')
    frame.title='Подложка Яндекс Карт'
    frame.setAttribute('sandbox','allow-scripts allow-popups allow-popups-to-escape-sandbox')
    frame.setAttribute('allow',"geolocation 'none'; camera 'none'; microphone 'none'")
    frame.referrerPolicy='origin';frame.src='./territory/yandex-base.html?v=2#'+nonce
    wrap.prepend(frame);timeout()
  }
  async function check(read,force=false){
    readCurrent=read
    if(!alive||pending&&!force||!force&&Date.now()-lastCheck<300000)return
    const id=++request;lastCheck=Date.now();pending=true
    try{
      const data=await read()
      if(!alive||id!==request)return
      if(!data){fallback('Для закрытого GPS-контроля требуется коммерческое подключение Яндекс Карт.');return}
      const until=Date.parse(data.until)
      if(!['javascript','tiles'].includes(data.product)||typeof data.key!=='string'||!data.key||!data.revision||
        !Number.isFinite(until)||until<=Date.now())throw Error('map service unavailable')
      activate(data.product,data.key,until,data.product+'/'+data.revision)
    }catch{
      if(alive&&id===request)fallback('Не удалось проверить подключение Яндекс Карт. Повторите кнопкой «Обновить сейчас».')
    }finally{if(id===request)pending=false}
  }
  function resume(){if(!document.hidden&&readCurrent)void check(readCurrent)}
  document.addEventListener('visibilitychange',resume)
  window.addEventListener('message',message)
  map.on('movestart zoomstart',startMove).on('move zoom',moving).on('moveend zoomend resize',settled)
  return {check,destroy(){
    alive=false;request++;readCurrent=null;release();document.removeEventListener('visibilitychange',resume);window.removeEventListener('message',message)
    map.off('movestart zoomstart',startMove).off('move zoom',moving).off('moveend zoomend resize',settled);wrap.before(node);wrap.remove()
  }}
}
window.crmYandexBase={create}
})()
