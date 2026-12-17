import {digest,epoch} from './strategy-data.mjs';

const cardFactors=new Set(['price','availability','delivery','reviews','rating','photos','description','discount','promo','attributes']);
const finite=value=>Number.isFinite(value);
const featureNames={
  price:'price',availability:'availability',delivery:'delivery',reviews:'reviews',rating:'rating',
  photos:'photos',attributes:'attributes',discount:'discount',promo:'promo',relative_price:'relative_price',
  stock:'stock',sales:'sell_in_monthly_change',advertising:'advertising',popularity:'popularity',
};

function observation(row,contextOf) {
  const at=epoch(row.observed_at);
  if (!row.sku||!row.run_id||!row.query||!finite(at)||!Number.isInteger(row.depth)||row.depth<1) return null;
  const state=['observed','visible','exact','ranked','in_top120'].includes(row.state)?'exact':row.state;
  const features={},feature_times={};
  for (const [source,dest] of Object.entries(featureNames)) {
    const value=row.values?.[source];
    if (!finite(value)) continue;
    const time=cardFactors.has(source)?row.card_at:row.feature_times?.[source];
    if (!finite(epoch(time))||epoch(time)>at) continue;
    features[dest]=value;
    feature_times[dest]=time;
  }
  return {sku:row.sku,context:digest(contextOf(row)),observed_at:row.observed_at,run_id:row.run_id,
    rank:state==='exact'&&Number.isInteger(row.rank)&&row.rank>0&&row.rank<=row.depth?row.rank:null,
    depth:row.depth,state,features,feature_times};
}

export function rankingGroupInput(group, hourly, contextOf, nativeMarket=[]) {
  const observations=[];
  for (const row of group.rows) {
    const entry=observation(row,contextOf);
    if (entry) observations.push(entry);
  }
  for (const row of hourly) {
    if (!group.skus.has(row.sku)) continue;
    // The hourly series has positions but no contemporaneous card measurements in its feed.
    const entry=observation(row,contextOf);
    if (entry) observations.push(entry);
  }
  for (const row of nativeMarket) {
    const entry=observation(row,item=>contextOf(item)+'\0'+item.scope_key);
    if (entry) observations.push(entry);
  }
  return {group_id:group.id,observations};
}
