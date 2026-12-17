import {catalogGroup,day,digest,epoch,intradaySummary,keyForGroup,measured,rankOf,seriesKey} from './strategy-data.mjs';
import {median} from './statistics.mjs';

const DAY=86400000;
const MAX_ACTIONS=160;
export const STRATEGY_VERSION='strategy-native-2026-12-17.1';
const sorted = rows => rows.sort((a,b)=>epoch(a.observed_at)-epoch(b.observed_at));
const usable = (row,target) => Boolean(row && (rankOf(row)!==null || row.state==='not_found' ||
  (row.state==='outside_depth' && row.depth>=target)));

function classifyPositions(snapshot,plan,cutoff) {
  const membership=new Map();
  for (const row of snapshot.portfolio??[]) {
    const groups=membership.get(row.sku)??new Set();
    groups.add(keyForGroup(row.category,row.subgroup));
    membership.set(row.sku,groups);
  }
  const bySku=new Map();
  for (const row of [...(snapshot.own??[]),...(snapshot.hourly??[])]) {
    const time=epoch(row.observed_at);
    if (!row.query || !Number.isFinite(time) || time>cutoff || !membership.get(row.sku)?.has(plan.group_id)) continue;
    if (row.category && row.subgroup ? keyForGroup(row.category,row.subgroup)!==plan.group_id : membership.get(row.sku).size!==1) continue;
    if (!bySku.has(row.sku)) bySku.set(row.sku,[]);
    bySku.get(row.sku).push(row);
  }
  for (const rows of bySku.values()) sorted(rows);
  return bySku;
}

function seriesFor(rows,pin,started) {
  const anchor=pin ? null : rows.findLast(row=>!Number.isFinite(started)||epoch(row.observed_at)<started);
  const key=pin?.context??(anchor?seriesKey(anchor):null);
  const matching=rows.filter(row=>seriesKey(row)===key);
  const deduped=[];
  for (const row of matching) {
    const prev=deduped.at(-1);
    if (prev?.run_id===row.run_id && prev.run_id!=null) {
      deduped[deduped.length-1]=rankOf(prev)===rankOf(row) && prev.state===row.state
        ? row : {...row,rank:null,state:'ambiguous'};
    } else deduped.push(row);
  }
  return {key,rows:deduped};
}

function position(row,context) {
  return row ? {sku:row.sku,observed_at:row.observed_at,query:row.query,source:row.source==='21vek_hourly'?'Внутридневный TOP120':'CRM TOP60',
    run_id:row.run_id??null,observed_rank:rankOf(row),rank_state:row.state??'unresolved',context,depth:row.depth??null,
    organic_rank:row.organic_rank_verified===true && Number.isInteger(row.organic_rank) && row.organic_rank>0?row.organic_rank:null,
    commercial_signal:row.ad_status==='verified_paid'?'paid_verified':row.organic_rank_verified===true?'organic_verified':'unknown'} : null;
}

function internalTrack(snapshot,asOf) {
  const sales=new Map(), stocks=new Map();
  for (const row of snapshot.sales??[]) {
    if (row.source!=='triovist_internal_sell_in' || measured(row.units)===null ||
      !Number.isFinite(epoch(row.source_imported_at)) || epoch(row.source_imported_at)>asOf) continue;
    const prev=sales.get(row.sku);
    if (!prev || String(row.period)>String(prev.period)) sales.set(row.sku,row);
  }
  for (const row of snapshot.stocks??[]) {
    const qty=measured(row.quantity),warehouse=row.warehouse??row.source;
    if (!warehouse || qty===null || !Number.isFinite(epoch(row.observed_at)) || epoch(row.observed_at)>asOf) continue;
    const forSku=stocks.get(row.sku)??new Map();
    const previous=forSku.get(warehouse);
    if (!previous || epoch(row.observed_at)>epoch(previous.observed_at)) forSku.set(warehouse,row);
    stocks.set(row.sku,forSku);
  }
  return {sales,stocks};
}

function marketByPhrase(rows,asOf,scopeKeys) {
  const market=new Map();
  for (const row of rows) {
    const time=epoch(row.observed_at);
    if (!row.query || !row.item_id || !Number.isFinite(time) || time>asOf || time<asOf-35*DAY || rankOf(row)===null ||
      (scopeKeys&&!scopeKeys.includes(row.scope_key))) continue;
    const match=market.get(row.query)??[];
    match.push(row);
    market.set(row.query,match);
  }
  return market;
}

function comparableMarket(market,position) {
  const at=epoch(position?.observed_at);
  if (!Number.isFinite(at)) return 0;
  const captures=(market.get(position.query)??[]).filter(row=>{
    const elapsed=at-epoch(row.observed_at);
    return elapsed>=0 && elapsed<=2*DAY;
  });
  if (new Set(captures.map(row=>row.scope_key)).size!==1) return 0;
  const newest=captures.reduce((time,row)=>Math.max(time,epoch(row.observed_at)),-Infinity);
  return new Set(captures.filter(row=>epoch(row.observed_at)===newest).map(row=>row.item_id)).size;
}

function rec(sku,kind,title,reason,action,effect,risk,evidence,priority='medium',confidence='low') {
  return {id:digest([sku,kind].join('\0')).slice(0,32),sku,kind,title,reason,action,expected_effect:effect,
    risk,priority,confidence,evidence,requires_approval:kind!=='monitoring'};
}

const observedFresh=(time,at,limit=DAY)=>Number.isFinite(epoch(time))&&epoch(time)<=at&&at-epoch(time)<=limit;
function stockRows(rows,at) {
  return rows.map(row=>{
    const date=String(row.snapshot_date??'');
    const sourceDay=Date.parse(date+'T00:00:00+03:00');
    return {quantity:measured(row.quantity),warehouse:row.warehouse??row.source,source:row.source??null,
      observed_at:row.observed_at,snapshot_date:row.snapshot_date??null,unit:row.unit??null,
      fresh:observedFresh(row.observed_at,at)&&Number.isFinite(sourceDay)&&
        sourceDay<=at&&at-sourceDay<2*DAY};
  });
}
function stockLabel(stocks) {
  const partner=stocks.find(row=>row.warehouse==='partner_stock_free');
  const fresh=stocks.filter(row=>row.fresh);
  return (partner?.fresh?partner:null)??(fresh.length===1?fresh[0]:null)??partner??(stocks.length===1?stocks[0]:null);
}
function availabilityTransitions(rows,cardAt) {
  const states=new Map();
  for (const row of rows) {
    if (!row.card_at||epoch(row.card_at)>epoch(cardAt)) continue;
    if (!states.has(row.card_at)) states.set(row.card_at,new Set());
    states.get(row.card_at).add(row.availability_state);
  }
  const ordered=[...states].sort((a,b)=>epoch(a[0])-epoch(b[0]));
  const last=ordered.at(-1), prior=ordered.at(-2);
  if (!last||!prior||last[1].size!==1||prior[1].size!==1) return null;
  const [before]=prior[1],[after]=last[1];
  if (!['in','out'].includes(before)||!['in','out'].includes(after)||before===after) return null;
  return {before,after,before_at:prior[0],after_at:last[0]};
}
function rankChangeState(before,current,fresh) {
  if (!before||!current||!fresh) return 'unknown';
  const a=before.observed_rank,b=current.observed_rank;
  if (a!=null&&b!=null) return a>b?'improved':a<b?'worsened':'unchanged';
  if (a!=null&&['outside_depth','not_found'].includes(current.rank_state)) return 'left';
  if (b!=null&&['outside_depth','not_found'].includes(before.rank_state)) return 'entered';
  return 'unknown';
}
function suggestions(item,card,stocks,hypotheses,at) {
  const evidence=card?{source:'CRM TOP+карточка',card_at:card.card_at,card_run_id:card.card_run_id??null,
    rank_run_id:card.run_id??null,query:card.query??null,availability_state:card.availability_state,
    delivery_days:card.delivery_days??null,delivery_region:card.delivery_region??null}:null;
  const diagnostic=Boolean(card&&card.card_run_id&&observedFresh(card.card_at,at));
  const partner=stocks.find(row=>row.warehouse==='partner_stock_free');
  if (diagnostic && card.availability_state==='out' && partner?.fresh && Number.isInteger(partner.quantity)&&partner.quantity>0 &&
      measured(card.delivery_days)>0 && card.delivery_region==='minsk') {
    const proposal=rec(item.sku,'availability','Согласовать восстановление доступности товара',
      'Свежий снимок 21vek показывает отсутствие товара; подтверждённый свободный остаток партнёра положительный и срок доставки известен.',
      `Разрешить выставление товара в количестве до ${partner.quantity} шт. с подтверждённым сроком доставки ${card.delivery_days} дн.`,
      'Сравнить позиции до и после восстановления, контролируя цену, срок доставки и контрольные товары. Численный эффект пока неизвестен.',
      'Остаток и срок могут измениться до выполнения; перед исполнением требуется новый актуальный снимок.',
      {...evidence,before_value:'out',stock:partner},'high','high_fact');
    // The historical generic check and a concrete restoration are different decisions.
    proposal.id=digest([item.sku,'restore_availability',partner.quantity,card.delivery_days].join('\0')).slice(0,32);
    return proposal;
  }
  if (diagnostic && card.availability_state==='out') return rec(item.sku,'monitoring','Отслеживаем недоступность товара',
    partner?.fresh?'Витрина показывает отсутствие. Свежий остаток или срок доставки не подтверждает возможность восстановления.':
      'Витрина показывает отсутствие. Свежего остатка партнёра для решения пока нет.',
    'Агент автоматически сверяет новые снимки витрины, остатков партнёра и доставки; решение будет предложено при достаточных данных.',
    'Зафиксировать переход в доступность и сопоставить позиции.',null,{...evidence,stock:partner??null},'low');
  if (diagnostic && card.description===false) return rec(item.sku,'monitoring','Отслеживаем содержание карточки',
    'Парсер зафиксировал отсутствие описания. Независимое подтверждение карточки пока отсутствует.',
    'Агент продолжает сопоставлять опубликованные снимки карточки и выдачи.',null,null,evidence,'low');
  const lead=hypotheses.find(h=>h.status==='probable' && h.usage==='association_only');
  return rec(item.sku,'monitoring','Наблюдать при неизменных условиях',
    lead?'Исследователь отметил «Вероятная связь». Доступные наблюдения пока не устанавливают эффект вмешательства.':
      'По доступным данным нет достаточного основания рекомендовать конкретное коммерческое изменение.',
    'Агент собирает сопоставимые наблюдения в одной фразе и автоматически фиксирует доступность, цену и другие измеренные факторы.',
    'Оценить исходный уровень и естественные колебания.',
    'Внутренние продажи, рекламный статус и рыночные данные могут быть неполными.',
    lead?{factor:lead.factor,usage:'association_only',hypothesis_id:lead.id}:{});
}

function mostRecentApply(events) {
  return events.filter(event=>['apply','applied','apply_recorded','action_applied'].includes(event.kind??event.event_type))
    .sort((a,b)=>epoch(b.applied_at??b.created_at)-epoch(a.applied_at??a.created_at))[0];
}

function beforeAfter(rows,cut) {
  const rawBefore=rows.findLast(row=>epoch(row.observed_at)<cut);
  const rawAfter=rows.find(row=>epoch(row.observed_at)>=cut);
  const before=rows.findLast(row=>epoch(row.observed_at)<cut&&rankOf(row)!==null);
  const after=rows.find(row=>epoch(row.observed_at)>=cut&&rankOf(row)!==null);
  if (!before || !after || cut-epoch(before.observed_at)>3*DAY || epoch(after.observed_at)-cut>3*DAY) return null;
  return {before,after,delta:before.rank-after.rank,missing_bridge:rawBefore!==before||rawAfter!==after};
}

function evaluation({apply,actions,bySku,pins,at,groupItems}) {
  if (!apply) return {status:'observing',reason:'Зафиксированного изменения пока нет. Измеряется исходная динамика.'};
  const detail=apply.details??apply.detail??apply.payload??apply.data??apply;
  const appliedAt=detail.applied_at??detail.changed_at??apply.applied_at;
  const cut=epoch(appliedAt);
  const id=detail.action_id??detail.recommendation_id??apply.action_id;
  const action=detail.action??actions.find(row=>row.id===id);
  const sku=action?.sku;
  if (!sku || !Number.isFinite(cut)) return {status:'insufficient_data',reason:'Нет времени изменения и сопоставимого исходного товара.'};
  const treated=seriesFor(bySku.get(sku)??[],pins?.[sku],cut);
  const movement=beforeAfter(treated.rows,cut);
  if (!movement) return {status:'insufficient_data',factor:action.kind,sku,applied_at:appliedAt,usage:'association_only',
    reason:'На ближайших замерах до и после изменения пока нет двух точных сопоставимых мест.'};
  const rankGap=Math.max(5,Math.round(movement.before.rank/2));
  const controls=groupItems.filter(item=>item.sku!==sku).map(item=>{
    const matched=(bySku.get(item.sku)??[]).filter(row=>seriesKey(row)===treated.key);
    const pair=beforeAfter(matched,cut);
    return pair && Math.abs(pair.before.rank-movement.before.rank)<=rankGap ? {sku:item.sku,...pair} : null;
  }).filter(Boolean).sort((a,b)=>Math.abs(a.before.rank-movement.before.rank)-Math.abs(b.before.rank-movement.before.rank)).slice(0,5);
  const robust=controls.filter(row=>!row.missing_bridge&&Math.abs(epoch(row.before.observed_at)-epoch(movement.before.observed_at))<=12*3600000 &&
    Math.abs(epoch(row.after.observed_at)-epoch(movement.after.observed_at))<=12*3600000);
  const allCards=(bySku.get(sku)??[]).filter(row=>row.source!=='21vek_hourly' && epoch(row.card_at)<=at);
  const beforeCard=allCards.findLast(row=>epoch(row.card_at)<cut), afterCard=allCards.find(row=>epoch(row.card_at)>=cut);
  const check = action.kind==='availability' ? beforeCard?.availability_state==='out' && afterCard?.availability_state==='in'
    : action.kind==='description' ? beforeCard?.description===false && afterCard?.description===true : false;
  const costStable=measured(beforeCard?.price)!==null && measured(beforeCard?.price)===measured(afterCard?.price);
  const concurrentlyChanged=allCards.some(row=>epoch(row.card_at)>=cut && epoch(row.card_at)<=epoch(movement.after.observed_at)
    && action.kind!=='availability' && row.availability_state!==beforeCard?.availability_state);
  const ready=robust.length>=2 && check && costStable && !concurrentlyChanged && !movement.missing_bridge;
  const control=robust.length?median(robust.map(row=>row.delta)):null;
  return {status:ready?'observational_comparison':'insufficient_data',factor:action.kind,sku,applied_at:appliedAt,
    usage:'association_only',verified_factor_change:check,observed_change:movement.delta,missing_bridge:movement.missing_bridge,
    adjusted_change:ready?movement.delta-control:null,controls:robust.map(row=>({sku:row.sku,change:row.delta,
      before:position(row.before,treated.key),after:position(row.after,treated.key)})),
    before:position(movement.before,treated.key),after:position(movement.after,treated.key),
    confounders:['рекламная маркировка отсутствует','изменения конкурентов и сезонность могут влиять'],
    reason:ready?'Наблюдаемая разница изменения относительно контрольных SKU. Причинный эффект не установлен.':
      'Замер до и после есть. Для отделения эффекта нужны подтверждение одного фактора, стабильная цена и сопоставимые контрольные товары.'};
}

export function analyzePlan(snapshot,plan,{events=[],checkpoints=[],handoff={hypotheses:[]},now=Date.now()}={}) {
  const end=epoch(plan.ends_at);
  const at=Math.min(now,Number.isFinite(end)?end:now);
  const started=epoch(plan.started_at), realGroup=catalogGroup(snapshot,plan.group_id);
  const selected=new Set(plan.skus), currentNames=new Map(realGroup.map(item=>[item.sku,item]));
  const pastNames=new Map((checkpoints[0]?.summary?.products??[]).map(item=>[item.sku,item.product_name]));
  const items=plan.skus.map(sku=>currentNames.get(sku)??{sku,product_name:pastNames.get(sku)??sku});
  const bySku=classifyPositions(snapshot,plan,at);
  const scopeKeys=snapshot.market_scope_map?.[plan.group_id]??[];
  const commercial=internalTrack(snapshot,at), market=marketByPhrase(snapshot.competitors??[],at,scopeKeys);
  const research=(handoff.hypotheses??[]).filter(row=>row.group_id===plan.group_id &&
    ['association_only','experimental'].includes(row.usage));
  const priorBaseline=Number.isFinite(started)?checkpoints.find(row=>row.summary?.baseline?.started_at===plan.started_at)?.summary.baseline:null;
  const baseline={started_at:plan.started_at??null,by_sku:{...(priorBaseline?.by_sku??{})}};
  const products=[], actions=[], observations=[], byDay=new Map(), hourly=[];
  for (const item of items) {
    const rows=bySku.get(item.sku)??[];
    const pin=baseline.by_sku[item.sku];
    const series=seriesFor(rows,pin,started);
    const hourlySeries=rows.filter(row=>row.source==='21vek_hourly');
    hourly.push(...hourlySeries);
    const latest=series.rows.at(-1);
    const priorDay=latest?series.rows.findLast(row=>day(row.observed_at)<day(latest.observed_at)):null;
    const first=Number.isFinite(started)?series.rows.findLast(row=>epoch(row.observed_at)<started):latest;
    if (!pin && first && (!Number.isFinite(started)||started-epoch(first.observed_at)<=7*DAY)) {
      baseline.by_sku[item.sku]={context:series.key,position:position(first,series.key)};
    }
    const before=baseline.by_sku[item.sku]?.position??null;
    const current=position(latest,series.key);
    const known=usable(latest,plan.target_rank);
    const fresh=latest && at-epoch(latest.observed_at)<=3*DAY;
    const cards=rows.filter(row=>row.source!=='21vek_hourly' && Number.isFinite(epoch(row.card_at)) && epoch(row.card_at)<=at)
      .sort((a,b)=>epoch(a.card_at)-epoch(b.card_at));
    const card=cards.at(-1);
    const currentAvailability=card?.availability_state??'unknown';
    const matchingCard=cards.filter(row=>row.card_at===card?.card_at);
    const availabilityState=new Set(matchingCard.map(row=>row.availability_state)).size>1?'unknown':currentAvailability;
    const latestHourly=hourlySeries.findLast(row=>!current?.query||row.query===current.query)??hourlySeries.at(-1);
    const sale=commercial.sales.get(item.sku);
    const stocks=stockRows([...(commercial.stocks.get(item.sku)?.values()??[])],at);
    const itemResearch=research.filter(row=>row.status==='probable' && row.usage==='association_only');
    const action=suggestions(item,card?{...card,availability_state:availabilityState}:null,stocks,itemResearch,at);
    actions.push(action);
    const visible=new Map();
    for (const row of [...series.rows.slice(-4),...hourlySeries.slice(-3)]) {
      visible.set(JSON.stringify([row.run_id,row.query,row.parser_version]),position(row,seriesKey(row)));
    }
    observations.push(...visible.values());
    const byItemDay=new Map();
    for (const row of series.rows) {
      if (!Number.isFinite(started)||epoch(row.observed_at)>=started) byItemDay.set(day(row.observed_at),row);
    }
    for (const [date,row] of byItemDay) {
      if (!byDay.has(date)) byDay.set(date,{date,observations:0,top:0});
      if (usable(row,plan.target_rank)) {
        byDay.get(date).observations++;
        if (rankOf(row)!==null && row.rank<=plan.target_rank) byDay.get(date).top++;
      }
    }
    products.push({...item,observed_rank:current?.observed_rank??null,organic_rank:current?.organic_rank??null,
      observed_at:current?.observed_at??null,query:current?.query??null,state:current?.rank_state??'unresolved',
      baseline_rank:before?.observed_rank??null,
      baseline_observed_at:before?.observed_at??null,baseline_state:before?.rank_state??'unresolved',
      baseline_rank_source:before?.source??null,rank_source:current?.source??null,rank_depth:current?.depth??null,
      latest_hourly:position(latestHourly,latestHourly?seriesKey(latestHourly):null),
      change_state:rankChangeState(before,current,fresh),
      day_change_state:rankChangeState(position(priorDay,series.key),current,
        fresh&&day(latest.observed_at)===day(new Date(at).toISOString())&&
        Number.isFinite(epoch(priorDay?.observed_at))&&epoch(latest.observed_at)-epoch(priorDay.observed_at)<=3*DAY),
      rank_change:fresh&&current?.observed_rank!=null && before?.observed_rank!=null?before.observed_rank-current.observed_rank:null,
      goal_rank:plan.target_rank,rank_fresh:Boolean(fresh),measured:known&&Boolean(fresh),
      observed_top:known&&fresh?rankOf(latest)!==null&&latest.rank<=plan.target_rank:null,
      market_items:comparableMarket(market,current),
      price:card?measured(card.price):null,price_at:card?.card_at??null,
      sell_in_units:sale?.units??null,sell_in_revenue:sale?.revenue_byn??null,sell_in_period:sale?.period??null,
      availability_state:availabilityState,availability_at:card?.card_at??null,
      availability_source:card?.card_run_id?'Карточка 21vek':null,
      availability_fresh:observedFresh(card?.card_at,at),
      availability_change:availabilityTransitions(cards,card?.card_at),
      sales_units:null,sales_revenue:null,profit:null,stocks,stock_summary:stockLabel(stocks),action_id:action.id});
  }
  observations.sort((a,b)=>epoch(b.observed_at)-epoch(a.observed_at));
  const tracked=products.filter(row=>row.measured), top=tracked.filter(row=>row.observed_top);
  const organic=products.filter(row=>row.organic_rank!==null).length;
  const apply=mostRecentApply(events);
  const knownActions=[...checkpoints.flatMap(row=>row.actions??[]),...actions];
  const appliedSkus=new Set(events.filter(event=>event.kind==='apply').map(event=>event.details?.action?.sku).filter(Boolean));
  let result=evaluation({apply,actions:knownActions,bySku,pins:baseline.by_sku,at,
    groupItems:realGroup.filter(row=>!appliedSkus.has(row.sku))});
  if (!apply && Number.isFinite(end) && now>=end) {
    result={status:'insufficient_data',reason:'Срок закончился без зафиксированного изменения. Эффект оценить невозможно.'};
  }
  if (Number.isFinite(started)) {
    const retention=day(new Date(at-35*DAY).toISOString());
    for (const previous of checkpoints[0]?.summary?.trends??[]) {
      if (previous.date<retention&&!byDay.has(previous.date)) byDay.set(previous.date,previous);
    }
  }
  const intraday=intradaySummary(hourly);
  const exact=tracked.filter(row=>row.observed_rank!==null);
  const outside=products.filter(row=>row.rank_fresh&&['outside_depth','not_found'].includes(row.state));
  const metrics={sku_count:selected.size,matched_skus:items.filter(item=>currentNames.has(item.sku)).length,observed_skus:tracked.length,top_skus:top.length,
    exact_skus:exact.length,outside_depth_skus:outside.filter(row=>row.state==='outside_depth').length,
    not_found_skus:outside.filter(row=>row.state==='not_found').length,unknown_skus:products.length-exact.length-outside.length,
    top5_skus:exact.filter(row=>row.observed_rank<=5).length,top10_skus:exact.filter(row=>row.observed_rank<=10).length,
    share_top_observed:tracked.length?top.length/tracked.length:null,organic_ranked_skus:organic,
    share_top_organic:organic?products.filter(row=>row.organic_rank!==null&&row.organic_rank<=plan.target_rank).length/organic:null,
    compared_skus:products.filter(row=>row.market_items>0).length,
    sales_units:null,sales_revenue:null,profit:null,sales_scope:'internal_sell_in_only',paid_history:'unavailable'};
  const prioritize={high:0,medium:1,low:2};
  actions.sort((a,b)=>prioritize[a.priority]-prioritize[b.priority]||a.sku.localeCompare(b.sku));
  const changed=Object.fromEntries(['improved','worsened','unchanged','entered','left','unknown'].map(state=>
    [state,products.filter(row=>row.change_state===state).length]));
  const dayChanged=Object.fromEntries(['improved','worsened','unchanged','entered','left','unknown'].map(state=>
    [state,products.filter(row=>row.day_change_state===state).length]));
  const approvedIds=new Set(events.filter(event=>['approve','apply'].includes(event.kind)).map(event=>event.action_id));
  const pending=actions.filter(action=>action.requires_approval&&!approvedIds.has(action.id)).length;
  const observing=actions.filter(action=>action.kind==='monitoring').length;
  const daily_summary={...changed,day_changes:dayChanged,availability_changed:products.filter(row=>row.availability_change).length,
    action_count:pending,monitoring_count:observing,goal_reached:plan.target_count==null?null:top.length>=plan.target_count,
    text:`За день по сопоставимому замеру: улучшение — ${dayChanged.improved}, снижение — ${dayChanged.worsened}, вышли за глубину или пропали — ${dayChanged.left}. С начала эксперимента улучшение у ${changed.improved}, снижение у ${changed.worsened}. Точных текущих мест — ${exact.length} из ${products.length}. ${pending?`Решения владельца: ${pending}.`:'Агент продолжает наблюдение, новых решений для согласования нет.'}`};
  const next=apply && (result.status!=='observational_comparison'||result.adjusted_change<=0)
    ? 'Проверить качество сравнения, подобрать контрольные SKU и повторить с одним фактором после согласования.'
    : apply ? 'Продлить наблюдение в том же контексте для проверки устойчивости результата.'
      : Number.isFinite(end)&&now>=end ? 'Выбрать одно проверяемое изменение и зафиксировать его дату в новом плане.' : null;
  return {
    observed_at:new Date(at).toISOString(),
    summary:{version:STRATEGY_VERSION,products,metrics,baseline,observations:observations.slice(0,250),
      trends:[...byDay.values()].sort((a,b)=>a.date.localeCompare(b.date)),
      research_run_id:handoff.run_id??null,research_count:research.length,daily_summary,
      python_model:handoff.python_model??null,
      intraday,hourly_source_at:intraday.newest_at,next_experiment:next},
    actions:actions.slice(0,MAX_ACTIONS),result,
  };
}
