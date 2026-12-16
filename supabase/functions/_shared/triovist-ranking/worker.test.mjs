import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {rankingWorker} from './worker.mjs';

const cronKey='1'.repeat(64);
const groupId=createHash('sha256').update('Категория\0Подгруппа').digest('hex').slice(0,32);
const url='https://staging-test.supabase.co';
const request=(key,body={})=>new Request(url+'/functions/v1/ranker',{
  method:'POST',headers:{'x-resanta-research-key':key},body:JSON.stringify(body),
});
const job={job_id:1,lease_token:'test-lease',run_id:3,group_id:groupId,category:'Категория',subgroup:'Подгруппа',
  source_at:'2026-12-16T08:00:00Z'};

test('unauthorized and malformed invocations do not touch the database',async()=>{
  const worker=rankingWorker({url,secretKey:'safe-local-fixture',cronKey,fetchImpl:()=>assert.fail('unexpected rpc')});
  assert.equal((await worker(request('2'.repeat(64)))).status,401);
  assert.equal((await worker(request(cronKey,'bad'))).status,400);
  assert.equal((await worker(request(cronKey,{value:'x'.repeat(1025)}))).status,400);
});

test('one known group without rank history publishes honest insufficient-data hypotheses',async()=>{
  const seen=[];
  let claimed=false;
  const worker=rankingWorker({url,secretKey:'safe-local-fixture',cronKey,fetchImpl:async (route,options)=>{
    const args=JSON.parse(options.body),fn=route.pathname.split('/').at(-1);
    seen.push([fn,args]);
    if (args.p_action==='claim') {
      if (claimed) return Response.json(null);
      claimed=true;
      return Response.json(job);
    }
    if (fn==='triovist_ranking_input_v2') {
      return Response.json({portfolio:[{sku:'ONE',category:job.category,subgroup:job.subgroup}],own:[],competitors:[]});
    }
    if (args.p_action==='publish') return Response.json({job_status:'completed'});
    assert.fail('unexpected rpc');
  }});
  const result=await (await worker(request(cronKey))).json();
  assert.equal(result.processed,1);
  const published=seen.find(([,args])=>args.p_action==='publish')[1].p_payload;
  assert.equal(published.result.group.id,groupId);
  assert.equal(published.result.group.sku_count,1);
  assert.equal(published.lease_token,'test-lease');
  assert.ok(published.result.hypotheses.every(h=>h.status==='insufficient_data'));
});

test('failed input is recorded under the lease without returning SQL errors',async()=>{
  const failures=[];
  let claimed=false;
  const worker=rankingWorker({url,secretKey:'safe-local-fixture',cronKey,fetchImpl:async (route,options)=>{
    const args=JSON.parse(options.body);
    if (args.p_action==='claim') {
      if (claimed) return Response.json(null);
      claimed=true;
      return Response.json(job);
    }
    if (args.p_action==='fail') {failures.push(args.p_payload);return Response.json({});}
    return Response.json({error:'private failure'}, {status:500});
  }});
  const result=await (await worker(request(cronKey))).json();
  assert.equal(result.failed,1);
  assert.deepEqual(failures,[{job_id:1,lease_token:'test-lease',error_code:'input_rpc_failed'}]);
});
