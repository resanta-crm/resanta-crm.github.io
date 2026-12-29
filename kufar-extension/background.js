

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === 'prepare' && sender.url?.startsWith('https://resanta-crm.by/')) {
    const payload = message.payload;
    if (!payload?.id || !Number.isFinite(payload.price) || payload.price <= 0 ||
        !Array.isArray(payload.photos) || !payload.photos.length || !payload.photos.every(url =>
          /^https:\/\/[^/]+\.supabase\.co\/storage\/v1\/object\/sign\/markdown-photos\//.test(url))) {
      reply({error: 'Неверные данные объявления'});
      return;
    }
    const token = crypto.randomUUID();
    chrome.storage.session.set({['draft_' + token]: payload}).then(() => chrome.storage.local.set({['pending_' + payload.id]: {
      id: payload.id, revision: payload.revision, title: payload.title, price: payload.price, at: Date.now()
    }})).then(() => chrome.tabs.create({url: 'https://www.kufar.by/ain/create#resanta=' + token}, tab => {
      if (chrome.runtime.lastError) {
        chrome.storage.session.remove('draft_' + token);
        reply({error: chrome.runtime.lastError.message});
      } else reply({ok: true});
    })).catch(error => reply({error: error.message}));
    return true;
  }
  if (message.type === 'take' && sender.url?.startsWith('https://www.kufar.by/ain/create')) {
    const key = 'draft_' + message.token;
    chrome.storage.session.get(key).then(result => {
      chrome.storage.session.remove(key);
      reply({payload: result[key] || null});
    });
    return true;
  }
  if (message.type === 'photo' && sender.url?.startsWith('https://www.kufar.by/ain/create')) {
    const url = message.url;
    if (!/^https:\/\/[^/]+\.supabase\.co\/storage\/v1\/object\/sign\/markdown-photos\//.test(url)) {
      reply({error: 'Неверная ссылка на фото'});
      return;
    }
    fetch(url).then(async response => {
      if (!response.ok) throw Error('Фото недоступно');
      const blob = await response.blob();
      if (!['image/jpeg', 'image/png'].includes(blob.type) || blob.size > 10485760) throw Error('Неверный формат фото');
      const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
      reply({bytes, mime: blob.type});
    }).catch(error => reply({error: error.message}));
    return true;
  }
  if (message.type === 'sync' && sender.url?.startsWith('https://resanta-crm.by/')) {
    chrome.tabs.create({url:'https://www.kufar.by/account/my_ads/published',active:false}).then(tab => {
      const timer=setTimeout(()=>finish({error:'Профиль Kufar не ответил. Повторите сверку позже.'}),25000);
      function finish(result){
        clearTimeout(timer); chrome.runtime.onMessage.removeListener(onProfile);
        chrome.tabs.remove(tab.id).catch(()=>{}); reply(result);
      }
      async function onProfile(event, profileSender){
        if(event.type!=='profile' || profileSender.tab?.id!==tab.id ||
          !profileSender.url?.startsWith('https://www.kufar.by/account/my_ads/published'))return;
        try{
          const all=await chrome.storage.local.get(null);
          const pending=Object.entries(all).filter(([key])=>key.startsWith('pending_')).map(([,value])=>value);
          const ads=Array.isArray(event.ads)?event.ads:[];
          const used=new Set(),matches=[];
          const normalize=s=>String(s||'').toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();
          const tokens=s=>normalize(s).split(' ').filter(x=>x.length>2);
          for(const item of pending){
            if(!item?.id || !item.revision || !Number.isFinite(item.price))continue;
            const model=tokens(item.title).filter(x=>/[a-zа-я]/.test(x)&&/[0-9]/.test(x));
            const candidates=ads.filter(ad=>!used.has(ad.url) && Math.abs(Number(ad.price)-item.price)<0.005 &&
              (model.length ? model.some(x=>tokens(ad.title).includes(x)) :
                tokens(item.title).filter(x=>tokens(ad.title).includes(x)).length>=Math.min(3,tokens(item.title).length)));
            if(candidates.length!==1)continue;
            const ad=candidates[0];
            const competing=pending.filter(other=>other.id!==item.id && Math.abs(Number(other.price)-Number(ad.price))<0.005 &&
              (model.length ? model.some(x=>tokens(other.title).includes(x)) : normalize(other.title)===normalize(item.title)));
            if(competing.length)continue;
            used.add(ad.url); matches.push({id:item.id,revision:item.revision,url:ad.url});
          }
          finish({matches});
        }catch(error){finish({error:error.message});}
      }
      chrome.runtime.onMessage.addListener(onProfile);
    }).catch(error=>reply({error:error.message}));
    return true;
  }
  if (message.type === 'synced' && sender.url?.startsWith('https://resanta-crm.by/') &&
      /^[0-9a-f-]{36}$/.test(message.id||'')) {
    chrome.storage.local.remove('pending_' + message.id).then(()=>reply({ok:true}));
    return true;
  }
});
