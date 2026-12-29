"""Isolated browser tests with a synthetic Maps SDK. No live provider requests."""
from pathlib import Path
import ast,functools,threading
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
class Server(ThreadingHTTPServer): daemon_threads=True
server=Server(('127.0.0.1',0),functools.partial(Handler,directory='.'))
threading.Thread(target=server.serve_forever,daemon=True).start()
site='http://127.0.0.1:'+str(server.server_port)
fake=next(n.value.value for n in ast.parse(Path('tools/test-gps-day-map.py').read_text()).body if isinstance(n,ast.Assign) and isinstance(n.targets[0],ast.Name) and n.targets[0].id=='fake')
fake=fake.replace("if(fn==='crm_route_watch_v1')","if(fn==='crm_gps_licensed_basemap_v1')return {data:window.paid?'licensed-js-test-key':null};if(fn==='crm_route_watch_v1')")
sdk="""window.ymaps={ready:f=>f(),Map:function(){
 this.options={get:()=>({fromGlobalPixels:(xy,z)=>{window.publicViewport=[...xy,z];return [53.9,27.56]}})};
 this.container={fitToViewport:()=>{}};this.setCenter=()=>Promise.resolve();
 let tag=document.createElement('span');tag.textContent='Synthetic SDK';document.getElementById('base').append(tag)
}};"""
with sync_playwright() as pw:
 for engine,licensed in [(pw.chromium,False),(pw.chromium,True),(pw.webkit,True)]:
  browser=engine.launch();ctx=browser.new_context(viewport={'width':960,'height':750})
  ctx.add_init_script('window.paid='+str(licensed).lower()+'; window.safeMessages=[];window.addEventListener("message",e=>{if(e.data?.kind==="camera")window.safeMessages.push(e.data)})')
  ctx.route('**/vendor/supabase-js-2.121.0.js',lambda r:r.fulfill(body=fake,content_type='text/javascript'))
  sdkHits=[]
  def respond(r):
   sdkHits.append(r.request.url)
   r.fulfill(body=sdk,content_type='text/javascript',headers={'Access-Control-Allow-Origin':'*'})
  ctx.route('https://api-maps.yandex.ru/**',respond)
  page=ctx.new_page();errors=[]
  page.on('pageerror',lambda e: errors.append(str(e)))
  page.goto(site+'/assets/gps-viewer-v2360.html#today')
  page.wait_for_selector('.gd-summary',timeout=65000)
  if licensed:
   page.wait_for_selector('.gy-visible',timeout=15000)
   frame=next(f for f in page.frames if '/yandex-base.html' in f.url)
   assert frame.evaluate("(()=>{try{void parent.document;return false}catch{return true}})()")
   assert len(sdkHits)==1
   assert page.locator('#gd-provider').inner_text()=='Яндекс Карты'
   page.locator('.leaflet-control-zoom-in').click()
   page.wait_for_function("document.querySelector('.gy-visible')!==null")
   messages=frame.evaluate('safeMessages')
   assert messages and all(set(m)=={'kind','nonce','seq','x','y','z'} and m['x']%32==m['y']%32==0 for m in messages)
   assert all('Учебный' not in str(m) for m in messages)
  else:
   assert not sdkHits and page.locator('iframe[src*="yandex-base"]').count()==0
  assert not errors,errors
  print(engine.name,'licensed fixture' if licensed else 'no license','passed; no real Yandex requests',flush=True)
  ctx.close();browser.close()
server.shutdown()
