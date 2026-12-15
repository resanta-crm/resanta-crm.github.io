import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const asset=readFileSync(new URL('../assets/triovist-listing-bot-v1.js',import.meta.url),'utf8');
const root=readFileSync(new URL('../assets/34-triovist-root-v23614.js',import.meta.url),'utf8');
const load=(email='payushin_ar@resanta.ru',role='boss',id='owner')=>{
 const window={};
 runInNewContext(asset,{window,currentUser:{id:'owner',email},currentProfile:{id,role}});
 return window.RESANTA_TRIOVIST_LISTING_BOT;
};
const day=n=>'2026-12-'+String(n).padStart(2,'0');
const row=(sku,n,position,{stock=true,delivery=2,price=100,state='top120'}={})=>({
 sku,day:day(n),observed_at:day(n)+'T08:00:00Z',position,state,price,in_stock:stock,delivery
});

test('listing bot is owner-only and uses a separate router tab',()=>{
 assert.equal(load().canOpen(),true);
 assert.equal(load('sidarovich_kn@resanta.ru').canOpen(),false);
 assert.equal(load(undefined,'manager').canOpen(),false);
 assert.equal(load(undefined,'boss','foreign-id').canOpen(),false);
 assert.match(root,/canSeeListingBot\(\).*\['listingbot','Листинг-бот'\]/);
 assert.match(asset,/client\.rpc\('triovist_listing_bot_v1'/);
 assert.doesNotMatch(asset,/api\.openai\.com|functions\.invoke|\bfetch\(/);
});
test('delivery evidence separates own movement from stable comparable peers',()=>{
 const api=load();
 const sample=[
  row('target',1,70),row('target',2,45,{delivery:1}),
  row('reference1',1,65),row('reference1',2,60),
  row('reference2',1,72),row('reference2',2,65),
  row('lowered-price',1,70),row('lowered-price',2,49,{price:80}),
  row('far',1,8),row('far',2,7),
 ];
 const [event]=api.signals(api.runsBySku(sample),'delivery',50);
 assert.equal(event.sku,'target');
 assert.equal(event.gain,25);
 assert.equal(event.controls,2);
 assert.equal(event.lift,19);
 assert.equal(event.targetLift,1);
});
test('restock handles a censored position without turning it into rank 121',()=>{
 const api=load();
 const sample=[
  row('our',1,null,{stock:false,delivery:null,state:'outside_top120'}),row('our',2,46),
  row('ref1',1,null,{stock:false,delivery:null,state:'outside_top120'}),row('ref1',2,null,{stock:false,delivery:null,state:'outside_top120'}),
  row('ref2',1,null,{stock:false,delivery:null,state:'outside_top120'}),row('ref2',2,null,{stock:false,delivery:null,state:'outside_top120'}),
 ];
 const [event]=api.signals(api.runsBySku(sample),'availability',50);
 assert.equal(event.controls,2);
 assert.equal(event.entered,1);
 assert.equal(event.targetLift,1);
 assert.equal(event.gain,null);
 assert.equal(event.lift,null);
});
test('controlled card edit needs shared comparable readings on both sides',()=>{
 const api=load();
 const event={detail:{sku:'a',control_sku:'b',observed_at:'2026-12-04T11:00:00Z'}};
 const days=[1,2,3,5,6,7];
 const rows=days.flatMap(n=>[row('a',n,n<4?70:48),row('b',n,n<4?68:65)]);
 const result=api.editResult(event,api.runsBySku(rows),50);
 assert.equal(result.before,3);
 assert.equal(result.after,3);
 assert.equal(result.lift,19);
 assert.equal(result.targetLift,100);
 assert.equal(result.clean,true);
 assert.equal(api.editResult(event,api.runsBySku(rows.filter(x=>x.day!==day(5))),50).enough,false);
 rows[6].price=94;
 assert.equal(api.editResult(event,api.runsBySku(rows),50).clean,false);
});
test('uses recollected regional comparisons and leaves cart data unconfirmed',()=>{
 const api=load();
 assert.equal(api.guess('Влияет ли доставка завтра?'),'delivery');
 assert.equal(api.guess('Влияет ли доставка на корзины?'),'open');
 const region=(city,observed_at)=>({kind:'region',detail:{sku:'a',city,observed_at}});
 assert.equal(api.regionPairs([
  region('Минск','2026-12-15T10:00:00Z'),region('Витебск','2026-12-15T10:20:00Z'),
  region('Гродно','2026-12-15T16:00:00Z')
 ],'a').length,1);
});
