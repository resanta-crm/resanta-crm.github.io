import {norm} from './permissions.mjs';

const CITIES=[
 ['vitebsk','Витебск','витебск',55.19,30.20],
 ['orsha','Орша','орш',54.51,30.42],
 ['polotsk','Полоцк','полоцк',55.49,28.77],
 ['novopolotsk','Новополоцк','новополоцк',55.53,28.60],
 ['minsk','Минск','минск',53.90,27.56],
 ['mogilev','Могилёв','могилев',53.90,30.33],
 ['gomel','Гомель','гомел',52.43,30.98],
 ['grodno','Гродно','гродно',53.68,23.83],
 ['brest','Брест','брест',52.10,23.69],
 ['bobruisk','Бобруйск','бобруйск',53.14,29.22],
 ['mozyr','Мозырь','мозыр',52.05,29.25],
 ['lepel','Лепель','лепел',54.88,28.70],
 ['braslav','Браслав','браслав',55.64,27.04],
 ['glubokoe','Глубокое','глубок',55.14,27.69],
 ['postavy','Поставы','постав',55.12,26.83],
 ['moscow','Москва','москв',55.76,37.62]
];
const WEATHER=/(?:^|[^\p{L}])погод[а-я]*(?:$|[^\p{L}])|какая\s+температура\s+(?:на улице|за окном)/iu;
const FOLLOWUP=/^(?:а\s+)?(?:(?:сегодня|завтра|послезавтра)(?:\s+в\s+[\p{L}-]+)?|в\s+[\p{L}-]+(?:\s+(?:сегодня|завтра|послезавтра))?)[?!.\s]*$/iu;
const DAY=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'});
const HOUR=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Minsk',hour:'2-digit',minute:'2-digit'});
const tempFormat=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0});
const CACHE='crm_lera_weather_cache_v1';
const THREE_HOURS=3*60*60*1000;

export function weatherRequest(question,memory,region){
 const q=norm(question).replace(/^лера[,!.\s]+/u,'');
 const followup=memory?.domain==='weather'&&FOLLOWUP.test(q);
 if(!WEATHER.test(q)&&!followup)return null;
 if(/вчера|на\s+недел|последн[а-я]+\s+дн|(?:^|[^\d])\d{1,2}[./]\d{1,2}/iu.test(q)){
  return {question:'Могу дать прогноз на сегодня, завтра или послезавтра. Какой день посмотреть?'};
 }
 const names=CITIES.filter(([, ,stem])=>new RegExp('(?:^|[^\\p{L}])'+stem+'[а-яь]*(?=$|[^\\p{L}])','iu').test(q));
 const mentionsPlace=/(?:^|\s)в\s+[\p{L}-]+/iu.test(q.replace(/в\s+(?:течение|обед|полдень|городе)(?=$|[\s,.!?])/iu,''))
  || /^(?:(?:какая|посмотри)\s+)?погода\s+(?!(?:в|сегодня|завтра|послезавтра|на|будет|сейчас|за|утром|вечером|дн[её]м)(?:$|[?!.\s]))[\p{L}-]+/iu.test(q);
 if(names.length>1||(!names.length&&mentionsPlace))return {question:'Уточни один город для прогноза. Например, Витебск, Орша, Полоцк или Минск.'};
 const city=names[0]||(followup?CITIES.find(([key])=>key===memory.weather_city):null)
  ||(norm(region).includes('витебск')?CITIES[0]:null);
 if(!city)return {question:'В каком городе посмотреть погоду?'};
 const offset=q.includes('послезавтра')?2:q.includes('завтра')?1:0;
 return {city,offset};
}

function normalizeForecast(data){
 return (data?.properties?.timeseries||[]).slice(0,100).map(row=>{
  const d=row?.data;
  const time=Date.parse(row?.time);
  const temperature=d?.instant?.details?.air_temperature;
  const wind=d?.instant?.details?.wind_speed;
  const symbol=String(d?.next_1_hours?.summary?.symbol_code||d?.next_6_hours?.summary?.symbol_code||'');
  return [time,temperature,wind,symbol];
 }).filter(([time,temperature,wind])=>Number.isFinite(time)&&Number.isFinite(temperature)&&Number.isFinite(wind));
}

async function fromMetNorway([, , ,lat,lon],fetcher){
 const url='https://api.met.no/weatherapi/locationforecast/2.0/compact?lat='+lat+'&lon='+lon;
 const response=await fetcher(url,{
  headers:{'User-Agent':'ResantaCRM/1.0 (https://resanta-crm.by/)','Accept':'application/json'},
  signal:AbortSignal.timeout(6000)
 });
 if(!response.ok)throw Error('weather_unavailable');
 const points=normalizeForecast(await response.json());
 if(!points.length)throw Error('weather_empty');
 const expires=Date.parse(response.headers.get('Expires')||'');
 return {points,expires};
}

async function forecastFor(svc,city,now,fetcher){
 const cityKey=city[0],nowIso=new Date(now).toISOString();
 const cached=await svc.from(CACHE).select('forecast,fresh_until').eq('city_key',cityKey).maybeSingle();
 if(cached.error)throw Error('weather_cache_unavailable');
 if(Date.parse(cached.data?.fresh_until)>now)return cached.data.forecast.points;
 const lease={forecast:{},fetched_at:nowIso,fresh_until:new Date(now+60000).toISOString()};
 const claim=cached.data
  ?await svc.from(CACHE).update(lease).eq('city_key',cityKey).lte('fresh_until',nowIso).select('city_key').maybeSingle()
  :await svc.from(CACHE).upsert({city_key:cityKey,...lease},{onConflict:'city_key',ignoreDuplicates:true}).select('city_key').maybeSingle();
 if(claim.error||!claim.data)return null;
 const forecast=await fromMetNorway(city,fetcher);
 const freshUntil=Math.max(now+THREE_HOURS,forecast.expires||0);
 await svc.from(CACHE).update({
  forecast:{points:forecast.points},fetched_at:nowIso,fresh_until:new Date(freshUntil).toISOString()
 }).eq('city_key',cityKey).eq('fetched_at',nowIso);
 return forecast.points;
}

function condition(symbol){
 if(symbol.includes('thunder'))return 'гроза';
 if(symbol.includes('sleet'))return 'мокрый снег';
 if(symbol.includes('snow'))return 'снег';
 if(symbol.includes('rain'))return 'дождь';
 if(symbol.includes('fog'))return 'туман';
 if(symbol.startsWith('partlycloudy'))return 'переменная облачность';
 if(symbol.startsWith('cloudy'))return 'облачно';
 if(symbol.startsWith('fair'))return 'малооблачно';
 if(symbol.startsWith('clearsky'))return 'ясно';
 return '';
}

export function describeWeather(points,city,offset,now){
 if(!offset){
  const point=points.find(row=>row[0]>=now-30*60000);
  if(!point)return null;
  const skies=condition(point[3]);
  return city+', прогноз на '+HOUR.format(new Date(point[0]))+' по местному времени. '+tempFormat.format(point[1])+' °C'+(skies?', '+skies:'')+', ветер '+tempFormat.format(point[2])+' м/с. Данные MET Norway.';
 }
 const localDay=DAY.format(new Date(now+offset*86400000));
 const reports=points.filter(row=>DAY.format(new Date(row[0]))===localDay);
 if(!reports.length)return null;
 const temperatures=reports.map(row=>row[1]);
 const rain=reports.some(row=>/(rain|sleet|snow|thunder)/u.test(row[3]));
 const when=offset===1?'завтра':'послезавтра';
 return city+', '+when+' по прогнозу от '+tempFormat.format(Math.min(...temperatures))+' до '+tempFormat.format(Math.max(...temperatures))+' °C'+(rain?', возможны осадки':'')+'. Данные MET Norway.';
}

export async function weatherReply(svc,request,{now=Date.now(),fetcher=fetch}={}){
 if(request.question)return {answer:request.question,answer_verified:false,memory:{domain:'weather'}};
 const {city,offset}=request;
 const memory={domain:'weather',weather_city:city[0]};
 let points;
 try{points=await forecastFor(svc,city,now,fetcher);}catch{points=null;}
 const answer=Array.isArray(points)?describeWeather(points,city[1],offset,now):null;
 if(!answer)return {answer:'Сейчас не удалось получить актуальный прогноз для города '+city[1]+'.',answer_verified:false,memory};
 return {answer,answer_verified:true,memory,answer_source:'met_norway_locationforecast',
  detail:'Прогноз MET Norway, Locationforecast 2.0. Температура округлена, обозначения погоды переведены. CC BY 4.0: https://creativecommons.org/licenses/by/4.0/'};
}
