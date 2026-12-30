/* Action counts are owned by the authenticated account and the destination workflow. */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const sidebar = app?.querySelector('.layout > .sidebar');
  if (!sidebar) return;

  const groups = new Map([
    ['Главная',['dashboard','alerts','support']],
    ['Продажи',['vip','sales','acts','falling','abc','triovist','managers','negotiations']],
    ['Клиенты',['clients','lpr-birthdays','lpr','networks','client360']],
    ['Рабочий день',['connect','meeting-planner','tasks','visits','my-routes','route','workday','control','gps-control','usage360','routes-boss','my-run']],
    ['Товары',['markdown','warehouse-control','receiving','orders','inventory','picking','warehouse-vitebsk360']],
    ['Продвижение',['promotions','stands','vip-actions']],
    ['Деньги',['budgets','debt','payments','payment-registry']],
  ]);
  const sections = {
    'payment-registry':'Безналичные оплаты', tasks:'Задачи',
    'routes-boss':'Маршруты · согласование', 'my-routes':'Мой маршрут',
    promotions:'Акции', triovist:'Триовист / 21vek.by', negotiations:'Переговоры',
    markdown:'Уценка', 'warehouse-control':'Склад', support:'Техподдержка',
  };
  const disabledRoles = new Set(['executive_viewer','pending','disabled','auditor']);
  const changes = 'crm-action-counts-changed';
  let actor = '', counts = null, flight, refreshQueued = false, rendered = '';
  let dialog, queue, origin, queueSequence = 0;
  const profile = () => typeof currentProfile === 'undefined' ? window.currentProfile : currentProfile;
  const account = () => {
    const user = typeof currentUser === 'undefined' ? window.currentUser : currentUser;
    const person = profile();
    return app.style.display !== 'none' && user?.id && person?.id === user.id &&
      !disabledRoles.has(person.role) ? user.id : '';
  };
  const dbClient = () => typeof db === 'undefined' ? window.db : db;
  const isVisible = button => button && !button.hidden && !button.disabled &&
    button.getAttribute('aria-hidden') !== 'true' && button.getAttribute('aria-disabled') !== 'true' &&
    getComputedStyle(button).display !== 'none' && getComputedStyle(button).visibility !== 'hidden';
  const sourceFor = id => document.getElementById(id==='support'?'nav-support-v1':'nav-'+id);
  const labelOf = source => [...source.childNodes]
    .filter(node => !node.matches?.('.alert-dot,.crma-count,#c128-nav-count'))
    .map(node => node.textContent).join('').trim().replace(/\s+/g,' ');
  const rows = () => [...sidebar.querySelectorAll('.nav-item[id]')].filter(isVisible)
    .map(source => ({source,id:source.id==='nav-support-v1'?'support':source.id.replace(/^nav-/,''),label:labelOf(source)}));

  function taskCount() {
    const api = window.RESANTA_TASKS_ROUTE_V4;
    const person = profile();
    if (!api?.preserveHistory() || !api.ready() ||
      !['standard',undefined,null].includes(person?.access_scope)) return null;
    const count = () => api.overview().filter(api.overdue).length;
    const index = window.RESANTA_ROUTE_TASK_DEADLINE_TRUTH_V2273215?.withIndex;
    return index ? index(count) : count();
  }
  function countFor(id) {
    if (!actor || actor !== account() || !Object.hasOwn(sections,id)) return null;
    if (id === 'tasks') return taskCount();
    if (!counts) return null;
    return counts[id] || 0;
  }
  const groupCount = ids => ids.reduce((n,id) => n + (isVisible(sourceFor(id)) ? countFor(id) || 0 : 0),0);
  function badge(count) {
    const element = document.createElement('span');
    element.className = 'crma-count';
    element.textContent = String(count);
    element.setAttribute('aria-label', count + ' требуют действия');
    return element;
  }
  function queueButton(id,count,label,open) {
    const element=node('button',String(count),'crma-count crma-queue-trigger');
    element.type='button';
    const description=id==='tasks'?'Просроченные задачи · '+count:label+' · требуют действия: '+count;
    element.setAttribute('aria-label',description);
    element.title=description;
    element.addEventListener('click',open);
    return element;
  }
  function putBadge(button,count) {
    if (!button) return;
    const mark = button.querySelector(':scope > .crma-count');
    button.classList.toggle('crma-managed', count !== null);
    if (!count) {mark?.remove();return;}
    if (mark?.getAttribute('aria-label') === count + ' требуют действия') return;
    if (mark) mark.replaceWith(badge(count));
    else button.append(badge(count));
  }
  function paint() {
    const signature = [];
    for (const id of Object.keys(sections)) {
      const count = countFor(id);
      const source = sourceFor(id);
      putBadge(source,count);
      putBadge(document.getElementById('bn-'+id),count);
      signature.push([id,count,!!source&&isVisible(source)]);
    }
    const mobileTotal = [...groups.values()].reduce((sum,ids) => sum + groupCount(ids),0);
    putBadge(document.getElementById('bn-all-sections'),mobileTotal || null);
    const next = JSON.stringify(signature);
    if (next === rendered) return;
    rendered = next;
    window.dispatchEvent(new Event(changes));
  }
  function syncAccount() {
    const uid = account();
    if (actor === uid) return uid;
    flight?.abort();
    flight = null;
    refreshQueued = false;
    counts = null;
    actor = uid;
    close(false);
    paint();
    return uid;
  }
  async function request(args,signal) {
    const connection = dbClient();
    if (!connection) throw Error('CRM ещё загружается');
    const call = connection.rpc('crm_action_inbox_v1',args);
    const {data,error} = await (call.abortSignal ? call.abortSignal(signal) : call);
    if (error || !data?.counts || !Array.isArray(data.rows)) throw Error('Не удалось получить очередь');
    return data;
  }
  function refresh(urgent=false) {
    const uid = syncAccount();
    if (!uid || document.hidden || !dbClient()) return;
    if (flight) {refreshQueued ||= urgent;return;}
    const controller = new AbortController();
    flight = controller;
    const timeout = setTimeout(() => controller.abort(),12000);
    void request({},controller.signal).then(data => {
      if (flight!==controller || uid!==account()) return;
      counts = Object.fromEntries(Object.entries(data.counts).filter(([id,n]) =>
        Object.hasOwn(sections,id) && Number.isSafeInteger(n) && n>=0));
      paint();
    }).catch(() => {}).finally(() => {
      clearTimeout(timeout);
      if (flight!==controller) return;
      flight = null;
      if (refreshQueued) {refreshQueued=false;refresh();}
    });
  }
  function refreshTasks() {
    if (actor !== account() || !actor ||
      !['standard',undefined,null].includes(profile()?.access_scope)) return;
    const api=window.RESANTA_TASKS_ROUTE_V4;
    api?.ensure(Boolean(api.overviewError?.()));
  }
  function node(tag,text,className) {
    const element=document.createElement(tag);
    if(text) element.textContent=text;
    if(className) element.className=className;
    return element;
  }
  function button(text,run,primary=false) {
    const element=node('button',text,primary?'btn-primary':'btn-secondary');
    element.type='button';
    element.addEventListener('click',run);
    return element;
  }
  function close(focus=true) {
    if (!dialog) return;
    queueSequence++;
    dialog.remove();
    dialog=null;
    queue=null;
    if (focus) origin?.focus?.();
    origin=null;
  }
  const go = (id,title) => window.goPage?.(id,title);
  async function visitRecord(id,row) {
    const uid = actor;
    close(false);
    if (uid!==account()) return;
    switch(id) {
      case 'routes-boss':
        go(id,sections[id]);
        await window.crmEnsurePageDataV22733?.(id);
        if (uid===account()) window.RESANTA_ROUTE_DIRECTOR_360_V1?.showActionMonth(row.period.slice(0,7),row.detail);
        break;
      case 'my-routes':
        go(id,sections[id]);
        await window.crmEnsurePageDataV22733?.(id);
        if (uid===account()) window.v221SelectRouteMonth?.('manager',row.period.slice(0,7));
        break;
      case 'promotions':
        go(id,sections[id]);
        await Promise.all([window.crmEnsurePageDataV22733?.(id),window.crmPerformanceLoadPageV23657?.(id)]);
        if (uid===account()) window.openPromotionDetail?.(row.item_id);
        break;
      case 'negotiations': window.crmNegotiations?.openAction(row.item_id); break;
      case 'triovist': window.RESANTA_TRIOVIST_TASK_MONTH_SAFE_V23651?.openAction(row.period.slice(0,7),row.item_id);break;
      case 'markdown':
        go(id,sections[id]);
        if (['service_needed','service_waiting','discrepancy'].includes(row.detail)) {
          await window.RESANTA_SAFE_UPGRADES_LOADER_V236200?.loadMarkdownService?.();
          if (uid===account()) await window.RESANTA_MARKDOWN_SERVICE_SALES_V236233?.open(row.detail,row.item_id);
        } else {
          await window.crmPerformanceLoadPageV23657?.(id);
          if (uid===account()) await window.crmMarkdownOpenItemV23687?.(row.item_id);
        }
        break;
      case 'warehouse-control':
        go(id,sections[id]);
        await window.crmPerformanceLoadPageV23657?.(id);
        if (uid===account()) await window.crmWarehouseActionOpen?.(row.detail,row.item_id);
        break;
      case 'support': window.crmSupportV1?.openAction(row.item_id);break;
    }
  }
  async function loadQueue(id,offset=0) {
    const seq = ++queueSequence;
    const uid = actor;
    const content = queue;
    content.replaceChildren(node('p','Загружаем…'));
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),12000);
    try {
      const data = await request({p_section:id,p_offset:offset},controller.signal);
      if (seq!==queueSequence || uid!==account()) return;
      const total = data.counts[id] || 0;
      if (counts) {counts[id]=total;paint();}
      if (!data.rows.length && offset>0 && total>0) {void loadQueue(id,Math.max(0,offset-25));return;}
      content.replaceChildren();
      if (!data.rows.length) content.append(node('p','Нет записей, которые требуют вашего действия.'));
      for (const row of data.rows) {
        const line=node('div',null,'crma-queue-row');
        const label=node('div');
        label.append(node('strong',row.title||sections[id]));
        if (row.detail && !['orders','receiving','service_needed','service_waiting','discrepancy'].includes(row.detail) && row.detail!==row.title)
          label.append(node('div',row.detail,'crma-sub'));
        if (row.period) label.append(node('div',row.period.split('-').reverse().join('.'),'crma-sub'));
        line.append(label,button(row.action,() => void visitRecord(id,row)));
        content.append(line);
      }
      if (offset>0 || total>offset+25) {
        const pager=node('div',null,'crma-pager');
        if (offset>0) pager.append(button('Назад',() => void loadQueue(id,offset-25)));
        if (total>offset+25) pager.append(button('Далее',() => void loadQueue(id,offset+25)));
        content.append(pager);
      }
    } catch {
      if (seq===queueSequence && uid===account())
        content.replaceChildren(node('p','Не удалось загрузить список.'),button('Повторить',() => void loadQueue(id,offset)));
    } finally {clearTimeout(timeout);}
  }
  function openSection(id,trigger) {
    if (!(countFor(id)>0)) return false;
    if (id==='payment-registry') {
      if (!window.RESANTA_PAYMENT_REGISTRY_V23623?.openActions) return false;
      window.RESANTA_PAYMENT_REGISTRY_V23623.openActions();
      return true;
    }
    if (id==='tasks') {
      window.RESANTA_TASKS_ROUTE_V4?.openOverdue();
      return true;
    }
    close(false);
    origin=trigger;
    dialog=node('dialog',null,'crma-dialog');
    dialog.setAttribute('aria-labelledby','crma-dialog-title');
    dialog.setAttribute('aria-modal','true');
    const header=node('header');
    const title=node('h3',sections[id]+' · Требуют действия');
    title.id='crma-dialog-title';
    const dismiss=button('Закрыть',() => close());
    header.append(title,dismiss);
    queue=node('div',null,'crma-queue');
    queue.setAttribute('aria-live','polite');
    dialog.append(header,queue,button('Весь раздел',() => {
      close(false);
      if (id==='support') window.crmSupportV1?.open();
      else if (id==='negotiations') window.crmNegotiations?.open('report');
      else go(id,sections[id]);
    }));
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    app.append(dialog);
    if (typeof dialog.showModal==='function') dialog.showModal();
    else {dialog.classList.add('crma-dialog-fallback');dialog.setAttribute('open','');}
    dismiss.focus();
    void loadQueue(id);
    return true;
  }
  document.addEventListener('click',event => {
    const source=event.target.closest('.nav-item[id],.bn-item[id]');
    if (!source) return;
    const id=source.id==='nav-support-v1'?'support':source.id.replace(/^(nav|bn)-/,'');
    if (event.target.closest('.crma-count')&&openSection(id,source)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },true);
  window.addEventListener('crm-tasks-updated',paint);
  window.addEventListener('crm-action-inbox-refresh',()=>refresh(true));
  let lastTasks=0;
  function onReturn() {
    refresh(true);
    if (Date.now()-lastTasks>45000) {lastTasks=Date.now();refreshTasks();}
  }
  window.addEventListener('focus',onReturn);
  window.addEventListener('pageshow',onReturn);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)onReturn();});
  new MutationObserver(() => {
    if (syncAccount() && !counts) refresh();
    paint();
  }).observe(app,{attributes:true,attributeFilter:['style','data-active-page']});
  new MutationObserver(paint).observe(sidebar,{childList:true,subtree:true,attributes:true,
    attributeFilter:['style','hidden','disabled','aria-hidden','aria-disabled']});
  setInterval(() => {const prior=actor;syncAccount();if(actor&&prior!==actor)onReturn();},2000);
  setInterval(() => {if(!document.hidden)onReturn();},60000);
  window.crmActionCounts = {groups,rows,countFor,groupCount,badge,queueButton,openSection,paint,refresh:()=>refresh(true),changes};
  onReturn();
})();
