import {clean} from './coach.mjs';
import {followupDialogue} from './followup.mjs';

// Рабочая тетрадь «Искусство переговоров», Ресанта, январь 2019.
// Подготовка вынесена в тетради в этап 0 и не оценивается по аудио беседы.
const stages=[
  {id:'contact',name:'Установление контакта',criteria:'Приветствие, представление, общая история при повторной встрече, цель визита и готовность клиента к разговору.'},
  {id:'needs',name:'Выявление потребностей',criteria:'Открытые и уточняющие вопросы, активное слушание, уточнение запроса, проверка понимания и управление ходом беседы.'},
  {id:'proposal',name:'Аргументация предложения',criteria:'Связь предложения с потребностью. Менеджер объясняет, какую пользу свойства товара или условия дают именно этому клиенту.'},
  {id:'objections',name:'Работа с сомнениями и возражениями',criteria:'Замечает сомнение клиента, спокойно уточняет причину и отвечает по сути, объясняя пользу или условия без давления.'},
  {id:'close',name:'Завершение контакта',criteria:'Проверяет готовность к сделке, подводит итог, согласует следующий шаг, ответственного и срок там, где это уместно, корректно прощается.'},
];

export const workbookInstruction=`
Оцени работу менеджера по пяти этапам рабочей тетради «Искусство переговоров» компании Ресанта.
${stages.map(stage=>stage.id+' — '+stage.name+'. '+stage.criteria).join('\n')}
Шкала 1–5. 1 — подтверждённая существенная ошибка при уместной возможности; 2 — попытка с существенным пробелом;
3 — базовый приём выполнен; 4 — приём выполнен уверенно с небольшим пробелом; 5 — этап выполнен полно и уместно.
Оцени действия, которые слышны на записи. Не оценивай подготовку за пределами разговора, личность менеджера или наличие продажи.
Оцени каждый этап, где есть наблюдаемая возможность и проверяемые слова менеджера. Если менеджер упустил явную возможность (например, сразу предлагает товар, не выяснив потребность, или заканчивает беседу без согласования уместного следующего шага), выставь низкую оценку с основанием. Если этап не слышен, нет уместной возможности, возражения не было или клиент отказался от контакта до этапа, оставь score=null и объясни причину. Не снижай оценку за отсутствующую запись.
Каждая оценка должна ссылаться на индекс реальной реплики менеджера. Для работы с возражением нужен также индекс реплики клиента.
Оцени подтверждённые реплики менеджера, даже если на записи несколько других голосов. Для контакта, потребностей, аргументации и завершения достаточно слов самого менеджера при наличии основания. Для возражений нужны слова клиента с установленной ролью. Слова неизвестного голоса не доказывают ответ клиента.
Добавь к JSON объект workbook, в нём массив stages с полями id, score, line (индекс реплики менеджера или null),
client_line (индекс реплики клиента или null), reason (краткое основание) и practice (одно конкретное улучшение или пустая строка).`;

export const inferWorkbookRoles = `Для автоматической предварительной оценки, если голос менеджера не подтверждён, определи его по содержанию: кто представляет поставщика, задаёт вопросы о продаже, предлагает ассортимент и условия. В расшифровке у каждой реплики есть speaker и index. В объекте workbook верни manager_voices — массив объектов {speaker,line,reason}, где line — индекс реальной реплики этого голоса, подтверждающей роль продавца, reason — краткое обоснование. Если роль определить нельзя, массив пуст. Не называй каждого участника менеджером. Используй выбранные голоса для оценки в workbook. Если несопоставленные голоса могут принадлежать разным людям, не приписывай им подтверждённый ответ клиента. Все выводы с автоматически определёнными ролями предварительные. Для остальных полей JSON придерживайся исходных подтверждённых ролей.`;

export function workbookGrade(value,dialogue,roleSource='confirmed',managerSpeakers=[]) {
  const managerKnown=dialogue.some(line=>line.role==='manager');
  const responses=Array.isArray(value?.stages)?value.stages:[];
  const marked=stages.map(({id,name})=>{
    const item=responses.find(response=>response?.id===id);
    const line=Number.isInteger(item?.line)?dialogue[item.line]:null;
    const client=Number.isInteger(item?.client_line)?dialogue[item.client_line]:null;
    const reason=clean(item?.reason,240);
    const shown=managerKnown&&Number.isInteger(item?.score)&&item.score>=1&&item.score<=5&&reason&&
      line?.role==='manager'&&(id!=='objections'||client?.role==='client');
    return {id,name,score:shown?item.score:null,reason:shown?reason:item?.score===null?reason:'',
      practice:shown?clean(item.practice,240):'',
      evidence:shown?{time:line.time,text:line.text}:null,
      client_evidence:shown&&client?.role==='client'?{time:client.time,text:client.text}:null};
  });
  const available=marked.filter(stage=>stage.score!==null);
  const overall=available.length ? Math.round(10*available.reduce((sum,stage)=>sum+stage.score,0)/available.length)/10 : null;
  return {version:2,stages:marked,scored:available.length,overall,role_source:roleSource,manager_speakers:managerSpeakers};
}

// Inferred roles are used only for the provisional workbook, never for a confirmed customer outcome.
export function workbookFromResponse(value,lines,confirmedSpeakers=[]) {
  const known=[...new Set(confirmedSpeakers)].filter(speaker=>lines.some(line=>line.speaker===speaker));
  if (known.length) return workbookGrade(value,followupDialogue(lines,known),'confirmed',known);
  const proposed=Array.isArray(value?.manager_voices)?value.manager_voices:[];
  const speakers=[...new Set(proposed.filter(item=>
    typeof item?.speaker==='string' && Number.isInteger(item.line) &&
    lines[item.line]?.speaker===item.speaker && clean(item.reason,240) && clean(lines[item.line].text,240)
  ).map(item=>item.speaker))];
  const inferred=speakers.length<=2?speakers:[];
  return workbookGrade(value,followupDialogue(lines,inferred),inferred.length?'inferred':'unknown',inferred);
}
