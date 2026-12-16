import {createHash} from 'node:crypto';

const HOUR = 3600000;
export const epoch = value => value ? Date.parse(value) : NaN;
export const day = value => new Date(epoch(value)+3*HOUR).toISOString().slice(0,10);
export const digest = value => createHash('sha256').update(value).digest('hex');
export const keyForGroup = (category,subgroup) => digest(category+'\0'+subgroup).slice(0,32);
export const measured = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
export const rankOf = row => row?.state==='observed' && Number.isInteger(row.rank) && row.rank>0 ? row.rank : null;
export const seriesKey = row => JSON.stringify([row.query,row.surface??'search',row.region??'unknown',row.sort??'default',
  row.device??'desktop',row.filters??'unknown',row.parser_version??'unknown',row.depth??'unknown']);

export function catalogGroup(snapshot,id) {
  const items=new Map();
  for (const row of snapshot.portfolio??[]) {
    if (keyForGroup(row.category,row.subgroup)!==id || !row.sku) continue;
    items.set(row.sku,{sku:row.sku,product_name:row.name||row.product_name||row.sku});
  }
  return [...items.values()].sort((a,b)=>a.sku.localeCompare(b.sku,'ru',{numeric:true}));
}

export function intradaySummary(rows) {
  const timelines = new Map(), runIds=new Set();
  let exact=0;
  for (const row of rows) {
    if (!row.sku || !row.query || !Number.isFinite(epoch(row.observed_at))) continue;
    const key=row.sku+'\0'+seriesKey(row);
    if (!timelines.has(key)) timelines.set(key,[]);
    timelines.get(key).push(row);
    runIds.add(row.run_id);
    if (rankOf(row)!==null) exact++;
  }
  const moves=[];
  let pairs=0;
  for (const timeline of timelines.values()) {
    timeline.sort((a,b)=>epoch(a.observed_at)-epoch(b.observed_at));
    for (let i=1;i<timeline.length;i++) {
      const before=timeline[i-1],after=timeline[i],gap=epoch(after.observed_at)-epoch(before.observed_at);
      if (day(before.observed_at)!==day(after.observed_at) || gap<30*60000 || gap>8*HOUR ||
        before.run_id===after.run_id || rankOf(before)===null || rankOf(after)===null) continue;
      pairs++;
      if (before.rank!==after.rank) moves.push({sku:after.sku,query:after.query,before_at:before.observed_at,
        after_at:after.observed_at,before_rank:before.rank,after_rank:after.rank,before_run_id:before.run_id,after_run_id:after.run_id});
    }
  }
  moves.sort((a,b)=>epoch(b.after_at)-epoch(a.after_at)||a.sku.localeCompare(b.sku));
  const newest=rows.reduce((latest,row)=>epoch(row.observed_at)>epoch(latest)||!latest?row.observed_at:latest,null);
  return {observations:rows.length,exact,runs:runIds.size,comparable_pairs:pairs,changed_pairs:moves.length,newest_at:newest,examples:moves.slice(0,8)};
}
