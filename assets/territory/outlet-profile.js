/* Trade channels and product vocabulary from the CRM brief and the 1C price catalogue. */
(function(host){
'use strict'
const groups=[
 ['Электроинструмент','Вихрь, Ресанта','дрели, шуруповёрты, перфораторы и оснастка',/электроинструмент|электраінструмент|бензоинструмент|power.tools?|шуруповерт|гайковерт|перфоратор|электродрел|(?:^|[^а-я])дрел[ьиьяе]|аккумуляторн\S*\s+дрел|электролобзик|болгарк|шлифмашин|краскопульт|штроборез|компрессор|бетономешалк/],
 ['Ручной инструмент','Вихрь','наборы ключей, отвёртки и измерительный инструмент',/(?:ручн\S*|слесарн\S*|столярн\S*|измерительн\S*)\s+инструмент|ручны\S*\s+інструмент|hand[ _-]tools?|набор\S* ключ|отвертк|стамеск|плоскогубц|струбцин/],
 ['Строительные материалы','Вихрь, Ресанта','стройинструмент и оснастка для отделочных работ',/строймат|строймаркет|стройбаз|стройтовар|строймагазин|стройдвор|строительн\S* (?:материал|магазин|товар|рынок|инструмент)|буд(?:аўніч|матэрыял)|стройматериал|будматериал|кровельн\S* материал|металлочерепиц|профнастил|сухи\S* строител\S* смес|building[ _-](?:material|suppl)|builders[ _-]merchant|do[ _-]it[ _-]yourself/],
 ['Хозяйственные товары','Вихрь','хозинвентарь, стремянки и крепёж',/хозтовар(?:ы|ов|ами|ам)?(?:$|[^а-яa-z])|хозмаг|хозмаркет|хоздвор|хозинвентар|хозмелоч|хозяйственн\S* (?:товар|магазин|инвентар)|гаспадарч\S* (?:тавар|крам)/],
 ['Садовая техника','Huter, Вихрь','триммеры, пилы и садовый инвентарь',/садов\S* (?:техник|инвентар|инструмент)|мотоблок|мотокультиватор|мотокос|газонокос|электропил|бензопил|снегоубор|скарификатор|дровокол|садова\S* тэхнік|garden.machinery|lawn.mower|мойк\S* высокого давления/],
 ['Сварочное оборудование','Ресанта','сварочные маски, электроды и принадлежности',/сварочн|сварк|сварщик|зварачн|электрод(?:ы|ов)(?:$|[^а-я])|свармат|welding/],
 ['Генераторы и электростанции','Huter, Ресанта, Eurolux','бензогенераторы и резервное питание',/(?:^|[^а-яa-z])(?:бензо|дизель|электро)?генератор|(?:мини[ -]?)?электростанци|электрастанц|резервн\S* питан|power[ _-]generator/],
 ['Насосное оборудование','Вихрь, Ресанта','дренажные и скважинные насосы, насосные станции',/насос|мотопомп|гидроаккумулятор|скважинн\S* оборудован|насосн\S* станц|water.pump/],
 ['Электротовары и освещение','Ресанта, Eurolux','стабилизаторы напряжения, удлинители и LED-лампы',/электротовар|электроматериал|электромонтажн\S* (?:товар|материал)|электротехник|электроустановочн|стабилизатор|электрик[аи]($|[^а-я])|кабел|светотехник|освещени|светильник|светодиодн\S* ламп|электратавар|electrical.goods|lighting/],
 ['Климатическая техника','Ресанта','обогреватели, тепловые пушки и конвекторы',/климатическ\S* (?:техник|оборудован)|климат[ -]контроль|отоплен|ацяплен|обогревател|теплов\S* (?:пушк|завес|оборудован)|тепловентилятор|конвектор|водонагревател|кондиционер|heating|hvac/],
 ['Расходные материалы','Вихрь, Huter, Ресанта','свёрла, биты, абразивные и пильные диски',/оснастк|метиз|крепеж|саморез|дюбел|абразив|сверл|расходн\S* материал\S* (?:для )?(?:инструмент|строител|сварк)|отрезн\S* круг|шлифовальн\S* круг|пильн\S* диск/]
]
// A broad map category can flag a place for checking. It never establishes its stock.
const sectorTags=new Set('hardware tools power_tools electrotools hand_tools doityourself building_materials building_supplies household_goods garden_machinery garden_centre garden_center welding welding_equipment power_equipment plumbing electrical electrical_goods lighting heating fasteners paint trade bathroom_furnishing tiles houseware groundskeeping electro'.split(' '))
const excludedTags=new Set('mobile_phone mobile_phone_accessories electronics_repair computer telecommunication atm bank payment_terminal bureau_de_change musical_instrument car_repair beauty hairdresser hairdresser_supply optician butcher pharmacy florist greengrocer driving_school townhall e-cigarette tobacco hookah alcohol wine bakery confectionery cheese seafood ice_cream pet books copyshop photo pawnbroker motorcycle_repair tattoo cosmetics hifi musical_instruments photo_studio'.split(' '))
const conflictingTags=new Set('supermarket convenience grocery food frozen_food clothes furniture toys baby car motorcycle tyres car_parts mall marketplace department_store outdoor'.split(' '))
const serviceTags=new Set('rental tool_hire tool_rental repair electronics_repair'.split(' '))
const unrelated=/ремонт\S*\s+(?:сотов|мобильн|смартфон|телефон|планшет|ноутбук|компьютер|бытов)|ремонт\S*\s+айфон|сотов\S* телефон|мобильн\S* телефон|смартфон|аксессуар\S* (?:для )?телефон|салон (?:связи|красоты)|мобильн\S* связ|чехл\S* (?:для )?телефон|музыкальн\S* инструмент|медицинск\S* инструмент|хирургическ\S* инструмент|стоматолог|маникюр|фотостуди|фотосъ[её]мк|концертн\S* (?:свет|оборудован)|парикмахерск\S* инструмент|мобільн\S* тэлефон|mobile[ ._-]phone|phone[ ._-]repair|вейп|кальян|электронн\S* сигарет|парогенератор|дымогенератор|авто[ -]?генератор|генератор\S* (?:дыма|пара|автомобил)|ремонт стартер|стартеры и генераторы|рыболовн\S* оснастк/
const service=/ремонт|сервисн\S* центр|мастерская|прокат|в аренду|аренда|сварочн\S* работ|монтаж (?:систем|отопления)|installation service|tool[ _-](?:hire|rental)/
const retail=/(?:розничн\S* (?:прода|торгов)|прода[жёе]|прода[её]м|торгуем|салон продаж|retail|for sale)/
const noSale=/не\s+(?:прода[её]м|прода[её]т|прода[юе]тся|продают|торгуем|реализуем)|снят\S*\s+с продажи|только (?:ремонт|прокат|аренда)|прекра(?:щена|тили) продаж/
const genericTools=/(?:^|[^а-яa-z])(?:спец|авто|бензо)?инструмент(?:ы|а|ов)?(?:$|[^а-яa-z])|(?:^|[^а-яa-z])інструмент(?:ы|аў)?(?:$|[^а-яa-z])/
const brands=/(?:^|[^а-яa-z0-9])(?:ресанта|resanta|huter|хутер|вихрь|eurolux|евролюкс)(?:$|[^а-яa-z0-9])/
const normalize=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').trim()
function profile(p){
  const name=p.shop||p.name||'', tags=normalize(p.tag).split(';').map(t=>t.trim())
  const goods=p.goods||'', verified=p.verified, words=normalize([name,goods,p.brand].filter(Boolean).join(' '))
  const result=(review,excluded,reason)=>({groups:[],eligible:false,review,excluded,reason})
  if(tags.some(t=>excludedTags.has(t))||unrelated.test(words))return result(false,true,'Указан другой профиль торговли.')
  if(!verified&&noSale.test(words))return result(true,false,'В источнике есть ограничение на продажу. Требуется уточнить ассортимент.')
  const listedRetail=retail.test(normalize(name+' '+goods))
  if((tags.some(t=>serviceTags.has(t))||service.test(words))&&!listedRetail&&!verified)return result(false,true,'В источнике указаны услуги. Продажа профильных товаров не подтверждена.')
  const generic=genericTools.test(words)
  const fields=[[verified?.goods,'Каталог поставщика или магазина'],[goods,p.linked?.length?'Ассортимент в CRM':'Описание в OpenStreetMap'],[name,p.linked?.length?'Название в CRM':'Название в OpenStreetMap']]
  const selected=new Set(),evidence=[]
  for(const [value,source] of fields){
    if(!value)continue
    const text=normalize(value),matches=groups.filter(g=>g[3].test(text))
    if(!matches.length&&!genericTools.test(text))continue
    matches.forEach(g=>selected.add(g))
    evidence.push({source,value:String(value).slice(0,260)})
  }
  if(tags.some(t=>conflictingTags.has(t))&&!verified){
    if(!evidence.length)return result(false,true,'Категория магазина не соответствует профилю.')
    // Explicit tool retail can coexist with car accessories; car components alone cannot.
    if(!(tags.includes('car_parts')&&/автоинструмент|слесарн\S* инструмент|набор\S* ключ/.test(words)))
      return result(true,false,'Название или описание расходится с категорией магазина. Требуется сверка.')
  }
  if(!evidence.length){
    const review=tags.some(t=>sectorTags.has(t))||brands.test(words)||/сантехни[кч]|сантэхні[кч]|plumbing/.test(words)
    return result(review,false,review?'В источнике нет сведений о конкретном ассортименте.':'Сведений о профильных товарах нет.')
  }
  return {groups:[...selected],eligible:true,review:false,excluded:false,evidence,reason:evidence[0].source,
    generic:generic&&!selected.size,branded:brands.test(words)}
}
function style(p){
  if(p.linked?.length||/^[cm][0-9a-f-]{36}$/i.test(p.ref||'')){
    const key=p.type==='active'?'active':p.type==='lost'?'lost':p.type==='lead'?'lead':'check'
    const title={lead:'Потенциальный клиент из CRM',active:'Действующий клиент CRM',lost:'Потерянный клиент CRM',check:'ТТ из CRM · уточнить статус'}[key]
    return {key:'crm-'+key,mark:'CRM',title,cluster:'CRM'}
  }
  if(p.type==='lead'&&p.profile?.eligible)return {key:'new',mark:'+ТТ',title:'Новая ТТ · найдена на карте',cluster:'нов.'}
  return {key:'review',mark:'?',title:p.matches?.length?'Сверить с CRM':'Профиль требует проверки',cluster:'уточ.'}
}
const api={profile,style}
if(typeof module!=='undefined'&&module.exports)module.exports=api
else host.crmOutletProfile=api
})(typeof window==='undefined'?globalThis:window)
