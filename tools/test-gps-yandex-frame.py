"""Exercise the day viewer with synthetic, product-specific Maps replies and no vendor traffic."""
import base64
import gzip
import json
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from runpy import run_path
from playwright.sync_api import sync_playwright

fixtures=run_path(str(Path(__file__).with_name('test-gps-day-map.py')))
site=fixtures['site']
shell="""<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<div id="app"><a href="./assets/gps-viewer-v2360.html?v=day9#today" target="_blank">Карта дня · ТТ по пути</a><nav class="bottom-nav"></nav></div>
<script src="/assets/185-mobile-navigation-v1.js"></script>"""
sdk="""
const proj={fromGlobalPixels:(xy,z)=>{window.publicViewport=[...xy,z];return xy}};
window.ymaps={projection:{wgs84Mercator:proj},ready:f=>f(),Map:function(){
 let callback;
 const tile=()=>({readyTileNumber:window.delivered?4:0,totalTileNumber:4});
 this.options={get:()=>proj};
 this.layers={get:()=>({get:()=>({getTileStatus:tile})}),events:{add:(_,f)=>{callback=f}}};
 this.container={fitToViewport:()=>{}};
 this.setCenter=()=>Promise.resolve();
 window.deliver=()=>{window.delivered=true;callback?.({get:k=>tile()[k]})};
 document.querySelector('#base').textContent='Учебная подложка';
}};"""
fixture=fixtures['fake'].replace("if(fn==='crm_gps_licensed_basemap_v1')return {data:null};","""if(fn==='crm_gps_licensed_basemap_v1'){
 if(window.configMode==='denied')return {error:{code:'42501'}};
 return {data:window.configMode==='empty'?null:{product:window.configMode.startsWith('tiles')?'tiles':'javascript',key:'test-browser-fixture',revision:'fixture-1',until:new Date(Date.now()+3600000).toISOString()}}}""")
directory=gzip.compress(json.dumps([[['n121',55.1919,30.205,'Учебный магазин насосов','hardware']],[],{'snapshot':'2026-12-27'}],ensure_ascii=False).encode())
capture="""window.safeCamera=[];
addEventListener('message',e=>{if(e.data?.kind==='camera')window.safeCamera.push(e.data)});
try{localStorage.setItem('resanta_yandex_maps_api_key_v2351','obsolete-local-fixture')}catch{};"""
leaflet=Path('assets/vendor/leaflet-1.9.4.js').read_bytes()+b'\n;L.Map.addInitHook(function(){window.fixtureMap=this});'
png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=')

def check(engine,width,height,role,mode,embedded):
    browser=engine.launch()
    ctx=browser.new_context(viewport={'width':width,'height':height},has_touch=width<1200,is_mobile=width<1200)
    ctx.add_init_script('window.fixtureRole='+json.dumps(role)+';window.configMode='+json.dumps(mode)+';window.Capacitor={isNativePlatform:()=>'+str(embedded).lower()+'};'+capture)
    remote=[];errors=[]
    def intercept(route):
        req=route.request;u=urlparse(req.url)
        if req.url.startswith(site+'/'):
            if u.path.endswith('/vendor/supabase-js-2.121.0.js'):return route.fulfill(body=fixture,content_type='text/javascript')
            if u.path.endswith('/leaflet-1.9.4.js'):return route.fulfill(body=leaflet,content_type='text/javascript')
            if u.path.endswith('/shops.bin'):return route.fulfill(body=directory,content_type='application/octet-stream')
            if u.path=='/tablet-test':return route.fulfill(body=shell,content_type='text/html')
            return route.continue_()
        ref=req.all_headers().get('referer','')
        remote.append((u.hostname,u.path,parse_qs(u.query),ref))
        if u.hostname=='tiles.api-maps.yandex.ru' and u.path=='/v1/tiles/' and mode=='tiles-ok' and ref.rstrip('/')==site:
            return route.fulfill(body=png,content_type='image/png')
        if u.hostname=='enterprise.api-maps.yandex.ru' and u.path=='/2.1/' and (mode=='sdk-network' or mode=='sdk-domain' and ref.rstrip('/')==site):
            return route.fulfill(body=sdk,content_type='text/javascript')
        return route.abort()
    ctx.route('**/*',intercept)
    page=ctx.new_page();page.on('pageerror',lambda e:errors.append(str(e)+chr(10)+str(e.stack)))
    if embedded:
        page.goto(site+'/tablet-test');page.get_by_role('link',name='Карта дня · ТТ по пути').tap()
        page.frame_locator('.crm-mobile-gps iframe').locator('#map').wait_for()
        viewer=next(f for f in page.frames if '/assets/gps-viewer-v2360.html' in f.url)
    else:
        page.goto(site+'/assets/gps-viewer-v2360.html?v=day9#today'+('&worker=%D0%A3%D1%87%D0%B5%D0%B1%D0%BD%D1%8B%D0%B9+%D0%90' if role=='df' else ''))
        viewer=page.main_frame
    viewer.locator('.gd-summary').wait_for(timeout=65000)
    sdk_success=mode=='sdk-network' or mode=='sdk-domain' and engine.name=='webkit'
    if sdk_success:
        viewer.locator('iframe[title="Подложка Яндекс Карт"]').wait_for(state='attached')
        box=next(f for f in page.frames if 'yandex-base.html' in f.url)
        box.wait_for_function('typeof window.deliver==="function"')
        assert viewer.locator('#gd-provider').inner_text()=='Подключаем Яндекс Карты'
        assert box.evaluate("(()=>{try{void parent.document;return false}catch{return true}})()")
        assert box.evaluate("(()=>{try{void localStorage.length;return false}catch{return true}})()")
        box.evaluate('window.deliver()')
        viewer.locator('.gy-visible').wait_for()
        assert viewer.locator('#gd-provider').inner_text()=='Яндекс Карты'
    if sdk_success or mode=='tiles-ok':
        if mode=='tiles-ok':
            viewer.locator('#map.gy-tiles-visible .gy-credits img').wait_for()
            assert viewer.locator('.gy-credits a').first.get_attribute('href')=='https://yandex.ru/maps/'
            assert viewer.locator('#gd-provider').inner_text()=='Яндекс Карты'
        assert viewer.locator('#map .gd-plan').count()>0 and viewer.locator('#gd-playback').is_visible()
        assert viewer.evaluate("getComputedStyle(fixtureMap.getPane('cartoNames')).visibility==='hidden'")
        viewer.locator('.gd-search input').fill('Учебный магазин насосов')
        viewer.locator('.gd-outlet.go-new').click()
        assert 'Насосное оборудование' in viewer.locator('.gd-proof').inner_text()
        viewer.wait_for_function("document.querySelector('.gy-visible:not(.gy-moving),.gy-tiles-visible') && document.querySelector('#map .go-new')")
        pane_counts="""()=>{let p=0,t=0;fixtureMap.eachLayer(l=>{if(l.options?.pane==='savedRoads')p++;if(l.options?.pane==='observedTrack')t++});return [p,t]}"""
        assert min(viewer.evaluate(pane_counts))>0
        viewer.locator('[data-layer=plan]').click();assert viewer.locator('#gd-playback').is_hidden()
        viewer.locator('[data-layer=both]').click();viewer.locator('#gd-outlet-toggle').click()
        assert not viewer.locator('#map .go-new').count()
        viewer.locator('#gd-outlet-toggle').click()
        target=viewer.evaluate('()=>fixtureMap.getZoom()+1')
        viewer.locator('.leaflet-control-zoom-in').click()
        if sdk_success:
            box.wait_for_function('z=>window.publicViewport?.[2]===z',arg=target)
            viewer.wait_for_function("document.querySelector('.gy-visible:not(.gy-moving)')")
            camera=box.evaluate('window.publicViewport')
            proj=viewer.evaluate('()=>{const z=fixtureMap.getZoom(),p=fixtureMap.project(fixtureMap.getCenter(),z);return [p.x,p.y,z]}')
            assert camera[2]==proj[2] and all(abs(a-b)<=1 for a,b in zip(camera[:2],proj[:2])),(camera,proj)
            msgs=box.evaluate('window.safeCamera')
            assert msgs and all(set(m)=={'kind','nonce','seq','x','y','z'} and m['x']%32==m['y']%32==0 for m in msgs)
        else:
            viewer.wait_for_function("z=>Array.from(document.querySelectorAll('.leaflet-yandexTiles-pane img.leaflet-tile-loaded')).some(i=>+new URL(i.src).searchParams.get('z')===z)",arg=target)
            assert viewer.evaluate("L.CRS.EPSG3395===fixtureMap.options.crs")
        assert not viewer.evaluate("window.testCalls.some(([_,a])=>!!a.p_event||!!a.p_order)")
        assert viewer.evaluate("testCalls.filter(([f])=>f==='crm_gps_licensed_basemap_v1').length")==1
        viewer.evaluate('fixtureMap.setZoom(fixtureMap.getZoom()-1);window.quitSession()')
        viewer.locator('.gy-wrap').wait_for(state='detached')
        # Leaflet's zoom completion timer also must be safe after the viewer is disposed.
        page.wait_for_timeout(350)
    else:
        viewer.get_by_text('Резервная карта · OpenStreetMap',exact=True).wait_for()
        note=viewer.locator('#gd-provider-note').inner_text()
        assert ('коммерческое подключение' if mode=='empty' else 'проверить подключение' if mode=='denied' else 'загрузить Яндекс') in note,note
        assert viewer.locator('#map .gd-plan').count()>0 and viewer.locator('#gd-playback').is_visible()
        assert viewer.locator('iframe[title="Подложка Яндекс Карт"]').count()==0
    if mode.startswith('tiles'):
        assert remote
        for host,path,args,ref in remote:
            assert host=='tiles.api-maps.yandex.ru' and path=='/v1/tiles/' and ref.rstrip('/')==site
            assert set(args)=={'apikey','x','y','z','lang','l','scale','projection'}
            assert args['apikey']==['test-browser-fixture'] and args['projection']==['wgs84_mercator']
            assert all(args[k][0].isdigit() for k in ('x','y','z'))
    elif mode.startswith('sdk'):
        assert len(remote)==1
        host,path,args,ref=remote[0]
        assert host=='enterprise.api-maps.yandex.ru' and path=='/2.1/' and args=={'lang':['ru_RU'],'apikey':['test-browser-fixture']}
        if mode=='sdk-domain':
            assert (ref.rstrip('/')==site)==sdk_success
        assert not ref or ref.rstrip('/')==site
    else:
        assert not remote
    if embedded:
        assert len(ctx.pages)==1
        page.get_by_role('button',name='← В CRM').tap();page.locator('.crm-mobile-gps').wait_for(state='detached')
    assert not errors,errors
    print(engine.name,width,height,role,mode,'app' if embedded else 'browser','passed',flush=True)
    ctx.close();browser.close()

with sync_playwright() as pw:
    for case in [(pw.chromium,1360,850,'df','tiles-ok',False),(pw.chromium,800,1280,'self','tiles-ok',True),
                 (pw.webkit,820,1180,'self','tiles-ok',True),(pw.webkit,390,844,'self','sdk-domain',True),
                 (pw.chromium,800,1280,'self','sdk-network',True),(pw.chromium,800,1280,'self','sdk-domain',True),
                 (pw.chromium,800,1280,'self','empty',True),(pw.webkit,820,1180,'self','sdk-failure',True),
                 (pw.chromium,1360,850,'df','denied',False),(pw.webkit,820,1180,'self','tiles-error',True)]:
        check(*case)
fixtures['server'].shutdown()
