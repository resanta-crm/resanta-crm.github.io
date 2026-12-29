"""Run from the repository root with Python Playwright, Chromium and WebKit installed. Uses synthetic accounts."""
from pathlib import Path
import threading,functools,time
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
class Server(ThreadingHTTPServer):
 daemon_threads=True
 def handle_error(self,request,address):
  import sys
  if not isinstance(sys.exc_info()[1],(BrokenPipeError,ConnectionResetError)):
   super().handle_error(request,address)
server=Server(('127.0.0.1',0),functools.partial(Handler,directory='.'))
threading.Thread(target=server.serve_forever,daemon=True).start()
site='http://127.0.0.1:'+str(server.server_port)
fake="""window.testCalls=[];window.testEvents=[];window.account='userfixture';let signing;
const nowDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk'}).format(new Date());
const role=new URLSearchParams(location.search).get('mode')||'self';
const manager='Учебный А',coords=[[55.19,30.205],[55.202,30.212],[55.188,30.198],[55.193,30.21],[55.197,30.222]];
const plan=coords.map(([route_lat,route_lng],i)=>({route_lat,route_lng,id:'p'+i,client_id:'c'+i,client_name:'Учебный магазин '+i,sort_order:i+1,planned_minutes:25}));
const stamp=Date.parse(nowDay+'T09:00:00+03:00')/1000;
const gps=[[55.19,30.205,stamp],[55.19,30.205,stamp+60],[55.19,30.205,stamp+120],[55.19,30.205,stamp+180],[55.19015,30.2054,stamp+190]];
const clients=coords.map(([lat,lng],i)=>({lat,lng,id:'c'+i,name:'Учебный магазин '+i,last_sale:nowDay})).concat([{name:'Учебный потенциал',id:'00000000-0000-0000-0000-000000000033',lat:55.19015,lng:30.2054,status:'Потенциальный'}]);
const answer=()=>({uid:window.account,worker:manager,day:nowDay,role,plan,clients,gps,visits:[{id:'v0',route_plan_id:'p0',client_id:'c0',date:nowDay,result:'Учебный отчёт',gps_status:'confirmed',gps_lat:55.19,gps_lng:30.205}],events:window.testEvents,visit_times:{v0:{at:new Date((stamp+180)*1000),accuracy:12}},workday:{status:'active',raw_points:5,distance_m:60}});
const ag={manager_name:manager,work_date:nowDay,director_version:'v23.6.425',aggregation_status:'ready',workday_status:'active',raw_points:5,planned_points:plan.map(r=>({...r,route_plan_id:r.id,lat:r.route_lat,lng:r.route_lng,state:'pending'})),display_route_points:gps.map(([lat,lng,t])=>({lat,lng,t:new Date(t*1000),accuracy:12,valid:true})),physical_stops:[{seq:1,start_at:new Date(stamp*1000),end_at:new Date((stamp+300)*1000),lat:55.19,lng:30.205,minutes:5}],offplan_visits:[]};
window.loadCase=new URLSearchParams(location.search).get('loadCase');
window.supabase={createClient:()=>({auth:{getSession:async()=>{
   if(window.loadCase==='slow-auth')await new Promise(resolve=>window.finishAuth=resolve);
   return {data:{session:window.loadCase==='logged-out'?null:{user:{id:window.account}}}};
 },onAuthStateChange:f=>{signing=f}},
 from:name=>({select:fields=>({eq:(key,id)=>({maybeSingle:async()=>{
   if(name!=='gps_workdays'||fields!=='manager_name,work_date'||key!=='id'||id!=='fixture')throw Error('Unexpected workday lookup');
   return {data:window.loadCase==='legacy'?null:{manager_name:manager,work_date:nowDay}};
 }})})}),rpc:async(fn,args)=>{window.testCalls.push([fn,args]);
 if(fn.startsWith('gps_get_workday')||fn.startsWith('gps_rebuild')){
   if(window.loadCase==='slow-details')await new Promise(resolve=>window.finishDetails=resolve);
   return {data:ag};
 }
 if(fn==='crm_gps_licensed_basemap_v1')return {data:null};
 if(fn==='crm_route_watch_v1')return {data:{uid:account,monthly:[],staff:[manager],role}};
 if(fn==='crm_gps_route_day_v1'){
  if(window.loadCase==='day-error')return {error:{code:'57014',message:'statement timeout'}};
  if(!args.p_worker&&role!=='self')return {error:{message:'WATCH_SCOPE',code:'42501'}};
  if(window.loadCase==='slow-day')await new Promise(resolve=>window.finishDay=resolve);
  if(window.loadCase==='different-account')return {data:{...answer(),uid:'other-account'}};
  if(args.p_worker&&args.p_worker!==manager)return {error:{message:'WATCH_SCOPE'}};
  if(args.p_event){let e=args.p_event;testEvents.push({...e,kind:e.kind==='accept'?'order':e.kind,day:nowDay,followup:e.kind==='accept'?nowDay:e.followup,author:manager});return {data:{ok:true}}}
  return {data:answer()}}
 return {error:{message:'Unexpected RPC'}}}})};
window.quitSession=()=>signing('SIGNED_OUT',null);
"""
fake=fake.replace("new URLSearchParams(location.search).get('mode')||'self'","window.fixtureRole")
fake=fake.replace("const stamp=Date.parse(nowDay+'T09:00:00+03:00')/1000;","const stamp=Math.floor(Date.now()/1000)-220;")
fake=fake.replace("return {data:answer()}","""let out=answer();out.day=args.p_day;
 const age=Math.round((Date.parse(nowDay)-Date.parse(args.p_day))/86400000);
 if(age===2)Object.assign(out,{plan:[],gps:[],clients:[],visits:[],events:[],visit_times:{},workday:null});
 if(age===1){const t=Date.parse(args.p_day+'T09:00:00+03:00')/1000;
 out.gps=[[55.19,30.205,t],[55.19,30.2051,t+30],[55.235,30.26,t+800],[55.2351,30.2602,t+830],[55.2352,30.2603,t+860]];
 out.visits=[];out.workday={status:'completed',raw_points:5,distance_m:300}}
 return {data:out}""")
fake=fake.replace("if(fn==='crm_route_watch_v1')", """if(fn==='crm_gps_visit_itinerary_v1'){
 if(args.p_order){window.itineraryOrder=args.p_order;window.itineraryRevision=(window.itineraryRevision||0)+1}
 return {data:{origin:role==='self'?[55.191,30.204]:null,order:window.itineraryOrder||[],revision:window.itineraryRevision||0}}}
 if(fn==='crm_route_watch_v1')""")
fake=fake.replace("if(age===2)","if(age<0)Object.assign(out,{visits:[],gps:[],events:[],visit_times:{},workday:null});if(age===2)")

def check_day_loading(tab,role):
 viewer=site+'/assets/gps-viewer-v2360.html?v=day7'
 if role=='df':
  tab.goto(viewer+'#tomorrow&visits=1')
  tab.locator('#day-picker').wait_for()
  assert tab.locator('#day-worker option').all_text_contents()==['Выберите менеджера','Учебный А']
  tab.locator('#day-worker').select_option('Учебный А')
  tab.locator('#day-picker button').click()
  tab.locator('.gd-itinerary li').first.wait_for()
  assert tab.locator('#day-picker').is_hidden() and 'visits=1' in tab.url
  for case in ['slow-details','legacy']:
   tab.goto(viewer+'&loadCase='+case+'&workday=fixture')
   tab.locator('#visits .visit').first.wait_for()
   assert tab.locator('#map .leaflet-pane').count()>0
   if case=='slow-details':
    assert 'Уточняем' in tab.locator('#day-detail-status').inner_text()
    tab.wait_for_function('typeof window.finishDetails==="function"')
    tab.evaluate('window.finishDetails()')
   tab.wait_for_function("document.querySelector('#day-detail-status').textContent==='' && document.querySelector('#stopList .stop')")
   assert tab.evaluate("testCalls.filter(([fn])=>fn.startsWith('gps_get_workday')).length") == 1
  tab.goto(viewer+'&loadCase=slow-details&workday=fixture')
  tab.wait_for_function('typeof window.finishDetails==="function"')
  tab.evaluate('window.quitSession();window.finishDetails()')
  tab.locator('#day-actions').wait_for()
  assert tab.locator('#content').is_hidden() and not tab.locator('#visits .visit').count()
  tab.goto(viewer+'&loadCase=day-error&workday=fixture')
  tab.locator('#visits .visit').first.wait_for()
  assert 'последняя сводка' in tab.locator('#day-detail-status').inner_text()
  assert tab.locator('#map .leaflet-pane').count()>0
  tab.goto(viewer+'#today&worker=OutsideScope')
  tab.locator('#day-actions').wait_for()
  assert tab.locator('#day-picker').is_hidden() and tab.locator('#content').is_hidden()
 else:
  tab.goto(viewer+'&loadCase=logged-out#tomorrow')
  tab.locator('#day-actions a').wait_for()
  assert 'войдите в CRM' in tab.locator('#status').inner_text() and tab.locator('#content').is_hidden()
  for case in ['slow-auth','slow-day','different-account']:
   tab.goto(viewer+'&loadCase='+case+'#tomorrow&visits=1')
   tab.locator('#day-retry').wait_for(timeout=17000)
   assert tab.locator('#content').is_hidden()
   tab.evaluate("window.loadCase=null")
   tab.locator('#day-retry').click()
   tab.locator('.gd-itinerary li').first.wait_for(timeout=65000)
   tab.evaluate('window.finishAuth?.();window.finishDay?.()')
   assert tab.locator('#content').is_visible() and tab.locator('#day-actions').is_hidden()
  tab.goto(viewer+'&loadCase=slow-day#today')
  tab.wait_for_function('typeof window.finishDay==="function"')
  tab.evaluate("window.loadCase=null;location.hash='tomorrow&visits=1'")
  tab.locator('.gd-itinerary li').first.wait_for()
  title=tab.locator('#head').inner_text()
  tab.evaluate('window.finishDay()')
  assert tab.locator('#head').inner_text()==title
 print('Loading, retry and scope:',tab.context.browser.browser_type.name,role,'passed',flush=True)

def check_tablets(pw):
 import gzip,json,re
 from urllib.parse import urlparse
 links=re.findall(r'<a\b[^>]*\bhref="\./assets/gps-viewer-v2360\.html\?[^"]+"[^>]*>[^<]+</a>',Path('index.html').read_text())
 assert any('Маршрут визитов на завтра' in link for link in links)
 shell=('<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="app">'+''.join(links)+'<nav class="bottom-nav"></nav></div>'
        '<script src="/assets/185-mobile-navigation-v1.js"></script><script src="/assets/197-gps-map-unified-v1.js"></script>')
 rows=[['n101',55.19145,30.2044,'Клубничка','hardware'],
       ['n102',55.1919,30.205,'Учебный магазин насосов','hardware'],
       ['n103',55.192,30.204,'Ремонт сотовых телефонов','hardware']]
 blob=gzip.compress(json.dumps([rows,[],{'snapshot':'2026-12-27'}],ensure_ascii=False).encode())
 # Real navigation entry points and viewer, isolated role sessions and synthetic coordinates.
 for engine,width,height,role,native in [(pw.chromium,800,1280,'self',True),(pw.webkit,820,1180,'df',False),(pw.webkit,1180,820,'self',True)]:
  browser=engine.launch();ctx=browser.new_context(viewport={'width':width,'height':height},has_touch=True,is_mobile=True)
  ctx.add_init_script('window.fixtureRole='+json.dumps(role)+';window.Capacitor={isNativePlatform:()=>'+str(native).lower()+'}')
  fixture=fake.replace('planned_minutes:25','planned_minutes:130') if role=='df' else fake
  ctx.route('**/vendor/supabase-js-2.121.0.js',lambda route:route.fulfill(body=fixture,content_type='text/javascript'))
  ctx.route('**/shops.bin*',lambda route:route.fulfill(body=blob,content_type='application/octet-stream'))
  ctx.route('**/tablet-check',lambda route:route.fulfill(body=shell,content_type='text/html'))
  tab=ctx.new_page();failures=[];outside=[]
  ctx.on('request',lambda req: outside.append(req.url) if req.url.startswith('http') and urlparse(req.url).netloc!=urlparse(site).netloc else None)
  tab.on('pageerror',lambda e:failures.append(str(e)))
  tab.goto(site+'/tablet-check')
  assert not tab.evaluate("crmMobileGpsOpenUrlV1('/index.html') || crmMobileGpsOpenUrlV1('https://example.invalid/assets/gps-viewer-v2360.html')")
  link=tab.get_by_role('link',name='Маршрут визитов на завтра');link.tap()
  frame=tab.frame_locator('.crm-mobile-gps iframe')
  if role=='df':
   frame.locator('#day-worker').select_option('Учебный А')
   frame.locator('#day-picker button').tap()
  frame.locator('.gd-summary').wait_for(timeout=65000)
  assert len(ctx.pages)==1 and tab.locator('.crm-mobile-gps').count()==1
  assert frame.locator('html').evaluate('el=>el.scrollWidth<=el.clientWidth+1')
  frame.locator('.gd-search input').fill('Клубничка')
  assert frame.locator('.gd-outlet.go-new').count()==0 and frame.locator('.gd-outlet.go-review').count()==0
  frame.locator('[data-do=reviewPoints]').tap()
  frame.locator('.gd-outlet.go-review').tap()
  detail=frame.locator('.gd-detail')
  assert 'Профиль требует проверки' in detail.inner_text() and 'конкретном ассортименте' in detail.inner_text()
  assert detail.locator('[data-do=assign],[data-do=visit],[data-do=accept]').count()==0
  assert 'Расходные материалы' not in detail.inner_text() and 'Ручной инструмент' not in detail.inner_text()
  frame.locator('[data-do=reviewPoints]').tap()
  assert detail.is_hidden()
  frame.locator('.gd-search input').fill('Ремонт сотовых')
  assert frame.locator('.gd-outlet,[data-do=reviewPoints]').count()==0
  frame.locator('.gd-search input').fill('Учебный магазин насосов')
  frame.locator('.gd-outlet.go-new').tap()
  assert 'Насосное оборудование' in detail.locator('.gd-proof').inner_text()
  assert detail.locator('.gd-proof a').get_attribute('referrerpolicy')=='no-referrer'
  if role=='df':
   detail.get_by_text('весь маршрут выйдет',exact=False).wait_for(timeout=65000)
   detail.get_by_role('button',name='Поручить на другую дату').tap()
   due=detail.locator('form').first.locator('input[name=followup]')
   from datetime import date,timedelta
   day=frame.locator('body').evaluate("()=>new URLSearchParams(location.hash.slice(1)).get('day')")
   assert due.get_attribute('min')==due.input_value()==(date.fromisoformat(day)+timedelta(days=1)).isoformat()
   assert detail.get_by_role('button',name='Поручить заезд',exact=True).count()==0
  else:
   detail.get_by_role('button',name='Заехать на презентацию').wait_for(timeout=65000)
  assert frame.locator('body').evaluate('()=>window.testEvents.length')==0
  tab.get_by_role('button',name='← В CRM').tap()
  tab.locator('.crm-mobile-gps').wait_for(state='detached',timeout=8000)
  tab.get_by_role('link',name='Карта дня · ТТ по пути').tap()
  frame.locator('header button[onclick*="closeGpsView"]').tap()
  tab.locator('.crm-mobile-gps').wait_for(state='detached',timeout=8000)
  assert tab.evaluate("crmGpsOpenFocusV20261109('00000000-0000-4000-8000-000000000033',{stop_seq:3})")
  assert 'stop_seq=3' in tab.locator('.crm-mobile-gps iframe').get_attribute('src')
  tab.get_by_role('button',name='← В CRM').tap()
  assert not failures and not outside,(failures,outside)
  print(engine.name,width,height,role,'native' if native else 'browser','tablet links, profile, roles, day limits and return passed',flush=True)
  ctx.close();browser.close()

def run(pw):
 import sys
 check_tablets(pw)
 for engine,width,role in ([] if '--tablets-only' in sys.argv else [(pw.chromium,1360,'df'),(pw.chromium,393,'self'),(pw.webkit,390,'self')]):
  browser=engine.launch();ctx=browser.new_context(viewport={'width':width,'height':850},has_touch=width<600,device_scale_factor=2 if width<600 else 1)
  ctx.add_init_script('window.fixtureRole="'+role+'"')
  ctx.route('**/vendor/supabase-js-2.121.0.js',lambda r:r.fulfill(body=fake,content_type='text/javascript'))
  tab=ctx.new_page();errors=[];external=[];failed=[]
  tab.on('pageerror',lambda e: errors.append(str(e)))
  tab.on('request',lambda r:external.append(r.url) if not r.url.startswith(site) else None)
  tab.on('response',lambda r:failed.append([r.status,r.url.split('/')[-1]]) if r.status>=400 else None)
  check_day_loading(tab,role)
  start=time.monotonic()
  tab.goto(site+'/assets/gps-viewer-v2360.html?v=day4#today'+('&worker=%D0%A3%D1%87%D0%B5%D0%B1%D0%BD%D1%8B%D0%B9+%D0%90' if role=='df' else ''))
  tab.wait_for_selector('.gc-label',timeout=65000);labels_at=round(time.monotonic()-start,1)
  tab.wait_for_selector('.gd-summary',timeout=65000)
  assert tab.locator('#gd-days a').count()==3
  assert any('улиц' in n or 'просп' in n or 'набереж' in n for n in tab.locator('.gc-label').all_text_contents()),tab.locator('.gc-label').all_text_contents()
  assert tab.locator('#gd-days a[aria-current=date]').inner_text().startswith('Сегодня')
  assert tab.locator('#gd-playback').is_visible()
  tab.locator('[data-layer=plan]').click();assert tab.locator('#gd-playback').is_hidden()
  tab.locator('[data-layer=gps]').click();tab.locator('[data-step="-1"]').click()
  assert '4 / 5' in tab.locator('#gd-fix-time').inner_text()
  tab.locator('[data-layer=both]').click()
  tab.locator('#gd-outlet-toggle').click();assert tab.locator('#map .gd-new,#map .gd-crm,#map .gd-cluster').count()==0
  tab.locator('#gd-outlet-toggle').click()
  tab.locator('.gd-search input').fill('Ремонт сотовых телефонов')
  assert tab.locator('.gd-outlet').count()==0
  tab.locator('.gd-search input').fill('Учебный потенциал')
  found=tab.locator('.gd-outlet').filter(has_text='Учебный потенциал').first
  tab.wait_for_function("document.querySelector('.gd-outlet')?.innerText.includes('От последней GPS-отметки')")
  assert 'из CRM' in found.inner_text()
  assert 'go-crm-lead' in found.get_attribute('class')
  found.click()
  tab.wait_for_function("document.querySelector('.gd-detail').innerText.includes('На визит')",timeout=60000)
  if role=='self':
   tab.locator('[data-do=visit]').first.click()
   form=tab.locator('.gd-detail form').first
   form.locator('textarea').fill('Показан ассортимент. Согласован звонок.')
   assert tab.evaluate('testEvents.length')==0
   form.locator('button[type=submit]').click()
   tab.wait_for_function("testEvents.some(e=>e.kind==='visit' && e.note.startsWith('Презентация проведена.'))")
  else:
   assert tab.locator('[data-do=visit]').count()==0
  tab.locator('#gd-days a').nth(1).click()
  tab.wait_for_function("document.querySelector('#gd-days a[aria-current=date]')?.innerText.startsWith('Вчера')",timeout=60000)
  tab.wait_for_function("document.querySelector('#gd-diff-list button')!==null",timeout=65000)
  assert 'разрывы 1' in tab.locator('#gd-track-range').inner_text()
  tab.locator('#gd-deviations summary').click()
  tab.locator('#gd-diff-list button').first.click()
  assert '3 / 5' in tab.locator('#gd-fix-time').inner_text()
  for v in tab.evaluate("testCalls.filter(([f,a])=>f==='crm_gps_route_day_v1'&&!a.p_event).map(([f,a])=>a.p_worker)"):
   assert v==('Учебный А' if role=='df' else None),v
  tab.locator('#gd-days a').nth(2).click()
  tab.wait_for_function("document.querySelector('#gd-days a[aria-current=date]')?.innerText.startsWith('Позавчера')",timeout=60000)
  assert tab.locator('#gd-playback').is_hidden()
  assert tab.locator('#gd-diff-list button').count()==0
  assert 'Нет надёжных' in tab.locator('#mapStatus').inner_text()
  assert tab.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
  if role=='self':
   tab.goto(site+'/assets/gps-viewer-v2360.html?v=day5#tomorrow&visits=1')
   tab.wait_for_selector('.gd-itinerary [data-do=saveOrder]',timeout=65000)
   assert 'Подтверждённый старт' in tab.locator('.gd-itinerary').inner_text()
   assert tab.locator('.gd-itinerary li').count()==5
   assert tab.locator('#gd-plan-key').inner_text()=='Маршрут визитов'
   assert tab.locator('#map .gd-plan[title*="визит № 1"]').count()>0
   names=tab.locator('.gd-itinerary li b').all_text_contents()
   tab.locator('.gd-itinerary [data-do=visitDown]').first.click()
   tab.wait_for_function("args=>document.querySelector('.gd-itinerary [data-do=saveOrder]') && document.querySelector('.gd-itinerary li b').textContent===args",arg=names[1],timeout=65000)
   tab.locator('.gd-itinerary [data-do=saveOrder]').click()
   tab.wait_for_function("document.querySelector('.gd-itinerary').innerText.includes('Порядок менеджера сохранён')")
   assert tab.evaluate("testCalls.filter(q=>q[0]==='crm_gps_visit_itinerary_v1'&&q[1].p_order).length")==1
   assert not tab.evaluate("testEvents.length")
  assert not errors,errors
  assert not external,external
  assert not failed,failed
  print(engine.name,width,role,'passed, first names',labels_at,'sec; 3 dates, no external traffic',flush=True)
  ctx.close();browser.close()

if __name__=='__main__':
 with sync_playwright() as pw: run(pw)
 server.shutdown()
