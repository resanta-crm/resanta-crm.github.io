import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openRankingResearch } from '../assets/triovist-ranking-research-v2.mjs';
import { listingTabs, recommendationCopy } from '../assets/triovist-listing-ai-v1.mjs';
import { draftValues,changeState,filteredProducts,isDecision,rankLabel,experimentBrief } from '../assets/triovist-listing-strategy-v1.mjs';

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

test('Listing AI opens director management and scopes only recorded changes to the comparison RPC', async () => {
  const source = await readFile(new URL('../assets/triovist-listing-ai-v1.mjs',import.meta.url),'utf8');
  assert.deepEqual(Object.values(listingTabs),['Управление','Исследование']);
  assert.match(source,/let view = 'management'/);
  assert.match(source,/data-comparison-batch=.*item\.batch_id/);
  assert.match(source,/data-comparison-id=.*item\.id/);
  assert.match(source,/p_view: 'comparison', p_key: button\.dataset\.historyKey,[\s\S]*p_category: button\.dataset\.comparisonBatch, p_search: button\.dataset\.comparisonId/);
  assert.match(source,/p_view: 'history', p_key: button\.dataset\.historyKey/);
  assert.match(source,/later\.find\(point => Number\(point\.position\) > 0\)/);
  assert.match(source,/ожидается новый сопоставимый снимок/);
});

test('embedded research keeps technical navigation and comparison details in compact disclosures',async () => {
  const root=fixture();
  const ui=openRankingResearch(root,async (name,args) => {
    assert.equal(name,'triovist_ranking_research_v2');
    if (args.p_view==='groups') return {groups};
    return {group:groups[0],hypotheses:[{id:'p',label:'Цена',status:'probable',reason:'Наблюдаемая связь',n:10,effect:2}],
      model:{status:'improves_baseline',brier:.12,baseline_brier:.18}};
  },{embedded:true});
  await ui.refresh();
  assert.equal(root.find(item=>item.tag==='nav'),undefined);
  assert.equal(root.find(item=>item.tag==='summary')?.textContent,'Сведения об исследовании');
  click(root,'Дрели');
  await tick();
  assert.match(root.textContent,/Наблюдаемая связь/);
  assert.doesNotMatch(root.textContent,/Brier/);
  ui.close();
  delete globalThis.document;
  delete globalThis.window;
});

test('research explains missing evidence and a baseline-only forecast in plain language',async () => {
  const root=fixture();
  const ui=openRankingResearch(root,async (name,args) => args.p_view==='groups' ? {groups} : {
    group:groups[0],hypotheses:[{id:'ads',label:'Рекламное размещение',status:'insufficient_data',
      reason:'Нет проверенной истории рекламы.'}],
    python_model:{model:{status:'baseline_preferred',metrics:{targets:{5:{baseline:{brier:.12},active:{brier:.14}}}}}},
  },{embedded:true});
  await ui.refresh();
  click(root,'Дрели');
  await tick();
  assert.match(root.textContent,/Причина изменения позиций.*пока не установлена/);
  assert.match(root.textContent,/Модель пока не предсказывает лучше предыдущего места товара/);
  assert.match(root.textContent,/промометка не доказывают оплату/);
  assert.match(root.textContent,/Нет проверенной истории рекламы/);
  assert.equal(root.find(item=>item.tag==='summary'&&item.textContent==='Проверяемые факторы и причины нехватки данных')?.parent?.tag,'details');
  ui.close();
  delete globalThis.document;
  delete globalThis.window;
});

test('experiment readout separates missing daily pairs from changes since start and from interventions',() => {
  const brief=experimentBrief({target_rank:5,target_count:10},{
    metrics:{top5_skus:0,exact_skus:17,sku_count:32},
    daily_summary:{improved:2,worsened:9,left:4,day_changes:{unknown:32,improved:0,worsened:0}},
    history:[{kind:'approve'}],
    products:[{sku:'67/4/36',query:'конвектор',baseline_rank:22,observed_rank:38,change_state:'worsened'},
      {sku:'67/4/9',query:'Конвектор',baseline_rank:32,observed_rank:45,change_state:'worsened'}],
  });
  assert.match(brief.goal,/В ТОП-5 сейчас 0 из цели 10.*17 из 32/);
  assert.match(brief.today,/нет сопоставимых пар.*оценить нельзя/);
  assert.match(brief.since,/рост 2, падение 9/);
  assert.match(brief.intervention,/внесение на витрину.*не зафиксировано/);
  assert.match(brief.next,/67\/4\/36, 67\/4\/9/);
  assert.match(brief.targetWarning,/10 товаров в ТОП-5 недостижима для одной поисковой фразы/);
});

test('a parser description signal remains a verification note and stale stock cannot be approved',() => {
  const row={signal:'content',action:'Заменить описание',reason:'Описание отсутствует'};
  const description=recommendationCopy(row,false);
  assert.equal(description.canApprove,false);
  assert.doesNotMatch(description.action,/Заменить|Изменить/);
  assert.equal(recommendationCopy({signal:'availability'},true).canApprove,false);
  assert.equal(recommendationCopy({signal:'availability'},false).canApprove,false);
});

test('director filters preserve unknown rank and independent availability',() => {
  const rows=[{sku:'a',baseline_rank:12,observed_rank:35,availability_state:'in'},
    {sku:'b',baseline_rank:14,observed_rank:2,availability_state:'out'},
    {sku:'c',observed_rank:null,state:'outside_depth',rank_depth:60,availability_state:'in',change_state:'left'},
    {sku:'d',observed_rank:null,state:'error'}];
  assert.deepEqual(filteredProducts(rows,{change:'worsened'}).map(x=>x.sku),['a']);
  assert.deepEqual(filteredProducts(rows,{availability:'В наличии'}).map(x=>x.sku),['a','c']);
  assert.deepEqual(filteredProducts(rows,{top:'5'}).map(x=>x.sku),['b']);
  assert.equal(changeState(rows[3]),'unknown');
  assert.equal(rankLabel(null,'outside_depth',60),'За ТОП-60');
  assert.equal(rankLabel(null,'error',60),'Неизвестно');
  assert.equal(isDecision({kind:'availability',evidence_current:true}),false);
  assert.equal(isDecision({kind:'availability',evidence_current:true,requires_approval:true}),true);
});

test('draft target count and informational budget are validated independently of watch confirmation',() => {
  const selected=new Set(['75/1','75/2']);
  const body=draftValues('g','selected',selected,'5','14','2','125.35');
  assert.deepEqual(body,{group_id:'g',sku_mode:'selected',skus:['75/1','75/2'],target_rank:5,
    duration_days:14,target_count:2,budget_byn:125.35});
  assert.equal(draftValues('g','selected',selected,'5','14','3','0'),null);
  assert.equal(draftValues('g','all',[],'5','14','1','-0.01'),null);
  assert.equal(draftValues('g','all',[],'5','14','1','2.001'),null);
});
