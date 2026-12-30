// Advisory rows never enter the task collection or the visit decision form.
(() => {
  'use strict';
  const date = value => value ? value.split('-').reverse().join('.') : 'нет даты';
  const number = value => Number(value).toLocaleString('ru-RU', {maximumFractionDigits: 3});
  const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
  const key = value => String(value || '').trim().replace(/^'+/, '').replace(/\s*\/\s*/g, '/').toLowerCase();
  const element = (tag, text, cls) => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };

  function balance(item, prefix, place) {
    const qty = item[prefix === 'v' ? 'v' : 'ch'];
    const days = item[prefix + 'days'];
    const fresh = item[prefix + 'f'];
    const label = qty == null ? 'нет данных' : number(qty) + ' шт.';
    const daysLabel = days == null ? 'Недостаточно данных для прогноза'
      : (days > 0 && days < 1 ? 'менее 1' : number(days)) + ' дн.';
    const forecast = fresh ? daysLabel : 'данные устарели' + (days == null ? '' : ' · на дату отчёта ' + daysLabel);
    return element('div', place + ' · ' + label + ' · ' + forecast, item[prefix + 'l'] ? 'csa-low' : '');
  }

  function show(slot, items) {
    slot.replaceChildren();
    slot.hidden = !items.length;
    if (!items.length) return;
    const first = items[0];
    const title = ['Мало запаса · ' + items.length + ' поз.', first.vip && 'VIP', first.falling && 'Падение продаж']
      .filter(Boolean).join(' · ');
    const box = document.createElement('details');
    box.className = 'csa-panel';
    box.open = !slot.hasAttribute('data-stock-compact');
    box.append(element('summary', title));
    box.append(element('div', 'К визиту · Группа A · Запас до 14 дней · Отчёт не требуется', 'csa-note'));
    box.append(element('div', 'Витебск на ' + date(first.vd) + ' · Чехов на ' + date(first.cd), 'csa-note'));
    const estimate = first.actual < 90 ? ' · оценочно, ежедневных отчётов ' + first.actual + ' из 90' : '';
    box.append(element('div', 'Запас по продажам Витебска за 90 дней по ' + date(first.through) + estimate, 'csa-note'));
    let list = box;
    items.forEach((item, index) => {
      const row = element('div', '', 'csa-row');
      row.append(element('strong', item.sku + ' · ' + (item.product || 'Товар')));
      row.append(balance(item, 'v', 'Витебск'), balance(item, 'c', 'Чехов'), element('div', item.action));
      list.append(row);
      if (index === 3 && items.length > 4) {
        const rest = document.createElement('details');
        rest.append(element('summary', 'Ещё ' + (items.length - 4) + ' поз.'));
        box.append(rest);
        list = rest;
      }
    });
    slot.append(box);
  }

  function mark(card, items) {
    const bySku = new Map(items.map(item => [key(item.sku), item]));
    for (const row of card.querySelectorAll('[data-master-skus]')) {
      const match = decodeURIComponent(row.dataset.masterSkus).split('|').map(sku => bySku.get(key(sku))).find(Boolean);
      row.classList.toggle('csa-mark', Boolean(match));
      row.querySelector('.csa-flag')?.remove();
      if (match) row.firstElementChild.append(element('b', ' ↓ Остаток · ' + match.sku, 'csa-flag'));
    }
  }

  async function mount(root) {
    const slots = [...root.querySelectorAll('[data-stock-client]')];
    const ids = [...new Set(slots.map(s => s.dataset.stockClient).filter(id => uuid.test(id)))];
    if (!ids.length || typeof db === 'undefined') return;
    const actor = currentProfile?.id;
    if (!actor) return;
    try {
      const {data, error} = await db.rpc('crm_stock_advice_v1', {p_clients: ids});
      if (error) throw error;
      if (actor !== currentProfile?.id) return;
      for (const slot of slots) {
        if (!slot.isConnected || !root.contains(slot)) continue;
        const items = data?.[slot.dataset.stockClient] || [];
        show(slot, items);
        if (slot.hasAttribute('data-stock-card')) mark(root, items);
      }
    } catch (error) {
      console.warn('Остатки клиента недоступны', error.message);
    }
  }

  function visit(containerId, clientId) {
    const host = document.getElementById(containerId);
    if (!host) return;
    const id = containerId + '-stock';
    document.getElementById(id)?.remove();
    if (!uuid.test(clientId)) return;
    const wrapper = document.createElement('div');
    wrapper.id = id;
    const slot = document.createElement('div');
    slot.dataset.stockClient = clientId;
    wrapper.append(slot);
    host.before(wrapper);
    void mount(wrapper);
  }

  window.crmStockAdvice = {mount, visit};
})();
