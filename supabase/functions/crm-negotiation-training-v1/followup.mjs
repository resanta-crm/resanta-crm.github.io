import {clean} from './coach.mjs';

const shape=`recap (подтверждённый итог беседы, допустима пустая строка), action (что именно сделать первым),
check (какой результат зафиксировать), phrase (пример короткой фразы или пусто),
client_line (индекс реальной реплики с ролью client либо null),
outlook (unknown | possible | agreed_next_step | declined), reason (на чём основан прогноз).`;
const stages=`possible означает, что клиент выразил конкретный интерес, но ничего не согласовал.
agreed_next_step означает явное согласие на следующий контакт или действие, а не продажу.
Без подтверждённой реплики клиента оставь прогноз unknown и recap пустым.`;

export const followupInstruction = `Подготовь менеджеру первое действие для следующего контакта по этой записи.
Для первого визита проверь, выяснены ли потребность и удобный следующий контакт. Для повторного сверяйся с контекстом этой торговой точки.
Используй только реплики и факты из карточки визита. Не придумывай заказ, цену, сроки, наличие, сумму или ответ клиента.
Участников можно называть только по переданной роли. Если роль unassigned, цитаты нельзя приписывать ни клиенту, ни менеджеру.
При отсутствии подтверждённого ответа клиента предложи конкретный вопрос, которым можно уточнить потребность или итог, и укажи unknown.
При прямом отказе уважай его и не предлагай повторный контакт без согласия.
Верни JSON с полями ${shape}
${stages}`;

export const reviewedFollowupInstruction = `Добавь к тому же JSON объект sales_followup с полями ${shape} ${stages}`;

const outlooks = new Set(['possible','agreed_next_step','declined']);

export function speakerCount(lines) {
  return new Set(lines.map(line=>line.speaker).filter(Boolean)).size;
}

export function followupDialogue(lines, managerSpeakers) {
  const known = new Set(managerSpeakers);
  const otherVoices=new Set(lines.map(line=>line.speaker).filter(speaker=>speaker&&!known.has(speaker)));
  return lines.map((line,index)=>({
    index, time:line.time, text:line.text,
    role:known.has(line.speaker)?'manager':known.size&&otherVoices.size===1&&otherVoices.has(line.speaker)?'client':'unassigned',
  }));
}

export function followupResult(value, dialogue) {
  const action = clean(value?.action,340);
  const check = clean(value?.check,240);
  if (!action || !check) return null;
  const line = Number.isInteger(value.client_line) ? dialogue[value.client_line] : null;
  const evidence = line?.role === 'client' ? {time:line.time,text:line.text} : null;
  const outlook = evidence && outlooks.has(value.outlook) ? value.outlook : 'unknown';
  return {
    action, check, recap:evidence?clean(value.recap,320):'', outlook, phrase:clean(value.phrase,240),
    reason:outlook==='unknown'?'Ответ или согласие клиента пока не подтверждены.':clean(value.reason,240),
    client_evidence:evidence,
  };
}
