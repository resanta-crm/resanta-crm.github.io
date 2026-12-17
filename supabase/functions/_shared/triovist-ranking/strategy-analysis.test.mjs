import assert from 'node:assert/strict';
import test from 'node:test';
import {analyzePlan} from './strategy-analysis.mjs';
import {keyForGroup,seriesKey,digest} from './strategy-data.mjs';

const category='Бытовая техника',subgroup='Обогреватели';
const group_id=keyForGroup(category,subgroup);
const clock='2026-12-17T10:00:00Z';
const started='2026-12-16T14:35:00Z';
const prior='2026-12-16T10:00:00Z';
const current='2026-12-17T09:00:00Z';
const hourlyAt='2026-12-17T05:30:00Z';
const row=(sku,observed_at,rank,additional={})=>({
  sku,category,subgroup,observed_at,query:'конвектор',source:'promoted_21vek_top',
  surface:'search',sort:'default',device:'desktop',parser_version:'daily',depth:60,filters:'[]',state:rank==null?'outside_depth':'observed',
  rank,run_id:sku+observed_at,card_run_id:'card'+observed_at,card_at:observed_at,availability_state:'in',price:100,
  ...additional,
});
const stock=(sku,warehouse,quantity,snapshot_date)=>({sku,warehouse,source:warehouse,quantity,snapshot_date,
  observed_at:'2026-12-17T08:30:00Z',unit:'шт'});
const plan={group_id,category,subgroup,skus:['a','b','c'],target_rank:5,target_count:2,status:'active',started_at:started};

test('preserves pinned TOP60 comparison and provides independent TOP120 context, states and fresh dated availability',()=>{
  const baselineA=row('a',prior,17);
  const snapshot={
    portfolio:plan.skus.map(sku=>({sku,category,subgroup,product_name:sku})),
    own:[baselineA,row('a',current,null,{availability_state:'out',delivery_days:2,delivery_region:'minsk'}),
      row('b',prior,null),row('b',current,4),row('c',prior,8),row('c',current,9)],
    hourly:[row('a',hourlyAt,76,{source:'21vek_hourly',depth:120,parser_version:'hourly'})],
    stocks:[stock('a','partner_stock_free',2,'2026-12-01'),stock('a','crm_balance:local',1,'2026-12-17')],
  };
  const priorBaseline={started_at:started,by_sku:{a:{context:seriesKey(baselineA),position:{
    observed_rank:17,rank_state:'observed',observed_at:prior,source:'CRM TOP60',query:'конвектор',
  }}}};
  const result=analyzePlan(snapshot,plan,{now:Date.parse(clock),checkpoints:[{summary:{baseline:priorBaseline}}]});
  const {products,metrics,daily_summary}=result.summary;
  assert.deepEqual(result.summary.baseline.by_sku.a,priorBaseline.by_sku.a);
  assert.equal(products[0].observed_rank,null);
  assert.equal(products[0].state,'outside_depth');
  assert.equal(products[0].latest_hourly.observed_rank,76);
  assert.equal(products[0].latest_hourly.depth,120);
  assert.equal(products[0].change_state,'left');
  assert.equal(products[0].availability_state,'out');
  assert.equal(products[0].availability_at,current);
  assert.equal(products[0].availability_change.after,'out');
  assert.equal(products[0].stocks.find(x=>x.warehouse==='partner_stock_free').fresh,false);
  assert.equal(products[0].stock_summary.warehouse,'crm_balance:local');
  assert.equal(products[1].change_state,'entered');
  assert.equal(products[2].rank_change,-1);
  assert.equal(metrics.exact_skus,2);
  assert.equal(metrics.outside_depth_skus,1);
  assert.equal(metrics.top5_skus,1);
  assert.equal(metrics.top10_skus,2);
  assert.equal(metrics.unknown_skus,0);
  assert.equal(daily_summary.goal_reached,false);
  assert.equal(daily_summary.action_count,0);
  assert.ok(result.actions.every(a=>a.requires_approval===false));
});

test('only fresh partner inventory and observed delivery support a distinct concrete proposal',()=>{
  const own=[row('a',prior,17),row('a',current,null,{availability_state:'out',delivery_days:2,delivery_region:'minsk'})];
  const testPlan={...plan,skus:['a']};
  const snapshot={portfolio:[{sku:'a',category,subgroup}],own,stocks:[stock('a','partner_stock_free',3,'2026-12-17')]};
  const result=analyzePlan(snapshot,testPlan,{now:Date.parse(clock)});
  const proposal=result.actions[0];
  assert.equal(proposal.requires_approval,true);
  assert.equal(proposal.kind,'availability');
  assert.match(proposal.action,/3 шт/);
  assert.notEqual(proposal.id,digest(['a','availability'].join('\0')).slice(0,32));
  assert.equal(proposal.evidence.stock.snapshot_date,'2026-12-17');
  const stale=analyzePlan({...snapshot,stocks:[stock('a','partner_stock_free',3,'2026-12-01')]},testPlan,{now:Date.parse(clock)});
  assert.equal(stale.actions[0].requires_approval,false);
  const missingDelivery=analyzePlan({...snapshot,own:[own[0],{...own[1],delivery_days:null}]},testPlan,{now:Date.parse(clock)});
  assert.equal(missingDelivery.actions[0].requires_approval,false);
});
