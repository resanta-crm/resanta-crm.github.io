import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read=x=>fs.readFileSync(new URL('../'+x,import.meta.url),'utf8');
const loader=read('assets/100-safe-upgrades-loader-v236272.js');
const index=read('index.html');
const market=read('assets/106-triovist-competitors-v236218.js');
test('competitor and lazy modules compile safely',()=>{
 assert.doesNotThrow(()=>new vm.Script(loader));
 assert.doesNotThrow(()=>new vm.Script(market));
});
test('competitor script gets precisely one new version query, no old double query',()=>{
 assert.match(loader,/path==='assets\/106-triovist-competitors-v236218\.js'\?'20261207-competitor-cards1'/);
 assert.match(loader,/load\('assets\/106-triovist-competitors-v236218\.js','RESANTA_TRIOVIST_COMPETITORS_V236218'\)/);
 assert.doesNotMatch(loader,/load\('assets\/106-triovist-competitors-v236218\.js\?v=/);
 assert.match(market,/v23\.6\.414-compact-market/);
});
test('index invalidates the old loader URL, retaining the existing navigation and other modules',()=>{
 assert.match(index,/100-safe-upgrades-loader-v236272\.js\?v=20261112-stands360-feedback-v3/);
 assert.match(index,/100-safe-upgrades-loader[^"\n]+&competitorCards=20261207-1/);
 assert.match(index,/66-performance-root[^"\n]+&competitorCards=20261207-1/);
 assert.match(index,/173-triovist-native-sections-v1\.js/);
 assert.match(index,/34-triovist-root-v23614\.js/);
 assert.match(loader,/path==='assets\/82-triovist-group-dynamics-v236120\.js'\?'20261123-groups-sticky&review=20261202-sales-ops'/);
});

test('market and SKU cards keep the same compact layout and separate missing prices from parity',()=>{
 const context={window:{},URL};
 vm.runInNewContext(market.replace(/\}\)\(\);\s*$/,'globalThis.cards={rowHtml,ourSkuCardHtml,listingKey};})();'),context);
 const {rowHtml,ourSkuCardHtml,listingKey}=context.cards;
 const row={
  scope_key:'convector', product_key:'ballu', rank:3, brand:'Ballu', model:'Ballu Enzo',
  product_url:'https://www.21vek.by/heaters/ballu.html',
  our_sku:'67/4/23', our_product_name:'Ресанта ОК-1500',
  competitor_price:227, price_7d:187, our_price:160, mrc_byn:null,
  mrc_delta_pct:null, price_delta_pct:-29.52, similarity_score:96.8,
  analog_grade:'direct_analog', status:'ours_stronger', is_main_competitor:true
 };
 const listing=new Map([[listingKey(row.scope_key,row.our_sku),{
  listing_state:'top120',position:40,trend:'up',position_delta:7,past_state:'top120',
  past_position:47,past_date:'2026-11-30',product_url:'https://www.21vek.by/heaters/resanta.html'
 }]]);
 const html=rowHtml(row,listing,7,7);
 const [visible,facts]=html.split('<details class="tm224-facts"');
 const labels=['Позиция 21vek','Конкурент','Наш SKU и листинг','Цена конкурента','Наша цена / МРЦ','Сопоставимость','Итог'];
 assert.deepEqual([...visible.matchAll(/<small>([^<]+)<\/small>/g)].map(([,label])=>label),labels);
 assert.match(visible,/href="https:\/\/www\.21vek\.by\/heaters\/ballu\.html">Ballu Enzo<\/a>/);
 assert.match(visible,/href="https:\/\/www\.21vek\.by\/heaters\/resanta\.html">Ресанта ОК-1500<\/a>/);
 assert.match(visible,/№40.*↑ 7/);
 assert.match(visible,/↑ 21,4%/);
 assert.match(visible,/↑ Мы сильнее/);
 assert.match(visible,/160,00 BYN.*МРЦ нет в файле/);
 assert.doesNotMatch(visible,/\b0,0%|Проверка конкурента|было #47/);
 assert.match(facts,/Проверка конкурента.*было #47.*Источник МРЦ/s);
 assert.match(facts,/Характеристики и аргументы/);
 assert.match(ourSkuCardHtml(row.our_sku,[row],listing,7,7,new Set()),/Наш SKU и листинг.*МРЦ нет в файле/s);
 assert.doesNotMatch(rowHtml({...row,product_url:'javascript:void(0)'},listing,7,7),/href="javascript:/);
 assert.doesNotMatch(rowHtml({...row,mrc_byn:160,mrc_delta_pct:0},listing,7,7),/Ниже МРЦ|Выше МРЦ/);
 assert.match(rowHtml({...row,mrc_byn:200,mrc_delta_pct:-20},listing,7,7),/Ниже МРЦ на 20,0%/);
 assert.match(rowHtml({...row,mrc_byn:125,mrc_delta_pct:28},listing,7,7),/Выше МРЦ на 28,0%/);
});
