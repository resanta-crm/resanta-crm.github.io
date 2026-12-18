(() => {
  'use strict';
  const page = document.getElementById('page-negotiations');
  const dialog = document.getElementById('neg-training-dialog');
  const visitLinks = new Map();
  let visitDraftLookup = 0;
  let audioDraftDb;
  function localAudio(stores, mode, run) {
    if (!window.indexedDB) return Promise.reject(Error('local_audio_unavailable'));
    audioDraftDb ||= new Promise((resolve, reject) => {
      const request = window.indexedDB.open('resanta-negotiation-audio', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('drafts', {keyPath:['owner','id']});
        request.result.createObjectStore('chunks', {keyPath:['owner','id','index']});
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { audioDraftDb = null; throw error; });
    return audioDraftDb.then(database => new Promise((resolve, reject) => {
      const transaction = database.transaction(stores, mode);
      const table = name => transaction.objectStore(name);
      transaction.oncomplete = () => resolve(result?.result);
      transaction.onabort = () => reject(transaction.error || Error('local_audio_unavailable'));
      const result = run(table);
    }));
  }
  const draftRange = (owner, id) => window.IDBKeyRange.bound([owner,id,0],[owner,id,Number.MAX_SAFE_INTEGER]);
  function saveDraft(state, audio, index) {
    const {owner, localId:id, context, visitId, androidSession, createdAt} = state;
    return localAudio(['drafts','chunks'], 'readwrite', table => {
      table('drafts').put({owner,id,context,visitId,androidSession,createdAt,
        uploadId:state.id, consent:state.consent, hasAudio:!!audio || !!state.savedAudio,
        durationMs:state.durationMs, stopReason:state.stopReason});
      if (audio) {
        if (index === undefined) table('chunks').delete(draftRange(owner,id));
        table('chunks').put({owner,id,index:index ?? 0,audio});
      }
    });
  }
  function removeDraft(owner, id) {
    return localAudio(['drafts','chunks'], 'readwrite', table => {
      table('drafts').delete([owner,id]);
      table('chunks').delete(draftRange(owner,id));
    });
  }
  function getDrafts(owner) {
    return localAudio(['drafts'], 'readonly', table =>
      table('drafts').getAll(window.IDBKeyRange.bound([owner,''],[owner,'\uffff'])));
  }
  function renderAudioDrafts(host) {
    const owner = currentUser.id;
    return getDrafts(owner).then(rows => {
      if (currentUser?.id !== owner || !host.isConnected) return;
      const list = rows.filter(row => row.hasAudio || row.androidSession).sort((a,b) => b.createdAt-a.createdAt);
      if (!list.length) { host.replaceChildren(); return; }
      const box = card('Записи на этом устройстве');
      for (const draft of list) {
        const label = (draft.context.prospect_name || 'Запись') + ' · ' + stamp(draft.createdAt);
        const open = button('Открыть запись', () => void begin(draft.context, draft));
        const remove = button('Удалить', () => {
          if (!permitted() || currentUser.id !== owner || capture || !confirm('Удалить запись с этого устройства?')) return;
          operation(remove, notice, async () => {
            if (draft.androidSession) await androidRecorder()?.discardRecording({session:draft.androidSession}).catch(() => {});
            await removeDraft(owner, draft.id);
            await renderAudioDrafts(host);
          });
        });
        const notice = status();
        box.append(node('p',label), group(open,remove), notice);
      }
      host.replaceChildren(box);
    }).catch(() => {});
  }
  const audioTypes = {mp3:'audio/mpeg', m4a:'audio/mp4', mp4:'video/mp4', aac:'audio/aac',
    ogg:'audio/ogg', webm:'audio/webm', wav:'audio/wav', flac:'audio/flac'};
  const statuses = {draft:'Черновик', uploading:'Загрузка записи', queued:'Транскрибируется',
    ready:'Готово к разбору', error:'Расшифровка не готова'};
  const outlooks = {unknown:'Пока не подтверждён',possible:'Есть интерес',agreed_next_step:'Следующий контакт согласован',declined:'Клиент отказался'};
  const errors = {
    pilot_disabled:'Переговоры ещё не подключены в этой сборке.',
    scribe_not_configured:'Транскрибатор не подключён.',
    scribe_unavailable:'Транскрибатор временно недоступен. Попробуйте ещё раз.',
    scribe_queue_full:'Очередь транскрибатора заполнена. Повторите позже.',
    ai_budget_limit:'Лимит ИИ исчерпан. Ответ остаётся в форме.',
    ai_unavailable:'ИИ временно недоступен. Попробуйте ещё раз.',
    invalid_visit:'Маршрут и карточка клиента не совпадают. Откройте актуальную торговую точку или сохранённый визит и повторите отправку записи.',
    invalid_audio:'Не удалось принять формат или размер записи. Скачайте сохранённую запись и выберите её повторно.',
    invalid_upload:'Загрузка записи не завершена. Повторите отправку.',
    invalid_part:'Часть записи не принята сервером. Повторите отправку.',
    client_not_available:'Карточка клиента недоступна вашему аккаунту.',
    busy:'Операция уже выполняется. Повторите через несколько секунд.',
    archived:'Запись в архиве. Руководитель может восстановить её.',
    transcript_too_long:'Диалог слишком длинный для одного разбора.',
    invalid_period:'Проверьте порядок дат. В сводке можно выбрать период до года.',
    no_speech:'Транскрибатор не распознал речь. Запись можно прослушать.',
    scribe_job_missing:'Сервис больше не возвращает результат этой записи.',
    scribe_failed:'Сервис не смог расшифровать разговор. Можно повторить.',
    audio_parts_missing:'Запись загрузилась не полностью. Повторите отправку.',
    audio_storage_unavailable:'Хранилище записи временно недоступно. Повторите попытку.',
    task_details_required:'Сначала привяжите карточку клиента и укажите срок.',
    speaker_retry_unavailable:'Повторное разделение голосов для этой записи недоступно.',
    speaker_required:'Сначала подтвердите реплики менеджера. Для оценки нужен различимый голос клиента.',
  };
  let userId, tab = 'history', listPage = 0, layout = 0, pollTimer, selectedId;
  let capture, playback;
  let pendingClient;
  let people = [];
  let historyFilter = {}, historyView = 'work';
  let reportFilter = {};
  let effectivenessFilter = {}, effectivenessPage = 0, effectivenessRecorded = false;
  let pointContext;

  const allowedOrigins = new Set([
    'https://resanta-crm.by', 'https://www.resanta-crm.by',
    'https://resanta-director-pilot-20261119.wigglybean257.chatgpt.site',
  ]);
  const permitted = () => !!currentUser?.id && currentProfile?.id === currentUser.id &&
    currentProfile.access_scope === 'standard' && currentProfile.region === 'Витебск' &&
    ['manager', 'boss'].includes(currentProfile.role);
  const localDate = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Minsk'}).format(new Date());
  const stamp = date => new Intl.DateTimeFormat('ru-RU', {
    timeZone:'Europe/Minsk', dateStyle:'short', timeStyle:'short',
  }).format(new Date(date));
  function node(tag, value, className) {
    const el = document.createElement(tag);
    if (value !== undefined) el.textContent = value;
    if (className) el.className = className;
    return el;
  }
  function button(text, run, primary = false) {
    const el = node('button', text, primary ? 'btn-primary' : 'btn-secondary');
    el.type = 'button';
    el.addEventListener('click', run);
    return el;
  }
  function group(...children) {
    const el = node('div', undefined, 'nt-actions');
    el.append(...children);
    return el;
  }
  function field(label, control) {
    const el = node('label', undefined, 'nt-field');
    el.append(node('span', label), control);
    control.classList.add('form-input');
    return el;
  }
  function input(type, max, value = '') {
    const el = node('input');
    el.type = type;
    if (max) el.maxLength = max;
    el.value = value;
    return el;
  }
  function status() {
    const el = node('p', '', 'nt-message');
    el.setAttribute('role', 'status');
    return el;
  }
  const errorText = e => errors[e.message] || 'Операция не выполнена. Попробуйте ещё раз.';
  function operation(el, message, run, pending = 'Подождите…') {
    el.disabled = true;
    message.textContent = pending;
    Promise.resolve().then(run).catch(error => { message.textContent = errorText(error); })
      .finally(() => { el.disabled = false; });
  }
  async function api(body, chunk) {
    const actor = currentUser?.id;
    if (!permitted()) throw Error('forbidden');
    const {data} = await db.auth.getSession();
    const session = data.session;
    if (!session || actor !== session.user.id || actor !== currentUser?.id) throw Error('forbidden');
    const path = '/functions/v1/crm-negotiation-training-v1' + (chunk ? '?' + new URLSearchParams(body) : '');
    const response = await fetch(SUPABASE_URL + path, {
      method:'POST', signal:AbortSignal.timeout(65_000),
      headers:{apikey:SUPABASE_KEY, Authorization:'Bearer ' + session.access_token,
        'Content-Type':chunk ? 'application/octet-stream' : 'application/json'},
      body:chunk || JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (actor !== currentUser?.id) throw Error('forbidden');
    if (!response.ok) throw Error(result.error || 'unavailable');
    if (['answer','analyse','assess_workbook','retry_speakers','archive','restore'].includes(body.action)) window.crmActionCounts?.refresh();
    return result;
  }

  function open(next = 'history') {
    if (!permitted()) return;
    goPage('negotiations', 'Переговоры');
    tab = next;
    selectedId = null;
    listPage = 0;
    render();
  }

  function openReview(id) {
    if (!permitted()) return;
    closeModal('modal-client');
    goPage('negotiations', 'Переговоры');
    tab = 'history';
    selectedId = id;
    listPage = 0;
    render();
  }

  function labelled(label, text) {
    const item = node('p');
    item.append(node('strong', label + ' · '), document.createTextNode(text));
    return item;
  }

  function renderPoint(host, context) {
    const heading = node('h3', 'Лера · к этому визиту');
    const content = node('div');
    const message = status();
    const record = button('Записать разговор', () => {
      const route = allRoutePlans.find(item => item.id === context.routePlanId);
      closeModal('modal-client');
      openQuickVisit(context.clientId, route?.visit_date || TODAY, context.routePlanId);
      recordVisit('quick');
    }, true);
    host.hidden = false;
    host.replaceChildren(heading, content, group(record), message);
    message.textContent = 'Загружаем историю точки…';
    context.request.then(data => {
      if (pointContext !== context || !host.contains(content) || !host.isConnected) return;
      message.textContent = '';
      const {previous, last_review:review, task} = data;
      if (context.routePlanId && data.address) content.append(node('p',[data.city,data.address].filter(Boolean).join(' · '),'nt-muted'));
      if (previous) content.append(labelled('Прошлый визит · ' + previous.date.split('-').reverse().join('.'),
        previous.recap || 'Визит сохранён.'));
      if (review) {
        content.append(labelled('ИИ-разбор · ' + stamp(review.created_at), review.recap || 'Разбор сохранён.'));
        if (review.open) content.append(labelled('Осталось уточнить', review.open));
        if (review.action) content.append(labelled('Сегодня', review.action));
        if (review.phrase) content.append(node('blockquote', '«' + review.phrase + '»'));
        record.parentElement.append(button('Прошлый разбор', () => openReview(review.id)));
      } else if (previous?.open) content.append(labelled('Открытый вопрос', previous.open));
      if (task) content.append(labelled('Задача по клиенту' + (task.due_date ? ' · до ' + task.due_date : ''), task.title));
      if (!previous && !review && !task) content.append(node('p','У этой точки пока нет сохранённых визитов или разборов.','nt-muted'));
    }).catch(error => {
      if (host.contains(message) && pointContext === context) message.textContent = 'История точки недоступна. ' + errorText(error);
    });
  }

  function canRecordClient(clientId) {
    if (!permitted()) return false;
    const client = allClients.find(item => String(item.id) === String(clientId));
    return !!client && (currentProfile.role === 'boss' || client.manager_name === currentProfile.name);
  }

  function mountPoint(clientId) {
    if (pointContext && pointContext.clientId !== clientId) pointContext = null;
    const host = document.getElementById('nt-client-point');
    if (!host || !canRecordClient(clientId)) return;
    if (pointContext) {
      renderPoint(host, pointContext);
      return;
    }
    host.hidden = false;
    host.replaceChildren(button('Записать разговор', () => {
      closeModal('modal-client');
      openQuickVisit(clientId, TODAY);
      recordVisit('quick');
    }));
  }

  function beginCheckin(clientId, routePlanId, returnMode) {
    if (!allowedOrigins.has(location.origin) || !canRecordClient(clientId) || !navigator.onLine) return null;
    const isCard = returnMode === 'client';
    const context = {clientId, routePlanId, request:api({action:'visit_context',client_id:clientId,route_plan_id:routePlanId})};
    context.request.catch(() => {});
    pointContext = context;
    if (isCard) mountPoint(clientId);
    return () => {
      if (pointContext !== context || !permitted()) return false;
      if (isCard) return false;
      if (!['my-routes','route'].includes(returnMode) || !document.getElementById('page-' + returnMode)?.classList.contains('active')) return false;
      if (routePlanId && !allRoutePlans.some(route => String(route.id) === String(routePlanId))) return false;
      openClient(clientId);
      return true;
    };
  }
  function card(title) {
    const el = node('section', undefined, 'card nt-card');
    el.append(node('h3', title));
    return el;
  }
  function workspaceHelp(label, ...paragraphs) {
    const body = node('div');
    body.append(...paragraphs.map(text => node('p', text)));
    if (window.crmWorkspaceHelp) {
      const wrapper = node('div');
      wrapper.innerHTML = window.crmWorkspaceHelp(label, body.innerHTML, {floating:true});
      return wrapper.firstElementChild;
    }
    const help = node('details', undefined, 'crm-workspace-help');
    const toggle = node('summary', '✦');
    toggle.setAttribute('aria-label', label);
    const popup = node('div', undefined, 'crm-workspace-help-body');
    popup.append(node('strong', label), body);
    help.append(toggle, popup);
    return help;
  }
  function cardHelp(card, label, ...paragraphs) {
    const help = workspaceHelp(label, ...paragraphs);
    const heading = node('div', undefined, 'crm-workspace-heading nt-card-heading');
    heading.append(card.firstElementChild, help);
    card.prepend(heading);
    return help.querySelector('.crm-workspace-help-body > div');
  }
  function releasePlayback() {
    playback?.audio.pause?.();
    if (playback?.objectUrl) URL.revokeObjectURL(playback.objectUrl);
    playback = null;
  }
  function render(focusTarget) {
    releasePlayback();
    const ticket = ++layout;
    clearTimeout(pollTimer);
    page.replaceChildren();
    if (!permitted()) return;
    const tabs = node('div', undefined, 'nt-actions nt-tabs');
    const views = [['history','История'], ['new','Новый клиент'], ['report','Разбор переговоров']];
    if (!window.location?.hostname.includes('chatgpt.site')) views.push(['effectiveness','Эффективность продаж']);
    for (const [id, text] of views) {
      const el = button(text, () => { tab = id; selectedId = null; listPage = 0; render(); });
      el.setAttribute('aria-pressed', id === tab);
      tabs.append(el);
    }
    const drafts = node('div');
    drafts.dataset.ntLocalDrafts = 'true';
    page.append(node('h2', 'Переговоры', 'page-title'), tabs, drafts);
    void renderAudioDrafts(drafts);
    if (tab === 'new') renderNew();
    else if (selectedId) renderDetail(ticket, selectedId, focusTarget);
    else if (tab === 'report') renderReport();
    else if (tab === 'effectiveness') renderEffectiveness(ticket);
    else renderList(ticket);
  }
  function renderNew() {
    const box = card('Переговоры с новым клиентом');
    box.append(node('p','Укажите название компании или торговой точки. Карточку клиента можно привязать после встречи.'));
    const name = input('text',180), city = input('text',120), address = input('text',220);
    const message = status();
    const save = button('Перейти к записи', () => {
      if (name.value.trim().length < 2) {message.textContent = 'Укажите название.'; name.focus(); return;}
      begin({prospect_name:name.value, city:city.value, address:address.value});
    }, true);
    box.append(field('Название',name), field('Город',city), field('Адрес торговой точки',address), save, message);
    page.append(box);
  }
  function filters(form, selection, apply, {search = false, reset = null} = {}) {
    const from = input('date', 0, selection.from || '');
    const to = input('date', 0, selection.to || '');
    const manager = node('select');
    const text = input('search', 120, selection.search || '');
    const bar = group();
    bar.classList.add('nt-filters');
    const managerField = field('Менеджер', manager);
    const updatePeople = () => {
      const choices = [{id:'',name:'Все менеджеры'}, ...people].map(person => {
        const option = node('option', person.name);
        option.setAttribute('value', person.id);
        option.selected = person.id === (selection.manager_id || '');
        return option;
      });
      manager.replaceChildren(...choices);
      managerField.hidden = currentProfile?.role !== 'boss' && people.length < 2;
    };
    updatePeople();
    if (search) bar.append(field('Клиент или торговая точка', text));
    bar.append(managerField, field('Дата с', from), field('Дата по', to));
    const submit = node('button','Показать','btn-primary');
    submit.type = 'submit';
    bar.append(submit);
    if (reset) bar.append(button('Сбросить', reset));
    form.append(bar);
    form.addEventListener('submit', event => {
      event.preventDefault();
      apply({from:from.value, to:to.value, manager_id:manager.value, ...(search ? {search:text.value.trim()} : {})});
    });
    return updatePeople;
  }

  const historyViews = [['work','К работе'], ['processing','Обработка'], ['problem','Проблемы'], ['done','Завершены'], ['all','Все активные'], ['archive','Архив']];
  const stopReasons = {manual:'Остановлено в CRM',notification_stop:'Остановлено через уведомление',recorder_error:'Сбой записи Android',microphone_silenced:'Android отключил микрофон',size_limit:'Достигнут лимит файла',service_destroyed:'Служба записи остановлена',session_closed:'Закрыта сессия CRM',browser_interrupted:'Запись прервана браузером',unknown:'Причина остановки неизвестна'};
  function audioDuration(ms) {
    if (!Number.isFinite(ms)) return '';
    const seconds = Math.round(ms/1000);
    return Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
  }
  function historyStatus(item) {
    if (item.archived_at) return ['В архиве','Открыть','neutral'];
    const remaining = item.review?.cases.filter(entry => entry.score === null).length || 0;
    if (item.review) return remaining ? ['Ждёт ответа','Открыть вопросы','work'] : ['Разбор завершён','Посмотреть разбор','done'];
    if (item.audio_state === 'ready') return item.voice_count !== null && item.voice_count !== undefined && item.voice_count < 2
      ? ['Диалог требует проверки','Проверить голоса','problem'] : ['Готово к разбору','Разобрать','work'];
    if (item.audio_state === 'queued') return ['Расшифровка идёт','Открыть','processing'];
    if (item.audio_state === 'error') return [item.processing_error === 'no_speech' ? 'Речь не распознана' : 'Ошибка расшифровки','Проверить запись','problem'];
    if (item.audio_state === 'uploading') return item.queue === 'processing'
      ? ['Загрузка','Открыть','processing'] : ['Файл не получен','Проверить','problem'];
    return ['Запись не отправлена','Проверить','problem'];
  }
  function archiveControl(item, message) {
    const archived = !!item.archived_at;
    const ids = [item.id, ...(item.attempts || []).map(attempt => attempt.id)];
    const label = archived ? 'Восстановить' : 'Закрыть в архив';
    const control = button(label, () => {
      const related = ids.length > 1 ? ' (включая другие попытки: ' + (ids.length - 1) + ')' : '';
      if (!confirm((archived ? 'Восстановить запись' : 'Закрыть запись и перенести в архив') + related + '?')) return;
      operation(control,message,async () => {
        await api({action:archived ? 'restore' : 'archive',ids});
        selectedId = null;
        listPage = 0;
        render();
      });
    });
    return control;
  }
  function historyCard(item, attempt = false) {
    const [state, action, tone] = historyStatus(item);
    const row = node('div', undefined, attempt ? 'nt-history-attempt' : 'nt-history-row');
    const meta = node('div', undefined, 'nt-history-meta');
    meta.append(node('strong', attempt ? stamp(item.created_at) : item.prospect_name));
    if (!attempt) meta.append(node('div', [stamp(item.created_at), item.manager_name, item.city, item.address].filter(Boolean).join(' · '), 'nt-muted'));
    const badges = node('div', undefined, 'nt-history-badges');
    const stateBadge = node('span',state,'nt-history-badge'); stateBadge.dataset.tone = tone;
    const audio = node('span',item.audio_available ? '● Аудио есть' + (audioDuration(item.recording_duration_ms) ? ' · ' + audioDuration(item.recording_duration_ms) : '') : item.audio_state === 'ready'
      ? 'Аудио недоступно · текст есть' : 'Аудио нет на сервере','nt-history-badge');
    audio.dataset.tone = item.audio_available ? 'done' : 'neutral';
    badges.append(stateBadge,audio);
    if (Number.isFinite(item.workbook_grade?.overall)) {
      const score=node('span','Оценка · '+gradeLabel(item.workbook_grade.overall)+(item.workbook_grade.role_source==='inferred'?' · предварительная':''),'nt-history-badge');
      score.dataset.tone='done'; badges.append(score);
    } else if (item.audio_state==='ready' && ['pending','working'].includes(item.workbook_state) && !item.archived_at) {
      const score=node('span','Оценка готовится','nt-history-badge');score.dataset.tone='processing';badges.append(score);
    }
    meta.append(badges);
    if (item.recording_stop_reason && !['manual','notification_stop'].includes(item.recording_stop_reason)) meta.append(node('div',stopReasons[item.recording_stop_reason],'nt-muted'));
    const actions = group(button(action,() => {selectedId = item.id; render();},tone === 'work'));
    actions.classList.add('nt-history-controls');
    if (currentProfile?.role === 'boss') {
      const message = status();
      actions.append(archiveControl(item,message));
      meta.append(message);
    }
    row.append(meta,actions);
    if (item.attempts?.length) {
      const details = node('details',undefined,'nt-history-attempts');
      details.append(node('summary','Другие попытки записи · ' + item.attempts.length));
      for (const other of item.attempts) details.append(historyCard(other,true));
      row.append(details);
    }
    return row;
  }
  function renderList(ticket) {
    const box = card('История переговоров'), message = status(), form = node('form');
    const populate = filters(form, historyFilter, selection => {
      historyFilter = selection; listPage = 0; render();
    }, {search:true, reset:() => {historyFilter = {}; listPage = 0; render();}});
    const views = node('div',undefined,'nt-actions nt-tabs nt-history-views');
    const buttons = new Map();
    for (const [id,label] of historyViews) {
      const choice = button(label,() => {historyView = id; listPage = 0; render();});
      choice.setAttribute('aria-pressed',String(historyView === id));
      buttons.set(id,choice); views.append(choice);
    }
    box.append(views,form,message);
    message.textContent = 'Загружаем…';
    page.append(box);
    api({action:'list', page:listPage, view:historyView, ...historyFilter}).then(({rows, more, managers, counts}) => {
      if (ticket !== layout) return;
      if (Array.isArray(managers)) {people = managers; populate();}
      if (counts) for (const [id,label] of historyViews) buttons.get(id).textContent = label + ' · ' + counts[id];
      message.textContent = rows.length ? '' : historyView === 'archive' ? 'Архив пока пуст.' : historyView === 'work' ? 'Нет переговоров, ожидающих разбора или ответа.' : 'По выбранным условиям записей нет.';
      for (const item of rows) box.append(historyCard(item));
      if (listPage > 0 || more) {
        const controls = group();
        if (listPage > 0) controls.append(button('Назад', () => { listPage--; render(); }));
        controls.append(node('span', 'Страница ' + (listPage + 1), 'nt-muted'));
        if (more) controls.append(button('Далее', () => { listPage++; render(); }));
        box.append(controls);
      }
    }).catch(error => { if (ticket === layout) message.textContent = errorText(error); });
  }

  function historyFromReport(managerId, dates) {
    historyFilter = {from:dates.from, to:dates.to, manager_id:managerId};
    historyView = 'all';
    tab = 'history';
    selectedId = null;
    listPage = 0;
    render();
  }

  function reportMetric(label, value, ...notes) {
    const metric = node('div', undefined, 'nt-metric');
    const top = node('div', undefined, 'nt-metric-top');
    top.append(node('strong', String(value)), workspaceHelp(label, ...notes));
    metric.append(top, node('span', label, 'nt-muted'));
    return metric;
  }

  function renderReport() {
    const box = card('Разбор переговоров');
    cardHelp(box, 'Как работает разбор переговоров',
      'Отметьте голос менеджера в расшифровке и запустите разбор. ИИ оценит пять этапов по тетради «Искусство переговоров» и подскажет, что отработать перед следующим визитом.',
      'Руководитель видит, какие записи ждут разбора, где нужен ответ менеджера и какой этап стоит разобрать вместе.');
    const today = localDate();
    if (!reportFilter.from) reportFilter = {from:today.slice(0,7) + '-01', to:today};
    const form = node('form');
    const populate = filters(form, reportFilter, selection => {reportFilter = selection; render();});
    for (const input of form.querySelectorAll('input[type=date]')) input.required = true;
    const results = node('div', undefined, 'nt-report'), message = status();
    const ticket = layout;
    box.append(form, message, results);
    page.append(box);
    message.textContent = 'Загружаем…';
    const dates = {...reportFilter};
    api({action:'report', ...dates}).then(data => {
      if (ticket !== layout) return;
      if (Array.isArray(data.managers)) {people = data.managers; populate();}
      message.textContent = data.report.length ? '' : 'За этот период записей переговоров нет.';
      for (const item of data.report) {
        const panel = card(item.name);
        const metrics = node('div', undefined, 'nt-report-metrics');
        metrics.append(
          reportMetric('Записей переговоров', item.recordings,
            'Записи менеджера за выбранный период. Записей без готовой расшифровки · ' + (item.audio_pending ?? 0)),
          reportMetric('Ждут учебного разбора', item.ready_to_review,
            'Расшифровка готова, полный разбор ещё не сделан. Доступность оценки по тетради указана в карточке записи.'),
          reportMetric('Разборы запущены', item.reviewed,
            'Записи, по которым ИИ уже подготовил полный разбор.'),
          reportMetric('Средняя оценка по тетради', item.workbook_mean==null?'— из 5':gradeLabel(item.workbook_mean),
            item.workbook_count ? 'Средняя по доступным оценкам. Записей · ' + item.workbook_count +
              ' · предварительных · '+(item.workbook_inferred??0)+' · с неполным набором этапов · '+(item.workbook_partial??0)
              : 'Оценка рассчитывается автоматически по доступным репликам менеджера.'),
          reportMetric('Переговоров ждут ответа', item.waiting_records ?? item.waiting,
            'Записи, по которым менеджеру осталось ответить хотя бы на один вопрос учебного разбора.'),
        );
        const details = node('details');
        details.append(node('summary','Ответы и подсказки'),
          node('p', 'Завершено ситуаций ' + item.completed + ' · С подсказкой ИИ ' + item.assisted),
          node('p', 'Самостоятельность · ' + (item.completed < 10 ? item.completed + ' из 10 ситуаций для оценки' : item.independence + '%')),
          node('p', 'Удачные решения · с первой попытки ' + item.first + ', со второй ' + item.second + ', с третьей ' + item.third),
          node('p', 'Действий ждут задачи · ' + item.to_assign + ' · Задач выполнено · ' + item.done + ' из ' + item.tasks));
        panel.append(metrics);
        if (item.workbook_steps?.length) {
          const weakest=item.workbook_steps[0];
          panel.append(labelled('Этап для совместной отработки',weakest.name+' · '+gradeLabel(weakest.mean)+' по '+weakest.count+' разборам'));
        }
        if (item.queue?.length) {
          panel.append(node('h4','Записи для разбора'));
          for (const recording of item.queue) {
            const row=node('div',undefined,'nt-row');
            row.append(node('span',recording.name+' · '+stamp(recording.created_at)),
              button('Открыть расшифровку',()=>{selectedId=recording.id;render();}));
            panel.append(row);
          }
        }
        if (item.reviewed) panel.append(details);
        panel.append(group(button('Все записи менеджера',() => historyFromReport(item.id, dates))));
        results.append(panel);
      }
    }).catch(error => {if (ticket === layout) message.textContent = errorText(error);});
  }

  function renderEffectiveness(ticket) {
    const box=card('Эффективность продаж по визитам');
    const notes=cardHelp(box, 'Как считать эффективность визитов',
      'Заказы берём из отчётов менеджеров. Отгрузки 1С сверяем по карточке клиента и её известным названиям со следующего дня после визита. Сверяем до семи дней, а если следующий визит раньше, то до него. В процент 1С входят только полностью сверенные периоды.',
      'Оценка ИИ показывает качество разговора по тетради «Искусство переговоров». Откройте запись, чтобы увидеть оценки по этапам и выбрать, что отработать с менеджером. Звёздочка в строке визита открывает отчёт, прогноз и рекомендацию для следующего контакта.');
    const today=localDate();
    if (!effectivenessFilter.from) effectivenessFilter={from:today.slice(0,7)+'-01',to:today};
    const form=node('form'), results=node('div',undefined,'nt-report'), message=status();
    const populate=filters(form,effectivenessFilter,selection=>{
      effectivenessFilter=selection;
      effectivenessPage=0;
      render();
    });
    for (const date of form.querySelectorAll('input[type=date]')) date.required=true;
    box.append(form,message,results);
    page.append(box);
    message.textContent='Сверяем визиты и записи…';
    api({action:'effectiveness',...effectivenessFilter,page:effectivenessPage,recorded_only:effectivenessRecorded}).then(data=>{
      if (ticket!==layout) return;
      people=data.managers;
      populate();
      const {visits,covered,orders,checked,shipped,with_forecast,interest,agreed,positive_checked,positive_shipped}=data.metrics;
      const metrics=node('div',undefined,'nt-report-metrics');
      const percent=(part,total)=>Number(total)>0?Math.round(100*part/total)+'%':'—';
      metrics.append(
        reportMetric('Визиты с клиентами', visits,
          'Визиты по выбранному менеджеру и периоду.'),
        reportMetric('Визиты с заказом по отчёту', orders+' из '+visits+' · '+percent(orders,visits),
          'Доля визитов, в отчёте по которым менеджер отметил полученный заказ.'),
        reportMetric('Визиты с отгрузкой по 1С', checked?shipped+' из '+checked+' сверенных · '+percent(shipped,checked):'—',
          'Доля визитов с последующей отгрузкой по 1С среди визитов с полностью сверенным периодом.',
          'Полностью сверено · '+checked+' из '+visits+'.'),
        reportMetric('Визиты с записью', covered+' из '+visits,
          'Визиты, к которым привязана запись переговоров. Кнопка «С записью» фильтрует список визитов, сохраняя общие показатели.'));
      results.append(metrics);
      notes.append(node('p', with_forecast
        ? 'Прогноз ИИ по визитам с записью · '+with_forecast+'. Интерес · '+interest+'. Следующий контакт согласован · '+agreed+'. По остальным исход не подтверждён или клиент отказался.'
        : 'Прогноз ИИ появится после разбора записей, привязанных к визитам.'),
      node('p', positive_checked
        ? 'Прогноз и факт 1С · отгрузка после '+positive_shipped+' из '+positive_checked+' сверенных визитов с интересом или согласованным шагом.'
        : 'Пока нет визитов с подтверждённым интересом или согласованным шагом и завершённой сверкой отгрузок.'));
      const listTabs=group();
      listTabs.classList.add('nt-tabs');
      for (const [only,label] of [[false,'Все визиты'],[true,'С записью']]) {
        const changeList=button(label,()=>{
          if (effectivenessRecorded!==only) {effectivenessRecorded=only;effectivenessPage=0;render();}
        });
        changeList.setAttribute('aria-pressed',effectivenessRecorded===only);
        listTabs.append(changeList);
      }
      results.append(listTabs);
      message.textContent=data.rows.length?'':effectivenessRecorded?'За этот период подходящих записей нет.':'За этот период визитов и записей нет.';
      for (const row of data.rows) results.append(visitOutcomeRow(row));
      if (effectivenessPage>0 || data.more) {
        const controls=group();
        if (effectivenessPage>0) controls.append(button('Назад',()=>{effectivenessPage--;render();}));
        controls.append(node('span','Страница '+(effectivenessPage+1),'nt-muted'));
        if (data.more) controls.append(button('Далее',()=>{effectivenessPage++;render();}));
        results.append(controls);
      }
    }).catch(error=>{if (ticket===layout) message.textContent=errorText(error);});
  }
  const dateLabel=value=>value.split('-').reverse().join('.');
  function visitOutcomeRow(row) {
    const item=node('article',undefined,'nt-visit-result');
    const identity=node('div',undefined,'nt-visit-identity');
    identity.append(node('strong',row.client_name),node('span',dateLabel(row.day)+' · '+row.manager_name,'nt-muted'));
    const followup=row.forecast;
    const action=row.coaching_action || followup?.action;
    identity.append(workspaceHelp('Подробности визита · '+row.client_name,
      row.result ? 'Итог по отчёту · '+row.result : 'Запись без визита в выборке.',
      ...(row.outcome ? ['Отгрузки по 1С · '+outcomeLabel(row.outcome)] : []),
      ...(followup ? ['Прогноз продаж · '+(outlooks[followup.outlook] || outlooks.unknown),
        ...(followup.reason ? [followup.reason] : [])] : []),
      ...(action ? ['На следующем визите · '+action] : [])));
    const assessment=row.assessment || {state:row.recording_id?'unavailable':'no_recording'};
    const ratings={
      scored:[assessment.overall==null?'—':gradeLabel(assessment.overall),[assessment.role_source==='inferred'?'Предварительная':'',assessment.scored<5?'Этапов '+assessment.scored+' из 5':''].filter(Boolean).join(' · '),'Посмотреть оценку','summary'],
      partial:['Без итогового балла','Оценено этапов · '+(assessment.scored ?? 0)+' из 5','Посмотреть этапы','summary'],
      audio_error:['Без оценки','Ошибка расшифровки','Открыть запись','summary'],
      processing:['Без оценки','Идёт обработка','Открыть запись','summary'],
      separate_voices:['Без оценки','Голоса не разделены','К разделению голосов','speaker-note'],
      no_dialogue:['Без оценки','Голоса не разделены',
        assessment.audio_available?'Проверить аудио':'Открыть запись',assessment.audio_available?'recording-audio':'summary'],
      needs_review:['Разбор не готов','','К разбору','summary'],
      needs_score:['Без оценки','Есть разбор','К оценке','summary'],
      unavailable:['—','','Открыть запись','summary'],
      no_recording:['Нет записи','','',''],
    };
    const [rating,reason,label,target]=ratings[assessment.state] ?? ratings.unavailable;
    const grade=node('div',undefined,'nt-visit-cell');
    grade.append(node('span','Оценка ИИ','nt-muted'),
      node('strong',rating,assessment.state==='scored'?'nt-visit-score':undefined));
    if (reason) grade.append(node('span',reason,'nt-muted'));
    const fulfillment=node('div',undefined,'nt-visit-cell');
    const outcome=row.outcome;
    const shipment=outcome?.shipped?'Есть отгрузка':{
      checked:'Отгрузок нет',observing:'Сверка до '+(outcome?.to?dateLabel(outcome.to).slice(0,5):'окончания периода'),
      incomplete:'Ждём данные',unattributed:'Сверка недоступна',
    }[outcome?.state] ?? '—';
    fulfillment.append(node('span','Отгрузка 1С','nt-muted'),node('strong',shipment));
    item.append(identity,grade,fulfillment);
    if (row.recording_id) {
      const next=node('div',undefined,'nt-visit-next');
      if (assessment.focus_stage) next.append(node('span','Отработать · '+assessment.focus_stage,'nt-muted'));
      const open=button(label,()=>{
        selectedId=row.recording_id;
        render(target);
      });
      open.setAttribute('aria-label',label+' · '+row.client_name);
      next.append(open);
      item.append(next);
    }
    return item;
  }
  function outcomeLabel(outcome) {
    const countPeriod=outcome.state==='unattributed'?'':' · '+dateLabel(outcome.from)+' — '+dateLabel(outcome.to);
    const totals=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
    const marked=outcome.shipped?'Есть отгрузка'+(outcome.turnover!=null?' · '+totals.format(outcome.turnover)+' BYN с учётом возвратов':''):'';
    if (outcome.state==='checked') return (marked || 'Отгрузок за период нет')+countPeriod;
    if (outcome.state==='unattributed') return 'Для отдельного визита сверка недоступна';
    const status=outcome.state==='observing'?'Период наблюдения ещё идёт':'Ждём полные данные 1С';
    return [marked,status].filter(Boolean).join(' · ')+countPeriod;
  }
  const gradeLabel=value=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1}).format(value)+' из 5';
  function clientLink(row, box) {
    if (row.client_id || row.owner_id !== currentUser?.id) return;
    const details = node('details');
    details.id = 'nt-link-client';
    details.append(node('summary','Карточка клиента'));
    const search = input('search',120,row.prospect_name);
    const matches = node('div'), message = status();
    const connect = button('Найти в CRM', () => operation(connect,message,async () => {
      const {clients} = await api({action:'clients',search:search.value});
      matches.replaceChildren();
      message.textContent = clients.length ? 'Сверьте торговую точку и адрес.' : 'Совпадений нет. Проверьте название или создайте карточку.';
      for (const candidate of clients) {
        const item = node('div',undefined,'nt-row');
        const link = button('Привязать',() => operation(link,message,async () => {
          await api({action:'link_client', id:row.id, client_id:candidate.id});
          render();
        }));
        item.append(node('span',[candidate.name,candidate.city,candidate.address].filter(Boolean).join(' · ')),link);
        matches.append(item);
      }
      const create = button('Создать карточку', () => {
        pendingClient = {id:row.id, owner:currentUser.id};
        openAddClient();
        for (const [id,value] of [['nc-name',row.prospect_name],['nc-city',row.city],['nc-address',row.address],['nc-status','Потенциальный']]) {
          document.getElementById(id).value = value;
        }
      });
      matches.append(create);
    }));
    details.append(group(field('Название в CRM',search),connect),message,matches);
    box.append(details);
  }
  function timeLabel(value) {
    const seconds = Math.floor(value);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }
  function speakerLabels(lines) {
    const labels = new Map();
    for (const line of lines) {
      if (line.speaker && !labels.has(line.speaker)) labels.set(line.speaker, 'Голос ' + (labels.size + 1));
    }
    return labels;
  }
  function chooseSpeaker(id, lines, labels, box, message, ticket, owner, previous = []) {
    if (labels.size<2) {
      message.textContent='Ответ клиента по расшифровке пока не подтверждён. Можно разобрать беседу целиком.';
      const summary=button('Получить рекомендации ИИ',() => operation(summary,message,async () => {
        await api({action:'analyse',id,summary_only:true});
        if (ticket===layout) render('summary');
      },'ИИ готовит рекомендации…'),true);
      box.append(summary);
      return;
    }
    const choices = node('fieldset', undefined, 'nt-speaker-choices');
    choices.id = 'nt-workbook-speakers';
    choices.tabIndex = -1;
    choices.append(node('legend', owner ? 'Какие реплики ваши?' : 'Какие реплики принадлежат менеджеру?'));
    const hint = node('p', 'Отметьте все группы с репликами менеджера. Оставьте хотя бы один голос клиента.', 'nt-muted');
    hint.id = 'nt-speaker-hint';
    choices.setAttribute('aria-describedby', hint.id);
    choices.append(hint);
    const cards = node('div', undefined, 'nt-speaker-grid');
    const progress = status();
    const refresh = previous.length > 0;
    const analyse = button(refresh ? 'Обновить разбор' : 'Запустить разбор', () => operation(analyse, progress, async () => {
      await api({action:'analyse', id, speakers, refresh_review:refresh});
      if (ticket === layout) render('summary');
    }, 'ИИ анализирует реплики менеджера…'), true);
    let speakers = previous;
    const update = () => {
      speakers = [...choices.querySelectorAll('[name="nt-speaker"]:checked')].map(choice => choice.value);
      analyse.disabled = !speakers.length || speakers.length === labels.size;
    };
    for (const [speaker, label] of labels) {
      const option = node('label', undefined, 'nt-speaker');
      const checkbox = input('checkbox');
      checkbox.name = 'nt-speaker';
      checkbox.value = speaker;
      checkbox.checked = previous.includes(speaker);
      checkbox.addEventListener('change', update);
      const examples = lines.filter(line => line.speaker === speaker);
      const excerpts = examples.filter(line => line.text.length >= 18).slice(0, 2);
      const heading = node('span', label, 'nt-speaker-name');
      option.append(checkbox, heading);
      for (const line of excerpts.length ? excerpts : examples.slice(0, 2)) {
        const text = line.text.length > 180 ? line.text.slice(0, 177) + '…' : line.text;
        option.append(node('span', timeLabel(line.time) + ' · «' + text + '»', 'nt-speaker-quote'));
      }
      cards.append(option);
    }
    choices.append(cards, analyse, progress);
    analyse.disabled = !speakers.length || speakers.length >= labels.size;
    box.append(choices);
  }
  function showPlayback(box,id,ticket) {
    const message = status();
    const start = button('Прослушать запись', () => operation(start,message,async () => {
      const {audio} = await api({action:'playback',id});
      if (!audio?.urls?.length || ticket !== layout || !page.classList.contains('active')) return;
      const urls=audio.urls.map(value => {
        const url=new URL(value);
        if (url.origin!==new URL(SUPABASE_URL).origin || !url.pathname.startsWith('/storage/v1/object/sign/')) {
          throw Error('audio_storage_unavailable');
        }
        return url.href;
      });
      const player=node('audio',undefined,'nt-audio');
      let objectUrl;
      if (urls.length===1) player.src=urls[0];
      else {
        const pieces=[];
        for (const url of urls) {
          if (ticket!==layout || !page.classList.contains('active')) return;
          const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(60_000)});
          if (!response.ok) throw Error('audio_storage_unavailable');
          pieces.push(await response.blob());
        }
        const original=new Blob(pieces,{type:audio.type});
        if (original.size!==audio.size) throw Error('audio_parts_missing');
        if (ticket!==layout || !page.classList.contains('active')) return;
        objectUrl=URL.createObjectURL(original);
        player.src=objectUrl;
      }
      releasePlayback();
      playback={audio:player,objectUrl};
      player.controls=true;
      player.preload='metadata';
      player.setAttribute('aria-label','Запись переговоров');
      player.addEventListener('error',() => {
        if (playback?.audio===player) releasePlayback();
        player.remove();
        start.hidden=false;
        message.textContent='Не удалось воспроизвести запись. Откройте её снова.';
      });
      box.insertBefore(player,message);
      start.hidden=true;
      message.textContent='';
      player.play?.()?.catch(() => {});
    },'Открываем аудио…'),true);
    start.dataset.ntFocus='recording-audio';
    box.append(start,message);
  }

  async function renderDetail(ticket,id,focusTarget) {
    const box = card('Запись переговоров'), message = status();
    const back=tab==='effectiveness'?'К эффективности продаж':tab==='report'?'К разбору переговоров':'К истории';
    page.append(button(back,() => {selectedId = null; render();}), box);
    box.append(message); message.textContent = 'Загружаем…';
    try {
      const {row} = await api({action:'get',id});
      if (ticket !== layout) return;
      box.firstElementChild.textContent = row.prospect_name;
      box.insertBefore(node('p',[stamp(row.created_at),row.city,row.address].filter(Boolean).join(' · '),'nt-muted'),message);
      const archived = !!row.archived_at;
      message.textContent = archived ? 'Запись в архиве · ' + stamp(row.archived_at) : row.audio_state==='ready'?'Расшифровка готова':statuses[row.audio_state] || '';
      if (currentProfile?.role === 'boss') box.append(archiveControl(row,message));
      const owner = !archived && row.owner_id === currentUser?.id;
      if (row.audio_available) showPlayback(box,id,ticket);
      else if (row.audio_state==='ready') {
        box.append(node('p','Аудио пока недоступно. Расшифровка сохранена.','nt-muted'));
        if (owner) box.append(button('Приложить исходную запись',() =>
          begin({id:row.id,prospect_name:row.prospect_name,attachOnly:true})));
      }
      if (row.recording_stop_reason || Number.isFinite(row.recording_duration_ms)) box.append(node('p',[audioDuration(row.recording_duration_ms),stopReasons[row.recording_stop_reason]].filter(Boolean).join(' · '),'nt-muted'));
      if (owner && ['draft','uploading','error'].includes(row.audio_state) && !row.audio_available) {
        box.append(button('Записать разговор',() => begin({id:row.id,prospect_name:row.prospect_name}),true));
      }
      if (row.visit_id) box.append(node('p','Привязано к визиту','nt-muted'));
      else if (owner && row.client_id) visitLink(row,box);
      if (!archived && row.audio_state === 'queued') {
        message.textContent = 'Запись обрабатывается. Можно закрыть карточку и вернуться позже.';
      }
      const labels = speakerLabels(row.transcript || []);
      const canCoach=!archived && (owner || currentProfile?.role==='boss');
      const canRefresh = canCoach && row.review && (row.review.summary_only ||
        (row.review.coach_version ?? 0) < 2 && row.manager_speaker &&
        row.review.cases.every(item => item.score === null && !item.task_id));
      const canChoose = canCoach && (!row.review || canRefresh) && row.audio_state === 'ready' && labels.size >= 2;
      renderWorkbookAssessment(row,box,{canCoach,canChoose,voices:labels.size});
      const guidance=node('div');
      if (row.audio_state==='ready' && row.followup_state && (!archived || row.visit_followup)) {
        box.append(guidance);
        renderVisitFollowup(row,guidance,ticket);
      }
      if (!archived && (row.audio_state==='queued' || row.speaker_retry==='queued' ||
          (row.audio_state==='ready' && ['pending','working'].includes(row.workbook_state)) ||
          (!row.followup_stalled && ['pending','working'].includes(row.followup_state) && row.audio_state==='ready'))) {
        const poll=async () => {
          if (ticket !== layout || !page.classList.contains('active')) return;
          try {
            const {row:updated}=await api({action:'get',id});
            if (ticket!==layout || !page.classList.contains('active')) return;
            if ((updated.archived_at || updated.audio_state!==row.audio_state || updated.speaker_retry!==row.speaker_retry ||
                updated.workbook_state!==row.workbook_state) &&
                (playback?.audio?.paused ?? true)) {
              render();
              return;
            }
            if (updated.followup_state!==row.followup_state || updated.followup_stalled) {
              renderVisitFollowup(updated,guidance,ticket);
              row.followup_state=updated.followup_state;
            }
            if (updated.audio_state===row.audio_state&&updated.speaker_retry===row.speaker_retry&&updated.workbook_state===row.workbook_state&&
                updated.audio_state!=='queued'&&updated.speaker_retry!=='queued'&&
                !['pending','working'].includes(updated.workbook_state)&&
                (updated.followup_stalled||!['pending','working'].includes(updated.followup_state))) return;
          } catch (e) {message.textContent=errorText(e);}
          if (ticket===layout) pollTimer=setTimeout(poll,15_000);
        };
        pollTimer=setTimeout(poll,15_000);
      }
      if (!archived && row.audio_state === 'error') {
        message.textContent=errors[row.processing_error] || 'Не удалось получить расшифровку.';
        if (owner && row.audio_available) {
          const retry=button('Повторить расшифровку',() => operation(retry,message,async () => {
            await api({action:'retry_transcript',id});
            if (ticket===layout) render();
          }));
          box.append(retry);
        }
      }
      if (row.review) {
        if (!archived) message.textContent = '';
        if (canRefresh) {
          const prior = node('details');
          prior.append(node('summary', 'Предыдущий разбор'));
          renderReview(row, prior, false);
          box.append(prior);
        } else renderReview(row, box, owner);
      }
      if (row.transcript?.length) {
        if (row.audio_state==='ready' && labels.size<2) {
          const warning=node('div',undefined,'nt-speaker-note');
          warning.dataset.ntFocus='speaker-note';
          warning.append(node('p','Записан один голос или голоса слились. Ответ клиента по тексту не подтверждён.','nt-muted'));
          if (row.speaker_retry==='queued') warning.append(node('p','Повторно разделяем голоса по исходной записи.','nt-muted'));
          else if (row.speaker_retry==='unchanged') warning.append(node('p','Повторная обработка не выделила голос клиента. Можно прослушать исходную запись.','nt-muted'));
          else if (canCoach&&row.audio_available&&!row.manager_speaker) {
            const retryStatus=status();
            const retry=button('Повторно разделить голоса',()=>operation(retry,retryStatus,async()=>{
              await api({action:'retry_speakers',id});
              if (ticket===layout) render();
            }));
            warning.append(retry,retryStatus);
          }
          box.append(warning);
        }
        if (canCoach && (!row.review || canRefresh) && row.audio_state === 'ready' && (labels.size>=2||!row.followup_state)) {
          message.textContent = '';
          if (canRefresh) box.append(node('p', 'Обновите разбор, чтобы он опирался на реплики менеджера.', 'nt-muted'));
          chooseSpeaker(id, row.transcript, labels, box, message, ticket, owner,
            canRefresh ? row.review.manager_speakers || [row.manager_speaker].filter(Boolean) :
              row.workbook_assessment?.role_source==='inferred' ? row.workbook_assessment.manager_speakers || [] : []);
        }
        const transcript = node('details');
        const lines = node('div', undefined, 'nt-transcript');
        const managerVoices=new Set(row.review?.manager_speakers || (row.manager_speaker?[row.manager_speaker]:[]));
        for (const line of row.transcript) {
          const voice=labels.get(line.speaker);
          const label=voice&&labels.size>managerVoices.size&&managerVoices.size
            ? (managerVoices.has(line.speaker)?'Менеджер':'Клиент')+' · '+voice
            : voice || 'Голос не определён';
          lines.append(node('p', timeLabel(line.time) + ' · ' + label + ' · ' + line.text));
        }
        transcript.append(node('summary', 'Вся расшифровка'), lines);
        box.append(transcript);
      }
      if (!archived) clientLink(row,box);
      if (focusTarget) {
        const target = [...box.querySelectorAll('[data-nt-focus]')].find(el => el.dataset.ntFocus === focusTarget);
        if (target) {
          if (target.tagName !== 'BUTTON') target.tabIndex = -1;
          target.focus({preventScroll:true});
          target.scrollIntoView?.({block:'nearest'});
        }
      }
    } catch (error) {if (ticket === layout) message.textContent = errorText(error);}
  }
  function renderVisitFollowup(row,host,ticket) {
    const brief=row.visit_followup;
    const panel=card('К следующему визиту · рекомендация ИИ');
    panel.classList.add('nt-next-step');
    if (brief) {
      const reviewed=row.review?.visit_brief;
      panel.append(labelled('Что сделать',reviewed?.action || brief.action),labelled('Что зафиксировать',brief.check));
      const quoted=reviewed?.client_evidence || brief.client_evidence;
      if (quoted) {
        const recap=reviewed?.recap || brief.recap;
        if (recap) panel.append(labelled('Итог визита',recap));
        panel.append(labelled('Клиент · '+timeLabel(quoted.time),quoted.text));
      }
      else panel.append(node('p','Ответ клиента по записи не подтверждён.','nt-muted'));
      const phrase=reviewed?.phrase || brief.phrase;
      if (phrase) panel.append(node('blockquote','Можно сказать · «'+phrase+'»'));
    } else if (row.followup_state==='failed'||row.followup_stalled) {
      const message=status();
      const retry=button('Подготовить рекомендацию',()=>operation(retry,message,async()=>{
        await api({action:'retry_followup',id:row.id});
        if (ticket===layout) render();
      }));
      panel.append(node('p','ИИ пока не смог подготовить рекомендацию.','nt-muted'),retry,message);
    } else panel.append(node('p','ИИ готовит следующий шаг по этому визиту.','nt-muted'));
    host.replaceChildren(panel);
  }
  function visitLink(row,box) {
    const candidates = allVisits.filter(visit => visit.client_id === row.client_id && visit.manager_id === currentUser.id).slice(0,20);
    if (!candidates.length) return;
    const select = node('select');
    for (const visit of candidates) select.add(new Option(visit.date + ' · ' + (visit.result || 'Визит'),visit.id));
    const message = status();
    const link = button('Привязать',() => operation(link,message,async () => {
      await api({action:'link_visit',id:row.id,visit_id:select.value});
      render();
    }));
    box.append(group(field('Визит',select),link),message);
  }
  function renderReview(row,box,owner) {
    const review = row.review;
    if (review.summary_only) {
      const heading=node('h4','Рекомендации по переговорам');
      heading.dataset.ntFocus='summary';
      const items=node('ul');
      for (const item of review.advice || []) items.append(node('li',item));
      box.append(heading,node('p',review.summary),items);
      return;
    }
    const brief = review.visit_brief;
    if (!row.visit_followup && (brief || (owner && row.manager_speaker && row.audio_state === 'ready'))) {
      const panel = card('К следующему визиту');
      panel.classList.add('nt-next-step');
      panel.dataset.ntFocus = 'summary';
      if (brief) {
        panel.append(labelled('Что произошло', brief.recap));
        if (brief.open) panel.append(labelled('Осталось уточнить', brief.open));
        panel.append(labelled('Что сделать', brief.action));
        if (brief.phrase) panel.append(node('blockquote','Можно сказать · «' + brief.phrase + '»'));
        const evidence = node('details');
        evidence.append(node('summary','Реплики, на которых основана подсказка'));
        if (brief.client_evidence) evidence.append(labelled('Клиент · ' + timeLabel(brief.client_evidence.time), brief.client_evidence.text));
        if (brief.manager_evidence) evidence.append(labelled('Менеджер · ' + timeLabel(brief.manager_evidence.time), brief.manager_evidence.text));
        if (brief.client_evidence || brief.manager_evidence) panel.append(evidence);
      } else {
        const message = status();
        const prepare = button('Подготовить подсказку', () => operation(prepare,message,async () => {
          await api({action:'prepare_visit_brief',id:row.id});
          if (selectedId === row.id) render('summary');
        }, 'Разбираем ход переговоров…'));
        panel.append(prepare,message);
      }
      box.append(panel);
    }
    const completed = review.cases.filter(entry => entry.plan);
    if (completed.length) box.append(node('h4', 'Что сделать дальше'));
    for (const item of completed) {
      const panel = card(item.plan.source === 'ai' ? 'Подсказка ИИ' : 'Согласованное действие');
      panel.dataset.ntFocus = item.id;
      const plan = item.plan;
      panel.classList.add('nt-next-step');
      panel.append(node('p',item.issue,'nt-muted'),node('strong',plan.action),
        node('p','Ожидаемый результат · ' + plan.result), node('p','Как проверить · ' + plan.check));
      if (item.task_id) panel.append(node('p','Задача создана · срок ' + item.due_date,'nt-muted'));
      else if (owner && row.client_id) {
        const due = input('date'); due.min = localDate();
        const message = status();
        const add = button('Согласовать и создать задачу',() => operation(add,message,async () => {
          if (!due.value || due.value < due.min) {message.textContent = 'Укажите срок выполнения.'; return;}
          await api({action:'task',id:row.id,case_id:item.id,due:due.value});
          if (selectedId === row.id) render();
        }),true);
        panel.append(group(field('Срок',due),add),message);
      } else if (owner) {
        panel.append(button('Привязать клиента для задачи',() => {
          const details = box.querySelector('#nt-link-client');
          if (details) {details.open = true; details.scrollIntoView?.({block:'nearest'});}
        }));
      }
      box.append(panel);
    }
    const heading = node('h4', 'Разбор работы менеджера');
    if (!box.querySelector('[data-nt-focus="summary"]')) heading.dataset.ntFocus = 'summary';
    box.append(heading, node('p', review.summary));
    const modeLabel = {first_visit:'Первая встреча', repeat_visit:'Повторный визит', deescalation:'Реакция на напряжение или отказ'}[review.mode];
    if (modeLabel) heading.after(node('p', modeLabel, 'nt-muted'));
    if (review.strength?.evidence) {
      box.append(node('h4','Что получилось'), node('p', review.strength.observation),
        node('blockquote','Менеджер · ' + timeLabel(review.strength.evidence.time) + ' · ' + review.strength.evidence.text));
    }
    const score = node('details');
    score.append(node('summary','Дополнительные наблюдения по разговору'));
    for (const item of review.criteria) {
      score.append(node('p',item.name + ' · ' + (item.score ?? 'Н/П') + (item.reason ? ' · ' + item.reason : '')));
      if (item.evidence && review.coach_version >= 2) {
        score.append(node('blockquote', 'Менеджер · ' + timeLabel(item.evidence.time) + ' · ' + item.evidence.text));
      }
    }
    box.append(score);
    const pending = review.cases.find(item => item.score === null);
    if (pending) {
      if (review.mode) box.append(node('h4','Что улучшить'));
      const panel = card('Ситуация ' + (review.cases.indexOf(pending) + 1) + ' из ' + review.cases.length + (row.archived_at ? ' · в архиве' : ' · ждёт ответа'));
      panel.dataset.ntFocus = pending.id;
      panel.append(node('strong',pending.issue),
        node('blockquote', (review.coach_version >= 2 ? 'Менеджер · ' + timeLabel(pending.evidence.time) + ' · ' : '') + pending.evidence.text));
      if (pending.client_context) {
        panel.append(node('p', 'Клиент · ' + timeLabel(pending.client_context.time) + ' · «' + pending.client_context.text + '»', 'nt-muted'));
      }
      if (pending.reason) panel.append(node('p',pending.reason));
      if (pending.last_reply) {
        panel.append(node('p', 'Ваш ответ сохранён · «' + pending.last_reply.text + '»', 'nt-muted'));
      }
      if (pending.feedback) panel.append(node('p', pending.feedback));
      panel.append(node('p', pending.followup || pending.question));
      if (owner) {
        const answer = node('textarea');
        answer.rows = 3;
        answer.maxLength = 2500;
        const message = status();
        let sentAnswer, requestId;
        const send = button('Ответить',() => operation(send,message,async () => {
          const text = answer.value.trim();
          if (!text) {message.textContent = 'Напишите свой вариант решения или уточняющий вопрос.'; return;}
          if (sentAnswer !== text) {
            sentAnswer = text;
            requestId = crypto.randomUUID();
          }
          await api({action:'answer', id:row.id, case_id:pending.id,answer:text,request_id:requestId});
          if (selectedId === row.id) render(pending.id);
        },'ИИ анализирует ваш ответ…'),true);
        panel.append(field('Ваш ответ · попытка ' + (pending.attempts.length + 1) + ' из 3',answer),send,message);
      }
      box.append(panel);
    }
  }
  function renderWorkbookAssessment(row,box,{canCoach,canChoose,voices}) {
    const workbook=row.workbook_assessment ?? row.review?.workbook;
    const hasGrade=Number.isFinite(workbook?.overall);
    const calculating=!row.archived_at && ['pending','working'].includes(row.workbook_state);
    const panel=card('Оценка по тетради «Искусство переговоров»');
    panel.classList.add('nt-assessment');
    panel.dataset.ntFocus='summary';
    cardHelp(panel, 'Шкала оценки переговоров',
      '1 — существенная ошибка. 2 — попытка с существенным пробелом. 3 — базовый приём выполнен. 4 — приём выполнен уверенно, с небольшим пробелом. 5 — этап выполнен полно и уместно.',
      'ИИ автоматически оценивает пять этапов по репликам из записи. Итог — среднее по этапам, для которых есть основания. При неполной записи итог является частичным; автоматически определённый голос менеджера даёт предварительную оценку.');
    panel.append(node('strong', hasGrade?gradeLabel(workbook.overall):calculating&&row.audio_state==='ready'?'Оценка готовится':'— из 5', 'nt-overall-grade'));
    if (workbook) {
      panel.append(node('p','Оценено этапов '+workbook.scored+' из 5'+
        (hasGrade&&workbook.scored<5?' · Частичная оценка.':'.')+
        (workbook.role_source==='inferred'?' · Предварительная: голос менеджера определён ИИ.':''),'nt-muted'));
      const overview=node('ul',undefined,'nt-stage-grades');
      const steps=node('details');
      steps.append(node('summary','Основания оценки и реплики из записи'));
      for (const stage of workbook.stages) {
        const score=stage.score==null?'Без оценки':gradeLabel(stage.score);
        const item=node('li');
        item.append(node('span',stage.name),node('strong',score,stage.score==null?'nt-muted':undefined));
        overview.append(item);
        const section=node('div');
        section.append(node('h4', stage.name));
        if (stage.evidence) {
          section.append(node('p',stage.reason),node('blockquote',
            (workbook.role_source==='inferred'?'Предполагаемый менеджер':'Менеджер')+' · '+timeLabel(stage.evidence.time)+' · '+stage.evidence.text));
        }
        if (stage.client_evidence) section.append(node('blockquote',
            (workbook.role_source==='inferred'?'Собеседник':'Клиент')+' · '+timeLabel(stage.client_evidence.time)+' · '+stage.client_evidence.text));
        if (stage.practice) section.append(labelled('Что улучшить',stage.practice));
        if (stage.score==null) section.append(node('p',stage.reason||'Недостаточно реплик для оценки этапа.','nt-muted'));
        steps.append(section);
      }
      panel.append(overview);
      const practice=workbook.stages.filter(stage=>stage.score!=null&&stage.practice).sort((a,b)=>a.score-b.score)[0];
      if (practice) panel.append(labelled('Что отработать перед визитом',practice.practice));
      panel.append(steps);
    }
    if (row.audio_state==='error') {
      panel.append(node('p','Расшифровка недоступна. После восстановления записи CRM рассчитает оценку.','nt-muted'));
    } else if (row.audio_state!=='ready' || !row.transcript?.length) {
      panel.append(node('p','Оценка появится автоматически после расшифровки.','nt-muted'));
    } else if (calculating && !hasGrade) {
      panel.append(node('p','ИИ анализирует реплики по пяти этапам. Оценка появится автоматически.','nt-muted'));
    } else if (!hasGrade && row.workbook_state==='insufficient') {
      panel.append(node('p','В записи пока недостаточно подтверждённых действий менеджера для числовой оценки.','nt-muted'));
    } else if (!hasGrade && row.workbook_state==='failed') {
      panel.append(node('p','Автоматическая оценка не завершилась. Её можно повторить.','nt-muted'));
    } else if (!hasGrade && !workbook && voices<2) {
      panel.append(node('p','Голоса менеджера и клиента не разделены.','nt-muted'));
    }
    if (canChoose && (!hasGrade || workbook.role_source==='inferred')) {
      panel.append(node('p','Подтвердите голос менеджера для полного учебного разбора.','nt-muted'));
      const choose=node('a','К выбору голоса');
      choose.href='#nt-workbook-speakers';
      choose.addEventListener('click',event=>{
        event.preventDefault();
        const field=box.querySelector('#nt-workbook-speakers');
        field?.focus({preventScroll:true});
        field?.scrollIntoView?.({block:'nearest'});
      });
      panel.append(choose);
    }
    if (!hasGrade && !calculating && canCoach && row.audio_state==='ready' && row.transcript?.length) {
      const message=status();
      const score=button('Оценить по тетради',()=>operation(score,message,async()=>{
        await api({action:'assess_workbook',id:row.id});
        if (selectedId===row.id) render('summary');
      },'ИИ оценивает пять этапов…'),true);
      panel.append(score,message);
    }
    box.append(panel);
  }

  const microphoneDenied = error => ['NotAllowedError','PermissionDeniedError','SecurityError'].includes(error?.name);

  function microphoneError(error,settingsAvailable) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
      case 'SecurityError':
        if (window.Capacitor?.getPlatform?.() !== 'android')
          return 'Разрешите микрофон для этого сайта в настройках браузера. Если доступ отключён на устройстве, разрешите его и для браузера. Затем нажмите «Начать запись» ещё раз.';
        return (settingsAvailable
          ? 'Откройте разрешения Android и разрешите доступ к микрофону для «Ресанта CRM».'
          : 'Разрешите микрофон в настройках Android: Приложения → Ресанта CRM → Разрешения → Микрофон.')+
          ' Вернитесь и нажмите «Начать запись». Если микрофон уже разрешён, откройте CRM в Chrome.';
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return 'Устройство не видит микрофон. Проверьте, что он включён или подключён.';
      case 'NotReadableError':
      case 'TrackStartError':
      case 'AbortError':
        return 'Не удалось включить микрофон. Завершите звонок или запись в другом приложении, проверьте доступ к микрофону и повторите.';
      default:
        return 'Не удалось включить микрофон. Попробуйте ещё раз или выберите готовый аудиофайл.';
    }
  }

  function startRecorder(stream, ondata, onerror, onstop) {
    const Recorder = window.MediaRecorder;
    const formats = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (const mimeType of [...formats.filter(type => Recorder.isTypeSupported?.(type)), '']) {
      try {
        const recorder = new Recorder(stream, mimeType ? {mimeType} : undefined);
        recorder.ondataavailable = ondata;
        recorder.onerror = onerror;
        recorder.onstop = () => onstop(recorder, mimeType);
        recorder.start(2000);
        return recorder;
      } catch {
        // A WebView can advertise a format whose encoder fails to start.
      }
    }
    return null;
  }

  function androidRecorder() {
    const bridge = window.Capacitor;
    return bridge?.getPlatform?.() === 'android' && bridge.isPluginAvailable?.('NegotiationAudio')
      ? bridge.Plugins?.NegotiationAudio : null;
  }

  function androidMicSettings() {
    const bridge = window.Capacitor;
    if (bridge?.getPlatform?.() !== 'android') return null;
    const recorder = androidRecorder();
    if (typeof recorder?.openSettings === 'function') return () => recorder.openSettings();
    // Older Android builds carry the workday bridge even without the recorder plugin.
    const tracker = bridge.Plugins?.WorkdayTracker;
    return typeof tracker?.openAppSettings === 'function' ? () => tracker.openAppSettings() : null;
  }

  function discardAndroidRecording(state) {
    const session = state?.androidSession;
    if (!session) return;
    state.androidSession = null;
    return state.android.discardRecording({session}).catch(() => {});
  }

  function begin(context, draft) {
    if (!permitted()) return;
    if (capture) {
      dialog.querySelector('[data-nt-stop]')?.focus();
      return;
    }
    if (draft && draft.owner !== currentUser.id) return;
    const state = {owner:currentUser.id, context, file:null, busy:false, android:androidRecorder(),
      localId:draft?.id || crypto.randomUUID(), id:draft?.uploadId || context.id || draft?.id,
      createdAt:draft?.createdAt || Date.now(), visitId:draft?.visitId,
      consent:!!draft?.consent, androidSession:draft?.androidSession || null, savedAudio:!!draft?.hasAudio,
      durationMs:draft?.durationMs, stopReason:draft?.stopReason};
    capture = state;
    delete dialog.dataset.docked;
    dialog.replaceChildren(node('h3',context.attachOnly?'Приложить исходную запись':'Записать разговор'), node('p',context.prospect_name || 'Выбранная торговая точка'));
    const consent = input('checkbox');
    const file = input('file'); file.accept = 'audio/*,.m4a,.webm,.mp4';
    const message = status();
    consent.checked = state.consent;
    let downloadUrl, recordingTimer;
    const checkRecording = async () => {
      if (capture !== state || !state.androidSession || record.disabled || document.hidden) return;
      try {
        const result = await state.android.status({session:state.androidSession});
        if (capture !== state || !state.androidSession || record.disabled) return;
        if (!result.active) await recordAndroid(true);
        else message.textContent = 'Идёт запись' + (audioDuration(result.durationMs) ? ' · ' + audioDuration(result.durationMs) : '');
      } catch { /* Older Android builds do not expose recording status. */ }
    };
    function watchRecording() {
      if (recordingTimer) window.clearInterval(recordingTimer);
      if (typeof state.android?.status === 'function') recordingTimer = window.setInterval(checkRecording,2000);
    }
    const download = button('Скачать запись', () => {
      if (!state.file?.size) return;
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      downloadUrl = URL.createObjectURL(state.file);
      const link = node('a');
      link.href = downloadUrl;
      const format = Object.keys(audioTypes).find(ext => audioTypes[ext] === state.file.type.split(';')[0]) || 'webm';
      link.download = state.file.name || 'Переговоры.' + format;
      link.click();
    });
    dialog.addEventListener('close', () => {
      if (recordingTimer) window.clearInterval(recordingTimer);
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      const host = page.querySelector('[data-nt-local-drafts]');
      if (host && permitted()) void renderAudioDrafts(host);
    }, {once:true});
    download.hidden = true;
    function freshDraft() {
      if (state.busy || state.recorder?.state === 'recording' || state.androidSession) return;
      if (state.file?.size) {
        state.localId = crypto.randomUUID();
        state.id = undefined;
        state.createdAt = Date.now();
        state.savedAudio = false;
        state.persistedFile = null;
        state.durationMs = undefined; state.stopReason = undefined;
        state.file = null;
        download.hidden = true;
      }
    }
    async function saveFile() {
      if (!state.file?.size) return;
      if (state.persistedFile === state.file) return;
      await saveDraft(state, state.file);
      state.persistedFile = state.file;
      state.savedAudio = true;
    }
    const localFailure = 'Не удалось сохранить копию на устройстве. Скачайте запись или отправьте её, пока окно открыто.';
    const visitModal=context.visitForm==='quick'?'modal-quick-visit':context.visitForm==='visit'?'modal-visit':null;
    function dock() {
      dialog.dataset.docked='true';
      if (visitModal) document.getElementById(visitModal)?.classList.remove('open');
    }
    const returnToVisit=button('Визит',() => {
      if (visitModal && !state.visitId &&
          document.getElementById(visitContext[context.visitForm].client)?.value===context.client_id) {
        document.getElementById(visitModal)?.classList.add('open');
      }
    });
    returnToVisit.hidden=!visitModal;
    const settings = button('Открыть разрешения Android', async () => {
      try { await androidMicSettings()?.(); }
      catch { message.textContent = 'Откройте настройки «Ресанта CRM» и проверьте разрешение на микрофон.'; }
    });
    settings.classList.add('nt-permission-settings');
    settings.hidden = true;
    const record = button('Начать запись',async () => {
      state.android ||= androidRecorder();
      if (state.android) {
        if (!consent.checked) {message.textContent = 'Подтвердите согласие участников.'; return;}
        if (!state.androidSession) freshDraft();
        await recordAndroid();
        return;
      }
      settings.hidden = true;
      if (state.recorder?.state === 'recording') {
        record.disabled = true;
        state.sendOnStop = true;
        state.recorder.stop();
        return;
      }
      if (!consent.checked) {message.textContent = 'Подтвердите согласие участников.'; return;}
      if (window.isSecureContext === false || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        message.textContent = 'Запись здесь недоступна. Откройте рабочую CRM по HTTPS в Chrome или Safari либо выберите готовый аудиофайл.';
        return;
      }
      let stream;
      record.disabled = true;
      file.disabled = true;
      consent.disabled = true;
      send.disabled = true;
      message.textContent = 'Подключаем микрофон. Если появится запрос, разрешите доступ.';
      freshDraft();
      state.consent = true;
      try {
        stream = await navigator.mediaDevices.getUserMedia({audio:true,video:false});
        if (capture !== state || state.owner !== currentUser?.id || !dialog.open || state.suspended) return;
        state.stream = stream;
        const chunks = [];
        let interrupted = false;
        let writes = Promise.resolve();
        state.recorder = startRecorder(stream,
          event => {
            if (!event.data?.size) return;
            const audio = event.data;
            const index = chunks.push(audio) - 1;
            if (window.indexedDB) {
              writes = writes.then(() => saveDraft(state, audio, index)).then(() => {
                state.savedAudio = true;
              }).catch(() => {});
            }
          },
          () => {interrupted = true;},
          async (recorder, mimeType) => {
            stream.getTracks().forEach(track => track.stop());
            state.stream = null;
            await writes;
            if (capture !== state) return;
            const recording = new Blob(chunks,{type:recorder.mimeType || chunks[0]?.type || mimeType});
            let saved = false;
            if (recording.size) {
              state.file = recording;
              state.stopReason = state.sendOnStop && !interrupted ? 'manual' : 'browser_interrupted';
              download.hidden = false;
              // Keep a single final Blob, replacing all the individually saved slices atomically.
              try {
                await saveFile();
                saved = true;
              } catch {}
            }
            record.textContent = 'Записать заново';
            record.disabled = false;
            message.textContent = interrupted || !state.sendOnStop
              ? recording.size ? 'Запись прервана. Можно отправить записанный фрагмент или начать заново.'
                : 'Запись прервана. Проверьте микрофон и повторите.'
              : recording.size ? saved ? 'Запись сохранена на устройстве.' : localFailure : 'Микрофон не записал звук.';
            send.disabled = !state.file?.size;
            file.disabled = false;
            consent.disabled = false;
            if (state.sendOnStop && recording.size && !interrupted && !state.suspended) send.click();
            if (interrupted || !state.sendOnStop || !recording.size || state.suspended) delete dialog.dataset.docked;
            state.sendOnStop = false;
          });
        if (!state.recorder) {
          message.textContent = 'Микрофон подключён, но устройство не смогло начать запись. Откройте CRM в Chrome или Safari либо выберите готовый аудиофайл.';
          return;
        }
        record.textContent = 'Остановить и отправить';
        message.textContent = 'Идёт запись';
        dock();
      } catch (error) {
        if (capture === state && !state.suspended) {
          settings.hidden = !(microphoneDenied(error)&&androidMicSettings());
          message.textContent = microphoneError(error,!settings.hidden);
        }
      } finally {
        record.disabled = false;
        if (state.recorder?.state !== 'recording') {
          stream?.getTracks().forEach(track => track.stop());
          state.stream = null;
          file.disabled = false;
          consent.disabled = false;
          send.disabled = !state.file?.size;
        }
      }
    });
    async function recordAndroid(restoring = false) {
      settings.hidden = true;
      record.disabled = file.disabled = consent.disabled = close.disabled = send.disabled = true;
      let recordingReady = false;
      const starting = !state.androidSession;
      try {
        if (state.androidSession) {
          if (restoring && typeof state.android.status === 'function') {
            const current = await state.android.status({session:state.androidSession}).catch(() => null);
            if (current?.active) {
              record.textContent = 'Остановить и отправить';
              message.textContent = 'Идёт запись' + (audioDuration(current.durationMs) ? ' · ' + audioDuration(current.durationMs) : '');
              if (!state.suspended) dock();
              watchRecording();
              return;
            }
          }
          if (recordingTimer) window.clearInterval(recordingTimer);
          message.textContent = 'Подготавливаем аудио…';
          const native = await state.android.stop({session:state.androidSession});
          const {path,durationMs,stopReason} = native;
          state.durationMs = durationMs; state.stopReason = stopReason;
          if (stopReason && !['manual','notification_stop'].includes(stopReason)) restoring = true;
          const response = await fetch(window.Capacitor.convertFileSrc(path));
          if (!response.ok) throw Error('Cannot read recording');
          const audio = await response.blob();
          if (!audio.size) throw Error('Empty recording');
          if (capture !== state || state.owner !== currentUser?.id) return;
          state.file = new Blob([audio],{type:'audio/mp4'});
          recordingReady = true;
          download.hidden = false;
          try {
            await saveFile();
            await discardAndroidRecording(state);
            await saveDraft(state);
            message.textContent = restoring && state.stopReason && !['manual','notification_stop'].includes(state.stopReason)
              ? (stopReasons[state.stopReason] || 'Запись прервана') + '. Фрагмент ' + (audioDuration(state.durationMs) || '') + ' сохранён. Проверьте его перед отправкой.'
              : 'Запись сохранена на устройстве.';
            if (restoring) delete dialog.dataset.docked;
          } catch { message.textContent = localFailure; }
        } else {
          message.textContent = 'Подключаем микрофон. Если появится запрос Android, разрешите доступ.';
          state.androidSession = crypto.randomUUID();
          state.consent = true;
          if (window.indexedDB) {
            try { await saveDraft(state); }
            catch { throw Object.assign(Error('local_audio_unavailable'),{code:'local_audio_unavailable'}); }
          }
          await state.android.start({session:state.androidSession});
          if (capture === state && state.androidSession) {
            record.textContent = 'Остановить и отправить';
            message.textContent = 'Идёт запись';
            if (!state.suspended) dock();
            watchRecording();
            return;
          }
        }
      } catch (error) {
        if (capture === state && !state.suspended) {
          delete dialog.dataset.docked;
          settings.hidden = error.code !== 'microphone_denied'||!androidMicSettings();
          message.textContent = error.code === 'local_audio_unavailable'
            ? 'Не удалось создать черновик на устройстве. Проверьте свободное место перед записью.'
            : error.code === 'recording_ended' || error.code === 'recording_empty'
            ? 'Android не вернул аудио этой записи.'
            : error.code === 'microphone_denied'
            ? 'Android не разрешил запись для «Ресанта CRM». Откройте разрешения приложения или выберите готовый аудиофайл.'
            : 'Android не смог записать звук. Завершите звонок или запись в другом приложении и повторите.';
        }
        if (starting || ['recording_ended','recording_empty'].includes(error.code)) {
          state.androidSession = null;
          if (!state.savedAudio) await removeDraft(state.owner,state.localId).catch(() => {});
        } else {
          record.textContent = 'Получить запись с Android';
        }
      } finally {
        record.disabled = close.disabled = false;
        if (recordingReady) send.disabled = false;
        if (!state.androidSession) {
          record.textContent = state.file?.size ? 'Записать заново' : 'Начать запись';
          file.disabled = consent.disabled = false;
          send.disabled = !state.file?.size;
        }
      }
      if (recordingReady && capture === state && !state.suspended && !restoring) {
        if (navigator.onLine === false && state.savedAudio) message.textContent =
          'Запись на устройстве. После подключения её можно отправить на расшифровку.';
        if (navigator.onLine !== false) send.click();
      }
    }
    file.addEventListener('change',() => {
      freshDraft();
      state.file = file.files[0];
      send.disabled = !state.file?.size;
      download.hidden = !state.file?.size;
      message.textContent = state.file ? 'Аудиофайл выбран.' : '';
    });
    record.dataset.ntStop='true';
    const close = button('Закрыть',() => {
      if (state.busy || state.recorder?.state === 'recording') return;
      if (state.file?.size && !state.sent && !state.savedAudio && !state.androidSession &&
          !confirm('Запись ещё не сохранена. Закрыть окно?')) return;
      dialog.close();
    });
    const send = button(context.attachOnly?'Сохранить аудио':'Отправить на расшифровку',() => operation(send,message,async () => {
      if (!state.file?.size || !consent.checked) {message.textContent = 'Выберите запись и подтвердите согласие участников.'; return;}
      if (state.file.size > 160 * 1024 * 1024) {message.textContent = 'Запись больше 160 МБ. Выберите файл меньшего размера.'; return;}
      const ext = state.file.name?.toLowerCase().split('.').pop();
      const mime = state.file.type.split(';')[0];
      const type = Object.values(audioTypes).includes(mime) ? mime : audioTypes[ext];
      if (!type) {message.textContent = 'Формат записи не поддерживается.'; return;}
      state.busy = true; file.disabled = true; record.disabled = true; close.disabled = true;
      try {
        const id = (state.id ||= context.id || state.localId);
        state.consent = true;
        try { await saveFile(); await saveDraft(state); } catch {}
        if (navigator.onLine === false) {
          message.textContent = state.savedAudio ? 'Запись на устройстве. Когда появится интернет, нажмите «Отправить на расшифровку».' : localFailure;
          return;
        }
        const starting = !context.id ? await api({...context,action:'create',id}) : null;
        state.visitId ||= starting?.row?.visit_id;
        try {
          if (!['queued','ready'].includes(starting?.row?.audio_state)) {
            const meta = await api({action:'start',id,type,size:state.file.size,permission:true,attach_only:!!context.attachOnly,
              duration_ms:state.durationMs,stop_reason:state.stopReason});
            const count = Math.ceil(state.file.size / meta.partSize);
            for (let index = 0; index < count; index++) {
              message.textContent = 'Загрузка · ' + (index + 1) + ' из ' + count;
              const offset = index * meta.partSize;
              await api({id,part:index},state.file.slice(offset,offset + meta.partSize));
            }
          }
          await api({action:'complete',id});
        } catch (error) {
          if (error.message !== 'already_submitted') throw error;
          await api({action:'complete',id});
        }
        state.sent = true;
        await discardAndroidRecording(state);
        await removeDraft(state.owner,state.localId).catch(() => {});
        dialog.close();
        if (context.visitForm) {
          if (state.visitId) {
            try {await api({action:'link_visit',id,visit_id:state.visitId});}
            catch { /* Available from the recording card if the link needs retry. */ }
          } else {
            visitLinks.set(context.visitForm,{id,client:context.client_id,owner:state.owner});
            const notice = document.getElementById('nt-' + context.visitForm + '-notice');
            notice.textContent = 'Запись сохранена. Сохраните визит, чтобы связать его с переговорами.';
          }
        } else if (page.classList.contains('active')) {
          tab = 'history'; selectedId = id; render();
        }
      } catch (error) {
        delete dialog.dataset.docked;
        message.textContent = (state.savedAudio ? 'Запись осталась на устройстве. ' : '') + errorText(error);
      } finally {
        state.busy = false; file.disabled = false; close.disabled = false;
        record.disabled = false;
      }
    }),true);
    send.disabled = true;
    consent.classList.add('nt-check');
    const agreement = node('label',undefined,'nt-agreement');
    agreement.append(consent,node('span','Участники согласились на запись и её разбор'));
    const primary=group(record,returnToVisit,settings);
    primary.hidden=!!context.attachOnly;
    primary.classList.add('nt-record-actions');
    const options=group(close,download,send);
    options.classList.add('nt-record-options');
    dialog.append(agreement,primary,field('Или выберите аудиофайл',file),message,options);
    dialog.show();
    if (!draft) message.textContent = 'Начните запись или выберите аудиофайл.';
    if (draft?.hasAudio) {
      record.disabled = file.disabled = true;
      localAudio(['chunks'],'readonly', table => table('chunks').getAll(draftRange(draft.owner,draft.id)))
        .then(rows => {
          if (capture !== state) return;
          if (!rows?.length) { message.textContent = 'Не удалось найти сохранённый аудиофайл.'; return; }
          const parts = rows.map(row => row.audio);
          state.file = new Blob(parts,{type:parts[0]?.type});
          state.persistedFile = state.file;
          download.hidden = send.disabled = !state.file.size;
          record.textContent = 'Записать заново';
          message.textContent = 'Запись восстановлена с этого устройства.';
        }).catch(() => { message.textContent = 'Не удалось открыть сохранённое аудио.'; })
        .finally(() => { record.disabled = file.disabled = false; });
    } else if (draft?.androidSession && state.android) {
      void recordAndroid(true);
    }
  }
  dialog.addEventListener('cancel',event => event.preventDefault());
  dialog.addEventListener('close',() => {
    const finished = capture;
    capture = null;
    delete dialog.dataset.docked;
    if (finished?.androidSession && !finished.file?.size && !finished.sent) {
      void finished.android.stop({session:finished.androidSession, reason:'session_closed'}).catch(() => {});
    }
    if (finished?.recorder?.state === 'recording') finished.recorder.stop();
    finished?.stream?.getTracks().forEach(track => track.stop());
  });
  window.addEventListener('pagehide',() => {
    if (!capture) return;
    capture.suspended = true;
    if (capture.recorder?.state === 'recording') capture.recorder.stop();
    capture.stream?.getTracks().forEach(track => track.stop());
  });
  window.addEventListener('pageshow',() => {
    if (capture) capture.suspended = false;
  });

  const visitContext = {
    quick:{client:'qv-client-id', title:'qv-title', address:'qv-addr'},
    visit:{client:'v-client', title:'v-client-search'},
  };
  function recordVisit(form) {
    const context = visitContext[form];
    if (!permitted() || !context) return;
    const id = document.getElementById(context.client).value;
    const name = document.getElementById(context.title);
    if (!/^[a-f0-9-]{36}$/i.test(id)) {
      const message = document.getElementById('nt-' + form + '-notice');
      message.textContent = 'Выберите торговую точку. Если клиента нет в CRM, откройте «Переговоры → Новый клиент».';
      return;
    }
    const prior = visitLinks.get(form);
    if (prior?.client === id && prior.owner === currentUser.id) {
      document.getElementById('nt-' + form + '-notice').textContent = 'Запись уже отправлена. Сохраните визит.';
      return;
    }
    const address = context.address ? document.getElementById(context.address).textContent : '';
    const request = {client_id:id, prospect_name:name.value || name.textContent, address,
      route_plan_id:form === 'quick' ? qvRoutePlanId : null, visitForm:form};
    if (capture || !window.indexedDB) { begin(request); return; }
    const owner = currentUser.id, lookup = ++visitDraftLookup;
    const current = () => permitted() && currentUser.id === owner && lookup === visitDraftLookup && !capture &&
      document.getElementById(context.client)?.value === id && (form !== 'quick' || qvRoutePlanId === request.route_plan_id);
    void getDrafts(owner).then(rows => {
      if (!current()) return;
      const matching = rows.filter(draft => (draft.hasAudio || draft.androidSession) && !draft.context?.attachOnly &&
        (request.route_plan_id ? draft.context?.route_plan_id === request.route_plan_id :
          !draft.context?.route_plan_id && draft.context?.client_id === id))
        .sort((a,b) => b.createdAt-a.createdAt);
      if (matching.length === 1) { begin(matching[0].context,matching[0]); return; }
      if (!matching.length) { begin(request); return; }
      dialog.replaceChildren(node('h3','Сохранённые записи этой торговой точки'));
      for (const draft of matching) dialog.append(button(stamp(draft.createdAt)+' · '+(audioDuration(draft.durationMs)||'Запись'),
        () => begin(draft.context,draft)));
      dialog.append(group(button('Закрыть',() => dialog.close()),button('Начать новую запись',() => begin(request),true)));
      dialog.show();
    }).catch(() => { if (current()) begin(request); });
  }
  window.addEventListener('resanta-negotiation-visit-saved',async ({detail}) => {
    const state=capture;
    if (state && state.context.visitForm===detail?.form && detail.visit?.id &&
        state.context.client_id===detail.visit.client_id && state.owner===currentUser?.id) {
      state.visitId=detail.visit.id;
      if (state.savedAudio || state.androidSession) void saveDraft(state).catch(() => {});
    }
    const draft = visitLinks.get(detail?.form);
    if (!draft || !detail.visit?.id || draft.client !== detail.visit.client_id || draft.owner !== currentUser?.id) return;
    try {
      await api({action:'link_visit',id:draft.id,visit_id:detail.visit.id});
      if (visitLinks.get(detail.form) === draft) visitLinks.delete(detail.form);
    } catch {
      // History retains the recording and offers manual attachment if the network was interrupted.
    }
  });
  window.addEventListener('resanta-negotiation-client-saved',async ({detail}) => {
    const draft = pendingClient;
    pendingClient = null;
    if (!draft || draft.owner !== currentUser?.id) return;
    try {await api({action:'link_client',id:draft.id,client_id:detail.id});}
    catch {alert('Карточка клиента сохранена. Привяжите её к записи в разделе «Переговоры».');}
  });
  new MutationObserver(() => {
    if (!document.getElementById('modal-add-client').classList.contains('open')) pendingClient = null;
  }).observe(document.getElementById('modal-add-client'), {attributes:true,attributeFilter:['class']});

  function sync() {
    const visible = permitted();
    for (const el of document.querySelectorAll('[data-nt-entry]')) el.hidden = !visible;
    const next = visible ? currentUser.id : null;
    if (next === userId) {
      if (!page.classList.contains('active')) releasePlayback();
      return;
    }
    userId = next; ++layout;
    clearTimeout(pollTimer);
    releasePlayback();
    visitLinks.clear(); pendingClient = null; selectedId = null; pointContext = null; people = []; historyFilter = {}; historyView = 'work'; reportFilter = {}; effectivenessFilter={}; effectivenessPage=0; effectivenessRecorded=false;
    const point = document.getElementById('nt-client-point');
    if (point) {point.hidden = true; point.replaceChildren();}
    page.replaceChildren();
    if (dialog.open) dialog.close();
  }
  new MutationObserver(sync).observe(document.getElementById('app'),{attributes:true,attributeFilter:['class','style','data-active-page']});
  new MutationObserver(sync).observe(document.getElementById('nav-sales'),{attributes:true,attributeFilter:['style','class']});
  function resetVisit(form) {
    visitLinks.delete(form);
    const notice = document.getElementById('nt-' + form + '-notice');
    if (notice) notice.textContent = '';
  }
  window.crmNegotiations = {open, openAction:openReview, recordVisit, beginCheckin, mountPoint, resetVisit};
  sync();
})();
