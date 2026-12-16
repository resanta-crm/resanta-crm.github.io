const views = {
  positions: 'Позиции',
  hypotheses: 'Гипотезы',
  recommendations: 'Рекомендации',
  quality: 'Качество данных',
  tracking: 'Журнал решений',
};
const states = {unresolved: 'Позиция не определена', missing: 'Нет наблюдения', error: 'Ошибка сбора'};
const actions = {approved: 'Согласована проверка', deferred: 'Отложено'};
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const count = value => Number(value || 0).toLocaleString('ru-RU');
const date = value => value ? new Date(value).toLocaleString('ru-RU', {
  timeZone: 'Europe/Minsk', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
}) : '—';
const money = value => value == null ? '—' : Number(value).toLocaleString('ru-RU', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
}) + ' BYN';
const staleCard = value => !value || Date.now() - Date.parse(value) > 3 * 86400000;
const availability = value => value === true ? 'Есть' : value === false ? 'Нет' : '—';
const table = (labels, rows) => '<div class="tla-table"><table><thead><tr>' +
  labels.map(label => '<th scope="col">' + label + '</th>').join('') +
  '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>';

function productLink(row) {
  let link;
  try { link = new URL(row.product_url); } catch { return esc(row.product_name); }
  if (link.protocol !== 'https:' || !['21vek.by', 'www.21vek.by'].includes(link.hostname)) {
    return esc(row.product_name);
  }
  return '<a href="' + esc(link.href) + '" target="_blank" rel="noopener noreferrer">' +
    esc(row.product_name) + '</a>';
}

function historyChart(points) {
  const values = points.filter(point => Number(point.position) > 0);
  if (!values.length) return '<p>За последние 35 дней точные позиции по этой фразе отсутствуют.</p>';
  const last = Math.max(...values.map(point => point.position), 1);
  const x = index => 24 + index * 456 / Math.max(points.length - 1, 1);
  const y = value => 18 + (Number(value) - 1) * 112 / Math.max(last - 1, 1);
  const data = points.map((point, index) => {
    if (!(Number(point.position) > 0)) return '';
    const previous = points[index - 1];
    const elapsed = previous ? Date.parse(point.observed_at) - Date.parse(previous.observed_at) : Infinity;
    const line = Number(previous?.position) > 0 && elapsed <= 36 * 3600000
      ? '<line x1="' + x(index - 1) + '" y1="' + y(previous.position) +
        '" x2="' + x(index) + '" y2="' + y(point.position) + '"></line>' : '';
    return line + '<circle cx="' + x(index) + '" cy="' + y(point.position) +
      '" r="3"><title>' + date(point.observed_at) + ' · позиция ' + esc(point.position) + '</title></circle>';
  }).join('');
  return '<svg viewBox="0 0 510 147" role="img" aria-label="История наблюдаемой позиции, первая позиция сверху">' +
    '<text x="0" y="13">1</text><text x="0" y="139">' + (last > 1 ? esc(last) : '') +
    '</text>' + data + '</svg><details><summary>Наблюдения по датам</summary><ol>' +
    points.map(point => '<li>' + date(point.observed_at) + ' · ' +
      esc(point.position ?? states[point.rank_state] ?? '—') + '</li>').join('') + '</ol></details>';
}

export function openListingWorkspace(mount, rpc) {
  let view = 'positions';
  let category = '', search = '', offset = 0, request = 0, historyRequest = 0, closed = false, batch = null;
  let pendingDecision = false;
  const decisionAttempts = new Map();
  mount.innerHTML = '<section class="tla-workspace"><header><h2>Листинг AI</h2></header>' +
    '<nav aria-label="Листинг AI" class="tla-tabs">' +
    Object.entries(views).map(([id, label]) => '<button class="btn-secondary" type="button" data-view="' +
      id + '" aria-pressed="false">' + label + '</button>').join('') +
    '</nav><div class="tla-body" data-listing-body aria-live="polite"></div></section>';
  const body = mount.querySelector('[data-listing-body]');
  const read = fields => rpc('triovist_listing_ai_read_v1', fields);
  const current = token => !closed && mount.isConnected && token === request;

  function positions(data) {
    return '<form class="tla-controls" data-filter><label>Категория <select name="category" class="form-input">' +
      '<option value="">Все категории</option>' +
      (data.categories || []).map(k => '<option' + (k === category ? ' selected' : '') + '>' + esc(k) + '</option>').join('') +
      '</select></label><label>Товар, SKU или фраза <input class="form-input" name="search" maxlength="120" value="' +
      esc(search) + '"></label><button class="btn-secondary">Показать</button></form>' +
      '<p class="tla-muted">Позиция в наблюдаемой поисковой выдаче. Подтверждённая разметка рекламы отсутствует.</p>' +
      '<div data-history></div>' +
      (data.rows.length ? table(['Товар / SKU', 'Подгруппа / запрос', 'Позиция', 'Цена', 'Наличие', 'Снимок, Минск'], data.rows.map(row =>
        '<tr><td>' + productLink(row) + '<br><small>' + esc(row.sku) + '</small></td><td>' +
        esc(row.subgroup) + '<br><small>' + esc(row.keyword || '—') + '</small></td><td>' +
        esc(row.position ?? states[row.rank_state] ?? '—') + ' <button class="btn-secondary" type="button" data-history-key="' +
        esc(row.row_key) + '" data-history-name="' + esc(row.product_name) + '">История</button></td><td>' +
        money(row.price) + '</td><td>' + availability(row.in_stock) + '</td><td>' +
        date(row.observed_at) + '</td></tr>')) : '<p>По выбранным условиям товаров нет.</p>') +
      '<div class="tla-controls"><span>Карточек ' + count(data.total) + '</span>' +
      '<button class="btn-secondary" type="button" data-offset="' + Math.max(0, offset - 50) +
      '"' + (offset === 0 ? ' disabled' : '') + '>Назад</button>' +
      '<button class="btn-secondary" type="button" data-offset="' + (offset + 50) +
      '"' + (offset + 50 >= data.total ? ' disabled' : '') + '>Далее</button></div>';
  }

  function recommendations(data) {
    if (!data?.strategy_at) return '<p>Ожидается первый расчёт стратега по последнему снимку.</p>';
    const cards = data.rows.map(item => '<article><h3>' + esc(item.title) + '</h3>' +
      '<p>' + esc(item.product_name) + ' · ' + esc(item.sku) + ' · ' + esc(item.subgroup) + '</p>' +
      '<p>' + esc(item.reason) + ' Снимок карточки ' + date(item.card_at) + '.</p>' +
      (item.position != null ? '<p class="tla-muted">Фраза «' + esc(item.keyword) + '», позиция ' +
        esc(item.position) + ' на ' + date(item.observed_at) + '.</p>' : '') +
      '<p>' + esc(item.action) + '</p><p class="tla-muted">' + esc(item.guard) + ' ' + esc(item.evaluation) + '</p>' +
      (staleCard(item.card_at) ? '<p class="tla-muted">Снимок устарел. Дождитесь свежего наблюдения.</p>' : '') +
      '<div class="tla-controls"><span data-decision-state role="status">' + esc(actions[item.decision] || 'Предложено') +
      '</span><button class="btn-secondary" type="button" data-decision="approved" data-id="' + esc(item.id) +
      '"' + (staleCard(item.card_at) ? ' disabled' : '') +
      '>Согласовать проверку</button><button class="btn-secondary" type="button" data-decision="deferred" data-id="' +
      esc(item.id) + '">Отложить</button></div></article>').join('');
    return '<p class="tla-muted">Расчёт ' + date(data.strategy_at) + ' · Последнее наблюдение ' +
      date(data.source_at) + ' · Минск</p>' +
      (cards || '<p>По текущим карточкам нет рекомендаций с проверяемым основанием.</p>');
  }

  function tracking(rows) {
    if (!rows.length) return '<p>Здесь появятся согласованные и отложенные проверки.</p>';
    return rows.map(item => '<article><h3>' + esc(item.title) + '</h3><p>' + esc(item.product_name) +
      ' · ' + esc(item.sku) + '</p><p>' + esc(actions[item.decision]) + ' · ' + date(item.decision_at) + '</p>' +
      (item.changed_at ? '<p>Изменение на витрине · ' + date(item.changed_at) + '</p>' +
        '<button class="btn-secondary" type="button" data-history-key="' + esc(item.row_key) +
        '" data-history-name="' + esc(item.product_name) + '" data-changed-at="' + esc(item.changed_at) +
        '">Сравнить позиции до и после</button><div data-history></div>' :
        item.decision === 'approved' ? '<form class="tla-controls" data-change data-batch="' + esc(item.batch_id) +
        '" data-id="' + esc(item.id) + '"><label>Изменение на витрине, Минск ' +
        '<input type="datetime-local" name="changed_at" class="form-input" required></label>' +
        '<button class="btn-secondary">Записать</button><span data-change-state role="status"></span></form>' : '') +
      '</article>').join('');
  }

  async function refresh() {
    const token = ++request;
    mount.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
    body.innerHTML = '<p>Загрузка…</p>';
    try {
      const data = await read({p_view: view, p_category: category, p_search: search, p_offset: offset});
      if (!current(token)) return;
      if (view === 'positions') body.innerHTML = positions(data);
      if (view === 'quality') body.innerHTML = '<p class="tla-muted">Рынок показывает совпавшие SKU в конкурентном срезе. Даты показывают свежесть последнего сигнала.</p>' +
        table(['Категория', 'Подгруппа', 'SKU', 'С точной позицией', 'В рыночном срезе', 'Последний поиск', 'Последний рынок'],
          data.map(row => '<tr><td>' + esc(row.category) + '</td><td>' + esc(row.subgroup) + '</td><td>' + count(row.sku_count) +
            '</td><td>' + count(row.ranked_count) + '</td><td>' + count(row.market_count) +
            '</td><td>' + date(row.newest_rank_at) + '</td><td>' + date(row.newest_market_at) + '</td></tr>'));
      if (view === 'hypotheses') body.innerHTML = data
        ? '<p class="tla-muted">Описательная проверка движения. Сравнение точных пар по одной поисковой фразе. Расчёт ' +
          date(data.research_at) + '.</p><p class="tla-muted">' +
          'Срез по наличию показывает число попаданий в топ‑10 среди карточек с точной позицией и проверенной датой наличия.</p>' +
          table(['Категория', 'Подгруппа', 'Пар', 'Лучше', 'Хуже', 'Без изменения', 'Топ‑10 при наличии', 'Топ‑10 при отсутствии', 'Статус'],
          data.rows.map(row => '<tr><td>' + esc(row.category) + '</td><td>' + esc(row.subgroup) + '</td><td>' +
            count(row.exact_pairs) + '</td><td>' + count(row.improved) + '</td><td>' + count(row.worsened) + '</td><td>' +
            count(row.unchanged) + '</td><td>' + (row.available_exact ? count(row.available_top10) + ' / ' + count(row.available_exact) : '—') +
            '</td><td>' + (row.unavailable_exact ? count(row.unavailable_top10) + ' / ' + count(row.unavailable_exact) : '—') +
            '</td><td>' + (row.exact_pairs ? 'Наблюдение' : 'Недостаточно данных') + '</td></tr>'))
        : '<p>Ожидается первый расчёт исследователя.</p>';
      if (view === 'tracking') body.innerHTML = tracking(data);
      if (view === 'recommendations') {
        batch = data?.batch_id;
        body.innerHTML = recommendations(data);
      }
    } catch (error) {
      if (!current(token)) return;
      body.textContent = error?.code === '42501' ? 'Доступ к вкладке закрыт.' : 'Данные временно недоступны. Обновите вкладку.';
    }
  }

  mount.addEventListener('submit', async event => {
    const form = event.target;
    if (form.matches('[data-filter]')) {
      event.preventDefault();
      const values = new FormData(form);
      category = values.get('category');
      search = values.get('search').trim();
      offset = 0;
      await refresh();
    }
    if (!form.matches('[data-change]')) return;
    event.preventDefault();
    if (pendingDecision) return;
    const token = request;
    const value = new FormData(form).get('changed_at');
    if (!value) return;
    const changedAt = value + ':00+03:00';
    const key = [form.dataset.batch, form.dataset.id, changedAt].join(':');
    if (!decisionAttempts.has(key)) decisionAttempts.set(key, crypto.randomUUID());
    const button = form.querySelector('button');
    pendingDecision = true;
    button.disabled = true;
    try {
      await rpc('triovist_listing_ai_change_v1', {
        p_batch: form.dataset.batch, p_id: form.dataset.id,
        p_changed_at: changedAt, p_request_id: decisionAttempts.get(key),
      });
      decisionAttempts.delete(key);
      if (current(token)) await refresh();
    } catch (error) {
      if (current(token)) form.querySelector('[data-change-state]').textContent = error?.code === '22023'
        ? 'Укажите время от согласования до текущего момента.'
        : 'Не удалось сохранить изменение. Повторите.';
    } finally {
      pendingDecision = false;
      if (button.isConnected) button.disabled = false;
    }
  });
  mount.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button || closed) return;
    if (button.dataset.view) {
      view = button.dataset.view;
      await refresh();
    }
    if (button.dataset.offset) {
      offset = Number(button.dataset.offset);
      await refresh();
    }
    if (button.dataset.historyKey) {
      const token = request, selected = ++historyRequest;
      const chart = (button.closest('article') || body).querySelector('[data-history]');
      chart.textContent = 'Загрузка истории…';
      try {
        const points = await read({p_view: 'history', p_key: button.dataset.historyKey});
        if (!current(token) || selected !== historyRequest) return;
        let comparison = '';
        if (button.dataset.changedAt) {
          const changedAt = Date.parse(button.dataset.changedAt);
          const before = points.findLast(point => Date.parse(point.observed_at) < changedAt);
          const after = points.find(point => Date.parse(point.observed_at) >= changedAt);
          comparison = '<p>Последнее наблюдение до изменения · ' + esc(before?.position ?? 'не определено') +
            '. Первое после · ' + esc(after?.position ?? 'не определено') +
            '.</p><p class="tla-muted">Сравнение двух наблюдений. Эффект изменения требует контрольной проверки.</p>';
        }
        chart.innerHTML = '<section class="tla-chart"><h3>' + esc(button.dataset.historyName) + '</h3>' +
          comparison + historyChart(points) + '</section>';
        chart.scrollIntoView({block: 'nearest'});
      } catch {
        if (current(token) && selected === historyRequest) chart.textContent = 'История временно недоступна.';
      }
    }
    if (button.dataset.decision && batch && !pendingDecision) {
      const token = request;
      const key = [batch, button.dataset.id, button.dataset.decision].join(':');
      if (!decisionAttempts.has(key)) decisionAttempts.set(key, crypto.randomUUID());
      button.disabled = true;
      pendingDecision = true;
      const state = button.parentElement.querySelector('[data-decision-state]');
      try {
        const result = await rpc('triovist_listing_ai_decision_v1', {
          p_batch: batch, p_id: button.dataset.id, p_status: button.dataset.decision, p_request_id: decisionAttempts.get(key),
        });
        decisionAttempts.delete(key);
        if (current(token)) state.textContent = actions[result.status];
      } catch {
        if (current(token)) state.textContent = 'Не удалось сохранить решение. Повторите.';
      } finally {
        pendingDecision = false;
        if (button.isConnected) button.disabled = false;
      }
    }
  });
  return {
    refresh,
    close() {
      closed = true;
      ++request;
      decisionAttempts.clear();
      mount.remove();
    },
  };
}
