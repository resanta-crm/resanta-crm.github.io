import test from 'node:test';
import assert from 'node:assert/strict';
import {kufarUi} from '../assets/markdown-kufar-pilot.mjs';

const {parseHTML}=await import(process.env.CRM_DOM_MODULE||'linkedom');
const photo={id:'photo-1',signed_url:'https://example.test/one.jpg',photo_type:'overall'};
const unit={id:'unit-1',article:'75/9/2',instance_code:'UC-1',title:'Лобзик',price:102.06,issue:null,stage:'ready',
  photos:[photo.id],photo_count:1,description:'Царапина на корпусе.',listing_id:null};

async function card(item,showPreview=false) {
  const {window,document}=parseHTML('<html><head><base href="https://example.test/"></head><body><main></main></body></html>');
  globalThis.window=window;
  globalThis.document=document;
  const root=document.querySelector('main');
  root.scrollIntoView=()=>{};
  const requests=[];
  const ui=kufarUi({openItem:()=>{},money:v=>v+' BYN',esc:s=>String(s??''),
    rpc:async(name,args)=>{requests.push([name,args]);return name.includes("cover_specs")?[]:{owner:true,items:item?[item]:[]};}});
  const data={item:unit,previewPhotos:[photo]};
  await ui.mount(root,data,showPreview);
  return {root,requests,data};
}

test('a prepared unit has a local preview using its own photo and approved price',async()=>{
  const {root,requests}=await card(unit,true);
  assert.deepEqual(requests,[['markdown_kufar_inventory_v2',{p_item:unit.id}],['markdown_kufar_cover_specs_v1',{p_item:unit.id}]]);
  assert.ok(root.querySelector('.kufar-pictures > :first-child[data-cover]'));
  assert.ok(root.querySelector('[data-k=export]'));
  const link=root.querySelector('a.kufar-create');
  assert.equal(link.getAttribute('href'),'https://www.kufar.by/ain/create');
  assert.equal(link.getAttribute('target'),'_blank');
  assert.equal(link.hasAttribute('download'),false);
  assert.match(root.textContent,/Подготовлено в CRM/);
  const preview=root.querySelector('.kufar-preview[open]');
  assert.match(preview.textContent,/102\.06 BYN/);
  assert.ok(preview.textContent.includes(unit.description));
  assert.equal(preview.querySelector('img').getAttribute('src'),photo.signed_url);
  assert.ok(root.querySelector('.crm-workspace-help:not([open]) a[href*="275461"]'));
  assert.equal(root.querySelector('form,input,.kufar-live-link'),null);
});

test('only an existing published item has a public link; a previous listing ID cannot leak into a draft',async()=>{
  for (const stage of ['published','update','withdraw']) {
    const {root}=await card({...unit,stage,listing_id:'12345'});
    assert.equal(root.querySelector('.kufar-live-link').getAttribute('href'),'https://www.kufar.by/item/12345');
    assert.equal(root.querySelector('input,.kufar-create'),null);
  }
  for(const item of [{...unit,listing_id:'12345'},{...unit,stage:'published',listing_id:'other/site'}]) {
    const {root}=await card(item);
    assert.equal(root.querySelector('.kufar-live-link'),null);
  }
});

test('a unit outside the photo inventory has no marketplace actions',async()=>{
  const {root,data}=await card(null);
  assert.equal(root.childElementCount,0);
  assert.equal(data.kufar,undefined);
});
