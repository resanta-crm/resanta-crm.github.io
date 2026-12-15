import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createContext,runInContext} from 'node:vm';
import {parseHTML} from 'linkedom';

const source = name => readFileSync(new URL('../assets/'+name,import.meta.url),'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
  const {window,document} = parseHTML(`<html><body><main id="app">
    <div class="topbar"></div><div class="layout"><aside class="sidebar">
      <button class="nav-item" id="nav-payment-registry">Безналичные оплаты</button>
      <button class="nav-item" id="nav-markdown">Уценка</button>
      <button class="nav-item" id="nav-tasks">Задачи</button>
    </aside></div><div class="bottom-nav"><button class="bn-item" id="bn-payment-registry">Оплаты</button></div>
  </main></body></html>`);
  const markers = [];
  document.querySelector('#nav-payment-registry').onclick=()=>markers.push('payment-section');
  const snapshots = new Map([
    ['director', {'payment-registry':2,markdown:1}],
    ['executor', {'payment-registry':4}],
  ]);
  const getComputedStyle = node => ({display:node.style.display||'block',visibility:'visible'});
  const context = createContext({
    window,document,Event:window.Event,MutationObserver:window.MutationObserver,AbortController,
    currentProfile:{id:'director',role:'boss'},currentUser:{id:'director'},
    getComputedStyle,setInterval:()=>1,setTimeout:()=>1,clearTimeout(){},
    db:{async rpc(name,args) {
      assert.equal(name,'crm_action_inbox_v1');
      const all=snapshots.get(context.currentUser.id)||{};
      if (args.p_section==='markdown') return {data:{counts:{markdown:all.markdown},rows:[
        {item_id:'item-123',title:'Триммер',detail:'70/1/28',action:'Назначить цену',period:null},
      ]}};
      return {data:{counts:all,rows:[]}};
    }},
  });
  window.getComputedStyle=getComputedStyle;
  window.matchMedia=()=>({matches:true,addEventListener(){}});
  window.RESANTA_PAYMENT_REGISTRY_V23623={openActions:()=>markers.push('payments')};
  window.crmMarkdownOpenItemV23687=id=>markers.push(id);
  window.RESANTA_TASKS_ROUTE_V4={
    preserveHistory:()=>true, ready:()=>true, ensure(){},
    overview:()=>[{late:true},{late:false}],overdue:row=>row.late,
    openOverdue:()=>markers.push('overdue'),
  };
  for (const file of ['crm-action-inbox.js','185-mobile-navigation-v1.js','290-crm-desktop-nav-v1.js'])
    runInContext(source(file),context,{filename:file});
  const click = node => {
    assert(node);
    node.dispatchEvent(new window.Event('click',{bubbles:true,cancelable:true}));
  };
  const badge = node => node?.querySelector('.crma-count')?.textContent;
  return {window,document,context,snapshots,markers,click,badge};
}

test('classic, grouped and APK menus show the same personal count and open the existing workflow',async () => {
  const {window,document,markers,click,badge}=fixture();
  await settle();
  assert.equal(badge(document.querySelector('#nav-payment-registry')),'2');
  assert.equal(badge(document.querySelector('[data-group="Деньги"]')),'2');
  assert.equal(badge(document.querySelector('#bn-all-sections')),'4');
  window.crmMobileNavigationV1.openMenu();
  click(document.querySelector('[data-mobile-key="Деньги"]'));
  const tile=document.querySelector('[data-mobile-key="payment-registry"]');
  click(tile);
  assert.deepEqual(markers,['payment-section']);
  window.crmMobileNavigationV1.openMenu();
  click(document.querySelector('[data-mobile-key="Деньги"]'));
  const queue=document.querySelector('[data-mobile-key="queue:payment-registry"]');
  assert.equal(queue.textContent,'2');
  click(queue);
  assert.deepEqual(markers,['payment-section','payments']);
  assert.equal(document.querySelector('.crm-mobile-menu'),null);
  assert.equal(window.crmActionCounts.openSection('tasks'),true);
  assert.deepEqual(markers,['payment-section','payments','overdue']);
});

test('the list a badge opens contains the actionable record and its existing detail action',async () => {
  const {window,document,markers,click}=fixture();
  await settle();
  assert.equal(window.crmActionCounts.openSection('markdown'),true);
  await settle();
  const rows=document.querySelectorAll('.crma-queue-row');
  assert.equal(rows.length,1);
  assert.match(rows[0].textContent,/Триммер.*Назначить цену/);
  click(rows[0].querySelector('button'));
  await settle();
  assert.deepEqual(markers,['item-123']);
});

test('status changes remove zero badges and switching accounts clears the prior queue immediately',async () => {
  const {window,document,context,snapshots,badge}=fixture();
  await settle();
  snapshots.set('director',{markdown:1});
  window.crmActionCounts.refresh();
  await settle();
  assert.equal(badge(document.querySelector('#nav-payment-registry')),undefined);
  window.crmActionCounts.openSection('markdown');
  context.currentProfile={id:'executor',role:'payment_executor'};
  context.currentUser={id:'executor'};
  window.crmActionCounts.refresh();
  assert.equal(document.querySelector('.crma-dialog'),null);
  assert.equal(window.crmActionCounts.countFor('markdown'),null);
  await settle();
  assert.equal(badge(document.querySelector('#nav-payment-registry')),'4');
  assert.equal(badge(document.querySelector('#nav-markdown')),undefined);
});
