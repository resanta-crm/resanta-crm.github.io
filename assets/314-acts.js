(function(w,d){
'use strict';
const base=new URL('.',d.currentScript.src);
const assets=new Map();
function asset(file){
  if(!assets.has(file)){
    const style=file.endsWith('.css');
    const el=d.createElement(style?'link':'script');
    const url=new URL(file+'?v=vt-direct8',base).href;
    if(style){el.rel='stylesheet';el.href=url}else el.src=url;
    assets.set(file,new Promise((resolve,reject)=>{
      el.onload=resolve;
      el.onerror=()=>{assets.delete(file);el.remove();reject(Error('Не удалось загрузить акты сверки'))};
      d.head.append(el);
    }));
  }
  return assets.get(file);
}
w.vtPanelAssets=asset;
const nav=d.createElement('button');
nav.id='nav-acts';
nav.type='button';
nav.className='nav-item';
nav.innerHTML='<span class="icon">▤</span> Акты сверки';
const actor = () => {try{return currentUser?.id && currentUser.id===currentProfile?.id ? currentUser.id : ''}catch{return ''}};

let owner='', clientSeq=0, epoch=0;
const allowed=()=>owner && actor()===owner && nav.isConnected;
async function rpc(action,payload={}){
  const before=actor();
  if(!before)throw Error('Сначала войдите в CRM');
  const {error,data:response}=await db.rpc('crm_vt_acts_v1',{action,payload});
  if(before!==actor())throw Error('Сеанс изменился');
  if(error)throw Error(error.message);
  return response;
}

function manager(){
  try{
    if(managerFilter==='mine')return currentProfile.name;
    return managerFilter==='all'?'':managerFilter;
  }catch{return ''}
}
async function start(id,ids,rep=''){
  if(!allowed())return;
  const ticket=epoch;
  try{
    await Promise.all([asset('314-acts.css'),asset('317-acts-panel.js')]);
    if(ticket!==epoch || !allowed())return;
    if(id && d.getElementById('modal-client')?.classList.contains('open'))w.closeModal?.('modal-client');
    w.goPage('acts','Акты сверки');
    if(d.getElementById('app')?.dataset.activePage==='acts')return w.vtPanel.open(id,ids,rep);
  }catch(e){if(ticket===epoch)w.alert('Не удалось открыть акты сверки. Повторите попытку.')}
}
nav.onclick=()=>start(null,null,d.getElementById('app')?.dataset.activePage==='clients'?manager():'');
async function auth(){
  const id=actor();
  if(id===owner)return;
  owner=id; ++clientSeq; const ticket=++epoch;
  w.vtPanel?.reset();nav.remove();d.getElementById('vt-card')?.remove();
  if(!id)return;
  try{
    const a=await rpc('access');
    if(a?.id!==id||actor()!==id||ticket!==epoch)return;
    const sales=d.getElementById('nav-sales');
    (sales||d.getElementById('nav-clients'))?.after(nav);
  }catch(e){
    if(ticket===epoch && /network|fetch|timeout/i.test(e.message))owner='';
  }
}
function check(){
  if(actor()!==owner)auth().catch(()=>{});
}
function ready(){
  if(w.requestIdleCallback)w.requestIdleCallback(check,{timeout:3500});
  else setTimeout(check,600);
  setInterval(check,4000);
}
if(d.readyState==='complete')ready();
else w.addEventListener('load',ready,{once:true});
const original=w.openClient;
if(typeof original==='function')w.openClient=async function(id){
  const run=++clientSeq, user=actor();
  const result=await original.apply(this,arguments);
  if(run===clientSeq && user===actor() && allowed() && nav.isConnected){
    const head=d.querySelector('#modal-client-content .modal-head');
    if(head){
      d.getElementById('vt-card')?.remove();
      const b=d.createElement('button');
      b.id='vt-card';b.className='btn-secondary';b.type='button';b.textContent='Акты сверки';
      b.onclick=()=>{w.closeModal?.('modal-client');start(id)};head.after(b);
    }
  }
  return result;
};
function chatLinks(){
  for(const body of d.querySelectorAll('.c126-bubble > div:not([data-recon])')){
    body.dataset.recon='1';
    const match=body.textContent.match(/^(Акты сверки · .*) \[act:([a-f0-9,-]+)\]$/);
    if(!match)continue;
    const ids=match[2].split(',').filter(id=>/^[\da-f-]{36}$/.test(id));
    body.textContent=match[1];
    const b=d.createElement('button');b.type='button';b.textContent=ids.length===1?'Открыть карточку':'Открыть акты';
    b.onclick=()=>ids.length===1?start(ids[0]):start(null,ids);
    body.append(' ',b);
  }
}
const chat=d.getElementById('c126-messages');
if(chat){new MutationObserver(chatLinks).observe(chat,{childList:true});chatLinks()}

})(window,document);
