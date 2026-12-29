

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
    chrome.storage.session.set({['draft_' + token]: payload}).then(() => chrome.tabs.create({url: 'https://www.kufar.by/ain/create#resanta=' + token}, tab => {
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
});
