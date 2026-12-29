import {coverFacts, warrantyFor, makeCover, exportKit} from './markdown-kufar-cover.mjs?v=20261229-1';
// Each listing belongs to a physical item with its own photos and approved price.
export function kufarUi({rpc, openItem, money, esc, signed}) {
  const labels = {
    ready:'Подготовлено в CRM', incomplete:'Дополнить карточку', published:'Опубликовано на Kufar',
    update:'На Kufar · обновить данные', withdraw:'На Kufar · требуется снятие'
  };
  const pageSize = 30;
  const load = (args = {}) => rpc('markdown_kufar_inventory_v2',args);
  const errorText = e => e?.message || String(e);
  const price = item => item.price == null ? 'Цена на согласовании' : money(item.price);
  function canExport(item) {
    return ['ready','published','update'].includes(item.stage) && !item.issue && item.photo_count>0;
  }
  async function materials(id, item, data) {
    const [inventory,detail,rows]=await Promise.all([
      item?{items:[item]}:load({p_item:id}),
      data||rpc('markdown_item_detail_v1',{p_item_id:id}),
      rpc('markdown_kufar_cover_specs_v1',{p_item:id})
    ]);
    const unit=inventory.items[0];
    if(!unit || !canExport(unit)) throw Error('Для выгрузки нужны фото, описание и утверждённая цена.');
    const byId=new Map((detail.previewPhotos||detail.photos||[]).map(photo=>[photo.id,photo]));
    const photos=await Promise.all(unit.photos.map(async key=>{
      const photo=byId.get(key);
      const url=photo && (photo.signed_url || await signed(photo.storage_path));
      if(!url) throw Error('Не удалось получить фото экземпляра. Повторите выгрузку.');
      return {...photo,signed_url:url};
    }));
    const facts=coverFacts(unit,rows),warranty=warrantyFor(detail.item);
    const cover=await makeCover(photos[0].signed_url,unit,facts,warranty);
    return {unit,photos,facts,warranty,cover};
  }
  async function download(kit) {
    await exportKit(kit.unit,kit.photos,kit.facts,kit.warranty,kit.cover);
  }
  function listingLink(item) {
    if (!['published','update','withdraw'].includes(item.stage) || !/^[1-9]\d{0,19}$/.test(item.listing_id || '')) return '';
    return '<a class="kufar-live-link" href="https://www.kufar.by/item/'+item.listing_id+'" target="_blank" rel="noopener noreferrer">Открыть объявление на Kufar</a>';
  }
  async function openKufar(id) {
    try {
      const {unit,photos,facts,warranty,cover}=await materials(id);
      const payload={id:unit.id,revision:unit.revision,title:unit.title,article:unit.article,description:unit.description,
        price:Number(unit.price),photos:photos.map(photo=>photo.signed_url),cover,facts,warranty};
      const requestId=crypto.randomUUID();
      const confirmation=new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>{window.removeEventListener('message',onMessage);reject(Error('Расширение «Resanta → Kufar» не подключено в этом браузере.'));},1800);
        function onMessage(event){
          if(event.source!==window || event.origin!==location.origin || event.data?.requestId!==requestId)return;
          if(event.data?.type!=='resanta-kufar-ready' && event.data?.type!=='resanta-kufar-error')return;
          clearTimeout(timeout);window.removeEventListener('message',onMessage);
          if(event.data.type==='resanta-kufar-error')reject(Error(event.data.message));else resolve();
        }
        window.addEventListener('message',onMessage);
      });
      window.postMessage({type:'resanta-kufar-fill',requestId,payload},location.origin);
      await confirmation;

    }catch(error){throw error;}
  }
  function createLink(item) {
    if(item.stage!=='ready' || !canExport(item))return '';
    return '<button type="button" class="md-btn kufar-create" data-kufar-fill="'+esc(item.id)+'">Вывести на Kufar</button>';
  }
  function bindFill(root){
    root.querySelectorAll('[data-kufar-fill]').forEach(button=>button.onclick=async()=>{
      const message=button.closest('.kufar-row,.kufar-pane')?.querySelector('.kufar-progress,.kufar-error');
      if(message)message.textContent='';
      button.disabled=true;
      try{await openKufar(button.dataset.kufarFill);}
      catch(error){if(message)message.textContent=errorText(error);}
      finally{button.disabled=false;}
    });
  }
  function help(extra='') {
    const title='Размещение на Kufar';
    const content='<p>CRM автоматически подбирает экземпляры с фото. Для предпросмотра нужны утверждённая цена и описание состояния.</p>'+
      '<p>Профиль Евгения остаётся личным. «Вывести на Kufar» заполняет форму фото, описанием и утверждённой ценой; объявление подаёте вы.</p>'+
      '<p>После публикации CRM сверяет объявления с профилем Kufar и открывает объявление из карточки изделия.</p>'+extra;
    if (typeof window.crmWorkspaceHelp==='function') return window.crmWorkspaceHelp(title,content,{floating:true});
    return '<details class="crm-workspace-help"><summary aria-label="'+title+'">✦</summary><div class="crm-workspace-help-body">'+content+'</div></details>';
  }
  function button(label, action) {
    return '<button type="button" class="md-btn" data-k="'+action+'">'+label+'</button>';
  }
  function bind(root, action, fn) {
    const b=root.querySelector('[data-k="'+action+'"]');
    if (!b) return;
    b.onclick=async()=>{
      b.disabled=true;
      const error=root.querySelector('[role="alert"]');
      if (error) error.textContent='';
      try { await fn(); }
      catch(e) { if (error?.isConnected) error.textContent=errorText(e); }
      finally { b.disabled=false; }
    };
  }
  async function mount(root,data,showPreview=false) {
    if (!root?.isConnected) return;
    let result;
    try { result=await load({p_item:data.item.id}); }
    catch(e) {
      if (!root.isConnected) return;
      root.innerHTML='<section class="md-box"><b>Kufar</b><p role="alert"></p>'+button('Повторить','retry')+'</section>';
      root.querySelector('[role="alert"]').textContent=errorText(e);
      bind(root,'retry',()=>mount(root,data,showPreview));
      return;
    }
    if (!root.isConnected) return;
    const item=result.items[0];
    data.kufar=item;
    if (!item) { root.replaceChildren();return; }
    const images=new Map((data.previewPhotos||[]).map(p=>[p.id,p]));
    const photoLabels={overall:'Общий вид',defect:'Дефект',box:'Упаковка'};
    const visiblePhotos=item.photos.map(id=>images.get(id)).filter(p=>p?.signed_url);
    const pictures=visiblePhotos.map((photo,index)=>{
      const label=photoLabels[photo.photo_type]||'Фото экземпляра';
      const download=new URL(photo.signed_url,document.baseURI);
      const ext=/[.]png$/i.test(photo.storage_path||'')?'png':'jpg';
      download.searchParams.set('download',item.instance_code+'-'+(index+1)+'.'+ext);
      return '<figure><a href="'+esc(photo.signed_url)+'" target="_blank" rel="noopener noreferrer"><img loading="lazy" src="'+esc(photo.signed_url)+
        '" alt="'+esc(label)+'"></a><figcaption><a href="'+esc(download.href)+'" aria-label="Скачать фото · '+esc(label)+'">Скачать</a></figcaption></figure>';
    }).join('');
    const warranty=warrantyFor(data.item);
    const coverSlot=canExport(item)?'<figure class="kufar-cover" data-cover><figcaption>Первая фотография · характеристики и гарантия</figcaption><span role="status">Готовлю обложку…</span></figure>':'';
    const preview=!item.issue ? '<details class="kufar-preview"'+(showPreview?' open':'')+'><summary>Предпросмотр объявления</summary>'+
      '<p><b>'+esc(item.title)+'</b> · '+esc(price(item))+'</p><p class="kufar-description">'+esc(item.description)+'</p><p>Гарантия · '+esc(warranty)+'</p><div class="kufar-pictures">'+coverSlot+pictures+'</div>'+
      (visiblePhotos.length<item.photo_count?'<p role="status">Загружено фото '+visiblePhotos.length+' из '+item.photo_count+'. '+button('Повторить загрузку','photos')+'</p>':'')+
      (canExport(item)?button('Скачать комплект','export'):'')+button('Скопировать описание','copy')+'<span data-copied role="status"></span></details>' : '';
    const liveLink=listingLink(item);
    const removal=result.owner && liveLink ? '<p>Когда площадка снимет объявление, можно отметить это в CRM.</p>'+button('Отметить снятие','removed') : '';
    root.innerHTML='<section class="md-box kufar-pane"><div class="crm-workspace-heading"><h4>Kufar</h4>'+help(removal)+'</div>'+
      '<strong>'+esc(labels[item.stage])+'</strong>'+(item.issue?'<p>'+esc(item.issue)+'</p>':'')+
      (liveLink?'<p>'+liveLink+'</p>':'<p class="kufar-note">Публичная ссылка появится после подтверждения объявления.</p>')+
      createLink(item)+preview+'<p class="kufar-error" role="alert"></p></section>';
    let pending;
    const prepare=()=>pending ||= materials(item.id,item,data).catch(e=>{pending=null;throw e;});
    const details=root.querySelector('.kufar-preview');
    const slot=root.querySelector('[data-cover]');
    async function showCover(){
      if(!slot || !details.hasAttribute('open') || slot.querySelector('img')) return;
      try{
        const {cover}=await prepare();
        if(!slot.isConnected || slot.querySelector('img'))return;
        const img=document.createElement('img'),link=document.createElement('a');
        img.alt='Фото экземпляра с характеристиками и гарантией';img.src=cover;
        link.href=cover;link.download=item.instance_code+'-01.jpg';link.append(img);
        slot.prepend(link);slot.querySelector('[role="status"]').textContent='';
      }catch(e){if(slot.isConnected)slot.querySelector('[role="status"]').textContent=errorText(e);}
    }
    if(details && slot){details.ontoggle=showCover;if(showPreview)void showCover();}
    bindFill(root);
    bind(root,'export',async()=>download(await materials(item.id)));
    bind(root,'photos',()=>openItem(item.id,{kufarPreview:true}));
    bind(root,'copy',async()=>{
      await navigator.clipboard.writeText((item.description||'')+'\nГарантия · '+warranty);
      root.querySelector('[data-copied]').textContent=' Скопировано';
    });
    bind(root,'removed', async()=>{
      await rpc('markdown_kufar_record_v2',{p_item:item.id,p_revision:item.revision,p_url:item.listing_id,p_removed:true});
      await mount(root,data,showPreview);
    });
    if(showPreview) {
      root.scrollIntoView({block:'start'});
      root.querySelector('.kufar-preview > summary')?.focus({preventScroll:true});
    }
  }

  async function hub() {
    let dlg=document.querySelector('#markdown-kufar-dialog');
    if(!dlg){dlg=document.createElement('dialog');dlg.id='markdown-kufar-dialog';dlg.setAttribute('aria-labelledby','markdown-kufar-title');document.body.append(dlg);}
    if(dlg.open) return;
    dlg.innerHTML='<div class="kufar-head"><div class="crm-workspace-heading"><h2 id="markdown-kufar-title">Объявления Kufar</h2>'+help()+'</div>'+button('Закрыть','close')+'</div>'+
      '<div class="kufar-totals" hidden><button type="button" class="md-btn" data-view="ready">Подготовлено в CRM · <b></b></button> <button type="button" class="md-btn" data-view="live">Опубликовано на Kufar · <b></b></button></div>'+
      '<form class="kufar-filters"><label>Найти изделие<input type="search" name="query" placeholder="Название, артикул или код"></label>'+
      '<label>Состояние<select name="filter"><option value="all">Все изделия с фото</option><option value="live">Все опубликованные на Kufar</option>'+Object.entries(labels).filter(([v])=>v!=='published').map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join('')+
      '</select></label><button class="md-btn" type="submit">Показать</button></form>'+
      '<div class="kufar-list"></div><div class="kufar-pages">'+button('Назад','prev')+' <span data-page></span> '+button('Дальше','next')+'</div>'+
      '<p class="kufar-sync" role="status"></p><p class="kufar-error" role="alert"></p>'+button('Повторить загрузку','retry');
    const retry=dlg.querySelector('[data-k="retry"]');
    retry.hidden=true;
    dlg.showModal();
    const form=dlg.querySelector('form'),list=dlg.querySelector('.kufar-list'),error=dlg.querySelector('[role="alert"]');
    const totals=dlg.querySelector('.kufar-totals'),pages=dlg.querySelector('.kufar-pages');
    const prev=pages.querySelector('[data-k="prev"]'),next=pages.querySelector('[data-k="next"]');
    let offset=0,search='',filter='all',generation=0,lastSync=0,syncing=false,isOwner=false;
    async function reconcile(){
      if(!isOwner || syncing || Date.now()-lastSync<5000 || !dlg.open)return;
      syncing=true;lastSync=Date.now();
      const label=dlg.querySelector('.kufar-sync');
      label.textContent='Сверяю публикации с профилем Kufar…';
      const requestId=crypto.randomUUID();
      try{
        const matches=await new Promise((resolve,reject)=>{
          const timeout=setTimeout(()=>{window.removeEventListener('message',onMessage);reject(Error('Автоматическая сверка доступна через расширение Resanta → Kufar.'));},29000);
          function onMessage(event){
            if(event.source!==window || event.origin!==location.origin || event.data?.type!=='resanta-kufar-sync-result' || event.data.requestId!==requestId)return;
            clearTimeout(timeout);window.removeEventListener('message',onMessage);
            if(event.data.error)reject(Error(event.data.error));else resolve(event.data.matches||[]);
          }
          window.addEventListener('message',onMessage);
          window.postMessage({type:'resanta-kufar-sync',requestId},location.origin);
        });
        let added=0;
        for(const match of matches){
          try{
            await rpc('markdown_kufar_record_v2',{p_item:match.id,p_revision:match.revision,p_url:match.url,p_removed:false});
            window.postMessage({type:'resanta-kufar-synced',id:match.id},location.origin);
            added++;
          }catch(error){label.textContent='Не удалось сверить '+match.url+': '+errorText(error);}
        }
        if(added && dlg.open)await refresh();
        if(!label.textContent.startsWith('Не удалось'))label.textContent=added?'Новых публикаций: '+added:'Публикации сверены.';
      }catch(error){if(dlg.open)label.textContent=errorText(error);}
      finally{syncing=false;}
    }
    async function refresh() {
      const current=++generation;
      list.textContent='Загрузка…';error.textContent='';pages.hidden=true;retry.hidden=true;
      try{
        const result=await load({p_search:search,p_filter:filter,p_offset:offset,p_limit:pageSize});
        if(current!==generation || !list.isConnected || !dlg.open)return;
        isOwner=Boolean(result.owner);
        if(!result.items.length && offset>0){offset=Math.max(0,Math.floor(Math.max(result.total-1,0)/pageSize)*pageSize);return refresh();}
        const n=result.counts;
        const live=Number(n.published||0)+Number(n.update||0)+Number(n.withdraw||0);
        for (const tab of totals.querySelectorAll('[data-view]')) {
          tab.querySelector('b').textContent=tab.dataset.view==='ready' ? n.ready||0 : live;
          tab.setAttribute('aria-pressed',String(tab.dataset.view===filter));
        }
        totals.hidden=false;
        list.innerHTML=result.items.length?result.items.map(i=>{
          const link=listingLink(i);
          return '<div class="kufar-row"><button type="button" class="kufar-item" data-item="'+esc(i.id)+'"><span><strong>'+esc(i.title)+'</strong><small>'+
            esc(i.article)+' · '+esc(i.instance_code)+' · Фото '+i.photo_count+' · '+esc(labels[i.stage])+'</small></span><b>'+esc(price(i))+
            '</b></button>'+createLink(i)+'<span class="kufar-progress" role="status"></span>'+(link?'<div>'+link+'</div>':'')+'</div>';
        }).join(''):'По этому запросу изделий нет.';
        list.querySelectorAll('[data-item]').forEach(b=>b.onclick=()=>{dlg.close();openItem(b.dataset.item,{kufarPreview:true});});
        bindFill(list);
        pages.hidden=result.total<=pageSize;
        prev.disabled=offset===0;next.disabled=offset+pageSize>=result.total;
        pages.querySelector('[data-page]').textContent=(offset+1)+'–'+(offset+result.items.length)+' из '+result.total;
      }catch(e){if(current===generation&&list.isConnected&&dlg.open){list.textContent='';totals.hidden=true;error.textContent=errorText(e);retry.hidden=false;}}
    }
    function apply(){search=form.elements.query.value.trim();filter=form.elements.filter.value;offset=0;return refresh();}
    totals.querySelectorAll('[data-view]').forEach(tab=>tab.onclick=()=>{form.elements.filter.value=tab.dataset.view;apply();});
    form.onsubmit=e=>{e.preventDefault();apply();};form.elements.filter.onchange=apply;
    prev.onclick=()=>{offset=Math.max(0,offset-pageSize);refresh();};next.onclick=()=>{offset+=pageSize;refresh();};
    bind(dlg,'retry',refresh);
    bind(dlg,'close',()=>dlg.close());
    const onFocus=()=>{if(dlg.open){refresh();void reconcile();}};
    window.addEventListener('focus',onFocus);
    dlg.onclose=()=>{++generation;window.removeEventListener('focus',onFocus);dlg.replaceChildren();};
    await refresh();
    void reconcile();
  }
  return {hub,mount};
}
