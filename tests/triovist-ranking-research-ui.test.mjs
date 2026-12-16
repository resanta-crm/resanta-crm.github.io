import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openRankingResearch } from '../assets/triovist-ranking-research-v2.mjs';

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.attributes = new Map();
    this.style = {};
    this.value = '';
    this.hidden = false;
  }
  set textContent(value) { this.replaceChildren(String(value)); }
  get textContent() { return this.children.map(child => typeof child === 'string' ? child : child.textContent).join(''); }
  get isConnected() { return this.tag === 'body' || Boolean(this.parent?.isConnected); }
  setAttribute(name,value) { this.attributes.set(name,String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  append(...children) {
    for (const child of children) {
      if (child instanceof Element) child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...children) {
    for (const child of this.children) if (child instanceof Element) child.parent = null;
    this.children = [];
    this.append(...children);
  }
  remove() { this.parent?.replaceChildren(...this.parent.children.filter(child => child !== this)); }
  focus() { document.activeElement = this; this.dispatchEvent(new Event('focus')); }
  getBoundingClientRect() { return { left:10, top:24, bottom:48 }; }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const match = child instanceof Element && child.find(predicate);
      if (match) return match;
    }
  }
  querySelector(tag) { return this.find(item => item.tag === tag); }
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const groups = [
  {id:'a',category:'Инструменты',subgroup:'Дрели',sku_count:12,ranked_sku:2},
  {id:'b',category:'Сад',subgroup:'Триммеры',sku_count:7,ranked_sku:3},
];

function fixture() {
  const localDocument = new EventTarget();
  Object.assign(localDocument,{body:new Element('body'),documentElement:{clientWidth:1000},createElement:tag => new Element(tag)});
  const localWindow = new EventTarget();
  localWindow.innerHeight = 800;
  globalThis.document = localDocument;
  globalThis.window = localWindow;
  const root = new Element('main');
  document.body.append(root);
  return root;
}

function click(root,label) {
  const button = root.find(item => item.tag === 'button' && item.textContent === label);
  assert.ok(button,label);
  button.dispatchEvent(new Event('click'));
  return button;
}

test('research keeps the newest group, loads group-scoped versions and dismisses help by Escape', async () => {
  const root = fixture();
  const calls = [];
  let late;
  const ui = openRankingResearch(root,async (name,args) => {
    assert.equal(name,'triovist_ranking_research_v2');
    calls.push(args);
    switch (args.p_view) {
      case 'groups': return {groups,coverage:{group_count:2,experimental_confirmations:0}};
      case 'group':
        if (args.p_id === 'a') return new Promise(resolve => { late = resolve; });
        return {group:groups[1],hypotheses:[{
          id:'b-price',label:'Цена B',status:'probable',reason:'Подгруппа B',effect:null,q_value:0,evidence:[],
        }]};
      case 'history': return {versions:[{id:'a-price',version:'Чужая версия'},{id:'b-price',version:'B-1',q_value:null}]};
      default: throw new Error('unexpected view');
    }
  });
  await ui.refresh();
  assert.match(root.textContent,/Экспериментов 0/);
  click(root,'Дрели');
  click(root,'Подгруппы');
  await tick();
  click(root,'Триммеры');
  await tick();
  late({group:groups[0],hypotheses:[{id:'a-price',label:'Цена A'}]});
  await tick();
  assert.match(root.textContent,/Триммеры.*Цена B.*Вероятная связь/);
  assert.doesNotMatch(root.textContent,/Дрели|Цена A/);

  click(root,'Цена B');
  assert.match(root.textContent,/Нет сопоставимых наблюдений/);
  const proofHelp = root.find(item => item.attributes.get('aria-label') === 'Пояснение — Наблюдения');
  proofHelp.focus();
  const tooltip = document.body.find(item => item.id === 'tla-research-tooltip');
  assert.equal(tooltip.hidden,false);
  assert.match(tooltip.textContent,/Прочерки обозначают пропуски/);
  document.dispatchEvent(Object.assign(new Event('keydown'),{key:'Escape'}));
  assert.equal(tooltip.hidden,true);

  click(root,'История');
  await tick();
  assert.deepEqual(calls.at(-1),{p_view:'history',p_id:'b-price'});
  assert.match(root.textContent,/B-1/);
  assert.doesNotMatch(root.textContent,/Чужая версия/);
  ui.close();
  assert.equal(document.body.find(item => item.id === 'tla-research-tooltip'),undefined);
  delete globalThis.document;
  delete globalThis.window;
});

test('Listing AI keeps recommendations first and scopes only recorded changes to the comparison RPC', async () => {
  const source = await readFile(new URL('../assets/triovist-listing-ai-v1.mjs',import.meta.url),'utf8');
  assert.match(source,/let view = 'recommendations'/);
  assert.match(source,/research: 'Исследование'/);
  assert.match(source,/data-comparison-batch=.*item\.batch_id/);
  assert.match(source,/data-comparison-id=.*item\.id/);
  assert.match(source,/p_view: 'comparison', p_key: button\.dataset\.historyKey,[\s\S]*p_category: button\.dataset\.comparisonBatch, p_search: button\.dataset\.comparisonId/);
  assert.match(source,/p_view: 'history', p_key: button\.dataset\.historyKey/);
  assert.match(source,/later\.find\(point => Number\(point\.position\) > 0\)/);
  assert.match(source,/ожидается новый сопоставимый снимок/);
});
