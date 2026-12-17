import assert from 'node:assert/strict';
import test from 'node:test';
import {keyForGroup} from './strategy-data.mjs';
import {strategyWorker} from './strategy-worker.mjs';

const category='Проверка',subgroup='Группа',sku='SKU';
const group_id=keyForGroup(category,subgroup);
const clock='2026-12-16T08:30:00Z';
const lease_token='c2474021-1792-4b54-a789-a22076c2ccbe';
const plan={id:'53789e8c-332c-42d1-b1ae-85402e159479',category,subgroup,group_id,skus:[sku],target_rank:5,status:'draft'};
const config={url:'https://test.supabase.co',secretKey:'internal',cronKey:'a'.repeat(64),now:()=>Date.parse(clock)};
const invoke=worker=>worker(new Request('https://edge.example/',{method:'POST',
  headers:{'x-resanta-strategy-key':config.cronKey},body:'{}'}));

test('strategy Edge rejects unsigned or invalid requests before contacting the service API',async()=>{
  const worker=strategyWorker({...config,fetchImpl:()=>assert.fail('service API called')});
  const bad=new Request('https://edge.example/',{method:'POST',body:'{}'});
  const invalid=new Request('https://edge.example/',{method:'POST',headers:{'x-resanta-strategy-key':config.cronKey},body:'{"x":1}'});
  assert.equal((await worker(bad)).status,401);
  assert.equal((await worker(invalid)).status,400);
});

test('strategy publishes only an observed snapshot to the claimed plan and touches unchanged jobs',async()=>{
  let published,touched;
  const fetchImpl=async (url,options)=>{
    const body=JSON.parse(options.body);
    if (url.pathname.endsWith('/triovist_strategy_input_v1')) {
      assert.equal(body.p_category,category);
      return Response.json({portfolio:[{sku,category,subgroup}],own:[],hourly:[
        {sku,category,subgroup,source:'21vek_hourly',rank:4,state:'observed',query:'test',observed_at:clock,run_id:'r'},
      ]});
    }
    if(url.pathname.endsWith('/triovist_listing_python_service_read_v1')){
      assert.equal(body.p_group_id,group_id);
      return Response.json({source_at:clock,finished_at:clock,model:{group_id,status:'model_qualified',
        metrics:{targets:{5:{qualified_for_forecasts:true,active:{brier:.15},baseline:{brier:.2}}}}}});
    }
    if (body.p_action==='watch') return Response.json({plans:[{plan,lease_token,checkpoints:published?[published]:[]}]});
    if (body.p_action==='handoff') return Response.json({run_id:3,hypotheses:[]});
    if (body.p_action==='checkpoint') {
      published=body.p_payload;
      assert.equal(published.lease_token,lease_token);
      return Response.json({status:'saved',checkpoint:{id:4}});
    }
    if (body.p_action==='touch') {
      touched=body.p_payload;
      return Response.json({status:'unchanged'});
    }
    assert.fail('Unexpected worker action');
  };
  const worker=strategyWorker({...config,fetchImpl});
  const first=await (await invoke(worker)).json();
  assert.equal(first.updated,1);
  assert.equal(published.summary.products[0].observed_rank,4);
  assert.equal(published.summary.products[0].organic_rank,null);
  assert.equal(published.summary.products[0].profit,null);
  assert.equal(published.summary.python_model.qualified,true);
  assert.equal((await (await invoke(worker)).json()).unchanged,1);
  assert.deepEqual(touched,{plan_id:plan.id,lease_token});
});

test('strategy records an input error against the same lease without exposing source errors',async()=>{
  let failure;
  const worker=strategyWorker({...config,fetchImpl:async (url, options)=>{
    if (url.pathname.endsWith('/triovist_strategy_input_v1')) return new Response('private failure',{status:500});
    const body=JSON.parse(options.body);
    if (body.p_action==='watch') return Response.json({plans:[{plan,lease_token}]});
    if (body.p_action==='handoff') return Response.json({});
    if (body.p_action==='failure') {
      failure=body.p_payload;
      return Response.json({});
    }
    assert.fail('Unexpected worker action');
  }});
  assert.equal((await (await invoke(worker)).json()).failed,1);
  assert.deepEqual(failure,{plan_id:plan.id,lease_token,code:'strategy_input_failed'});
});

test('a closing window retains the original PostgreSQL microsecond cutoff',async()=>{
  const end='2026-12-16T08:29:59.987654+00:00';
  let published;
  const worker=strategyWorker({...config,fetchImpl:async (url,options)=>{
    const body=JSON.parse(options.body);
    if (url.pathname.endsWith('/triovist_strategy_input_v1')) {
      assert.equal(body.p_as_of,end);
      return Response.json({portfolio:[{sku,category,subgroup}],own:[],hourly:[]});
    }
    if (body.p_action==='watch') return Response.json({plans:[{
      plan:{...plan,status:'active',started_at:'2026-12-09T08:29:59Z',ends_at:end},lease_token,
    }]});
    if (body.p_action==='handoff') return Response.json({});
    if (body.p_action==='checkpoint') {
      published=body.p_payload;
      return Response.json({status:'saved'});
    }
    assert.fail('Unexpected worker action');
  }});
  assert.equal((await (await invoke(worker)).json()).updated,1);
  assert.equal(published.observed_at,end);
  assert.equal(published.result.status,'insufficient_data');
});
