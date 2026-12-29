(async () => {
  const token = new URL(location.href).hash.match(/^#resanta=([a-f0-9-]{36})$/)?.[1];
  if (!token) return;
  history.replaceState(null, '', location.pathname + location.search);
  const {payload} = await chrome.runtime.sendMessage({type: 'take', token});
  if (!payload) return;
  const wait = async find => {
    for (let attempt = 0; attempt < 50; attempt++) {
      const element = find();
      if (element) return element;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw Error('Форма Kufar не загрузилась');
  };
  const set = (element, value) => {
    const descriptor = Object.getOwnPropertyDescriptor(
      element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value');
    descriptor.set.call(element, value);
    element.dispatchEvent(new Event('input', {bubbles: true}));
    element.dispatchEvent(new Event('change', {bubbles: true}));
  };
  const status = document.createElement('div');
  status.textContent = 'Заполняю объявление из CRM…';
  status.style.cssText = 'position:fixed;z-index:2147483647;bottom:16px;left:16px;background:#fff;padding:14px;border:1px solid #bbb;border-radius:8px;color:#17212b';
  document.body.append(status);
  try {
    set(await wait(() => document.querySelector('#subject')), payload.title.slice(0, 50));
    set(await wait(() => document.querySelector('#body')), payload.description + '\nГарантия: ' + payload.warranty);
    const price = await wait(() => document.querySelector('input[placeholder="Например: 0.99"]'));
    set(price, payload.price.toFixed(2));
    const message = [...document.querySelectorAll('label')].find(label => label.textContent.includes('Только сообщения'));
    if (!message) throw Error('Выбор «Только сообщения» не найден');
    message.click();
    const images = await Promise.all(payload.photos.slice(0, 9).map(async (url, index) => {
      const result = await chrome.runtime.sendMessage({type: 'photo', url});
      if (result.error) throw Error(result.error);
      return new File([new Uint8Array(result.bytes)], 'photo-' + (index + 1) + (result.mime === 'image/png' ? '.png' : '.jpg'), {type: result.mime});
    }));
    const input = await wait(() => document.querySelector('input[type="file"]'));
    const transfer = new DataTransfer();
    images.forEach(image => transfer.items.add(image));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles: true}));
    status.textContent = 'Данные переданы. Проверьте фото, категорию, цену и способ связи перед размещением.';
  } catch (error) {
    status.textContent = 'Не удалось заполнить объявление: ' + error.message;
  }
})();
