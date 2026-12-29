// UI for the Vitebsk markdown pilot. All permissions and export rules are checked on the server.
export function kufarUi({rpc, openItem, money, esc, serviceUrl}) {
  const states = {
    draft:'Черновик', awaiting_tariff:'В очереди · ждёт согласования тарифа',
    queued:'Передано в выгрузку · ждём отчёта Kufar', published:'Опубликовано на Kufar',
    rejected:'Kufar отклонил объявление', blocked:'Требует внимания'
  };
  const load = () => rpc('markdown_kufar_pilot_v1');
  const message = error => error?.message || String(error);
  const localDate = value => String(value).split('-').reverse().join('.');
  function btn(label, action, primary = false) {
    return '<button type="button" class="md-btn' + (primary ? ' primary' : '') + '" data-k="' + action + '">' + label + '</button>';
  }
  function bind(root, action, fn) {
    const b = root.querySelector('[data-k="' + action + '"]');
    if (!b) return;
    b.onclick = async () => {
      b.disabled = true;
      const error = root.querySelector('[role="alert"]');
      if (error) error.textContent = '';
      try { await fn(); }
      catch (e) { if (error) error.textContent = message(e); }
      finally { b.disabled = false; }
    };
  }
  function chooseStatus() {
    return '<option value="published">Опубликовано</option><option value="rejected">Отклонено</option>';
  }
  const alertBox = '<p role="alert" class="kufar-error"></p>';

  async function mount(root, data) {
    if (!root?.isConnected) return;
    let pilot;
    try { pilot = await load(); }
    catch (e) {
      if (!root.isConnected) return;
      root.innerHTML = '<div class="md-box"><b>Kufar</b><p role="alert"></p>' + btn('Повторить', 'retry') + '</div>';
      root.querySelector('[role="alert"]').textContent = message(e);
      bind(root,'retry',() => mount(root,data));
      return;
    }
    if (!root.isConnected) return;
    const item = pilot.items.find(row => row.id === data.item.id);
    data.kufar = item;
    if (!item) { root.replaceChildren(); return; }
    const changed = item.issue === 'Проверьте состояние по обновлённому описанию';
    const photoMap = new Map((data.previewPhotos || []).map(p => [p.id, p]));
    const pictures = item.photos.map(id => photoMap.get(id)).filter(p => p?.signed_url)
      .map(p => '<img loading="lazy" src="' + esc(p.signed_url) + '" alt="' +
        esc(({overall:'Общий вид', defect:'Дефект', box:'Упаковка'})[p.photo_type]) + '">').join('');
    root.innerHTML = '<section class="md-box kufar-pane"><h4>Kufar · Витебск</h4><strong>' +
      esc(states[item.state]) + '</strong>' + (item.issue ? '<p>' + esc(item.issue) + '</p>' : '') +
      '<details><summary>Предпросмотр объявления</summary><p><b>' + esc(item.title) + '</b> · ' +
      money(item.price) + '</p><p>' + (item.condition === 2 ? 'Новое' : 'Б/у') + '</p><p class="kufar-description">' +
      esc(item.description) + '</p><div class="kufar-pictures">' + pictures + '</div></details>' +
      (changed ? '<label>Уточните состояние<select name="condition"><option value="">Выбрать</option><option value="1">Б/у</option><option value="2">Новое</option></select></label>' : '') +
      (item.state === 'published' ? '<p><a target="_blank" rel="noopener noreferrer" href="' + esc(item.report) + '">Открыть на Kufar</a></p>' : '') +
      (item.state === 'rejected' ? '<p>' + esc(item.report) + '</p>' : '') +
      '<div class="md-actions">' + ((!item.queued || changed || item.state === 'rejected') && (!item.issue || changed) ? btn('Отправить на Kufar','send',true) : '') +
      (item.queued ? btn('Убрать из выгрузки','withdraw') : '') + '</div>' +
      (pilot.owner && pilot.enabled && item.queued && !item.issue ? '<details><summary>Зафиксировать ответ Kufar</summary><label>Результат по отчёту партнёрского кабинета<select name="state">' + chooseStatus() +
        '</select></label><label>Ссылка на объявление или причина отклонения<input name="note" maxlength="500"></label>' + btn('Сохранить результат','report') + '</details>' : '') + alertBox + '</section>';
    async function queue(send) {
      const field = root.querySelector('[name="condition"]');
      if (send && field && !field.value) throw Error('Выберите состояние по описанию экземпляра');
      await rpc('markdown_kufar_queue_v1',{p_item:item.id,p_send:send,p_revision:item.revision,p_condition:send && field ? Number(field.value) : null});
      await mount(root,data);
    }
    bind(root,'send',() => queue(true));
    bind(root,'withdraw',() => queue(false));
    bind(root,'report',async () => {
      await rpc('markdown_kufar_report_v1',{p_item:item.id,p_revision:item.revision,
        p_state:root.querySelector('[name="state"]').value,p_note:root.querySelector('[name="note"]').value.trim()});
      await mount(root,data);
    });
  }

  async function hub() {
    let dialog = document.querySelector('#markdown-kufar-dialog');
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'markdown-kufar-dialog';
      document.body.append(dialog);
      dialog.addEventListener('close', () => dialog.replaceChildren());
    }
    if (!dialog.open) dialog.showModal();
    dialog.innerHTML = '<div class="kufar-head"><h2>Пилот Kufar · Витебск</h2>' + btn('Закрыть','close') +
      '</div><div class="kufar-list" aria-live="polite">Загрузка…</div>' + alertBox;
    bind(dialog,'close',() => dialog.close());
    const list = dialog.querySelector('.kufar-list');
    let pilot;
    try { pilot = await load(); }
    catch (e) {
      if (!list.isConnected) return;
      list.textContent = message(e) + ' ';
      list.insertAdjacentHTML('beforeend',btn('Повторить','retry'));
      bind(dialog,'retry',hub);
      return;
    }
    if (!list.isConnected) return;
    list.innerHTML = '<p>' + (pilot.enabled ? 'Тариф согласован · ' + money(pilot.amount) + ' до ' + esc(localDate(pilot.until)) :
      'Автовыгрузка ждёт согласования стоимости тарифа.') + '</p>' +
      pilot.items.map(i => '<button class="kufar-row" type="button" data-item="' + esc(i.id) + '"><span><strong>' +
        esc(i.title) + '</strong><small>' + esc(i.instance_code) + ' · ' + esc(states[i.state]) + '</small></span><b>' +
        money(i.price) + '</b></button>').join('');
    list.querySelectorAll('[data-item]').forEach(b => b.onclick = () => { dialog.close(); openItem(b.dataset.item); });
    if (!pilot.owner) return;
    if (pilot.feed_key && pilot.enabled) {
      const url = new URL('/functions/v1/markdown-kufar/feed/' + pilot.feed_key + '.xml',serviceUrl()).href;
      list.insertAdjacentHTML('beforeend','<details><summary>Ссылка для партнёрского кабинета Kufar</summary><label>Добавьте эту ссылку в настройках импорта Kufar<input readonly value="' +
        esc(url) + '"></label></details>');
    }
    list.insertAdjacentHTML('beforeend','<details><summary>Согласовать стоимость тарифа</summary><form class="kufar-terms">' +
      '<label>Тариф по предложению Kufar<input name="offer" maxlength="250" required></label>' +
      '<label>Полная стоимость за период, BYN<input type="number" step="0.01" min="0" name="amount" required></label>' +
      '<label>Согласовать по дату включительно<input type="date" name="until" required></label>' +
      '<label>Телефон компании для объявлений<input type="tel" placeholder="+375…" name="phone" required></label>' +
      '<button class="md-btn" type="submit">Согласовать условия</button></form></details>');
    const form = list.querySelector('form');
    form.onsubmit = async ev => {
      ev.preventDefault();
      const f = new FormData(form), total = Number(f.get('amount')), until = f.get('until'), offer = f.get('offer').trim();
      if (!offer || !Number.isFinite(total) || !until) return;
      if (!confirm('Согласовать «' + offer + '» за ' + money(total) + ' до ' + localDate(until) + ' и открыть выгрузку для Kufar?')) return;
      const submit = form.querySelector('button');
      submit.disabled = true;
      try {
        await rpc('markdown_kufar_approve_terms_v1',{p_offer:offer,p_total:total,p_until:until,p_phone:f.get('phone').trim()});
        await hub();
      } catch (e) { dialog.querySelector('[role="alert"]').textContent = message(e); }
      finally { submit.disabled = false; }
    };
  }
  return {hub,mount};
}
