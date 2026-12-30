import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const {parseHTML} = await import(process.env.CRM_DOM_MODULE || 'linkedom');
const source = fs.readFileSync(new URL('../assets/client-stock-advice-v1.js', import.meta.url), 'utf8');
const id = '11111111-1111-4111-8111-111111111111';
const item = {
  sku:'72/1', product:'Лампа <img>', vl:true, vf:true, cf:true, cl:false, v:14, ch:22,
  vdays:14, cdays:22, vd:'2026-12-29', cd:'2026-12-28', through:'2026-12-29', actual:45,
  vip:true, falling:true, action:'Предложите отгрузку из Чехова.'
};
function fixture() {
  const {document,window} = parseHTML('<html><body><main><div data-stock-client="'+id+'" data-stock-card></div>'+
    '<div data-master-skus="72%2F1"><span>Лампа</span></div><div data-master-skus="72%2F11"><span>Другая</span></div>'+
    '<div id="qv-open-tasks" hidden></div></main></body></html>');
  const db = {rpc:async(name, args) => {
    assert.equal(name,'crm_stock_advice_v1');
    assert.deepEqual([...args.p_clients],[id]);
    return {data:{[id]:[item]}};
  }};
  vm.runInNewContext(source,{window,document,db,currentProfile:{id:'manager'},console});
  return {document,db,advice:window.crmStockAdvice};
}
test('Both balances and exact SKU; the card clears after restock',async()=>{
  const {document,advice,db} = fixture();
  const root = document.querySelector('main');
  await advice.mount(root);
  for(const s of ['VIP','Падение','Витебск','Чехов','14 шт.','22 шт.','оценочно','90','29.12.2026',item.action])
    assert.ok(root.textContent.includes(s),s);
  assert.equal(root.querySelectorAll('.csa-mark').length,1);
  assert.equal(root.querySelectorAll('img').length,0);
  db.rpc = async()=>({data:{}});
  await advice.mount(root);
  assert.equal(root.querySelectorAll('.csa-panel,.csa-mark,.csa-flag').length,0);
});
test('Visit without tasks, missing forecast and stale data, no mandatory decision',async()=>{
  const {document,advice,db} = fixture();
  db.rpc=async()=>({data:{[id]:[{...item,v:0,vdays:null,cf:false,actual:90}]}});
  advice.visit('qv-open-tasks',id);
  await new Promise(resolve=>setImmediate(resolve));
  const box=document.querySelector('.csa-panel');
  assert.match(box.textContent,/Недостаточно данных/);
  assert.match(box.textContent,/устарели/);
  assert.doesNotMatch(box.textContent,/оценочно/);
  assert.equal(document.querySelectorAll('input,button,[data-task-id]').length,0);
  assert.equal(document.querySelector('#qv-open-tasks').childElementCount,0);
  advice.visit('qv-open-tasks',null);
  assert.equal(document.querySelector('.csa-panel'),null);
});
test('One grouped panel with all SKUs, compact route and slow response for a previous client',async()=>{
  const {document,db,advice}=fixture();
  const root=document.querySelector('main');
  root.firstElementChild.setAttribute('data-stock-compact','');
  db.rpc=async()=>({data:{[id]:Array(12).fill(item)}});
  await advice.mount(root);
  assert.equal(root.querySelectorAll('.csa-panel').length,1);
  assert.equal(root.querySelectorAll('.csa-row').length,12);
  assert.equal(root.querySelector('.csa-panel').open, false);
  let finish;
  db.rpc=()=>new Promise(r=>{finish=r});
  advice.visit('qv-open-tasks',id);
  advice.visit('qv-open-tasks',null);
  finish({data:{[id]:[item]}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(document.querySelector('#qv-open-tasks-stock'),null);
});
