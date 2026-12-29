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
  const exact=(value,root=document)=>[...root.querySelectorAll('button,label,[role="option"],div,span,p,li')]
    .filter(el=>el.textContent?.trim()===value&&el.getClientRects().length)
    .sort((a,b)=>a.querySelectorAll('*').length-b.querySelectorAll('*').length)[0];
  function categoryFor(item){
    const a=String(item.article||''),t=String(item.title||'').toLocaleLowerCase('ru');
    const tool=type=>({name:'Строительный инструмент',type});
    const garden=type=>({name:'Садовая техника',type});
    if(a==='61/10/530')return tool('Измерительный инструмент');
    if(a==='74/4/13')return {name:'Сантехника и отопление',type:'Бойлеры и водонагреватели'};
    if(a==='74/4/7')return {name:'Сантехника и отопление',type:'Умывальники'};
    if(a.startsWith('65/')&&/свар/.test(t))return {name:'Строительное оборудование',type:'Сварочное оборудование'};
    if(a.startsWith('63/')&&/стабилизатор/.test(t))return {name:'Электроснабжение',type:'Электрооборудование и приборы'};
    if(a.startsWith('67/1/'))return {name:'Строительное оборудование',type:'Тепловые пушки'};
    if(a.startsWith('67/2/')||a.startsWith('67/3/')||a.startsWith('67/4/'))return {name:'Климатическая техника',type:'Обогреватели'};
    if(a.startsWith('68/2/')||a.startsWith('77/2/'))return {name:'Сантехника и отопление',type:'Насосы'};
    if(a.startsWith('71/3/'))return {name:'Мотоблоки и культиваторы',type:'Запчасти и сопутствующие товары'};
    if(a.startsWith('72/5/'))return tool('Рубанки');
    if(a.startsWith('72/6/'))return tool('Шлифовальные машины, болгарки');
    if(a.startsWith('75/'))return /шуруповерт/.test(t)?tool('Шуруповерты'):
      /фен/.test(t)?tool('Фены строительные'):/сабельная пила/.test(t)?tool('Циркулярные, сабельные пилы'):
      /шлифовальн/.test(t)?tool('Шлифовальные машины, болгарки'):/лобзик/.test(t)?tool('Лобзики'):null;
    if(a.startsWith('70/')||a.startsWith('900/70/')){
      if(/культиватор/.test(t))return {name:'Мотоблоки и культиваторы',type:'Культиваторы'};
      if(/триммер|кусторез/.test(t))return garden('Триммеры');
      if(/бензопила|цепная пила|электропила/.test(t))return garden('Электро- и бензопилы');
      if(/газонокосил/.test(t))return garden('Газонокосилки');
      if(/мотопомп/.test(t))return garden('Насосы');
      if(/опрыскиватель|дровокол/.test(t))return garden('Прочее');
      if(/мойка/.test(t))return {name:'Строительное оборудование',type:'Пылесосы промышленные, очистители'};
    }
    if(a.startsWith('74/2/')&&/зернодробилка/.test(t))return garden('Прочее');
    return null;
  }
  async function chooseCategory(c){
    (await wait(()=>exact('Выбрать категорию')||exact('Изменить категорию'),'Выбор категории')).click();
    const search=await wait(()=>document.querySelector('input[placeholder="Поиск по названию категории"]'),'Поиск категории');
    set(search,c.name);
    (await wait(()=>exact(c.name,document.querySelector('[role="dialog"]')||document),'Категория '+c.name)).click();
    await wait(()=>exact('Изменить категорию'),'Подтверждение категории');
    const direct=[...document.querySelectorAll('[role="button"],button')]
      .find(el=>el.textContent?.trim()===c.type&&el.getClientRects().length);
    if(direct)direct.click();
    else {
      (await wait(()=>document.querySelector('[data-testid="base-dropdown-ui"]'),'Тип изделия')).click();
      (await wait(()=>exact(c.type,document.querySelector('[data-testid="dropdown-popup-ui"]')||document),'Тип '+c.type)).click();
    }
    await wait(()=>[...document.querySelectorAll('button,[role="button"],[data-testid="base-dropdown-ui"]')]
      .some(el=>el.textContent?.trim()===c.type &&
        (el.getAttribute('data-testid')==='base-dropdown-ui'||/filled-green/.test(el.className))),
    'Подтверждение типа «'+c.type+'»');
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
    await sleep(900);
    const newAd=exact('Создать новое');
    if(document.body.innerText.includes('У вас есть черновик')&&newAd){
      newAd.click();
      await wait(()=>!document.body.innerText.includes('Хотите продолжить?'),'Новое объявление');
    }
    const category=categoryFor(payload);
    if(!category)throw Error('Для этого изделия категория Kufar ещё не проверена. Фото и описание не переданы.');
    await chooseCategory(category);
    await sleep(1000);
    if(document.body.innerText.includes('Достигнут лимит бесплатных объявлений'))
      throw Error('Kufar требует платный пакет для этой категории. Фото и описание не переданы; оплата не выбиралась.');
    set(await wait(()=>document.querySelector('#subject'),'Название'),payload.title.slice(0,50));
    set(await wait(()=>document.querySelector('#body'),'Описание'),description(payload));
    set(await wait(()=>document.querySelector('input[placeholder="Например: 0.99"]'),'Цена'),payload.price.toFixed(2));
    const privateButton=exact('Частное лицо');if(privateButton)privateButton.click();
    (await wait(()=>exact('Б/у'),'Состояние «Б/у»')).click();
    (await wait(()=>exact('Без торга'),'Цена без торга')).click();
    (await wait(()=>[...document.querySelectorAll('label')].find(x=>x.textContent.includes('Только сообщения')),'Только сообщения')).click();
    const installmentSwitch=()=>[...document.querySelectorAll('[role="switch"]')].find(el=>{
      for(let p=el.parentElement,i=0;p&&i<4;p=p.parentElement,i++){
        const label=p.textContent?.trim()||'';
        if(label.includes('Добавить Куфар Рассрочку')&&label.length<1200)return true;
      }
      return false;
    });
    const installments=await wait(installmentSwitch,'Переключатель рассрочки');
    if(installments.getAttribute('aria-checked')==='true')installments.click();
    await wait(()=>installmentSwitch()?.getAttribute('aria-checked')==='false','Отключение рассрочки');
    (await wait(()=>exact('Без увеличения просмотров'),'Бесплатное продвижение')).click();
    try{await wait(()=>!document.body.innerText.includes('К оплате:'),'Отключение платного продвижения');}
    catch{throw Error('Kufar всё ещё показывает оплату. Фото не переданы, платные услуги не подтверждены.');}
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
    status.textContent='Категория и тип выбраны. Проверьте фото и цену; «Подать объявление» нажимаете вы. Платные услуги не выбраны.';
  }catch(error){status.textContent='Не удалось заполнить объявление: '+error.message;}
})();
