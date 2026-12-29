// An inventory row represents one physical unit with customer-facing photographs.
export function kufarUi({rpc, openItem, money, esc}) {
  const labels = {
    ready:'Готово к подаче', incomplete:'Дополнить карточку', published:'Опубликовано',
    update:'Обновить на Kufar', withdraw:'Снять с Kufar'
  };
  const pageSize = 30;
  const load = (args = {}) => rpc('markdown_kufar_inventory_v2',args);
  const errorText = e => e?.message || String(e);
  const price = item => item.price == null ? 'Цена на согласовании' : money(item.price);
  const linkFor = item => 'https://www.kufar.by/item/' + encodeURIComponent(item.listing_id);
  const instructions = '<p>Товар филиала · контакт Евгений · только сообщения в чате Kufar.</p>';
  const marketHelp = '<details><summary>Как подать объявление</summary><p>Для товаров филиала нужен профиль компании. В форме Kufar выберите «Только сообщения» и «Без увеличения просмотров». Если площадка покажет стоимость размещения, согласуйте её с Александром до подачи.</p>' +
    '<p>Стандартная автовыгрузка Kufar включает телефон продавца в описание. Для этого раздела она отключена.</p>' +
    '<a href="https://helpcenter.kufar.by/knowledge_base/item/275461" target="_blank" rel="noopener noreferrer">Правила Kufar</a></details>';
  function button(label, action) {
    return '<button type="button" class="md-btn" data-k="' + action + '">' + label + '</button>';
  }
  function bind(root, action, fn) {
    const b = root.querySelector('[data-k="' + action + '"]');
    if (!b) return;
    b.onclick = async () => {
      b.disabled = true;
      const error = root.querySelector('[role="alert"]');
      if (error) error.textContent='';
      try { await fn(); }
      catch(e) { if (error?.isConnected) error.textContent = errorText(e); }
      finally { b.disabled=false; }
    };
  }
  async function mount(root,data) {
    if (!root?.isConnected) return;
    let result;
    try { result=await load({p_item:data.item.id}); }
    catch(e) {
      if (!root.isConnected) return;
      root.innerHTML='<section class="md-box"><b>Kufar</b><p role="alert"></p>'+button('Повторить','retry')+'</section>';
      root.querySelector('[role="alert"]').textContent=errorText(e);
      bind(root,'retry',()=>mount(root,data));
      return;
    }
    if (!root.isConnected) return;
    const item=result.items[0];
    data.kufar=item;
    if (!item) { root.replaceChildren();return; }
    const images = new Map((data.previewPhotos||[]).map(p=>[p.id,p]));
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
    const materialsReady=!item.issue && visiblePhotos.length>0;
    const photoRetry=!item.issue && visiblePhotos.length<item.photo_count ?
      '<p>Доступно фото · '+visiblePhotos.length+' из '+item.photo_count+' '+button('Загрузить ещё раз','photos')+'</p>' : '';
    const preview=materialsReady ?
      '<details><summary>Материалы объявления · фото '+visiblePhotos.length+'</summary><p><b>'+esc(item.title)+'</b> · '+
      price(item)+'</p><p class="kufar-description">'+esc(item.description)+'</p><div class="kufar-pictures">'+pictures+
      '</div>'+button('Скопировать описание','copy')+'<span data-copied role="status"></span></details>' : '';
    const liveLink=item.listing_id ? '<p><a target="_blank" rel="noopener noreferrer" href="'+esc(linkFor(item))+'">Открыть объявление на Kufar</a></p>' : '';
    const record = result.owner && materialsReady && item.stage!=='published' ?
      '<details><summary>Зафиксировать публикацию</summary><form data-record><label>Ссылка на действующее объявление компании<input type="url" required name="url" placeholder="https://www.kufar.by/item/…" value="'+(item.listing_id?esc(linkFor(item)):'')+'"></label>'+
      '<label class="kufar-check"><input type="checkbox" required>В объявлении выбран способ связи «Только сообщения»</label>'+
      '<button class="md-btn" type="submit">Сохранить ссылку</button></form></details>' : '';
    root.innerHTML='<section class="md-box kufar-pane"><h4>Kufar</h4><strong>'+esc(labels[item.stage])+'</strong>'+
      (item.issue?'<p>'+esc(item.issue)+'</p>':'')+instructions+liveLink+photoRetry+preview+
      (materialsReady && item.stage==='ready'?'<p><a href="https://www.kufar.by/ain/create" target="_blank" rel="noopener noreferrer">Открыть форму Kufar в профиле компании</a></p>'+marketHelp:'')+record+
      (result.owner && item.listing_id ? '<details><summary>Снятие объявления</summary><p>Зафиксируйте снятие после того, как объявление исчезнет с площадки.</p>'+button('Подтвердить снятие','removed')+'</details>':'')+
      '<p class="kufar-error" role="alert"></p></section>';
    bind(root,'photos',()=>openItem(item.id));
    bind(root,'copy',async()=>{
      await navigator.clipboard.writeText(item.description||'');
      root.querySelector('[data-copied]').textContent=' Скопировано';
    });
    const form=root.querySelector('[data-record]');
    if(form) form.onsubmit=async ev=>{
      ev.preventDefault();const submit=form.querySelector('button');submit.disabled=true;
      try {
        await rpc('markdown_kufar_record_v2',{p_item:item.id,p_revision:item.revision,p_url:form.elements.url.value.trim()});
        await mount(root,data);
      } catch(e) {root.querySelector('[role="alert"]').textContent=errorText(e);}
      finally {submit.disabled=false;}
    };
    bind(root,'removed', async()=>{
      await rpc('markdown_kufar_record_v2',{p_item:item.id,p_revision:item.revision,p_url:item.listing_id,p_removed:true});
      await mount(root,data);
    });
  }

  async function hub() {
    let dlg=document.querySelector('#markdown-kufar-dialog');
    if(!dlg){dlg=document.createElement('dialog');dlg.id='markdown-kufar-dialog';document.body.append(dlg);}
    if(dlg.open) return;
    dlg.innerHTML='<div class="kufar-head"><h2>Уценка на Kufar</h2>'+button('Закрыть','close')+'</div>'+instructions+
      '<p>Экземпляры с фото попадают сюда автоматически. Для подачи нужны утверждённая цена и описание состояния.</p>'+
      '<form class="kufar-filters"><label>Найти изделие<input type="search" name="query" placeholder="Название, артикул или код"></label>'+
      '<label>Состояние<select name="filter"><option value="all">Все</option>'+Object.entries(labels).map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join('')+
      '</select></label><button class="md-btn" type="submit">Показать</button></form><p data-totals aria-live="polite"></p>'+
      '<div class="kufar-list"></div><div class="kufar-pages">'+button('Назад','prev')+' <span data-page></span> '+button('Дальше','next')+'</div>'+
      marketHelp+'<p class="kufar-error" role="alert"></p>';
    dlg.showModal();
    const form=dlg.querySelector('form'),list=dlg.querySelector('.kufar-list'),error=dlg.querySelector('[role="alert"]');
    const pages=dlg.querySelector('.kufar-pages'),prev=pages.querySelector('[data-k="prev"]'),next=pages.querySelector('[data-k="next"]');
    let offset=0,search='',filter='all',generation=0;
    async function refresh() {
      const current=++generation;
      list.textContent='Загрузка…';error.textContent='';pages.hidden=true;
      try{
        const result=await load({p_search:search,p_filter:filter,p_offset:offset,p_limit:pageSize});
        if(current!==generation || !list.isConnected || !dlg.open)return;
        if(!result.items.length && offset>0){offset=Math.max(0,Math.floor(Math.max(result.total-1,0)/pageSize)*pageSize);return refresh();}
        const n=result.counts;
        dlg.querySelector('[data-totals]').textContent='Готовы к подаче · '+(n.ready||0)+'　На Kufar · '+(Number(n.published||0)+Number(n.update||0)+Number(n.withdraw||0))+
          (n.incomplete?'　Дополнить · '+n.incomplete:'')+(n.update?'　Обновить · '+n.update:'')+(n.withdraw?'　Снять · '+n.withdraw:'');
        list.innerHTML=result.items.length?result.items.map(i=>'<button type="button" class="kufar-row" data-item="'+esc(i.id)+'"><span><strong>'+
          esc(i.title)+'</strong><small>'+esc(i.article)+' · '+esc(i.instance_code)+' · Фото '+i.photo_count+' · '+esc(labels[i.stage])+
          '</small></span><b>'+price(i)+'</b></button>').join(''):'По этому запросу изделий нет.';
        list.querySelectorAll('[data-item]').forEach(b=>b.onclick=()=>{dlg.close();openItem(b.dataset.item);});
        pages.hidden=result.total<=pageSize;
        prev.disabled=offset===0;next.disabled=offset+pageSize>=result.total;
        pages.querySelector('[data-page]').textContent=(offset+1)+'–'+(offset+result.items.length)+' из '+result.total;
      }catch(e){if(current===generation&&list.isConnected){list.textContent='';error.textContent=errorText(e);}}
    }
    function apply(){search=form.elements.query.value.trim();filter=form.elements.filter.value;offset=0;return refresh();}
    form.onsubmit=e=>{e.preventDefault();apply();};form.elements.filter.onchange=apply;
    prev.onclick=()=>{offset=Math.max(0,offset-pageSize);refresh();};next.onclick=()=>{offset+=pageSize;refresh();};
    bind(dlg,'close',()=>dlg.close());
    const onFocus=()=>{if(dlg.open)refresh();};
    window.addEventListener('focus',onFocus);
    dlg.onclose=()=>{++generation;window.removeEventListener('focus',onFocus);dlg.replaceChildren();};
    await refresh();
  }
  return {hub,mount};
}
