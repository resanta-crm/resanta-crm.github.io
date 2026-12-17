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
 assert.match(loader,/path==='assets\/106-triovist-competitors-v236218\.js'\?'20261214-market-search-order'/);
 assert.match(performanceLoader,/path==='assets\/106-triovist-competitors-v236218\.js'\?'20261214-market-search-order'/);
 assert.match(loader,/load\('assets\/106-triovist-competitors-v236218\.js','RESANTA_TRIOVIST_COMPETITORS_V236218'\)/);
 assert.doesNotMatch(loader,/load\('assets\/106-triovist-competitors-v236218\.js\?v=/);
 assert.match(market,/v23\.6\.417-market-assortment/);
 assert.match(loader,/marketAssortment=20261216/);
 assert.match(performanceLoader,/marketAssortment=20261216/);
});
test('index invalidates the old loader URL, retaining the existing navigation and other modules',()=>{
 assert.match(index,/100-safe-upgrades-loader-v236272\.js\?v=20261112-stands360-feedback-v3/);
 assert.match(index,/100-safe-upgrades-loader[^"\n]+&competitorCards=20261214-search-order(?=[&"])/);
 assert.match(index,/66-performance-root[^"\n]+&competitorCards=20261214-search-order(?=[&"])/);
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
 assert.match(visible,/№47 → №40.*↑ 7/);
 assert.match(visible,/↑ 21,4%/);
 assert.match(visible,/↑ Мы сильнее/);
 assert.match(visible,/160,00 BYN.*МРЦ нет в файле/);
 assert.doesNotMatch(visible,/\b0,0%|Проверка конкурента|было #47/);
 assert.match(facts,/Проверка конкурента.*было #47.*Источник МРЦ/s);
 assert.match(facts,/Характеристики и аргументы/);
 assert.match(ourSkuCardHtml(row.scope_key,row.our_sku,[row],listing,7,7,new Set()),/Наш SKU и листинг.*МРЦ нет в файле/s);
 const noCard=new Map([[listingKey(row.scope_key,'67/4/99'),{
  listing_state:'no_card',product_name:'Ресанта без карточки'
 }]]);
 const ownWithoutPair=ourSkuCardHtml(row.scope_key,'67/4/99',[],noCard,7,7,new Set());
 assert.match(ownWithoutPair,/Ресанта без карточки.*Карточка 21vek не найдена.*нет результатов/s);
 assert.doesNotMatch(rowHtml({...row,product_url:'javascript:void(0)'},listing,7,7),/href="javascript:/);
 assert.doesNotMatch(rowHtml({...row,mrc_byn:160,mrc_delta_pct:0},listing,7,7),/Ниже МРЦ|Выше МРЦ/);
 assert.match(rowHtml({...row,mrc_byn:200,mrc_delta_pct:-20},listing,7,7),/Ниже МРЦ на 20,0%/);
 assert.match(rowHtml({...row,mrc_byn:125,mrc_delta_pct:28},listing,7,7),/Выше МРЦ на 28,0%/);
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
 const marketCard=rowHtml(row,listing,7,7).split('<details')[0];
 assert.match(marketCard,/<small>Позиция 21vek<\/small>.*№1 → №3.*class="tm224-rank-change bad"> · ↓ 2/);
 assert.match(ourSkuCardHtml(row.scope_key,row.our_sku,[row],listing,7,7,new Set()).split('<details')[0],/№1 → №3.*↓ 2/);
 const review=priorityReviewRow(row,listing,false).split('<details')[0];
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

test('unfiltered 21vek order shows actual own and competitor places from the same capture',()=>{
 const context={window:{},URL};
 vm.runInNewContext(market.replace(/\}\)\(\);\s*$/,'globalThis.applyFilters=applyFilters;})();'),context);
 const scope='oil_radiator-72cef862', observedAt='2026-12-13T07:42:02Z';
 const ownSkus=['67/3/1','67/3/3','67/3/8','67/3/9'];
 const ownHits=ownSkus.map((sku,i)=>({sku,position:i+1,product_name:'Ресанта '+sku,current_price:116}));
 const rivals=[
  {scope_key:scope,product_key:'mini',position:5,snapshotPosition:5,model:'Engy Mini',brand:'Engy',
   __positionWatch:{listing_state:'top120',position:5,previous_state:'top120',previous_position:5}},
  {scope_key:scope,product_key:'classic',position:3,snapshotPosition:8,model:'Engy Classic',brand:'Engy',
   __positionWatch:{listing_state:'top120',position:3,previous_state:'top120',previous_position:9,observed_at:'2026-12-14T05:55:29Z'}},
  {scope_key:scope,product_key:'other',position:10,model:'Другой товар',brand:'Centek'}
 ];
 const data={rows:rivals,scopes:[{scope_key:scope,subgroup:'Масляные радиаторы'}],__rankedSnapshot:{
  observed_at:observedAt,search_query:'масляный радиатор',
  rows:[...ownHits,{position:5,product_key:'mini'},
   {position:7,product_key:'unmatched',product_name:'Товар без сравнения'},
   {position:8,product_key:'classic'},{position:9},{position:10,product_key:'other'}]
 }};
 const listing={rows:[{scope_key:scope,...ownHits[0],observed_at:observedAt,listing_state:'top120',
  past_date:'2026-12-06',past_position:1,past_state:'top120'},
 {scope_key:scope,...ownHits[1],position:5,observed_at:'2026-12-14T07:42:02Z',listing_state:'top120'}]};
 const holder={querySelectorAll:()=>[]};
 const elements=new Map([
  ['[data-tm224-rows]',holder],
  ['[data-f-scope]',{value:scope}],
  ['[data-f-brand]',{value:'',options:[]}],
  ['[data-f-view]',{value:'market'}]
 ]);
 const panel={
  dataset:{}, querySelectorAll:()=>[],
  querySelector(selector){
   if(!elements.has(selector))elements.set(selector,selector.startsWith('[data-f-')?null:{});
   return elements.get(selector);
  }
 };
 const render=()=>{context.applyFilters(panel,data,listing);return holder.innerHTML};
 const full=render();
 const ranks=html=>[...html.matchAll(/<small>Позиция 21vek<\/small><div class="tm224-rank"><b>([^<]+)/g)].map(([,value])=>value);
 assert.deepEqual(ranks(full),['№1 → №1','№2','№3','№4','№5 → №5','№7','№8','№10']);
 assert.match(full,/Наш товар.*Ресанта 67\/3\/1.*№5 → №5.*Engy Mini/s);
 assert.match(full,/№6 · в снимке нет данных о товаре.*№7.*Товар без сравнения/s);
 assert.match(full,/№8<\/b>.*Мониторинг.*№9 → №3.*№9 · в снимке нет данных о товаре/s);
 assert.doesNotMatch(full,/tm224-card-ordinal|Карточка \d+/);
 assert.match(panel.querySelector('[data-tm224-ranked-note]').textContent,/масляный радиатор.*наши товары и конкуренты/);
 panel.querySelector('[data-f-brand]').value='Engy';
 const filtered=render();
 assert.deepEqual(ranks(filtered),['№9 → №3','№5 → №5']);
 assert.doesNotMatch(filtered,/Наш товар|tm224-ranked-gap/);
 assert.equal(panel.querySelector('[data-tm224-ranked-note]').hidden,true);
});
