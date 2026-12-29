/* Complete role-aware mobile navigation and disposable in-app GPS viewer. */
(function(w){
'use strict';
if(w.crmMobileNavigationV1)return;
let menu=null,viewer=null,frame=null,previousFocus=null;
let menuGroup='';
function closeMenu(){if(menu){menu.remove();menu=null;}previousFocus?.focus?.();}
function drawMenu(){
 if(!menu)return;
 const grid=menu.querySelector('.crm-mobile-menu-grid');
 const inbox=w.crmActionCounts;
 const entries=inbox?.rows()||[...document.querySelectorAll('.sidebar .nav-item')]
  .filter(source=>!source.hidden&&!source.disabled&&getComputedStyle(source).display!=='none')
  .map(source=>({source,id:source.id.replace(/^nav-/,''),label:source.textContent.trim()}));
 const focused=document.activeElement?.dataset.mobileKey;
 const groups=inbox?new Map(inbox.groups):new Map();
 const listed=new Set([...groups.values()].flat());
 groups.set('Прямые входы',entries.filter(row=>!listed.has(row.id)).map(row=>row.id));
 const fragment=document.createDocumentFragment();
 function openLink({source,id,label}){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.dataset.mobileKey=id;
  b.className=source.classList.contains('active')?'selected':'';
  const count=inbox?.countFor(id);
  if(count==null){
   const old=source.querySelector('.alert-dot');
   if(old&&getComputedStyle(old).display!=='none'&&/^\d+$/.test(old.textContent.trim()))b.append(inbox?.badge(Number(old.textContent))||document.createTextNode(' '+old.textContent));
  }
  const unread=source.querySelector('#c128-nav-count:not([hidden])');
  if(unread?.textContent.trim()){
   const copy=unread.cloneNode(true);copy.removeAttribute('id');b.append(copy);
  }
  b.onclick=()=>{closeMenu();source.click();};
  if(!count)return b;
  const item=document.createElement('div');
  item.className='crma-nav-row';
  const badge=inbox.queueButton(id,count,label,()=>{
   if(!inbox.countFor(id))return;
   closeMenu();
   inbox.openSection(id,previousFocus);
  });
  badge.dataset.mobileKey='queue:'+id;
  item.append(b,badge);
  return item;
 }
 for(const [group,ids] of groups){
  const items=ids.map(id=>entries.find(row=>row.id===id)).filter(Boolean);
  if(!items.length)continue;
  if(!inbox){items.forEach(row=>fragment.append(openLink(row)));continue;}
  const block=document.createElement('div');block.className='crm-mobile-group';
  const b=document.createElement('button');b.type='button';b.textContent=group;b.dataset.mobileKey=group;
  const expanded=group===menuGroup;
  b.setAttribute('aria-expanded',String(expanded));
  const count=inbox.groupCount(ids);
  if(count)b.append(inbox.badge(count));
  b.onclick=()=>{menuGroup=expanded?'':group;drawMenu();};
  block.append(b);
  if(expanded){
   const links=document.createElement('div');links.className='crm-mobile-group-items';
   items.forEach(row=>links.append(openLink(row)));block.append(links);
  }
  fragment.append(block);
 }
 grid.replaceChildren(fragment);
 if(focused)[...grid.querySelectorAll('button')].find(button=>button.dataset.mobileKey===focused)?.focus({preventScroll:true});
}
function openMenu(){
 closeMenu();previousFocus=document.activeElement;
 menu=document.createElement('div');menu.className='crm-mobile-menu';menu.setAttribute('role','dialog');menu.setAttribute('aria-modal','true');menu.setAttribute('aria-label','Разделы CRM');
 menu.innerHTML='<section><header><b>Все разделы</b><button type="button" aria-label="Закрыть меню">✕</button></header><div class="crm-mobile-menu-grid"></div></section>';
 menu.querySelector('header button').onclick=closeMenu;
 menu.addEventListener('click',e=>{if(e.target===menu)closeMenu()});
 const active=document.getElementById('app')?.dataset.activePage;
 menuGroup=[...w.crmActionCounts?.groups||[]].find(([,ids])=>ids.includes(active))?.[0]||'';
 drawMenu();
 document.getElementById('app')?.append(menu);menu.querySelector('header button').focus();
}
function closeGps(){
 if(!viewer)return false;
 viewer.remove();viewer=null;frame=null;previousFocus?.focus?.();previousFocus=null;return true;
}
function openGpsUrl(href){
 const container=document.getElementById('app');
 const mobile=document.documentElement.classList.contains('native-app')||w.Capacitor?.isNativePlatform?.()||
   w.matchMedia('(max-width:768px), (display-mode:standalone)').matches||navigator.standalone||
   ((navigator.maxTouchPoints>0||w.matchMedia('(pointer:coarse)').matches)&&w.matchMedia('(max-width:1440px)').matches);
 if(!mobile||!container)return false;
 let url;
 try{url=new URL(href,document.baseURI)}catch{return false}
 const viewerPath=new URL('./assets/gps-viewer-v2360.html',document.baseURI);
 if(url.origin!==location.origin||url.pathname!==viewerPath.pathname||url.username||url.password)return false;
 closeGps();previousFocus=document.activeElement;
 viewer=document.createElement('section');viewer.className='crm-mobile-gps';viewer.setAttribute('role','dialog');viewer.setAttribute('aria-label','GPS-маршрут');viewer.setAttribute('aria-modal','true');
 const close=document.createElement('button');close.type='button';close.className='crm-mobile-gps-back';close.textContent='← В CRM';close.onclick=closeGps;
 frame=document.createElement('iframe');frame.title='Карта выбранного рабочего дня';frame.src=url.href;
 viewer.append(close,frame);container.append(viewer);close.focus();return true;
}
function openGps(id){
 if(!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(String(id)))return false;
 return openGpsUrl('./assets/gps-viewer-v2360.html?workday='+encodeURIComponent(id)+'&v=20261229-outlet-proof');
}
document.addEventListener('click',e=>{
 if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
 const a=e.target.closest?.('a[href]');
 if(a&&openGpsUrl(a.href))e.preventDefault();
});
w.addEventListener('message',e=>{if(e.origin===location.origin&&e.source===frame?.contentWindow&&e.data?.type==='resanta-gps-close')closeGps()});
w.addEventListener('popstate',e=>{
 if(!closeGps())return;
 e.stopImmediatePropagation();history.pushState({crm:true},'');
},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeMenu();closeGps()}});
function install(){
 const bar=document.querySelector('.bottom-nav');if(!bar||document.getElementById('bn-all-sections'))return;
 const b=document.createElement('button');b.type='button';b.id='bn-all-sections';b.className='bn-item';b.innerHTML='☰<span>Разделы</span>';b.onclick=openMenu;bar.prepend(b);
 const style=document.createElement('style');style.textContent=`
 #bn-all-sections{position:sticky;left:0;z-index:2;background:#fff;box-shadow:3px 0 9px #152e4820;color:#185fa5;font-weight:800}
 .crm-mobile-menu{position:fixed;inset:0;z-index:20000;background:#152e4870;display:flex;align-items:flex-end;padding:10px}
 .crm-mobile-menu>section{background:#f8fafc;width:100%;max-height:85dvh;overflow:auto;border-radius:18px;padding:16px 16px calc(16px + env(safe-area-inset-bottom));box-shadow:0 8px 32px #10243a40}
 .crm-mobile-menu header{display:flex;justify-content:space-between;align-items:center;font-size:19px;margin-bottom:16px}
 .crm-mobile-menu header button{border:0;background:#e8eef5;border-radius:12px;padding:10px 15px;font-size:18px}
 .crm-mobile-menu-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}
 .crm-mobile-menu-grid button{border:1px solid #dce4ed;background:#fff;border-radius:12px;padding:14px 10px;text-align:left;min-height:55px;font-size:13px;overflow-wrap:anywhere;color:#18334e}
 .crm-mobile-menu-grid button.selected{background:#e5f1ff;border-color:#185fa5;color:#185fa5;font-weight:800}
 .crm-mobile-menu-grid .crm-mobile-group{grid-column:1/-1}
 .crm-mobile-group button{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:44px}
 .crm-mobile-group button[aria-expanded=true]{background:var(--ab,#e5f1ff);color:var(--a,#185fa5)}
 .crm-mobile-group-items{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;padding:7px 0 0 10px}
 .crm-mobile-gps{position:fixed;inset:0;z-index:19000;background:#f8fafc;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}
 .crm-mobile-gps-back{border:0;border-bottom:1px solid #dce4ed;background:#fff;padding:14px;text-align:left;color:#185fa5;font-size:15px;font-weight:700}
 .crm-mobile-gps iframe{border:0;flex:1;width:100%;min-height:0}
 @media(min-width:769px){html:not(.native-app) #bn-all-sections{display:none!important}.crm-mobile-menu>section{max-width:700px;margin:auto}}
 `;document.head.append(style);
 w.crmActionCounts?.paint();
}
w.crmMobileGpsOpenV1=openGps;w.crmMobileGpsOpenUrlV1=openGpsUrl;w.crmMobileNavigationV1={openMenu,closeMenu,closeGps};
w.addEventListener('crm-action-counts-changed',drawMenu);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})(window);
