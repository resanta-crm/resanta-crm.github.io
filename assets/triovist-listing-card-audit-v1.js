(() => {
 'use strict';
 const listingOwner = 'payushin_ar@resanta.ru';
 function canOpen() {
  const user=typeof currentUser!=='undefined' ? currentUser : window.currentUser;
  const profile=typeof currentProfile!=='undefined' ? currentProfile : window.currentProfile;
  return Boolean(user?.id && user.id===profile?.id && profile.role==='boss' &&
   String(user.email??'').trim().toLowerCase()===listingOwner);
 }
 const pilot = '70/6/81';
 const truth = {keep:'Оставить',move:'Переставить',replace:'Заменить',check:'Проверить'};
 const errors = {
  audit_card_missing:'Карточка по этому SKU не найдена среди доступных вам товаров.',
  audit_ai_not_configured:'В CRM пока не подключён API для анализа карточки.',
  audit_budget_limit:'Исчерпан лимит ИИ CRM. Снимок карточки и выдача доступны.',
  audit_ai_images_unavailable:'ИИ не смог открыть фотографии 21vek.',
  audit_ai_photo_coverage:'ИИ не вернул оценку всех доступных фото. Можно повторить анализ.',
  not_authorized:'Войдите в CRM повторно, чтобы открыть данные.'
 };
 const esc = value => String(value ?? '').replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
 const num = value => Number.isFinite(value) ? value.toLocaleString('ru-BY') : '—';
 const money = value => Number.isFinite(value) ? num(value) + ' BYN' : '—';
 const date = value => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat('ru-BY',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Minsk'}).format(new Date(value)) : '—';
 const link = (url, label, image = false) => {
  try {
   const parsed = new URL(url);
   if (parsed.protocol === 'https:' && (image ? ['cdn21vek.by'] : ['21vek.by','www.21vek.by','supply.21vek.by']).includes(parsed.host)) {
    return '<a href="'+esc(parsed.href)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>';
   }
  } catch {}
  return label;
 };
 const rankingResearch = 'https://www.kaggle.com/competitions/21-vek-by-searched-products-ranking';
 const rank = (position,state,depth) => state === 'outside_top120' ? 'Вне первых '+depth
  : state === 'top120' && Number.isFinite(position) ? '№'+position : 'Без измерения';
 const table = (head, cells) => '<div class="tla-scroll"><table><thead><tr>'+head.map(label=>'<th scope="col">'+esc(label)+'</th>').join('')
  +'</tr></thead><tbody>'+cells.map(row=>'<tr>'+row.map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';

 function listing(evidence) {
  const x = evidence.listing;
  const stats = x.stats;
  const history = x.history.map(row=>[esc(row.date),esc(rank(row.position,row.state,x.depth)),esc(money(row.price)),
   row.available === true ? 'Да' : row.available === false ? 'Нет' : '—']);
  return '<section class="tla-card"><h3>Позиция в поиске 21vek</h3><div class="tla-metrics">'+
   '<div><span>Позиция</span><strong>'+esc(rank(x.position,x.state,x.depth))+'</strong></div>'+
   '<div><span>Запрос парсера</span><strong>'+esc(x.query || '—')+'</strong></div>'+
   '<div><span>Медиана найденных позиций</span><strong>'+num(stats.median)+'</strong></div>'+
   '<div><span>В первых 60 за 30 дней</span><strong>'+num(stats.top60)+' из '+num(stats.observations)+'</strong></div>'+
   '</div><p class="tla-muted">Последний замер '+esc(date(x.observed_at))+' по Минску. За 30 дней карточка найдена в '+num(stats.exact)+
   ' замерах, вне первых '+num(x.depth)+' — '+num(stats.outside)+'.</p>'+
   (history.length ? '<details><summary>История замеров</summary>'+table(['Дата','Позиция','Цена','В наличии'],history)+'</details>' : '')+'</section>';
 }
 function guide() {
  return '<section class="tla-card"><h3>Как работает листинг 21vek</h3><div class="tla-guide">'+
   '<div><h4>Поиск и каталог</h4><p>Парсер измеряет место по конкретному запросу. В каталоге действует отдельная сортировка «Сначала популярные», есть фильтры по характеристикам.</p>'+
   '<p>'+link('https://www.21vek.by/chainsaws/','Каталог цепных пил 21vek')+'</p></div>'+
   '<div><h4>Что известно о ранжировании</h4><p>В открытом задании команды поиска 21vek ранжирование строилось на взаимодействиях покупателей с товарами. Формула и веса действующей выдачи публично не подтверждены.</p>'+
   '<p><a href="'+rankingResearch+'" target="_blank" rel="noopener noreferrer">Задание 21vek на Kaggle</a></p></div>'+
   '<div><h4>Как проверить влияние правки</h4><p>Сначала сверяем наличие в кабинете и доступность заказа на витрине. Меняем одну группу параметров. Сравниваем позицию по тому же запросу и городу, заказы и выкупы за равные периоды. Дни без остатка учитываем отдельно.</p>'+
   '<p>'+link('https://supply.21vek.by/analytics','Заказы и выкупы в кабинете поставщика')+'</p></div>'+
   '</div></section>';
 }
 function gallery(evidence,audit) {
  const decisions = new Map((audit?.photos || []).map(x=>[x.number,x]));
  return '<details class="tla-card" '+(audit ? 'open' : '')+'><summary>Фотографии · '+evidence.gallery.length+'</summary>'+
   (audit?.cover ? '<p>Агент предлагает поставить фото №'+num(audit.cover)+' первым.</p>' : '')+
   '<div class="tla-gallery">'+evidence.gallery.map(photo=>{
    const checked=decisions.get(photo.number);
    return '<article>'+link(photo.full_url || photo.url,photo.url
     ? '<img loading="lazy" decoding="async" src="'+esc(photo.url)+'" alt="Фото '+num(photo.number)+'">' : '')+
     '<strong>№'+num(photo.number)+(checked ? ' · '+esc(truth[checked.decision]) : '')+'</strong>'+
     '<p>'+esc(checked?.reason || (photo.url ? 'Оценка появится после анализа.' : 'Изображение недоступно в снимке.'))+'</p></article>';
   }).join('')+'</div></details>';
 }
 function reviews(evidence, audit) {
  const rows=evidence.reviews;
  const histogram=[5,4,3,2,1].map(n=>n+' ★ · '+rows.filter(row=>row.rating===n).length).join('　');
  const topics=(audit?.review_topics || []).map(item=>'<li>'+esc(item.topic)+' <span class="tla-muted">(№ '+item.review_numbers.join(', ')+')</span></li>').join('');
  return '<details class="tla-card" '+(audit ? 'open' : '')+'><summary>Отзывы · '+rows.length+' из '+num(evidence.card.review_count)+'</summary>'+
   '<p>'+esc(histogram)+'</p>'+(audit ? '<p>'+esc(audit.review_summary)+'</p><p class="tla-muted">ИИ проанализировал '+num(audit.reviews_analyzed)+' отзывов.</p><ul>'+topics+'</ul>' : '')+
   (rows.length ? '<details><summary>Тексты отзывов</summary>'+rows.map(r=>'<article class="tla-review"><strong>№'+num(r.number)+' · '+esc(r.date)+' · '+num(r.rating)+' ★</strong>'+
    [r.summary,r.positives,r.negatives,r.response].filter(Boolean).map(value=>'<p>'+esc(value)+'</p>').join('')+'</article>').join('')+'</details>' : '')+'</details>';
 }
 function peers(evidence,audit) {
  const own=evidence.specs;
  function specs(x) {
   const power = Number.isFinite(x.power_w) ? num(x.power_w / 1000)+' кВт' : '—';
   const bar = Number.isFinite(x.bar_length_cm) ? num(x.bar_length_cm)+' см' : '—';
   return esc(power+' / '+bar);
  }
  const rows = [[link(evidence.url,'Наша карточка'),esc(money(evidence.card.price)),specs(own),num(evidence.card.review_count),
   esc(rank(evidence.listing.position,evidence.listing.state,evidence.listing.depth)),esc(date(evidence.listing.observed_at))],
   ...evidence.peers.map(x=>[link(x.url,esc(x.title || x.brand))+'<br><small>'+esc(x.reason)+'</small>',esc(money(x.price)),specs(x.specs),
    num(x.reviews),esc('№'+x.position),esc(date(x.observed_at))])];
  return '<details class="tla-card" '+(audit ? 'open' : '')+'><summary>Сравнение с конкурентами</summary>'+
   (audit ? '<p>'+esc(audit.comparison)+'</p>' : '')+
   '<p class="tla-muted">Даты снимков могут различаться. Позиции относятся к запросу парсера.</p>'+
   table(['Карточка','Цена','Мощность / шина','Отзывы','Позиция','Замер позиции'],rows)+'</details>';
 }
 function plan(audit) {
  if (!audit) return '';
  const trial=audit.first_test;
  return '<section class="tla-card"><h3>Рекомендации агента</h3><p>'+esc(audit.summary)+'</p><ol>'+
   audit.recommendations.map(x=>'<li><strong>'+esc(x.change)+'</strong><p>'+esc(x.evidence)+'</p><p class="tla-muted">'+esc(x.metric)+'</p></li>').join('')+
   '</ol><div class="tla-trial"><h4>Первый тест</h4><p>'+esc(trial.change)+'</p><p>'+esc(trial.keep_fixed)+'</p><p>'+esc(trial.measure)+'</p></div>'+
   (audit.limitations.length ? '<details><summary>Ограничения анализа</summary><ul>'+audit.limitations.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>' : '')+'</section>';
 }
 function render(host,data) {
  const {evidence,audit,status,previous} = data;
  const c=evidence.card;
  const state=status==='running' ? 'Анализ уже выполняется. Обновите отчёт через минуту.' : status==='failed'
   ? errors[data.error] || 'Анализ завершился с ошибкой. Повторите запуск через минуту.' : audit
   ? 'Отчёт от '+date(data.finished_at)+' · '+audit.model : 'Результаты парсера доступны. Оценку фото и рекомендации подготовит ИИ.';
  host.innerHTML='<header class="tla-card tla-header"><div><h3>'+link(evidence.url,esc(evidence.title))+'</h3>'+
   '<p>SKU '+esc(evidence.sku)+' · '+esc(money(c.price))+' · '+num(c.rating)+' ★</p><p class="tla-muted">Снимок карточки '+esc(date(evidence.raw_at))+'</p></div>'+
   '<button type="button" class="tla-run" data-tla="'+(audit || status==='running' ? 'load' : 'run')+'">'+
   (audit || status==='running' ? 'Обновить отчёт' : 'Запустить анализ карточки')+'</button><p class="tla-status" role="status">'+esc(state)+'</p></header>'+
   listing(evidence)+plan(audit)+
   (previous?.audit ? '<details class="tla-card" open><summary>Последний готовый аудит · '+esc(date(previous.finished_at))+'</summary>'+
    '<p class="tla-muted">Фото, отзывы и сравнение в этом отчёте относятся к снимку от '+esc(date(previous.evidence.raw_at))+'.</p>'+
    plan(previous.audit)+gallery(previous.evidence,previous.audit)+reviews(previous.evidence,previous.audit)+peers(previous.evidence,previous.audit)+'</details>' : '')+
   gallery(evidence,audit)+reviews(evidence,audit)+peers(evidence,audit)+guide();
 }
 async function request(action, sku) {
  const client=typeof db !== 'undefined' ? db : window.db;
  const invoke=()=>client.functions.invoke('triovist-market-investigate-v1',{body:{action:'card_audit_'+action,sku}});
  const {data,error}=typeof window.crmAuthRetryV236166==='function' ? await window.crmAuthRetryV236166(invoke) : await invoke();
  if (error) {
   let body;
   try {body=await error.context?.json?.();} catch {}
   throw Error(body?.error || 'unavailable');
  }
  return data;
 }
 function mount(panel) {
  if (!canOpen()) return panel;
  const previous=panel.querySelector(':scope > .tla-shell');
  if (previous) return previous.querySelector('.tla-market');
  panel.innerHTML='<div class="tla-shell"><div class="tla-nav" role="group" aria-label="Конкуренты 21vek">'+
   '<button type="button" data-tla-tab="market" aria-pressed="true">Обзор конкурентов</button>'+
   '<button type="button" data-tla-tab="listing" aria-pressed="false">Листинг 21vek</button></div>'+
   '<div class="tla-market"></div><section class="tla-pane" aria-label="Листинг 21vek" hidden>'+
   '<form class="tla-form"><label>Артикул CRM <input name="sku" maxlength="80" required value="'+pilot+'"></label>'+
   '<button type="submit">Открыть карточку</button></form><div class="tla-result"><div class="tla-pending" role="status">Загружаю карточку…</div></div></section></div>';
  const shell=panel.firstElementChild, market=shell.querySelector('.tla-market'), listingPane=shell.querySelector('.tla-pane');
  const form=shell.querySelector('form'), result=shell.querySelector('.tla-result'), input=form.querySelector('input');
  let sku=pilot, loaded=false, pending=false;
  async function display(action) {
   if (pending || !canOpen()) return;
   pending=true;
   const control=result.querySelector('[data-tla]');
   if (control) control.disabled=true;
   const status=result.querySelector('[role=status]');
   if (status) status.textContent=action==='run' ? 'ИИ анализирует фото, отзывы и конкурентов. Это может занять до двух минут.' : 'Проверяю последние данные…';
   try {
    const data=await request(action,sku);
    if (shell.isConnected && canOpen()) render(result,data);
   } catch (error) {
    const message=errors[error.message] || 'Не удалось загрузить отчёт. Попробуйте ещё раз.';
    if (action==='run' && status && control) {
     status.textContent=message;
     control.disabled=false;
    } else result.innerHTML='<p class="tla-pending" role="status">'+esc(message)+'</p>';
   } finally {pending=false;}
  }
  shell.querySelector('.tla-nav').addEventListener('click',event=>{
   const selected=event.target.closest('[data-tla-tab]');
   if (!selected) return;
   const name=selected.dataset.tlaTab;
   for (const button of selected.parentElement.children) button.setAttribute('aria-pressed',String(button===selected));
   market.hidden=name!=='market';
   listingPane.hidden=name!=='listing';
   if (!loaded && name==='listing') {loaded=true;void display('load');}
  });
  form.addEventListener('submit',event=>{
   event.preventDefault();
   const value=input.value.trim();
   if (!value || pending) return;
   sku=value;
   result.innerHTML='<p class="tla-pending" role="status">Загружаю карточку…</p>';
   void display('load');
  });
  result.addEventListener('click',event=>{
   const control=event.target.closest('[data-tla]');
   if (control) void display(control.dataset.tla);
  });
  return market;
 }
 window.crmTriovistListingAudit=Object.freeze({mount});
})();
