import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFeed, createHandler } from '../supabase/functions/markdown-kufar/feed.mjs';

const origin = 'https://project.example';
const base = origin + '/functions/v1/markdown-kufar';
const feedId = 'c0d80f17-2978-4ed1-b500-937c423db251';
const mediaId = '11c24003-1881-4f4e-9ef0-2a308ceb59b1';
const photoId = '7a54a16b-003c-475e-a221-30a9092ca592';
const feedUrl = base + '/feed/' + feedId + '.xml';
const photoUrl = base + '/photo/' + mediaId + '/' + photoId + '.jpg';
const payload = {phone:'+375290000000',items:[{
  id:'stable01',title:'Лобзик «А & Б»',description:'Дефект <основания> ]]> царапина',price:'12.10',
  condition:2,tool:30,media_key:mediaId,photos:[{id:photoId,version:'2026-12-29T11:00:00Z'}]
}]};
const response = value => new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
const handler = fetcher => createHandler({url:origin,key:'test-service-value',fetcher});

test('one approved physical unit keeps its price, description, Vitebsk and distinct photo URL', () => {
  const xml = buildFeed(payload,base);
  for (const tag of ['<unid>stable01</unid>','<area>18</area>','<region>6</region>','<category>14010</category>',
    '<condition>2</condition>','<repair_tools>30</repair_tools>','<currency>BYN</currency>','<price>12.10</price>',
    '<subject><![CDATA[Лобзик «А & Б»]]></subject>','<body><![CDATA[Дефект <основания> ]]]]><![CDATA[> царапина]]></body>',
    photoUrl+'?v=']) assert.ok(xml.includes(tag),tag);
  assert.ok(!xml.includes(feedId));
  assert.ok(!xml.includes('test-service-value'));
});

test('feed lookup is authenticated, valid empty exports withdraw inventory, errors are retryable', async () => {
  const run = handler(async (url,options) => {
    assert.equal(url,origin+'/rest/v1/rpc/markdown_kufar_export_v1');
    assert.equal(options.headers.Authorization,'Bearer test-service-value');
    assert.deepEqual(JSON.parse(options.body),{p_key:feedId});
    return response({items:[]});
  });
  const result = await run(new Request(feedUrl));
  assert.equal(result.status,200);
  const xml = await result.text();
  assert.match(xml,/<records><\/records>/);
  assert.doesNotMatch(xml,/<phone>|<record>/);
  assert.equal(await (await run(new Request(feedUrl,{method:'HEAD'}))).text(),'');
  assert.equal((await handler(async()=>response(null))(new Request(feedUrl))).status,404);
  assert.equal((await handler(async()=>new Response('',{status:500}))(new Request(feedUrl))).status,503);
});

test('only the identified photo is streamed with its real MIME type', async () => {
  const run = handler(async (url,opts) => {
    if (url.endsWith('markdown_kufar_asset_v1')) {
      assert.deepEqual(JSON.parse(opts.body),{p_key:mediaId,p_photo:photoId});
      return response('unit/фото 1.jpg');
    }
    assert.equal(url,origin+'/storage/v1/object/authenticated/markdown-photos/unit/'+encodeURIComponent('фото 1.jpg'));
    return new Response('image-bytes',{headers:{'Content-Type':'image/jpeg'}});
  });
  const result = await run(new Request(photoUrl));
  assert.equal(result.status,200);
  assert.equal(result.headers.get('Content-Type'),'image/jpeg');
  assert.equal(await result.text(),'image-bytes');
  assert.equal((await handler(async()=>response(null))(new Request(photoUrl))).status,404);
});

test('malformed public links and writes never reach storage or the database', async () => {
  const run = handler(()=>{assert.fail('unexpected network request')});
  assert.equal((await run(new Request(base+'/feed/wrong.xml'))).status,404);
  assert.equal((await run(new Request(feedUrl,{method:'POST'}))).status,405);
});
