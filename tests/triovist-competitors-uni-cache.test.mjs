import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read=x=>fs.readFileSync(new URL('../'+x,import.meta.url),'utf8');
const loader=read('assets/100-safe-upgrades-loader-v236272.js');
const performanceLoader=read('assets/66-performance-root-v23657.js');
const index=read('index.html');
const market=read('assets/106-triovist-competitors-v236218.js');
test('competitor and lazy modules compile safely',()=>{
 assert.doesNotThrow(()=>new vm.Script(loader));
 assert.doesNotThrow(()=>new vm.Script(market));
});
test('competitor script gets precisely one new version query, no old double query',()=>{
 assert.match(loader,/path==='assets\/106-triovist-competitors-v236218\.js'\?'20261214-card-ordinal'/);
 assert.match(performanceLoader,/path==='assets\/106-triovist-competitors-v236218\.js'\?'20261214-card-ordinal'/);
 assert.match(loader,/load\('assets\/106-triovist-competitors-v236218\.js','RESANTA_TRIOVIST_COMPETITORS_V236218'\)/);
 assert.doesNotMatch(loader,/load\('assets\/106-triovist-competitors-v236218\.js\?v=/);
 assert.match(market,/v23\.6\.416-card-ordinal/);
});
test('index invalidates the old loader URL, retaining the existing navigation and other modules',()=>{
 assert.match(index,/100-safe-upgrades-loader-v236272\.js\?v=20261112-stands360-feedback-v3/);
 assert.match(index,/100-safe-upgrades-loader[^"\n]+&competitorCards=20261214-ordinal(?=[&"])/);
 assert.match(index,/66-performance-root[^"\n]+&competitorCards=20261214-ordinal(?=[&"])/);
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
 const html=rowHtml(row,listing,7,7,1);
 const [visible,facts]=html.split('<details class="tm224-facts"');
 const labels=['Позиция 21vek','Конкурент','Наш SKU и листинг','Цена конкурента','Наша цена / МРЦ','Сопоставимость','Итог'];
 assert.deepEqual([...visible.matchAll(/<small>([^<]+)<\/small>/g)].map(([,label])=>label),labels);
 assert.match(visible,/href="https:\/\/www\.21vek\.by\/heaters\/ballu\.html">Ballu Enzo<\/a>/);
 assert.match(visible,/href="https:\/\/www\.21vek\.by\/heaters\/resanta\.html">Ресанта ОК-1500<\/a>/);
 assert.match(visible,/№47 → №40.*↑ 7/);
 assert.match(visible,/↑ 21,4%/);
 assert.match(visible,/↑ Мы сильнее/);
 assert.match(visible,/160,00 BYN.*МРЦ нет в файле/);
 assert.doesNotMatch(visible,/\b0,0%|Проверка конкурента|было #47/);
 assert.match(facts,/Проверка конкурента.*было #47.*Источник МРЦ/s);
 assert.match(facts,/Характеристики и аргументы/);
 assert.match(ourSkuCardHtml(row.our_sku,[row],listing,7,7,new Set(),1),/Наш SKU и листинг.*МРЦ нет в файле/s);
 assert.doesNotMatch(rowHtml({...row,product_url:'javascript:void(0)'},listing,7,7,1),/href="javascript:/);
 assert.doesNotMatch(rowHtml({...row,mrc_byn:160,mrc_delta_pct:0},listing,7,7,1),/Ниже МРЦ|Выше МРЦ/);
 assert.match(rowHtml({...row,mrc_byn:200,mrc_delta_pct:-20},listing,7,7,1),/Ниже МРЦ на 20,0%/);
 assert.match(rowHtml({...row,mrc_byn:125,mrc_delta_pct:28},listing,7,7,1),/Выше МРЦ на 28,0%/);
});

test('all competitor card views show recorded position movement above the disclosure',()=>{
 const context={window:{},URL};
 vm.runInNewContext(market.replace(/\}\)\(\);\s*$/,'globalThis.cards={rowHtml,ourSkuCardHtml,priorityReviewRow,competitorRank,ownRank,currentRankOrder};})();'),context);
 const {rowHtml,ourSkuCardHtml,priorityReviewRow,competitorRank,ownRank,currentRankOrder}=context.cards;
 const row={
  scope_key:'convector', product_key:'ballu', position:3, snapshotPosition:1, snapshotPrice:227,
  our_sku:'67/4/23', model:'Ballu Enzo', competitor_price:227,
  __positionWatch:{previous_state:'top120',previous_position:1,listing_state:'top120',position:3,movement:'down',position_delta:-2}
 };
 const listing=new Map();
 const marketCard=rowHtml(row,listing,7,7,1).split('<details')[0];
 assert.match(marketCard,/<small>Позиция 21vek<\/small>.*№1 → №3.*class="tm224-rank-change bad"> · ↓ 2/);
 assert.match(ourSkuCardHtml(row.our_sku,[row],listing,7,7,new Set(),1).split('<details')[0],/№1 → №3.*↓ 2/);
 const review=priorityReviewRow(row,listing,1,false).split('<details')[0];
 assert.match(review,/№1 → №3.*↓ 2/);
 assert.match(review,/№1 в выдаче на момент снимка/);

 const withWatch=patch=>competitorRank({...row,__positionWatch:{...row.__positionWatch,...patch}});
 assert.equal(withWatch({previous_position:9}).rank, '№9 → №3');
 assert.equal(withWatch({previous_position:9}).change, '↑ 6');
 assert.equal(withWatch({previous_position:3}).rank, '№3 → №3');
 assert.equal(withWatch({previous_position:3}).note, 'Без изменений');
 assert.equal(withWatch({previous_state:null,previous_position:null}).note, 'Нет прошлого замера');
 assert.equal(withWatch({listing_state:'outside_top120',position:null}).rank, '№1 → >120');
 assert.equal(withWatch({listing_state:'outside_top120',position:null}).note, 'Вышел из TOP-120');
 assert.equal(withWatch({previous_state:'outside_top120',previous_position:null}).rank, '>120 → №3');
 assert.equal(competitorRank({position:3}).rank, '№3');
 assert.equal(competitorRank({position:3}).note, 'Нет прошлого замера');
 assert.equal(competitorRank({}).rank, 'Нет данных');

 const own={listing_state:'top120',position:26,past_state:'top120',past_position:51,past_date:'2026-11-14'};
 assert.equal(ownRank(own).rank,'№51 → №26');
 assert.equal(ownRank(own).change,'↑ 25');
 assert.equal(ownRank({...own,past_position:26}).note,'Без изменений');
 assert.equal(ownRank({...own,past_date:null}).note,'Нет замера за период');
 assert.equal(ownRank({...own,listing_state:'outside_top120',position:null}).change,'↓');
 assert.equal(ownRank({...own,listing_state:'no_card',position:null}).rank,'№51 → Нет карточки');
 assert.equal(ownRank({...own,listing_state:'outside_top120',past_state:'outside_top120'}).note,'Вне TOP-120 в обоих замерах');

 const mixed=[
  {id:'old-first',position:1,__positionWatch:{listing_state:'top120',position:5}},
  {id:'outside',position:2,__positionWatch:{listing_state:'outside_top120',position:null}},
  {id:'new-first',position:3,__positionWatch:{listing_state:'top120',position:1}},
  {id:'unknown',position:null},
  {id:'same-rank',position:5},
 ];
 assert.deepEqual(Array.from(currentRankOrder(mixed),r=>r.id),['new-first','old-first','same-rank','outside','unknown']);
});

test('card numbers follow the displayed order across filters, pagination, SKU groups and review',()=>{
 const context={window:{},URL};
 vm.runInNewContext(market.replace(/\}\)\(\);\s*$/,'globalThis.applyFilters=applyFilters;})();'),context);
 const rows=Array.from({length:122},(_,i)=>({
  scope_key:'convector', product_key:'product-'+i, position:132-i, snapshotPosition:i+11,
  brand:i%2?'Ballu':'Oasis', our_sku:i%2?'67/4/2':'67/4/1', status:'ours_stronger',
  analysis_state:i<7?'insufficient_data':'analog_found'
 }));
 const holder={querySelectorAll:()=>[]};
 const elements=new Map([
  ['[data-tm224-rows]',holder],
  ['[data-f-scope]',{value:'convector'}],
  ['[data-f-brand]',{value:'',options:[]}],
  ['[data-f-view]',{value:'market'}],
  ['[data-f-analysis-state]',{value:'',options:[]}]
 ]);
 const panel={
  dataset:{}, querySelectorAll:()=>[],
  querySelector(selector){
   if(!elements.has(selector))elements.set(selector,selector.startsWith('[data-f-')?null:{});
   return elements.get(selector);
  }
 };
 const render=()=>{
  context.applyFilters(panel,{rows,scopes:[{scope_key:'convector',subgroup:'Конвекторы'}]},{rows:[]});
  return [...holder.innerHTML.matchAll(/data-tm224-product="([^"]+)"[^]*?class="tm224-card-ordinal">Карточка (\d+)/g)]
   .map(([,product,ordinal])=>[product,Number(ordinal)]);
 };
 const marketCards=render();
 assert.equal(marketCards.length,120);
 assert.deepEqual(marketCards.slice(0,4),[['product-121',1],['product-120',2],['product-119',3],['product-118',4]]);
 assert.match(holder.innerHTML,/Позиция 21vek<\/small>.*№11/);
 panel.dataset.tm224Limit='240';
 assert.deepEqual(render().slice(119),[['product-2',120],['product-1',121],['product-0',122]]);
 panel.querySelector('[data-f-brand]').value='Oasis';
 const filtered=render();
 assert.equal(filtered.length,61);
 assert.deepEqual(filtered.slice(0,2),[['product-120',1],['product-118',2]]);
 panel.querySelector('[data-f-brand]').value='';
 panel.querySelector('[data-f-view]').value='ours';
 const grouped=render();
 assert.equal(grouped.length,122);
 assert.deepEqual(grouped.slice(60,62),[['product-0',61],['product-121',62]]);
 panel.querySelector('[data-f-view]').value='market';
 panel.querySelector('[data-f-analysis-state]').value='insufficient_data';
 delete panel.dataset.tm224Limit;
 assert.deepEqual(render(),Array.from({length:5},(_,i)=>['product-'+i,i+1]));
 panel.dataset.tm224Limit='10';
 assert.deepEqual(render().slice(5),[['product-5',6],['product-6',7]]);
});
