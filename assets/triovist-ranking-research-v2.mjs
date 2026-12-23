const DASH = '—';
const statuses = {
  new: ['Новая', 'neutral'],
  checking: ['Проверяется', 'warn'],
  insufficient_data: ['Недостаточно данных', 'warn'],
  probable: ['Вероятная связь', 'ok'],
  refuted: ['Против ожидания', 'warn'],
  confirmed_experimental: ['Подтверждена экспериментом', 'ok'],
  baseline_retained: ['Сохранён базовый прогноз', 'neutral'],
  improves_baseline: ['Точнее базового прогноза', 'ok'],
  completed: ['Завершён', 'ok'],
  published: ['Завершён', 'ok'],
  running: ['В работе', 'warn'],
  queued: ['В очереди', 'neutral'],
  failed: ['Ошибка', 'error'],
  skipped: ['Пропуск', 'warn'],
  refreshed: ['Проверен', 'ok'],
  waiting: ['Ожидание', 'neutral'],
  up_to_date: ['Актуально', 'ok'],
  unchanged: ['Без изменений', 'neutral'],
  changed: ['Есть изменения', 'ok'],
};

const notes = {
  groups: 'Каждая подгруппа оценивается отдельно. Сопоставляются снимки одной фразы, региона, сортировки и версии парсера. Дата снимка показывает свежесть данных этой подгруппы.',
  positions: 'Места в наблюдаемой выдаче 21vek. Органические места выделяются только при подтверждённой разметке рекламы.',
  effect: 'Изменение места при росте измеренного фактора. Положительная оценка соответствует улучшению позиции. Наблюдаемая связь сама по себе не доказывает причинность.',
  interval: '95% доверительный интервал. Прочерк означает, что интервал не рассчитан.',
  p: 'p до поправки, q после учёта нескольких проверок в подгруппе.',
  n: 'Число наблюдений или кластеров для соответствующего метода. Размер сопоставимой выборки указан в справке гипотезы.',
  history: 'История показывает опубликованные версии этой гипотезы в выбранной подгруппе. Прочерки обозначают отсутствующие измерения. Пропущенный прогон не создаёт версию и не показывает ухудшение.',
  model: 'Brier на контрольных датах. Меньше — лучше. Базовый прогноз использует последнее точное наблюдение по той же фразе.',
  runs: 'Время показано по Минску. При ошибке запуска доступны результаты предыдущего завершённого расчёта.',
  evidence: 'По каждой строке показана сопоставимая пара наблюдений. Прочерки обозначают пропуски. ID прогонов доступны под звёздочкой у даты.',
  strategy: 'В передаче для стратегии показаны гипотезы со статусом «Вероятная связь» для дальнейшей проверки в той же подгруппе.',
};

const formatNumber = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 3});
const dateFormat = new Intl.DateTimeFormat('ru-RU', {dateStyle:'short',timeStyle:'short',timeZone:'Europe/Minsk'});
const numeric = value => value !== null && value !== undefined && value !== '' &&
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value));
const number = value => numeric(value) ? formatNumber.format(Number(value)) : DASH;
const moment = value => value && Number.isFinite(new Date(value).getTime()) ? dateFormat.format(new Date(value)) : DASH;
const prob = value => numeric(value) && Number(value) > 0 && Number(value) < .001 ? '< 0,001' : number(value);
const interval = row => numeric(row.ci_low) && numeric(row.ci_high) ? number(row.ci_low) + ' … ' + number(row.ci_high) : DASH;

function node(tag, value, css) {
  const item = document.createElement(tag);
  if (css) item.className = css;
  if (value != null) item.textContent = String(value);
  return item;
}

function control(label, onClick, css = 'btn-secondary') {
  const item = node('button', label, css);
  item.type = 'button';
  item.addEventListener('click', onClick);
  return item;
}

function chip(value) {
  const [label, tone] = Object.hasOwn(statuses, value) ? statuses[value] : [value || DASH, 'neutral'];
  return node('span', label, 'tla-research-chip tla-research-chip--' + tone);
}

function status(value) {
  const item = node('p', value, 'tla-muted');
  item.setAttribute('role','status');
  return item;
}

function table(label, columns, rows) {
  const region = node('div', null, 'tla-table');
  region.tabIndex = 0;
  region.setAttribute('role','region');
  region.setAttribute('aria-label',label);
  const el = node('table'), head = node('thead'), headings = node('tr'), body = node('tbody');
  for (const value of columns) {
    const cell = node('th');
    cell.scope = 'col';
    cell.append(value);
    headings.append(cell);
  }
  head.append(headings);
  for (const values of rows) {
    const row = node('tr');
    for (const value of values) {
      const cell = node('td');
      cell.append(value ?? DASH);
      row.append(cell);
    }
    body.append(row);
  }
  el.append(head,body);
  region.append(el);
  return region;
}

function valueLabel(value) {
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет';
  return typeof value === 'string' && value !== '' ? value : number(value);
}

export {node,control,status,table,number,moment};

export function createListingHelp(id) {
  const tooltip = node('div', null, 'tla-research-tooltip');
  tooltip.id = id;
  tooltip.setAttribute('role','tooltip');
  tooltip.hidden = true;
  document.body.append(tooltip);

  const listeners = new AbortController();
  let activeHelp = null, helpTimer;
  function hideHelp() {
    clearTimeout(helpTimer);
    activeHelp?.removeAttribute('aria-describedby');
    activeHelp = null;
    tooltip.hidden = true;
  }
  function positionHelp() {
    if (!activeHelp?.isConnected) return hideHelp();
    const bounds = activeHelp.getBoundingClientRect();
    const left = Math.min(bounds.left, document.documentElement.clientWidth - tooltip.offsetWidth - 10);
    const top = bounds.bottom + tooltip.offsetHeight + 10 <= window.innerHeight
      ? bounds.bottom + 5 : bounds.top - tooltip.offsetHeight - 5;
    tooltip.style.left = Math.max(10,left) + 'px';
    tooltip.style.top = Math.max(6,top) + 'px';
  }
  function delayedHide() {
    clearTimeout(helpTimer);
    helpTimer = setTimeout(hideHelp, 150);
  }
  tooltip.addEventListener('pointerenter', () => clearTimeout(helpTimer));
  tooltip.addEventListener('pointerleave', delayedHide);
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && activeHelp) hideHelp(); },
    {signal:listeners.signal});
  document.addEventListener('pointerdown', event => {
    if (activeHelp && !activeHelp.contains(event.target) && !tooltip.contains(event.target)) hideHelp();
  }, {signal:listeners.signal});
  window.addEventListener('scroll', () => { if (activeHelp) positionHelp(); }, {capture:true,signal:listeners.signal});
  window.addEventListener('resize', () => { if (activeHelp) positionHelp(); }, {signal:listeners.signal});

  function star(label, text) {
    const show = () => {
      hideHelp();
      activeHelp = star;
      tooltip.textContent = text;
      tooltip.hidden = false;
      star.setAttribute('aria-describedby',tooltip.id);
      positionHelp();
    };
    const star = control('*',show,'tla-research-help');
    star.setAttribute('aria-label','Пояснение — ' + label);
    star.addEventListener('focus',show);
    star.addEventListener('blur',delayedHide);
    star.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') show(); });
    star.addEventListener('pointerleave', () => { if (document.activeElement !== star) delayedHide(); });
    return star;
  }

  function help(label, text) {
    const inline = node('span',label,'tla-research-label');
    if (text) inline.append(star(label,text));
    return inline;
  }
  return {star,help,hide:hideHelp,close() {
    hideHelp();
    listeners.abort();
    tooltip.remove();
  }};
}

export function openRankingResearch(mount,rpc,{embedded=false}={}) {
  let view = 'groups', groupId, groupFilter = '', subgroupSearch = '', request = 0, historyRequest = 0, closed = false;
  const panel = node('section', null, 'tla-research');
  const tooltip = createListingHelp('tla-research-tooltip');
  const {help} = tooltip;
  const groupLabels = new Map();
  mount.replaceChildren(panel);

  const valid = token => !closed && mount.isConnected && request === token;
  const load = (name, id) => rpc('triovist_ranking_research_v2', {p_view:name, ...(id == null ? {} : {p_id:String(id)})});
  function navigate(next, id) {
    view = next;
    groupId = id;
    void refresh(true);
  }

  function nav() {
    if (embedded) {
      if (view === 'group') return null;
      const tools = node('details',null,'tla-director-disclosure');
      tools.append(node('summary','Сведения об исследовании'));
      const menu = node('div',null,'tla-controls');
      for (const [key,label] of [['runs','Запуски'],['handoff','Для стратегии']]) {
        menu.append(control(label,() => navigate(key)));
      }
      if (view !== 'groups') {
        menu.prepend(control('К подгруппам',() => navigate('groups')));
        tools.open = true;
      }
      tools.append(menu);
      return tools;
    }
    const menu = node('nav',null,'tla-controls');
    menu.setAttribute('aria-label','Исследование');
    for (const [key,label] of [['groups','Подгруппы'],['runs','Запуски'],['handoff','Для стратегии']]) {
      const item = control(label, () => navigate(key));
      if (key === view || (key === 'groups' && view === 'group')) item.setAttribute('aria-current','page');
      menu.append(item);
    }
    return menu;
  }

  function header(title, explanation, ...children) {
    const line = node('header',null,'tla-research-heading');
    const heading = node('h3');
    heading.tabIndex = -1;
    heading.append(help(title,explanation));
    line.append(heading,...children);
    return line;
  }

  function showGroups(data) {
    const groups = data.groups || [], run = data.latest_run, coverage = data.coverage || {};
    groupLabels.clear();
    for (const row of groups) groupLabels.set(String(row.id), row.subgroup || row.category);
    const meta = node('div',null,'tla-controls tla-muted');
    if (coverage.group_count != null) meta.append('Подгрупп ' + number(coverage.group_count));
    if (coverage.sku_count != null) meta.append('SKU ' + number(coverage.sku_count));
    if (coverage.experimental_confirmations != null) meta.append('Экспериментов ' + number(coverage.experimental_confirmations));
    meta.append(help('Снимок ' + moment(run?.source_at),notes.runs));
    const filters = node('div',null,'tla-controls'), category = node('select',null,'form-input');
    const categoryLabel = node('label','Категория '), searchLabel = node('label','Подгруппа ');
    const search = node('input',null,'form-input');
    search.type = 'search';
    search.value = subgroupSearch;
    const categories = [...new Set(groups.map(row => row.category).filter(Boolean))].sort((a,b) => a.localeCompare(b,'ru'));
    if (!categories.includes(groupFilter)) groupFilter = '';
    for (const label of ['',...categories]) {
      const option = node('option',label || 'Все категории');
      option.value = label;
      category.append(option);
    }
    category.value = groupFilter;
    categoryLabel.append(category);
    searchLabel.append(search);
    filters.append(categoryLabel,searchLabel);
    const list = node('div');
    let page = 0;
    function filterRows() {
      const needle = subgroupSearch.trim().toLocaleLowerCase('ru');
      const matched = groups.filter(row => (!groupFilter || row.category === groupFilter) &&
        (!needle || String(row.subgroup || '').toLocaleLowerCase('ru').includes(needle)));
      const limit = embedded ? 25 : matched.length;
      page = Math.min(page,Math.max(0,Math.ceil(matched.length/limit)-1 || 0));
      const visible = matched.slice(page*limit,(page+1)*limit);
      list.replaceChildren(visible.length ? table('Подгруппы',[
        'Подгруппа','Категория','SKU',help('С точным местом',notes.positions),'Готовность данных','Снимок',
      ], visible.map(row => [
        control(row.subgroup || DASH, () => navigate('group',row.id),'tla-research-link'),
        row.category || DASH,number(row.sku_count),number(row.ranked_sku),
        row.competitor_pairs>0?'Есть сравнения с рынком':row.own_pairs>0?'Есть своя история':'Ожидаются наблюдения',moment(row.last_at),
      ])) : status(groups.length ? 'По фильтру подгрупп нет.' : 'Нет опубликованного исследования.'));
      if (embedded && matched.length > limit) {
        const pages = node('div',null,'tla-controls');
        const back = control('Назад',() => { page--; filterRows(); });
        const next = control('Далее',() => { page++; filterRows(); });
        back.disabled = page === 0;
        next.disabled = (page+1)*limit >= matched.length;
        pages.append(back,node('span',number(page*limit+1)+'–'+number(Math.min((page+1)*limit,matched.length))+
          ' из '+number(matched.length)),next);
        list.append(pages);
      }
    }
    category.addEventListener('change', () => { groupFilter = category.value; page=0; filterRows(); });
    search.addEventListener('input', () => { subgroupSearch = search.value; page=0; filterRows(); });
    filterRows();
    return [header('Товарные подгруппы',notes.groups,meta),filters,list];
  }

  function hypothesisInfo(row) {
    const detail = row.notes?.dates != null
      ? 'Дневных блоков ' + number(row.notes.dates) + ', SKU ' + number(row.notes.sku_count) +
        ', отобранных пар ' + number(row.notes.isolated_pairs) + '.'
      : '';
    const protocol = row.notes?.protocol_id ? 'Протокол ' + row.notes.protocol_id + '.' : '';
    return [row.reason,row.method,detail,protocol].filter(Boolean).join(' ');
  }

  function evidenceRows(rows) {
    const stamp = (value, runId, sourceHints) => help(moment(value),
      [runId && 'Поиск ' + runId + '.',...sourceHints.filter(Boolean)].filter(Boolean).join(' '));
    return table('Наблюдения',[
      'SKU','Снимок до','Снимок после','Фактор до','Фактор после','Место до','Место после','Запрос','Источник',
    ],rows.map(item => {
      const source = item.source || {};
      return [
        item.sku || DASH,
        stamp(item.before_at,item.before_run_id,[source.before_card_run && 'Карточка ' + source.before_card_run + '.',source.before_market_run && 'Рынок ' + source.before_market_run + '.']),
        stamp(item.after_at,item.after_run_id,[source.after_card_run && 'Карточка ' + source.after_card_run + '.',source.after_market_run && 'Рынок ' + source.after_market_run + '.']),
        valueLabel(item.before_value),valueLabel(item.after_value),number(item.before_rank),number(item.after_rank),
        item.query || DASH,typeof source === 'string' ? source : source.positions || DASH,
      ];
    }));
  }

  async function displayHistory(row, target, token) {
    const serial = ++historyRequest;
    target.replaceChildren(status('Загрузка истории…'));
    try {
      const data = await load('history',row.id);
      if (!valid(token) || serial !== historyRequest) return;
      const versions = (data?.versions || []).filter(item => item.id == null || String(item.id) === String(row.id));
      target.replaceChildren(help('Версии гипотезы',notes.history), versions.length ? table('Версии гипотезы',[
        'Снимок','Версия','Статус','n','Оценка','95% ДИ','q',
      ],versions.map(item => [
        moment(item.source_at || item.observed_at),item.version || item.worker_version || DASH,chip(item.status),number(item.n),
        number(item.effect),interval(item),prob(item.q_value),
      ])) : status('Версий пока нет.'));
    } catch (error) {
      if (valid(token) && serial === historyRequest) target.replaceChildren(
        status(error?.code === '42501' ? 'Доступ к исследованию закрыт.' : 'История недоступна.'),
        control('Повторить', () => { void displayHistory(row,target,token); }),
      );
    }
  }

  function showGroup(data, token) {
    const group = data?.group;
    if (!group || String(group.id) !== String(groupId)) return [
      header('Подгруппа недоступна',notes.groups,control('К подгруппам', () => navigate('groups'))),
    ];
    const model = data.model, summary = node('div',null,'tla-controls tla-muted');
    summary.append(group.category || DASH,'SKU ' + number(group.sku_count),'Сопоставимых пар ' + number(group.own_pairs),
      'Пар конкурентов ' + number(group.competitor_pairs),
      help('Свой снимок ' + moment(group.last_at),notes.groups),
      help('Рыночный снимок ' + moment(group.latest_market_at),notes.positions));
    const modelPanel = node('div',null,'tla-controls');
    const comparison = numeric(model?.brier) && numeric(model?.baseline_brier)
      ? 'Brier '+number(model.brier)+', базовый прогноз '+number(model.baseline_brier)+'.' : '';
    modelPanel.append(help('Модель',[notes.model,model?.method,model?.reason,embedded ? comparison : null].filter(Boolean).join(' ')),
      chip(model?.status || 'insufficient_data'));
    if (comparison && !embedded) {
      modelPanel.append('Brier ' + number(model.brier) + ' / ' + number(model.baseline_brier));
    }
    const hypotheses = data.hypotheses || [], detail = node('article',null,'tla-research-detail');
    const conclusions=node('section',null,'tla-daily-summary');
    const probable=hypotheses.filter(row=>['probable','confirmed_experimental'].includes(row.status));
    const testing=hypotheses.filter(row=>row.status==='checking');
    const missing=hypotheses.filter(row=>row.status==='insufficient_data');
    conclusions.append(node('h3','Что известно о ранжировании'),
      status(probable.length?'Найдена наблюдаемая связь: '+probable.map(row=>row.label||row.factor).join(', ')+
        '. Это ещё не доказанная причина роста или падения конкретного товара.':
        'Причина изменения позиций в этой подгруппе пока не установлена.'));
    if(testing.length) conclusions.append(status('Проверяются ещё '+testing.length+' факторов.'));
    if(missing.length) conclusions.append(status('Для '+missing.length+' факторов данных недостаточно. Причина по каждому фактору указана в списке ниже.'));
    if(missing.some(row=>/реклам/i.test(String(row.label||row.factor))))
      conclusions.append(status('Размещение рекламы: место в выдаче и промометка не доказывают оплату. Без проверенной истории рекламы влияние этого фактора установить нельзя.'));
    const python=data.model_python?.model ? data.model_python : data.python_model?.model ? data.python_model : null;
    if(python) {
      const m=python.model;
      const heading=m.status==='model_qualified'?'Прогнозная модель прошла проверку':m.status==='baseline_preferred'?
        'Модель пока не предсказывает лучше предыдущего места товара':m.status==='insufficient_data'?
        'Для проверки прогноза не хватает данных':'Проверка прогноза продолжается';
      conclusions.append(node('strong',heading));
      const qualified=Object.entries(m.metrics?.targets||{}).filter(([,target])=>target?.qualified_for_forecasts===true);
      if(qualified.length) conclusions.append(status('Проверенные цели · '+qualified.map(([target])=>'ТОП-'+target).join(', ')));
      const details=node('details',null,'tla-director-disclosure');
      details.append(node('summary','Сведения о модели'),help('Метод проверки',notes.model));
      if(m.reason) details.append(status(m.reason));
      if(python.finished_at||python.source_at) details.append(status('Расчёт '+moment(python.finished_at||python.source_at)));
      const comparisons=Object.entries(m.metrics?.targets||{});
      if(comparisons.length) details.append(table('Проверка модели',['Цель','Модель','Ошибка простого прогноза','Ошибка модели'],comparisons.map(([target,value])=>[
        'ТОП-'+target,({persistence:'Базовая',logistic:'Логистическая регрессия',extra_trees:'Extra Trees'})[m.active_model?.targets?.[target]?.family]||m.active_model?.targets?.[target]?.family||'—',
        number(value?.baseline?.brier),number(value?.active?.brier),
      ])));
      conclusions.append(details);
    } else if(embedded) conclusions.append(status('Серверная модель пока не опубликована для этой подгруппы.'));
    detail.hidden = true;
    const choices = [];
    const select = (row, selected) => {
      ++historyRequest;
      tooltip.hide();
      for (const choice of choices) choice.setAttribute('aria-pressed',String(choice === selected));
      const evidence = row.evidence || [], versions = node('section',null,'tla-research-versions');
      const title = row.label || row.factor || 'Гипотеза';
      detail.hidden = false;
      detail.replaceChildren(
        header(title,hypothesisInfo(row),...(embedded?[]:[control('История', () => { void displayHistory(row,versions,token); })])),
        help('Наблюдения',notes.evidence),
        evidence.length ? evidenceRows(evidence) : status('Нет сопоставимых наблюдений.'),
        versions,
      );
    };
    const rows = hypotheses.map(row => {
      const choice = control(row.label || row.factor || 'Гипотеза', () => select(row,choice),'tla-research-link');
      choice.setAttribute('aria-pressed','false');
      choices.push(choice);
      if (embedded) return [choice,chip(row.status),row.reason || 'Причина пока не указана.'];
      return [
        choice,chip(row.status),number(row.n),numeric(row.effect) ? number(row.effect) + (row.unit ? ' ' + row.unit : '') : DASH,
        interval(row),prob(row.p_value),prob(row.q_value),
      ];
    });
    const factors=node('details',null,'tla-director-disclosure');
    factors.append(node('summary','Проверяемые факторы и причины нехватки данных'),
      rows.length ? table('Гипотезы',embedded?['Фактор','Статус','Почему нет вывода']:[
        'Фактор','Статус',help('n',notes.n),help('Оценка',notes.effect),help('95% ДИ',notes.interval),
        help('p',notes.p),help('q',notes.p),
      ], rows) : status('Гипотез пока нет.'),detail);
    return [
      header(group.subgroup || 'Подгруппа',notes.groups,control('К подгруппам', () => navigate('groups'))),
      conclusions,
      ...[(()=>{const info=node('details',null,'tla-director-disclosure');info.append(node('summary','Данные и базовый прогноз'),summary,modelPanel);return info;})()],
      factors,
    ];
  }

  function showRuns(data) {
    const rows = data.runs || [], checks = data.checks || [];
    return [
      header('Запуски исследования',notes.runs),
      rows.length ? table('Запуски', ['Запуск','Статус','Начало','Окончание','Снимок','Версия'],rows.map(row => [
        row.id ?? DASH,chip(row.status),moment(row.started_at),moment(row.finished_at),moment(row.source_at),row.worker_version || DASH,
      ])) : status('Запусков пока нет.'),
      ...(checks.length ? [header('Проверки источника',notes.runs),table('Проверки источника',[
        'Дата','Статус',
      ],checks.map(row => [moment(row.checked_at),chip(row.status)]))] : []),
    ];
  }

  function showHandoff(data) {
    const rows = data.hypotheses || [];
    return [
      header('Для стратегии',notes.strategy),
      rows.length ? table('Гипотезы для стратегии', ['Подгруппа','Гипотеза','Статус'],rows.map(row => [
        row.group_id ? control(row.subgroup || groupLabels.get(String(row.group_id)) || 'Подгруппа',
          () => navigate('group',row.group_id),'tla-research-link') : DASH,
        help(row.label || row.factor || 'Гипотеза',hypothesisInfo(row)),
        chip(row.status),
      ])) : status('Гипотез для передачи пока нет.'),
    ];
  }

  async function refresh(moveFocus = false) {
    const token = ++request;
    ++historyRequest;
    tooltip.hide();
    panel.setAttribute('aria-busy','true');
    panel.replaceChildren(...[nav(),status('Загрузка…')].filter(Boolean));
    try {
      const data = await load(view,view === 'group' ? groupId : null);
      if(embedded&&view==='group'&&data&&!data.model_python) {
        try {
          const python=await rpc('triovist_listing_python_read_v1',{p_group_id:groupId});
          if(python?.model) data.model_python=python;
        } catch { /* The live research report remains available if the model endpoint is unavailable. */ }
      }
      if (!valid(token)) return;
      const render = {groups:showGroups,group:showGroup,runs:showRuns,handoff:showHandoff};
      panel.replaceChildren(...[nav(),...render[view](data || {},token)].filter(Boolean));
      if (moveFocus) panel.querySelector('h3')?.focus();
    } catch (error) {
      if (valid(token)) panel.replaceChildren(...[nav()].filter(Boolean),
        status(error?.code === '42501' ? 'Доступ к исследованию закрыт.' : 'Результаты исследования недоступны.'),
        control('Повторить', () => { void refresh(true); }),
      );
    } finally {
      if (valid(token)) panel.setAttribute('aria-busy','false');
    }
  }

  return {
    refresh,
    close() {
      closed = true;
      tooltip.close();
      panel.remove();
    },
  };
}
