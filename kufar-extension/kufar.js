(async()=>{
  const token=location.hash.match(/^#resanta=([a-f0-9-]{36})$/)?.[1];
  if(!token)return;
  history.replaceState(null,'',location.pathname+location.search);
  const {payload}=await chrome.runtime.sendMessage({type:'take',token});
  if(!payload)return;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function wait(fn,label){
    for(let i=0;i<80;i++){const value=fn();if(value)return value;await sleep(200);}
    throw Error(label+' не найдено');
  }
  function set(el,value){
    const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));
    el.dispatchEvent(new Event('change',{bubbles:true}));
  }
  const exact=(value,root=document)=>[...root.querySelectorAll('button,label,[role="option"],div,span')]
    .filter(el=>el.textContent?.trim()===value&&el.getClientRects().length)
    .sort((a,b)=>a.querySelectorAll('*').length-b.querySelectorAll('*').length)[0];
  function categoryFor(item){
    const a=String(item.article||''),t=String(item.title||'').toLocaleLowerCase('ru');
    if(a.startsWith('65/'))return {name:'Строительное оборудование',type:'Сварочное оборудование'};
    if(a.startsWith('63/'))return {name:'Электроснабжение',type:'Электрооборудование и приборы'};
    if(a.startsWith('70/')||a.startsWith('900/70/'))return {name:'Садовая техника',
      type:/триммер|кусторез/.test(t)?'Триммеры':/пила/.test(t)?'Электро- и бензопилы':
        /газонокосил/.test(t)?'Газонокосилки':/насос/.test(t)?'Насосы':'Прочее'};
    if(a.startsWith('67/'))return {name:'Климатическая техника'};
    return null;
  }
  async function chooseCategory(c){
    (await wait(()=>exact('Выбрать категорию')||exact('Изменить категорию'),'Выбор категории')).click();
    const search=await wait(()=>document.querySelector('input[placeholder="Поиск по названию категории"]'),'Поиск категории');
    set(search,c.name);
    (await wait(()=>exact(c.name,document.querySelector('[role="dialog"]')||document),'Категория '+c.name)).click();
    await wait(()=>exact('Изменить категорию'),'Подтверждение категории');
    if(c.type){
      (await wait(()=>document.querySelector('[data-testid="base-dropdown-ui"]'),'Тип изделия')).click();
      (await wait(()=>exact(c.type,document.querySelector('[data-testid="dropdown-popup-ui"]')||document),'Тип '+c.type)).click();
    }
  }
  function description(item){
    const lines=String(item.description||'').replace(/\r/g,'').split('\n').map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
    const facts=(item.facts||[]).filter(f=>f?.label&&f?.value).map(f=>f.label+': '+f.value);
    return [...new Set([item.title,'Артикул: '+item.article,...facts,...lines,
      'Фото конкретного экземпляра. Подробности состояния и комплектности — на фото.',
      'Гарантия: '+item.warranty+'.'])].join('\n').slice(0,4000);
  }
  const status=document.createElement('div');
  status.setAttribute('role','status');
  status.style.cssText='position:fixed;z-index:2147483647;bottom:16px;left:16px;max-width:460px;background:#fff;padding:14px;border:1px solid #bbb;border-radius:8px;color:#17212b';
  status.textContent='Заполняю объявление из CRM…';document.body.append(status);
  try{
    const category=categoryFor(payload);
    if(category)await chooseCategory(category);
    set(await wait(()=>document.querySelector('#subject'),'Название'),payload.title.slice(0,50));
    set(await wait(()=>document.querySelector('#body'),'Описание'),description(payload));
    set(await wait(()=>document.querySelector('input[placeholder="Например: 0.99"]'),'Цена'),payload.price.toFixed(2));
    const privateButton=exact('Частное лицо');if(privateButton)privateButton.click();
    const used=exact('Б/у');
    if(used)used.click();
    else if(category)throw Error('Состояние «Б/у» не найдено');
    (await wait(()=>[...document.querySelectorAll('label')].find(x=>x.textContent.includes('Только сообщения')),'Только сообщения')).click();
    const installments=document.querySelector('[role="switch"][aria-checked="true"]');
    if(installments&&installments.closest('div')?.parentElement?.textContent?.includes('Куфар Рассрочка'))installments.click();
    const photos=await Promise.all(payload.photos.slice(0,payload.cover?8:9).map(async(url,i)=>{
      const result=await chrome.runtime.sendMessage({type:'photo',url});
      if(result?.error)throw Error(result.error);
      return new File([new Uint8Array(result.bytes)],'photo-'+(i+2)+(result.mime==='image/png'?'.png':'.jpg'),{type:result.mime});
    }));
    if(payload.cover){
      const blob=await(await fetch(payload.cover)).blob();
      if(blob.type!=='image/jpeg'||blob.size>10485760)throw Error('Инфографика превышает лимит Kufar');
      photos.unshift(new File([blob],'photo-1-infographic.jpg',{type:'image/jpeg'}));
    }
    const input=await wait(()=>document.querySelector('input[type="file"]'),'Фотографии');
    const transfer=new DataTransfer();photos.forEach(photo=>transfer.items.add(photo));
    input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    const noPromo=exact('Без увеличения просмотров');if(noPromo)noPromo.click();
    status.textContent=category?.type?'Проверьте категорию, состояние, фото и цену. «Подать объявление» нажимаете вы.':
      category?'Выберите тип изделия в категории. Фото, описание и цена заполнены.':
      'Категорию и состояние нужно выбрать вручную. Фото, описание и цена заполнены.';
  }catch(error){status.textContent='Не удалось заполнить объявление: '+error.message;}
})();
