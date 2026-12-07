import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {cardAudit,choosePeers,listingStats,normalizeGallery,normalizeReviews,validateAudit} from '../supabase/functions/triovist-market-investigate-v1/card-audit.mjs';

const image='https://cdn21vek.by/imgproxy/preview_b/plain/img/galleries/10567/167/product.webp';
test('numbered gallery accepts only CDN images and review names are excluded',()=>{
 const gallery=normalizeGallery([{type:'video',preview:image},{type:'image',preview:image},{type:'image',preview:image.replace('.by/','.by.example/')}]);
 assert.deepEqual(gallery.map(x=>[x.number,x.url]),[[1,image],[2,null]]);
 const [review]=normalizeReviews([{name:'Example name',summary:'<b>Лёгкий запуск</b>',rating:5}]);
 assert.equal(review.summary,'Лёгкий запуск');
 assert.equal(review.rating,5);
 assert.equal(review.name,undefined);
});

test('missing positions remain separate and peers retain the date and reason for selection',()=>{
 assert.deepEqual(listingStats([{state:'top120',position:40},{state:'top120',position:101},{state:'outside_top120',position:null},{state:'unknown',position:null}]),
  {observations:4,exact:2,top60:1,outside:1,median:70.5,best:40,worst:101});
 const own='https://www.21vek.by/chainsaws/own.html';
 const peer={product_url:'https://www.21vek.by/chainsaws/peer.html',position:12,current_price:820,specs_normalized:{power_w:2200,bar_length_cm:45},observed_at:'2026-12-07'};
 const comparable=choosePeers([peer,{...peer,product_url:own}],own,829,{power_w:2300,bar_length_cm:45});
 assert.equal(comparable.length,1);
 assert.equal(comparable[0].observed_at,peer.observed_at);
 assert.equal(comparable[0].position,12);
 assert.ok(comparable[0].reason);
});

test('analysis with missing or duplicate photo numbers fails validation',()=>{
 const input={photos:[{number:1},{number:2}],payload:{reviews:[{number:1}]}};
 const partial={summary:'Срез',comparison:'Отличия',review_summary:'Отзыв',first_test:{change:'Обложка'},cover:1};
 const row={number:1,decision:'move',reason:'Основная модель целиком'};
 assert.throws(()=>validateAudit({...partial,photos:[row]},input),/audit_ai_photo_coverage/);
 assert.throws(()=>validateAudit({...partial,photos:[row,row]},input),/audit_ai_photo_coverage/);
 const answer=validateAudit({...partial,photos:[row,{...row,number:2,decision:'replace'}]},input);
 assert.equal(answer.cover,1);
 assert.equal(answer.photos.length,2);
});

test('reading evidence does not reserve AI budget and checks the current manager first',async()=>{
 const reads=[];
 const records={
  triovist_21vek_shadow_raw_current:[{card_key:'own',product_url:'https://www.21vek.by/chainsaws/own.html',manager_email:'manager@example.com',parser_payload:{gallery:[{type:'image',preview:image}],reviews:[{rating:5}]}}],
  triovist_21vek_shadow_snapshots:[{current_price:829,review_count:1,photo_count:1}]
 };
 const svc={
  from(table){
   reads.push(table);
   return {
    select(){return this},eq(key,value){if(table.endsWith('raw_current'))reads.push([key,value]);return this},
    is(){return this},order(){return this},limit(){return this},maybeSingle(){return Promise.resolve({data:null})},
    then(resolve){resolve({data:records[table] || []})}
   };
  },
  rpc(){assert.fail('read must not claim budget or call a model');}
 };
 const actor={email:'manager@example.com',id:'example',leader:false};
 const result=await cardAudit(svc,actor,{action:'card_audit_load',sku:'70/6/81'},'unused');
 assert.deepEqual(reads.slice(0,3),['triovist_21vek_shadow_raw_current',['sku','70/6/81'],['manager_email',actor.email]]);
 assert.equal(result.evidence.gallery.length,1);
 assert.equal(result.evidence.reviews.length,1);
 assert.equal(result.status,'new');
 assert.equal(result.audit,null);
});

test('only the owner can load or run the listing audit through the Edge API',async()=>{
 const entries=[
  {id:'owner',email:'payushin_ar@resanta.ru',role:'boss'},
  {id:'other-boss',email:'sidarovich_kn@resanta.ru',role:'boss'},
  {id:'first-manager',email:'aleksandrenko_av@resanta.ru',role:'manager',access_scope:'triovist'},
  {id:'second-manager',email:'krishtal_na@resanta.ru',role:'manager',access_scope:'triovist'}
 ];
 let handle;
 let auditCalls=0;
 const svc={
  auth:{getUser:async token=>({data:{user:entries.find(entry=>entry.id===token)}})},
  from(table){
   assert.equal(table,'users');
   return {select:()=>({eq:(_key,id)=>({maybeSingle:async()=>({data:entries.find(entry=>entry.id===id)})})})};
  }
 };
 const edge=readFileSync(new URL('../supabase/functions/triovist-market-investigate-v1/index.ts',import.meta.url),'utf8');
 runInNewContext(edge.replace(/^import .*;$/gm,''),{
  Deno:{serve:fn=>{handle=fn},env:{get:()=> 'fixture'}},
  Request,Response,createClient:()=>svc,console:{error(){}},
  cardAudit:async()=>{auditCalls++;return {status:'ready'};}
 });
 for(const action of ['card_audit_load','card_audit_run']){
  for(const entry of entries){
   const response=await handle(new Request('https://fixture.example',{
    method:'POST',headers:{Authorization:'Bearer '+entry.id,Origin:'https://resanta-crm.by'},
    body:JSON.stringify({action,sku:'70/6/81',email:entries[0].email})
   }));
   assert.equal(response.status,entry.id==='owner'?200:403,entry.id+' '+action);
   if(entry.id!=='owner')assert.equal((await response.json()).error,'listing_owner_only');
  }
 }
 assert.equal(auditCalls,2);
});

test('the listing tab is mounted only for the signed-in owner profile',()=>{
 const source=readFileSync(new URL('../assets/triovist-listing-card-audit-v1.js',import.meta.url),'utf8');
 const owner={id:'owner',email:'payushin_ar@resanta.ru'};
 const other={id:'other',email:'sidarovich_kn@resanta.ru'};
 const panel={querySelector(){throw Error('unauthorized panel touched');}};
 for(const [user,profile] of [[other,{id:other.id,role:'boss'}],[owner,{id:'wrong',role:'boss'}],[owner,null],[null,null]]){
  const window={};
  runInNewContext(source,{window,currentUser:user,currentProfile:profile});
  assert.equal(window.crmTriovistListingAudit.mount(panel),panel);
 }
 const window={};
 runInNewContext(source,{window,currentUser:owner,currentProfile:{id:owner.id,role:'boss'}});
 const market={};
 assert.equal(window.crmTriovistListingAudit.mount({querySelector:()=>({querySelector:()=>market})}),market);
});
