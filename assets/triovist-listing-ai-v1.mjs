const views = {
  recommendations: 'Рекомендации',
  experiments: 'Эксперименты',
  positions: 'Позиции',
  research: 'Исследование',
  quality: 'Качество данных',
  tracking: 'Журнал решений',
};
const states = {unresolved: 'Позиция не определена', missing: 'Нет наблюдения', error: 'Ошибка сбора'};
const actions = {approved: 'Согласована проверка', deferred: 'Отложено'};
const RECOMMENDATION_PAGE = 5;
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

function historyChart(points, compared = false) {
  const values = points.filter(point => Number(point.position) > 0);
  if (!values.length) return compared
    ? '<p>Нет точных наблюдений по исходному запросу и версии поиска.</p>'
    : '<p>За последние 35 дней точные позиции по этой фразе отсутствуют.</p>';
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
  let view = 'recommendations';
  let category = '', search = '', offset = 0, request = 0, historyRequest = 0, closed = false;
  let recommendationData = null, recommendationCategory = '', recommendationCount = RECOMMENDATION_PAGE;
  let newRecommendationsOnly = true;
  let pendingDecision = false;
  let research = null, strategy = null;
  const decisionAttempts = new Map();
  mount.innerHTML = '<section class="tla-workspace"><header><h2>Листинг AI</h2></header>' +
    '<nav aria-label="Листинг AI" class="tla-tabs">' +
    Object.entries(views).map(([id, label]) => '<button class="btn-secondary" type="button" data-view="' +
      id + '" aria-pressed="false">' + label + '</button>').join('') +
    '</nav><div class="tla-body" data-listing-body aria-busy="false"></div></section>';
  const body = mount.querySelector('[data-listing-body]');
  const read = fields => rpc('triovist_listing_ai_read_v1', fields);
  const current = token => !closed && mount.isConnected && token === request;

  function positions(data) {
    return '<form class="tla-controls" data-filter><label>Категория <select name="category" class="form-input">' +
      '<option value="">Все категории</option>' +
      (data.categories || []).map(k => '<option' + (k === category ? ' selected' : '') + '>' + esc(k) + '</option>').join('') +
      '</select></label><label>Товар, SKU или фраза <input class="form-input" name="search" maxlength="120" value="' +
      esc(search) + '"></label><button class="btn-secondary">Показать</button></form>' +
      '<p class="tla-muted">Введите SKU и нажмите «Показать». «История» откроет график по фразе из строки. ' +
      'Если позиция не определена, в этом снимке нет точного места товара по указанной фразе.</p>' +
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
    const start = '<section class="tla-start" aria-labelledby="tla-start-title">' +
      '<h3 id="tla-start-title">Что сделать сейчас</h3>' +
      '<p>Выберите рекомендацию и проверьте товар. Нажмите «Согласовать проверку», чтобы сохранить решение.</p>' +
      '<p>Когда изменение появится на 21vek, запишите дату в «Журнале решений» и сравните позиции до и после.</p>' +
      '</section>';
    if (!data?.strategy_at) return start + '<p>Ожидается первый расчёт рекомендаций.</p>';

    const rows = data.rows || [];
    const categories = [...new Set(rows.map(item => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
    const matches = rows.filter(item => (!recommendationCategory || item.category === recommendationCategory)
      && (!newRecommendationsOnly || !item.decision));
    const cards = matches.slice(0, recommendationCount).map(item => {
      const stale = staleCard(item.card_at);
      return '<article class="tla-recommendation"' + (stale ? ' data-stale' : '') + '><header><div>' +
        '<h3>' + esc(item.product_name || item.sku) + '</h3>' +
        '<p class="tla-muted">' + [item.sku, item.subgroup].filter(Boolean).map(esc).join(' · ') + '</p>' +
        '</div><span class="tla-decision-status" data-decision-state role="status">' +
        esc(actions[item.decision] || 'Новое предложение') + '</span></header>' +
        '<p><strong>' + esc(item.title) + '.</strong> ' + esc(item.action) + '</p>' +
        '<details class="tla-evidence"><summary>Почему это рекомендовано</summary>' +
        '<p>' + esc(item.reason) + ' Снимок карточки ' + date(item.card_at) + '.</p>' +
        (item.position != null ? '<p>Позиция ' + esc(item.position) + ' по фразе «' +
          esc(item.keyword) + '» на ' + date(item.observed_at) + '.</p>' : '') +
        '<p>' + esc(item.guard) + ' ' + esc(item.evaluation) + '</p>' +
        '<button class="btn-secondary" type="button" data-position-sku="' + esc(item.sku) + '">Посмотреть позиции товара</button></details>' +
        (stale ? '<p class="tla-muted">Снимок устарел. Дождитесь свежего наблюдения.</p>' : '') +
        '<div class="tla-controls tla-recommendation-actions">' +
        '<button class="btn-primary" type="button" data-decision="approved" data-id="' + esc(item.id) +
        '"' + (stale || item.decision === 'approved' ? ' disabled' : '') + '>Согласовать проверку</button>' +
        '<button class="btn-secondary" type="button" data-decision="deferred" data-id="' +
        esc(item.id) + '"' + (item.decision === 'deferred' ? ' disabled' : '') + '>Отложить</button>' +
        '<button class="btn-secondary" type="button" data-view="tracking" data-decision-link' +
        (item.decision ? '' : ' hidden') + '>Открыть журнал решений</button></div></article>';
    }).join('');

    return start + '<header class="tla-recommendation-heading"><div><h3>Предложения к проверке</h3>' +
      '<p class="tla-muted">Расчёт ' + date(data.strategy_at) + ' · Минск</p></div>' +
      '<span class="tla-muted" data-recommendation-total aria-live="polite">' +
      'Новых ' + count(rows.filter(item => !item.decision).length) + ' из ' + count(rows.length) + '</span></header>' +
      '<div class="tla-controls"><label>Категория <select class="form-input" data-recommendation-category>' +
      '<option value="">Все категории</option>' +
      categories.map(key => '<option value="' + esc(key) + '"' + (key === recommendationCategory ? ' selected' : '') +
        '>' + esc(key) + '</option>').join('') + '</select></label>' +
      '<label class="tla-check"><input type="checkbox" data-new-recommendations' +
      (newRecommendationsOnly ? ' checked' : '') + '> Только новые</label></div>' +
      '<div class="tla-recommendation-list">' + (cards || '<p>По выбранному фильтру предложений нет.</p>') + '</div>' +
      (matches.length > recommendationCount ? '<button class="btn-secondary" type="button" data-more-recommendations>Показать ещё ' +
        Math.min(RECOMMENDATION_PAGE, matches.length - recommendationCount) + '</button>' : '');
  }

  function showRecommendations(focusSelector) {
    body.innerHTML = recommendations(recommendationData);
    if (focusSelector) body.querySelector(focusSelector)?.focus();
  }

  function tracking(rows) {
    if (!rows.length) return '<p>Здесь появятся согласованные и отложенные проверки.</p>' +
      '<button class="btn-secondary" type="button" data-view="recommendations">Перейти к рекомендациям</button>';
    return '<p class="tla-muted">Запишите дату, когда изменение стало видно на 21vek. После следующего снимка здесь можно сравнить позиции.</p>' +
      rows.map(item => '<article><h3>' + esc(item.title) + '</h3><p>' + esc(item.product_name) +
      ' · ' + esc(item.sku) + '</p><p>' + esc(actions[item.decision]) + ' · ' + date(item.decision_at) + '</p>' +
      (item.changed_at ? '<p>Изменение на витрине · ' + date(item.changed_at) + '</p>' +
        '<button class="btn-secondary" type="button" data-history-key="' + esc(item.row_key) +
        '" data-history-name="' + esc(item.product_name) + '" data-changed-at="' + esc(item.changed_at) +
        '" data-comparison-batch="' + esc(item.batch_id) + '" data-comparison-id="' + esc(item.id) +
        '">Сравнить позиции до и после</button><div data-history></div>' :
        item.decision === 'approved' ? '<form class="tla-controls" data-change data-batch="' + esc(item.batch_id) +
        '" data-id="' + esc(item.id) + '"><label>Изменение на витрине, Минск ' +
        '<input type="datetime-local" name="changed_at" class="form-input" required></label>' +
        '<button class="btn-secondary">Записать изменение</button><span data-change-state role="status"></span></form>' : '') +
      '</article>').join('');
  }

  async function refresh() {
    const token = ++request;
    mount.querySelectorAll('.tla-tabs [data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
    body.setAttribute('aria-busy', 'true');
    try {
      if (view !== 'research') {
        research?.close();
        research = null;
      }
      if (view !== 'experiments') {
        strategy?.close();
        strategy = null;
      }
      if (view === 'research') {
        if (!research) {
          body.innerHTML = '<p role="status">Загрузка…</p>';
          const {openRankingResearch} = await import('./triovist-ranking-research-v2.mjs?v=2');
          if (!current(token)) return;
          research = openRankingResearch(body, rpc);
        }
        await research.refresh();
        return;
      }
      if (view === 'experiments') {
        if (!strategy) {
          body.innerHTML = '<p role="status">Загрузка…</p>';
          const {openListingStrategy} = await import('./triovist-listing-strategy-v1.mjs?v=1');
          if (!current(token)) return;
          strategy = openListingStrategy(body, rpc);
        }
        await strategy.refresh();
        return;
      }
      body.innerHTML = '<p role="status">Загрузка…</p>';
      const data = await read({p_view: view, p_category: category, p_search: search, p_offset: offset});
      if (!current(token)) return;
      if (view === 'positions') body.innerHTML = positions(data);
      if (view === 'quality') body.innerHTML = '<p class="tla-muted">Рынок показывает совпавшие SKU в конкурентном срезе. Даты показывают свежесть последнего сигнала.</p>' +
        table(['Категория', 'Подгруппа', 'SKU', 'С точной позицией', 'В рыночном срезе', 'Последний поиск', 'Последний рынок'],
          data.map(row => '<tr><td>' + esc(row.category) + '</td><td>' + esc(row.subgroup) + '</td><td>' + count(row.sku_count) +
            '</td><td>' + count(row.ranked_count) + '</td><td>' + count(row.market_count) +
            '</td><td>' + date(row.newest_rank_at) + '</td><td>' + date(row.newest_market_at) + '</td></tr>'));
      if (view === 'tracking') body.innerHTML = tracking(data);
      if (view === 'recommendations') {
        recommendationData = data;
        showRecommendations();
      }
    } catch (error) {
      if (!current(token)) return;
      body.textContent = error?.code === '42501' ? 'Доступ к вкладке закрыт.' : 'Данные временно недоступны. Обновите вкладку.';
    } finally {
      if (current(token)) body.setAttribute('aria-busy', 'false');
    }
  }

  mount.addEventListener('change', event => {
    const input = event.target;
    if (view !== 'recommendations') return;
    if (input.matches('[data-recommendation-category]')) {
      recommendationCategory = input.value;
      recommendationCount = RECOMMENDATION_PAGE;
      showRecommendations('[data-recommendation-category]');
    } else if (input.matches('[data-new-recommendations]')) {
      newRecommendationsOnly = input.checked;
      recommendationCount = RECOMMENDATION_PAGE;
      showRecommendations('[data-new-recommendations]');
    }
  });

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
      return;
    }
    if (button.hasAttribute('data-more-recommendations')) {
      const next = recommendationCount;
      recommendationCount += RECOMMENDATION_PAGE;
      showRecommendations('.tla-recommendation:nth-child(' + (next + 1) + ') summary');
      return;
    }
    if (button.dataset.positionSku) {
      view = 'positions';
      category = '';
      search = button.dataset.positionSku;
      offset = 0;
      await refresh();
      return;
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
        const compared = Boolean(button.dataset.changedAt);
        const result = await read(compared ? {
          p_view: 'comparison', p_key: button.dataset.historyKey,
          p_category: button.dataset.comparisonBatch, p_search: button.dataset.comparisonId,
        } : {p_view: 'history', p_key: button.dataset.historyKey});
        if (!current(token) || selected !== historyRequest) return;
        const points = Array.isArray(result) ? result : result?.points || [];
        let comparison = '';
        if (compared) {
          const changedAt = Date.parse(button.dataset.changedAt);
          const before = points.filter(point => Number(point.position) > 0 && Date.parse(point.observed_at) < changedAt).at(-1);
          const later = points.filter(point => Date.parse(point.observed_at) >= changedAt);
          const after = later.find(point => Number(point.position) > 0);
          const observation = point => esc(point.position) + ' (' + date(point.observed_at) + ')';
          comparison = '<p>До изменения · ' + (before ? observation(before) : 'нет точного наблюдения') +
            '. После · ' + (after ? observation(after) : later.length ? 'нет точной позиции в новых снимках' : 'ожидается новый сопоставимый снимок') +
            '.</p><p class="tla-muted">Эффект изменения требует контрольной проверки.</p>';
        }
        chart.innerHTML = '<section class="tla-chart"><h3>' + esc(button.dataset.historyName) + '</h3>' +
          comparison + historyChart(points, compared) + '</section>';
        chart.scrollIntoView({block: 'nearest'});
      } catch {
        if (current(token) && selected === historyRequest) chart.textContent = 'История временно недоступна.';
      }
    }
    const batch = recommendationData?.batch_id;
    if (button.dataset.decision && view === 'recommendations' && batch && !pendingDecision) {
      const key = [batch, button.dataset.id, button.dataset.decision].join(':');
      if (!decisionAttempts.has(key)) decisionAttempts.set(key, crypto.randomUUID());
      const card = button.closest('article');
      const controls = [...card.querySelectorAll('[data-decision]')];
      const disabled = controls.map(control => control.disabled);
      controls.forEach(control => { control.disabled = true; });
      pendingDecision = true;
      const state = card.querySelector('[data-decision-state]');
      let savedStatus;
      try {
        const result = await rpc('triovist_listing_ai_decision_v1', {
          p_batch: batch, p_id: button.dataset.id, p_status: button.dataset.decision, p_request_id: decisionAttempts.get(key),
        });
        decisionAttempts.delete(key);
        savedStatus = result.status;
        const item = recommendationData?.batch_id === batch
          ? recommendationData.rows.find(row => row.id === button.dataset.id)
          : null;
        if (item) item.decision = savedStatus;
        if (card.isConnected) {
          state.textContent = actions[savedStatus];
          card.querySelector('[data-decision-link]').hidden = false;
        }
        const total = body.querySelector('[data-recommendation-total]');
        if (item && total && !card.isConnected) showRecommendations();
        else if (item && total) total.textContent = 'Новых ' +
          count(recommendationData.rows.filter(row => !row.decision).length) + ' из ' + count(recommendationData.rows.length);
      } catch {
        if (card.isConnected) state.textContent = 'Не удалось сохранить решение. Повторите.';
      } finally {
        pendingDecision = false;
        if (card.isConnected) controls.forEach((control, index) => {
          const stale = control.dataset.decision === 'approved' && card.hasAttribute('data-stale');
          control.disabled = savedStatus ? stale || control.dataset.decision === savedStatus : disabled[index];
        });
      }
    }
  });
  return {
    refresh,
    close() {
      closed = true;
      ++request;
      decisionAttempts.clear();
      research?.close();
      strategy?.close();
      mount.remove();
    },
  };
}
