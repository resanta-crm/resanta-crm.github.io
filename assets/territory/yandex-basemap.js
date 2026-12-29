(function(){
'use strict'
function create(map){
  const node=map.getContainer(),wrap=document.createElement('div'),frame=document.createElement('iframe')
  const nonce=crypto.randomUUID()
  let sequence=0,ready=false,alive=true,credential=null,timer,settling=false
  wrap.className='gy-wrap';node.before(wrap);wrap.append(node)
  frame.title='Подложка Яндекс Карт';frame.sandbox='allow-scripts allow-popups allow-popups-to-escape-sandbox';frame.referrerPolicy='origin'
  function show(local){wrap.classList.toggle('gy-visible',!local);document.getElementById('gd-provider').textContent=local?'OpenStreetMap':'Яндекс Карты'}
  function stop(){
    clearTimeout(timer);show(true);frame.remove();credential=null;ready=false
  }
  function camera(){
    if(!alive||!ready||!map._loaded||settling)return
    const z=map.getZoom(),centre=map.project(map.getCenter(),z)
    const x=Math.round(centre.x/32)*32,y=Math.round(centre.y/32)*32
    // Both map engines use the ellipsoidal Mercator and the same public pixel-grid centre.
    // No address, client, manager, home, route, timestamp or observed fix enters the SDK.
    if(Math.abs(x-centre.x)>.6||Math.abs(y-centre.y)>.6){
      settling=true;map.setView(map.unproject([x,y],z),z,{animate:false});settling=false
    }
    const seq=++sequence
    frame.contentWindow?.postMessage({kind:'camera',nonce,seq,x,y,z},'*')
    clearTimeout(timer);timer=setTimeout(stop,12000)
  }
  function startMove(){if(ready)show(true)}
  function message(e){
    if(!alive||e.source!==frame.contentWindow||e.origin!=='null'||e.data?.nonce!==nonce)return
    if(e.data.kind==='ready'&&credential){
      frame.contentWindow.postMessage({kind:'init',nonce,key:credential},'*');credential=null;ready=true;camera()
    }else if(e.data.kind==='drawn'&&e.data.seq===sequence){
      clearTimeout(timer);show(false)
    }else if(e.data.kind==='failure')stop()
  }
  window.addEventListener('message',message)
  map.on('movestart zoomstart',startMove).on('moveend zoomend resize',camera)
  return {
    activate(key){
      if(!alive||!key||frame.isConnected)return
      credential=key;frame.src='./territory/yandex-base.html#'+nonce;wrap.prepend(frame);timer=setTimeout(stop,15000)
    },
    destroy(){
      alive=false;stop();window.removeEventListener('message',message)
      map.off('movestart zoomstart',startMove).off('moveend zoomend resize',camera)
      wrap.before(node);wrap.remove()
    }
  }
}
window.crmYandexBase={create}
})()
