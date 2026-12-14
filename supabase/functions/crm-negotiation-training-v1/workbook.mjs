import {clean} from './coach.mjs';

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
Если этап не слышен, нет уместной возможности, возражения не было или клиент отказался от контакта до этапа, оставь score=null.
Каждая оценка должна ссылаться на индекс реальной реплики менеджера. Для работы с возражением нужен также индекс реплики клиента.
Оцени только диалог с установленными ролями. Слова неизвестного голоса не доказывают ответ клиента.
Добавь к JSON объект workbook, в нём массив stages с полями id, score, line (индекс реплики менеджера или null),
client_line (индекс реплики клиента или null), reason (краткое основание) и practice (одно конкретное улучшение или пустая строка).`;

export function workbookGrade(value,dialogue) {
  const speakersKnown=dialogue.some(line=>line.role==='manager')&&dialogue.some(line=>line.role==='client');
  const responses=Array.isArray(value?.stages)?value.stages:[];
  const marked=stages.map(({id,name})=>{
    const item=responses.find(response=>response?.id===id);
    const line=Number.isInteger(item?.line)?dialogue[item.line]:null;
    const client=Number.isInteger(item?.client_line)?dialogue[item.client_line]:null;
    const reason=clean(item?.reason,240);
    const shown=speakersKnown&&Number.isInteger(item?.score)&&item.score>=1&&item.score<=5&&reason&&
      line?.role==='manager'&&(id!=='objections'||client?.role==='client');
    return {id,name,score:shown?item.score:null,reason:shown?reason:'',
      practice:shown?clean(item.practice,240):'',
      evidence:shown?{time:line.time,text:line.text}:null,
      client_evidence:shown&&client?.role==='client'?{time:client.time,text:client.text}:null};
  });
  const available=marked.filter(stage=>stage.score!==null);
  const overall=available.length>=3 ? Math.round(10*available.reduce((sum,stage)=>sum+stage.score,0)/available.length)/10 : null;
  return {version:1,stages:marked,scored:available.length,overall};
}
