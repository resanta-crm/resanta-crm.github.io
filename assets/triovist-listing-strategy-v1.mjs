import {
  createListingHelp, node as make, control as button, table, number as asNumber, moment as asTime, status as pauseText,
} from './triovist-ranking-research-v2.mjs?v=3';

const DASH = '—';
const statuses = {
  draft:'Черновик', active:'Идёт наблюдение', running:'Идёт наблюдение', stopped:'Остановлен',
  completed:'Завершён', expired:'Завершён', candidate:'К проверке', proposed:'К проверке',
  pending:'К проверке', approved:'Согласовано', change_recorded:'Изменение записано',
  recorded:'Изменение записано', applied:'Изменение записано', insufficient_data:'Недостаточно данных', observing:'Наблюдение',
  observational_comparison:'Сопоставимое наблюдение',
};
const eventLabels = {
  created:'Создан черновик', draft_created:'Создан черновик', started:'Запущено наблюдение',
  stopped:'Остановлено', finished:'Завершено', completed:'Завершено', recommendation_approved:'Согласовано действие',
  approved:'Согласовано действие', change_recorded:'Изменение на витрине', action_recorded:'Изменение на витрине',
  create:'Создан черновик', start:'Запущено наблюдение', stop:'Остановлено', complete:'Завершено',
  approve:'Согласовано действие', apply:'Изменение на витрине',
};
const fields = {
  rank:'Место товара в зафиксированной выдаче. Оно может включать коммерческие показы.',
  organic:'Органическое место показано только при подтверждённой разметке источника.',
  commercial:'Неизвестный сигнал не означает отсутствие рекламы. Подтверждённая метка относится только к снимку.',
  target:'Целевое место от 1 до 120, период от 1 до 365 дней. Для целей глубже дневного снимка корректное состояние может оставаться неизвестным.',
  budget:'Эксперимент фиксирует наблюдения. Изменения цен и карточек, внесённые на витрине, владелец записывает после факта.',
  products:'Для режима «Выбрать SKU» отметьте нужные товары. Режим «Все SKU» охватывает подгруппу целиком.',
};

const items = value => Array.isArray(value) ? value : [];
const active = value => value === 'active' || value === 'running';
const recorded = row => row.recorded_at || row.changed_at || ['recorded','change_recorded','applied'].includes(row.status);
const approved = row => row.approved_at || row.status === 'approved';
const currentEvidence = row => {
  const at = Date.parse(row.evidence?.card_at ?? row.card_at);
  return Number.isFinite(at) && Date.now() >= at && Date.now() - at <= 3 * 86400000 &&
    (row.kind !== 'description' || row.evidence?.public_verified === true);
};
const minskTime = new Intl.DateTimeFormat('sv-SE', {
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',
  hourCycle:'h23',timeZone:'Europe/Minsk',
});

function minskValue(timestamp) {
  const values = Object.fromEntries(minskTime.formatToParts(timestamp).map(item => [item.type,item.value]));
  return [values.year,values.month,values.day].join('-') + 'T' + [values.hour,values.minute,values.second].join(':');
}

export function changeTimestamp(local, pickedNow) {
  if (Number.isFinite(pickedNow)) return pickedNow;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(local)) return NaN;
  return Date.parse(local + (local.length === 16 ? ':00' : '') + '+03:00');
}

export function draftValues(groupId,mode,selection,target,days,count,budget) {
  const targetRank = Number(target), durationDays = Number(days);
  const skus = mode === 'all' ? [] : [...new Set(selection)];
  if (!groupId || !['all','selected'].includes(mode) || (mode === 'selected' && !skus.length) ||
      !Number.isSafeInteger(targetRank) || targetRank < 1 || targetRank > 120 ||
      !Number.isSafeInteger(durationDays) || durationDays < 1 || durationDays > 365) return null;
  const result={group_id:groupId,sku_mode:mode,skus,target_rank:targetRank,duration_days:durationDays};
  if (count != null && count !== '') {
    const quantity=Number(count);
    if (!Number.isSafeInteger(quantity)||quantity<1||quantity>500||(mode==='selected'&&quantity>skus.length)) return null;
    result.target_count=quantity;
  }
  if (budget != null && budget !== '') {
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(String(budget))) return null;
    result.budget_byn=Number(budget);
  }
  return result;
}

export function evidenceRanks(row) {
  const state = row.commercial_signal || row.commercial_status || row.ad_status;
  const organicVerified = row.organic_verified === true || row.organic_status === 'verified' || state === 'organic_verified';
  const established = {paid:'Платный показ', sponsored:'Спонсорский показ', paid_verified:'Платный показ', paid_confirmed:'Платный показ',
    organic_confirmed:'Органический показ', organic_verified:'Органический показ', marked:'Есть метка'};
  const commercial = Object.hasOwn(established,state) ? established[state] : 'Неизвестен';
  const observed = row.observed_rank ?? row.position ?? (row.state === 'observed' ? row.rank : null);
  return {observed,organic:organicVerified ? row.organic_rank ?? null : null,commercial};
}

async function renderStrategy(view, context) {
  const {request,signal,onDenied,help} = context;
  const panel = make('section',null,'tla-strategy-panel');
  const feedback = make('p',null,'tla-strategy-error');
  feedback.setAttribute('role','alert');
  panel.append(feedback);
  const changes = context.attempts;
  let selectedDetail = 0, pending = false;
  function message(error, target, fallback) {
    if (signal.aborted) return;
    if ([401,403].includes(error?.status)) onDenied(error);
    else target.textContent = error?.status === 409 ? 'Состояние изменилось. Обновите список.'
      : error?.status === 400 || error?.status === 422 ? 'Проверьте заполненные поля.' : fallback;
  }
  async function mutate(path, body, target, refresh = () => context.reload(view)) {
    if (pending) return;
    const key = path + JSON.stringify(body);
    if (!changes.has(key)) changes.set(key,crypto.randomUUID());
    pending = true;
    target.textContent = '';
    try {
      const response = await request(path,{...body,request_id:changes.get(key)});
      changes.delete(key);
      if (!signal.aborted) refresh(response);
    } catch (error) {
      message(error,target,'Действие не завершено. Повторите попытку.');
    } finally { pending = false; }
  }

  function badge(text, explanation) {
    const field = make('span',text,'tla-muted');
    if (explanation) field.append(help(text,explanation));
    return field;
  }

  function groupName(row) {
    return row.title || row.subgroup || row.category || 'Эксперимент ' + row.id;
  }
  const getPath = id => 'strategy/experiments/' + encodeURIComponent(id);

  function option(label,value) {
    const element = make('option',label);
    element.value = value;
    return element;
  }
  function selectField(label,values) {
    const wrapper = make('label',label);
    const select = make('select',null,'form-input');
    values.forEach(([text,value]) => select.append(option(text,value)));
    wrapper.append(select);
    return {wrapper,select};
  }
  function numericField(label,presets,defaultValue,max) {
    const pick = selectField(label,[...presets.map(value => [String(value),String(value)]),['Своё значение','custom']]);
    pick.select.value = String(defaultValue);
    const custom = make('input',null,'form-input');
    custom.type = 'number';
    custom.min = '1';
    custom.max = String(max);
    custom.step = '1';
    custom.setAttribute('aria-label',label + ' — своё значение');
    custom.hidden = true;
    custom.disabled = true;
    pick.wrapper.append(custom);
    pick.select.addEventListener('change',() => {
      const shown = pick.select.value === 'custom';
      custom.hidden = !shown;
      custom.disabled = !shown;
      custom.required = shown;
      if (shown) custom.focus();
    });
    return {wrapper:pick.wrapper,value:() => pick.select.value === 'custom' ? custom.value : pick.select.value};
  }

  function form(groups) {
    const draft = make('form',null,'strategy-form');
    const categories = [...new Set(groups.map(row => row.category).filter(Boolean))].sort((a,b) => a.localeCompare(b,'ru'));
    const categoryField = selectField('Категория',[['Все категории',''],...categories.map(name => [name,name])]);
    const groupField = selectField('Подгруппа',[]);
    function updateGroups() {
      const current = groupField.select.value;
      const matching = groups.filter(row => !categoryField.select.value || row.category === categoryField.select.value);
      groupField.select.replaceChildren(option('Выберите подгруппу',''),
        ...matching.map(row => option(categoryField.select.value ? row.subgroup :
          [row.category,row.subgroup].filter(Boolean).join(' → '),row.id)));
      groupField.select.value = matching.some(row => String(row.id) === current) ? current : '';
    }
    updateGroups();
    groupField.select.required = true;
    const mode = selectField('Товары',[['Все SKU','all'],['Выбрать SKU','selected']]);
    const target = numericField('Целевое место',[3,5,10],5,120);
    const days = numericField('Период, дней',[7,14,30],14,365);
    const quantity=make('input',null,'form-input');
    quantity.type='number'; quantity.min='1'; quantity.max='500'; quantity.step='1'; quantity.value='1';
    const budget=make('input',null,'form-input');
    budget.type='number'; budget.min='0'; budget.step='0.01'; budget.value='0';
    const countField=make('label','Товаров в целевом ТОП');
    countField.append(quantity);
    const budgetField=make('label','Лимит, BYN');
    budgetField.append(budget);
    const controls = make('div',null,'tla-controls');
    controls.append(categoryField.wrapper,groupField.wrapper,mode.wrapper,target.wrapper,countField,days.wrapper,budgetField,
      help('Цель и бюджет',fields.target+' Сумма служит лимитом плана. Расходы из вкладки не списываются.'));
    const skuPanel = make('div',null,'strategy-sku-panel');
    const feedback = make('p',null,'tla-strategy-error');
    feedback.setAttribute('role','alert');
    const create = make('button','Создать черновик','btn-primary');
    create.type = 'submit';
    const chosen = new Set();
    let catalogRequest = 0, catalogPending = false;
    async function catalog() {
      const serial = ++catalogRequest;
      chosen.clear();
      catalogPending = false;
      skuPanel.replaceChildren();
      skuPanel.hidden = mode.select.value !== 'selected';
      if (skuPanel.hidden || !groupField.select.value) return;
      catalogPending = true;
      skuPanel.append(pauseText('Загрузка товаров…'));
      try {
        const payload = await request('strategy/catalog/' + encodeURIComponent(groupField.select.value));
        if (serial !== catalogRequest || signal.aborted) return;
        const rows = items(payload.items);
        const search = make('input',null,'form-input');
        search.type = 'search';
        search.placeholder = 'SKU или товар';
        search.setAttribute('aria-label','Поиск товара');
        const list = make('fieldset',null,'strategy-sku-list');
        const count = make('span',null,'tla-muted');
        function fill() {
          const needle = search.value.trim().toLocaleLowerCase('ru');
          const matches = rows.filter(row => [row.sku,row.product_name].filter(Boolean).join(' ').toLocaleLowerCase('ru').includes(needle));
          list.replaceChildren(make('legend','Товары'));
          for (const row of matches) {
            const field = make('label',null,'strategy-sku-option');
            const check = make('input');
            check.type = 'checkbox';
            check.checked = chosen.has(row.sku);
            check.addEventListener('change',() => {
              if (check.checked) chosen.add(row.sku);
              else chosen.delete(row.sku);
              count.textContent = 'Выбрано ' + asNumber(chosen.size);
            });
            field.append(check,row.sku + (row.product_name ? ' · ' + row.product_name : ''));
            list.append(field);
          }
          if (!matches.length) list.append(pauseText('Товаров по запросу нет.'));
        }
        count.textContent = 'Выбрано 0';
        search.addEventListener('input',fill);
        fill();
        skuPanel.replaceChildren(search,count,list);
      } catch (error) {
        if (serial !== catalogRequest || signal.aborted) return;
        skuPanel.textContent = '';
        skuPanel.append(pauseText('Каталог недоступен.'),button('Повторить',() => { void catalog(); }));
        if ([401,403].includes(error?.status)) onDenied(error);
      } finally { if (serial === catalogRequest) catalogPending = false; }
    }
    groupField.select.addEventListener('change',() => { void catalog(); });
    categoryField.select.addEventListener('change',() => {
      updateGroups();
      void catalog();
    });
    mode.select.addEventListener('change',() => { void catalog(); });
    skuPanel.hidden = true;
    draft.append(controls,skuPanel,help('выбор товаров',fields.products),create,feedback);
    draft.addEventListener('submit',async event => {
      event.preventDefault();
      if (catalogPending || create.disabled || pending) return;
      const body = draftValues(groupField.select.value,mode.select.value,chosen,target.value(),days.value(),quantity.value,budget.value);
      if (!body) {
        feedback.textContent = 'Проверьте товары, целевое место, количество, период и лимит.';
        return;
      }
      create.disabled = true;
      try { await mutate('strategy/experiments',body,feedback,response =>
        context.reload('overview',response?.experiment?.id || response?.plan?.id || response?.id)); }
      finally { create.disabled = false; }
    });
    return draft;
  }

  function confirmAction(slot,title,action,callback,initialDuration,plan) {
    const confirm = make('section',null,'strategy-confirm');
    confirm.setAttribute('aria-label',title);
    confirm.append(make('strong',title));
    let duration,quantity;
    const warning = make('span',null,'tla-strategy-error');
    warning.setAttribute('role','alert');
    if (initialDuration != null) {
      const field = make('label','Период, дней ');
      duration = make('input',null,'form-input');
      duration.type = 'number';
      duration.min = '1';
      duration.max = '365';
      duration.step = '1';
      duration.required = true;
      duration.value = String(initialDuration);
      field.append(duration);
      confirm.append(field);
      if (plan) {
        const label=make('label','Товаров в целевом ТОП ');
        quantity=make('input',null,'form-input');
        quantity.type='number';
        quantity.min='1';
        quantity.max=String(plan.skus?.length || 500);
        quantity.step='1';
        quantity.value=plan.target_count ?? '';
        label.append(quantity);
        confirm.append(label);
      }
    }
    const apply = button(action,async () => {
      const next = duration ? Number(duration.value) : undefined;
      if (duration && (!Number.isInteger(next) || next < 1 || next > 365)) {
        warning.textContent = 'Укажите период от 1 до 365 дней.';
        duration.focus();
        return;
      }
      const target = quantity?.value ? Number(quantity.value) : undefined;
      if (target != null && (!Number.isInteger(target)||target<1||target>Number(quantity.max))) {
        warning.textContent='Укажите количество от 1 до '+quantity.max+'.';
        quantity.focus();
        return;
      }
      warning.textContent = '';
      apply.disabled = true;
      try { await callback(next,warning,target); } finally { apply.disabled = false; }
    },'btn-primary');
    confirm.append(apply,button('Отмена',() => slot.replaceChildren()),warning);
    slot.replaceChildren(confirm);
    (duration || apply).focus();
  }

  function recordForm(experiment, row, refresh, approvedAt) {
    const form = make('form',null,'strategy-form');
    const dateField = make('label','Изменение видно на витрине, Минск ');
    const when = make('input',null,'form-input');
    when.type = 'datetime-local';
    when.step = '1';
    when.required = true;
    let pickedNow;
    const setNow = () => {
      pickedNow = Date.now();
      when.value = minskValue(pickedNow);
    };
    setNow();
    when.addEventListener('input', () => { pickedNow = undefined; });
    const dates = make('div',null,'tla-strategy-fields');
    dateField.append(when);
    dates.append(dateField,button('Сейчас',setNow));
    const changeField = make('label','Фактическое изменение ');
    const detail = make('textarea',null,'form-input');
    detail.required = true;
    detail.maxLength = 1000;
    detail.rows = 2;
    changeField.append(detail);
    const submit = make('button','Записать изменение','btn-primary');
    submit.type = 'submit';
    const result = make('p',null,'tla-strategy-error');
    result.setAttribute('role','alert');
    form.append(dates,changeField,submit,result);
    form.addEventListener('submit',async event => {
      event.preventDefault();
      if (submit.disabled || pending) return;
      const time = changeTimestamp(when.value,pickedNow);
      if (!Number.isFinite(time) || time > Date.now() || !detail.value.trim()) {
        result.textContent = 'Укажите фактическое изменение и его время.';
        return;
      }
      if (time < Date.parse(approvedAt) || time < Date.parse(experiment.started_at)) {
        result.textContent = 'Укажите время изменения после согласования.';
        return;
      }
      submit.disabled = true;
      try {
        await mutate(getPath(experiment.id) + '/record',{
          recommendation_id:row.id,changed_at:new Date(time).toISOString(),detail:detail.value.trim(),
        },result,refresh);
      } finally { submit.disabled = false; }
    });
    return form;
  }

  function recommendationCards(experiment, data, refresh, overview = false) {
    const list = make('div',null,'strategy-cards');
    const candidates = items(data.recommendations || data.actions);
    const rows = overview ? candidates.filter(row => row.kind !== 'monitoring' || recorded(row)) : candidates;
    const planOpen = active(experiment.status) &&
      (!experiment.ends_at || Date.parse(experiment.ends_at) > Date.now());
    for (const row of rows) {
      const card = make('article',null,'panel');
      const header = make('header',null,'tla-strategy-heading');
      const dated = row.evidence_current === true && currentEvidence(row);
      const unverifiedDescription = row.kind === 'description' && row.evidence?.public_verified !== true;
      const title = unverifiedDescription ? 'Сверить описание карточки' : row.title || row.label || 'Действие на проверку';
      header.append(make('h3',title),badge(row.kind === 'monitoring' || (!recorded(row) && !dated) ?
        'Наблюдение' : statuses[row.status] || row.status || DASH));
      const explanation = [unverifiedDescription ?
        'Парсер подал сигнал о карточке. Актуальное состояние описания требует сверки на витрине.' : row.reason,
        row.evidence_summary,dated ? row.expected_effect : null,row.risk].filter(Boolean).join(' ');
      if (explanation) header.append(help(title,explanation));
      card.append(header);
      if (unverifiedDescription) card.append(make('p','Сверка с карточкой 21vek пока не подтверждена.'));
      else if (row.kind === 'monitoring' || dated || recorded(row)) {
        if (row.action) card.append(make('p',row.action));
      } else card.append(make('p','Требуется свежий снимок для решения.'));
      if (row.sku) card.append(badge('SKU ' + row.sku));
      if (recorded(row)) {
        const event = items(data.history || data.events).find(value => value.kind === 'apply' &&
          (value.action_id === row.id || value.recommendation_id === row.id));
        const changed = row.changed_at || row.recorded_at || row.applied_at || event?.applied_at || event?.changed_at;
        if (changed) card.append(badge('Изменение ' + asTime(changed)));
        card.append(button('Сравнить позиции',() => context.reload('history',experiment.id)));
      }
      else if (approved(row) && planOpen && dated && row.evidence_current === true) {
        const accepted = items(data.history || data.events).find(value => value.kind === 'approve' &&
          (value.action_id === row.id || value.recommendation_id === row.id));
        card.append(recordForm(experiment,row,refresh,row.approved_at || accepted?.created_at));
      } else if (approved(row) && experiment.status === 'draft' && dated) {
        card.append(button('К запуску',() => context.reload('overview',experiment.id)));
      } else if (!approved(row) && dated && row.kind !== 'monitoring' && (experiment.status === 'draft' || planOpen) &&
        !['rejected','withdrawn','closed','invalidated'].includes(row.status)) {
        const activate = button('Согласовать действие',async () => {
          activate.disabled = true;
          try { await mutate(getPath(experiment.id) + '/approve',{recommendation_id:row.id},feedback,refresh); }
          finally { activate.disabled = false; }
        });
        card.append(activate);
      }
      list.append(card);
    }
    if (!rows.length) list.append(pauseText('Пока достаточно наблюдения.'));
    return list;
  }

  function withHelp(label, explanation) {
    const cell = make('span',label);
    if (explanation) cell.append(help(label,explanation));
    return cell;
  }

  function productTable(rows) {
    const result = table('Товары эксперимента',['SKU / товар',withHelp('Место',fields.rank),'Цель',
      'Исходное место','Изменение места','Цена, BYN',
      withHelp('Отгрузки в Триовист','Внутренние отгрузки поставщика. Покупки на 21vek в этот показатель не входят.'),
    ], rows.map(row => {
      const shipments = [
        row.sell_in_period && 'Период ' + row.sell_in_period + '.',
        row.sell_in_revenue != null && 'Сумма отгрузок в Триовист ' + asNumber(row.sell_in_revenue) + ' BYN.',
      ].filter(Boolean).join(' ');
      return [
        [row.sku,row.product_name].filter(Boolean).join(' · ') || DASH,
        asNumber(row.observed_rank),asNumber(row.goal_rank),asNumber(row.baseline_rank),asNumber(row.rank_change),
        asNumber(row.price),withHelp(row.sell_in_units == null ? DASH : asNumber(row.sell_in_units) + ' шт.',shipments),
      ];
    }));
    result.classList.add('strategy-products');
    return result;
  }

  function resultLine(result) {
    if (!result?.status) return [];
    const line = make('div',null,'tla-strategy-fields');
    line.append(badge('Оценка · ' + (statuses[result.status] || result.status),result.reason));
    if (result.before && result.after) {
      const left = evidenceRanks(result.before), right = evidenceRanks(result.after);
      line.append(badge('До ' + asNumber(left.observed) + ' · ' + asTime(result.before.observed_at)),
        badge('После ' + asNumber(right.observed) + ' · ' + asTime(result.after.observed_at)));
    }
    if (result.adjusted_change != null) line.append(badge('Относительно контрольных SKU ' + asNumber(result.adjusted_change)));
    return [line];
  }

  function rankRows(data) {
    const rows = items(data.observations).length ? data.observations : items(data.products);
    if (!rows.length) return pauseText('Наблюдений пока нет.');
    return table('Наблюдения по SKU',[
      'SKU',withHelp('Место',fields.rank),'Снимок',withHelp('Органическое место',fields.organic),
      withHelp('Коммерческий сигнал',fields.commercial),'Фраза','Источник',
    ],rows.map(row => {
      const ranks = evidenceRanks(row);
      const source = typeof row.source === 'string' ? row.source : row.source?.name || row.source?.positions;
      return [row.sku || DASH,asNumber(ranks.observed),asTime(row.observed_at || row.as_of),asNumber(ranks.organic),
        ranks.commercial,row.query || DASH,source || DASH];
    }));
  }

  function trend(data) {
    const days = items(data.trends).filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.observations > 0).slice(-5);
    if (!days.length) return [];
    const line = make('div',null,'tla-strategy-fields');
    line.append(withHelp('Наблюдаемый топ по дням','За каждый день указано число SKU в пределах цели из числа SKU с наблюдениями. Использован последний замер дня по каждому товару.'));
    for (const row of days) line.append(badge(row.date.slice(8) + '.' + row.date.slice(5,7) + ' · ' +
      asNumber(row.top) + ' из ' + asNumber(row.observations)));
    return [line];
  }

  function intraday(data, showExamples = false) {
    const hour = data.intraday;
    if (!hour || hour.observations == null) return [];
    const line = make('div',null,'tla-strategy-fields');
    line.append(make('strong','Внутри дня'),badge('Сопоставимых пар ' + asNumber(hour.comparable_pairs)),
      badge('Изменений ' + asNumber(hour.changed_pairs)),badge('Снимок ' + asTime(hour.newest_at)));
    const examples = showExamples ? items(hour.examples) : [];
    return examples.length ? [line,table('Наблюдаемые сдвиги внутри дня',['SKU','Фраза','До','Место до','После','Место после'],
      examples.map(row=>[row.sku || DASH,row.query || DASH,asTime(row.before_at),asNumber(row.before_rank),
        asTime(row.after_at),asNumber(row.after_rank)]))] : [line];
  }

  function eventTable(data) {
    const snapshots = items(data.history).length ? data.history : items(data.events);
    return snapshots.length ? table('История эксперимента',['Дата','Событие','Изменение'],snapshots.map(row => [
      asTime(row.changed_at || row.applied_at || row.created_at || row.at),
      eventLabels[row.kind || row.type] || row.label || row.kind || DASH,
      typeof row.detail === 'string' ? row.detail : row.detail?.detail || row.details?.detail || row.details?.note || DASH,
    ])) : pauseText('Записей пока нет.');
  }

  if (view === 'experiments') {
    const groups = items((await request('groups')).groups);
    if (!signal.aborted) panel.append(groups.length ? form(groups) : pauseText('Дождитесь первого расчёта подгрупп.'));
    return panel;
  }
  const listPayload = await request('strategy/experiments');
  const experiments = items(listPayload.experiments || listPayload.plans);
  if (signal.aborted) return panel;
  const meta = make('div',null,'tla-strategy-fields');
  meta.append(badge('Бюджет 0',fields.budget),badge('Экспериментов ' + asNumber(experiments.length)),
    badge('В работе ' + asNumber(experiments.filter(row => active(row.status)).length)));
  if (view === 'overview' && !context.embedded) panel.append(meta);
  function newDraft() {
    const draft = make('details',null,'tla-director-disclosure');
    const content = make('div',null,'tla-strategy-content');
    draft.append(make('summary','Новый эксперимент'),content);
    let loading = false, loaded = false;
    async function prepare() {
      if (loading || loaded || signal.aborted) return;
      loading = true;
      content.replaceChildren(pauseText('Загрузка подгрупп…'));
      try {
        const groups = items((await request('groups')).groups);
        if (signal.aborted) return;
        loaded = true;
        content.replaceChildren(groups.length ? form(groups) : pauseText('Дождитесь первого расчёта подгрупп.'));
      } catch (error) {
        if (!signal.aborted) {
          if ([401,403].includes(error?.status)) onDenied(error);
          else content.replaceChildren(pauseText('Каталог подгрупп недоступен.'),button('Повторить',prepare));
        }
      } finally { loading = false; }
    }
    draft.addEventListener('toggle',() => { if (draft.open) void prepare(); });
    return draft;
  }
  if (!experiments.length) {
    panel.append(pauseText('Экспериментов пока нет.'));
    if (view === 'overview') panel.append(context.embedded ? newDraft() :
      button('Создать эксперимент',() => context.reload('experiments'),'btn-primary'));
    return panel;
  }

  const detail = make('section',null,'strategy-detail');
  function open(id) { context.onSelected(id); void showDetail(id); }
  async function showDetail(id) {
    const token = ++selectedDetail;
    const refresh = () => open(id);
    detail.replaceChildren(pauseText('Загрузка эксперимента…'));
    try {
      const response = await request(getPath(id));
      if (signal.aborted || token !== selectedDetail) return;
      const snapshot = response.checkpoint?.summary || response.summary || {};
      const payload = {...snapshot,...response};
      const experiment = payload.experiment || payload.plan;
      if (!experiment || String(experiment.id) !== String(id)) {
        detail.replaceChildren(pauseText('Эксперимент недоступен.'));
        return;
      }
      const top = make('header',null,'tla-strategy-heading');
      top.append(make('h3',groupName(experiment)),badge(statuses[experiment.status] || experiment.status || DASH));
      const products = items(payload.products);
      const info = make('div',null,'tla-strategy-fields');
      info.append(badge('Цель ТОП-' + asNumber(experiment.target_rank)),badge('Дней ' + asNumber(experiment.duration_days)));
      if (experiment.target_count != null) info.append(badge('В целевом ТОП ' + asNumber(experiment.target_count)));
      if (experiment.budget_byn != null) info.append(badge('Лимит ' + asNumber(experiment.budget_byn)+' BYN',fields.budget));
      if (experiment.started_at) info.append(badge('Начало ' + asTime(experiment.started_at)));
      if (experiment.ends_at || experiment.finished_at) info.append(badge('До ' + asTime(experiment.ends_at || experiment.finished_at)));
      if (payload.hourly_source_at) info.append(badge('Внутридневный снимок ' + asTime(payload.hourly_source_at)));
      const metrics = payload.metrics;
      const observedCount = metrics?.observed_sku_count ?? metrics?.observed_skus;
      const topCount = metrics?.observed_top_count ?? metrics?.top_skus;
      if (observedCount != null) info.append(badge('С измерением ' + asNumber(observedCount)));
      const comparableRanks = products.filter(row => row.measured === true && Number.isInteger(row.observed_rank) && row.observed_rank > 0);
      if (context.embedded && view === 'overview' && comparableRanks.length) {
        const totals = [5,10].map(limit => {
          const value = comparableRanks.filter(row => row.observed_rank <= limit).length;
          const box = make('div',null,'tla-director-stat');
          box.append(make('strong',asNumber(value)),withHelp('ТОП-' + limit,fields.rank));
          return box;
        });
        const box = make('div',null,'tla-director-stat');
        box.append(make('strong',asNumber(experiment.skus?.length ?? metrics?.sku_count)),make('span','SKU в плане'));
        info.prepend(box,...totals);
      } else if (topCount != null) info.append(badge('В наблюдаемом топе ' + asNumber(topCount),fields.rank));
      const organicCount = Number(metrics?.organic_ranked_skus);
      if (metrics) info.append(badge(organicCount > 0
        ? 'С подтверждённым органическим местом ' + asNumber(organicCount)
        : 'Органическое место неизвестно',fields.organic));
      if (view === 'recommendations') {
        detail.replaceChildren(top,info,recommendationCards(experiment,payload,refresh));
        return;
      }
      if (view === 'history') {
        detail.replaceChildren(top,info,eventTable(payload),...resultLine(payload.result),...trend(payload),...intraday(payload,true),rankRows(payload));
        return;
      }
      const actions = make('div',null,'tla-strategy-fields');
      const confirm = make('div');
      if (experiment.status === 'draft') actions.append(button('Начать наблюдение',() => confirmAction(confirm,
        'Запустить наблюдение для выбранных SKU?', 'Запустить', (duration_days,warning,target_count) =>
          mutate(getPath(id) + '/start',{confirm:true,duration_days,target_count},warning,() => context.reload(view,id)),
        experiment.duration_days || 14,experiment)));
      if (active(experiment.status)) actions.append(button('Остановить',() => confirmAction(confirm,
        'Остановить наблюдение?', 'Остановить', (_,warning) =>
          mutate(getPath(id) + '/stop',{},warning,() => context.reload(view,id)))));
      const next = payload.next_experiment;
      const productDetails = products.length ? productTable(products) : rankRows(payload);
      const positionList = context.embedded ? make('details',null,'tla-director-disclosure') : productDetails;
      if (context.embedded) positionList.append(make('summary','Товары эксперимента'),productDetails);
      const recommendations = context.embedded ? make('details',null,'tla-director-disclosure') : null;
      const actionPending = items(payload.recommendations || payload.actions).some(row =>
        row.kind!=='monitoring' && row.evidence_current === true && currentEvidence(row) && !recorded(row) &&
        !['rejected','withdrawn','closed','invalidated'].includes(row.status));
      if (recommendations) {
        recommendations.open = actionPending;
        recommendations.append(make('summary','Действия по эксперименту'),recommendationCards(experiment,payload,refresh,true));
      }
      const summary=make('p',actionPending ? 'Есть действие для вашего решения.' :
        payload.result?.reason || 'Агент продолжает наблюдение.');
      detail.replaceChildren(top,info,actions,confirm,...resultLine(payload.result),...trend(payload),...intraday(payload),positionList,
        ...(recommendations ? [summary,recommendations] : []));
      if (next) detail.append(badge('Следующий эксперимент',typeof next === 'string' ? next : next.reason || next.title || next.label));
    } catch (error) {
      if (token !== selectedDetail || signal.aborted) return;
      detail.replaceChildren(pauseText('Эксперимент недоступен.'),button('Повторить',refresh));
      if ([401,403].includes(error?.status)) onDenied(error);
    }
  }

  if (view === 'recommendations' || view === 'history' || context.embedded) {
    const selected = selectField('Эксперимент',experiments.map(row => [groupName(row),row.id]));
    if (experiments.some(row => String(row.id) === String(context.selectedId))) selected.select.value = context.selectedId;
    selected.select.addEventListener('change',() => open(selected.select.value));
    panel.append(selected.wrapper);
    if (context.embedded && view === 'overview') panel.append(newDraft());
    panel.append(detail);
    open(selected.select.value);
  } else {
    const experimentList = table('Эксперименты',['Подгруппа','Статус','Цель','Дней','Создан','Начало'],experiments.map(row => [
      button(groupName(row),() => open(row.id),'tla-research-link'),statuses[row.status] || row.status || DASH,
      asNumber(row.target_rank),asNumber(row.duration_days),asTime(row.created_at),asTime(row.started_at),
    ]));
    experimentList.classList.add('strategy-experiments');
    panel.append(experimentList,detail);
    const selected = experiments.find(row => String(row.id) === String(context.selectedId))
      || (view === 'overview' ? experiments.find(row => active(row.status)) || experiments[0] : null);
    if (selected) open(selected.id);
  }
  return panel;
}

const strategyViews = {
  overview: 'Обзор',
  experiments: 'Новый эксперимент',
  recommendations: 'Рекомендации',
  history: 'История',
};

function strategyStatus(error) {
  if (error?.code === '42501' || error?.code === 'PGRST301') return 403;
  if (['23505','40001','PT409'].includes(error?.code)) return 409;
  if (['22023','22P02','23514','PT422'].includes(error?.code)) return 422;
  return error?.status;
}

async function strategyRequest(rpc, path, body) {
  try {
    if (path === 'groups') return await rpc('triovist_ranking_research_v2',{p_view:'groups'});
    if (path === 'strategy/experiments') {
      return body
        ? await rpc('triovist_strategy_action_v1',{p_kind:'create',p_plan_id:null,p_payload:body})
        : await rpc('triovist_strategy_read_v1',{p_view:'list',p_id:null});
    }
    const match = /^strategy\/(catalog|experiments)\/([^/]+)(?:\/(start|stop|approve|record))?$/.exec(path);
    if (!match) throw Error('Неизвестный запрос стратегии');
    const [,target,key,action] = match;
    const id = decodeURIComponent(key);
    if (action) return await rpc('triovist_strategy_action_v1',{p_kind:action,p_plan_id:id,p_payload:body});
    return await rpc('triovist_strategy_read_v1',{p_view:target === 'catalog' ? 'catalog' : 'detail',p_id:id});
  } catch (error) {
    throw Object.assign(Error(error?.message),{status:strategyStatus(error)});
  }
}

export function openListingStrategy(mount,rpc,{embedded=false,initialView='overview',initialId,onView,onSelected}={}) {
  let view = initialView, selectedId=initialId, activeRender, closed = false;
  const attempts = new Map();
  const tooltip = createListingHelp('tla-strategy-tooltip');
  const wrapper = make('section',null,'tla-research tla-strategy');
  const menu = make('nav',null,'tla-controls');
  menu.setAttribute('aria-label','Эксперименты');
  const contents = make('div',null,'tla-strategy-content');
  if (!embedded) wrapper.append(menu);
  wrapper.append(contents);
  mount.replaceChildren(wrapper);
  const controls = Object.entries(strategyViews).map(([key,label]) => [
    key,button(label,() => { void refresh(key); }),
  ]);
  menu.append(...controls.map(([,control]) => control),button('Обновить',() => { void refresh(); }));

  async function refresh(next = view, id = selectedId) {
    if (closed) return;
    view = next;
    selectedId = id;
    activeRender?.abort();
    activeRender = new AbortController();
    const {signal} = activeRender;
    tooltip.hide();
    for (const [key,control] of controls) {
      if (key === view) control.setAttribute('aria-current','page');
      else control.removeAttribute('aria-current');
    }
    contents.setAttribute('aria-busy','true');
    contents.replaceChildren(pauseText('Загрузка…'));
    function onDenied() {
      if (signal.aborted) return;
      contents.setAttribute('aria-busy','false');
      contents.replaceChildren(pauseText('Доступ к экспериментам закрыт.'));
      activeRender.abort();
    }
    try {
      const panel = await renderStrategy(view,{
        signal,attempts,selectedId,onDenied,embedded,help:tooltip.star,
        request:(path,body) => strategyRequest(rpc,path,body),
        onSelected:id => { selectedId = id; onSelected?.(id); },
        reload:(key,id) => {
          if (embedded && key === 'history' && key !== view && onView) onView(key,id);
          else void refresh(key,id);
        },
      });
      if (!signal.aborted) contents.replaceChildren(panel);
    } catch (error) {
      if (signal.aborted) return;
      if ([401,403].includes(error?.status)) onDenied();
      else contents.replaceChildren(pauseText('Эксперименты временно недоступны.'),
        button('Повторить',() => { void refresh(); }));
    } finally {
      if (!signal.aborted) contents.setAttribute('aria-busy','false');
    }
  }

  return {refresh,close() {
    closed = true;
    activeRender?.abort();
    attempts.clear();
    tooltip.close();
    wrapper.remove();
  }};
}
