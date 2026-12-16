import {catalogGroup,day,digest,epoch,intradaySummary,keyForGroup,measured,rankOf,seriesKey} from './strategy-data.mjs';
import {median} from './statistics.mjs';

const DAY=86400000;
const MAX_ACTIONS=160;
export const STRATEGY_VERSION='strategy-staging-2026-12-16.2';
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
    run_id:row.run_id??null,observed_rank:rankOf(row),rank_state:row.state??'unresolved',context,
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
    risk,priority,confidence,evidence};
}

function suggestions(item,card,hypotheses,at) {
  const evidence=card?{source:'CRM TOP+карточка',card_at:card.card_at,card_run_id:card.card_run_id??null,
    rank_run_id:card.run_id??null,query:card.query??null}:null;
  const diagnostic=Boolean(card && epoch(card.card_at)<=at && at-epoch(card.card_at)<=3*DAY);
  if (diagnostic && card.availability_state==='out') return rec(item.sku,'availability','Проверить витринное наличие',
    'Последний снимок карточки зафиксировал статус «нет в наличии».',
    'Сверить фактический доступный остаток и выполнимый срок доставки. Зафиксировать изменение, только если статус действительно восстановлен.',
    'Измерить изменение видимости после восстановления предложения. Ожидаемый сдвиг позиции неизвестен.',
    'Ошибочный остаток или обещание доставки могут привести к отменам.',{...evidence,before_value:'out'},'high','high_fact');
  if (diagnostic && card.availability_state==='in' && card.description===false) return rec(item.sku,'description','Проверить описание',
    'У доступной карточки парсер явно зафиксировал отсутствие описания.',
    'Проверить карточку. Если описание действительно отсутствует, протестировать только его заполнение по проверенным характеристикам.',
    'Проверить изменение видимости и динамику после заполнения. Величина эффекта неизвестна.',
    'Параллельное изменение цены или наличия помешает оценить результат.',{...evidence,before_value:false},'medium','high_fact');
  const lead=hypotheses.find(h=>h.status==='probable' && h.usage==='association_only');
  return rec(item.sku,'monitoring','Наблюдать при неизменных условиях',
    lead?'Исследователь отметил «Вероятная связь». Доступные наблюдения пока не устанавливают эффект вмешательства.':
      'По доступным данным нет достаточного основания рекомендовать конкретное коммерческое изменение.',
    'Собрать сопоставимые наблюдения в одной фразе. Зафиксировать наличие, цену и возможные акции до выбора одного фактора.',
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
    const first=Number.isFinite(started)?series.rows.findLast(row=>epoch(row.observed_at)<started):latest;
    if (!pin && first && (!Number.isFinite(started)||started-epoch(first.observed_at)<=7*DAY)) {
      baseline.by_sku[item.sku]={context:series.key,position:position(first,series.key)};
    }
    const before=baseline.by_sku[item.sku]?.position??null;
    const current=position(latest,series.key);
    const known=usable(latest,plan.target_rank);
    const fresh=latest && at-epoch(latest.observed_at)<=3*DAY;
    const card=rows.findLast(row=>row.source!=='21vek_hourly' && row.card_at && epoch(row.card_at)<=at);
    const sale=commercial.sales.get(item.sku);
    const stocks=[...(commercial.stocks.get(item.sku)?.values()??[])].map(row=>({
      quantity:row.quantity,warehouse:row.warehouse??row.source,observed_at:row.observed_at,
    }));
    const itemResearch=research.filter(row=>row.status==='probable' && row.usage==='association_only');
    const action=suggestions(item,card,itemResearch,at);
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
      rank_change:current?.observed_rank!=null && before?.observed_rank!=null?before.observed_rank-current.observed_rank:null,
      goal_rank:plan.target_rank,measured:known&&Boolean(fresh),
      observed_top:known&&fresh?rankOf(latest)!==null&&latest.rank<=plan.target_rank:null,
      market_items:comparableMarket(market,current),
      price:card?measured(card.price):null,price_at:card?.card_at??null,
      sell_in_units:sale?.units??null,sell_in_revenue:sale?.revenue_byn??null,sell_in_period:sale?.period??null,
      sales_units:null,sales_revenue:null,profit:null,stocks,action_id:action.id});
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
  const metrics={sku_count:selected.size,matched_skus:items.filter(item=>currentNames.has(item.sku)).length,observed_skus:tracked.length,top_skus:top.length,
    share_top_observed:tracked.length?top.length/tracked.length:null,organic_ranked_skus:organic,
    share_top_organic:organic?products.filter(row=>row.organic_rank!==null&&row.organic_rank<=plan.target_rank).length/organic:null,
    compared_skus:products.filter(row=>row.market_items>0).length,
    sales_units:null,sales_revenue:null,profit:null,sales_scope:'internal_sell_in_only',paid_history:'unavailable'};
  const prioritize={high:0,medium:1,low:2};
  actions.sort((a,b)=>prioritize[a.priority]-prioritize[b.priority]||a.sku.localeCompare(b.sku));
  const next=apply && (result.status!=='observational_comparison'||result.adjusted_change<=0)
    ? 'Проверить качество сравнения, подобрать контрольные SKU и повторить с одним фактором после согласования.'
    : apply ? 'Продлить наблюдение в том же контексте для проверки устойчивости результата.'
      : Number.isFinite(end)&&now>=end ? 'Выбрать одно проверяемое изменение и зафиксировать его дату в новом плане.' : null;
  return {
    observed_at:new Date(at).toISOString(),
    summary:{version:STRATEGY_VERSION,products,metrics,baseline,observations:observations.slice(0,250),
      trends:[...byDay.values()].sort((a,b)=>a.date.localeCompare(b.date)),
      research_run_id:handoff.run_id??null,research_count:research.length,
      intraday,hourly_source_at:intraday.newest_at,next_experiment:next},
    actions:actions.slice(0,MAX_ACTIONS),result,
  };
}
