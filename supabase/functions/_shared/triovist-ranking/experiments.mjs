import {median} from './statistics.mjs';

const days = 86400000;
const average = values => values.reduce((sum,value)=>sum+value,0)/values.length;
const positive = value => Number.isInteger(value) && value > 0;
const time = value => typeof value === 'string' ? Date.parse(value) : NaN;

function permutationTest(treatment,control) {
  const values = [...treatment,...control];
  const effect = average(treatment)-average(control);
  let seed = 5497, moreExtreme = 0;
  for (let iteration=0;iteration<999;iteration++) {
    const shuffled = [...values];
    for (let i=shuffled.length-1;i>0;i--) {
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const j=Math.floor(seed/2**32*(i+1));
      [shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];
    }
    const candidate=average(shuffled.slice(0,treatment.length))-average(shuffled.slice(treatment.length));
    if (Math.abs(candidate)>=Math.abs(effect)) moreExtreme++;
  }
  return {effect,p_value:(moreExtreme+1)/1000};
}

/**
 * Only previously reviewed, logged experiments enter this path. Existing observational
 * snapshots and recommendations cannot create a reviewed experiment by inference.
 */
export function assessExperiments(records, rows, {cutoff,rankOf,contextOf,evidenceOf}) {
  const eligible = Array.isArray(records) ? records : [];
  const results = [];
  for (const protocol of eligible) {
    const intervention=time(protocol.intervention_at);
    const start=time(protocol.preregistered_at);
    const evidenceAt=time(protocol.source_available_at);
    if (protocol.design!=='cluster_randomized' || protocol.review_status!=='verified' || !protocol.protocol_id ||
        !(start<intervention && intervention<=evidenceAt && evidenceAt<=cutoff) ||
        !protocol.query || ![-1,1].includes(protocol.expected_direction) ||
        !positive(protocol.minimum_rank_effect) || !Array.isArray(protocol.assignments)) continue;
    const assignments = protocol.assignments;
    if (new Set(assignments.map(x=>x.sku)).size!==assignments.length) continue;
    const clusters=new Map();
    const evidence=[];
    for (const subject of assignments) {
      if (!subject.cluster || !['control','treatment'].includes(subject.arm)) break;
      const series=rows.filter(row=>String(row.sku??'').trim()===String(subject.sku??'').trim() && row.query===protocol.query)
        .sort((a,b)=>time(a.observed_at)-time(b.observed_at));
      // Require the closest observation on each side, including missing ranks.
      const before=series.findLast(row=>time(row.observed_at)<intervention);
      const after=series.find(row=>time(row.observed_at)>=intervention);
      if (!before || !after || !rankOf(before) || !rankOf(after) || contextOf(before)!==contextOf(after) ||
          intervention-time(before.observed_at)>7*days || time(after.observed_at)-intervention>7*days) break;
      const current=clusters.get(subject.cluster)??{arm:subject.arm,deltas:[]};
      if (current.arm!==subject.arm) break;
      if (protocol.factor==='unexplained' || protocol.factor==='seasonality') break;
      const previous=before.values[protocol.factor], next=after.values[protocol.factor];
      if (previous==null || next==null || (subject.arm==='treatment' && previous===next) ||
          (subject.arm==='control' && previous!==next)) break;
      current.deltas.push(rankOf(before)-rankOf(after));
      clusters.set(subject.cluster,current);
      evidence.push(evidenceOf(after,before,protocol.factor));
    }
    if (evidence.length!==assignments.length) continue;
    const blocks=[...clusters.values()];
    const arm=name=>blocks.filter(x=>x.arm===name).map(x=>median(x.deltas));
    const treatment=arm('treatment'),control=arm('control');
    if (treatment.length<6 || control.length<6) continue;
    const trial=permutationTest(treatment,control);
    if (trial.p_value*eligible.length>.05 || Math.sign(trial.effect)!==protocol.expected_direction ||
        Math.abs(trial.effect)<protocol.minimum_rank_effect) continue;
    results.push({...trial,factor:protocol.factor,protocol_id:protocol.protocol_id,
      intervention_at:protocol.intervention_at,clusters:blocks.length,evidence:evidence.slice(0,12)});
  }
  return results;
}
