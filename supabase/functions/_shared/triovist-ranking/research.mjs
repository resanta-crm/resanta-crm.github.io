import {createHash} from 'node:crypto';
import {assessExperiments} from './experiments.mjs';
import {blockMedianInterval, adjustHolm, forecastTop10, median, twoSidedSignTest} from './statistics.mjs';
import {intradaySummary,keyForGroup} from './strategy-data.mjs';
import {rankingGroupInput} from './ranking-input.mjs';

export const VERSION = 'ranking-crm-2026-12-16.5';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const factors = [
  ['price','Цена',.01,-1,'BYN'],
  ['relative_price','Цена относительно конкурентов',.005,-1,'коэффициент'],
  ['availability','Витринное наличие',1,1,'0/1'],
  ['stock','Складской остаток',1,1,'шт.'],
  ['delivery','Срок доставки',1,-1,'дни'],
  ['delivery_terms','Условия доставки',1,0,'событие'],
  ['sales','Динамика закрытых месячных продаж',1,1,'шт.'],
  ['reviews','Число отзывов',1,1,'шт.'],
  ['rating','Рейтинг',.049,1,'баллы'],
  ['photos','Количество фото',1,1,'шт.'],
  ['description','Заполненность описания',1,1,'0/1'],
  ['attributes','Заполненность характеристик',1,1,'шт.'],
  ['promo','Подтверждённая акция',1,0,'0/1'],
  ['discount','Разница текущей и базовой цены',.01,0,'BYN'],
  ['advertising','Подтверждённое размещение рекламы',1,0,'0/1'],
  ['seasonality','Сезонность выдачи',1,0,'позиции'],
  ['popularity','Популярность товара',1,0,'наблюдения'],
  ['manual','Возможное ручное перемещение',1,0,'наблюдения'],
  ['unexplained','Повторяющиеся необъяснённые сдвиги',6,0,'позиции'],
];

const missingReasons = {
  availability: 'Нужны явные витринные состояния in/out; архив, под заказ и технические ошибки исключены.',
  delivery: 'Нужны пара датированных обещаний в одном городе и режиме получения, ноль без подтверждения исключён.',
  delivery_terms: 'Нет сопоставимого журнала изменений условий доставки в том же регионе.',
  stock: 'Нужны хотя бы два сопоставимых снимка одного склада с указанием SKU и времени.',
  sales: 'Месячный лаг требует двух закрытых месяцев и даты наличия отчёта. Поставки CRM не измеряют конечный спрос 21vek.',
  relative_price: 'Не хватает синхронных рыночных снимков с той же фактической фразой и не менее трёх цен конкурентов.',
  attributes: 'История числа заполненных характеристик не предоставлена.',
  advertising: 'Ни промометки, ни место в сетке не устанавливают оплату размещения. Нужна проверенная история рекламы.',
  promo: 'Нет проверенной истории участия SKU в акциях 21vek.',
  popularity: 'Внутренние просмотры, клики и формула популярности 21vek недоступны.',
  manual: 'Нет журнала вмешательств 21vek. Скачок позиции сам по себе не подтверждает вмешательство.',
  seasonality: 'Для оценки сезонности нужны повторяющиеся периоды выдачи. Месячные продажи имеют отдельный смысл.',
};
const number = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const positive = value => number(value) > 0 ? number(value) : null;
const millis = value => value ? Date.parse(value) : NaN;
const day = value => Number.isFinite(millis(value)) ? new Date(millis(value) + 3 * HOUR).toISOString().slice(0,10) : '';
const sku = row => String(row.sku ?? '').trim();
const keyOf = row => [String(row.category || 'Без категории'), String(row.subgroup || 'Без подгруппы')].join('\0');
const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 32);
const rk = row => positive(row.rank ?? row.position);
const seen = (map, key) => {
  if (!map.has(key)) map.set(key, []);
  return map.get(key);
};
const booleans = value => typeof value === 'boolean' ? Number(value) : null;
const bound = (x, decimals = 5) => x == null ? null : Number(x.toFixed(decimals));
const contexts = row => [
  row.query, row.surface || 'search', row.sort || 'default', row.region || 'unknown',
  row.device || 'desktop', row.parser_version || 'unknown', row.filters || 'unknown', row.depth ?? 'unknown',
].join('\0');
const marketContext = row => [row.query, row.surface || 'search', row.sort || 'default',
  row.region || 'unknown', row.device || 'desktop', row.filters || 'unknown'].join('\0');
const rank = row => row.state && !['exact','observed','visible','in_top120','ranked'].includes(row.state) ? null : rk(row);
const eventRef = (row, before, factor) => ({
  sku: sku(row), query: row.query, before_at: before.observed_at, after_at: row.observed_at,
  before_rank: rank(before), after_rank: rank(row), before_value: before.values[factor], after_value: row.values[factor],
  before_run_id: before.run_id ?? null, after_run_id: row.run_id ?? null,
  source: {
    positions: '21vek TOP', before_card_at: before.card_at ?? null, after_card_at: row.card_at ?? null,
    before_card_run: before.card_run_id ?? null, after_card_run: row.card_run_id ?? null,
    before_market_run: before.market?.run_id ?? null, after_market_run: row.market?.run_id ?? null,
    before_market_at: before.market?.observed_at ?? null, after_market_at: row.market?.observed_at ?? null,
    before_market_items: before.market?.items ?? null, after_market_items: row.market?.items ?? null,
  },
});

function buildMarket(rows) {
  const snapshots = new Map(), timelines = new Map();
  for (const row of rows) {
    if (!row.query || !row.run_id || !Number.isFinite(millis(row.observed_at))) continue;
    const context = marketContext(row);
    const key = [context,row.scope_key || '',row.parser_version || 'unknown',row.depth ?? 'unknown',row.run_id,row.observed_at].join('\0');
    if (!snapshots.has(key)) snapshots.set(key, {context, scope_key: row.scope_key || '',run_id: row.run_id,
      observed_at: row.observed_at, parser_version: row.parser_version ?? null, depth: row.depth ?? null, prices: new Map(),ranks: new Map()});
    const snapshot = snapshots.get(key), id = String(row.item_id || row.product_url || '');
    if (!id) continue;
    const price = positive(row.price ?? row.current_price);
    const uncertainPrice = row.card_error || row.possibly_carried_forward || row.price_possibly_carried_forward ||
      row.price_may_be_carried_forward || row.price_provenance === 'possibly_carried_forward';
    if (price !== null && !uncertainPrice) snapshot.prices.set(id,price);
    if (rk(row) !== null) snapshot.ranks.set(id,rk(row));
  }
  for (const value of snapshots.values()) {
    value.price = median([...value.prices.values()]);
    value.items = value.prices.size;
    seen(timelines,value.context).push(value);
  }
  for (const rows of timelines.values()) rows.sort((a,b) => millis(a.observed_at)-millis(b.observed_at));
  return timelines;
}

function previousPoint(rows, time, field = 'observed_at') {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (millis(rows[mid][field]) <= time) lo = mid + 1;
    else hi = mid;
  }
  return rows[lo - 1] ?? null;
}

function bySku(rows, field, predicate) {
  const result = new Map();
  for (const row of rows) if (sku(row) && predicate(row) && Number.isFinite(millis(row[field]))) seen(result,sku(row)).push(row);
  for (const group of result.values()) group.sort((a,b) => millis(a[field])-millis(b[field]));
  return result;
}

function contextCandidates(own, competitorTimelines) {
  if (own.market_compatible === false || !own.query) return [];
  const rows=competitorTimelines.get(marketContext(own)) || [];
  return own.market_scope_keys?rows.filter(row=>own.market_scope_keys.includes(row.scope_key)):rows;
}

function augment(row, market, sales, stocks) {
  const time = millis(row.observed_at);
  const reportedCardAt = millis(row.card_at);
  const aligned = Number.isFinite(reportedCardAt) && reportedCardAt <= time && time - reportedCardAt <= DAY;
  const status = String(row.availability_state ?? row.availability_status ?? row.status_raw ?? row.stock_state ?? '').toLowerCase();
  const price = aligned ? positive(row.price ?? row.current_price) : null;
  const base = aligned ? positive(row.base_price) : null;
  const eligibleMarket = contextCandidates(row,market).filter(point =>
    (!row.market_scope_key || row.market_scope_key === point.scope_key) &&
    millis(point.observed_at) <= time && time - millis(point.observed_at) <= 48 * HOUR);
  const scopes = new Set(eligibleMarket.map(point => point.scope_key));
  const peer = scopes.size === 1 ? previousPoint(eligibleMarket,time) : null;
  // Only an earlier verified equal-context snapshot can be used as evidence.
  const comparable = peer && peer.items >= 3 && time - millis(peer.observed_at) <= 48 * HOUR ? peer : null;
  const inventory = previousPoint(stocks.get(sku(row)) || [],time);
  const skuSales = sales.get(sku(row)) || [];
  const salesPoint = previousPoint(skuSales,time,'available_at');
  const previousSale = salesPoint && skuSales[skuSales.indexOf(salesPoint)-1];
  const rawDelivery = row.delivery_days ?? row.delivery_minsk_days;
  const place = String(row.delivery_region || row.region ||
    (row.source === 'promoted_21vek_top' && positive(rawDelivery) ? 'minsk' : '')).toLowerCase();
  return {...row, market: comparable, feature_times:{
    relative_price:comparable&&aligned?new Date(Math.max(reportedCardAt,millis(comparable.observed_at))).toISOString():null,
    stock:inventory?.observed_at??null,sales:salesPoint?.row_availability_verified===true?salesPoint.available_at:null,
    advertising:row.ad_observed_at??null,popularity:row.popularity_observed_at??null,
  }, values: {
    price,
    relative_price: price && comparable?.price ? price/comparable.price : null,
    availability: aligned && status === 'in' ? 1 : aligned && status === 'out' ? 0 : null,
    stock: inventory && time - millis(inventory.observed_at) <= 2 * DAY ? number(inventory.quantity) : null,
    delivery: aligned && place && place !== 'unknown' &&
      (positive(rawDelivery) || (number(rawDelivery) === 0 && row.delivery_zero_verified === true)) ? number(rawDelivery) : null,
    delivery_terms: null,
    sales: salesPoint && previousSale ? (number(salesPoint.units) ?? 0) - (number(previousSale.units) ?? 0) : null,
    reviews: aligned ? number(row.reviews ?? row.review_count) : null,
    rating: aligned ? positive(row.rating ?? row.product_rating) : null,
    photos: aligned ? number(row.photos ?? row.photo_count) : null,
    description: aligned ? booleans(row.description ?? row.description_present) : null,
    attributes: aligned && row.attributes_verified === true ? number(row.attributes) : null,
    promo: aligned && row.promo_verified === true ? booleans(row.promo) : null,
    discount: price && base ? Math.max(0,base-price) : null,
    advertising: row.ad_verified === true && millis(row.ad_observed_at) <= time ? booleans(row.advertised) : null,
    popularity: row.popularity_verified === true && millis(row.popularity_observed_at) <= time ? number(row.popularity) : null,
    manual: null,
  }};
}

function compatiblePairs(rows) {
  const pairs = [], forecast = [], timelines = new Map();
  for (const row of rows) {
    if (sku(row) && row.query && row.run_id && Number.isFinite(millis(row.observed_at))) seen(timelines,sku(row)+'\0'+contexts(row)).push(row);
  }
  for (const timeline of timelines.values()) {
    timeline.sort((a,b) => millis(a.observed_at)-millis(b.observed_at));
    const perRun = [];
    // If a run contains contradictory positions for the same product and context, it is ambiguous.
    const runs = new Map();
    for (const row of timeline) seen(runs,row.run_id).push(row);
    for (const run of runs.values()) {
      if (new Set(run.map(rank)).size > 1) perRun.push({...run.at(-1),state:'ambiguous'});
      else perRun.push(run.at(-1));
    }
    for (let i = 1; i < perRun.length; i++) {
      const a=perRun[i-1], b=perRun[i];
      const elapsed=millis(b.observed_at)-millis(a.observed_at);
      if (elapsed < 6*HOUR || elapsed > 48*HOUR || !rank(a) || !rank(b)) continue;
      pairs.push([a,b]);
      if (a.values.price !== null && a.values.availability !== null) {
        forecast.push({
          day: day(b.observed_at), target: Number(rank(b)<=10), previous_top10: Number(rank(a)<=10),
          features: [Math.log1p(rank(a)), Math.log1p(a.values.price), a.values.availability,
            a.values.rating ?? 0, Number(a.values.rating !== null), Math.log1p(a.values.reviews ?? 0)],
        });
      }
    }
  }
  return {pairs,forecast};
}

function factorResult(key, spec, pairs, rows, observedAt) {
  const [factor,label,threshold,expected,unit] = spec;
  const out = {id:digest(key+'\0'+factor),factor,label,status:'insufficient_data',method:'Сопоставимые соседние ранги по той же фразе, один итог на дату; причинность не оценивается.',
    n:0,effect:null,ci_low:null,ci_high:null,p_value:null,q_value:null,unit,reason:missingReasons[factor] || 'Нет сопоставимых изменений фактора между двумя точными соседними наблюдениями.',evidence:[],observed_at:observedAt};
  if (factor === 'seasonality') {
    const values = new Map();
    for (const a of rows) if (rank(a)) seen(values,day(a.observed_at)).push(rank(a));
    out.n = values.size;
    if (values.size >= 14) {
      out.status = 'checking';
      out.reason = 'Есть дневной ряд для контроля календарных колебаний. Длительности ещё недостаточно для проверки сезонности ранга.';
      const weekdays=new Map();
      for (const [a,b] of pairs) {
        const date=day(b.observed_at);
        if (date) seen(weekdays,date).push(rank(a)-rank(b));
      }
      out.notes = {
        daily_paired_medians: [...weekdays.entries()].sort(([a],[b])=>a.localeCompare(b))
          .map(([date,deltas])=>({date,weekday:new Date(date+'T12:00:00Z').getUTCDay(),median_movement:median(deltas),pairs:deltas.length})),
      };
      out.method = 'Медианы сопоставимого движения по календарным дням, с разбивкой по будням и выходным.';
    }
    return out;
  }
  if (factor === 'unexplained') {
    const candidates = pairs.filter(([a,b]) => Math.abs(rank(a)-rank(b)) >= threshold &&
      ['price','availability','delivery'].filter(f => a.values[f] !== null && b.values[f] !== null).length >= 2 &&
      factors.filter(([f]) => f !== factor).every(([f,,t]) => a.values[f] == null || b.values[f] == null || Math.abs(b.values[f]-a.values[f]) < t));
    const uniqueDays = new Set(candidates.map(([,b]) => day(b.observed_at)));
    out.n = candidates.length;
    if (candidates.length) {
      out.status = uniqueDays.size >= 3 ? 'checking' : 'new';
      out.reason = 'Есть скачки при стабильных измеренных факторах. Нужны данные о показах, промо и изменении состава выдачи.';
      out.evidence = candidates.slice(-6).reverse().map(([a,b]) => eventRef(b,a,factor));
    } else out.reason = 'Сопоставимых скачков с наблюдаемыми альтернативными признаками пока не найдено.';
    return out;
  }
  const recorded = [], isolated = [];
  const controls = ['price','availability','delivery','promo','discount'].filter(control => control !== factor &&
    !(factor==='price'&&control==='discount') && !(factor==='discount'&&control==='price'));
  for (const [a,b] of pairs) {
    const previous = a.values[factor], next = b.values[factor];
    if (previous == null || next == null || Math.abs(next-previous) < threshold) continue;
    if (factor === 'relative_price' && (!a.market || !b.market ||
        ['scope_key','parser_version','depth'].some(field => a.market[field] !== b.market[field]))) continue;
    const item = {a,b,value:Math.sign(next-previous)*(rank(a)-rank(b))};
    const observed = controls.filter(f => a.values[f] != null && b.values[f] != null);
    const concurrent = observed.some(f => Math.abs(b.values[f]-a.values[f]) >= factors.find(spec => spec[0]===f)[2]);
    recorded.push(item);
    if (observed.length >= 1 && !concurrent) isolated.push(item);
  }
  out.n = recorded.length;
  out.evidence = recorded.slice(-6).reverse().map(({a,b}) => eventRef(b,a,factor));
  if (!recorded.length) return out;
  out.status = 'checking';
  const dateBlocks = new Map();
  for (const item of isolated) seen(dateBlocks,day(item.b.observed_at)).push(item.value);
  const samples = [...dateBlocks.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([,values]) => median(values));
  const products = new Set(isolated.map(item => sku(item.b))).size;
  out.notes = {isolated_pairs:isolated.length,dates:samples.length,sku_count:products,confounded_or_uncontrolled:recorded.length-isolated.length,expected};
  if (samples.length < 8 || products < 3) {
    out.reason = 'Есть изменения, но мало дат или SKU со стабильными измеренными альтернативными факторами.';
    return out;
  }
  out.effect = bound(median(samples));
  [out.ci_low,out.ci_high] = blockMedianInterval(samples).map(value => bound(value));
  out.p_value = twoSidedSignTest(samples);
  const split = Math.floor(samples.length *.65);
  out.notes.heldout_direction = Math.sign(median(samples.slice(split)));
  out.notes.train_direction = Math.sign(median(samples.slice(0,split)));
  out.reason = 'Есть оценка ассоциации по датам. Неизмеренные акции, сезонность и обратная причинность остаются возможными.';
  return out;
}

// Python training uses the same as-of preparation as the native historical research.
export function prepareRankingInput(snapshot, groupId, observedAt) {
  const cutoff=millis(observedAt);
  if (!Number.isFinite(cutoff)) throw Error('invalid_research_cutoff');
  const portfolio=snapshot.portfolio??[];
  const groups=new Map(),memberships=new Map();
  for (const row of portfolio) {
    if (!sku(row)) continue;
    const key=keyOf(row),id=digest(key);
    if (!groups.has(id)) groups.set(id,{id,key,skus:new Set(),rows:[]});
    groups.get(id).skus.add(sku(row));
    if (!memberships.has(sku(row))) memberships.set(sku(row),new Set());
    memberships.get(sku(row)).add(key);
  }
  const group=groups.get(groupId);
  if (!group) throw Error('ranking_group_mismatch');
  const visible=row=>Number.isFinite(millis(row.observed_at))&&millis(row.observed_at)<=cutoff;
  const market=buildMarket((snapshot.competitors??[]).filter(visible));
  const sales=bySku(snapshot.sales??[],'available_at',row=>row.closed===true&&row.grain==='month'&&number(row.units)!==null);
  const stocksRaw=bySku((snapshot.stocks??[]).map(row=>({...row,warehouse:row.warehouse||row.source})),
    'observed_at',row=>row.warehouse&&number(row.quantity)!==null);
  const stocks=new Map([...stocksRaw].filter(([,rows])=>new Set(rows.map(row=>row.warehouse)).size===1));
  const member=row=>group.skus.has(sku(row))&&visible(row)&&
    (row.category&&row.subgroup?keyOf(row)===group.key:memberships.get(sku(row))?.size===1);
  // Without a validated market scope the market remains unmatched.
  const marketScopeKeys=snapshot.market_scope_map?.[group.id]??[];
  for (const row of snapshot.own??[]) if (member(row))
    group.rows.push(augment({...row,market_scope_keys:marketScopeKeys},market,sales,stocks));
  const hourly=(snapshot.hourly??[]).filter(member);
  const marketOwn=(snapshot.native_market_own??[]).filter(row=>member(row)&&marketScopeKeys.includes(row.scope_key));
  return rankingGroupInput(group,hourly,contexts,marketOwn);
}

export function analyzeSnapshot(snapshot, observedAt = new Date().toISOString(), {allowEmptyGroupHistory=false}={}) {
  const cutoff = millis(observedAt);
  if (!Number.isFinite(cutoff)) throw Error('invalid_research_cutoff');
  const portfolio = snapshot.portfolio ?? [];
  const own = (snapshot.own ?? []).filter(row => millis(row.observed_at) <= cutoff);
  const competitors = (snapshot.competitors ?? []).filter(row => millis(row.observed_at) <= cutoff);
  if (!portfolio.length || (!own.length&&!allowEmptyGroupHistory)) throw Error('missing_real_portfolio_or_listing_history');
  const groups = new Map(), memberships = new Map();
  for (const row of portfolio) {
    if (!sku(row)) continue;
    const key = keyOf(row), [category,subgroup] = key.split('\0');
    if (!groups.has(key)) groups.set(key,{id:digest(key),category,subgroup,skus:new Set(),rows:[]});
    groups.get(key).skus.add(sku(row));
    if (!memberships.has(sku(row))) memberships.set(sku(row),new Set());
    memberships.get(sku(row)).add(key);
  }
  const market = buildMarket(competitors);
  const sales = bySku(snapshot.sales ?? [],'available_at',row => row.closed === true && row.grain==='month' && number(row.units)!==null);
  const stocksRaw = bySku((snapshot.stocks ?? []).map(row=>({...row,warehouse:row.warehouse||row.source})),
    'observed_at',row => row.warehouse && number(row.quantity)!==null);
  // A stock series with multiple warehouse scopes needs an explicitly reconciled total.
  const stocks = new Map([...stocksRaw].filter(([,rows]) => new Set(rows.map(row => row.warehouse)).size === 1));
  let unmatched = 0;
  for (const raw of own) {
    const membership = memberships.get(sku(raw));
    if (!membership || !Number.isFinite(millis(raw.observed_at))) { unmatched++; continue; }
    const explicit = raw.category && raw.subgroup ? keyOf(raw) : null;
    const group = explicit && membership.has(explicit) ? explicit : membership.size===1 ? [...membership][0] : null;
    if (!group || (explicit && !membership.has(explicit))) { unmatched++; continue; }
    const scopeKeys=snapshot.market_scope_map?snapshot.market_scope_map[groups.get(group).id]??[]:null;
    groups.get(group).rows.push(augment({...raw,market_scope_keys:scopeKeys},market,sales,stocks));
  }
  const hourly=new Map(), feedback=new Map();
  for (const row of snapshot.hourly??[]) {
    if (millis(row.observed_at)<=cutoff) seen(hourly,keyForGroup(row.category,row.subgroup)).push(row);
  }
  for (const row of snapshot.pilot_feedback??[]) {
    if (row.usage==='association_only' && millis(row.finished_at)<=cutoff) seen(feedback,row.group_id).push(row);
  }
  const verifiedExperiments = snapshot.sources?.experiments?.reviewed === true && Array.isArray(snapshot.experiments)
    ? snapshot.experiments : [];
  let experimentalConfirmations = 0;
  const results = [...groups.entries()].map(([key,group]) => {
    const {pairs,forecast} = compatiblePairs(group.rows);
    const hypotheses = factors.map(spec => factorResult(key,spec,pairs,group.rows,observedAt));
    const commercial = {
      sales: (snapshot.sales ?? []).filter(row=>group.skus.has(sku(row))).length,
      stock: (snapshot.stocks ?? []).filter(row=>group.skus.has(sku(row))).length,
    };
    for (const hypothesis of hypotheses) {
      if (commercial[hypothesis.factor]>0 && hypothesis.status==='insufficient_data') {
        hypothesis.reason += ' Число полученных записей по группе: '+commercial[hypothesis.factor]+'.';
      }
    }
    adjustHolm(hypotheses);
    for (const item of hypotheses) {
      if (item.q_value == null) continue;
      const direction = Math.sign(item.effect);
      if (item.q_value <= .10 && (item.ci_low > 0 || item.ci_high < 0) &&
          direction && direction === item.notes.heldout_direction && direction === item.notes.train_direction) {
        item.status = item.notes.expected && item.notes.expected !== direction ? 'refuted' : 'probable';
        if (item.status === 'refuted') item.reason = 'Наблюдаемое направление против заданного ожидания. Причинный эффект не установлен.';
      }
      item.p_value = bound(item.p_value);
      item.q_value = bound(item.q_value);
    }
    const protocols=verifiedExperiments.filter(protocol =>
      protocol.category===group.category && protocol.subgroup===group.subgroup);
    const experimental=assessExperiments(protocols,group.rows,{cutoff,rankOf:rank,contextOf:contexts,evidenceOf:eventRef});
    for (const hypothesis of hypotheses) {
      const trial=experimental.find(result=>result.factor===hypothesis.factor);
      if (!trial) continue;
      experimentalConfirmations++;
      hypothesis.status='confirmed_experimental';
      hypothesis.method='Контролируемый кластерный эксперимент, перестановочная проверка по кластерам.';
      hypothesis.reason='Эффект в проверенной выборке по зарегистрированному протоколу.';
      hypothesis.effect=trial.effect;
      hypothesis.ci_low=null;
      hypothesis.ci_high=null;
      hypothesis.p_value=trial.p_value;
      hypothesis.q_value=Math.min(1,trial.p_value*protocols.length);
      hypothesis.n=trial.clusters;
      hypothesis.evidence=trial.evidence;
      hypothesis.notes={protocol_id:trial.protocol_id,intervention_at:trial.intervention_at};
    }
    const marketRuns = new Map();
    for (const row of group.rows) for (const point of contextCandidates(row,market)) {
      marketRuns.set(point.context+'\0'+point.scope_key+'\0'+point.run_id+'\0'+point.observed_at,point);
    }
    const byContext = new Map();
    for (const point of marketRuns.values()) seen(byContext,[point.context,point.scope_key,point.parser_version,point.depth].join('\0')).push(point);
    let competitorPairs = 0;
    const deltas = [];
    for (const points of byContext.values()) {
      points.sort((a,b) => millis(a.observed_at)-millis(b.observed_at));
      for (let i=1;i<points.length;i++) {
        const a=points[i-1],b=points[i],elapsed=millis(b.observed_at)-millis(a.observed_at);
        if (a.run_id===b.run_id || elapsed<2*HOUR || elapsed>7*DAY) continue;
        for (const [id,position] of b.ranks) if (a.ranks.has(id)) {
          competitorPairs++;
          deltas.push(a.ranks.get(id)-position);
        }
      }
    }
    const pilotFeedback=(feedback.get(group.id)??[]).slice(0,20);
    for (const hypothesis of hypotheses) {
      const pilots=pilotFeedback.filter(item=>item.factor===hypothesis.factor);
      if (pilots.length) hypothesis.pilot_feedback=pilots;
    }
    const newest = values => values.reduce((latest,value) => !latest || millis(value)>millis(latest) ? value : latest,null);
    return {
      group:{id:group.id,category:group.category,subgroup:group.subgroup,sku_count:group.skus.size,
        ranked_sku:new Set(group.rows.filter(rank).map(sku)).size,own_observations:group.rows.length,
        own_pairs:pairs.length,market_snapshots:marketRuns.size,competitor_pairs:competitorPairs,
        competitor_median_delta:median(deltas),hypothesis_count:hypotheses.length,
        last_at:newest(group.rows.map(row=>row.observed_at)),
        latest_market_at:newest([...marketRuns.values()].map(point=>point.observed_at)),
        intraday:intradaySummary(hourly.get(group.id)??[]),pilot_feedback:pilotFeedback},
      hypotheses,model:forecastTop10(forecast),
    };
  });
  return {results, coverage:{sku_count:memberships.size,group_count:groups.size,own:own.length,competitors:competitors.length,
    unresolved_group:unmatched,sources:snapshot.sources ?? {},experimental_confirmations:experimentalConfirmations,
    hourly_observations:[...hourly.values()].reduce((total,rows)=>total+rows.length,0),
    pilot_feedback:[...feedback.values()].reduce((total,rows)=>total+rows.length,0)}};
}
