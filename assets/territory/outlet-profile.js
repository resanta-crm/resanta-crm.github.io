/* Trade channels and product vocabulary from the CRM brief and the 1C price catalogue. */
(function(host){
'use strict'
const groups=[
 ['Электроинструмент','Вихрь, Ресанта','дрели, шуруповёрты, перфораторы и оснастка',/электроинструмент|электраінструмент|бензоинструмент|power.tools?|шуруповерт|гайковерт|перфоратор|электродрел|электролобзик|болгарк|шлифмашин|краскопульт|штроборез|компрессор|бетономешалк/],
 ['Ручной инструмент','Вихрь','наборы ключей, отвёртки и измерительный инструмент',/(?:ручн\S*|слесарн\S*|столярн\S*|измерительн\S*)\s+инструмент|инструмент|інструмент|hand.tools?|набор\S* ключ|отвертк|стамеск|плоскогубц|струбцин/],
 ['Строительные материалы','Вихрь, Ресанта','стройинструмент и оснастка для отделочных работ',/строймат|строймаркет|стройбаз|стройтовар|строймагазин|стройдвор|строительн\S* (?:материал|магазин|товар|рынок|инструмент)|буд(?:аўніч|матэрыял)|building.material|builders.merchant|do.it.yourself/],
 ['Хозяйственные товары','Вихрь','хозинвентарь, стремянки и крепёж',/хозтовар|хозмаг|хозмаркет|хоздвор|хозинвентар|хозмелоч|хозяйственн\S* (?:товар|магазин|инвентар)|гаспадарч\S* (?:тавар|крам)/],
 ['Садовая техника','Huter, Вихрь','триммеры, пилы и садовый инвентарь',/садов\S* (?:техник|инвентар|инструмент)|сад и огород|садовод|дачник|мотоблок|мотокультиватор|мотокос|газонокос|электропил|бензопил|снегоубор|скарификатор|дровокол|садова\S* тэхнік|garden.machinery|lawn.mower|мойк\S* высокого давления/],
 ['Сварочное оборудование','Ресанта','сварочные маски, электроды и принадлежности',/сварочн|сварк|сварщик|зварачн|электрод(?:ы|ов|н)|свармат|welding/],
 ['Генераторы и электростанции','Huter, Ресанта, Eurolux','бензогенераторы и резервное питание',/генератор|электростанци|электрастанц|резервн\S* питан|generator/],
 ['Насосное оборудование','Вихрь, Ресанта','дренажные и скважинные насосы, насосные станции',/насос|мотопомп|гидроаккумулятор|сантех|водоснабжен|водазабеспяч|water.pump|plumbing/],
 ['Электротовары и освещение','Ресанта, Eurolux','стабилизаторы напряжения, удлинители и LED-лампы',/электротовар|электроматериал|электромонтажн\S* (?:товар|материал)|электротехник|электроустановочн|стабилизатор|электрик[аи]?($|\s)|кабел|светотехник|освещени|светильник|светодиодн\S* ламп|электратавар|electrical.goods|lighting/],
 ['Климатическая техника','Ресанта','обогреватели, тепловые пушки и конвекторы',/климат|отоплен|ацяплен|обогревател|теплов\S* (?:пушк|завес|оборудован)|тепловентилятор|конвектор|водонагревател|кондиционер|heating|hvac/],
 ['Расходные материалы','Вихрь, Huter, Ресанта','свёрла, биты, абразивные и пильные диски',/оснастк|метиз|крепеж|абразив|сверл|расходн\S* материал\S* (?:для )?(?:инструмент|строител|сварк)|отрезн\S* круг|шлифовальн\S* круг|пильн\S* диск/]
]
const tagGroup=new Map(Object.entries({
 hardware:[1,10],tools:[0,1],power_tools:[0],hand_tools:[1],doityourself:[2,1],building_materials:[2],building_supplies:[2],
 household_goods:[3],garden_machinery:[4],garden_centre:[4],garden_center:[4],welding:[5],power_equipment:[6],plumbing:[7],
 electrical:[8],electrical_goods:[8],lighting:[8],heating:[9],fasteners:[10],paint:[2]
}))
const excludedTags=new Set(['mobile_phone','mobile_phone_accessories','electronics_repair','computer','telecommunication','atm','bank','payment_terminal','bureau_de_change','musical_instrument','car_repair','beauty','hairdresser','optician','butcher','pharmacy','florist','greengrocer','driving_school','townhall'])
const unrelated=/ремонт\S*\s+(?:сотов|мобильн|смартфон|телефон|планшет|ноутбук|компьютер|бытов)|ремонт\S*\s+айфон|сотов\S* телефон|мобильн\S* телефон|смартфон|аксессуар\S* (?:для )?телефон|салон (?:связи|красоты)|мобильн\S* связ|чехл\S* (?:для )?телефон|мобильная электроника|компьютерн\S* (?:сервис|ремонт)|музыкальн\S* инструмент|медицинск\S* инструмент|стоматолог|маникюр|мобільн\S* тэлефон|mobile.phone|phone.repair|смартчас/
const brands=/(?:^|[^а-яa-z0-9])(?:ресанта|resanta|huter|хутер|вихрь|eurolux|евролюкс)(?:$|[^а-яa-z0-9])/
function profile(p){
  const words=[p.shop,p.name,p.goods,p.brand].filter(Boolean).join(' ').normalize('NFKC').toLowerCase().replace(/ё/g,'е')
  const tag=String(p.tag||'').toLowerCase().trim()
  if(excludedTags.has(tag)||unrelated.test(words))return {groups:[],eligible:false,excluded:true}
  const indexes=new Set(tagGroup.get(tag)||[])
  for(let i=0;i<groups.length;i++)if(groups[i][3].test(words))indexes.add(i)
  // Phone/electronics retail, markets, malls, farm shops and repair workshops require specific product evidence.
  const branded=brands.test(words)
  return {groups:[...indexes].map(i=>groups[i]),eligible:indexes.size>0||branded,branded,excluded:false}
}
function style(p){
  if(p.linked?.length||/^[cm][0-9a-f-]{36}$/i.test(p.ref||'')){
    const key=p.type==='active'?'active':p.type==='lost'?'lost':p.type==='lead'?'lead':'check'
    const title={lead:'Потенциальный клиент из CRM',active:'Действующий клиент CRM',lost:'Потерянный клиент CRM',check:'ТТ из CRM · уточнить статус'}[key]
    return {key:'crm-'+key,mark:'CRM',title,cluster:'CRM'}
  }
  if(p.type==='lead'&&p.profile?.eligible)return {key:'new',mark:'+ТТ',title:'Новая ТТ · найдена на карте',cluster:'нов.'}
  return {key:'review',mark:'?',title:p.matches?.length?'Сверить с CRM':'Точка на проверку',cluster:'уточ.'}
}
const api={profile,style}
if(typeof module!=='undefined'&&module.exports)module.exports=api
else host.crmOutletProfile=api
})(typeof window==='undefined'?globalThis:window)
