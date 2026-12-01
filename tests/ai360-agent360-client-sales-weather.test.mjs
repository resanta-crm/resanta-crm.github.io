import test from 'node:test';
import assert from 'node:assert/strict';
import {weatherRequest,weatherReply} from '../supabase/functions/crm-ai360-agent-v1/weather.mjs';
import {clientSalesRequest,readClientSales} from '../supabase/functions/crm-ai360-agent-v1/client-sales.mjs';
import {agentPrincipal,AGENT360_OWNER_ID} from '../supabase/functions/crm-ai360-agent-v1/contract.mjs';
import {STAFF_USERS} from '../supabase/functions/crm-ai360-agent-v1/permissions.mjs';

const today='2026-12-01';
const now=Date.parse('2026-12-01T10:20:00Z');

test('weather picks the CRM city, honors a named city, and clarifies unknown places',()=>{
 assert.equal(weatherRequest('Лера, какая погода?',{},'Витебск').city[0],'vitebsk');
 const orsha=weatherRequest('Какая завтра погода в Орше?',{},'Витебск');
 assert.equal(orsha.city[0],'orsha');
 assert.equal(orsha.offset,1);
 const followup=weatherRequest('А послезавтра?',{domain:'weather',weather_city:'orsha'},'Витебск');
 assert.equal(followup.city[0],'orsha');
 assert.equal(followup.offset,2);
 assert.ok(weatherRequest('Какая погода в Берлине?',{},'Витебск').question);
 assert.ok(weatherRequest('Какая погода?',{},'Все филиалы').question);
 assert.equal(weatherRequest('Какие продажи?',{},'Витебск'),null);
});

test('one live forecast is cached across repeated questions with the source in the answer',async()=>{
 let cache=null,calls=0;
 const svc={from(table){
  assert.equal(table,'crm_lera_weather_cache_v1');
  let update;
  const query={select:()=>query,eq:()=>query,lte:()=>query,
   maybeSingle:async()=>({data:cache}),
   upsert(row){cache=row;return query;},
   update(row){update=row;return query;},
   then(resolve){cache={...cache,...update};resolve({error:null});}
  };
  return query;
 }};
 const data={properties:{timeseries:[{
  time:'2026-12-01T11:00:00Z',
  data:{instant:{details:{air_temperature:2.5,wind_speed:3.2}},
   next_1_hours:{summary:{symbol_code:'partlycloudy_day'}}}
 }]}};
 const opts={now,fetcher:async(url,request)=>{
  assert.match(url,/https:\/\/api\.met\.no\/weatherapi\/locationforecast\/2\.0\/compact\?lat=55\.19&lon=30\.2/);
  assert.match(request.headers['User-Agent'],/ResantaCRM/);
  calls++;
  return new Response(JSON.stringify(data));
 }};
 const r=weatherRequest('Какая погода в Витебске?',{},'');
 const answer=await weatherReply(svc,r,opts);
 assert.match(answer.answer,/14:00.*3 °C.*мет|14:00.*3 °C.*MET Norway/u);
 assert.equal(answer.answer_verified,true);
 assert.equal(answer.memory.weather_city,'vitebsk');
 assert.equal((await weatherReply(svc,r,opts)).answer,answer.answer);
 assert.equal(calls,1);
});

const profileFor=name=>{
 const [id,profile]=Object.entries(STAFF_USERS).find(([,x])=>x.name===name);
 return {id,...profile};
};
const owner={id:AGENT360_OWNER_ID,name:'Александр Паюшин',role:'boss',region:'Витебск'};
const row=(client_name,manager_name,current_revenue)=>({client_name,manager_name,current_revenue});
function sales(profile,items){
 const calls=[];
 const caller={rpc:async(name,args)=>{
  calls.push({name,args});
  return {data:{version:'sales.client.periods.1',items}};
 }};
 const svc={from(){
  const q={select:()=>q,eq:()=>q,limit:async()=>({data:[{name:'Руднев'},{name:'Шкуран'}]})};
  return q;
 }};
 const principal=agentPrincipal(profile.id,profile);
 return {calls,ask:(question,memory={})=>readClientSales({caller,svc,principal,profile,request:clientSalesRequest(question,memory,today)})};
}

test('the highest-turnover client uses the same period and manager as the Sales CRM report',async()=>{
 const h=sales(owner,[row('Первый ИП','Руднев',1740.22),row('Второй ООО','Руднев',300)]);
 const a=await h.ask('Лера, какой клиент лучше всего продаёт у менеджера Руднева?');
 assert.equal(h.calls[0].name,'crm_sales_client_periods_v1');
 assert.equal(h.calls[0].args.p_manager,'Руднев');
 assert.equal(h.calls[0].args.p_from,'2026-11-01');
 assert.equal(h.calls[0].args.p_to,'2026-11-30');
 assert.match(a.answer,/Первый ИП.*1[\s\u00a0]740,22 BYN/u);
 assert.equal(a.answer_verified,true);
 assert.equal(a.memory.manager,'Руднев');
 await h.ask('А за октябрь?',a.memory);
 assert.equal(h.calls[1].args.p_from,'2026-10-01');
 assert.equal(h.calls[1].args.p_manager,'Руднев');
});

test('named client lookup distinguishes the customer from the manager',async()=>{
 const h=sales(owner,[row('Паюшина ИП','Шкуран',85.25),row('Паюшин ИП','Шкуран',100)]);
 const a=await h.ask('Лера, сколько продали ИП Паюшина у менеджера Шкурана за ноябрь 2026?');
 assert.equal(h.calls[0].args.p_manager,'Шкуран');
 assert.equal(h.calls[0].args.p_search,'паюшин');
 assert.equal(a.answer_verified,true);
 assert.match(a.answer,/Паюшина ИП.*85,25 BYN/u);
});

test('field permissions reject a foreign roster, and an unavailable amount never becomes zero',async()=>{
 const h=sales(profileFor('Руднев'),[row('Тестовый клиент','Руднев',null)]);
 const rejected=await h.ask('Какой клиент больше всего купил у менеджера Шкурана?');
 assert.equal(rejected.answer_verified,false);
 assert.equal(h.calls.length,0);
 const missing=await h.ask('Кто из клиентов купил больше всего за 2026-12?');
 assert.equal(h.calls[0].args.p_manager,'Руднев');
 assert.equal(h.calls[0].args.p_to,'2026-12-01');
 assert.equal(missing.answer_verified,false);
 assert.doesNotMatch(missing.answer,/0,00 BYN/);
});

test('unsupported period and unrelated commands are kept out of the client ranking RPC',()=>{
 assert.equal(clientSalesRequest('Поставь Шкурану задачу проверить топ клиентов по продажам',{},today),null);
 assert.equal(clientSalesRequest('Сколько штук продали ИП Паюшина за ноябрь?',{},today),null);
 assert.equal(clientSalesRequest('Лучший клиент Шкурана по обороту за квартал',{},today).date,null);
});
