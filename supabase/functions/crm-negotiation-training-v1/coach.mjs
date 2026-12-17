export const criteria = [
  'Установление контакта', 'Выявление потребности', 'Качество вопросов',
  'Знание продукта', 'Коммерческое предложение', 'Аргументация преимуществ',
  'Работа с возражениями', 'Дополнительные продажи', 'Управление инициативой',
  'Следующий шаг с клиентом',
];
export const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const scores = [2, 1, 0.5];

const coachingApproach = `Ты Лера, тренер торговых представителей. Покажи, что менеджер сделал хорошо, где мог поступить лучше и что ему сделать первым при следующем контакте. Пройди весь диалог по порядку. Используй подтверждённые роли, расшифровку с временем и только предоставленную историю этой торговой точки. Оценивай действия менеджера. Клиентские реплики служат контекстом. Реплика unknown не доказывает, кто именно говорил. По тексту описывай слова и действия, не утверждай интонацию, намерения, эмоции или перебивания без доказательств.

Выбери основной режим автоматически.
• deescalation — имеет приоритет при нехватке времени, резком ответе, повторном отказе или просьбе закончить. Найди слова клиента, ответ менеджера и проверь, что менеджер сделал дальше. Отметь такт, если он проявился. При давлении дай короткую фразу для спокойного завершения или переноса только с согласия клиента. При прямом отказе от дальнейших контактов предложи завершить беседу. Если клиент позже сам возвращается к товару, отметь это отдельным фактом с соблюдением хронологии.
• first_visit — первая встреча. Проверь представление, цель визита, удобство разговора и выяснение важного для клиента. Отметь только явно согласованный следующий контакт. Если карточки нет, сформулируй итог так, чтобы он пригодился после привязки. Если карточка есть, но история недоступна, не утверждай, что клиент новый.
• repeat_visit — повторный визит. Сверь разговор с предоставленным прошлым визитом и открытыми задачами этой точки. Покажи, что выполнил менеджер, что подтвердил клиент и что осталось открытым. Предложи один следующий шаг, связанный с реальной договорённостью или запросом. В отсутствие истории прямо укажи, чего не удалось сверить.

Вне deescalation следуй visit_context.base_mode. Отличай факт от предположения, интерес к товару от договорённости. Не выдумывай заказ, обещание, дату, цену или наличие. Если информации мало, назови конкретный пробел. Каждую важную оценку привязывай к реальной реплике и времени по её индексу.`;

const briefShape = `
Верни поле "visit_brief":{"manager_line":0,"client_line":1,"recap":"один подтверждённый факт о ходе разговора","open":"что осталось уточнить или согласовать, либо пустая строка","action":"конкретное первое действие менеджера на следующем контакте с учётом границ клиента","phrase":"короткий пример того, что менеджеру можно сказать"}. Индексы относятся к исходным репликам, manager_line относится к менеджеру, client_line к клиенту. Пример фразы — рекомендация, не цитата из расшифровки.`;

const briefOutput = '\nВерни JSON только с полем visit_brief.';
export const briefInstruction = coachingApproach + briefShape + briefOutput;

export const initialInstruction = coachingApproach + `
Верни JSON с ключами mode, boundary_line, summary, strength, criteria, cases, visit_brief. При deescalation в boundary_line укажи индекс реплики клиента, которая обозначила напряжение или границу. В остальных режимах верни null. В summary кратко опиши ход визита, что подтверждено и чего не удалось выяснить. В strength укажи одно наблюдаемое сильное действие менеджера в виде {"line":0,"observation":"что сделал хорошо и почему"} или null при недостатке данных.
criteria содержит ровно 10 пунктов {"score":2,"line":0,"reason":"основание"} в порядке: контакт, выявление потребности, качество вопросов, знание продукта, коммерческое предложение, преимущества, работа с возражениями, дополнительные продажи, инициатива, следующий шаг. 2 эффективно, 1 частично, 0 при подтверждённой упущенной возможности, null при недостатке данных или неприменимости. line ссылается на реплику менеджера. Сам отказ клиента не ошибка.
cases содержит от 0 до 3 разных ситуаций по значимости, по одной на эпизод. Для каждого элемента {"kind":"deescalation или sales","line":0,"context_line":1,"issue":"что менеджер мог сделать лучше","reason":"почему этот момент важен","question":"один практический вопрос менеджеру о его действии"}. line — реальная реакция менеджера, context_line — слова клиента или null, если ответ клиента отсутствует. При deescalation первым поставь существенный эпизод реакции на границу клиента. Если менеджер отреагировал уместно, отметь это и не придумывай упущение. Вопрос адресуй сотруднику, не покупателю. Упражнение не раскрывай сразу. Краткую подсказку к визиту заполни сразу, независимо от упражнений.` + briefShape;

export function findClientBoundary(segments, managerSpeakers) {
  const voices = new Set(managerSpeakers);
  const signals = segments.flatMap((line, index) => {
    if (!line.speaker || voices.has(line.speaker)) return [];
    const words = line.text.toLowerCase();
    const stop = /(?:^|\s)(?:не хочу (?:говорить|общаться|работать|сотрудничать)|больше не звоните|пожалуйста,? уйдите|отстаньте|уходите|иди(?:те)? (?:отсюда|на хуй|нахуй|нахер|нафиг|к ч[её]рту)|оставьте меня|давайте закончим)(?=$|[\s,.!?])/u;
    const busy = /(?:^|\s)(не )?(?:очень[- ]очень занят[аы]?|(?:очень|сейчас|правда|сильно) занят[аы]?|нет времени|мне некогда|не могу (?:сейчас )?(?:говорить|разговаривать|общаться))(?=$|[\s,.!?])/u;
    if (stop.test(words)) return [{index, strength: 2}];
    const match = busy.exec(words);
    return match && !match[1] ? [{index, strength: 1}] : [];
  });
  const strong = signals.find(signal => signal.strength === 2);
  const signal = strong ?? (signals.length >= 2 ? signals[1] : signals[0]);
  if (!signal) return null;
  const managerIndex = segments.findIndex((line, index) => index > signal.index && voices.has(line.speaker));
  return {clientIndex: signal.index, managerIndex, stop: !!strong, repeated: signals.length >= 2};
}

export function visitBrief(value, segments, managerSpeakers) {
  const voices = new Set(managerSpeakers);
  const input = value?.visit_brief;
  const managerLine = Number.isInteger(input?.manager_line) && voices.has(segments[input.manager_line]?.speaker)
    ? segments[input.manager_line] : null;
  const candidate = Number.isInteger(input?.client_line) ? segments[input.client_line] : null;
  const clientLine = candidate?.speaker && !voices.has(candidate.speaker) ? candidate : null;
  const boundary = findClientBoundary(segments, managerSpeakers);
  if (boundary) return {
    recap: boundary.stop ? 'Клиент прямо попросил закончить разговор или отказался продолжать.' :
      (boundary.repeated ? 'Клиент несколько раз сказал, что занят.' : 'Клиент сказал, что сейчас занят.'),
    open: boundary.stop ? '' : 'Когда клиенту будет удобно вернуться к разговору.',
    action: boundary.stop ? 'Признайте отказ и спокойно закончите разговор. Возвращайтесь к теме, только если клиент сам к ней вернётся.' :
      'Признайте, что клиент занят. Спросите, удобно ли говорить. Если нет, предложите перенести беседу только с его согласия.',
    phrase: boundary.stop ? 'Понял, спасибо за ваше время. Не буду вас задерживать.' :
      'Понял, не буду вас задерживать. Хотите, чтобы я вернулся к разговору в другое время?',
    manager_evidence: segments[boundary.managerIndex] ?? null,
    client_evidence: segments[boundary.clientIndex],
  };
  const recap = clean(input?.recap, 230);
  const action = clean(input?.action, 260);
  if (!managerLine || !recap || !action) return null;
  return {recap, action, open: clean(input.open, 200), phrase: clean(input.phrase, 240),
    manager_evidence: managerLine, client_evidence: clientLine};
}

export function initialReview(value, segments, managerSpeakers, makeId = () => crypto.randomUUID(), visitContext = {}) {
  const voices = new Set(managerSpeakers);
  const managerLine = index => Number.isInteger(index) && voices.has(segments[index]?.speaker) ? segments[index] : null;
  const clientLine = index => Number.isInteger(index) && segments[index]?.speaker && !voices.has(segments[index].speaker) ? segments[index] : null;
  const opinions = Array.isArray(value?.criteria) ? value.criteria : [];
  const marked = criteria.map((name, index) => {
    const item = opinions[index];
    const segment = managerLine(item?.line);
    const score = segment && [0, 1, 2].includes(item.score) ? item.score : null;
    return {name, score, evidence: score === null ? null : segment, reason: score === null ? '' : clean(item?.reason, 280)};
  });
  const seenQuestions = new Set();
  const seenEpisodes = new Set();
  const candidates = Array.isArray(value?.cases) ? value.cases.slice(0, 3) : [];
  const boundary = findClientBoundary(segments, managerSpeakers);
  const strongLine = managerLine(value?.strength?.line);
  const observation = clean(value?.strength?.observation, 280);
  if (boundary && boundary.managerIndex !== -1) {
    const existing = candidates.findIndex(item => item?.kind === 'deescalation' &&
      item.context_line === boundary.clientIndex && managerLine(item.line) &&
      clean(item.question, 420) && clean(item.issue, 260));
    if (existing !== -1) candidates.unshift(...candidates.splice(existing, 1));
    else if (value?.mode !== 'deescalation' || strongLine !== segments[boundary.managerIndex] || !observation) candidates.unshift({
      line: boundary.managerIndex, context_line: boundary.clientIndex, kind: 'deescalation',
      issue: 'Реакция менеджера на сигнал клиента, что тот хочет отложить или завершить разговор.',
      question: 'Что вы могли бы сказать в этот момент, чтобы спокойно отреагировать и не заставлять клиента продолжать разговор?',
    });
  } else if (value?.mode === 'deescalation') {
    const index = candidates.findIndex(item => item?.kind === 'deescalation' && clientLine(item.context_line) && managerLine(item.line));
    if (index > 0) candidates.unshift(...candidates.splice(index, 1));
  }
  const cases = candidates.flatMap(item => {
    const evidence = managerLine(item?.line);
    const question = clean(item?.question, 420);
    const issue = clean(item?.issue, 260);
    const clientContext = clientLine(item?.context_line);
    const episode = item?.line + ':' + (clientContext ? item.context_line : '');
    if (!evidence || !question || !issue || seenQuestions.has(question) || seenEpisodes.has(episode)) return [];
    seenQuestions.add(question);
    seenEpisodes.add(episode);
    return [{id: makeId(), evidence, client_context: clientContext,
      issue, question, reason: clean(item?.reason, 320), kind: item?.kind === 'deescalation' ? 'deescalation' : 'sales',
      attempts: [], feedback: '', score: null, plan: null}];
  }).slice(0, 3);
  const applicable = marked.filter(item => item.score !== null);
  const mode = boundary || (value?.mode === 'deescalation' && (clientLine(value.boundary_line) ||
    cases.some(item => item.kind === 'deescalation' && item.client_context))) ? 'deescalation' :
    (visitContext.base_mode === 'repeat_visit' ? 'repeat_visit' : 'first_visit');
  const brief = visitBrief(value, segments, managerSpeakers);
  const summary = clean(value?.summary, 500);
  if (!summary && !applicable.length && !cases.length && !brief) throw Error('invalid_analysis');
  return {
    mode,
    summary,
    strength: strongLine && observation ? {observation, evidence: strongLine} : null,
    criteria: marked,
    quality: applicable.length ? Math.round(100 * applicable.reduce((sum, x) => sum + x.score, 0) / (2 * applicable.length)) : null,
    cases,
    visit_brief: brief ?? {
      recap: 'По расшифровке не хватает подтверждённых деталей для конкретной подсказки.',
      open: '', action: 'Проверьте реплики и итог визита перед следующим контактом.', phrase: '',
      manager_evidence: null, client_evidence: null,
    },
  };
}

export const isReportedGap = answer =>
  /^(?:не (?:выявил[аи]?|уточнил[аи]?|выяснил[аи]?|узнал[аи]?|спросил[аи]?)|не знаю)[.!\s]*$/iu.test(answer.trim());

const isProposedAction = answer =>
  /^(?:я\s+)?(?:задам|спрошу|уточню|проверю|выясню|позвоню|свяжусь|предложу|обсужу|договорюсь)(?=[\s,.!]|$)/iu.test(answer.trim());

export function applyAnswer(situation, answer, value) {
  if (situation.score !== null || situation.attempts.length >= scores.length) throw Error('case_completed');
  let verdict = value?.verdict;
  if (isReportedGap(answer) || (verdict === 'clarification' && isProposedAction(answer))) verdict = 'improve';
  const feedback = clean(value?.feedback, 600);
  const followup = clean(value?.followup, 420);
  if (!feedback || !['clarification', 'improve', 'accept'].includes(verdict)) throw Error('invalid_analysis');
  const lastReply = {text: answer, status: verdict};
  if (verdict === 'clarification') return {...situation, feedback, followup, last_reply: lastReply};

  const attempts = [...situation.attempts, answer];
  const finalAttempt = attempts.length === scores.length;
  const plan = {
    action: clean(value.action, 420),
    result: clean(value.result, 350),
    check: clean(value.check, 350),
    source: verdict === 'accept' ? 'manager' : 'ai',
  };
  const hasPlan = plan.action && plan.result && plan.check;
  if (!finalAttempt && (verdict !== 'accept' || !hasPlan)) {
    return {...situation, attempts, feedback, followup, last_reply: {...lastReply, status:'improve'}};
  }
  if (!hasPlan) {
    if (situation.kind === 'deescalation' && verdict !== 'accept') {
      plan.action ||= 'Признайте слова клиента, поблагодарите за время и спокойно закончите беседу. Продолжайте только с его согласия.';
      plan.result ||= 'Клиент смог завершить разговор или сам согласился продолжить позже.';
      plan.check ||= 'В CRM отмечено, что разговор завершён или клиент разрешил повторный контакт.';
    }
    const question = clean(followup || situation.followup || situation.question, 240);
    const issue = clean(situation.issue, 190);
    plan.action ||= verdict === 'accept' ? clean(answer, 420)
      : 'На следующем контакте уточнить детали по вопросу «' + question + '» и договориться о дальнейшем шаге.';
    plan.result ||= 'Получен ответ клиента по ситуации «' + issue + '» и согласован следующий контакт.';
    plan.check ||= 'В карточке клиента записаны его ответ и дата согласованного контакта.';
  }
  return {
    ...situation, attempts, feedback, followup: '', last_reply: lastReply,
    score: verdict === 'accept' ? scores[attempts.length - 1] : 0,
    plan,
  };
}

export function report(rows, tasks) {
  const grouped = new Map();
  for (const row of rows) {
    const entry = grouped.get(row.owner_id) ?? {
      id: row.owner_id, name: row.manager_name, reviewed: 0, waiting: 0, waiting_records: 0, to_assign: 0, completed: 0, points: 0,
      quality_count: 0, quality_sum: 0, first: 0, second: 0, third: 0, assisted: 0, tasks: 0, done: 0,
      recordings: 0, audio_pending: 0, ready_to_review: 0, queue: [],
      workbook_count: 0, workbook_sum: 0, workbook_inferred: 0, workbook_partial:0, workbook_steps: {},
    };
    if (row.audio_state && row.audio_state!=='draft') entry.recordings++;
    if (['uploading','queued','error'].includes(row.audio_state)) entry.audio_pending++;
    if (row.audio_state==='ready' && (!row.review || row.review.summary_only)) {
      entry.ready_to_review++;
      if (entry.queue.length<5) entry.queue.push({id:row.id,name:row.prospect_name,created_at:row.created_at});
    }
    const workbook=row.workbook_assessment ?? row.review?.workbook;
    if (Number.isFinite(workbook?.overall)) {
      entry.workbook_count++;
      entry.workbook_sum+=workbook.overall;
      if (workbook.role_source==='inferred') entry.workbook_inferred++;
      if (workbook.scored<5) entry.workbook_partial++;
    }
    for (const step of workbook?.stages || []) {
      if (!Number.isFinite(step.score)) continue;
      const total=entry.workbook_steps[step.id] ?? {name:step.name,count:0,points:0};
      total.count++;
      total.points+=step.score;
      entry.workbook_steps[step.id]=total;
    }
    if (row.review && !row.review.summary_only) {
      entry.reviewed++;
      if (row.review.cases.some(item => item.score === null)) entry.waiting_records++;
      if (Number.isFinite(row.review.quality)) {
        entry.quality_count++;
        entry.quality_sum += row.review.quality;
      }
      for (const item of row.review.cases) {
        if (item.score === null) {
          entry.waiting++;
        } else {
          entry.completed++;
          entry.points += item.score;
          entry[{2: 'first', 1: 'second', 0.5: 'third', 0: 'assisted'}[item.score]]++;
        }
        if (item.plan && !item.task_id) entry.to_assign++;
        if (item.task_id) {
          entry.tasks++;
          if (tasks.get(item.task_id)?.done === true) entry.done++;
        }
      }
    }
    grouped.set(row.owner_id, entry);
  }
  return [...grouped.values()].map(entry => {
    const rate = entry.completed ? 100 * entry.points / (2 * entry.completed) : null;
    const independence = rate === null ? null : Math.round(rate * 10) / 10;
    const category = entry.completed < 10 ? 'Недостаточно данных' : rate >= 80 ? 'Лидер' : rate >= 50 ? 'Средний уровень' : 'Нужна поддержка';
    const workbook_mean=entry.workbook_count?Math.round(10*entry.workbook_sum/entry.workbook_count)/10:null;
    const workbook_steps=Object.values(entry.workbook_steps).map(stage=>({
      name:stage.name,count:stage.count,mean:Math.round(10*stage.points/stage.count)/10,
    })).sort((a,b)=>a.mean-b.mean||b.count-a.count);
    return {...entry, independence, category, workbook_mean,workbook_steps,
      quality: entry.quality_count ? Math.round(entry.quality_sum / entry.quality_count) : null};
  }).sort((a, b) => b.ready_to_review - a.ready_to_review || b.waiting_records - a.waiting_records ||
    b.to_assign - a.to_assign || a.name.localeCompare(b.name, 'ru'));
}
