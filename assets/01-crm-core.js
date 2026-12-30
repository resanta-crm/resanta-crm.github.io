/* RESANTA CRM v23.6.339
 * Base CRM: data model, UI, auth, primary renderers
 * Extracted from v22.7.32.2.17 without business-logic changes.
 * Original inline script range: 3-3
 */

/* ===== ORIGINAL INLINE SCRIPT 3 ===== */
const SUPABASE_URL = 'https://baqchjtvtmcfzwjjluhs.supabase.co';
const SUPABASE_KEY = 'sb_publishable_BzH2PH0XD4jXrWYcbcs5FA_28uIMFbd';
const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_KEY,{
  auth:{
    persistSession:true,
    autoRefreshToken:true,
    detectSessionInUrl:true
  }
});

// Bound the entire voice request, including auth acquisition. Never retry audio
// automatically: a timed-out request may already have reached the paid provider.
window.crmVoiceRequestV1=async function(factory,controller=new AbortController(),timeoutMs=30000){
  let timer,onAbort;
  const signal=controller.signal;
  const stopped=new Promise((_,reject)=>{
    onAbort=()=>reject(signal.reason||new Error('voice_request_cancelled'));
    if(signal.aborted){onAbort();return;}
    signal.addEventListener('abort',onAbort,{once:true});
    timer=setTimeout(()=>controller.abort(new Error('voice_network_timeout')),timeoutMs);
  });
  try{
    return await Promise.race([stopped,Promise.resolve().then(()=>{
      signal.throwIfAborted();return factory(signal);
    })]);
  }finally{clearTimeout(timer);signal.removeEventListener('abort',onAbort);}
};

// AIR3 speech has its own native network queue, while WebView remains the sole
// owner of authentication. Never fall back/retry after dispatching paid audio.
window.crmAir3VoiceAvailableV1=()=>window.__resantaAI360AndroidDirectorOptIn===true&&
 window.Capacitor?.isNativePlatform?.()===true&&window.Capacitor?.getPlatform?.()==='android'&&
 window.Capacitor?.isPluginAvailable?.('Air3Voice')===true;
window.crmAir3VoiceEncodeV1=async function(blob,signal){
 const bytes=new Uint8Array(await blob.arrayBuffer());signal.throwIfAborted();
 let text='';for(let at=0;at<bytes.length;at+=32768)text+=String.fromCharCode(...bytes.subarray(at,at+32768));
 return btoa(text);
};
window.crmAir3VoiceTransportV1=async function(kind,session,data,signal){
 signal.throwIfAborted();
 if(!window.crmAir3VoiceAvailableV1())throw new Error('air3_unavailable');
 if(!['tts','stt'].includes(kind))throw new Error('voice_endpoint_invalid');
 const plugin=window.Capacitor.Plugins.Air3Voice;
 const requestId='voice-'+(window.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(16).slice(2));
 let onAbort;
 const stopped=new Promise((_,reject)=>{
  onAbort=()=>{void plugin.cancel({requestId}).catch(()=>{});reject(signal.reason||new Error('voice_request_cancelled'));};
  signal.addEventListener('abort',onAbort,{once:true});
 });
 try{
  signal.throwIfAborted();
  const response=await Promise.race([stopped,plugin.request({requestId,kind,accessToken:session.access_token,data})]);
  signal.throwIfAborted();
  if(kind==='stt')return {data:response.result};
  const raw=atob(response.audioBase64||'');
  if(raw.length>1800100)throw new Error('voice_audio_too_large');
  const bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  return {data:new Blob([bytes],{type:'application/octet-stream'})};
 }finally{signal.removeEventListener('abort',onAbort);}
};

// v23.6.166: единый самовосстанавливающийся auth-слой.
// После сна ноутбука/телефона access JWT может уже истечь в момент первого запроса.
// Раньше тяжёлая purchase_history трижды повторяла запрос тем же просроченным JWT
// и показывала "JWT expired". Теперь один refresh-token восстанавливает сессию,
// после чего исходный запрос повторяется автоматически.
let crmAuthRefreshFlightV236166=null;
function crmJwtExpiredV236166(err){
  const msg=String(err?.message||err?.error_description||err?.details||err||'');
  const code=String(err?.code||'');
  const status=Number(err?.status||err?.statusCode||0);
  return /jwt\s*expired|token\s*expired|expired\s*jwt/i.test(msg)
    || code==='PGRST303'
    || (status===401&&/jwt|token/i.test(msg));
}
async function crmEnsureFreshSessionV236166(force=false){
  if(crmAuthRefreshFlightV236166)return crmAuthRefreshFlightV236166;
  crmAuthRefreshFlightV236166=(async()=>{
    const {data,error}=await db.auth.getSession();
    if(error)throw error;
    const session=data?.session;
    if(!session)throw new Error('Сессия CRM завершена. Войдите снова.');
    const now=Math.floor(Date.now()/1000),exp=Number(session.expires_at||0);
    if(!force&&exp>now+90)return session;
    const refreshed=await db.auth.refreshSession();
    if(refreshed.error||!refreshed.data?.session){
      throw refreshed.error||new Error('Не удалось обновить сессию CRM');
    }
    currentUser=refreshed.data.session.user||currentUser;
    return refreshed.data.session;
  })().finally(()=>{crmAuthRefreshFlightV236166=null});
  return crmAuthRefreshFlightV236166;
}
async function crmAuthRetryV236166(factory){
  let result=await factory();
  if(result?.error&&crmJwtExpiredV236166(result.error)){
    await crmEnsureFreshSessionV236166(true);
    result=await factory();
  }
  return result;
}
window.crmEnsureFreshSessionV236166=crmEnsureFreshSessionV236166;
window.crmAuthRetryV236166=crmAuthRetryV236166;

// v23.6.258: защита Android WebView от гонки старой и новой Supabase-сессии.
// Свежая сессия после успешного password login держится в памяти несколько секунд:
// если старый WebView/native-поток поздно пришлёт SIGNED_OUT, восстанавливаем именно
// только что созданную сессию, а не выбрасываем менеджера обратно на экран входа.
let crmLoginFlightV236258=null;
let crmFreshSessionV236258=null;
let crmFreshSessionUntilV236258=0;
let crmExplicitSignOutV236258=false;

function crmShowSignedOutUiV236258(){
  currentUser=null; currentProfile=null;
  const login=document.getElementById('login-wrap');
  const app=document.getElementById('app');
  if(login)login.style.display='flex';
  if(app)app.style.display='none';
}

async function crmLocalSignOutV236258(){
  crmExplicitSignOutV236258=true;
  crmFreshSessionV236258=null;
  crmFreshSessionUntilV236258=0;
  try{return await db.auth.signOut({scope:'local'});}
  finally{setTimeout(()=>{crmExplicitSignOutV236258=false;},500);}
}

async function crmRecoverFreshSessionV236258(){
  if(crmExplicitSignOutV236258||Date.now()>crmFreshSessionUntilV236258)return null;
  let session=null;
  try{session=(await db.auth.getSession()).data?.session||null;}catch(_){}
  if(session?.user)return session;
  const fresh=crmFreshSessionV236258;
  if(!fresh?.access_token||!fresh?.refresh_token)return null;
  try{
    const restored=await db.auth.setSession({
      access_token:fresh.access_token,
      refresh_token:fresh.refresh_token
    });
    if(!restored.error&&restored.data?.session)return restored.data.session;
  }catch(_){}
  return null;
}

let currentUser = null, currentProfile = null;
let allClients = [], allClientAliases = [], allTasks = [], allVisits = [], allVisitQualityReviews = [], allVisitRouteReviews = [], allTaskPartialReviews = [], allManagerKpiPlans = [], allUsers = [], allRoutePlans = [], allNegotiations = [], allPurchases = [], allPurchaseItems = [], allPurchaseHistory = [], allClientPhotos = [], allVipSales = [], allVipPromotions = [], allPromotions = [], allPromotionBudgets = [], allPromotionBudgetMovements = [], allPromotionPhotos = [], allPromotionBudgetAudit = [], allClientDebt = [], allStock = [], allPrice = [], allDebtComments = [], allImportStatus = [];
function clientIsArchived(c){return c?.is_archived===true||String(c?.is_archived||'').toLowerCase()==='true';}
let regionFilter = 'all', taskFilter = 'all', visitClientId = null, managerFilter = 'all', statusFilter = 'all';
let visitIssueFilter = 'active'; // active | closed
let signalViewFilter = 'all'; // all | critical | action | data
// Фильтры отчёта руководителя по задачам. Хранятся только в браузере и не меняют данные в Supabase.
let controlTaskPeriod = '30', controlTaskManager = 'all', controlTaskSegment = 'all', controlTaskStatus = 'all';
const controlTaskMgrOpen = new Set();
let rbMgrFilter = 'all';
let rbTaskFilter = 'all'; // 'all' | 'no_task' — для контроля маршрутов у руководителя
function toggleRBTaskFilter(){
  rbTaskFilter = rbTaskFilter==='no_task'?'all':'no_task';
  renderRoutesBoss();
}

function setStatusFilter(s,btn){
  statusFilter=s;
  document.querySelectorAll('#status-chips .chip').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  renderClients();
}

// ===== ИИ-АНАЛИЗ КЛИЕНТА =====
// Лимит запросов к ИИ: 20 в день на пользователя. Защищает бюджет OpenAI от
// случайного слива (каждый анализ стоит денег). Счётчик хранится локально на
// устройстве и сбрасывается каждый день.
const AI_DAILY_LIMIT = 20;
function _aiUsageToday(){
  try{
    const raw=localStorage.getItem('crm_ai_usage');
    if(!raw)return 0;
    const d=JSON.parse(raw);
    return d.date===TODAY ? (d.count||0) : 0;
  }catch(e){ return 0; }
}
function _bumpAiUsage(){
  try{
    localStorage.setItem('crm_ai_usage', JSON.stringify({date:TODAY, count:_aiUsageToday()+1}));
  }catch(e){}
}

async function openAIAnalysis(clientId){
  const c = allClients.find(x=>x.id===clientId);
  if(!c) return;

  const used=_aiUsageToday();
  if(used>=AI_DAILY_LIMIT){
    alert('Дневной лимит ИИ-анализа исчерпан ('+AI_DAILY_LIMIT+' запросов).\n\nЛимит обнулится завтра. Он защищает бюджет: каждый анализ стоит денег.');
    return;
  }
  _bumpAiUsage();

  // Показываем модалку с загрузкой
  document.getElementById('modal-ai').classList.add('open');
  document.getElementById('ai-client-name').textContent = c.name;
  document.getElementById('ai-result').innerHTML = '<div style="text-align:center;padding:40px;color:var(--sub)"><div style="font-size:36px;margin-bottom:12px">🤖</div><div style="font-size:14px">ChatGPT анализирует клиента...</div><div style="font-size:11px;margin-top:10px;color:var(--sub)">Использовано сегодня: '+(used+1)+' из '+AI_DAILY_LIMIT+'</div></div>';

  // Собираем данные
  const cName = c.name.trim().toLowerCase();
  const cMgr = (c.manager_name||'').trim().toLowerCase();
  const neg = allNegotiations.filter(n=>{
    if(n.client_id)return n.client_id===clientId;
    if(!n.client_name) return false;
    const nName = n.client_name.trim().toLowerCase();
    const nMgr = (n.manager_name||'').trim().toLowerCase();
    if(!(nName===cName||nName.includes(cName)||cName.includes(nName))) return false;
    if(cMgr && nMgr && cMgr!==nMgr) return false;
    return true;
  });
  const visits = sortVisitsDesc(allVisits.filter(v=>v.client_id===clientId));
  const tasks = canonicalActiveTasks(allTasks.filter(t=>t.client_id===clientId));
  const lastVisit = visits[0];
  const daysSince = lastVisit ? Math.abs(daysDiff(lastVisit.date||lastVisit.created_at?.split('T')[0])) : null;

  // ===== ДАННЫЕ ПРОДАЖ (главное для осмысленного анализа) =====
  // Без них ИИ выдаёт общие советы («поддерживайте контакт»). С ними он видит,
  // ЧТО клиент берёт, чего НЕ берёт, и как меняется динамика — отсюда рождаются
  // конкретные рекомендации, которые двигают продажи.
  if(!_clientHistCache[c.name]) await fetchClientHistory(c);
  const hist = _clientHistCache[c.name] || [];

  // Что покупает: категории по убыванию выручки + когда брал в последний раз.
  const byCat={};
  hist.forEach(r=>{
    const cat=r.category||'Без категории';
    if(!byCat[cat])byCat[cat]={rev:0,qty:0,last:'',products:new Set()};
    byCat[cat].rev+=r.revenue||0;
    byCat[cat].qty+=r.qty||0;
    if((r.month||'')>byCat[cat].last)byCat[cat].last=r.month||'';
    if(r.product)byCat[cat].products.add(r.product);
  });
  const catList=Object.keys(byCat).sort((a,b)=>byCat[b].rev-byCat[a].rev);
  const mastList = catList.length
    ? catList.map(cat=>'· '+cat+': '+fmtMoney(byCat[cat].rev)+' BYN, '+byCat[cat].qty+' шт, '
        +byCat[cat].products.size+' SKU, посл. отгрузка '+(byCat[cat].last||'—').slice(0,7)).join('\n')
    : 'Нет данных о закупках';

  // ДЫРЫ В АССОРТИМЕНТЕ — где потенциал роста. Сравниваем разделы прайса,
  // которые клиент НЕ берёт, с тем, что берут остальные (это и есть точки роста).
  const allCats=[...new Set(allPurchaseHistory.map(r=>r.category).filter(Boolean))];
  const clientCats=new Set(catList);
  const gaps=allCats.filter(cat=>!clientCats.has(cat));

  // ДИНАМИКА по месяцам за последние 6 месяцев — падает или растёт.
  const byMonth={};
  hist.forEach(r=>{ const m=(r.month||'').slice(0,7); if(m)byMonth[m]=(byMonth[m]||0)+(r.revenue||0); });
  const recentMonths=Object.keys(byMonth).sort().slice(-6);
  const dynamics = recentMonths.length
    ? recentMonths.map(m=>m+': '+fmtMoney(byMonth[m])+' BYN').join(' | ')
    : 'Нет данных';

  // ЗАДОЛЖЕННОСТЬ — важнейший контекст: если клиент должен, он придерживает
  // заказы, и предлагать ему акцию до закрытия долга бессмысленно.
  const debt = allClientDebt.find(d=>nameLooseMatch(d.client_name,c.name));
  const debtLine = debt
    ? 'ПРОСРОЧКА: '+fmtMoney(debt.debt_overdue)+' BYN, просрочено '+(debt.debt_overdue_days||0)+' дней ⚠️'
    : 'Просроченной задолженности нет';

  // Чем торгует клиент (галочки в карточке) — что у него на полке вообще.
  const asrt=parseAssortment(c.assortment);
  const asrtLine = asrt.cats.length
    ? asrt.cats.join(', ')+(asrt.note?' | '+asrt.note:'')
    : 'Не заполнено';

  // БЕНЧМАРК ПО СЕГМЕНТУ: сколько в среднем берут в каждой категории клиенты
  // ТОЙ ЖЕ КАТЕГОРИИ (ААА/А/В/С). Это даёт ИИ РЕАЛЬНЫЙ ориентир потенциала,
  // вместо выдуманных цифр вроде "потенциал 50 000 BYN".
  const peerIds=new Set(allClients.filter(x=>x.role_type===c.role_type&&x.id!==c.id).map(x=>x.name));
  const peerByCat={};
  const peerClientsPerCat={};
  allPurchaseHistory.forEach(r=>{
    if(!r.client_name)return;
    // Считаем только клиентов той же категории.
    const isPeer=[...peerIds].some(pn=>nameLooseMatch(pn,r.client_name));
    if(!isPeer)return;
    const cat=r.category||'—';
    peerByCat[cat]=(peerByCat[cat]||0)+(r.revenue||0);
    if(!peerClientsPerCat[cat])peerClientsPerCat[cat]=new Set();
    peerClientsPerCat[cat].add(normalizeClientName(r.client_name));
  });
  // Средняя выручка по категории на одного клиента сегмента — вот это и есть
  // честный ориентир: "клиенты твоего уровня берут сварки в среднем на X BYN".
  const benchLines=Object.keys(peerByCat)
    .map(cat=>({cat, avg: peerByCat[cat]/Math.max(1,(peerClientsPerCat[cat]||new Set()).size), n:(peerClientsPerCat[cat]||new Set()).size}))
    .filter(x=>x.n>=2)
    .sort((a,b)=>b.avg-a.avg)
    .slice(0,10)
    .map(x=>'· '+x.cat+': в среднем '+fmtMoney(x.avg)+' BYN на клиента (по '+x.n+' клиентам)');
  const benchmark = benchLines.length
    ? benchLines.join('\n')
    : 'Недостаточно данных для сравнения';

  const prompt = 'КЛИЕНТ: '+c.name+'\n'
    +'Менеджер: '+(c.manager_name||'—')+' | Статус: '+(c.client_status||'—')+' | Категория: '+(c.role_type||'—')+'\n'
    +'Оборот BYN: '+fmt(c.revenue_total||0)+' | SKU на полке: '+(c.sku_count||'—')+' всего / '+(c.sku_our||'—')+' наших\n'
    +'ЛПР: '+(c.contact||'—')+' | Тел: '+(c.phone||'—')+'\n'
    +'Последний визит: '+(lastVisit?(lastVisit.date||'')+(daysSince?' ('+daysSince+' дн. назад)':''):'Не было')+'\n'
    +'Визитов: '+visits.length+' | Открытых задач: '+tasks.length+'\n'
    +debtLine+'\n'
    +'Чем торгует (заявлено): '+asrtLine+'\n\n'
    +'ЧТО ПОКУПАЕТ (маст-лист из 1С):\n'+mastList+'\n\n'
    +'НЕ ПОКУПАЕТ ВООБЩЕ (потенциал роста): '+(gaps.length?gaps.join(', '):'берёт все категории')+'\n\n'
    +'СКОЛЬКО БЕРУТ КЛИЕНТЫ ТОГО ЖЕ УРОВНЯ (категория '+(c.role_type||'—')+') — используй ТОЛЬКО эти цифры для оценки потенциала:\n'+benchmark+'\n\n'
    +'ДИНАМИКА ПРОДАЖ (последние месяцы): '+dynamics+'\n\n'
    +'ИСТОРИЯ ПЕРЕГОВОРОВ:\n'+(neg.map(n=>'['+n.manager_name+']: '+n.notes).join('\n\n')||'Нет данных')+'\n\n'
    +'ПОСЛЕДНИЕ ВИЗИТЫ:\n'+(visits.slice(0,3).map(v=>(v.date||'')+(v.result?' — '+v.result:'')+(v.text?' | '+v.text:'')).join('\n')||'Нет');

  const system = 'Ты — опытный коммерческий директор B2B-дистрибуции (Ресанта: электроинструмент, садовая техника, сварка, климат, насосы, генераторы, стабилизаторы; Беларусь). '
    +'Твоя задача — дать менеджеру рекомендации, которые РЕАЛЬНО УВЕЛИЧАТ ПРОДАЖИ этому клиенту.\n\n'
    +'ЖЕЛЕЗНЫЕ ПРАВИЛА:\n'
    +'1. НИКОГДА НЕ ВЫДУМЫВАЙ ЦИФРЫ И ФАКТЫ. Если данных нет — так и пиши "данных нет". Запрещено сочинять потенциал ("порядка 50 000 BYN"), поведение конкурентов ("конкуренты активно работают"), доли рынка. Менеджер пойдёт с этим к клиенту и опозорится.\n'
    +'2. Потенциал считай ТОЛЬКО по блоку "СКОЛЬКО БЕРУТ КЛИЕНТЫ ТОГО ЖЕ УРОВНЯ". Формулируй так: "клиенты категории А берут сварку в среднем на 12 000 BYN — у нашего 0, это и есть цель".\n'
    +'3. Опирайся только на цифры из данных. Каждая рекомендация — со ссылкой на конкретный факт (категория, сумма, месяц, % падения).\n'
    +'4. ЗАПРЕЩЕНЫ общие фразы: "поддерживать контакт", "мониторить рынок", "укрепить доверие", "изучить потребности". Это вода.\n'
    +'5. Главный источник роста — раздел "НЕ ПОКУПАЕТ ВООБЩЕ" в связке с бенчмарком по сегменту.\n'
    +'6. Если есть ПРОСРОЧКА — сначала долг, потом продажи. Клиент с долгом придерживает заказы; предлагать акцию до закрытия долга бессмысленно.\n'
    +'7. Смотри на ДИНАМИКУ. Падение 30%+ — ищи причину в переговорах и визитах. Если причины в данных нет — честно напиши "причина не ясна, выяснить у клиента".\n'
    +'8. Учитывай сезон (сейчас '+(new Date().toLocaleDateString('ru-RU',{month:'long'}))+'): летом — садовая техника и насосы, к осени — тепловое и генераторы.\n'
    +'9. Пиши так, чтобы менеджер мог взять и сделать завтра.\n\n'
    +'ФОРМАТ ОТВЕТА (строго):\n\n'
    +'🔴 КРИТИЧЕСКИЕ ЗАДАЧИ\n(что горит прямо сейчас: долг, обвал продаж, риск потери клиента)\n\n'
    +'💰 ГДЕ ДЕНЬГИ (главный раздел)\n(конкретные категории, которые клиент не берёт или берёт мало; оценка потенциала в BYN; чем аргументировать)\n\n'
    +'🎯 РЕКОМЕНДАЦИЯ ПО АКЦИИ\n(какую акцию предложить именно этому клиенту, на какие товары, почему сработает)\n\n'
    +'⚠️ РИСКИ\n(только реальные, видимые из данных)\n\n'
    +'📈 ЧТО СДЕЛАТЬ НА БЛИЖАЙШЕМ ВИЗИТЕ\n(3-4 конкретных действия с цифрами)\n\n'
    +'Пиши по-русски, коротко, по делу. Без воды.';

  try {
    const {data:sessionData,error:sessionError}=await db.auth.getSession();
    const accessToken=sessionData?.session?.access_token;
    if(sessionError||!accessToken) throw new Error('Сессия истекла. Войдите в CRM заново.');

    const res = await fetch('https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/dynamic-service', {
      method: 'POST',
      headers: {
        'Content-Type':'application/json',
        'apikey':SUPABASE_KEY,
        'Authorization':'Bearer '+accessToken
      },
      body: JSON.stringify({prompt, system})
    });
    const data = await res.json().catch(()=>({}));
    if(!res.ok||data.error) throw new Error(data.error||('HTTP '+res.status));
    const text = String(data.text||'');

    // SECURITY: ответ ИИ всегда считаем недоверенным текстом.
    // Сначала экранируем HTML, только затем добавляем наши фиксированные заголовки.
    const safeText=text.replace(/[&<>"']/g,ch=>({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    }[ch]));
    document.getElementById('ai-result').innerHTML = safeText
      .replace(/🔴 КРИТИЧЕСКИЕ ЗАДАЧИ/g,'<div style="color:var(--r);font-weight:700;font-size:14px;margin:16px 0 6px">🔴 КРИТИЧЕСКИЕ ЗАДАЧИ</div>')
      .replace(/💰 ГДЕ ДЕНЬГИ.*?\n/g,'<div style="color:var(--g);font-weight:700;font-size:15px;margin:18px 0 6px">💰 ГДЕ ДЕНЬГИ</div>')
      .replace(/🎯 РЕКОМЕНДАЦИЯ ПО АКЦИИ/g,'<div style="color:var(--a);font-weight:700;font-size:14px;margin:16px 0 6px">🎯 РЕКОМЕНДАЦИЯ ПО АКЦИИ</div>')
      .replace(/⚠️ РИСКИ/g,'<div style="color:var(--am);font-weight:700;font-size:14px;margin:16px 0 6px">⚠️ РИСКИ</div>')
      .replace(/📈 ЧТО СДЕЛАТЬ НА БЛИЖАЙШЕМ ВИЗИТЕ/g,'<div style="color:var(--at);font-weight:700;font-size:14px;margin:16px 0 6px">📈 ЧТО СДЕЛАТЬ НА БЛИЖАЙШЕМ ВИЗИТЕ</div>')
      .replace(/\n/g,'<br>');
  } catch(e) {
    // Запрос не удался (нет квоты OpenAI, сеть и т.д.) — возвращаем счётчик,
    // чтобы неудачная попытка не съедала дневной лимит.
    try{ localStorage.setItem('crm_ai_usage', JSON.stringify({date:TODAY, count:Math.max(0,_aiUsageToday()-1)})); }catch(_){}
    const hint = /quota|billing/i.test(e.message||'')
      ? '<div style="font-size:12px;margin-top:8px;color:var(--sub)">Закончился баланс OpenAI. Пополните его на platform.openai.com → Billing.</div>'
      : '';
    const safeErr=String(e?.message||'Ошибка').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    document.getElementById('ai-result').innerHTML = '<div style="background:var(--rb);border-radius:10px;padding:16px;color:var(--r)"><b>Ошибка:</b> '+safeErr+hint+'</div>';
  }
}

    // Форматируем ответ красиво (удалено - уже внутри функции выше)
function setRBMgr(mgr){
  var chips=document.querySelectorAll('#rb-mgr-chips .chip');
  chips.forEach(function(b){b.classList.remove('active');});
  chips.forEach(function(b){if(b.textContent.trim()===mgr||mgr==='all'&&b.textContent.trim()==='Все')b.classList.add('active');});
  rbMgrFilter=mgr;
  renderRoutesBoss();
}

function setRBFilter(mgr,btn){
  rbMgrFilter=mgr;
  document.querySelectorAll('#rb-mgr-chips .chip').forEach(function(b){b.classList.remove('active');});
  if(btn)btn.classList.add('active');
  renderRoutesBoss();
}

function renderRoutesBoss(){
  let plans = allRoutePlans;
  if(rbMgrFilter!=='all') plans=plans.filter(r=>r.manager_name===rbMgrFilter);
  const rbSearchEl=document.getElementById('rb-search');
  const q=(rbSearchEl?.value||'').trim().toLowerCase();
  if(q){
    plans=plans.filter(r=>
      (r.client_name||'').toLowerCase().includes(q)
      ||(r.manager_name||'').toLowerCase().includes(q)
      ||(r.address||'').toLowerCase().includes(q)
      ||(r.city||'').toLowerCase().includes(q)
    );
  }
  if(rbTaskFilter==='no_task'){
    plans=plans.filter(r=>{
      if(r.removed)return false;
      const mc=matchClientByName(r.client_name);
      return !(mc&&hasOpenTask(mc.id));
    });
  }
  const rbDate=(document.getElementById('rb-date-filter')?.value||'');
  if(rbDate){plans=plans.filter(r=>r.visit_date===rbDate);}
  const noTaskBtn=document.getElementById('rb-task-filter-btn');
  if(noTaskBtn)noTaskBtn.classList.toggle('active',rbTaskFilter==='no_task');

  // KPI
  const mgrs=['Руднев','Ачинович','Шкуран'];
  document.getElementById('rb-kpi').innerHTML=mgrs.map(function(m,mi){
    var mp=allRoutePlans.filter(function(r){return r.manager_name===m&&!r.removed;});
    var approved=mp.filter(function(r){return (r.review_status||(r.approved?'approved':'pending'))==='approved';}).length;
    var total=mp.length;
    var visited=mp.filter(function(r){return r.visited;}).length;
    var pendingChanges=mp.some(function(r){return r.source==='manager'&&r.review_status==='pending';});
    return '<div class="kpi" style="cursor:pointer" onclick="setRBMgr(\''+m+'\')">'
      +'<div class="kpi-label">👤 '+m+(pendingChanges?' <span style="color:var(--r)">🆕</span>':'')+'</div>'
      +'<div class="kpi-value">'+total+'</div>'
      +'<div class="kpi-sub" style="color:var(--g)">✅ '+visited+' посещено</div>'
      +'<div class="kpi-sub" style="'+(approved===total&&total>0?'color:var(--g)':'color:var(--am)')+'">'+( approved===total&&total>0?'✅ Согласован':'🟡 Ожидает')+'</div>'
    +'</div>';
  }).join('');

  // Индикатор в пункте меню, если есть неразобранные изменения от менеджеров
  const anyPending = allRoutePlans.some(r=>r.source==='manager'&&r.review_status==='pending');
  const dot = document.getElementById('routes-alert-dot');
  if(dot) dot.style.display = anyPending ? 'block' : 'none';

  if(!plans.length){document.getElementById('rb-content').innerHTML='<div style="color:var(--sub);padding:20px">Маршруты не загружены</div>';return;}

  // Группируем по дате
  const byDate={};
  plans.forEach(r=>{
    if(!byDate[r.visit_date])byDate[r.visit_date]=[];
    byDate[r.visit_date].push(r);
  });

  const dateLabel=d=>{
    const dt=new Date(d+'T12:00:00');
    return dt.toLocaleDateString('ru-RU',{weekday:'short',day:'numeric',month:'short'});
  };

  document.getElementById('rb-content').innerHTML=Object.entries(byDate).map(function(entry){
    var date=entry[0], rows=entry[1];
    var st = function(r){ return r.review_status||(r.approved?'approved':'pending'); };
    var allApproved=rows.every(function(r){return st(r)==='approved';});
    var anyRejected=rows.some(function(r){return st(r)==='rejected';});
    var hasManagerChange=rows.some(function(r){return r.source==='manager';});
    var hasManagerChange=rows.some(function(r){return r.source==='manager'||r.removed;});
    var activeRows=rows.filter(function(r){return !r.removed;});
    var removedRows=rows.filter(function(r){return r.removed;});
    var visited=activeRows.filter(function(r){return r.visited;}).length;
    var statusBadge=anyRejected
      ?'<span style="font-size:12px;color:var(--r);font-weight:600">❌ Отклонён</span>'
      :allApproved
        ?'<span style="font-size:12px;color:var(--g);font-weight:600">✅ Согласован</span>'
        :'<span style="font-size:12px;color:var(--am);font-weight:600">🟡 На согласовании'+(hasManagerChange?' · изменено менеджером':'')+'</span>';
    var actionBtns=allApproved?'':
      '<div style="display:flex;gap:6px">'
      +'<button onclick="approveDayRoute(\''+date+'\')" style="padding:5px 12px;background:var(--g);color:#fff;border:none;border-radius:6px;font-size:12px;cursor:pointer">✅ Согласовать</button>'
      +'<button onclick="rejectDayRoute(\''+date+'\')" style="padding:5px 12px;background:var(--rb);color:var(--r);border:none;border-radius:6px;font-size:12px;cursor:pointer">✕ Отклонить</button>'
      +'</div>';
    var rowsHtml=rows.map(function(r,i){
      var mc=matchClientByName(r.client_name);
      var openTask=mc&&hasOpenTask(mc.id);
      // ВАЖНО: после каждого визита система сама создаёт новую задачу на
      // следующий визит (с датой в будущем) — это нормально и не значит, что
      // визит "не выполнен". Поэтому "Не выполнена" должно смотреть только на
      // ПРОСРОЧЕННЫЕ открытые задачи (due_date раньше сегодня), а не на любую
      // открытую задачу вообще — иначе только что закрытый визит с уже
      // созданной задачей на будущее ложно подсвечивался как невыполненный.
      var overdueOpenTask=mc&&allTasks.some(function(t){return t.client_id===mc.id&&isActiveTask(t)&&(t.due_date||'')<TODAY;});
      var visitedButOpen=r.visited&&overdueOpenTask;
      var rowStyle=r.removed?'opacity:0.55;text-decoration:line-through;':(visitedButOpen?'background:var(--rb);':'');
      var clientTag=r.removed
        ?' <span class="tag" style="background:var(--rb);color:var(--r);text-decoration:none;display:inline-flex">🗑 Убрано менеджером</span>'
        :(r.source==='manager'||r.source==='manager_added'||r.manager_added)?' <span class="tag" style="background:var(--ab);color:var(--at)">➕ добавлено менеджером</span>'
        :r.source==='ai_recommendation'?' <span class="tag" style="background:#F3E8FF;color:#7C3AED">🤖 рекомендация</span>':'';
      var addReason=r.manager_add_reason||r.reason||'';var addMeta=(r.manager_added_by||r.manager_name||'')+(r.manager_added_at?' · '+new Date(r.manager_added_at).toLocaleString('ru-RU'):'');var reasonLine=addReason?'<div style="font-size:11px;color:var(--sub);margin-top:3px">💬 '+esc(addReason)+(r.manager_added||r.source==='manager_added'?'<span style="margin-left:5px;color:var(--at)">'+esc(addMeta)+'</span>':'')+'</div>':'';
      var taskCell=!mc
        ?'<span class="tag tag-gray">?</span>'
        :visitedButOpen
          ?'<span class="tag" style="background:var(--rb);color:var(--r)">⚠ Не выполнена</span>'
          :openTask
            ?'<span class="tag tag-m">✓ Есть</span>'
            :'<span class="tag" style="background:var(--rb);color:var(--r)">❗ Нет</span>';
      var renameBtn='<button onclick="event.stopPropagation();renameRouteClientPrompt(\''+r.id+'\')" style="border:none;background:none;cursor:pointer;font-size:11px;margin-left:4px" title="Переименовать">✏️</button>';
      var promoteBtn=!mc?'<button onclick="event.stopPropagation();promoteRouteRowToClient(\''+r.id+'\')" style="margin-left:6px;padding:2px 8px;border:1px solid var(--a);color:var(--a);background:none;border-radius:6px;font-size:11px;cursor:pointer;white-space:nowrap">+ в клиенты</button>':'';
      // Кнопка переноса ОДНОЙ точки на другую дату — только для непосещённых и
      // не убранных точек (посещённые и removed переносить незачем).
      var movePointBtn=(!r.visited&&!r.removed)?'<button onclick="event.stopPropagation();moveSinglePoint(\''+r.id+'\')" style="margin-left:4px;border:none;background:none;cursor:pointer;font-size:13px" title="Перенести точку на другую дату">📅</button>':'';
      // Кнопка пересчёта SKU в таблице руководителя — по имени точки находим
      // карточку клиента и открываем ту же форму пересчёта; число сохраняется
      // в самого клиента. Только для не убранных точек, сопоставленных с базой.
      var skuBtnBoss=(mc&&!r.removed)?'<button onclick="event.stopPropagation();openEditSku(\''+mc.id+'\')" style="margin-left:4px;border:none;background:none;cursor:pointer;font-size:13px" title="Пересчёт SKU">🔢</button>':'';
      // Галочка для массового переноса: отмечаем несколько точек и переносим их
      // одной кнопкой. Доступна только для непосещённых и не убранных точек.
      var pickBox=(!r.visited&&!r.removed)
        ? '<input type="checkbox" class="route-pick" data-day="'+date+'" value="'+r.id+'" onclick="event.stopPropagation();updateBulkMoveBar(\''+date+'\')" style="width:16px;height:16px;cursor:pointer">'
        : '';
      return '<tr style="'+rowStyle+'">'
        +'<td>'+pickBox+'</td>'
        +'<td style="color:var(--sub)">'+(i+1)+'</td>'
        +'<td><span class="tag tag-gray">'+r.manager_name+'</span></td>'
        +'<td style="font-weight:500"><span style="cursor:pointer" '+(mc?'onclick="openClient(\''+mc.id+'\')"':'')+'>'+esc(r.client_name)+clientTag+'</span>'+renameBtn+movePointBtn+skuBtnBoss+promoteBtn+reasonLine+'</td>'
        +'<td>'+esc(r.city||'—')+'</td>'
        +'<td style="font-size:11px;color:var(--sub)">'+(r.region||'—')+'</td>'
        +'<td style="font-size:11px;color:var(--sub)">'+(r.address||'—')+'</td>'
        +'<td>'+catTag(r.category)+'</td>'
        +'<td style="font-size:11px;color:var(--sub)">'+(r.status||'—')+'</td>'
        +'<td>'+(r.visited?'<span class="tag tag-m">✓ Был</span>':'<span class="tag tag-gray">—</span>')+'</td>'
        +'<td>'+(r.removed?'<span class="tag tag-gray">—</span>':taskCell)+'</td>'
      +'</tr>';
    }).join('');
    // Кнопка "Перенести день" — ОТДЕЛЬНАЯ ДЛЯ КАЖДОГО МЕНЕДЖЕРА, у кого в этом
    // дне есть непосещённые точки. Раньше кнопка была одна на весь день и
    // переносила маршруты всех менеджеров сразу — если один просил заменить
    // день, уезжали все. Теперь каждый переносится независимо.
    var mgrsInDay=[];
    activeRows.forEach(function(r){
      if(!r.visited && r.manager_name && mgrsInDay.indexOf(r.manager_name)===-1)mgrsInDay.push(r.manager_name);
    });
    var moveDayBtn=mgrsInDay.map(function(m){
      var cnt=activeRows.filter(function(r){return r.manager_name===m&&!r.visited;}).length;
      return '<button onclick="moveWholeDay(\''+date+'\',\''+escAttr(m)+'\')" title="Перенести день только этого менеджера" style="padding:5px 10px;background:none;border:1px solid var(--a);color:var(--a);border-radius:6px;font-size:11px;cursor:pointer;white-space:nowrap">📅 '+m+' ('+cnt+')</button>';
    }).join('');
    var editMgrs=[];
    activeRows.forEach(function(r){if(r.manager_name&&editMgrs.indexOf(r.manager_name)===-1)editMgrs.push(r.manager_name);});
    var editDayBtn=editMgrs.map(function(m){
      return '<button onclick="openBossRouteDayEditor(\''+date+'\',\''+escAttr(m)+'\')" title="Полностью изменить состав маршрута этого менеджера на день" style="padding:5px 10px;background:#fff;border:1px solid #7C3AED;color:#7C3AED;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap">✏️ '+m+'</button>';
    }).join('');
    return '<div class="card" style="margin-bottom:10px'+(hasManagerChange&&!allApproved?';border-color:var(--a)':'')+'">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;flex-wrap:wrap;gap:8px">'
        +'<div><span style="font-size:14px;font-weight:600">'+dateLabel(date)+'</span>'
        +'<span style="font-size:12px;color:var(--sub);margin-left:8px">'+activeRows.length+' точек · '+visited+' посещено'+(removedRows.length?' · <span style="color:var(--r)">'+removedRows.length+' убрано</span>':'')+'</span>'
        +'<span style="margin-left:10px">'+statusBadge+'</span></div>'
        +'<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">'+editDayBtn+moveDayBtn+actionBtns+'</div>'
      +'</div>'
      +'<div id="bulkbar_'+date+'" style="display:none;background:var(--ab);border-radius:8px;padding:8px 12px;margin-bottom:8px;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">'
        +'<span style="font-size:13px;font-weight:600;color:var(--at)">Выбрано точек: <span id="bulkcount_'+date+'">0</span></span>'
        +'<div style="display:flex;gap:6px">'
          +'<button onclick="moveSelectedPoints(\''+date+'\')" style="padding:5px 12px;background:var(--a);color:#fff;border:none;border-radius:6px;font-size:12px;font-weight:600;cursor:pointer">📅 Перенести выбранные</button>'
          +'<button onclick="clearRoutePicks(\''+date+'\')" style="padding:5px 12px;background:none;border:1px solid var(--border);border-radius:6px;font-size:12px;cursor:pointer">Снять выбор</button>'
        +'</div>'
      +'</div>'
      +'<table class="tbl"><thead><tr><th style="width:28px"><input type="checkbox" onclick="toggleAllRoutePicks(\''+date+'\',this.checked)" title="Выбрать все" style="width:16px;height:16px;cursor:pointer"></th><th>#</th><th>Менеджер</th><th>Клиент</th><th>Город</th><th>Область</th><th>Адрес</th><th>Кат.</th><th>Статус</th><th>Визит</th><th>Задача</th></tr></thead>'
      +'<tbody>'+rowsHtml+'</tbody></table>'
    +'</div>';
  }).join('');
}


// ===== ПОЛНОЕ РЕДАКТИРОВАНИЕ МАРШРУТА ДНЯ РУКОВОДИТЕЛЕМ =====
let bossRouteEditSelected=new Set();
let bossRouteEditUnmatched=[];

function isTriovistOnlyUser(u){return String(u?.access_scope||'').trim().toLowerCase()==='triovist';}
function isFieldManagerUser(u){return u?.role==='manager'&&!isTriovistOnlyUser(u);}

function routeManagerNames(){
  const names=[];
  (allUsers||[]).filter(isFieldManagerUser).forEach(u=>{if(u.name&&names.indexOf(u.name)===-1)names.push(u.name);});
  (allRoutePlans||[]).forEach(r=>{if(r.manager_name&&!isControlExcludedManager(r.manager_name)&&names.indexOf(r.manager_name)===-1)names.push(r.manager_name);});
  return names.sort((a,b)=>a.localeCompare(b,'ru'));
}
function routeCityOfClient(c){
  const smart=typeof window.v224RouteCity==='function'?String(window.v224RouteCity(c)||'').trim():'';
  if(smart)return smart;
  const direct=String(c?.city||'').trim();
  if(direct)return direct;
  const region=String(c?.region||'').trim();
  if(region)return region;
  return 'Без города';
}
function routeCityKey(v){return String(v||'').trim().toLowerCase().replace(/ё/g,'е');}
function bossRouteEditorRows(){
  const manager=document.getElementById('erd-manager')?.value||'';
  const date=document.getElementById('erd-date')?.value||'';
  return allRoutePlans.filter(r=>r.manager_name===manager&&r.visit_date===date&&!r.removed);
}
function openNewBossRouteDayEditor(){
  const managers=routeManagerNames();
  if(!managers.length){alert('В CRM не найдены менеджеры.');return;}
  const date=document.getElementById('rb-date-filter')?.value||TODAY;
  openBossRouteDayEditor(date,managers[0]);
}
function openBossRouteDayEditor(date,manager){
  if(currentProfile?.role!=='boss'){alert('Редактирование маршрута доступно только руководителю.');return;}
  const managers=routeManagerNames();
  const mgrSel=document.getElementById('erd-manager');
  mgrSel.innerHTML=managers.map(m=>'<option value="'+escAttr(m)+'">'+esc(m)+'</option>').join('');
  mgrSel.value=manager&&managers.includes(manager)?manager:(managers[0]||'');
  document.getElementById('erd-date').value=date||TODAY;
  document.getElementById('erd-search').value='';
  reloadBossRouteDayEditor(false);
  document.getElementById('modal-edit-route-day').classList.add('open');
}
function reloadBossRouteDayEditor(preserveCity){
  const citySel=document.getElementById('erd-city');
  const oldCity=preserveCity?(citySel?.value||''):'';
  bossRouteEditSelected=new Set();
  bossRouteEditUnmatched=[];
  const rows=bossRouteEditorRows();
  rows.forEach(r=>{
    const c=matchClientByName(r.client_name);
    if(c)bossRouteEditSelected.add(String(c.id));
    else bossRouteEditUnmatched.push(r);
  });
  const cities=[...new Set(allClients.map(routeCityOfClient).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru'));
  citySel.innerHTML='<option value="">Все города</option>'+cities.map(city=>'<option value="'+escAttr(city)+'">'+esc(city)+'</option>').join('');
  if(oldCity&&cities.some(c=>routeCityKey(c)===routeCityKey(oldCity)))citySel.value=oldCity;
  else{
    const firstMatched=rows.map(r=>matchClientByName(r.client_name)).find(Boolean);
    citySel.value=firstMatched?routeCityOfClient(firstMatched):(cities[0]||'');
  }
  const unmatched=document.getElementById('erd-unmatched');
  if(bossRouteEditUnmatched.length){
    unmatched.style.display='block';
    unmatched.innerHTML='⚠️ В этом дне есть '+bossRouteEditUnmatched.length+' точк(а/и), которые не сопоставлены с карточками клиентов: <b>'+bossRouteEditUnmatched.map(r=>esc(r.client_name)).join(', ')+'</b>. Они будут сохранены и не удалятся автоматически.';
  }else unmatched.style.display='none';
  renderBossRouteDayClients();
}
function bossRouteVisibleClients(){
  const city=document.getElementById('erd-city')?.value||'';
  const q=(document.getElementById('erd-search')?.value||'').trim().toLowerCase();
  return allClients.filter(c=>{
    if(city&&routeCityKey(routeCityOfClient(c))!==routeCityKey(city))return false;
    if(q&&!String(c.name||'').toLowerCase().includes(q)&&!String(c.address||'').toLowerCase().includes(q))return false;
    return true;
  }).sort((a,b)=>{
    const sa=bossRouteEditSelected.has(String(a.id))?0:1;
    const sb=bossRouteEditSelected.has(String(b.id))?0:1;
    return sa-sb||String(a.name||'').localeCompare(String(b.name||''),'ru');
  });
}
function renderBossRouteDayClients(){
  const rows=bossRouteVisibleClients();
  const manager=document.getElementById('erd-manager')?.value||'';
  const out=document.getElementById('erd-results');
  document.getElementById('erd-selected-count').textContent='В маршруте выбрано: '+bossRouteEditSelected.size;
  if(!rows.length){out.innerHTML='<div style="padding:18px;color:var(--sub);font-size:13px">Клиенты не найдены</div>';return;}
  out.innerHTML=rows.map(c=>{
    const checked=bossRouteEditSelected.has(String(c.id));
    const noAddress=!String(c.address||'').trim();
    const foreign=c.manager_name&&c.manager_name!==manager;
    return '<label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-bottom:1px solid var(--border);cursor:pointer">'
      +'<input type="checkbox" '+(checked?'checked ':'')+'onchange="toggleBossRouteClient(\''+c.id+'\',this.checked)" style="width:17px;height:17px;margin-top:2px;flex-shrink:0">'
      +'<span style="flex:1;min-width:0"><span style="font-size:13px;font-weight:600">'+catTag(c.role_type)+' '+esc(c.name)+'</span>'
      +(foreign?'<span class="tag tag-gray" style="margin-left:6px">закреплён: '+esc(c.manager_name)+'</span>':'')
      +'<span style="display:block;font-size:11px;color:'+(noAddress?'var(--am)':'var(--sub)')+';margin-top:3px">📍 '+esc(c.address||'адрес не указан — добавление разрешено, навигация будет доступна после заполнения адреса')+' · '+esc(routeCityOfClient(c))+'</span></span></label>';
  }).join('');
}
function toggleBossRouteClient(clientId,checked){
  if(checked)bossRouteEditSelected.add(String(clientId));
  else bossRouteEditSelected.delete(String(clientId));
  document.getElementById('erd-selected-count').textContent='В маршруте выбрано: '+bossRouteEditSelected.size;
}
function selectAllBossRouteCity(){
  bossRouteVisibleClients().forEach(c=>bossRouteEditSelected.add(String(c.id)));
  renderBossRouteDayClients();
}
function clearBossRouteSelection(){
  const visitedIds=new Set();
  bossRouteEditorRows().filter(r=>r.visited).forEach(r=>{const c=matchClientByName(r.client_name);if(c)visitedIds.add(String(c.id));});
  bossRouteEditSelected=new Set(visitedIds);
  renderBossRouteDayClients();
  if(visitedIds.size)alert('Посещённые точки оставлены в маршруте: '+visitedIds.size+'. Подтверждённый визит удалять из маршрута нельзя.');
}
async function saveBossRouteDay(){
  if(currentProfile?.role!=='boss'){alert('Редактирование маршрута доступно только руководителю.');return;}
  const manager=document.getElementById('erd-manager')?.value||'';
  const date=document.getElementById('erd-date')?.value||'';
  if(!manager||!date){alert('Выберите менеджера и дату.');return;}
  const selectedClients=[...bossRouteEditSelected].map(id=>allClients.find(c=>String(c.id)===String(id))).filter(Boolean);
  if(!selectedClients.length&&!confirm('В маршруте не выбрано ни одного клиента. Убрать все непосещённые точки этого менеджера на '+date+'?'))return;

  const dayAll=allRoutePlans.filter(r=>r.manager_name===manager&&r.visit_date===date);
  const active=dayAll.filter(r=>!r.removed);
  let added=0,removed=0,kept=0,errors=[];
  const handledIds=new Set();

  for(const r of active){
    const c=matchClientByName(r.client_name);
    if(!c){kept++;continue;}
    const cid=String(c.id);
    if(r.visited){bossRouteEditSelected.add(cid);handledIds.add(cid);kept++;continue;}
    if(bossRouteEditSelected.has(cid)&&!handledIds.has(cid)){
      const upd={removed:false,client_name:c.name,city:routeCityOfClient(c)==='Без города'?'':routeCityOfClient(c),region:(typeof window.v224RouteRegion==='function'?window.v224RouteRegion(c):''),address:c.address||'',category:c.role_type||'',approved:false,review_status:'boss_draft',source:'boss_draft'};
      const {error}=await db.from('route_plans').update(upd).eq('id',r.id);
      if(error)errors.push(c.name); else {Object.assign(r,upd);handledIds.add(cid);kept++;}
    }else{
      const {error}=await db.from('route_plans').update({removed:true}).eq('id',r.id);
      if(error)errors.push(r.client_name); else {r.removed=true;removed++;}
    }
  }

  for(const c of selectedClients){
    const cid=String(c.id);
    if(handledIds.has(cid))continue;
    const oldRemoved=dayAll.find(r=>r.removed&&nameLooseMatch(r.client_name,c.name));
    const row={manager_name:manager,visit_date:date,client_name:c.name,city:routeCityOfClient(c)==='Без города'?'':routeCityOfClient(c),region:(typeof window.v224RouteRegion==='function'?window.v224RouteRegion(c):''),address:c.address||'',category:c.role_type||'',approved:false,review_status:'boss_draft',source:'boss_draft',removed:false};
    if(oldRemoved){
      const {error}=await db.from('route_plans').update(row).eq('id',oldRemoved.id);
      if(error)errors.push(c.name); else {Object.assign(oldRemoved,row);added++;handledIds.add(cid);}
    }else{
      const {data,error}=await db.from('route_plans').insert(row).select().single();
      if(error)errors.push(c.name); else if(data){allRoutePlans.push(data);added++;handledIds.add(cid);}
    }
  }

  const {error:approveError}=await db.from('route_plans').update({approved:false,review_status:'boss_draft',source:'boss_draft'}).eq('manager_name',manager).eq('visit_date',date);
  if(!approveError)allRoutePlans=allRoutePlans.map(r=>r.manager_name===manager&&r.visit_date===date?{...r,approved:false,review_status:'boss_draft',source:'boss_draft'}:r);
  closeModal('modal-edit-route-day');
  renderRoutesBoss();buildDashboard();updateRoutesAlertDot();
  alert('День маршрута сохранён в проекте. Финально утверждается весь месяц.\n\nМенеджер: '+manager+'\nДата: '+date+'\nДобавлено: '+added+'\nУбрано: '+removed+'\nСохранено: '+kept+(errors.length?'\n\nНе удалось изменить: '+errors.join(', '):''));
}

// ===== ПЕРЕНОС МАРШРУТА РУКОВОДИТЕЛЕМ (№1) =====
// Двигает точки маршрута (и связанные с клиентом просроченные задачи) на другую
// дату. Нужно, когда менеджер отсутствовал/просит заменить день (например,
// Ачинович просит перенести 7.07 на 9.07) — раньше это можно было сделать только
// вручную в базе, теперь руководитель делает прямо на сайте.
function _askNewDate(promptText,defaultDate){
  const nd=prompt(promptText,defaultDate||TODAY);
  if(!nd)return null;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(nd)){alert('Дата должна быть в формате ГГГГ-ММ-ДД, например '+TODAY);return null;}
  return nd;
}
// Переносит связанные с клиентом просроченные (открытые) задачи на новую дату —
// чтобы после переноса точки её задача не осталась висеть в старом дне.
async function _shiftClientOverdueTasks(clientName,newDate){
  const mc=matchClientByName(clientName);
  if(!mc)return;
  const ids=allTasks.filter(t=>t.client_id===mc.id&&t.source!=='stand_advice'&&isActiveTask(t)&&(t.due_date||'')<newDate).map(t=>t.id);
  if(!ids.length)return;
  await db.from('tasks').update({due_date:newDate}).in('id',ids);
  allTasks=allTasks.map(t=>ids.includes(t.id)?{...t,due_date:newDate}:t);
}
// ВАЖНО: раньше эта функция фильтровала точки ТОЛЬКО по дате и переносила день
// сразу у ВСЕХ менеджеров — если один просил заменить день, уезжали все. Теперь
// перенос всегда привязан к конкретному менеджеру.
// ===== МАССОВЫЙ ПЕРЕНОС ТОЧЕК МАРШРУТА =====
// Отмечаем галочками несколько клиентов и переносим их одной кнопкой.
// Работает внутри одного дня; можно выбирать точки разных менеджеров.
function _pickedRoutes(date){
  return [...document.querySelectorAll('.route-pick[data-day="'+date+'"]:checked')].map(el=>el.value);
}
function updateBulkMoveBar(date){
  const picked=_pickedRoutes(date);
  const bar=document.getElementById('bulkbar_'+date);
  const cnt=document.getElementById('bulkcount_'+date);
  if(!bar)return;
  if(cnt)cnt.textContent=picked.length;
  bar.style.display=picked.length?'flex':'none';
}
function toggleAllRoutePicks(date,checked){
  document.querySelectorAll('.route-pick[data-day="'+date+'"]').forEach(el=>{el.checked=checked;});
  updateBulkMoveBar(date);
}
function clearRoutePicks(date){
  toggleAllRoutePicks(date,false);
}
async function moveSelectedPoints(date){
  if(currentProfile?.role!=='boss'){alert('Перенос маршрута доступен только руководителю.');return;}
  const ids=_pickedRoutes(date);
  if(!ids.length){alert('Не выбрано ни одной точки.');return;}
  const points=allRoutePlans.filter(r=>ids.includes(String(r.id))||ids.includes(r.id));
  const newDate=_askNewDate('Перенести '+ids.length+' выбранных точек с '+date+' на дату (ГГГГ-ММ-ДД):',date);
  if(!newDate)return;
  if(newDate===date){alert('Это та же дата.');return;}
  // Показываем, чьи именно точки переносим — чтобы не задеть чужие по ошибке.
  const mgrs=[...new Set(points.map(p=>p.manager_name).filter(Boolean))];
  if(!confirm('Перенести '+ids.length+' точек с '+date+' на '+newDate+'?\n\nМенеджеры: '+(mgrs.join(', ')||'—')))return;
  await db.from('route_plans').update({visit_date:newDate}).in('id',ids);
  allRoutePlans=allRoutePlans.map(r=>(ids.includes(String(r.id))||ids.includes(r.id))?{...r,visit_date:newDate}:r);
  for(const p of points){await _shiftClientOverdueTasks(p.client_name,newDate);}
  renderRoutesBoss();buildDashboard();updateTasksAlertDot();updateRoutesAlertDot();
  alert('Перенесено точек: '+ids.length+' → '+newDate);
}

async function moveWholeDay(date, mgr){
  if(currentProfile?.role!=='boss'){alert('Перенос маршрута доступен только руководителю.');return;}
  if(!mgr){alert('Не указан менеджер для переноса.');return;}
  const points=allRoutePlans.filter(r=>r.visit_date===date&&r.manager_name===mgr&&!r.removed&&!r.visited);
  if(!points.length){alert('У менеджера «'+mgr+'» в этом дне нет точек для переноса (все посещены или убраны).');return;}
  const newDate=_askNewDate('Перенести '+points.length+' точек менеджера «'+mgr+'» с '+date+' на дату (ГГГГ-ММ-ДД):',date);
  if(!newDate)return;
  if(newDate===date){alert('Это та же дата.');return;}
  if(!confirm('Перенести '+points.length+' точек менеджера «'+mgr+'» с '+date+' на '+newDate+'?\n\nДругих менеджеров это не затронет.'))return;
  const ids=points.map(r=>r.id);
  await db.from('route_plans').update({visit_date:newDate}).in('id',ids);
  allRoutePlans=allRoutePlans.map(r=>ids.includes(r.id)?{...r,visit_date:newDate}:r);
  for(const p of points){await _shiftClientOverdueTasks(p.client_name,newDate);}
  renderRoutesBoss();buildDashboard();updateTasksAlertDot();updateRoutesAlertDot();
  alert('Готово: перенесено точек у «'+mgr+'» — '+points.length+'.');
}
async function moveSinglePoint(rowId){
  if(currentProfile?.role!=='boss'){alert('Перенос маршрута доступен только руководителю.');return;}
  const r=allRoutePlans.find(x=>x.id===rowId);
  if(!r){alert('Точка не найдена.');return;}
  const newDate=_askNewDate('Перенести точку «'+r.client_name+'» с '+r.visit_date+' на дату (ГГГГ-ММ-ДД):',r.visit_date);
  if(!newDate)return;
  if(newDate===r.visit_date){alert('Это та же дата.');return;}
  await db.from('route_plans').update({visit_date:newDate}).eq('id',rowId);
  allRoutePlans=allRoutePlans.map(x=>x.id===rowId?{...x,visit_date:newDate}:x);
  await _shiftClientOverdueTasks(r.client_name,newDate);
  renderRoutesBoss();buildDashboard();updateTasksAlertDot();updateRoutesAlertDot();
  alert('Точка «'+r.client_name+'» перенесена на '+newDate+'.');
}

// ===== ФОРМИРОВАНИЕ МАРШРУТА НА СЛЕДУЮЩИЙ МЕСЯЦ (руководитель) =====
// По логике из "Логика формирования маршрутов.pdf": берём последний
// СОГЛАСОВАННЫЙ маршрут за основу, анализируем результаты (визиты выполнены
// или нет, продажи выросли/упали, есть ли просроченные задачи) и предлагаем
// маршрут на следующий месяц СО СТАТУСОМ "на согласовании" — окончательное
// решение всегда за руководителем (согласовать/изменить/отклонить — уже есть
// в интерфейсе тех же кнопок, что и для маршрутов от менеджеров).
function shiftMonth(ym,delta){
  const [y,m]=ym.split('-').map(Number);
  const d=new Date(y,m-1+delta,1);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
}
function daysInMonth(ym){
  const [y,m]=ym.split('-').map(Number);
  return new Date(y,m,0).getDate();
}

async function generateNextMonthRoute(){
  const btn=document.getElementById('gen-next-month-btn');
  const approvedMonths=[...new Set(allRoutePlans.filter(r=>r.approved&&!r.removed).map(r=>(r.visit_date||'').slice(0,7)))].sort();
  if(!approvedMonths.length){alert('Нет ни одного согласованного маршрута — не от чего оттолкнуться.');return;}
  const baseMonth=approvedMonths[approvedMonths.length-1];
  const targetMonth=shiftMonth(baseMonth,1);

  if(allRoutePlans.some(r=>(r.visit_date||'').startsWith(targetMonth)&&!r.removed)){
    if(!confirm('На '+targetMonth+' уже есть точки маршрута. Сформировать рекомендации рядом с уже существующими точками?'))return;
  } else {
    if(!confirm('Сформировать проект маршрута на '+targetMonth+' на основе согласованного маршрута за '+baseMonth+'? Точки появятся со статусом "на согласовании", ничего не назначится менеджерам без вашего решения.'))return;
  }

  if(btn){btn.disabled=true;btn.textContent='🤖 Формирую...';}

  const baseRows=allRoutePlans.filter(r=>(r.visit_date||'').startsWith(baseMonth)&&!r.removed);
  const byClient={};
  baseRows.forEach(r=>{
    const key=r.manager_name+'|||'+r.client_name;
    (byClient[key]=byClient[key]||[]).push(r);
  });

  const curMonth=TODAY.slice(0,7);
  const prevMonth=shiftMonth(curMonth,-1);
  const dim=daysInMonth(targetMonth);
  const toInsert=[];

  Object.values(byClient).forEach(rows=>{
    const r0=rows[0];
    const mc=matchClientByName(r0.client_name);
    const cat=mc?.role_type||r0.category||'';
    const recommendedCount=Math.max(1,Math.round(30/visitFrequencyDays(cat)));
    const actualCount=rows.length;
    const visitedCount=rows.filter(r=>r.visited).length;
    const missedAll=visitedCount===0;

    let dropSeverely=false, salesReasonPart='';
    if(mc){
      const hist=getClientHistFast(mc);
      const curRev=hist.filter(h=>(h.month||'').startsWith(curMonth)).reduce((s,h)=>s+(h.revenue||0),0);
      const prevRev=hist.filter(h=>(h.month||'').startsWith(prevMonth)).reduce((s,h)=>s+(h.revenue||0),0);
      if(prevRev>0&&curRev<prevRev*0.75){dropSeverely=true;salesReasonPart='продажи упали на '+Math.round((1-curRev/prevRev)*100)+'%';}
    }
    const hasOverdueTasks=mc&&allTasks.some(t=>t.client_id===mc.id&&isActiveTask(t)&&t.due_date<TODAY);

    let newCount=actualCount;
    const reasonParts=[];
    if(recommendedCount>actualCount){newCount=recommendedCount;reasonParts.push('по категории положено '+recommendedCount+' визит(а/ов) в месяц, было '+actualCount);}
    if(missedAll)reasonParts.push('в прошлом месяце ни разу не посетили — приоритет');
    if(dropSeverely){newCount=Math.max(newCount,actualCount+1);reasonParts.push(salesReasonPart);}
    if(hasOverdueTasks)reasonParts.push('есть просроченные задачи — проконтролировать договорённости');
    if(!reasonParts.length)reasonParts.push('оставить как в прошлом месяце — без изменений');
    const reason=reasonParts.join('; ');

    const step=Math.max(1,Math.floor(dim/newCount));
    for(let i=0;i<newCount;i++){
      const day=Math.min(dim,1+i*step);
      const visitDate=targetMonth+'-'+String(day).padStart(2,'0');
      toInsert.push({manager_name:r0.manager_name,visit_date:visitDate,client_name:r0.client_name,city:r0.city,address:r0.address,category:cat,approved:false,review_status:'pending',source:'ai_recommendation',reason});
    }
  });

  for(const row of toInsert){
    const {data}=await db.from('route_plans').insert(row).select().single();
    if(data)allRoutePlans.push(data);
  }

  if(btn){btn.disabled=false;btn.textContent='🤖 Сформировать маршрут на след. месяц';}
  renderRoutesBoss();
  alert('Готово: сформирован проект маршрута на '+targetMonth+' — '+toInsert.length+' точек по '+Object.keys(byClient).length+' клиентам. У каждой точки есть причина (💡) — проверьте и согласуйте как обычно.');
}

async function approveDayRoute(date){
  await db.from('route_plans').update({approved:true,review_status:'approved'}).eq('visit_date',date);
  allRoutePlans=allRoutePlans.map(r=>r.visit_date===date?{...r,approved:true,review_status:'approved'}:r);
  renderRoutesBoss();
}

async function rejectDayRoute(date){
  if(!confirm('Отклонить маршрут на этот день? Менеджер увидит, что нужно всё пересмотреть.'))return;
  await db.from('route_plans').update({approved:false,review_status:'rejected'}).eq('visit_date',date);
  allRoutePlans=allRoutePlans.map(r=>r.visit_date===date?{...r,approved:false,review_status:'rejected'}:r);
  renderRoutesBoss();
}

async function approveAllRoutes(){
  if(!confirm('Согласовать все маршруты на июль?'))return;
  await db.from('route_plans').update({approved:true,review_status:'approved'}).gte('visit_date','2026-07-01').lte('visit_date','2026-07-31');
  allRoutePlans=allRoutePlans.map(r=>({...r,approved:true,review_status:'approved'}));
  renderRoutesBoss();
}

// ===== МОЙ МАРШРУТ (менеджер) =====
let routeStopAddDate = null;

function scrollToTodayRoute(){
  const el=document.getElementById('mr-today-card');
  if(el){el.scrollIntoView({behavior:'smooth',block:'start'});}
  else{alert('На сегодня маршрут не найден');}
}
// v22.7.32: поиск именно по уже составленному маршруту менеджера. На планшете
// он отвечает на вопрос «когда у меня этот клиент?», не смешивая весь справочник.
function filterMyRouteSearch(){
  const input=document.getElementById('mr-client-search'),box=document.getElementById('mr-client-search-results');
  if(!input||!box)return;
  const q=normalizeClientName(input.value||'');
  if(q.length<2){box.style.display='none';box.innerHTML='';return;}
  const myName=currentProfile?.name||'';
  const rows=(allRoutePlans||[]).filter(r=>!r.removed&&String(r.manager_name||'')===myName)
    .filter(r=>normalizeClientName([r.client_name,r.city,r.region,r.address].filter(Boolean).join(' ')).includes(q))
    .sort((a,b)=>String(a.visit_date||'').localeCompare(String(b.visit_date||''))).slice(0,25);
  box.style.display='block';
  box.innerHTML=rows.length?rows.map(r=>'<button type="button" class="mr-route-search-hit" data-route-search-id="'+escAttr(String(r.id||''))+'" style="display:block;width:100%;text-align:left;padding:9px 10px;border:0;border-top:1px solid var(--border);background:#fff;cursor:pointer"><b>'+esc(r.client_name||'Клиент')+'</b><div style="font-size:11px;color:var(--sub);margin-top:2px">📅 '+esc(r.visit_date||'—')+' · '+esc([r.city,r.address].filter(Boolean).join(' · ')||'адрес не указан')+'</div></button>').join(''):'<div style="padding:10px;color:var(--sub);font-size:12px">В маршруте клиента не найдено</div>';
  box.querySelectorAll('.mr-route-search-hit').forEach(btn=>btn.addEventListener('click',()=>scrollMyRoutePlan(btn.dataset.routeSearchId||'')));
}
function scrollMyRoutePlan(routeId){
  const stop=[...document.querySelectorAll('#mr-content [data-route-id]')].find(x=>String(x.getAttribute('data-route-id')||'')===String(routeId||''));
  if(!stop){alert('Точка есть в маршруте, но сейчас не показана в выбранном месяце. Переключите месяц маршрута.');return;}
  stop.scrollIntoView({behavior:'smooth',block:'center'});
  const old=stop.style.boxShadow;stop.style.boxShadow='0 0 0 3px rgba(37,99,235,.35)';setTimeout(()=>{stop.style.boxShadow=old;},2200);
}

function renderMyRoutes(){
  const myName=currentProfile?.name;
  const plans=allRoutePlans.filter(r=>r.manager_name===myName&&!r.removed);
  if(!plans.length){
    document.getElementById('mr-content').innerHTML='<div style="color:var(--sub);padding:20px">Маршрут на июль ещё не загружен</div>';
    return;
  }
  const total=plans.length;
  const visited=plans.filter(r=>r.visited).length;
  const st=r=>r.review_status||(r.approved?'approved':'pending');
  const approved=plans.filter(r=>st(r)==='approved').length;
  document.getElementById('mr-status-bar').innerHTML=`
    <div style="display:flex;gap:10px;flex-wrap:wrap">
      <div class="kpi"><div class="kpi-label">Всего точек</div><div class="kpi-value">${total}</div></div>
      <div class="kpi"><div class="kpi-label">Посещено</div><div class="kpi-value ok">${visited}</div></div>
      <div class="kpi"><div class="kpi-label">Осталось</div><div class="kpi-value ${total-visited>0?'warn':''}">${total-visited}</div></div>
      <div class="kpi"><div class="kpi-label">Статус</div><div class="kpi-value" style="font-size:14px">${approved===total?'✅ Согласован':'🟡 На согласовании'}</div></div>
    </div>`;

  const byDate={};
  plans.forEach(r=>{if(!byDate[r.visit_date])byDate[r.visit_date]=[];byDate[r.visit_date].push(r);});
  const dateLabel=d=>{const dt=new Date(d+'T12:00:00');return dt.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'});};
  const isToday=d=>d===TODAY;
  const isPast=d=>d<TODAY;
  const isEditable=d=>d>=TODAY;

  const standStops=[];
  const routeContent=document.getElementById('mr-content');
  routeContent.innerHTML=Object.entries(byDate).map(([date,rows])=>{
    const todayStyle=isToday(date)?'border-left:4px solid var(--a);':'';
    const pastStyle=isPast(date)&&!isToday(date)?'opacity:0.6;':'';
    const dayStatus=st(rows[0]);
    const allVisited=rows.every(r=>r.visited);
    const todayBtn=isToday(date)?'<button onclick="loadTodayToRoute(\''+date+'\')" class="btn-primary" style="font-size:12px;padding:7px 12px">▶ В маршрут дня</button>':'';
    const doneTag=allVisited?'<span style="font-size:12px;color:var(--g);font-weight:600">✅ Выполнен</span>':dayStatus==='rejected'?'<span style="font-size:12px;color:var(--r);font-weight:600">❌ Отклонён — исправьте</span>':dayStatus==='pending'?'<span style="font-size:12px;color:var(--am);font-weight:600">🟡 На согласовании</span>':'';
    const addBtn=isEditable(date)?'<button onclick="openAddRouteStop(\''+date+'\')" style="padding:7px 11px;background:var(--ab);border:1px solid var(--a);color:var(--at);border-radius:8px;font-size:11px;font-weight:700;cursor:pointer">+ Добавить клиента</button>':'';
    const groupedRows=groupByCity(rows);
    let lastCity=null;
    const rowsHtml=groupedRows.map((r,i)=>{
      const isNetwork=!!r.is_network_point,networkDone=isNetwork&&(r.network_transfer_status==='completed'||r.visited===true);
      const matchedClient=isNetwork?null:clientForRoutePlan(r);
      const clientTasks=matchedClient?allTasks.filter(t=>t.client_id===matchedClient.id&&t.source!=='stand_advice'&&isActiveTask(t)):[];
      const mrTaskId='mrtask_'+r.id;
      const taskLine=isNetwork?'':routeTaskSlot(clientTasks,mrTaskId,r.id,standStops);
      const visitBtn=isNetwork
        ?(networkDone?'<span style="font-size:11px;color:var(--g);font-weight:700">✅ Передача выполнена</span>':date===TODAY?'<button onclick="event.stopPropagation();openNetworkTransfer(\''+r.id+'\')" style="padding:6px 10px;background:#1D4ED8;color:#fff;border:none;border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap">Отметить передачу</button>':'<span style="font-size:11px;color:#1D4ED8;font-weight:700">Запланировано</span>')
        :((!r.visited&&matchedClient)?'<button onclick="event.stopPropagation();openQuickVisit(\''+matchedClient.id+'\',\''+date+'\',\''+r.id+'\')" style="padding:6px 10px;background:var(--a);color:#fff;border:none;border-radius:8px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap">Визит ✍️</button>':'');
      const gpsBtn=(!isNetwork&&matchedClient)?'<button onclick="event.stopPropagation();checkinHere(\''+matchedClient.id+'\',this,\'my-routes\',\''+r.id+'\')" style="padding:6px 9px;background:#fff;color:var(--g);border:1px solid var(--g);border-radius:8px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap">📍 На точке</button>':'';
      const cityNow=(r.city||'—').trim()||'—';
      const cityHeader=cityNow!==lastCity?'<div style="font-size:11px;font-weight:600;color:var(--at);margin:'+(lastCity===null?'0':'8px')+' 0 4px">📍 '+esc(cityNow)+'</div>':'';
      lastCity=cityNow;
      const clickAttr=matchedClient?' onclick="openClient(\''+matchedClient.id+'\')" class="my-route-stop-info" style="cursor:pointer"':' class="my-route-stop-info"';
      const actionButtons='<div class="route-actions">'+visitBtn+gpsBtn+'</div>';
      const title=isNetwork?'🏬 '+esc(r.network_name||r.client_name||'Сеть')+' <span class="tag" style="background:#DBEAFE;color:#1D4ED8">передача · без продаж</span>':catTag(r.category)+' '+esc(r.client_name)+((r.source==='manager'||r.source==='manager_added'||r.manager_added)?' <span class="tag" style="background:var(--ab);color:var(--at)">➕ добавлено менеджером</span>':'');
      const transferLine=isNetwork?(networkDone?'<div style="font-size:11px;color:var(--g);margin-top:4px">Кому: '+esc(r.network_transfer_recipient||'—')+(r.network_transfer_completed_at?' · '+new Date(r.network_transfer_completed_at).toLocaleString('ru-RU'):'')+'</div>':'<div style="font-size:11px;color:#1D4ED8;margin-top:4px">Задача: выполнить передачу на сетевой ТТ и зафиксировать GPS.</div>'):'';
      return cityHeader+'<div class="my-route-stop" data-route-id="'+escAttr(String(r.id||''))+'" style="background:'+(networkDone||r.visited?'var(--gb)':'var(--bg)')+'"><div class="my-route-stop-num" style="background:'+(networkDone||r.visited?'var(--g)':'var(--a)')+'">'+(networkDone||r.visited?'✓':i+1)+'</div><div'+clickAttr+'><div class="my-route-stop-name">'+title+'</div><div class="my-route-stop-address">'+((r.city||r.region||r.address)?'📍 '+[r.city,r.region,r.address].filter(Boolean).map(esc).join(' · '):'⚠️ Адрес не указан')+'</div>'+transferLine+((r.manager_added||r.source==='manager_added')&&r.manager_add_reason?'<div style="font-size:11px;color:var(--at);margin-top:4px">💬 Причина: '+esc(r.manager_add_reason)+'</div>':'')+taskLine+'</div>'+actionButtons+'</div>';
    }).join('');
    return'<div class="card" id="'+(isToday(date)?'mr-today-card':'')+'" style="margin-bottom:10px;'+todayStyle+pastStyle+'"><div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;flex-wrap:wrap;gap:8px"><div><span style="font-size:14px;font-weight:600'+(isToday(date)?';color:var(--a)':'')+'">'+(isToday(date)?'📍 Сегодня · ':'')+dateLabel(date)+'</span><span style="font-size:12px;color:var(--sub);margin-left:6px">'+rows.length+' точек</span></div><div style="display:flex;gap:8px;align-items:center">'+addBtn+todayBtn+doneTag+'</div></div><div style="display:flex;flex-direction:column;gap:6px">'+rowsHtml+'</div></div>';
  }).join('');
  void window.crmStandPhotoReminders?.mergeTasks(routeContent,standStops);
}

function openAddRouteStop(date){
  routeStopAddDate=date;
  document.getElementById('ars-date').textContent=new Date(date+'T12:00:00').toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'});
  document.getElementById('ars-search').value='';
  document.getElementById('ars-results').innerHTML='';
  document.getElementById('ars-results').style.display='none';
  document.getElementById('modal-add-route-stop').classList.add('open');
}

function filterRouteStopAdd(){
  const q=document.getElementById('ars-search').value.toLowerCase();
  const res=document.getElementById('ars-results');
  if(!q){res.style.display='none';return;}
  const myName=currentProfile?.name;
  // Search by legal name or store address: server prevents a duplicate STORE, not a duplicate legal entity.
  const filtered=allClients.filter(c=>c.manager_name===myName&&(c.name.toLowerCase().includes(q)||String(c.address||'').toLowerCase().includes(q))).slice(0,14);
  res.style.display=filtered.length?'block':'none';
  res.innerHTML=filtered.map(c=>'<div style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--border);font-size:13px" onmousedown="addRouteStop(\''+c.id+'\')">'+esc(c.name)+'<div style="font-size:11px;color:var(--sub)">📍 '+esc(c.address||'адрес не указан')+'</div></div>').join('');
}

async function addRouteStop(clientId){
  const c=allClients.find(x=>String(x.id)===String(clientId));
  if(!c)return;
  const res=document.getElementById('ars-results');
  res.style.display='block';
  res.textContent='Загружаю торговые точки…';
  try{
    const {data,error}=await db.rpc('client360_points_for_client_v1',{p_client_id:clientId});
    if(error||!data?.ok)throw error||new Error('Справочник торговых точек недоступен');
    const pts=Array.isArray(data.points)?data.points:[];
    res.replaceChildren();
    const title=document.createElement('div');title.style.cssText='padding:9px;font-weight:700';
    title.textContent='Укажите, куда именно едем: '+c.name;
    res.appendChild(title);
    const make=(label,pointId,warning)=>{
      const btn=document.createElement('button');
      btn.type='button';btn.className='btn-secondary';
      btn.style.cssText='display:block;text-align:left;width:100%;padding:12px;margin:5px 0;white-space:normal';
      btn.textContent=label+(warning?' · '+warning:'');
      btn.onclick=()=>saveRouteStopExactV1(clientId,pointId,btn);
      res.appendChild(btn);
    };
    for(const p of pts)make('📍 '+[p.city,p.address].filter(Boolean).join(', ')+' · '+p.client_name,p.id,!Number.isFinite(Number(p.lat))||p.lat==null?'координаты не выверены':'');
    if(!pts.length)make('⚠️ Добавить ТТ по адресу карточки, на выверение',null,'GPS пока не подтверждён');
    const request=document.createElement('div');request.style.cssText='border:1px solid var(--border);padding:10px;border-radius:8px;margin-top:8px';
    request.innerHTML='<b>Нет нужного магазина?</b><div style="font-size:11px;color:var(--sub)">Предложите новый адрес руководителю. Заявка не создаёт маршрут автоматически.</div>'+
       '<input class="form-input" id="c360-new-city" placeholder="Город" style="margin:5px 0">'+
       '<input class="form-input" id="c360-new-address" placeholder="Улица, дом" style="margin:5px 0">'+
       '<button type="button" class="btn-secondary" id="c360-propose">Отправить ТТ на согласование</button>';
    request.querySelector('#c360-new-city').value=c.city||'';
    request.querySelector('#c360-propose').onclick=async()=>{
       const btn=request.querySelector('#c360-propose');btn.disabled=true;
       try{
         const city=request.querySelector('#c360-new-city').value.trim(),address=request.querySelector('#c360-new-address').value.trim();
         const {data,error}=await db.rpc('client360_request_store_v1',{p_client_id:clientId,p_city:city,p_address:address});
         if(error||!data?.ok)throw error||new Error('Нет подтверждения');
         alert('✅ Заявка на новую торговую точку отправлена. Руководитель проверит адрес.');
       }catch(e){alert('Ошибка заявки: '+(e?.message||e))}
       finally{btn.disabled=false}
    };
    res.appendChild(request);
    const footer=document.createElement('p');footer.style.cssText='font-size:11px;color:var(--sub)';
    footer.textContent='При нескольких адресах выбирайте магазин, а не юрлицо. Неизвестную ТТ передайте руководителю для добавления.';
    res.appendChild(footer);
  }catch(e){res.textContent='Не удалось загрузить торговые точки: '+(e?.message||e);}
}
async function saveRouteStopExactV1(clientId,pointId,btn){
 if(btn?.disabled)return;btn.disabled=true;
 const original=btn.textContent;btn.textContent='Сохраняю адрес…';
 try{
   const {data,error}=await db.rpc('client360_create_route_v1',{p_client_id:clientId,p_point_id:pointId,p_visit_date:routeStopAddDate});
   if(error||!data?.ok)throw error||new Error('Маршрут не сохранён');
   const {data:row,error:readErr}=await db.from('route_plans').select('*').eq('id',data.route_id).single();
   if(readErr)throw readErr;
   if(row)allRoutePlans.push(row);
   closeModal('modal-add-route-stop');
   renderMyRoutes();
 }catch(e){alert('Не удалось добавить торговую точку: '+(e?.message||e));}
 finally{btn.disabled=false;btn.textContent=original;}
}

async function removeRouteStop(rowId,date){
  if(!confirm('Убрать точку из маршрута?'))return;
  await db.from('route_plans').update({removed:true}).eq('id',rowId);
  allRoutePlans=allRoutePlans.map(r=>r.id===rowId?{...r,removed:true}:r);
  const myName=currentProfile?.name;
  await db.from('route_plans').update({review_status:'pending'}).eq('manager_name',myName).eq('visit_date',date);
  allRoutePlans=allRoutePlans.map(r=>r.manager_name===myName&&r.visit_date===date?{...r,review_status:'pending'}:r);
  renderMyRoutes();
}

async function loadTodayToRoute(date){
  const myName=currentProfile?.name;
  const todayPlans=allRoutePlans.filter(r=>r.manager_name===myName&&r.visit_date===date&&!r.removed);
  routeClients=[];
  todayPlans.forEach(r=>{
    if(!r.address||r.address.trim()==='')return; // пропускаем без адреса
    const c=clientForRoutePlan(r);
    if(c&&c.address){
      // One legal entity can have many stores: always use this ROUTE's selected address.
      routeClients.push({...c, city:r.city||c.city||'',address:r.address||c.address||'',route_plan_id:r.id});
    } else {
      // Клиент только в плане — передаём city из плана
      routeClients.push({
        id:'plan_'+r.id,
        name:r.client_name,
        address:r.address,
        city:r.city||'',
        role_type:r.category,
        manager_name:myName,
        route_plan_id:r.id
      });
    }
  });
  routeClients=groupByCity(routeClients);
  goPage('route','Маршрут дня');
  renderRoute();
}
// Календарные даты CRM должны считаться по местному времени пользователя.
// toISOString() переводит дату в UTC и в Беларуси/России мог сдвигать её на
// предыдущий день, из-за чего задачи и следующие контакты ставились неверно.
function toLocalDate(d){
  const y=d.getFullYear();
  const m=String(d.getMonth()+1).padStart(2,'0');
  const day=String(d.getDate()).padStart(2,'0');
  return y+'-'+m+'-'+day;
}
function addLocalDays(dateStr,days){
  const p=String(dateStr||'').split('-').map(Number);
  const d=new Date(p[0],p[1]-1,p[2],12,0,0);
  d.setDate(d.getDate()+days);
  return toLocalDate(d);
}
// v22.7.32: автоматические планы обзвона живут весь месяц, а не 2–3 дня.
// Ручные задачи руководителя со своим сроком этот helper не меняет.
function monthEndDate(dateStr){
  const p=String(dateStr||TODAY).slice(0,10).split('-').map(Number);
  const d=new Date(p[0],p[1],0,12,0,0);
  return toLocalDate(d);
}
function monthEndForYm(ym){
  const p=String(ym||TODAY.slice(0,7)).slice(0,7).split('-').map(Number);
  const d=new Date(p[0],p[1],0,12,0,0);
  return toLocalDate(d);
}
const TODAY = toLocalDate(new Date());
// Загружается лениво отдельным маленьким запросом; отсутствие данных никогда
// не блокирует навигацию или основные разделы CRM.
let allManagerAbsences=[];
function managerAbsenceCovering(manager,date){
  const m=normalizePersonName(manager),d=String(date||TODAY).slice(0,10);
  if(!m||!d)return null;
  return (allManagerAbsences||[]).find(a=>a&&a.status!=='cancelled'&&normalizePersonName(a.manager_name)===m&&String(a.date_from||'')<=d&&String(a.date_to||'')>=d)||null;
}
function routePlanExcusedByAbsence(r){
  return !!(r&&managerAbsenceCovering(r.manager_name,r.visit_date));
}
function taskAbsenceGraceDate(t){
  if(!t?.due_date)return null;
  const manager=normalizePersonName(taskManagerName(t));
  const periods=(allManagerAbsences||[]).filter(a=>a&&a.status!=='cancelled'&&a.status!=='deleted'&&
    normalizePersonName(a.manager_name)===manager).sort((a,b)=>a.date_from.localeCompare(b.date_from));
  const first=periods.find(a=>a.date_from<=t.due_date&&a.date_to>=t.due_date);
  if(!first)return null;
  let end=first.date_to;
  // The next official absence can start before the first overdue day, including after a weekend.
  for(const period of periods){
    if(period.date_to<=end)continue;
    if(period.date_from>addLocalDays(end,3))break;
    end=period.date_to;
  }
  return addLocalDays(end,2);
}
// CRM запущена в рабочую эксплуатацию с 06.07.2026. Более ранние точки
// маршрута относятся к тестовому/подготовительному периоду и не должны
// отображаться как просроченные визиты.
const CRM_WORK_START_DATE = '2026-07-06';
// Период 06–19.07 был пилотным: переносились маршруты, руководители делали
// тестовые записи, а менеджеры осваивали форму. Для честной оценки команды
// визиты, качество заполнения и просрочка маршрутов считаются только с 20.07.
// История до этой даты не удаляется из Supabase, но в KPI и сигналы не входит.
const VISIT_CONTROL_START_DATE = '2026-07-20';
const VISIT_CONTROL_START_LABEL = '20.07.2026';
const ROUTE_CONTROL_START_DATE = '2026-08-13';
const ROUTE_CONTROL_START_LABEL = '13.08.2026';
const VISIT_CONTROL_EXCLUDED_NAMES = new Set(['александр паюшин','сидарович к н']);
function normalizePersonName(name){
  return String(name||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/gi,' ').trim().replace(/\s+/g,' ');
}
function isControlExcludedManager(name){
  const n=normalizePersonName(name);
  if(!n)return false;
  if(VISIT_CONTROL_EXCLUDED_NAMES.has(n))return true;
  const u=(allUsers||[]).find(x=>normalizePersonName(x.name)===n);
  return !!u&&u.role==='boss';
}
function controlPeriodStart(daysBack){
  const rolling=dateDaysAgo(daysBack);
  return rolling>VISIT_CONTROL_START_DATE?rolling:VISIT_CONTROL_START_DATE;
}
// Разовый рубеж очистки старого хвоста задач. Задачи со сроком до этой даты,
// по которым нет отчёта и нет более новой замены, не удаляются: они переходят
// в отдельную папку руководителя «Архив на проверку» и перестают искажать
// текущую просрочку менеджеров.
const TASK_BACKLOG_CUTOFF_DATE = '2026-07-20';
function isLegacyRoutePlan(r){
  return !!r && !!(r.visit_date||'') && (r.visit_date||'') < CRM_WORK_START_DATE;
}
const fmt = n => n >= 1000000 ? (n/1000000).toFixed(2)+'M' : n >= 1000 ? (n/1000).toFixed(0)+'K' : Math.round(n||0).toString();
// Точная сумма с копейками — для задолженности. Менеджер называет клиенту сумму
// к оплате, поэтому "3K" здесь не годится: нужно ровно 3 180,45 BYN.
const fmtMoney = n => (Number(n)||0).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
// Автозадача — созданная системой (после визитов / "Проверить клиентов"), а не
// вручную руководителем. Определяем И по флагу auto_generated, И по метке 🤖 в
// начале текста: старые автозадачи в базе могли быть без флага (создавались до
// его появления), но текст у них всегда начинается с 🤖 — так их тоже ловим.
// Автозадачи НЕ должны попадать в просрочку (её считаем только по ручным задачам).
function isAutoTask(t){
  if(!t)return false;
  if(t.auto_generated)return true;
  const txt=(t.text||'').trim();
  return txt.startsWith('🤖');
}
// Рекомендации со статусом «на согласовании» ещё не являются рабочими задачами.
// Они показываются только в отдельном фильтре руководителя и не засоряют
// дашборд, карточки клиентов и счётчик открытых задач.
function isPendingTask(t){
  return !!t && !t.done && t.review_status==='pending';
}
function isBacklogReviewTask(t){
  return !!t && !t.done && t.review_status==='stale_review';
}
function isActiveTask(t){
  return !!t && !t.done && !isPendingTask(t) && !isBacklogReviewTask(t);
}
// Единая логика рабочих задач. После утверждения ИИ-задача ничем не отличается
// от ручной: она входит в открытые задачи, просрочку, дашборд и сигналы.
function isTaskOverdue(t){
  if(!isActiveTask(t)||!t.due_date)return false;
  if(t.source==='context_assignment')return Date.parse(t.ai_selection_context?.due_at||'')<=Date.now();
  // Автозадачи — рекомендации системы, а не ручное обязательство менеджера.
  // Они могут требовать разбора, но не должны создавать ложную просрочку/KPI-минус.
  if(isAutoTask(t))return false;
  // Если срок попал внутрь официального отсутствия менеджера, задача получает
  // двухдневное окно после возвращения и не превращается в ложную просрочку.
  const grace=taskAbsenceGraceDate(t);
  return (grace||t.due_date)<TODAY;
}
function taskLane(t){
  const s=(String(t?.source||'')+' '+String(t?.text||'')+' '+String(t?.title||'')).toLowerCase();
  if(t?.source==='visit'||s.startsWith('📞')||t?.source==='call')return 'contact';
  if(/просроч|задолж|погаш|оплат/.test(s))return 'debt';
  if(/акци|мерч|выклад/.test(s))return 'promo';
  return 'main';
}
function taskRecency(t){
  return String(t?.updated_at||t?.reviewed_at||t?.created_at||t?.due_date||t?.id||'');
}
// Для одного клиента оставляем одну актуальную задачу каждого типа. Это не
// скрывает долги/звонки/акции, но убирает накопленные старые коммерческие дубли.
function canonicalActiveTasks(rows){
  const keep=new Map(), free=[];
  (rows||[]).filter(isActiveTask).forEach(t=>{
    if(!t.client_id||t.source==='stand_advice'){free.push(t);return;}
    const key=t.client_id+'|'+taskLane(t);
    const prev=keep.get(key);
    if(!prev||taskRecency(t)>taskRecency(prev))keep.set(key,t);
  });
  return free.concat([...keep.values()]);
}

// ===== ЕДИНЫЙ ИСТОЧНИК ПРАВДЫ ДЛЯ ЗАДАЧ И ВИЗИТОВ =====
function taskManagerName(t){
  if(!t)return 'Без менеджера';
  if(t.manager_name)return t.manager_name;
  const byId=allUsers.find(u=>u.id===t.manager_id);
  if(byId&&byId.name)return byId.name;
  const c=allClients.find(x=>x.id===t.client_id);
  return (c&&c.manager_name)||'Без менеджера';
}
function visitManagerName(v){
  if(!v)return '—';
  if(v.manager_name)return v.manager_name;
  const byId=allUsers.find(u=>u.id===v.manager_id);
  if(byId&&byId.name)return byId.name;
  const c=allClients.find(x=>x.id===v.client_id);
  return (c&&c.manager_name)||'—';
}
function visitDate(v){
  return String((v&&v.date)||(v&&v.created_at)||'').slice(0,10);
}
function visitExactKey(v){
  return [
    String(v?.client_id||''),
    visitDate(v),
    String(v?.manager_name||'').trim().toLowerCase(),
    String(v?.result||'').trim().toLowerCase(),
    String(v?.text||'').trim().replace(/\s+/g,' ').toLowerCase()
  ].join('|');
}
function findExistingExactVisit(row){
  const key=visitExactKey(row);
  return allVisits.find(v=>!v.is_duplicate&&visitExactKey(v)===key)||null;
}
function sortVisitsDesc(rows){
  return (rows||[]).slice().sort((a,b)=>visitDate(b).localeCompare(visitDate(a))||String(b.created_at||'').localeCompare(String(a.created_at||'')));
}
function latestClientVisit(clientId){
  return sortVisitsDesc(allVisits.filter(v=>v.client_id===clientId))[0]||null;
}
function visibleVisitsForCurrentUser(){
  const isBoss=currentProfile?.role==='boss';
  const myName=currentProfile?.name||'';
  const rows=isBoss?allVisits:allVisits.filter(v=>v.manager_id===currentUser?.id||visitManagerName(v)===myName);
  // Руководительские тестовые визиты не удаляем из базы, но полностью убираем
  // из рабочего раздела и всех показателей менеджеров.
  return sortVisitsDesc(rows.filter(v=>!isControlExcludedManager(visitManagerName(v))));
}
function weekBounds(dateStr){
  const d=new Date((dateStr||TODAY)+'T00:00:00');
  const day=(d.getDay()+6)%7;
  d.setDate(d.getDate()-day);
  const start=toLocalDate(d);
  d.setDate(d.getDate()+6);
  return {start,end:toLocalDate(d)};
}
function routePlansForCurrentUser(){
  const isBoss=currentProfile?.role==='boss';
  const myName=currentProfile?.name||'';
  return allRoutePlans.filter(r=>
    !r.removed&&!isLegacyRoutePlan(r)&&
    r.review_status!=='pending'&&r.review_status!=='rejected'&&
    (r.visit_date||'')>=ROUTE_CONTROL_START_DATE&&
    !isControlExcludedManager(r.manager_name)&&
    (isBoss||String(r.manager_name||'')===myName)
  );
}
function routePlanId(r){return String((r&&r.id)||'');}
function visitRoutePlanId(v){return String((v&&v.route_plan_id)||'');}
function visitRoutePlan(v){
  const id=visitRoutePlanId(v);
  return id?allRoutePlans.find(r=>routePlanId(r)===id)||null:null;
}
function managerLooseMatch(a,b){
  const x=String(a||'').trim().toLowerCase(), y=String(b||'').trim().toLowerCase();
  return !x||!y||x===y||x.includes(y)||y.includes(x);
}
function routeClientMatchesVisit(r,v){
  if(!r||!v)return false;
  if(r.client_id&&v.client_id&&String(r.client_id)===String(v.client_id))return true;
  const visitClient=v.client_id?allClients.find(x=>String(x.id)===String(v.client_id)):null;
  const routeClient=r.client_id?allClients.find(x=>String(x.id)===String(r.client_id)):matchClientByName(r.client_name);
  if(visitClient&&routeClient&&String(visitClient.id)===String(routeClient.id))return true;
  if(visitClient&&clientNameVariants(visitClient).some(n=>nameLooseMatch(r.client_name,n)))return true;
  return false;
}
function routeTruthIdentity(r){
  const c=r?.client_id?allClients.find(x=>String(x.id)===String(r.client_id)):matchClientByName(r?.client_name||'');
  const clientKey=c?String(c.id):canonicalSalesClientName(r?.client_name||'');
  return [String(r?.manager_name||'').trim().toLowerCase(),String(r?.visit_date||'').slice(0,10),clientKey].join('|');
}
function dedupeRoutePlansForTruth(rows){
  const keep=new Map();
  (rows||[]).forEach(r=>{
    const k=routeTruthIdentity(r);
    const prev=keep.get(k);
    if(!prev||(!prev.linked_visit_id&&r.linked_visit_id)||(!prev.visited&&r.visited))keep.set(k,r);
  });
  return [...keep.values()];
}
function routePlanExplicitlyLinked(r,v){
  if(!r||!v||v.is_duplicate)return false;
  const rid=routePlanId(r);
  const linkedId=String(r.linked_visit_id||'');
  return !!((rid&&visitRoutePlanId(v)===rid)||(linkedId&&String(v.id||'')===linkedId));
}
function routePlanIdentityMatchesVisit(r,v){
  if(!r||!v||v.is_duplicate)return false;
  return visitDate(v)===String(r.visit_date||'').slice(0,10)
    &&managerLooseMatch(r.manager_name,visitManagerName(v))
    &&routeClientMatchesVisit(r,v);
}
function activeRouteRows(rows){
  return (rows||allRoutePlans).filter(r=>!r.removed&&r.review_status!=='pending'&&r.review_status!=='rejected');
}
function routePlanVerified(r, visits, plans){
  const rows=(visits||allVisits).filter(v=>!v.is_duplicate);
  if(rows.some(v=>routePlanExplicitlyLinked(r,v)))return true;
  // Замещающий руководитель/менеджер может закрыть точку отсутствующего
  // сотрудника через карточку покрытия. Такой визит связан route_plan_id и
  // считается выполнением маршрута, но не приписывается отсутствующему лично.
  const abs=managerAbsenceCovering(r?.manager_name,r?.visit_date);
  if(abs&&abs.substitute_name){
    const substitute=normalizePersonName(abs.substitute_name);
    if((allVisits||[]).some(v=>!v.is_duplicate&&normalizePersonName(visitManagerName(v))===substitute&&routePlanExplicitlyLinked(r,v)))return true;
  }
  // Если фактический визит совпал по дате, менеджеру и клиенту, точка посещена.
  return rows.some(v=>routePlanIdentityMatchesVisit(r,v));
}
function visitIsRouteLinked(v,plans){
  if(!v||v.is_duplicate)return false;
  const routeRows=activeRouteRows(plans||allRoutePlans);
  if(routeRows.some(r=>routePlanExplicitlyLinked(r,v)))return true;
  return routeRows.some(r=>routePlanIdentityMatchesVisit(r,v));
}
function dateDaysAgo(days){
  const d=new Date(TODAY+'T00:00:00');
  d.setDate(d.getDate()-days);
  return toLocalDate(d);
}
function routeTruthMetrics(visits, plans){
  const rows=visits||[];
  const routeRows=dedupeRoutePlansForTruth(plans||[]);
  const wb=weekBounds(TODAY);
  const weekVisits=rows.filter(v=>visitDate(v)>=wb.start&&visitDate(v)<=wb.end);
  const weekPlans=routeRows.filter(r=>(r.visit_date||'')>=wb.start&&(r.visit_date||'')<=wb.end);
  const duePlans=weekPlans.filter(r=>(r.visit_date||'')<=TODAY&&!routePlanExcusedByAbsence(r));
  const verifiedWeek=weekPlans.filter(r=>routePlanVerified(r,rows,routeRows));
  const verifiedDue=duePlans.filter(r=>routePlanVerified(r,rows,routeRows));
  const markedOnlyWeek=weekPlans.filter(r=>r.visited&&!routePlanVerified(r,rows,routeRows));
  // Плановые точки, попавшие в зарегистрированный отпуск/больничный, не
  // становятся просрочкой. Если заместитель реально сделал визит/звонок,
  // routePlanVerified выше засчитает покрытие отдельно.
  const overdue=routeRows.filter(r=>(r.visit_date||'')<TODAY&&!routePlanExcusedByAbsence(r)&&!routePlanVerified(r,rows,routeRows));
  const offRouteWeek=weekVisits.filter(v=>!visitIsRouteLinked(v,routeRows));
  return {wb,weekVisits,weekPlans,duePlans,verifiedWeek,verifiedDue,markedOnlyWeek,overdue,offRouteWeek};
}
function visitResultEvidence(v){
  const result=String(v?.result||'').trim();
  const body=String(v?.text||'').trim();
  const structured=[];
  if(v?.goal_achieved)structured.push('оценена цель');
  if(v?.agreements)structured.push('есть договорённости');
  if(v?.client_promise)structured.push('есть действие клиента');
  if(v?.manager_promise)structured.push('есть действие менеджера');
  if(v?.order_received)structured.push('зафиксирован заказ');
  const bodyMeaningful=body.length>=20&&body.toLowerCase()!==result.toLowerCase();
  const ok=!!result&&(structured.length>0||bodyMeaningful);
  const reasons=[];
  if(!result)reasons.push('не выбран итог визита');
  if(!structured.length&&!bodyMeaningful){
    if(body.length<20)reasons.push('описание слишком короткое');
    else if(result&&body.toLowerCase()===result.toLowerCase())reasons.push('описание только повторяет итог');
    reasons.push('нет цели, договорённостей, обязательств или заказа');
  }
  return {ok,result,body,structured,bodyMeaningful,reasons};
}
function visitHasMeaningfulResult(v){return visitResultEvidence(v).ok;}
function visitQualityReview(v){return allVisitQualityReviews.find(x=>String(x.visit_id)===String(v?.id||''))||null;}
function visitQualityIsClosed(v){return !!visitQualityReview(v);}
async function closeVisitQualityIssue(visitId){
  if(currentProfile?.role!=='boss'){alert('Закрыть разбор может только руководитель.');return;}
  const v=allVisits.find(x=>String(x.id)===String(visitId));if(!v)return;
  const comment=prompt('Итог разбора с менеджером: почему визит не дал результата или был заполнен непонятно?')||'';
  if(!comment.trim()){alert('Укажите итог разбора — без комментария сигнал не закрывается.');return;}
  const row={visit_id:String(v.id),reviewer_name:currentProfile?.name||'Руководитель',resolution:comment.trim(),reviewed_at:new Date().toISOString()};
  const {data,error}=await db.from('visit_quality_reviews').upsert(row,{onConflict:'visit_id'}).select().single();
  if(error){alert('Не удалось закрыть разбор: '+error.message);return;}
  allVisitQualityReviews=allVisitQualityReviews.filter(x=>String(x.visit_id)!==String(v.id));
  if(data)allVisitQualityReviews.unshift(data);
  renderVisits();renderAlerts();buildDashboard();updateSignalsAlertDot();
}
async function reopenVisitQualityIssue(visitId){
  if(currentProfile?.role!=='boss'||!confirm('Вернуть этот визит в активный разбор?'))return;
  const {error}=await db.from('visit_quality_reviews').delete().eq('visit_id',String(visitId));
  if(error){alert(error.message);return;}
  allVisitQualityReviews=allVisitQualityReviews.filter(x=>String(x.visit_id)!==String(visitId));
  renderVisits();renderAlerts();buildDashboard();updateSignalsAlertDot();
}
function visitNextActionEvidence(v){
  if(!v)return {ok:false,reasons:['визит не найден']};
  const vd=visitDate(v);
  const directDate=v.next_contact_date&&String(v.next_contact_date)>=vd?String(v.next_contact_date):'';
  const linkedId=v.next_task_id?String(v.next_task_id):'';
  let taskAfter=null,futurePlan=null;
  if(v.client_id){
    taskAfter=allTasks.filter(t=>{
      if(t.client_id!==v.client_id||isPendingTask(t)||isBacklogReviewTask(t))return false;
      const created=String(t.created_at||t.updated_at||'').slice(0,10);
      return created&&created>=vd;
    }).sort((a,b)=>taskRecency(b).localeCompare(taskRecency(a)))[0]||null;
    const c=allClients.find(x=>x.id===v.client_id);
    if(c){
      futurePlan=allRoutePlans.filter(r=>
        !r.removed&&r.review_status!=='pending'&&r.review_status!=='rejected'&&
        (r.visit_date||'')>vd&&managerLooseMatch(r.manager_name,visitManagerName(v))&&nameLooseMatch(r.client_name,c.name)
      ).sort((a,b)=>(a.visit_date||'').localeCompare(b.visit_date||''))[0]||null;
    }
  }
  const ok=!!(linkedId||directDate||taskAfter||futurePlan);
  const reasons=[];
  if(!directDate)reasons.push('не указана дата следующего контакта');
  if(!linkedId&&!taskAfter)reasons.push('после визита не создана задача');
  if(!futurePlan)reasons.push('нет будущей согласованной точки маршрута');
  return {ok,directDate,linkedId,taskAfter,futurePlan,reasons};
}
function visitHasNextAction(v){return visitNextActionEvidence(v).ok;}
function visitMatchesClientForControl(v,c){
  if(!v||!c)return false;
  if(v.client_id&&String(v.client_id)===String(c.id))return true;
  const rp=visitRoutePlan(v);
  if(rp){
    if(rp.client_id&&String(rp.client_id)===String(c.id))return true;
    if(clientNameVariants(c).some(n=>nameLooseMatch(rp.client_name,n)))return true;
  }
  return false;
}
function controlDaysSinceVisit(clientId){
  const c=allClients.find(x=>String(x.id)===String(clientId));
  const rows=allVisits.filter(v=>
    (c?visitMatchesClientForControl(v,c):String(v.client_id)===String(clientId))&&visitDate(v)>=VISIT_CONTROL_START_DATE&&
    !isControlExcludedManager(visitManagerName(v))
  );
  if(rows.length)return Math.max(0,-daysDiff(visitDate(sortVisitsDesc(rows)[0])));
  return Math.max(0,-daysDiff(VISIT_CONTROL_START_DATE));
}
function openVisitQuality(filter){
  visitIssueFilter=filter==='closed'?'closed':'active';
  goPage('visits','История визитов');
  renderVisits();
  setTimeout(()=>document.getElementById('visits-quality-block')?.scrollIntoView({behavior:'smooth',block:'start'}),50);
}
function canonicalTasksForManager(name){
  return canonicalActiveTasks(allTasks.filter(t=>taskManagerName(t)===name));
}
// Одноразово приводим старую базу в порядок: более старые открытые задачи того
// же типа закрываются как заменённые новой. История сохраняется, в просрочку
// они больше не попадают.
async function cleanupDuplicateOpenTasks(){
  if(currentProfile?.role!=='boss')return 0;
  const groups=new Map();
  allTasks.filter(isActiveTask).forEach(t=>{
    if(!t.client_id||t.source==='stand_advice')return;
    const key=t.client_id+'|'+taskLane(t);
    const arr=groups.get(key)||[];arr.push(t);groups.set(key,arr);
  });
  const stale=[];
  groups.forEach(arr=>{
    if(arr.length<2)return;
    arr.sort((a,b)=>taskRecency(b).localeCompare(taskRecency(a)));
    stale.push(...arr.slice(1));
  });
  if(!stale.length)return 0;
  const now=new Date().toISOString();
  const ids=stale.map(t=>t.id);
  for(let i=0;i<ids.length;i+=80){
    const batch=ids.slice(i,i+80);
    const {error}=await db.from('tasks').update({
      done:true,
      done_comment:'Системно закрыта как заменённая более новой актуальной задачей.',
      fact_result:'Заменена более новой актуальной задачей без потери истории.',
      result_achieved:null,
      closed_by:'CRM',
      done_at:now
    }).in('id',batch);
    if(error){console.error('Не удалось закрыть дубли задач',error);return 0;}
  }
  const set=new Set(ids);
  allTasks=allTasks.map(t=>set.has(t.id)?{...t,done:true,done_comment:'Системно закрыта как заменённая более новой актуальной задачей.',fact_result:'Заменена более новой актуальной задачей без потери истории.',result_achieved:null,closed_by:'CRM',done_at:now}:t);
  console.log('Закрыты старые дубли задач:',ids.length);
  return ids.length;
}
// Одноразово отделяем старый незакрытый хвост от текущей работы. Ничего не
// удаляем и не считаем выполненным: руководитель увидит эти задачи в отдельной
// папке и решит — вернуть с новым сроком или закрыть с полноценным отчётом.
async function cleanupLegacyTaskBacklog(){
  if(currentProfile?.role!=='boss')return 0;
  const stale=allTasks.filter(t=>
    !t.done && !isPendingTask(t) && !isBacklogReviewTask(t) &&
    !!t.due_date && t.due_date<TASK_BACKLOG_CUTOFF_DATE &&
    !String(t.fact_result||t.done_comment||'').trim()
  );
  if(!stale.length)return 0;
  const ids=stale.map(t=>t.id);
  for(let i=0;i<ids.length;i+=80){
    const batch=ids.slice(i,i+80);
    const {error}=await db.from('tasks').update({review_status:'stale_review'}).in('id',batch);
    if(error){console.error('Не удалось перенести старые задачи на разбор',error);return 0;}
  }
  const set=new Set(ids);
  allTasks=allTasks.map(t=>set.has(t.id)?{...t,review_status:'stale_review'}:t);
  console.log('Старые задачи перенесены на разбор:',ids.length);
  return ids.length;
}
// Исправляет старое несоответствие: отчёт о выполнении уже сохранён, но флаг
// done по технической причине остался false. Такие задачи считаем выполненными,
// не удаляя отчёт и историю.
async function repairReportedTasks(){
  if(currentProfile?.role!=='boss')return 0;
  const stuck=allTasks.filter(t=>!t.done && (
    String(t.fact_result||'').trim() || String(t.done_comment||'').trim() ||
    t.done_at || t.closed_by
  ));
  if(!stuck.length)return 0;
  const ids=stuck.map(t=>t.id);
  const {error}=await db.from('tasks').update({done:true}).in('id',ids);
  if(error){console.error('Не удалось исправить статусы выполненных задач',error);return 0;}
  const idSet=new Set(ids);
  allTasks=allTasks.map(t=>idSet.has(t.id)?{...t,done:true}:t);
  return ids.length;
}

// Одноразовая очистка старых автоматических рекомендаций. Они создавались
// после визитов и складывались в «Требуют согласования», из-за чего у руководителя
// накапливались сотни карточек. Удаляем только НЕсогласованные автозадачи;
// ручные задачи и запросы менеджеров на перенос срока не затрагиваются.
async function cleanupPendingAutoTasks(){
  if(currentProfile?.role!=='boss')return 0;
  const stale=allTasks.filter(t=>!t.done&&t.review_status==='pending'&&isAutoTask(t));
  if(!stale.length)return 0;
  const ids=stale.map(t=>t.id);
  for(let i=0;i<ids.length;i+=80){
    const batch=ids.slice(i,i+80);
    const {error}=await db.from('tasks').delete().in('id',batch);
    if(error){console.error('Не удалось удалить старые автозадачи',error);return 0;}
  }
  const set=new Set(ids);
  allTasks=allTasks.filter(t=>!set.has(t.id));
  console.log('Удалены старые несогласованные автозадачи:',ids.length);
  return ids.length;
}

// Одноразово убираем старые плановые точки до даты запуска CRM. Используем
// мягкое удаление (removed=true): они исчезают из интерфейса и просрочек,
// но при необходимости остаются восстановимыми в базе. Фактически записанные
// визиты в таблице visits не затрагиваются.
async function cleanupLegacyRoutePlans(){
  if(currentProfile?.role!=='boss')return 0;
  const stale=allRoutePlans.filter(r=>!r.removed&&!r.visited&&isLegacyRoutePlan(r));
  if(!stale.length)return 0;
  const ids=stale.map(r=>r.id);
  for(let i=0;i<ids.length;i+=80){
    const batch=ids.slice(i,i+80);
    const {error}=await db.from('route_plans').update({removed:true}).in('id',batch);
    if(error){console.error('Не удалось убрать старые плановые визиты',error);return 0;}
  }
  const set=new Set(ids);
  allRoutePlans=allRoutePlans.map(r=>set.has(r.id)?{...r,removed:true}:r);
  console.log('Убраны плановые визиты до '+CRM_WORK_START_DATE+':',ids.length);
  return ids.length;
}
// ВАЖНО: сравниваем только календарные даты (без времени суток), иначе из-за
// текущего времени дня расчёт "плавает" и, например, задача на завтра
// может показаться как "сегодня" или наоборот.
const daysDiff = d => {
  if(!d) return 0;
  const a = new Date(d+'T00:00:00');
  const b = new Date(TODAY+'T00:00:00');
  return Math.round((a-b)/86400000);
};

// Нормализация названия клиента: убираем юр.форму, лишние пробелы/кавычки,
// чтобы сопоставлять "Аникогрупп ЧТПУП" из clients с "Аникогрупп" из route_plans
// или разным порядком слов ("ООО Ромашка" vs "Ромашка ООО").
// Безопасно подготавливает строку для вставки в onclick/onmousedown="...('ТЕКСТ')":
// экранирует амперсанд и обратный слэш, одинарную кавычку — для JS-строки,
// двойную кавычку — отдельно, т.к. сам HTML-атрибут в двойных кавычках.
// БАГ, который это чинит: названия клиентов с кавычками (например ООО " Дикол Энерго")
// обрывали атрибут onmousedown на первой же двойной кавычке — клик переставал работать.
// Экранирование текста для вставки в HTML (в отличие от escAttr — не трогает
// переводы строк, нужно для блока «данные, которые видел ИИ»).
function esc(s){
  return String(s==null?'':s)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;');
}

// ===== GPS-КОНТРОЛЬ · ЯДРО =====
// ГЛАВНЫЙ ПРИНЦИП: обвинять можно только по ВЫВЕРЕННОЙ координате торговой точки.
// Координаты из геокодера (Nominatim) в райцентрах Беларуси промахиваются на
// 100-500 м, а иногда бьют в центр деревни. Если включить контроль по ним,
// менеджер будет честно стоять у клиента и получать «НЕ ПОСЕЩЁН». Первая же
// неделя — скандал, потеря доверия к системе, конец проекта.
// Поэтому эталон копим по фактическим замерам и до его появления максимум,
// что говорим, — «данных недостаточно».

const GPS_RADIUS_VERIFIED   = 150;  // эталон (медиана 3+ замеров) — можно судить
const GPS_RADIUS_PARTIAL    = 250;  // 1-2 замера — только «недостаточно данных»
const GPS_RADIUS_GEOCODE    = 400;  // голый геокодер — доверия нет
const GPS_MIN_SAMPLES       = 3;    // сколько замеров нужно для эталона

// Расстояние между точками по формуле гаверсинуса, метры.
function gpsDistance(lat1, lng1, lat2, lng2){
  const R=6371000, rad=Math.PI/180;
  const dLat=(lat2-lat1)*rad, dLng=(lng2-lng1)*rad;
  const a=Math.sin(dLat/2)**2 + Math.cos(lat1*rad)*Math.cos(lat2*rad)*Math.sin(dLng/2)**2;
  return Math.round(2*R*Math.asin(Math.sqrt(a)));
}

// Координата ТТ + радиус геозоны + степень доверия. Всё в одном месте, чтобы
// нигде случайно не сравнить с непроверенной точкой по жёсткому радиусу.
function clientGeofence(c){
  if(!c) return null;
  if(c.gps_lat!=null && c.gps_lng!=null){
    const verified=(c.gps_source==='manual') || (c.gps_samples_cnt||0)>=GPS_MIN_SAMPLES;
    return {
      lat:c.gps_lat, lng:c.gps_lng,
      radius: c.gps_radius || (verified?GPS_RADIUS_VERIFIED:GPS_RADIUS_PARTIAL),
      verified,
      source: verified?'выверено по факту':'мало замеров ('+(c.gps_samples_cnt||0)+')'
    };
  }
  if(c.lat!=null && c.lng!=null){
    return {lat:c.lat, lng:c.lng, radius:GPS_RADIUS_GEOCODE, verified:false, source:'геокодер, не выверено'};
  }
  return null;
}

// Снять текущую координату. Никогда не бросает исключение и не блокирует работу:
// нет GPS — визит всё равно должен сохраниться. Контроль не может быть важнее
// того, ради чего менеджер вообще открыл CRM.
function getGeoNow(timeout){
  return new Promise(resolve=>{
    if(!navigator.geolocation){ resolve(null); return; }
    let done=false;
    const finish=v=>{ if(!done){ done=true; resolve(v); } };
    navigator.geolocation.getCurrentPosition(
      pos=>finish({
        lat:pos.coords.latitude,
        lng:pos.coords.longitude,
        accuracy:pos.coords.accuracy==null?null:Math.round(pos.coords.accuracy),
        speed:pos.coords.speed
      }),
      ()=>finish(null),
      {enableHighAccuracy:true, timeout:(timeout||10000), maximumAge:0}
    );
    setTimeout(()=>finish(null), (timeout||10000)+1000);
  });
}

// Сверка замера с геозоной клиента.
// unverified — это НЕ обвинение. Это честное «мы пока не знаем, где точка».
// Определяем GPS-якорь именно ВЫБРАННОЙ физической ТТ, не юрлица.
// Старый клиентский GPS допустим только при однозначной связи «один клиент → одна ТТ»
// и отсутствии конфликта с актуальной координатой физической точки.
// Исторический снимок route_lat/lng НЕ считается доказательством выверки.
async function gpsResolveRoutePointForVisit(client, route){
  if(!route?.physical_point_id) return route;
  const resolved={...route,gps_anchor_verified:false};
  try{
    const [pointResult,linksResult,peersResult]=await Promise.all([
      db.from('route_physical_points').select('id,city,address,lat,lng').eq('id',route.physical_point_id).maybeSingle(),
      client?.id
        ? db.from('route_physical_point_clients').select('point_id').eq('client_id',client.id).limit(3)
        : Promise.resolve({data:[],error:null}),
      db.from('route_physical_point_clients').select('client_id').eq('point_id',route.physical_point_id).limit(3)
    ]);
    if(pointResult.error||linksResult.error||peersResult.error)
      throw pointResult.error||linksResult.error||peersResult.error;
    const point=pointResult.data;
    // Do not treat a historical route snapshot as a live, verified physical-store anchor.
    resolved.route_lat=point?.lat??null;
    resolved.route_lng=point?.lng??null;
    if(!point||!client) return resolved;
    const gf=clientGeofence(client);
    const linkedPoints=(linksResult.data||[]).map(v=>String(v.point_id));
    const linkedClients=(peersResult.data||[]).map(v=>String(v.client_id));
    const sameText=(x,y)=>String(x||'').trim().toLocaleLowerCase('ru')===String(y||'').trim().toLocaleLowerCase('ru');
    // Client and physical store must be mutually 1:1, with the SAME nonblank address/city.
    // A market, shared legal entity or ambiguous pavilion can never inherit a different store's GPS.
    const exactLink=linkedPoints.length===1&&linkedPoints[0]===String(route.physical_point_id)
      &&linkedClients.length===1&&linkedClients[0]===String(client.id);
    const exactAddress=client.city&&point.city&&client.address&&point.address
      &&sameText(client.city,point.city)&&sameText(client.address,point.address);
    resolved.gps_anchor_linked_exact=!!(exactLink&&exactAddress);
    const sourceVerified=client.gps_verified_at&&gf?.verified
      &&Number.isFinite(Number(gf.lat))&&Number.isFinite(Number(gf.lng));
    if(!exactLink||!exactAddress||!sourceVerified) return resolved;
    if(point.lat!=null&&point.lng!=null&&gpsDistance(Number(point.lat),Number(point.lng),gf.lat,gf.lng)>35){
      resolved.gps_anchor_conflict=true;
      return resolved;
    }
    resolved.gps_anchor_verified=true;
    resolved.gps_anchor_lat=gf.lat;
    resolved.gps_anchor_lng=gf.lng;
    resolved.gps_anchor_radius=gf.radius;
    resolved.gps_anchor_source='client_verified_exact_store_link';
  }catch(error){
    console.warn('GPS-якорь физической ТТ не проверен: визит сохраняется без ложного подтверждения',error);
    resolved.route_lat=null;
    resolved.route_lng=null;
  }
  return resolved;
}

// Чекин — GPS в конкретной геозоне, а НЕ доказательство длительности визита.
// Доказанное пребывание рассчитывает сервер по независимому треку (≥2 точки, ≥2 мин).
function gpsCheckAgainstClient(c, geo, matchedPoint){
  if(!geo) return {status:'no_gps',distance:null,note:'GPS недоступен'};
  if(matchedPoint?.physical_point_id){
    const verified=matchedPoint.gps_anchor_verified===true;
    const lat=verified?matchedPoint.gps_anchor_lat:matchedPoint.route_lat;
    const lng=verified?matchedPoint.gps_anchor_lng:matchedPoint.route_lng;
    if(lat==null||lng==null){
      return {status:'unverified',distance:null,note:matchedPoint.gps_anchor_conflict
        ?'Координаты выбранной ТТ противоречат выверенному якорю — требуется уточнение'
        :'Нет проверенной координаты выбранной торговой точки'};
    }
    const distance=gpsDistance(geo.lat,geo.lng,Number(lat),Number(lng));
    const accuracy=Math.min(Math.max(Number(geo.accuracy)||0,0),200);
    if(!verified){
      return {status:'unverified',distance,note:distance<=250+accuracy
        ?'GPS рядом с выбранной ТТ, но её координаты не выверены'
        :'GPS вне предварительной зоны, координаты ТТ требуют проверки'};
    }
    const allowed=Number(matchedPoint.gps_anchor_radius)||GPS_RADIUS_VERIFIED;
    if(distance<=allowed+accuracy)
      return {status:'confirmed',distance,note:'GPS на месте у выверенной физической ТТ; длительность отдельно проверяется по треку'};
    return {status:'far',distance,note:'Вне выверенной геозоны конкретной ТТ: '+distance+' м'};
  }
  const gf=clientGeofence(c);
  if(!gf) return {status:'unverified',distance:null,note:'у клиента нет координат ТТ'};
  const distance=gpsDistance(geo.lat,geo.lng,gf.lat,gf.lng);
  const accuracy=Math.min(Math.max(Number(geo.accuracy)||0,0),200);
  if(!gf.verified)
    return {status:'unverified',distance,note:'GPS замер получен, но координата клиента ещё не выверена'};
  if(distance<=gf.radius+accuracy)
    return {status:'confirmed',distance,note:'GPS в геозоне выверенной ТТ; длительность отдельно проверяется по треку'};
  return {status:'far',distance,note:'Вне выверенной геозоны: '+distance+' м'};
}

// Записать замер и пересчитать эталон.
// МЕДИАНА, А НЕ СРЕДНЕЕ: один выброс (визит записан уже в машине, за 2 км) не
// должен утащить эталон за собой. Среднее — утащит, медиана — нет.
async function gpsSaveSample(client, geo, source){
  if(!client || !geo) return {ok:false,error:'Нет клиента или координат'};
  // Совсем грубые замеры в эталон не берём — только мусор занесём.
  if(geo.accuracy!=null && geo.accuracy>500){
    return {ok:false,error:'Точность GPS хуже 500 м'};
  }

  const sampleRow={
    client_id:client.id,
    lat:geo.lat,
    lng:geo.lng,
    accuracy:geo.accuracy,
    source:source||'visit',
    taken_by:currentProfile?.name||null
  };

  const {error:insertError}=await db.from('client_gps_samples').insert(sampleRow);
  if(insertError){
    console.error('Замер GPS не сохранён:', insertError);
    return {ok:false,error:insertError.message||'Ошибка записи замера'};
  }

  const {data:samples,error:readError}=await db.from('client_gps_samples')
    .select('lat,lng,taken_at').eq('client_id',client.id);
  if(readError){
    console.error('Замеры GPS не прочитаны:', readError);
    return {ok:false,error:readError.message||'Ошибка чтения замеров'};
  }
  if(!samples||!samples.length){
    return {ok:false,error:'После записи замер не найден'};
  }

  const median=arr=>{
    const s=arr.slice().sort((a,b)=>a-b), m=Math.floor(s.length/2);
    return s.length%2 ? s[m] : (s[m-1]+s[m])/2;
  };
  const valid=samples.filter(s=>Number.isFinite(Number(s.lat))&&Number.isFinite(Number(s.lng)));
  if(!valid.length) return {ok:false,error:'Нет корректных координат для пересчёта'};

  const lat=median(valid.map(s=>Number(s.lat)));
  const lng=median(valid.map(s=>Number(s.lng)));

  // Считаем ДНИ, а не замеры: три точки, снятые за один визит подряд, — это
  // по-прежнему один замер, и эталоном они быть не могут.
  const days=new Set(valid.map(s=>String(s.taken_at||'').slice(0,10)).filter(Boolean)).size;
  const verified=days>=GPS_MIN_SAMPLES;

  const upd={
    gps_lat:lat,
    gps_lng:lng,
    gps_samples_cnt:days,
    gps_source:'samples',
    gps_radius:verified?GPS_RADIUS_VERIFIED:GPS_RADIUS_PARTIAL,
    gps_verified_at:verified?new Date().toISOString():null
  };
  const {error:updateError}=await db.from('clients').update(upd).eq('id',client.id);
  if(updateError){
    console.error('Эталон GPS клиента не обновлён:', updateError);
    return {ok:false,error:updateError.message||'Ошибка обновления клиента'};
  }

  Object.assign(client,upd);
  return {ok:true,days,verified};
}

// Статус координат ТТ в карточке клиента. Менеджер должен видеть, выверена
// точка или нет — иначе «Я на точке» выглядит бессмысленным ритуалом.
function gpsBlock(c){
  const gf=clientGeofence(c);
  if(!gf){
    return '<div style="margin-top:10px;font-size:11px;color:var(--sub)">📡 Координаты ТТ неизвестны. Нажмите «Я на точке», находясь у клиента.</div>';
  }
  const cnt=c.gps_samples_cnt||0;
  if(gf.verified){
    return '<div style="margin-top:10px;font-size:11px;color:var(--g)">📡 Координаты ТТ выверены ('+cnt+' замеров, зона '+gf.radius+' м)</div>';
  }
  return '<div style="margin-top:10px;font-size:11px;color:var(--am)">📡 Координаты ТТ не выверены ('+gf.source+'). Нужно '+GPS_MIN_SAMPLES+' замера с разных дней — сейчас '+cnt+'.</div>';
}

// Ручной чекин. Нужен, чтобы не ждать три визита по важным клиентам и быстро
// набрать эталон. Замер с плохой точностью не берём — лучше ничего, чем мусор.
async function checkinHere(clientId,sourceBtn,returnMode,routePlanId){
  const c=allClients.find(x=>String(x.id)===String(clientId));
  if(!c)return;
  const negotiationReminder=window.crmNegotiations?.beginCheckin(clientId,routePlanId,returnMode);
  const btn=sourceBtn||document.getElementById('checkin-btn');
  const oldText=btn?btn.textContent:'📍 Я на точке';
  if(btn){btn.disabled=true;btn.textContent='📍 Определяю...';}

  const geo=await getGeoNow(12000);
  if(btn){btn.disabled=false;btn.textContent=oldText||'📍 Я на точке';}

  if(!geo){
    alert('Не удалось получить координаты.\n\n'+(window._lastGeoError?'Причина: '+window._lastGeoError+'\n\n':'')+'Android: Настройки → Приложения → Ресанта CRM → Разрешения → Местоположение → Разрешить при использовании и включить точное местоположение.');
    return;
  }
  if(geo.accuracy!=null && geo.accuracy>200){
    alert('Точность GPS слишком низкая (±'+geo.accuracy+' м) — замер не засчитан.\n\nВыйдите на открытое место и попробуйте ещё раз.');
    return;
  }

  const checkinPlan=routePlanId?allRoutePlans.find(r=>String(r.id)===String(routePlanId)):null;
  const checkinPoint=await gpsResolveRoutePointForVisit(c,checkinPlan);
  const chk=gpsCheckAgainstClient(c, geo, checkinPoint);
  // Never mix GPS samples of several physical shops into one legal-entity median.
  const canSample=!checkinPlan?.physical_point_id||checkinPoint?.gps_anchor_linked_exact===true;
  const saved=canSample?await gpsSaveSample(c,geo,'checkin'):{ok:true,skipped:true};
  if(!saved.ok){
    alert('Координаты телефона получены, но CRM не смогла сохранить замер.\n\n'+saved.error+'\n\nСообщите руководителю.');
    return;
  }

  const {error:pointError}=await db.from('gps_points').insert({
    manager_name:c.manager_name||currentProfile?.name||null,
    lat:geo.lat, lng:geo.lng, accuracy:geo.accuracy, source:'checkin'
  });
  if(pointError) console.error('GPS-точка движения не сохранена:',pointError);

  const gf=clientGeofence(c);
  const left=Math.max(0, GPS_MIN_SAMPLES-(c.gps_samples_cnt||0));
  alert((saved.skipped?'📍 Координата получена. GPS конкретной ТТ проверяется отдельно.':'✅ Замер записан (точность ±'+(geo.accuracy||'?')+' м).')+'\n\n'
    + (gf && gf.verified
        ? 'Координаты ТТ выверены.'
        : 'Осталось замеров с других дней: '+left+'.')
    + (chk.distance!=null ? '\n\nРасстояние до текущей точки клиента: '+chk.distance+' м.' : ''));

  if(routePlanId && geo && Number(geo.accuracy)>0 && Number(geo.accuracy)<=60){
    try{window.dispatchEvent(new CustomEvent('resanta-gps360-store-check',{
      detail:{route_plan_id:routePlanId,lat:geo.lat,lng:geo.lng,
        accuracy:Number(geo.accuracy),taken_at:new Date().toISOString(),source:'checkin'}
    }));}catch(e){console.warn('Дополнительное подтверждение ТТ не открылось',e);}
  }
  if(negotiationReminder?.())return;
  if(returnMode==='my-routes')renderMyRoutes();
  else if(returnMode==='route')renderRoute();
  else openClient(clientId);
}

// Дата в человеческом виде: "среда, 15 июля".
// ВАЖНО: раньше эта функция существовала ТОЛЬКО как локальная const внутри
// renderRoutes/renderMyRoute. ИИ-планировщик вызывал dateLabel() из своей
// области видимости — и падал с ReferenceError, поэтому окно «ИИ: задачи на
// маршрут» на шаге 2 молча ничего не показывало. Теперь она глобальная.
function dateLabel(d){
  if(!d) return '';
  const dt=new Date(d+'T12:00:00');
  if(isNaN(dt)) return String(d);
  return dt.toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'});
}

function escAttr(s){
  return String(s==null?'':s)
    .replace(/&/g,'&amp;')
    .replace(/\\/g,'\\\\')
    .replace(/'/g,"\\'")
    .replace(/"/g,'&quot;')
    .replace(/\n/g,' ');
}

// Собирает маст-лист клиента (категории → товары, по годам, дата последней отгрузки)
// из полной истории продаж (purchase_history), сопоставляя клиента по имени.
// ПОЧЕМУ ЧЕРЕЗ ЭТО, А НЕ ЧЕРЕЗ client_purchases/client_purchase_items:
// в тех таблицах детализация по товарам была нормально заполнена только у одного
// клиента (видимо, тестовая заливка), у остальных — "нет детализации". Полная
// история 1С уже загружена в purchase_history, так что считаем прямо из неё.
// Догружает историю закупок ТОЛЬКО по одному клиенту.
// Зачем: вся история — 39 000+ строк (40 запросов подряд), и на планшете при
// слабой связи она регулярно не догружается целиком. Раньше это ломало маст-лист
// ("История закупок ещё не загрузилась"). Теперь, если общая история не подъехала,
// карточка клиента делает ОДИН короткий запрос по своему клиенту — он проходит
// даже на плохой связи. Результат кешируем, чтобы не дёргать базу повторно.
const _clientHistCache = {};
async function _fetchHistoryForOneName(clientName){
  if(!clientName)return [];
  const words=normalizeClientName(clientName).split(/\s+/).filter(Boolean);
  if(!words.length)return [];
  const core=words.reduce((a,b)=>b.length>a.length?b:a);
  for(let attempt=0;attempt<3;attempt++){
    try{
      const {data,error}=await withTimeout(
        crmAuthRetryV236166(()=>db.from('purchase_history').select('*').ilike('client_name','%'+core+'%')),
        15000, 'история закупок клиента'
      );
      if(error)throw error;
      return (data||[]).filter(r=>nameLooseMatch(r.client_name,clientName));
    }catch(e){
      console.error('Попытка '+(attempt+1)+': история клиента не догрузилась',clientName,e);
      if(attempt<2)await new Promise(r=>setTimeout(r,700*(attempt+1)));
    }
  }
  return [];
}
async function fetchClientHistory(clientOrName){
  const c=typeof clientOrName==='object'&&clientOrName?clientOrName:allClients.find(x=>x.name===clientOrName);
  const cacheKey=c?c.name:String(clientOrName||'');
  if(!cacheKey)return [];
  if(_clientHistCache[cacheKey])return _clientHistCache[cacheKey];

  // После миграции purchase_history хранит прямой client_id. Это главный и
  // самый точный способ получить маст-лист объединённого клиента.
  if(c&&c.id){
    try{
      const {data,error}=await withTimeout(
        crmAuthRetryV236166(()=>db.from('purchase_history').select('*').eq('client_id',c.id)),
        15000,'история закупок по client_id'
      );
      if(!error&&(data||[]).length){
        _clientHistCache[cacheKey]=data;
        return data;
      }
    }catch(e){console.warn('Прямой client_id для маст-листа недоступен, использую алиасы',e);}
  }

  const names=clientNameVariants(c||cacheKey);
  const groups=[];
  for(const name of names)groups.push(await _fetchHistoryForOneName(name));
  const rows=_mergeRowsUnique(groups);
  _clientHistCache[cacheKey]=rows;
  return rows;
}

function getClientPurchaseSummary(c){
  if(!c||!c.name) return [];
  // Приоритет — точечно загруженные данные по клиенту (они всегда полные).
  // Общая история используется только как запасной вариант: она может быть
  // загружена частично, и полагаться на неё для маст-листа нельзя.
  const variants=clientNameVariants(c);
  let rows = _clientHistCache[c.name]
    || allPurchaseHistory.filter(r=>variants.some(n=>nameLooseMatch(r.client_name,n)));
  if(!rows.length) return [];
  const byCategory={};
  rows.forEach(r=>{
    const cat=r.category||'Без категории';
    if(!byCategory[cat])byCategory[cat]={category:cat,qty_total:0,revenue_total:0,last_purchase_month:null,years:{},subgroups:{}};
    const g=byCategory[cat];
    const qty=r.qty||0, rev=r.revenue||0;
    g.qty_total+=qty; g.revenue_total+=rev;
    const year=(r.month||'').slice(0,4);
    if(year){
      g.years[year]=g.years[year]||{qty:0,revenue:0};
      g.years[year].qty+=qty; g.years[year].revenue+=rev;
    }
    if((qty||rev)&&(!g.last_purchase_month||r.month>g.last_purchase_month))g.last_purchase_month=r.month;
    const sub=r.subgroup||'Прочее';
    if(!g.subgroups[sub])g.subgroups[sub]={subgroup:sub,qty_total:0,revenue_total:0,last_purchase_month:null,items:{}};
    const sg=g.subgroups[sub];
    sg.qty_total+=qty; sg.revenue_total+=rev;
    if((qty||rev)&&(!sg.last_purchase_month||r.month>sg.last_purchase_month))sg.last_purchase_month=r.month;
    const prod=r.product||'Без наименования';
    if(!sg.items[prod])sg.items[prod]={product_name:prod,qty_total:0,revenue_total:0,last_purchase_month:null};
    const it=sg.items[prod];
    if(!it.skus)it.skus=new Set();
    if(r.sku)it.skus.add(String(r.sku));
    it.qty_total+=qty; it.revenue_total+=rev;
    if((qty||rev)&&(!it.last_purchase_month||r.month>it.last_purchase_month))it.last_purchase_month=r.month;
  });
  return Object.values(byCategory).sort((a,b)=>b.revenue_total-a.revenue_total);
}

// Сопоставляем клиента из маршрута (там только текстовое имя) с карточкой клиента,
// чтобы понимать, есть ли у него открытая задача — для колонки "Задача" в контроле маршрутов
let _clientNameMatchCache=null;
function clientForRoutePlan(route){
  if(!route)return null;
  const explicitIds=[route.client_id,...(route.linked_client_ids||[])].filter(Boolean).map(String);
  for(const id of explicitIds){
    const client=allClients.find(c=>String(c.id)===id);
    if(client)return client;
  }
  return explicitIds.length?null:matchClientByName(route.client_name);
}
function matchClientByName(name){
  if(!_clientNameMatchCache)_clientNameMatchCache=new Map();
  if(_clientNameMatchCache.has(name))return _clientNameMatchCache.get(name);
  const found=allClients.find(c=>nameLooseMatch(c.name,name));
  _clientNameMatchCache.set(name,found||null);
  return found||null;
}
function hasOpenTask(clientId){
  if(!clientId)return false;
  return allTasks.some(t=>t.client_id===clientId&&isActiveTask(t));
}

// ПРОИЗВОДИТЕЛЬНОСТЬ (важно!): эта функция вызывается миллионы раз — история
// закупок 39 000 строк фильтруется по каждому клиенту, и nameLooseMatch дёргает
// её дважды за сравнение. Раньше она на КАЖДЫЙ вызов создавала новый Set и
// прогоняла регэкспы — из-за этого ИИ-планировщик на 14 клиентах вешал браузер
// намертво. Теперь: список юр.форм вынесен наружу, результат кешируется
// (уникальных названий ~1000, а вызовов миллионы — почти всё уходит в кеш).
const _NAME_STOP=new Set(['ооо','одо','уп','чуп','чтуп','чпуп','чтпуп','ип','оао','зао','учп','чп']);
const _normCache=new Map();
function normalizeClientName(s){
  if(!s) return '';
  const key=String(s);
  const hit=_normCache.get(key);
  if(hit!==undefined) return hit;
  // ВАЖНО: JS-регэксп \b не считает кириллицу "словесными" символами, поэтому
  // строка вида /\b(ип|ооо|...)\b/ никогда не находила эти слова в кириллице —
  // юр.форма реально не отрезалась, и клиенты вида "ИП Фамилия" не совпадали
  // с "Фамилия Имя Отчество ИП" (это ломало сопоставление маршрут↔клиент,
  // маст-лист, проверку "есть ли задача" и т.д.). Убираем токенами по пробелам.
  let str=key.trim().toLowerCase().replace(/[«»"'.,\-–—]/g,' ');
  str=str.split(/\s+/).filter(t=>t&&!_NAME_STOP.has(t)).join(' ').trim();
  if(_normCache.size<100000) _normCache.set(key,str);
  return str;
}

// Совпадают ли два названия клиента с учётом разных юр.форм и порядка слов
function nameLooseMatch(a,b){
  if(!a||!b) return false;
  const na=normalizeClientName(a), nb=normalizeClientName(b);
  if(!na||!nb) return false;
  return na===nb || na.includes(nb) || nb.includes(na);
}

// Каноническое имя для привязки продаж из 1С к карточке CRM.
// Убираем юрформу (через normalizeClientName), пробелы и различие ё/е.
// Благодаря этому «АдильхановаТрэйд ЧТУП», «Адильханова Трэйд ИП» и
// «АдильхановаТрэйд» попадают в одну группу, но похожие названия с другими
// словами не склеиваются по неточному вхождению.
function canonicalSalesClientName(s){
  return normalizeClientName(s)
    .replace(/ё/g,'е')
    .replace(/[^a-zа-я0-9]/gi,'');
}

function showResetForm() { document.getElementById('login-form').style.display='none'; document.getElementById('reset-form').style.display='block'; const source=document.getElementById('login-email')?.value?.trim();if(source)document.getElementById('reset-email').value=source; }
function showLoginForm() { document.getElementById('reset-form').style.display='none'; document.getElementById('login-form').style.display='block'; }

// Оборачивает промис таймаутом — чтобы зависший запрос к серверу не вешал
// интерфейс навсегда (кнопка "Входим..." крутилась бесконечно).
function withTimeout(promise, ms, label){
  return Promise.race([
    promise,
    new Promise((_,reject)=>setTimeout(()=>reject(new Error('Превышено время ожидания: '+label)), ms))
  ]);
}

async function doLogin() {
  // На Android Enter + tap (или двойной tap WebView) раньше могли запустить два
  // signInWithPassword одновременно. Это создаёт две сессии и оставляет старый
  // refresh-поток конкурировать с новой сессией. Разрешаем только один login-flight.
  if(crmLoginFlightV236258)return crmLoginFlightV236258;
  crmLoginFlightV236258=(async()=>{
    const email = document.getElementById('login-email').value.trim().toLowerCase();
    const pass = document.getElementById('login-pass').value;
    const err = document.getElementById('login-error');
    const btn = document.getElementById('login-btn');
    err.style.display='none';
    if (!email||!pass){err.textContent='Введите email и пароль';err.style.display='block';return;}
    btn.disabled=true; btn.textContent='Входим...';

    // Останавливаем старый refresh-таймер WebView и локально очищаем только эту
    // вкладку/приложение. Глобальный signOut здесь запрещён: он отзывает сессии
    // пользователя на других устройствах.
    try{db.auth.stopAutoRefresh();}catch(_){}
    crmExplicitSignOutV236258=true;
    try{await db.auth.signOut({scope:'local'});}catch(_){}
    crmExplicitSignOutV236258=false;

    try{
      const {data,error} = await withTimeout(
        db.auth.signInWithPassword({email,password:pass}), 20000, 'вход в систему'
      );
      if (error){
        err.textContent='Неверный email или пароль';err.style.display='block';return;
      }
      currentUser = data.user;
      crmFreshSessionV236258=data.session||null;
      crmFreshSessionUntilV236258=Date.now()+12000;
      try{db.auth.startAutoRefresh();}catch(_){}
      await loadProfileAndStart();
      // После стабильного старта свежий refresh-token больше в guard не нужен.
      setTimeout(()=>{
        if(Date.now()>=crmFreshSessionUntilV236258)crmFreshSessionV236258=null;
      },13000);
    }catch(e){
      console.error('doLogin failed',e);
      err.textContent='Сервер не отвечает. Проверьте интернет и попробуйте снова.';
      err.style.display='block';
    }finally{
      try{db.auth.startAutoRefresh();}catch(_){}
      btn.disabled=false; btn.textContent='Войти';
    }
  })().finally(()=>{crmLoginFlightV236258=null;});
  return crmLoginFlightV236258;
}

let resetBusyUntil=0;
async function doReset() {
  const email = document.getElementById('reset-email').value.trim().toLowerCase();
  const err = document.getElementById('reset-error');
  const info = document.getElementById('reset-info');
  const btn = document.getElementById('reset-btn');
  err.style.display='none'; info.style.display='none';
  if (!email){err.textContent='Введите email';err.style.display='block';return;}
  if(Date.now()<resetBusyUntil){err.textContent='Повторная отправка возможна через минуту. Не нажимайте кнопку несколько раз.';err.style.display='block';return;}
  btn.disabled=true;btn.textContent='Отправляем...';
  try{
    const {error} = await withTimeout(db.auth.resetPasswordForEmail(email,{redirectTo:'https://resanta-crm.by'}),20000,'отправка письма');
    if(error){
      const msg=String(error.message||'').toLowerCase();
      if(msg.includes('rate limit')||msg.includes('email rate')){
        err.innerHTML='Лимит почтовой отправки Supabase временно исчерпан. <strong>Ваш доступ не заблокирован.</strong><br>Обратитесь к руководителю: он установит новый пароль в CRM → Доступы → 🔑 Пароль.';
      }else{
        err.textContent='Не удалось отправить письмо. Обратитесь к руководителю для установки временного пароля.';
      }
      err.style.display='block';return;
    }
    resetBusyUntil=Date.now()+60000;
    info.textContent='✅ Письмо отправлено. Проверьте входящие и папку «Спам».'; info.style.display='block';
  }catch(e){
    err.textContent='Сервис почты сейчас недоступен. Руководитель может установить временный пароль без письма.';err.style.display='block';
  }finally{
    btn.disabled=false;btn.textContent='Отправить письмо со ссылкой';
  }
}

async function doLogout() {
  document.body.classList.remove('crm-auditor-mode');
  await crmLocalSignOutV236258();
  crmShowSignedOutUiV236258();
}


// Dedicated warehouse role enters through existing CRM login and Supabase session.
// Do not start the broad CRM bootstrap (clients, purchases, routes, GPS).
let crmAuditorWarehouseFlightV1=null;
async function crmStartAuditorWarehouseV1(){
  if(String(currentProfile?.role||'').toLowerCase()==='auditor_pending'){
    document.getElementById('login-wrap').style.display='flex';
    document.getElementById('app').style.display='none';
    const e=document.getElementById('login-error');
    if(e){e.textContent='Доступ ревизора ещё не активирован руководителем.';e.style.display='block';}
    return;
  }
  if(crmAuditorWarehouseFlightV1)return crmAuditorWarehouseFlightV1;
  crmAuditorWarehouseFlightV1=(async()=>{
    document.body.classList.add('crm-auditor-mode');
    const calendarNav=document.getElementById('nav-meeting-planner');
    if(calendarNav&&currentUser?.id!=='bcc330b8-9100-4c60-b87f-22a36988fc97')calendarNav.style.display='flex';
    const app=document.getElementById('app');
    document.getElementById('login-wrap').style.display='none';
    if(app)app.style.display='flex';
    const priceNav=document.getElementById('nav-sales-price');
    if(priceNav)priceNav.style.display=window.RESANTA_CRM_SALES_PRICE?.priceOnly(currentProfile)?'flex':'none';
    const name=document.getElementById('user-name');
    if(name)name.textContent=currentProfile.name||currentUser.email;
    const title=document.getElementById('topbar-title');
    if(title)title.textContent='Склад · Витебск';
    if(!document.getElementById('crm-auditor-style-v1')){
      const style=document.createElement('style');style.id='crm-auditor-style-v1';
      style.textContent='body.crm-auditor-mode .nav-item:not(#nav-warehouse-control):not(#nav-meeting-planner):not(#nav-sales-price):not(#nav-connect),body.crm-auditor-mode .bn-item:not(#bn-warehouse-control):not(#bn-connect),body.crm-auditor-mode #nav-section-boss{display:none!important}';
      document.head.appendChild(style);
    }
    // Show an actionable shell before the warehouse scripts and RPCs finish.
    // A slow asset must not leave the auditor staring at an empty CRM.
    const overlay=document.getElementById('loading-overlay');
    if(overlay)overlay.style.display='none';
    let warehousePage=document.getElementById('page-warehouse-control');
    if(!warehousePage){
      warehousePage=document.createElement('div');
      warehousePage.className='page';
      warehousePage.id='page-warehouse-control';
      warehousePage.innerHTML='<div id="wc-v23620"><div class="page-title">Склад</div><div class="card">Загружаем склад… Чаты уже доступны в меню.</div></div>';
      (document.getElementById('main-content')||document.querySelector('.main'))?.appendChild(warehousePage);
    }
    goPage('warehouse-control','Склад · Витебск');
    window.crmConnectAccess136?.refreshForUser?.().catch?.(()=>{});
    const load=async(path,globalName)=>{
      if(window[globalName])return;
      await new Promise((resolve,reject)=>{
        const node=document.createElement('script');
        node.src='./'+path+'?v=auditor-20261030-1&overlimit=20261217c';
        const timer=setTimeout(()=>{node.remove();reject(new Error('Складской модуль загружается слишком долго: '+path));},15000);
        node.onload=()=>{clearTimeout(timer);window[globalName]?resolve():reject(new Error('Модуль склада не запустился: '+path));};
        node.onerror=()=>{clearTimeout(timer);reject(new Error('Не загружен складской модуль: '+path));};
        document.head.appendChild(node);
      });
    };
    try{
      // Original modules, not copies: the same warehouse UI and operations as the director.
      await Promise.all([
        load('assets/36-warehouse-control-v23620.js','RESANTA_WAREHOUSE_CONTROL_V23620'),
        load('assets/94-warehouse-receiving-v236154.js','RESANTA_WAREHOUSE_RECEIVING_V236154')
      ]);
      await window.crmWarehouseControlV1.open(true);
      document.getElementById('crm-auditor-error-v1')?.remove();
    }catch(err){
      const host=warehousePage;
      if(host){
        let warning=document.getElementById('crm-auditor-error-v1');
        if(!warning){warning=document.createElement('div');warning.id='crm-auditor-error-v1';host.prepend(warning)}
        warning.replaceChildren();
        warning.append(document.createTextNode('Ошибка загрузки склада: '+String(err?.message||err)+' '));
        const retry=document.createElement('button');retry.type='button';retry.textContent='Повторить';
        retry.onclick=()=>{warning.remove();setTimeout(()=>crmStartAuditorWarehouseV1(),0)};
        warning.append(retry);
      }
    }
  })().finally(()=>{crmAuditorWarehouseFlightV1=null});
  return crmAuditorWarehouseFlightV1;
}

async function loadProfileAndStart() {
  try {
    const email=String(currentUser?.email||'').trim().toLowerCase();
    const loadProfile=()=>db.from('users').select('*').eq('email',email).maybeSingle();
    let result=null;
    for(const delay of [0,500,1400]){
      if(delay)await new Promise(r=>setTimeout(r,delay));
      result=await crmAuthRetryV236166(loadProfile);
      if(!result?.error)break;
    }
    const {data:profile,error}=result||{};
    if(error) throw error;
    if(!profile){
      // SECURITY: подтверждённое отсутствие активного CRM-профиля — реальный logout.
      await crmLocalSignOutV236258().catch(()=>{});
      currentUser=null;currentProfile=null;
      document.getElementById('login-wrap').style.display='flex';
      document.getElementById('app').style.display='none';
      const err=document.getElementById('login-error');
      if(err){err.textContent='Доступ к CRM отключён. Обратитесь к руководителю.';err.style.display='block';}
      return;
    }
    currentProfile=profile;
    // Company leadership gets its own server-scoped read-only portal.
    // Never run the broad manager/boss bootstrap for this role.
    if(String(profile.role||'').toLowerCase()==='executive_viewer'){
      if(!window.crmCompanyViewer360?.start){
        document.getElementById('app').style.display='none';
        document.getElementById('login-wrap').style.display='flex';
        const e=document.getElementById('login-error');
        if(e){e.style.display='block';e.textContent='Руководящий режим временно недоступен. Обновите страницу.';}
        return;
      }
      await window.crmCompanyViewer360.start(profile);
      return;
    }
    // Auditors use the NORMAL CRM login, never an independent website.
    // The warehouse shell skips sales, clients, GPS and other CRM bootstrap.
    if(['auditor','auditor_pending'].includes(String(profile.role||'').toLowerCase())){
      await crmStartAuditorWarehouseV1();
      return;
    }
    startApp();
  } catch(e) {
    // v23.6.257: временный обрыв сети/проверки профиля больше не уничтожает
    // действующую Supabase-сессию. Менеджеру не надо заново вводить пароль.
    console.error('Profile load failed; session preserved',e);
    let session=null;
    try{session=(await db.auth.getSession()).data?.session||null;}catch(_){}
    if(session?.user)currentUser=session.user;
    if(currentProfile){
      document.getElementById('login-wrap').style.display='none';
      document.getElementById('app').style.display='flex';
      return;
    }
    document.getElementById('login-wrap').style.display='flex';
    document.getElementById('app').style.display='none';
    const err=document.getElementById('login-error');
    if(err){
      err.textContent='Связь с CRM временно прервалась. Сессия сохранена — проверьте интернет и откройте приложение ещё раз, пароль вводить не нужно.';
      err.style.display='block';
    }
  }
}

function clearRestoredMainSearches(){
  // Браузер иногда восстанавливает старый текст поиска (например, «зонт»)
  // после входа или возврата на страницу. Это не фильтр CRM и не клиент.
  ['client-search','rb-search'].forEach(id=>{
    const el=document.getElementById(id);
    if(!el)return;
    el.value='';
    // Уникальное имя на каждую загрузку не даёт браузеру привязать старое значение.
    el.name='crm_'+id.replace(/[^a-z0-9_-]/gi,'_')+'_'+Date.now();
    el.setAttribute('autocomplete','one-time-code');
  });
}

async function startApp() {
  document.body.classList.remove('crm-auditor-mode');
  clearRestoredMainSearches();
  document.getElementById('login-wrap').style.display='none';
  document.getElementById('app').style.display='flex';
  document.getElementById('user-name').textContent = currentProfile?.name||currentUser?.email||'...';
  document.getElementById('topbar-title').textContent = 'CRM · '+(currentProfile?.region||'');
  // Calendar v2: all active CRM accounts except explicitly excluded Nesterov.
  const calendarPilotNav=document.getElementById('nav-meeting-planner');
  if(calendarPilotNav)calendarPilotNav.style.display=(currentUser?.id && currentUser.id!=='bcc330b8-9100-4c60-b87f-22a36988fc97' &&
    currentProfile?.id===currentUser.id && currentProfile?.role!=='auditor_pending')?'flex':'none';
  // Мобильное меню каждый вход настраивается заново по роли.
  const bossBottomIds=['bn-control','bn-managers','bn-routes-boss','bn-users'];
  bossBottomIds.forEach(id=>{const el=document.getElementById(id);if(el)el.style.display='none';});
  ['nav-my-routes','nav-route'].forEach(id=>{const el=document.getElementById(id);if(el)el.style.display='flex';});
  ['bn-my-routes','bn-route'].forEach(id=>{const el=document.getElementById(id);if(el)el.style.display='flex';});

  // v23.6.73 · Акции VIP — постоянный пункт меню.
  // Руководитель и обычные полевые менеджеры видят раздел всегда после загрузки профиля.
  // Triovist-менеджеры исключены и по-прежнему работают только в своём контуре.
  {
    const vipNav=document.getElementById('nav-vip-actions');
    const vipRole=String(currentProfile?.role||'').toLowerCase();
    const vipScope=String(currentProfile?.access_scope||'standard').toLowerCase();
    const vipAllowed=vipRole==='boss'||(vipRole==='manager'&&vipScope!=='triovist');
    if(vipNav)vipNav.style.display=vipAllowed?'flex':'none';
  }

  if (currentProfile?.role==='boss') {
    document.getElementById('nav-section-boss').style.display='block';
    document.getElementById('nav-managers').style.display='flex';
    document.getElementById('nav-control').style.display='flex';
    document.getElementById('nav-routes-boss').style.display='flex';
    document.getElementById('nav-users').style.display=currentProfile?.id==='544fb1e2-ef70-44de-bc62-e0e1596a4bfc'?'flex':'none';
    ['bn-control','bn-managers','bn-routes-boss','bn-users'].forEach(id=>{const el=document.getElementById(id);if(el)el.style.display=id==='bn-users'&&currentProfile?.id!=='544fb1e2-ef70-44de-bc62-e0e1596a4bfc'?'none':'flex';});
    const fdb=document.getElementById('find-dupes-btn');
    if(fdb)fdb.style.display='inline-block';
    // Красный индикатор сигналов теперь включается только по фактическим
    // текущим проблемам после загрузки данных, а не горит постоянно для руководителя.
    // "Мой маршрут" и "Маршрут дня" — личные инструменты менеджера для построения
    // своего рабочего дня. Руководитель сам не ездит по точкам, поэтому эти пункты
    // ему не нужны и только путают — для контроля у него есть "Маршруты"
    // (согласование + план/факт по всем менеджерам).
    document.getElementById('nav-my-routes').style.display='none';
    document.getElementById('nav-route').style.display='none';
    const bnMy=document.getElementById('bn-my-routes'); if(bnMy)bnMy.style.display='none';
    const bnRoute=document.getElementById('bn-route'); if(bnRoute)bnRoute.style.display='none';
    // Для руководителя показываем фильтры по менеджерам вместо "Мои клиенты"
    document.getElementById('chip-mine').style.display='none';
    document.getElementById('chip-rudnev').style.display='flex';
    document.getElementById('chip-achinovich').style.display='flex';
    document.getElementById('chip-shkuran').style.display='flex';
    document.getElementById('tf-pending').style.display='inline-block';
    document.getElementById('tf-stale').style.display='inline-block';
    document.getElementById('tf-noresult').style.display='inline-block';
    document.getElementById('check-closed-btn').style.display='inline-block';
    // ИИ формирует только черновики SMART-задач по согласованному маршруту.
    // Менеджер увидит задачу только после проверки и утверждения руководителем.
    const aiRouteBtn=document.getElementById('ai-week-btn');
    if(aiRouteBtn)aiRouteBtn.style.display='inline-block';
  }
  const nw = addLocalDays(TODAY,7);
  document.getElementById('nt-date').value=nw;
  // Показываем оверлей на время загрузки — без него можно успеть кликнуть в
  // клиента раньше, чем подъедет история закупок, и маст-лист покажется
  // пустым просто из-за того, что данные ещё в пути (см. комментарий у overlay).
  const overlay=document.getElementById('loading-overlay');
  document.getElementById('loading-error').style.display='none';
  document.getElementById('loading-spinner').style.display='block';
  document.getElementById('loading-text').style.display='block';
  overlay.style.display='flex';
  try{
    // PERFORMANCE FINAL ROOT FIX:
    // старт больше не ждёт 13 независимых таблиц одним Promise.all.
    // Для оболочки достаточно профиля + клиентов; остальное догружается
    // через единый Core Data Hub уже после того, как меню стало рабочим.
    if(typeof window.crmFastBootstrapV22733==='function')await window.crmFastBootstrapV22733();
    else await loadData();
  } catch(e){
    console.error('fast bootstrap failed',e);
    showLoadError(e);
    return;
  }
  overlay.style.display='none';
  try{buildDashboard();}catch(e){console.warn('dashboard bootstrap',e);}
  // Всё остальное не входит в критический путь запуска.
  window.crmWarmDashboardV22733?.();
  setTimeout(()=>{try{checkPromoReminders();}catch(_){}},0);
  setTimeout(()=>{try{updateRoutesAlertDot();updateTasksAlertDot();updateSignalsAlertDot();updatePromotionsAlertDot();}catch(_){}},0);
}

// Кнопка "Повторить загрузку" на экране ошибки — просто пробуем загрузить заново.
// Показывает экран ошибки загрузки И САМ ТЕКСТ ОШИБКИ.
// Без этого на телефоне невозможно понять, что сломалось: консоли нет, а
// сообщение "Не удалось загрузить данные" ничего не объясняет. Теперь видно,
// какая именно таблица не открылась и почему (например, нет прав доступа).
function showLoadError(e){
  document.getElementById('loading-spinner').style.display='none';
  document.getElementById('loading-text').style.display='none';
  const detail=document.getElementById('loading-error-detail');
  if(detail){
    const txt=(e&&e.message)?e.message:String(e||'неизвестная ошибка');
    detail.textContent=txt;
    detail.style.display='block';
  }
  document.getElementById('loading-error').style.display='block';
}

// Полный сброс на стороне устройства — для случаев, когда у менеджера на телефоне
// застрял старый кеш и сайт не грузится, а очистить кеш вручную в настройках
// браузера он не может. Чистим всё локальное состояние и перезагружаем начисто.
async function hardReset(){
  if(!confirm('Сбросить кеш и перезайти? Придётся войти в систему заново.'))return;
  try{
    // Выходим из сессии, чтобы не остаться с битым токеном.
    await crmLocalSignOutV236258();
  }catch(e){}
  try{ localStorage.clear(); }catch(e){}
  try{ sessionStorage.clear(); }catch(e){}
  try{
    if(window.caches&&caches.keys){
      const keys=await caches.keys();
      await Promise.all(keys.map(k=>caches.delete(k)));
    }
  }catch(e){}
  // Добавляем метку времени к адресу — браузер точно возьмёт свежую страницу,
  // а не отдаст старую из кеша.
  location.href=location.pathname+'?fresh='+Date.now();
}

async function retryLoad(){
  document.getElementById('loading-error').style.display='none';
  document.getElementById('loading-spinner').style.display='block';
  document.getElementById('loading-text').style.display='block';
  try{
    if(typeof window.crmFastBootstrapV22733==='function')await window.crmFastBootstrapV22733(true);
    else await loadData();
  } catch(e){
    console.error('retryLoad failed',e);
    showLoadError(e);
    return;
  }
  document.getElementById('loading-overlay').style.display='none';
  try{buildDashboard();}catch(_){}
  window.crmWarmDashboardV22733?.();
  setTimeout(()=>{try{checkPromoReminders();updateRoutesAlertDot();updateTasksAlertDot();updateSignalsAlertDot();updatePromotionsAlertDot();}catch(_){}},0);
}

function crmInviteScopeChangedGomelV1(){
  const scope=document.getElementById('invite-scope')?.value;
  if(scope!=='gomel_director')return;
  document.getElementById('invite-name').value='Самойлов Д. С.';
  document.getElementById('invite-email').value='samoilov_ds@resanta.ru';
  document.getElementById('invite-region').value='Гомель';
}
function openInviteUser() {
  document.getElementById('invite-error').style.display='none';
  document.getElementById('invite-success').style.display='none';
  document.getElementById('invite-email').value='';
  document.getElementById('invite-name').value='';
  document.getElementById('invite-password').value='';
  const scope=document.getElementById('invite-scope');
  scope.value='standard';
  const director=scope.querySelector('option[value="gomel_director"]');
  if(director)director.hidden=String(currentUser?.email||'').trim().toLowerCase()!=='payushin_ar@resanta.ru';
  scope.onchange=crmInviteScopeChangedGomelV1;
  document.getElementById('modal-invite').classList.add('open');
}

function authAdminMessage(error,fallback){
  const raw=String(error?.message||error||'');
  if(raw.includes('FunctionsHttpError'))return 'Защищённая функция не отвечает. Проверьте, что Edge Function «crm-user-admin» развёрнута.';
  if(raw.toLowerCase().includes('unauthorized')||raw.includes('401'))return 'Сессия истекла. Выйдите из CRM и войдите заново.';
  return raw||fallback;
}

async function callCrmUserAdmin(body){
  const {data,error}=await withTimeout(db.functions.invoke('crm-user-admin',{body}),25000,'управление доступом');
  if(error){
    let detail='';
    try{const payload=await error.context?.json();detail=payload?.error||'';}catch(_e){}
    throw new Error(detail||authAdminMessage(error,'Не удалось выполнить операцию'));
  }
  if(!data?.ok)throw new Error(data?.error||'Операция не выполнена');
  return data;
}

async function saveInvite() {
  const email = document.getElementById('invite-email').value.trim().toLowerCase();
  const name = document.getElementById('invite-name').value.trim();
  const region = document.getElementById('invite-region').value;
  const access_scope = document.getElementById('invite-scope').value;
  const password = document.getElementById('invite-password').value;
  const errEl = document.getElementById('invite-error');
  const successEl = document.getElementById('invite-success');
  const btn = document.getElementById('invite-btn');
  errEl.style.display='none'; successEl.style.display='none';
  if (!email||!name){errEl.textContent='Заполните имя и email';errEl.style.display='block';return;}
  if(!email.endsWith('@resanta.ru')){errEl.textContent='Разрешены только корпоративные адреса @resanta.ru';errEl.style.display='block';return;}
  if(password.length<10){errEl.textContent='Временный пароль должен содержать минимум 10 символов';errEl.style.display='block';return;}
  if(access_scope==='auditor'&&email!=='sazonov_ks@resanta.ru'){errEl.textContent='Данный тип доступа пока разрешён только Сазонову Кириллу Сергеевичу.';errEl.style.display='block';return;}
  if(access_scope==='gomel_director'&&(email!=='samoilov_ds@resanta.ru'||region!=='Гомель')){errEl.textContent='Для директора Гомеля укажите почту Самойлова и регион Гомель.';errEl.style.display='block';return;}
  btn.disabled=true; btn.textContent='Создаём...';
  try{
    await callCrmUserAdmin({action:'create_user',email,name,region,access_scope,password});
    const {data:profile}=await db.from('users').select('*').eq('email',email).maybeSingle();
    if(profile){allUsers=allUsers.filter(u=>String(u.email).toLowerCase()!==email);allUsers.push(profile);}
    renderUsers();
    successEl.innerHTML='✅ Доступ для <strong>'+esc(name)+'</strong> создан. Передайте сотруднику email и временный пароль.';
    successEl.style.display='block';
    document.getElementById('invite-password').value='';
  }catch(e){
    errEl.textContent=authAdminMessage(e,'Не удалось создать доступ');errEl.style.display='block';
  }finally{
    btn.disabled=false; btn.textContent='Создать доступ';
  }
}

function passwordPolicyOk(value){
  const v=String(value||'');
  return v.length>=10&&/[a-zа-я]/.test(v)&&/[A-ZА-Я]/.test(v)&&/\d/.test(v);
}

function openMyPasswordModal(){
  if(!currentUser?.email){alert('Сессия не найдена. Выйдите и войдите заново.');return;}
  const usernameField=document.getElementById('my-password-username');if(usernameField)usernameField.value=String(currentUser?.email||'').trim().toLowerCase();
  document.getElementById('my-password-current').value='';
  document.getElementById('my-password-new').value='';
  document.getElementById('my-password-repeat').value='';
  document.getElementById('my-password-error').style.display='none';
  document.getElementById('my-password-success').style.display='none';
  document.getElementById('modal-my-password').classList.add('open');
  setTimeout(()=>document.getElementById('my-password-current')?.focus(),50);
}

async function saveMyPassword(){
  const email=String(currentUser?.email||'').trim().toLowerCase();
  const current=document.getElementById('my-password-current').value;
  const password=document.getElementById('my-password-new').value;
  const repeat=document.getElementById('my-password-repeat').value;
  const err=document.getElementById('my-password-error');
  const ok=document.getElementById('my-password-success');
  const btn=document.getElementById('my-password-save-btn');
  err.style.display='none';ok.style.display='none';
  if(!email){err.textContent='Сессия истекла. Выйдите и войдите заново.';err.style.display='block';return;}
  if(!current){err.textContent='Введите текущий пароль.';err.style.display='block';return;}
  if(!passwordPolicyOk(password)){err.textContent='Новый пароль: минимум 10 символов, заглавная и строчная буквы, цифра.';err.style.display='block';return;}
  if(password!==repeat){err.textContent='Новые пароли не совпадают.';err.style.display='block';return;}
  if(password===current){err.textContent='Новый пароль должен отличаться от текущего.';err.style.display='block';return;}
  btn.disabled=true;btn.textContent='Проверяем...';
  try{
    const auth=await withTimeout(db.auth.signInWithPassword({email,password:current}),25000,'проверка текущего пароля');
    if(auth.error)throw new Error('Текущий пароль указан неверно.');
    btn.textContent='Сохраняем...';
    const result=await withTimeout(db.auth.updateUser({password}),25000,'смена пароля');
    if(result.error)throw result.error;
    ok.textContent='✅ Пароль изменён. Следующий вход выполняйте уже с новым паролем.';ok.style.display='block';
    document.getElementById('my-password-current').value='';
    document.getElementById('my-password-new').value='';
    document.getElementById('my-password-repeat').value='';
    window.triovistClearUnexpectedAutofill?.();
    setTimeout(()=>window.triovistClearUnexpectedAutofill?.(),250);
    setTimeout(()=>{if(window.triovistClearUnexpectedAutofill?.())window.renderTriovist?.();},1200);
  }catch(e){
    const msg=String(e?.message||e||'');
    err.textContent=/invalid login credentials/i.test(msg)?'Текущий пароль указан неверно.':(/fetch|network|timeout|сеть|время ожидания/i.test(msg)?'Нет устойчивой связи с сервером. Проверьте интернет и повторите один раз.':msg);
    err.style.display='block';
  }finally{btn.disabled=false;btn.textContent='Сменить пароль';}
}

function openSetPassword(email,name){
  document.getElementById('password-email').value=email;
  const autofillUsername=document.getElementById('password-autofill-username');if(autofillUsername)autofillUsername.value=email;
  document.getElementById('password-user-label').textContent=(name||email)+' · '+email;
  document.getElementById('password-new').value='';
  document.getElementById('password-repeat').value='';
  document.getElementById('password-error').style.display='none';
  document.getElementById('password-success').style.display='none';
  document.getElementById('modal-set-password').classList.add('open');
}

async function saveManagerPassword(){
  const email=document.getElementById('password-email').value.trim().toLowerCase();
  const password=document.getElementById('password-new').value;
  const repeat=document.getElementById('password-repeat').value;
  const err=document.getElementById('password-error');
  const ok=document.getElementById('password-success');
  const btn=document.getElementById('password-save-btn');
  err.style.display='none';ok.style.display='none';
  if(password.length<10){err.textContent='Пароль должен содержать минимум 10 символов';err.style.display='block';return;}
  if(password!==repeat){err.textContent='Пароли не совпадают';err.style.display='block';return;}
  btn.disabled=true;btn.textContent='Сохраняем...';
  try{
    await callCrmUserAdmin({action:'set_password',email,password});
    ok.textContent='✅ Новый пароль установлен. Пользователь может войти сразу.';ok.style.display='block';
    document.getElementById('password-new').value='';document.getElementById('password-repeat').value='';
  }catch(e){err.textContent=authAdminMessage(e,'Не удалось установить пароль');err.style.display='block';}
  finally{btn.disabled=false;btn.textContent='Установить пароль';}
}

function renderUsers() {
  if(window.crmAccess360?.render)return window.crmAccess360.render();
  if (!allUsers.length){document.getElementById('users-list').innerHTML='<div style="color:var(--sub);font-size:14px;padding:20px;text-align:center">Пользователей пока нет</div>';return;}
  document.getElementById('users-list').innerHTML = allUsers.map(u=>'<div class="user-row"><div class="user-info"><div class="user-email-text">'+esc(u.name||'—')+'<span class="user-role-badge '+(u.role==='boss'?'role-boss':'role-manager')+'">'+(u.role==='boss'?'👑 Руководитель':u.role==='auditor'?'🔎 Ревизор':u.role==='auditor_pending'?'🔎 Ревизор (ожидает активации)':'👤 Менеджер')+'</span></div><div class="user-meta">'+esc(u.email)+' · '+esc(u.region||'—')+(u.access_scope==='triovist'?' · Триовист':'')+'</div></div><div style="display:flex;gap:4px;align-items:center"><button onclick="openSetPassword(&quot;'+escAttr(u.email)+'&quot;,&quot;'+escAttr(u.name||'')+'&quot;)" style="border:1px solid var(--border);background:#fff;color:var(--a);cursor:pointer;font-size:12px;padding:7px 10px;border-radius:7px" title="Установить новый пароль без email">🔑 Пароль</button><button onclick="deleteUserAccess(&quot;'+escAttr(u.email)+'&quot;)" style="border:none;background:none;color:var(--r);cursor:pointer;font-size:12px;padding:6px 10px" title="Полностью отключить доступ: Auth + профиль CRM">🗑</button></div></div>').join('');
}

// Полное отключение доступа выполняется только сервером:
// Auth-пользователь + профиль CRM удаляются одной операцией руководителя.
async function deleteUserAccess(email){
  if(!confirm('Полностью отключить доступ «'+email+'»?\n\nБудет удалён логин Supabase Auth и профиль CRM. Пользователь больше не сможет войти.'))return;
  try{
    await callCrmUserAdmin({action:'delete_user',email});
    allUsers=allUsers.filter(u=>String(u.email||'').toLowerCase()!==String(email||'').toLowerCase());
    renderUsers();
  }catch(e){
    alert(authAdminMessage(e,'Не удалось отключить доступ пользователя'));
  }
}

// Supabase по умолчанию отдаёт максимум 1000 строк на один select() —
// для больших таблиц (например purchase_history, ~39 000 строк) нужно
// дозапрашивать страницами, иначе тихо обрежется на первой тысяче строк
// (и достанутся данные только первого по порядку клиента).
// ВАЖНО (баг планшета): на медленном/нестабильном мобильном интернете запрос
// страницы может оборваться. Раньше при ЛЮБОЙ ошибке делался break и возвращался
// частичный/пустой список — молча, будто всё загрузилось. Из-за этого на планшете
// у части клиентов маст-лист был пустым, хотя на компе всё грузилось. Теперь
// каждую страницу пробуем несколько раз, а если так и не вышло — бросаем ошибку,
// чтобы наверху показать понятное сообщение "обновите страницу", а не тишину.
async function loadAllRows(table){
  const pageSize=1000;

  // v23.6.339: purchase_history is the only very large table in the interactive CRM.
  // Preserve the exact same rows/business logic, but fetch deterministic id pages
  // four at a time instead of ~45 sequential network round-trips.
  if(table==='purchase_history'){
    const fetchPage=async(from,withCount=false)=>{
      let lastErr=null;
      for(let attempt=0;attempt<3;attempt++){
        try{
          const factory=()=>db.from(table)
            .select('*',withCount?{count:'exact'}:undefined)
            .order('id',{ascending:true})
            .range(from,from+pageSize-1);
          const res=await withTimeout(crmAuthRetryV236166(factory),20000,'таблица '+table);
          if(res.error){lastErr=res.error;await new Promise(r=>setTimeout(r,600*(attempt+1)));continue;}
          return {data:res.data||[],count:res.count};
        }catch(e){
          lastErr=e;
          if(/Сессия CRM завершена|Не удалось обновить сессию CRM|refresh token/i.test(String(e?.message||e)))break;
          await new Promise(r=>setTimeout(r,600*(attempt+1)));
        }
      }
      console.error('loadAllRows('+table+') не догрузилась на смещении '+from,lastErr);
      const msg=lastErr?.message||lastErr?.hint||JSON.stringify(lastErr);
      const err=new Error('Таблица "'+table+'": '+msg);err.table=table;err.dbError=lastErr;throw err;
    };

    const first=await fetchPage(0,true);
    const total=Number(first.count);
    if(!Number.isFinite(total)||total<=pageSize)return first.data;
    const offsets=[];for(let from=pageSize;from<total;from+=pageSize)offsets.push(from);
    const pages=[first.data],CONCURRENCY=4;
    for(let i=0;i<offsets.length;i+=CONCURRENCY){
      const batch=offsets.slice(i,i+CONCURRENCY);
      const got=await Promise.all(batch.map(from=>fetchPage(from,false)));
      got.forEach(x=>pages.push(x.data));
      // Yield between batches so navigation/taps stay responsive on tablets.
      await new Promise(r=>setTimeout(r,0));
    }
    const rows=pages.flat();
    if(rows.length<total)throw new Error('Таблица "'+table+'": ожидалось '+total+' строк, получено '+rows.length);
    return rows;
  }

  let all=[],from=0;
  while(true){
    let data=null,lastErr=null;
    for(let attempt=0;attempt<3;attempt++){
      try{
        const res=await withTimeout(
          crmAuthRetryV236166(()=>db.from(table).select('*').range(from,from+pageSize-1)),
          20000,'таблица '+table
        );
        if(res.error){lastErr=res.error;await new Promise(r=>setTimeout(r,600*(attempt+1)));continue;}
        data=res.data;lastErr=null;break;
      }catch(e){
        lastErr=e;
        if(/Сессия CRM завершена|Не удалось обновить сессию CRM|refresh token/i.test(String(e?.message||e)))break;
        await new Promise(r=>setTimeout(r,600*(attempt+1)));
      }
    }
    if(lastErr){
      console.error('loadAllRows('+table+') не догрузилась на смещении '+from,lastErr);
      const msg=lastErr.message||lastErr.hint||JSON.stringify(lastErr);
      const err=new Error('Таблица "'+table+'": '+msg);err.table=table;err.dbError=lastErr;throw err;
    }
    if(!data||!data.length)break;
    all=all.concat(data);
    if(data.length<pageSize)break;
    from+=pageSize;
  }
  return all;
}


// ===== v22.7.3: быстрый вход, кеш продаж и отложенная аналитика =====
const V2273_CACHE_DB='resanta_crm_cache_v2273';
const V2273_CACHE_STORE='datasets';
let v2273HistoryNeedsRefresh=true;
let v2273BackgroundPromise=null;
const v2273FeatureState={};

function v2273OpenCacheDb(){
  return new Promise((resolve,reject)=>{
    if(!window.indexedDB){resolve(null);return;}
    const req=indexedDB.open(V2273_CACHE_DB,1);
    req.onupgradeneeded=()=>{const d=req.result;if(!d.objectStoreNames.contains(V2273_CACHE_STORE))d.createObjectStore(V2273_CACHE_STORE);};
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
}
async function v2273CacheGet(key){
  try{const d=await v2273OpenCacheDb();if(!d)return null;return await new Promise((resolve,reject)=>{const tx=d.transaction(V2273_CACHE_STORE,'readonly'),r=tx.objectStore(V2273_CACHE_STORE).get(key);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});}
  catch(e){console.warn('v22.7.3 cache read',e);return null;}
}
async function v2273CacheSet(key,value){
  try{const d=await v2273OpenCacheDb();if(!d)return false;await new Promise((resolve,reject)=>{const tx=d.transaction(V2273_CACHE_STORE,'readwrite');tx.objectStore(V2273_CACHE_STORE).put(value,key);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});return true;}
  catch(e){console.warn('v22.7.3 cache write',e);return false;}
}
function v2273ImportStamp(rows){
  return (rows||[]).map(r=>[r.source||r.import_type||r.table_name||'',r.updated_at||r.completed_at||r.finished_at||r.last_success_at||r.imported_at||r.created_at||'',r.rows_count||r.row_count||''].join('|')).sort().join('||');
}
function v2273ResetHistoryIndexes(){_phClientMatchCache=null;_phNameSet=null;_clientAliasesById=null;_phHistIndex=null;_phHistKeys=null;_phHistByClientId=null;}
let v22722RevenueRebuildToken=0;
function v2273ApplyRevenueFromHistory(){
  // v22.7.22: пересчёт оборотов больше никогда не блокирует главный поток.
  // clients.revenue_total уже приходит из БД; историю пересчитываем только тихо,
  // небольшими порциями после фактической загрузки purchase_history.
  v2273ResetHistoryIndexes();
  if(!Array.isArray(allPurchaseHistory)||!allPurchaseHistory.length)return;
  const token=++v22722RevenueRebuildToken,rows=(allClients||[]).slice();let i=0;
  const step=()=>{
    if(token!==v22722RevenueRebuildToken)return;
    const end=Math.min(i+20,rows.length);
    for(;i<end;i++){const c=rows[i],hist=getClientHistFast(c);if(hist.length){const actual=hist.reduce((sum,r)=>sum+(Number(r.revenue)||0),0);if(actual>0)c.revenue_total=actual;}}
    if(i<rows.length){if(typeof requestIdleCallback==='function')requestIdleCallback(step,{timeout:800});else setTimeout(step,16);}
    else allClients.sort((a,b)=>(Number(b.revenue_total)||0)-(Number(a.revenue_total)||0));
  };
  if(typeof requestIdleCallback==='function')requestIdleCallback(step,{timeout:1200});else setTimeout(step,50);
}
function v2273Status(text,kind='loading'){
  window.dispatchEvent(new CustomEvent('resanta-v2273-status',{detail:{text:text||'',kind}}));
}
function v2273RenderActive(){
  const p=document.getElementById('app')?.dataset?.activePage||'dashboard';
  crmSchedulePageHook(p,()=>{try{
    if(p==='dashboard')buildDashboard();else if(p==='clients')renderClients();else if(p==='tasks')renderTasks();else if(p==='visits')renderVisits();else if(p==='alerts')renderAlerts();else if(p==='sales')renderSales();else if(p==='abc')renderABC();else if(p==='managers')renderManagers();else if(p==='control')renderControl();else if(p==='debt')renderDebt();else if(p==='promotions')renderPromotions();else if(p==='budgets')renderBudgetsPage();else if(p==='vip')renderVip();
  }catch(e){console.warn('v22.7.3 active rerender',e);}},10);
}
async function v2273Soft(name,fallback=[]){try{return await loadAllRows(name);}catch(e){console.warn('v22.7.3 '+name,e);return fallback;}}
async function v2273EnsureFeature(feature){
  if(v2273FeatureState[feature]?.loaded)return true;
  if(v2273FeatureState[feature]?.promise)return v2273FeatureState[feature].promise;
  const promise=(async()=>{
    if(feature==='tasks-stock'){
      [allStock,allPrice]=await Promise.all([v2273Soft('stock_balances',[]),v2273Soft('price_list',[])]);
    }else if(feature==='client-details'){
      const [p,pi,photos]=await Promise.all([v2273Soft('client_purchases',[]),v2273Soft('client_purchase_items',[]),v2273Soft('client_photos',[])]);
      allPurchases=p;allPurchaseItems=pi;allClientPhotos=photos.sort((a,b)=>(b.created_at||'').localeCompare(a.created_at||''));
    }else if(feature==='promotions'){
      const r=await Promise.all([v2273Soft('promotions',[]),v2273Soft('promotion_budgets',[]),v2273Soft('promotion_budget_movements',[]),v2273Soft('promotion_photos',[]),v2273Soft('promotion_budget_audit',[])]);
      allPromotions=dedupePromotionRows(r[0]);allPromotionBudgets=r[1];allPromotionBudgetMovements=r[2];allPromotionPhotos=r[3];allPromotionBudgetAudit=r[4];
      allPromotions.sort((a,b)=>String(b.start_date||'').localeCompare(String(a.start_date||'')));allPromotionBudgets.sort((a,b)=>String(b.period_start||'').localeCompare(String(a.period_start||'')));allPromotionPhotos.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
    }else if(feature==='debt'){
      [allClientDebt,allDebtComments]=await Promise.all([v2273Soft('client_debt',[]),v2273Soft('debt_comments',[])]);allDebtComments.sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||'')));
    }else if(feature==='vip'){
      allVipSales=await v2273Soft('vip_sales',[]);allVipPromotions=[];
    }
    v2273FeatureState[feature]={loaded:true,promise:null};return true;
  })().catch(e=>{v2273FeatureState[feature]={loaded:false,promise:null};throw e;});
  v2273FeatureState[feature]={loaded:false,promise};return promise;
}
async function v2273StartBackgroundLoad(){
  // v22.7.22: после входа НЕ запускаем автоматически ни purchase_history,
  // ни остатки, ни прайс, ни карточки клиентов. Всё тяжёлое строго lazy.
  if(v2273BackgroundPromise)return v2273BackgroundPromise;
  v2273BackgroundPromise=Promise.resolve(true);
  return v2273BackgroundPromise;
}
window.v2273EnsureFeature=v2273EnsureFeature;
window.v2273StartBackgroundLoad=v2273StartBackgroundLoad;

async function loadData(){
  v2273ResetHistoryIndexes();_clientNameMatchCache=null;
  const soft=async(name,fallback=[])=>{try{return await loadAllRows(name);}catch(e){console.warn('Таблица '+name+' не блокирует вход',e);return fallback;}};
  const clientsReq=db.from('clients').select('*').order('revenue_total',{ascending:false}).limit(1000);
  const usersReq=db.from('users').select('*');
  const [clientsRes,tasks,visits,usersRes,routes,negotiations,aliases,quality,routeReviews,partial,kpi,imports,vips]=await Promise.all([
    clientsReq,
    loadAllRows('tasks'),
    soft('visits',[]),
    usersReq,
    loadAllRows('route_plans'),
    soft('negotiations',[]),
    soft('client_aliases',[]),
    soft('visit_quality_reviews',[]),
    soft('visit_route_reviews',[]),
    soft('task_partial_reviews',[]),
    soft('manager_kpi_plans',[]),
    soft('crm_import_status',[]),
    soft('vip_sales',[])
  ]);
  if(clientsRes.error)throw clientsRes.error;if(usersRes.error)console.warn('users',usersRes.error);
  allClients=(clientsRes.data||[]).filter(c=>!clientIsArchived(c));
  const activeClientIds=new Set(allClients.map(c=>String(c.id)));
  allTasks=(tasks||[]).filter(t=>!t.client_id||activeClientIds.has(String(t.client_id))).sort((a,b)=>(a.due_date||'').localeCompare(b.due_date||''));
  allVisits=(visits||[]).filter(v=>!v.is_duplicate).sort((a,b)=>(b.created_at||'').localeCompare(a.created_at||''));
  allUsers=usersRes.data||[];
  allRoutePlans=(routes||[]).sort((a,b)=>(a.visit_date||'').localeCompare(b.visit_date||''));
  allNegotiations=negotiations||[];allClientAliases=aliases||[];allVisitQualityReviews=quality||[];allVisitRouteReviews=routeReviews||[];allTaskPartialReviews=partial||[];allManagerKpiPlans=kpi||[];allImportStatus=imports||[];
  allVipSales=vips||[];allVipPromotions=[];v2273FeatureState.vip={loaded:true,promise:null};
  _clientAliasesById=null;

  // v22.7.22: на старте вообще не читаем 39k+ purchase_history даже из IndexedDB.
  // История появится только при первом открытии аналитики/маст-листа через один
  // общий загрузчик. Поэтому полноэкранный loading-overlay больше не зависит от неё.
  allPurchaseHistory=[];v2273HistoryNeedsRefresh=true;
  allPurchases=[];allPurchaseItems=[];allClientPhotos=[];allPromotions=[];allPromotionBudgets=[];allPromotionBudgetMovements=[];allPromotionPhotos=[];allPromotionBudgetAudit=[];allClientDebt=[];allDebtComments=[];allStock=[];allPrice=[];

  // Сервисные очистки запускаем заметно позже и не ждём их при входе.
  setTimeout(()=>Promise.allSettled([repairReportedTasks(),cleanupPendingAutoTasks(),cleanupDuplicateOpenTasks(),cleanupLegacyTaskBacklog(),cleanupLegacyRoutePlans()]).then(()=>{updateTasksAlertDot?.();updateRoutesAlertDot?.();}),2500);
}

function goToTasksFiltered(filter){
  taskFilter=filter;
  goPage('tasks','Задачи');
  crmSchedulePageHook('tasks',()=>{
    const chips=document.querySelectorAll('#page-tasks .chip');
    const idx={all:0,overdue:1,today:2,upcoming:3,done:4}[filter]??0;
    chips.forEach(b=>b.classList.remove('active'));
    if(chips[idx])chips[idx].classList.add('active');
  },0);
}

// v22.7.7: единая лёгкая навигация. Сначала браузер мгновенно переключает
// экран, а тяжёлая отрисовка выполняется следующим кадром. Если пользователь
// уже открыл другой раздел, устаревшая отрисовка отменяется.
let crmNavEpoch=0,crmNavFrame=0,crmNavTimer=0;
function crmActivePage(){return document.getElementById('app')?.dataset?.activePage||'';}
function crmSchedulePageHook(page,fn,delay=0){
  const epoch=crmNavEpoch;
  setTimeout(()=>{
    if(epoch!==crmNavEpoch||crmActivePage()!==page)return;
    const run=()=>{if(epoch===crmNavEpoch&&crmActivePage()===page)fn();};
    if(typeof requestAnimationFrame==='function')requestAnimationFrame(run);else run();
  },Math.max(0,delay||0));
}
window.crmSchedulePageHook=crmSchedulePageHook;
function crmRenderPage(p){
  if(p==='meeting-planner')return window.crmMeetingPlannerPilotV1?.render();
  if(p==='sales-price')return window.RESANTA_CRM_SALES_PRICE?.openRestricted();
  if(p==='dashboard')return buildDashboard();
  else if(p==='clients')return renderClients();
  else if(p==='tasks')return renderTasks();
  else if(p==='visits')return renderVisits();
  else if(p==='vip')return renderVip();
  else if(p==='promotions')return renderPromotions();
  else if(p==='budgets')return renderBudgetsPage();
  else if(p==='debt')return renderDebt();
  else if(p==='alerts')return renderAlerts();
  else if(p==='managers')return renderManagers();
  else if(p==='control')return renderControl();
  else if(p==='sales')return renderSales();
  else if(p==='abc')return renderABC();
  else if(p==='users')return renderUsers();
  else if(p==='route')return renderRoute();
  else if(p==='routes-boss')return renderRoutesBoss();
  else if(p==='my-routes')return renderMyRoutes();
}
function goPage(p,title) {
  if(p==='meeting-planner' && !(currentUser?.id && currentUser.id!=='bcc330b8-9100-4c60-b87f-22a36988fc97' &&
     currentProfile?.id===currentUser.id && currentProfile?.role!=='auditor_pending'))return;
  const priceOnly=p==='sales-price'&&window.RESANTA_CRM_SALES_PRICE?.priceOnly(currentProfile);
  if(p==='sales-price'&&!priceOnly)return;
  if(String(currentProfile?.role||'').toLowerCase()==='executive_viewer'&&!priceOnly&&p!=='company-viewer'&&p!=='warehouse-control')return;
  if(String(currentProfile?.role||'').toLowerCase()==='auditor'&&!priceOnly&&p!=='warehouse-control'&&p!=='meeting-planner'&&p!=='connect')return;
  const appRoot=document.getElementById('app');
  const previousPage=appRoot?.dataset?.activePage||'';
  const epoch=++crmNavEpoch;window.__crmNavEpoch=epoch;
  if(appRoot)appRoot.dataset.activePage=p;
  if(previousPage!==p){
    const sid=p==='clients'?'client-search':(p==='routes-boss'?'rb-search':'');
    const search=sid?document.getElementById(sid):null;
    if(search)search.value='';
  }
  document.querySelectorAll('.page').forEach(e=>e.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(e=>e.classList.remove('active'));
  document.querySelectorAll('.bn-item').forEach(e=>e.classList.remove('active'));
  document.getElementById('page-'+p)?.classList.add('active');
  const ni=document.getElementById('nav-'+p),bi=document.getElementById('bn-'+p);
  if(ni)ni.classList.add('active');if(bi)bi.classList.add('active');
  const tt=document.getElementById('topbar-title');if(tt)tt.textContent=title;
  if(crmNavFrame&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(crmNavFrame);
  if(crmNavTimer)clearTimeout(crmNavTimer);
  const queue=()=>{crmNavTimer=setTimeout(()=>{if(epoch===crmNavEpoch&&crmActivePage()===p)crmRenderPage(p);},0);};
  if(typeof requestAnimationFrame==='function')crmNavFrame=requestAnimationFrame(queue);else queue();
  // Данные страницы запрашиваются ПОСЛЕ визуального переключения.
  // Ошибка/медленный RPC не блокирует меню и не возвращает старую страницу.
  try{window.crmEnsurePageDataV22733?.(p,epoch);}catch(_){}
  // v22.7.32.2.6: old ULTRA page-prefetch is intentionally NOT called here.
  // A click first switches the page; only the page's real loader may request data.
  try{window.crmResponsivePageOpenedV227325?.(p,epoch);}catch(_){}
}

function updateRoutesAlertDot(){
  const dot=document.getElementById('routes-alert-dot');
  if(!dot)return;
  const anyPending=allRoutePlans.some(r=>r.source==='manager'&&r.review_status==='pending');
  dot.style.display=anyPending?'block':'none';
}

function updateTasksAlertDot(){
  const dot=document.getElementById('tasks-alert-dot');
  if(dot){
    const isBoss=currentProfile?.role==='boss';
    const anyPending=isBoss&&allTasks.some(t=>t.review_status==='pending'&&!t.done);
    dot.style.display=anyPending?'block':'none';
  }
  try{ updateControlDot(); }catch(_){}
  try{ updateSignalsAlertDot(); }catch(_){}
}

function buildDashboard() {
  const isBoss = currentProfile?.role==='boss';
  const myName = currentProfile?.name||'';
  document.getElementById('dash-title').textContent='Добро пожаловать, '+myName+'!';

  // Одна и та же выборка задач и визитов используется на всех экранах.
  const myClients = isBoss ? allClients : allClients.filter(c=>c.manager_name===myName);
  const myTasks = isBoss ? canonicalActiveTasks(allTasks) : canonicalTasksForManager(myName);
  const myVisits = visibleVisitsForCurrentUser();
  const overdue=myTasks.filter(isTaskOverdue);
  const todayT=myTasks.filter(t=>t.due_date===TODAY);
  const unassigned=allClients.filter(c=>!c.manager_name||c.manager_name==='Не разобрано');
  const wb=weekBounds(TODAY);
  const visitsToday=myVisits.filter(v=>visitDate(v)===TODAY);
  const visitsWeek=myVisits.filter(v=>visitDate(v)>=wb.start&&visitDate(v)<=wb.end);
  const routePlans=routePlansForCurrentUser();
  const routeTruth=routeTruthMetrics(myVisits,routePlans);

  const clientCount = isBoss ? allClients.length : myClients.length;
  let kpiHtml = '<div class="kpi"><div class="kpi-label">'+(isBoss?'Клиентов в базе':'Моих клиентов')+'</div><div class="kpi-value">'+clientCount+'</div></div>';
  kpiHtml += '<div class="kpi" style="cursor:pointer" onclick="goToTasksFiltered(\'overdue\')"><div class="kpi-label">Рабочих задач</div><div class="kpi-value '+(overdue.length>0?'bad':'')+'">'+myTasks.length+'</div>'+(overdue.length?'<div class="kpi-sub bad">⚠️ '+overdue.length+' просрочено · нажмите</div>':'<div class="kpi-sub ok">Всё в срок</div>')+'</div>';
  kpiHtml += '<div class="kpi" style="cursor:pointer" onclick="goToTasksFiltered(\'today\')"><div class="kpi-label">Задач сегодня</div><div class="kpi-value '+(todayT.length>0?'warn':'')+'">'+todayT.length+'</div></div>';
  kpiHtml += '<div class="kpi"><div class="kpi-label">Визитов сегодня</div><div class="kpi-value">'+visitsToday.length+'</div><div class="kpi-sub">за неделю '+visitsWeek.length+'</div></div>';
  kpiHtml += '<div class="kpi" style="cursor:pointer" onclick="goPage(\'visits\',\'История визитов\')"><div class="kpi-label">Маршрут до сегодня</div><div class="kpi-value">'+routeTruth.verifiedDue.length+' / '+routeTruth.duePlans.length+'</div><div class="kpi-sub">контроль с '+ROUTE_CONTROL_START_LABEL+' · неделя '+routeTruth.weekPlans.length+'</div></div>';
  kpiHtml += '<div class="kpi"><div class="kpi-label">Внеплановые к разбору</div><div class="kpi-value '+(routeTruth.offRouteWeek.length?'warn':'')+'">'+routeTruth.offRouteWeek.length+'</div><div class="kpi-sub">визитов за неделю</div></div>';
  kpiHtml += '<div class="kpi" style="cursor:pointer" onclick="goPage(\'visits\',\'История визитов\');setTimeout(()=>document.getElementById(\'overdue-visits-block\')?.scrollIntoView({behavior:\'smooth\'}),50)"><div class="kpi-label">Не выполнено</div><div class="kpi-value '+(routeTruth.overdue.length?'bad':'')+'">'+routeTruth.overdue.length+'</div><div class="kpi-sub">только с '+ROUTE_CONTROL_START_LABEL+' · нажмите</div></div>';
  if(isBoss&&unassigned.length){
    kpiHtml += '<div class="kpi" style="cursor:pointer" onclick="goPage(\'clients\',\'Клиенты\');setManagerFilter(\'unassigned\',document.querySelectorAll(\'#manager-chips .chip\')[1])"><div class="kpi-label">⚠️ Не разобрано</div><div class="kpi-value bad">'+unassigned.length+'</div><div class="kpi-sub bad">нажмите чтобы разобрать</div></div>';
  }
  document.getElementById('dash-kpi').innerHTML=kpiHtml;
  const dashRouteTruth=document.getElementById('dash-route-truth');
  if(dashRouteTruth){
    dashRouteTruth.style.display='block';
    dashRouteTruth.innerHTML='<div class="card-title">Как читать маршрут</div>'
      +'<div style="font-size:12px;line-height:1.55;color:var(--sub)">'
      +'<b style="color:var(--text)">Маршрут до сегодня</b> — только точки с '+ROUTE_CONTROL_START_LABEL+' и датой не позже сегодняшней. Числитель — визиты, реально связанные с точками маршрута; знаменатель — сколько точек уже должно было быть выполнено. '
      +'<b style="color:var(--text)">План недели</b>: '+routeTruth.weekPlans.length+'. Будущие дни не считаются пропуском. '
      +'<b style="color:var(--text)">Внеплановый полевой визит</b> — визит сохранён, но для него не найдено ни прямой, ни точной, ни ближайшей предыдущей согласованной точки. Поздний визит закрывает ближайшую предыдущую невыполненную точку и сюда не попадает. Клиенты, которых регламент на этот месяц перевёл в «прозвон вместо полевого визита», из этого показателя исключены. '
      +(routeTruth.markedOnlyWeek.length?'<span class="bad">Отдельно: '+routeTruth.markedOnlyWeek.length+' точек отмечены «Был», но подтверждающего визита нет.</span>':'')
      +'</div>';
  }

  // Задачи: у руководителя — сгруппированы по менеджеру (чтобы сразу видно, у кого что горит),
  // у менеджера — просто его ближайшие задачи
  document.getElementById('dash-tasks-title').textContent = isBoss ? 'Просроченные задачи по менеджерам' : 'Мои задачи на сегодня';
  const renderDashTaskRow=t=>{
    const c=allClients.find(x=>x.id===t.client_id);
    const contextual=t.source==='context_assignment';
    const d=daysDiff(t.due_date);
    const late=contextual&&Date.parse(t.ai_selection_context?.due_at||'')<=Date.now();
    const cls=late||d<0?'bad':d===0?'warn':'ok';
    const label=late?'Просрочено':d<0?'Просрочено '+Math.abs(d)+'д':d===0?'Сегодня':'Через '+d+'д';
    return'<div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border)"><span class="'+cls+'" style="font-size:11px;width:80px;flex-shrink:0">'+label+'</span><div style="flex:1;min-width:0;'+(c?'cursor:pointer':'')+'"'+(c?' onclick="openClient(\''+c.id+'\')"':'')+'><div style="font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+(c?esc(c.name):contextual?'Поручение':'—')+'</div><div style="font-size:11px;color:var(--sub);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+esc(t.text)+'</div></div>'+(contextual&&t.ai_selection_context?.room_id?'<button onclick="window.crmConnectOpenRoom136?.(\''+esc(t.ai_selection_context.room_id)+'\')" style="font-size:11px;padding:3px 8px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;flex-shrink:0">Чат</button>':'<button onclick="doneTask(\''+t.id+'\')" style="font-size:11px;padding:3px 8px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;flex-shrink:0">✓</button>')+'</div>';
  };
  if(!isBoss){
    document.getElementById('dash-tasks').innerHTML=myTasks.slice().sort((a,b)=>(a.due_date||'').localeCompare(b.due_date||'')).slice(0,5).map(renderDashTaskRow).join('')||'<div style="color:var(--sub);font-size:13px;padding:12px 0">Задач нет 🎉</div>';
  } else {
    const overdueTasks=myTasks.filter(isTaskOverdue);
    const byMgr={};
    overdueTasks.forEach(t=>{
      const c=allClients.find(x=>x.id===t.client_id);
      const mgr=t.manager_name||c?.manager_name||'Без менеджера';
      (byMgr[mgr]=byMgr[mgr]||[]).push(t);
    });
    const mgrNames=Object.keys(byMgr).sort((a,b)=>byMgr[b].length-byMgr[a].length||a.localeCompare(b,'ru'));
    document.getElementById('dash-tasks').innerHTML = mgrNames.length ? mgrNames.map(mgr=>{
      const tasks=byMgr[mgr].slice().sort((a,b)=>(a.due_date||'').localeCompare(b.due_date||''));
      return '<div style="margin-bottom:10px"><div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin:10px 0 4px">👤 '+mgr+' <span class="tag tag-r">'+tasks.length+' просрочено</span></div>'
        +tasks.slice(0,3).map(renderDashTaskRow).join('')
        +(tasks.length>3?'<div style="font-size:11px;color:var(--sub);padding:4px 0">и ещё '+(tasks.length-3)+'...</div>':'')
      +'</div>';
    }).join('') : '<div style="color:var(--sub);font-size:13px;padding:12px 0">Просроченных задач нет 🎉</div>';
  }

  // Последние визиты — показываем имя клиента, ищем и в плане маршрута если нет в базе
  document.getElementById('dash-visits').innerHTML=myVisits.slice(0,5).map(v=>{
    var c=allClients.find(x=>x.id===v.client_id);
    // Если имя не нашлось — берём из текста визита (plan_ клиенты пишут имя в text)
    var clientName=c?.name;
    if(!clientName&&v.text){
      // Попробуем найти по тексту визита в плане маршрута
      var plan=allRoutePlans.find(r=>r.visit_date===v.date&&v.text.includes(r.client_name));
      if(plan)clientName=plan.client_name;
    }
    return'<div style="padding:8px 0;border-bottom:1px solid var(--border)">'
      +'<div style="display:flex;justify-content:space-between;align-items:center">'
        +'<span style="font-size:13px;font-weight:500;color:'+(clientName?'var(--text)':'var(--sub)')+'">'+( clientName||'—')+'</span>'
        +'<span style="font-size:11px;color:var(--sub)">'+(v.date||v.created_at?.split('T')[0])+'</span>'
      +'</div>'
      +'<div style="font-size:12px;color:var(--sub);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+(v.result?'<span style="color:var(--g)">'+v.result+'</span> · ':'')+( v.text||'')+'</div>'
    +'</div>';
  }).join('')||'<div style="color:var(--sub);font-size:13px;padding:12px 0">Визитов ещё нет</div>';

  if(isBoss){
    document.getElementById('boss-no-visit-card').style.display='block';
    const working=allClients.filter(c=>c.client_status==='Рабочий');
    const visitDate=v=>String(v.date||v.created_at||'').slice(0,10);
    const visitsSinceStart=allVisits.filter(v=>!v.is_duplicate&&visitDate(v)>=CRM_WORK_START_DATE);
    const visitBelongsToClient=(v,c)=>{
      if(!v||!c)return false;
      if(v.client_id&&String(v.client_id)===String(c.id))return true;
      const variants=clientNameVariants(c);
      if(v.client_name&&variants.some(n=>nameLooseMatch(v.client_name,n)))return true;
      const rp=visitRoutePlan(v);
      if(!rp)return false;
      if(rp.client_id&&String(rp.client_id)===String(c.id))return true;
      if(Array.isArray(rp.linked_client_ids)&&rp.linked_client_ids.map(String).includes(String(c.id)))return true;
      const routeNames=[rp.client_name,...(Array.isArray(rp.linked_client_names)?rp.linked_client_names:[])].filter(Boolean);
      return routeNames.some(rn=>variants.some(n=>nameLooseMatch(rn,n)));
    };
    const byClient=new Map();
    working.forEach(c=>{
      const matched=visitsSinceStart.filter(v=>visitBelongsToClient(v,c));
      if(!matched.length)return;
      const d=visitDate(sortVisitsDesc(matched)[0]);
      if(d)byClient.set(c.id,d);
    });
    const never=working.filter(c=>!byClient.has(c.id))
      .sort((a,b)=>(Number(b.revenue_total)||0)-(Number(a.revenue_total)||0));
    const latestActivity=c=>{
      const dates=[];
      allTasks.filter(t=>t.client_id===c.id&&t.done).forEach(t=>{const d=String(t.done_at||t.updated_at||t.created_at||'').slice(0,10);if(d)dates.push({d,label:'задача'});});
      allNegotiations.filter(n=>clientNameVariants(c).some(x=>nameLooseMatch(n.client_name,x))).forEach(n=>{const d=String(n.created_at||'').slice(0,10);if(d)dates.push({d,label:'переговоры'});});
      dates.sort((a,b)=>b.d.localeCompare(a.d));return dates[0]||null;
    };
    const nextPlan=c=>allRoutePlans.filter(r=>!r.removed&&!r.visited&&(r.visit_date||'')>=TODAY&&nameLooseMatch(r.client_name,c.name)).sort((a,b)=>(a.visit_date||'').localeCompare(b.visit_date||''))[0];
    const rows=(items,kind)=>items.slice(0,10).map(x=>{
      const c=kind==='never'?x:x.c;
      const act=latestActivity(c), plan=nextPlan(c);
      const last=kind==='never'?'не зафиксирован':x.last+' · '+Math.abs(daysDiff(x.last))+' дн.';
      return '<tr class="tbl-tap" onclick="openClient(\''+c.id+'\')"><td>'+esc(c.name)+'</td><td>'+esc(c.manager_name||'—')+'</td><td>'+last+'</td><td>'+(act?act.d+' · '+act.label:'нет')+'</td><td>'+(plan?plan.visit_date:'не запланирован')+'</td><td>'+fmt(c.revenue_total)+' BYN</td></tr>';
    }).join('');
    let html='<div style="font-size:12px;color:var(--sub);margin-bottom:10px">Задача или запись переговоров не считается визитом. Фактический визит появляется только после «Записать визит».</div>';
    html+='<div style="font-size:12px;font-weight:700;margin:10px 0 6px">Не было ни одного фактического визита после '+CRM_WORK_START_DATE.split('-').reverse().join('.')+' · '+never.length+'</div>';
    html+=never.length?'<table class="tbl"><thead><tr><th>Клиент</th><th>Менеджер</th><th>Последний визит</th><th>Последняя активность</th><th>Следующий план</th><th>Оборот</th></tr></thead><tbody>'+rows(never,'never')+'</tbody></table>':'<div style="color:var(--sub);font-size:13px">Все рабочие клиенты имеют фактический визит.</div>';
    document.getElementById('dash-no-visit').innerHTML=html;
  }
}

function regionTag(r){if(r==='Витебск')return'<span class="tag tag-v">ВТБ</span>';if(r==='Могилёв')return'<span class="tag tag-m">МГЛ</span>';if(r==='Гомель')return'<span class="tag tag-g">ГМЛ</span>';return'<span class="tag tag-gray">'+(r||'—')+'</span>';}
function setRegionFilter(r,btn){regionFilter=r;document.querySelectorAll('#region-chips .chip').forEach(b=>b.classList.remove('active'));btn.classList.add('active');renderClients();}
function setManagerFilter(m,btn){
  managerFilter=m;
  document.querySelectorAll('#manager-chips .chip').forEach(b=>b.classList.remove('active'));
  if(btn)btn.classList.add('active');
  renderClients();
}

function setManagerFilterByName(name){
  managerFilter=name;
  document.querySelectorAll('#manager-chips .chip').forEach(b=>b.classList.remove('active'));
  renderClients();
}

function managerOptionsHtml(selected){
  return allUsers.filter(u=>isFieldManagerUser(u)&&u.name).map(u=>
    '<option value="'+escAttr(u.name)+'" '+(u.name===selected?'selected':'')+'>'+esc(u.name)+'</option>'
  ).join('');
}

async function assignClientToManager(clientId,managerName){
  if(!managerName)return;
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  const mgr=allUsers.find(u=>isFieldManagerUser(u)&&u.name===managerName);
  const patch={manager_name:managerName};
  // Новая карточка из 1С часто создаётся без региона. Если у профиля менеджера
  // регион указан, проставляем его автоматически — карточка сразу попадает и
  // в папку менеджера, и в правильный региональный фильтр.
  if((!c.region||c.region==='—')&&mgr?.region)patch.region=mgr.region;
  const {error}=await db.from('clients').update(patch).eq('id',clientId);
  if(error){alert('Не удалось закрепить клиента: '+error.message);return;}
  Object.assign(c,patch);
  _clientNameMatchCache=null;
  renderClients();
  if(document.getElementById('modal-client').classList.contains('open'))openClient(clientId);
}

async function finishNew1CClient(clientId,event){
  if(event)event.stopPropagation();
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  const missing=[];
  if(!c.manager_name||c.manager_name==='Не разобрано')missing.push('менеджер');
  if(!c.region)missing.push('регион');
  if(!c.role_type)missing.push('категория клиента');
  if(missing.length){
    alert('Сначала заполните: '+missing.join(', ')+'.\n\nОткройте карточку клиента и внесите данные.');
    openClient(clientId);
    return;
  }
  const {error}=await db.from('clients').update({reviewed:true}).eq('id',clientId);
  if(error){alert('Не удалось завершить разбор карточки: '+error.message);return;}
  c.reviewed=true;
  renderClients();
  if(document.getElementById('modal-client').classList.contains('open'))openClient(clientId);
}

async function claimClient(id,event){
  if(event)event.stopPropagation();
  const myName=currentProfile?.name;
  if(!myName)return;
  if(!confirm('Взять этого клиента себе?'))return;
  await db.from('clients').update({manager_name:myName}).eq('id',id);
  allClients=allClients.map(c=>c.id===id?{...c,manager_name:myName}:c);
  renderClients();
  if(document.getElementById('modal-client').classList.contains('open'))openClient(id);
}

function clientSearchNorm(value){return String(value||'').toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ').trim();}
function clientSearchMatches(c,rawQuery){
  const q=clientSearchNorm(rawQuery);if(!q)return true;
  const tokens=q.split(/\s+/).filter(Boolean);
  const text=clientSearchNorm([c.name,c.code,c.code_1c,c.contact,c.phone,c.region,c.city,c.address].filter(Boolean).join(' '));
  const words=text.split(/\s+/).filter(Boolean);
  // Текстовый поиск идёт от начала слова. Поэтому «зонт» находит «Зонтова»,
  // но больше не цепляет слово «горизонты» по внутреннему совпадению.
  return tokens.every(token=>{
    if(/^\d+$/.test(token))return text.includes(token);
    return words.some(word=>word.startsWith(token));
  });
}

function renderClients(){
  // Чип «Новые из 1С» показываем ТОЛЬКО когда такие клиенты есть, и считаем
  // их по роли: менеджер видит своих, руководитель — всех. Иначе менеджер не
  // найдёт автосозданную карточку среди трёхсот и никогда её не заполнит.
  const isBossC=currentProfile?.role==='boss';
  const new1c=allClients.filter(c=>c.auto_created&&!c.reviewed
    &&(isBossC||c.manager_name===currentProfile?.name));
  const archiveEnabled=window.crmClientArchive?.allowed();
  const archiveChip=document.getElementById('chip-client-archive');
  const reviewChip=document.getElementById('chip-client-archive-pending');
  if(archiveChip)archiveChip.hidden=!archiveEnabled;
  if(reviewChip)reviewChip.hidden=!archiveEnabled||!isBossC;
  if(archiveEnabled&&(statusFilter==='archived'||(isBossC&&statusFilter==='pending'))){
    const query=String(window.__crmClientSearchQuery||'');
    window.crmClientArchive.list(statusFilter,c=>{
      const manager=managerFilter==='mine'?currentProfile?.name:managerFilter;
      return (regionFilter==='all'||c.region===regionFilter)&&
        (manager==='all'||(manager==='unassigned'?(!c.manager_name||c.manager_name==='Не разобрано'):c.manager_name===manager))&&
        clientSearchMatches(c,query);
    });
    return;
  }
  const chipNew=document.getElementById('chip-new1c');
  if(chipNew){
    chipNew.style.display=new1c.length?'inline-block':'none';
    const cnt=document.getElementById('new1c-count');
    if(cnt)cnt.textContent='('+new1c.length+')';
    // Если клиентов разобрали, а фильтр остался включён — вернём «Все».
    if(!new1c.length&&statusFilter==='new1c')statusFilter='all';
  }

  const q=String(window.__crmClientSearchQuery||'').toLowerCase();
  // Индексы строятся один раз на отрисовку вместо полного прохода по всем
  // визитам и задачам для каждой карточки клиента.
  const latestVisitByClient=new Map(),activeTaskCountByClient=new Map();
  for(const v of (allVisits||[])){const k=String(v.client_id||'');if(k&&!latestVisitByClient.has(k))latestVisitByClient.set(k,v);}
  for(const t of (allTasks||[])){if(!isActiveTask(t))continue;const k=String(t.client_id||'');if(k)activeTaskCountByClient.set(k,(activeTaskCountByClient.get(k)||0)+1);}
  const list=allClients.filter(c=>{
    const rm=regionFilter==='all'||c.region===regionFilter;
    const qm=clientSearchMatches(c,q);
    const isUnassigned=!c.manager_name||c.manager_name==='Не разобрано';
    const mm=managerFilter==='all'
      ||(managerFilter==='unassigned'&&isUnassigned)
      ||(managerFilter==='mine'&&c.manager_name===currentProfile?.name)
      ||(!['all','unassigned','mine'].includes(managerFilter)&&c.manager_name===managerFilter);
    // Новые клиенты из 1С: карточка создана автоматически, менеджер её ещё не
    // заполнил. Без этого фильтра менеджер такого клиента просто не найдёт
    // среди трёхсот карточек — и адрес с категорией никогда не появятся.
    const sm=statusFilter==='new1c'
      ? (c.auto_created&&!c.reviewed)
      : (statusFilter==='all'||(c.client_status&&c.client_status===statusFilter)||(!c.client_status&&statusFilter==='Потенциальный'));
    return rm&&qm&&mm&&sm;
  });
  document.getElementById('clients-count').textContent='Найдено: '+list.length+' клиентов';
  document.getElementById('clients-grid').innerHTML=list.map(c=>{
    const key=String(c.id),lv=latestVisitByClient.get(key),ctCount=activeTaskCountByClient.get(key)||0;const ds=lv?Math.abs(daysDiff(lv.date||lv.created_at?.split('T')[0])):null;
    const vb=ds===null?'<span class="tag tag-r">Нет визитов</span>':ds>30?'<span class="tag tag-r">⚠️ '+ds+'д</span>':ds>14?'<span class="tag" style="background:var(--amb);color:var(--am)">'+ds+'д назад</span>':'<span class="tag tag-m">'+ds+'д назад</span>';
    const isUnassigned=!c.manager_name||c.manager_name==='Не разобрано';
    const mgrTag=isUnassigned?'<span class="tag" style="background:var(--rb);color:var(--r)">⚠️ Не разобрано</span>':'<span class="tag tag-gray">👤 '+esc(c.manager_name)+'</span>';
    const statusBadge=c.client_status==='Рабочий'?'<span class="tag tag-m">🟢 Рабочий</span>':c.client_status==='Потенциальный'?'<span class="tag" style="background:#EFF6FF;color:#1D4ED8">🔵 Потенциальный</span>':'';
    // Автосозданная карточка: клиент покупает, но данных по нему нет. Помечаем
    // прямо в плитке — иначе он потеряется в общем списке.
    const newBadge=(c.auto_created&&!c.reviewed)?'<span class="tag" style="background:var(--amb);color:var(--am)">🆕 из 1С · заполнить</span>':'';
    const isBoss=currentProfile?.role==='boss';
    const assignSelect='<select onclick="event.stopPropagation()" onchange="event.stopPropagation();assignClientToManager(\''+c.id+'\',this.value)" style="width:100%;padding:7px;font-size:12px;border:1px solid var(--a);color:var(--a);border-radius:8px;background:#fff">'
      +'<option value="">Выберите менеджера…</option>'+managerOptionsHtml(c.manager_name||'')+'</select>';
    const new1cControl=(isBoss&&c.auto_created&&!c.reviewed)
      ?'<div onclick="event.stopPropagation()" style="margin-top:8px;padding:8px;border:1px solid var(--border);border-radius:8px;background:var(--bg)">'
        +'<div style="font-size:11px;color:var(--sub);margin-bottom:5px">Переместить в папку менеджера</div>'
        +assignSelect
        +'<button onclick="finishNew1CClient(\''+c.id+'\',event)" style="margin-top:6px;width:100%;padding:7px;font-size:12px;border:1px solid var(--g);color:var(--g);background:#fff;border-radius:8px;cursor:pointer">✓ Карточка разобрана</button>'
      +'</div>'
      :(isUnassigned?(isBoss?assignSelect:'<button onclick="claimClient(\''+c.id+'\',event)" style="margin-top:8px;width:100%;padding:7px;font-size:12px;border:1px solid var(--a);color:var(--a);background:none;border-radius:8px;cursor:pointer">Взять себе</button>'):'');
    return'<div class="client-card" onclick="openClient(\''+c.id+'\')"><div class="cc-name">'+esc(c.name)+'</div><div class="cc-meta">'+regionTag(c.region)+(c.code?'<span class="tag tag-gray">#'+c.code+'</span>':'')+mgrTag+statusBadge+newBadge+(ctCount?'<span class="tag tag-v">'+ctCount+' задач</span>':'')+'</div><div class="cc-stats"><div class="cc-stat"><div class="cc-stat-label">Оборот</div><div class="cc-stat-value">'+fmt(c.revenue_total)+'</div></div><div class="cc-stat"><div class="cc-stat-label">Визиты</div><div class="cc-stat-value">'+vb+'</div></div></div>'+new1cControl+'</div>';
  }).join('')||'<div style="color:var(--sub);font-size:14px;padding:20px">Клиенты не найдены</div>';
}

let vipPrecomputeKick=false;
function basicVipSummaries(){
  try{return ((typeof vipMemberDefinitions==='function'?vipMemberDefinitions():[])||[]).map(def=>({...def,matched:preferredClient(def),period_prev:null,period_cur:null,period_partial:true,month_comparable:false,target_mode:true,revenue_prev:0,revenue_cur:0,sku_prev:0,sku_cur:0,target_pct:null,target_gap:0,growth_pct:null,quarter_revenue_prev:0,quarter_revenue_cur:0,_perf_points:matchedClientsFor(def).length}));}catch(_){return [];}
}
function kickVipPrecompute(){
  // v22.7.32.2.7: VIP CPU work belongs only to the visible VIP page.
  if(crmActivePage()!=='vip'||vipPrecomputeKick||!(Array.isArray(allPurchaseHistory)&&allPurchaseHistory.length))return;
  vipPrecomputeKick=true;setTimeout(async()=>{try{if(crmActivePage()!=='vip')return;if(vipDataChanged())resetVipPerf();await buildVipIndex();if(crmActivePage()!=='vip')return;await buildVipSummaries();}catch(e){console.warn(VERSION+' VIP precompute',e);}finally{vipPrecomputeKick=false;}},0);
}
// Старые блоки «Сигналы» и «Контроль» тоже пользуются getVipClientSummary().
// Не даём им снова запускать O(ВИП × 39k) синхронный расчёт после посещения ВИП.
try{
  const fastVipSummary=function(){
    if(vipPerf.summaries&&!vipDataChanged())return vipPerf.summaries;
    if(Array.isArray(allPurchaseHistory)&&allPurchaseHistory.length){if(crmActivePage()==='vip')kickVipPrecompute();return basicVipSummaries();}
    try{return typeof legacyVipSummary==='function'?legacyVipSummary():basicVipSummaries();}catch(_){return basicVipSummaries();}
  };
  window.getVipClientSummary=fastVipSummary;try{getVipClientSummary=fastVipSummary;}catch(_){ }
}catch(e){console.warn(VERSION+' VIP summary bridge',e);}

function monthLabel(ym){
  if(!ym)return'';
  const [y,m]=ym.split('-');
  const names=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
  const idx=parseInt(m,10)-1;
  return (names[idx]||m)+' '+y;
}

function toggleMlCat(rowId, headEl){
  const el=document.getElementById(rowId);
  if(!el)return;
  const open=el.style.display==='block';
  el.style.display=open?'none':'block';
  const arrow=headEl?.querySelector('.mlcat-arrow');
  if(arrow)arrow.style.transform=open?'rotate(0deg)':'rotate(90deg)';
}

// ===== ПЕРЕИМЕНОВАНИЕ КЛИЕНТА (руководитель) =====
// ===== ПЕРЕИМЕНОВАНИЕ КЛИЕНТА ПРЯМО В МАРШРУТЕ (руководитель) =====
// Полезно, когда у точки маршрута кривое/сокращённое название и клиент по нему
// не находится в базе (кнопка "?" вместо статуса задачи/визита).
function renameRouteClientPrompt(routePlanRowId){
  const r=allRoutePlans.find(x=>x.id===routePlanRowId);
  if(!r)return;
  const newName=prompt('Новое название клиента (применится ко всем точкам маршрута с текущим именем «'+r.client_name+'»):',r.client_name);
  if(!newName||!newName.trim()||newName.trim()===r.client_name)return;
  renameRouteClientName(r.client_name,newName.trim());
}
async function renameRouteClientName(oldName,newName){
  await db.from('route_plans').update({client_name:newName}).eq('client_name',oldName);
  allRoutePlans=allRoutePlans.map(r=>r.client_name===oldName?{...r,client_name:newName}:r);
  _clientNameMatchCache=null;
  renderRoutesBoss();
}

// ===== СОЗДАНИЕ КЛИЕНТА ИЗ ТОЧКИ МАРШРУТА БЕЗ СОВПАДЕНИЯ (руководитель) =====
// Когда в базе клиентов вообще нет подходящей записи — заводим её на основе
// данных точки маршрута, дальше её можно отредактировать или объединить с дублем.
async function promoteRouteRowToClient(routePlanRowId){
  const r=allRoutePlans.find(x=>x.id===routePlanRowId);
  if(!r)return;
  if(!confirm('Создать нового клиента «'+r.client_name+'» на основе этой точки маршрута?\nАдрес: '+(r.address||'—')+', город: '+(r.city||'—')))return;
  const {data:row,error}=await db.from('clients').insert({
    name:r.client_name,
    region:r.city||'—',
    address:r.address||'',
    role_type:r.category||'',
    manager_name:r.manager_name||'',
    client_status:'Рабочий'
  }).select().single();
  if(error){alert('Не удалось создать клиента: '+error.message);return;}
  allClients.push(row);
  _clientNameMatchCache=null;_phClientMatchCache=null;_phNameSet=null;
  renderRoutesBoss();
  alert('Клиент «'+row.name+'» создан. Проверьте поле "Регион" в карточке (сейчас туда подставлен город «'+(r.city||'—')+'», это не всегда то же самое, что регион). Если это дубль другого клиента — используйте "Объединить с другим клиентом".');
}

function canEditClientCategory(c){
  return !!c&&(currentProfile?.role==='boss'||c.manager_name===currentProfile?.name);
}
function openEditClientDetails(clientId){
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  const isBoss=currentProfile?.role==='boss';
  if(!canEditClientCategory(c)){alert('Категорию может изменить руководитель или менеджер, закреплённый за этим клиентом.');return;}
  document.getElementById('ecd-client-id').value=clientId;
  document.getElementById('ecd-region').value=c.region||'Витебск';
  document.getElementById('ecd-address').value=c.address||'';
  document.getElementById('ecd-category').value=c.role_type||'';
  const statusSelect=document.getElementById('ecd-status');
  const hasPurchases=Number(c.revenue_total||0)>0;
  statusSelect.value=hasPurchases?'Рабочий':(c.client_status||'Рабочий');
  const potentialOption=statusSelect.querySelector('option[value="Потенциальный"]');
  if(potentialOption){
    potentialOption.disabled=hasPurchases;
    potentialOption.title=hasPurchases?'У клиента есть подтверждённые покупки — статус может быть только «Рабочий».':'';
  }
  statusSelect.title=hasPurchases?'У клиента есть подтверждённые покупки. Перевод в потенциальные заблокирован.':'';

  // Менеджер редактирует только категорию своего клиента. Адрес, регион и
  // статус остаются управленческими полями руководителя.
  ['ecd-region','ecd-address','ecd-status'].forEach(id=>{
    const el=document.getElementById(id);
    if(el){el.disabled=!isBoss;el.style.opacity=isBoss?'1':'.55';}
  });
  document.querySelector('#modal-edit-client-details .modal-title').textContent=isBoss?'Данные клиента':'Категория клиента';
  document.getElementById('modal-edit-client-details').classList.add('open');
}

async function saveEditClientDetails(){
  const id=document.getElementById('ecd-client-id').value;
  const c=allClients.find(x=>x.id===id);
  if(!c)return;
  const isBoss=currentProfile?.role==='boss';
  const region=document.getElementById('ecd-region').value;
  const address=document.getElementById('ecd-address').value.trim();
  const role_type=document.getElementById('ecd-category').value;
  let client_status=document.getElementById('ecd-status').value;

  if(!canEditClientCategory(c)){alert('Нет права изменять этого клиента.');return;}
  if(!isBoss){
    const {error}=await db.rpc('crm_update_client_category',{p_client_id:id,p_role_type:role_type||null});
    if(error){alert('Не удалось сохранить категорию: '+error.message);return;}
    allClients=allClients.map(x=>x.id===id?{...x,role_type}:x);
  }else{
    if(Number(c.revenue_total||0)>0&&client_status==='Потенциальный'){
      client_status='Рабочий';
      alert('У клиента есть подтверждённые покупки. Статус автоматически оставлен «Рабочий».');
    }
    const {error}=await db.from('clients').update({region,address,role_type,client_status}).eq('id',id);
    if(error){alert('Не удалось сохранить карточку: '+error.message);return;}
    allClients=allClients.map(x=>x.id===id?{...x,region,address,role_type,client_status}:x);
  }
  closeModal('modal-edit-client-details');
  renderClients();
  if(document.getElementById('modal-client').classList.contains('open'))openClient(id);
}

function openEditClientName(clientId){
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  document.getElementById('ecn-client-id').value=clientId;
  document.getElementById('ecn-name').value=c.name||'';
  document.getElementById('modal-edit-client-name').classList.add('open');
}

async function saveClientName(){
  const id=document.getElementById('ecn-client-id').value;
  const name=document.getElementById('ecn-name').value.trim();
  if(!name){alert('Название не может быть пустым');return;}
  await db.from('clients').update({name}).eq('id',id);
  allClients=allClients.map(x=>x.id===id?{...x,name}:x);
  _clientNameMatchCache=null;_phClientMatchCache=null;_phNameSet=null;
  closeModal('modal-edit-client-name');
  if(document.getElementById('modal-client').classList.contains('open'))openClient(id);
  renderClients();
}

// ===== ОБЪЕДИНЕНИЕ ДУБЛЕЙ КЛИЕНТА (руководитель) =====
function openMergeClient(clientId){
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  document.getElementById('mc-source-id').value=clientId;
  document.getElementById('mc-source-name').textContent=c.name;
  document.getElementById('mc-target-search').value='';
  document.getElementById('mc-target-id').value='';
  document.getElementById('mc-target-list').style.display='none';
  document.getElementById('mc-target-selected').style.display='none';
  document.getElementById('modal-merge-client').classList.add('open');
}

function filterMergeClients(){
  const sourceId=document.getElementById('mc-source-id').value;
  const q=document.getElementById('mc-target-search').value.toLowerCase();
  const list=document.getElementById('mc-target-list');
  if(!q){list.style.display='none';return;}
  const filtered=allClients.filter(c=>c.id!==sourceId&&c.name.toLowerCase().includes(q)).slice(0,10);
  list.style.display=filtered.length?'block':'none';
  list.innerHTML=filtered.map(c=>'<div style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--border);font-size:13px" onmousedown="selectMergeTarget(\''+c.id+'\',\''+escAttr(c.name)+'\')">'+esc(c.name)+' <span style="color:var(--sub);font-size:11px">· '+esc(c.region||'—')+' · '+esc(c.manager_name||'—')+'</span></div>').join('');
}

function selectMergeTarget(id,name){
  document.getElementById('mc-target-id').value=id;
  document.getElementById('mc-target-search').value=name;
  document.getElementById('mc-target-list').style.display='none';
  document.getElementById('mc-target-selected').style.display='block';
  document.getElementById('mc-target-selected').innerHTML='Останется: <b>'+name+'</b>';
}

async function confirmMergeClient(){
  const sourceId=document.getElementById('mc-source-id').value;
  const targetId=document.getElementById('mc-target-id').value;
  if(!targetId){alert('Выберите клиента из списка, в которого объединяем');return;}
  if(sourceId===targetId){alert('Нельзя объединить клиента с самим собой');return;}
  const source=allClients.find(x=>x.id===sourceId);
  const target=allClients.find(x=>x.id===targetId);
  if(!source||!target){alert('Не удалось найти одну из карточек клиента. Обновите раздел и повторите.');return;}

  // v23.6.265: модальное окно уже является явным подтверждением необратимого
  // действия. Второй browser confirm() в Яндекс/Chrome иногда подавляется —
  // тогда пользователь нажимает «Объединить», но до базы не уходит ни одного
  // запроса. Поэтому финальное подтверждение — сама красная кнопка в модалке.
  const btn=document.querySelector('#modal-merge-client button[onclick*="confirmMergeClient"]');
  if(btn?.disabled)return;
  const oldText=btn?.textContent||'Объединить';
  if(btn){btn.disabled=true;btn.textContent='⏳ Объединяю…';}

  try{
    // CRM Client360: atomic, non-destructive legal-entity link. The former
    // cross-table DELETE/UPDATE merge could fail on visits_no_exact_duplicates_idx
    // midway and orphan visits and sales.
    const {data:linked,error:linkErr}=await db.rpc('client360_group_clients_v1',{
      p_name:target.name,p_client_ids:[sourceId,targetId]
    });
    if(linkErr||!linked?.ok)throw linkErr||new Error('Сервер не подтвердил связь');
    closeModal('modal-merge-client');
    alert('✅ Карточки связаны как одно юрлицо. Все торговые точки, визиты, обороты и GPS сохранены отдельно. Откройте «Клиент 360°» для просмотра группы.');
    if(typeof window.crmClient360V1?.open==='function')window.crmClient360V1.open();


  }catch(e){
    console.error('Merge client v23.6.265',e);
    alert('Не удалось объединить клиентов: '+(e?.message||e));
  }finally{
    if(btn){btn.disabled=false;btn.textContent=oldText;}
  }
}

async function persistClientAliases(clientId,names){
  const rows=[...new Set((names||[]).map(x=>String(x||'').trim()).filter(Boolean))]
    .map(alias_name=>({client_id:clientId,alias_name}));
  if(!rows.length)return;
  const {error}=await db.from('client_aliases').upsert(rows,{onConflict:'client_id,alias_name',ignoreDuplicates:true});
  if(error)throw new Error('Не удалось сохранить названия объединённых ТТ: '+error.message);
  rows.forEach(row=>{
    if(!allClientAliases.some(a=>String(a.client_id)===String(row.client_id)&&String(a.alias_name)===String(row.alias_name)))allClientAliases.push(row);
  });
  _clientAliasesById=null;
}

async function refreshClientRevenueFromServer(clientId){
  const {error}=await db.rpc('refresh_client_revenue_totals');
  if(error)throw new Error('Не удалось пересчитать оборот: '+error.message);
  const {data,error:readError}=await db.from('clients').select('revenue_total').eq('id',clientId).single();
  if(readError)throw new Error('Оборот пересчитан, но не удалось прочитать результат: '+readError.message);
  return Number(data?.revenue_total)||0;
}

async function mergeClientInto(sourceId,targetId){
  const source=allClients.find(x=>x.id===sourceId);
  const target=allClients.find(x=>x.id===targetId);
  if(!source||!target)throw new Error('Карточка источника или получателя не найдена');

  async function mustDb(promise,label){
    const res=await promise;
    if(res?.error)throw new Error(label+': '+res.error.message);
    return res?.data;
  }

  // Сохраняем ВСЕ прежние названия ТТ у главной карточки. Именно по этим именам
  // приходят продажи из 1С, поэтому без алиасов после удаления дубля маст-лист
  // и оборот видели только одну торговую точку.
  const aliases=[...new Set([
    ..._readStoredClientAliases(target.assortment),
    ...clientNameVariants(source),
    ..._readStoredClientAliases(source.assortment)
  ].filter(x=>x&&normalizeClientName(x)!==normalizeClientName(target.name)))];
  // Постоянный реестр в отдельной таблице — источник правды для импорта.
  // В отличие от скрытого текста в assortment, он не теряется при последующих
  // правках карточки и позволяет восстановить оборот после удаления дубля.
  await persistClientAliases(targetId,[target.name,...clientNameVariants(target),source.name,...clientNameVariants(source)]);

  const targetAs=parseAssortment(target.assortment), sourceAs=parseAssortment(source.assortment);
  const cats=[...new Set([...(targetAs.cats||[]),...(sourceAs.cats||[])])];
  const notes=[targetAs.note,sourceAs.note].filter(Boolean);
  const baseAssortment=cats.join(', ')+(notes.length?' | '+[...new Set(notes)].join('; '):'');
  const assortment=_writeStoredClientAliases(baseAssortment,aliases)||null;

  const revenue_total=(Number(target.revenue_total)||0)+(Number(source.revenue_total)||0);
  const sku_count=(Number(target.sku_count)||0)+(Number(source.sku_count)||0)||null;
  const sku_our=(Number(target.sku_our)||0)+(Number(source.sku_our)||0)||null;

  await mustDb(db.from('tasks').update({client_id:targetId}).eq('client_id',sourceId),'Перенос задач');
  await mustDb(db.from('visits').update({client_id:targetId}).eq('client_id',sourceId),'Перенос визитов');
  await mustDb(db.from('client_photos').update({client_id:targetId}).eq('client_id',sourceId),'Перенос фото');
  await mustDb(db.from('route_plans').update({client_name:target.name}).eq('client_name',source.name),'Перенос маршрутов');

  // Если обе карточки уже привязаны к одной физической торговой точке,
  // source-связь безопасно удалится каскадом. Если target ещё не привязан —
  // переносим недостающие связи до удаления source.
  try{
    const {data:srcPoints,error:srcPointsErr}=await db.from('route_physical_point_clients').select('point_id').eq('client_id',sourceId);
    if(srcPointsErr)throw srcPointsErr;
    if((srcPoints||[]).length){
      const {data:tgtPoints,error:tgtPointsErr}=await db.from('route_physical_point_clients').select('point_id').eq('client_id',targetId);
      if(tgtPointsErr)throw tgtPointsErr;
      const have=new Set((tgtPoints||[]).map(x=>String(x.point_id)));
      const add=(srcPoints||[]).filter(x=>!have.has(String(x.point_id))).map(x=>({point_id:x.point_id,client_id:targetId}));
      if(add.length)await mustDb(db.from('route_physical_point_clients').upsert(add,{onConflict:'point_id,client_id',ignoreDuplicates:true}),'Перенос физической точки');
    }
  }catch(e){
    throw new Error('Перенос физической точки: '+(e?.message||e));
  }

  // Сначала фиксируем алиасы и суммарные показатели у главного клиента, только
  // затем удаляем дубль — так даже при обрыве связи история не потеряется.
  await mustDb(db.from('clients').update({assortment,revenue_total,sku_count,sku_our}).eq('id',targetId),'Обновление основной карточки');
  await mustDb(db.from('clients').delete().eq('id',sourceId),'Удаление дубля');

  allTasks=allTasks.map(t=>t.client_id===sourceId?{...t,client_id:targetId}:t);
  allVisits=allVisits.map(v=>v.client_id===sourceId?{...v,client_id:targetId}:v);
  allClientPhotos=allClientPhotos.map(p=>p.client_id===sourceId?{...p,client_id:targetId}:p);
  allRoutePlans=allRoutePlans.map(r=>r.client_name===source.name?{...r,client_name:target.name}:r);
  // Тяжёлый серверный пересчёт оборота теперь запускается вызывающей функцией
  // ПОСЛЕ закрытия модального окна, чтобы пользователь не ждал его здесь.
  Object.assign(target,{assortment,revenue_total,sku_count,sku_our});
  allClients=allClients.filter(x=>x.id!==sourceId);
  Object.keys(_clientHistCache).forEach(k=>delete _clientHistCache[k]);
  _clientNameMatchCache=null;_phClientMatchCache=null;_phNameSet=null;
  _phHistIndex=null;_phHistKeys=null;
}

// Бакет с фото теперь приватный, поэтому вместо прямой публичной ссылки
// получаем временную подписанную (час действия). Работает и со старыми
// записями, где ещё сохранён полный публичный URL (вытаскиваем из него путь),
// и с новыми, где хранится просто путь к файлу.
async function resolvePhotoUrl(stored){
  if(!stored)return '';
  let path=stored;
  const marker='/client-photos/';
  const idx=stored.indexOf(marker);
  if(idx!==-1)path=stored.slice(idx+marker.length).split('?')[0];
  try{
    const {data,error}=await db.storage.from('client-photos').createSignedUrl(path,3600);
    if(error||!data)return '';
    return data.signedUrl;
  }catch(e){return '';}
}

function openEditContact(clientId){
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  document.getElementById('ec-client-id').value=clientId;
  document.getElementById('ec-contact').value=c.contact||'';
  document.getElementById('ec-phone').value=c.phone||'';
  document.getElementById('ec-email').value=c.email||'';
  document.getElementById('modal-edit-contact').classList.add('open');
}

// ===== ФОТО ТТ И МЕРЧАНДАЙЗИНГА =====
let photoUploadClientId=null, photoUploadType='tt';
let photoUploading=false;
function triggerPhotoUpload(clientId,type){
  if(photoUploading){alert('Дождитесь окончания предыдущей загрузки фото');return;}
  photoUploadClientId=clientId;
  photoUploadType=type;
  const input=document.getElementById('photo-upload-input');
  input.value='';
  input.click();
}

async function onPhotoFileSelected(e){
  const file=e.target.files[0];
  if(!file||!photoUploadClientId)return;
  const clientId=photoUploadClientId, type=photoUploadType;
  photoUploading=true;
  const ext=(file.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'')||'jpg';
  const path=clientId+'/'+type+'_'+Date.now()+'.'+ext;
  try{
    const {error:upErr}=await db.storage.from('client-photos').upload(path,file,{upsert:false,contentType:file.type||'image/jpeg'});
    if(upErr){alert('❌ Не удалось загрузить фото: '+upErr.message+'\n\nЧастая причина — плохая связь. Проверьте интернет и попробуйте ещё раз.');return;}
    const manager_name=currentProfile?.name||'';
    const {data:row,error:insErr}=await db.from('client_photos').insert({client_id:clientId,type,url:path,manager_name}).select().single();
    if(insErr){alert('❌ Фото загрузилось, но не сохранилось в базе: '+insErr.message+'\n\nПопробуйте загрузить ещё раз.');return;}
    if(row)allClientPhotos.unshift(row);
    if(document.getElementById('modal-client').classList.contains('open'))openClient(clientId);
    alert('✅ Фото сохранено');
  }catch(err){
    alert('❌ Не удалось загрузить фото — похоже, оборвалась связь.\n\nПроверьте интернет и попробуйте ещё раз. Если проблема повторится, покажите это сообщение: '+(err?.message||err));
  }finally{
    photoUploading=false;
  }
}

async function deleteClientPhoto(photoId,clientId){
  if(!confirm('Удалить фото?'))return;
  await db.from('client_photos').delete().eq('id',photoId);
  allClientPhotos=allClientPhotos.filter(p=>p.id!==photoId);
  if(document.getElementById('modal-client').classList.contains('open'))openClient(clientId);
}

async function saveEditContact(){
  const id=document.getElementById('ec-client-id').value;
  const contact=document.getElementById('ec-contact').value.trim();
  const phone=document.getElementById('ec-phone').value.trim();
  const email=document.getElementById('ec-email').value.trim();
  await db.from('clients').update({contact,phone,email}).eq('id',id);
  allClients=allClients.map(x=>x.id===id?{...x,contact,phone,email}:x);
  closeModal('modal-edit-contact');
  renderClients();
  if(document.getElementById('modal-client').classList.contains('open'))openClient(id);
}

function openEditSku(clientId){
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  document.getElementById('es-client-id').value=clientId;
  document.getElementById('es-total').value=c.sku_count??'';
  document.getElementById('es-our').value=c.sku_our??'';
  document.getElementById('modal-edit-sku').classList.add('open');
}

async function saveEditSku(){
  const id=document.getElementById('es-client-id').value;
  const totalRaw=document.getElementById('es-total').value;
  const ourRaw=document.getElementById('es-our').value;
  const sku_count=totalRaw===''?null:parseInt(totalRaw,10);
  const sku_our=ourRaw===''?null:parseInt(ourRaw,10);
  await db.from('clients').update({sku_count,sku_our}).eq('id',id);
  allClients=allClients.map(x=>x.id===id?{...x,sku_count,sku_our}:x);
  closeModal('modal-edit-sku');
  renderClients();
  // Обновляем и другие экраны, откуда мог быть открыт пересчёт (пересчёт SKU
  // теперь доступен из "Маршрута дня" и из карточки маршрута руководителя —
  // число хранится в самом клиенте, но показывается в нескольких местах).
  if(typeof renderRoute==='function'&&document.getElementById('page-route'))renderRoute();
  if(typeof renderMyRoutes==='function')renderMyRoutes();
  if(typeof renderRoutesBoss==='function'&&currentProfile?.role==='boss')renderRoutesBoss();
  if(document.getElementById('modal-client').classList.contains('open'))openClient(id);
}

// Открывает пересчёт SKU по имени клиента из маршрута (в маршруте хранится только
// текстовое имя точки, а не id клиента) — находим карточку клиента по имени.
function openEditSkuByName(clientName){
  const c=allClients.find(x=>nameLooseMatch(x.name,clientName));
  if(!c){alert('Клиент «'+clientName+'» не найден в базе — пересчёт SKU можно внести только для существующей карточки клиента.');return;}
  openEditSku(c.id);
}

// ===== "ЧЕМ ТОРГУЕТ КЛИЕНТ" (№7) =====
// Разделы прайса верхнего уровня (по файлу прайса от заказчика). Хранятся в
// clients.assortment как "Раздел1, Раздел2 | заметка".
const ASSORTMENT_CATEGORIES=['Инструмент','Ручной инструмент','Измерительный инструмент','Садовая техника','Сварочные аппараты','Климатическое оборудование','Насосы','Генераторы','Стабилизаторы','Электроустановочные изделия','Лампы','Расходные материалы','Оборудование'];
// Право редактировать: руководитель — всех, менеджер — только своих клиентов.
function canEditAssortment(c){
  if(currentProfile?.role==='boss')return true;
  return c && c.manager_name===currentProfile?.name;
}
// Скрытый список прежних названий торговых точек после объединения.
// Храним внутри уже существующего текстового поля assortment, чтобы не требовать
// отдельной таблицы/миграции. Пользователь этот служебный хвост не видит.
const CLIENT_ALIASES_MARK='[[CRM_ALIASES:';
function _readStoredClientAliases(str){
  const s=String(str||'');
  const m=s.match(/\[\[CRM_ALIASES:([^\]]*)\]\]\s*$/);
  if(!m)return [];
  try{return JSON.parse(decodeURIComponent(m[1]))||[];}catch(e){return [];}
}
function _stripClientAliases(str){
  return String(str||'').replace(/\s*\[\[CRM_ALIASES:[^\]]*\]\]\s*$/,'').trim();
}
function _writeStoredClientAliases(base,aliases){
  const clean=_stripClientAliases(base);
  const uniq=[...new Set((aliases||[]).map(x=>String(x||'').trim()).filter(Boolean))];
  return clean+(uniq.length?(clean?' ':'')+CLIENT_ALIASES_MARK+encodeURIComponent(JSON.stringify(uniq))+']]':'');
}
function _splitCompositeClientName(name){
  const s=String(name||'').trim();
  if(!s)return [];
  // После объединения пользователи часто оставляют все названия в одной строке:
  // «ИП Васильева ... ИП Васильев ...». Разрезаем такую строку по повторным
  // юридическим формам и дополнительно по явным разделителям.
  const legal=/(?:^|[\s,;\/]+)(ООО|ОДО|УП|ЧУП|ЧТУП|ЧПУП|ЧТПУП|ИП|ОАО|ЗАО|УЧП|ЧП)\s+/giu;
  const starts=[]; let m;
  while((m=legal.exec(s))!==null)starts.push(m.index+(m[0].length-m[0].trimStart().length));
  const out=[];
  if(starts.length>1){
    for(let i=0;i<starts.length;i++){
      const part=s.slice(starts[i],i+1<starts.length?starts[i+1]:s.length).replace(/^[\s,;\/]+|[\s,;\/]+$/g,'').trim();
      if(part)out.push(part);
    }
  }
  s.split(/\s+[\/;]\s+|\s+\+\s+/).map(x=>x.trim()).filter(Boolean).forEach(x=>out.push(x));
  return [...new Set(out)];
}
let _clientAliasesById=null;
function buildClientAliasesIndex(){
  if(_clientAliasesById)return;
  _clientAliasesById=new Map();
  (allClientAliases||[]).forEach(a=>{
    const id=String(a.client_id||'');
    const name=String(a.alias_name||'').trim();
    if(!id||!name)return;
    if(!_clientAliasesById.has(id))_clientAliasesById.set(id,[]);
    _clientAliasesById.get(id).push(name);
  });
}
function clientTableAliases(c){
  if(!c||!c.id)return [];
  buildClientAliasesIndex();
  return _clientAliasesById.get(String(c.id))||[];
}
function _clientTransitionNameVariants(name){
  const raw=String(name||'').trim();
  if(!raw)return [];
  // После объединений название иногда выглядит как «ИП Демидов (уже ИП Анисимов)».
  // Убираем служебные слова перехода и скобки, затем повторно делим по юрформам.
  const cleaned=raw.replace(/[()\[\]{}]/g,' ').split(/\s+/).filter(t=>!['уже','ранее','теперь','бывший','бывшая','бывшее','бывш','быв'].includes(String(t||'').toLowerCase())).join(' ').trim();
  return [...new Set([cleaned,..._splitCompositeClientName(cleaned)].map(x=>String(x||'').replace(/^[,;\/\s]+|[,;\/\s]+$/g,'').trim()).filter(Boolean))];
}
function clientNameVariants(clientOrName){
  const c=typeof clientOrName==='object'&&clientOrName?clientOrName:null;
  const name=c?c.name:String(clientOrName||'');
  const stored=c?_readStoredClientAliases(c.assortment):[];
  const tableAliases=c?clientTableAliases(c):[];
  const raw=[name,...stored,...tableAliases];
  const expanded=[];
  raw.forEach(n=>{expanded.push(n,..._splitCompositeClientName(n),..._clientTransitionNameVariants(n));});
  return [...new Set(expanded.map(x=>String(x||'').trim()).filter(Boolean))];
}
function _mergeRowsUnique(groups){
  const out=[],seen=new Set();
  (groups||[]).flat().forEach(r=>{
    const key=r.id||[r.client_name,r.month,r.category,r.subgroup,r.product,r.qty,r.revenue].join('|');
    if(!seen.has(key)){seen.add(key);out.push(r);}
  });
  return out;
}

// Разбирает строку assortment на {cats:[...], note:''}; служебные алиасы скрываем.
function parseAssortment(str){
  if(!str)return{cats:[],note:''};
  const clean=_stripClientAliases(str);
  const pos=clean.indexOf('|');
  const left=pos===-1?clean:clean.slice(0,pos);
  const right=pos===-1?'':clean.slice(pos+1);
  const cats=left.split(',').map(s=>s.trim()).filter(Boolean);
  const note=right.trim();
  return{cats,note};
}
function openEditAssortment(clientId){
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  if(!canEditAssortment(c)){alert('Редактировать ассортимент можно только у своих клиентов.');return;}
  document.getElementById('ea-client-id').value=clientId;
  const cur=parseAssortment(c.assortment);
  document.getElementById('ea-note').value=cur.note;
  document.getElementById('ea-checks').innerHTML=ASSORTMENT_CATEGORIES.map((cat,i)=>{
    const checked=cur.cats.includes(cat)?'checked':'';
    return '<label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;padding:4px 0"><input type="checkbox" class="ea-cat" value="'+escAttr(cat)+'" '+checked+' style="width:16px;height:16px;cursor:pointer">'+esc(cat)+'</label>';
  }).join('');
  document.getElementById('modal-edit-assortment').classList.add('open');
}
async function saveEditAssortment(){
  const id=document.getElementById('ea-client-id').value;
  const cats=[...document.querySelectorAll('#ea-checks .ea-cat:checked')].map(el=>el.value);
  const note=document.getElementById('ea-note').value.trim();
  const value=cats.join(', ')+(note?' | '+note:'');
  const curClient=allClients.find(x=>x.id===id);
  const aliases=curClient?_readStoredClientAliases(curClient.assortment):[];
  const storedRaw=value.trim()===''?'':value;
  const stored=_writeStoredClientAliases(storedRaw,aliases)||null;
  await db.from('clients').update({assortment:stored}).eq('id',id);
  allClients=allClients.map(x=>x.id===id?{...x,assortment:stored}:x);
  closeModal('modal-edit-assortment');
  if(document.getElementById('modal-client').classList.contains('open'))openClient(id);
}

async function openClient(id){
  const c=allClients.find(x=>x.id===id);if(!c)return window.crmClientArchive?.openArchived(id);
  const isBoss = currentProfile?.role==='boss';
  // Маст-лист ВСЕГДА грузим точечно по этому клиенту — один короткий запрос.
  // Раньше он строился из общей истории (39 000+ строк, 40 запросов подряд).
  // На мобильном она могла загрузиться ЧАСТИЧНО (обрыв без ошибки) — тогда
  // массив не пустой, но нужного клиента в нём нет, и маст-лист показывал
  // "нет данных о закупках", хотя закупки есть. Теперь этой зависимости нет.
  if(!_clientHistCache[c.name]){
    await fetchClientHistory(c);
  }
  const cv=allVisits.filter(v=>v.client_id===id);
  const clientTasks=allTasks.filter(t=>t.client_id===id);
  const ct=canonicalActiveTasks(clientTasks);
  const completedTasks=clientTasks.filter(t=>t.done).slice().sort((a,b)=>String(b.done_at||b.due_date||'').localeCompare(String(a.done_at||a.due_date||''))).slice(0,10);
  const isUnassigned=!c.manager_name||c.manager_name==='Не разобрано';
  const mgrTag=isUnassigned?'<span class="tag" style="background:var(--rb);color:var(--r)">⚠️ Не разобрано</span>':'<span class="tag tag-gray">👤 '+esc(c.manager_name)+'</span>';
  const claimBtn=isUnassigned?'<button class="btn-primary" style="width:100%;margin-top:10px" onclick="claimClient(\''+id+'\')">Взять себе</button>':'';
  const addrFull=fullAddr(c);
  const addrBlock=c.address?'<div style="background:var(--bg);border-radius:10px;padding:12px 14px;margin-bottom:12px"><div style="font-size:11px;color:var(--sub);margin-bottom:6px;font-weight:600;text-transform:uppercase">📍 Адрес</div><div style="font-size:13px;color:var(--text);line-height:1.5;margin-bottom:10px">'+esc(c.address)+'</div><div style="display:flex;gap:8px;flex-wrap:wrap"><a href="https://yandex.by/maps/?text='+encodeURIComponent(addrFull)+'" target="_blank" class="btn-map btn-yandex">🗺 Яндекс Карты</a><a href="https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(addrFull)+'" target="_blank" class="btn-map btn-google">🌐 Google Maps</a><button onclick="addToRoute(\''+id+'\')" style="padding:8px 14px;border:1px solid var(--a);color:var(--a);background:none;border-radius:8px;font-size:13px;font-weight:500;cursor:pointer">+ В маршрут</button><button onclick="checkinHere(\''+id+'\',this,\'client\')" id="checkin-btn" style="padding:8px 14px;border:1px solid var(--g);color:var(--g);background:none;border-radius:8px;font-size:13px;font-weight:500;cursor:pointer">📍 Я на точке</button></div>'+gpsBlock(c)+'</div>':'';
  // История переговоров — точное совпадение по имени И менеджеру
  const cNames = clientNameVariants(c);
  const cMgr = (c.manager_name||'').trim().toLowerCase();
  const neg = allNegotiations.filter(n=>{
    if(n.client_id)return n.client_id===id;
    if(!n.client_name) return false;
    const nMgr = (n.manager_name||'').trim().toLowerCase();
    const nameMatch = cNames.some(x=>nameLooseMatch(n.client_name,x));
    if(!nameMatch) return false;
    // Если у клиента есть менеджер - проверяем совпадение
    if(cMgr && nMgr && cMgr!==nMgr) return false;
    return true;
  });
  // История переговоров — свободные заметки менеджера по «тяжёлым» клиентам
  // (контекст, который не виден из цифр: кто принимает решение, чего ждут,
  // что предлагают конкуренты). ИИ-анализ читает эти записи и учитывает их.
  const negBlock='<div style="margin-bottom:16px">'
    +'<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">'
      +'<div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase">📋 История переговоров</div>'
      +'<button onclick="openAddNegotiation(\''+c.id+'\')" style="font-size:12px;padding:3px 10px;border:1px solid var(--a);color:var(--a);border-radius:6px;background:none;cursor:pointer">+ Запись</button>'
    +'</div>'
    +(neg.length
      ? neg.map(n=>'<div style="background:var(--bg);border-radius:10px;padding:12px 14px;margin-bottom:8px;border-left:3px solid var(--am)">'
          +'<div style="font-size:11px;color:var(--sub);margin-bottom:6px">👤 '+(n.manager_name||'—')+(n.created_at?' · '+n.created_at.split('T')[0]:'')+'</div>'
          +'<div style="font-size:13px;color:var(--text);line-height:1.6;white-space:pre-wrap">'+n.notes+'</div></div>').join('')
      : '<div style="background:var(--bg);border-radius:10px;padding:12px 14px;font-size:12px;color:var(--sub)">Записей пока нет. Добавьте важный контекст по клиенту — ИИ учтёт его при анализе.</div>')
    +'</div>';

  // "Чем торгует клиент" (№7) — отмеченные разделы прайса + заметка.
  const _asrt=parseAssortment(c.assortment);
  const _canEditAsrt=canEditAssortment(c);
  // Плановые визиты по маршруту в текущем месяце — чтобы менеджер сразу видел
  // в карточке, когда он должен посетить этого клиента (и посетил ли уже).
  const _curMonthPrefix=TODAY.slice(0,7);
  const _clientPlans=allRoutePlans
    .filter(r=>!r.removed && !isLegacyRoutePlan(r) && (r.visit_date||'').startsWith(_curMonthPrefix) && nameLooseMatch(r.client_name,c.name))
    .sort((a,b)=>(a.visit_date||'').localeCompare(b.visit_date||''));
  const _actualVisits=cv.slice().sort((a,b)=>String(b.date||b.created_at||'').localeCompare(String(a.date||a.created_at||'')));
  const _lastActual=_actualVisits[0]||null;
  const _taskActs=clientTasks.map(t=>({date:String(t.done_at||t.updated_at||t.created_at||'').slice(0,10),type:'задача'})).filter(x=>x.date);
  const _negoActs=neg.map(n=>({date:String(n.created_at||'').slice(0,10),type:'переговоры'})).filter(x=>x.date);
  const _lastActivity=_taskActs.concat(_negoActs).sort((a,b)=>b.date.localeCompare(a.date))[0]||null;
  const _nextPlan=allRoutePlans.filter(r=>!r.removed&&!r.visited&&(r.visit_date||'')>=TODAY&&nameLooseMatch(r.client_name,c.name)).sort((a,b)=>(a.visit_date||'').localeCompare(b.visit_date||''))[0]||null;
  const activityStatusBlock='<div style="margin-bottom:16px"><div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:8px">📍 КОНТРОЛЬ КОНТАКТА</div>'
    +'<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">'
    +'<div class="cc-stat"><div class="cc-stat-label">Последний фактический визит</div><div style="font-size:13px;font-weight:600">'+(_lastActual?String(_lastActual.date||_lastActual.created_at||'').slice(0,10):'не зафиксирован')+'</div></div>'
    +'<div class="cc-stat"><div class="cc-stat-label">Последняя активность</div><div style="font-size:13px;font-weight:600">'+(_lastActivity?_lastActivity.date+' · '+_lastActivity.type:'нет')+'</div></div>'
    +'<div class="cc-stat"><div class="cc-stat-label">Следующий плановый визит</div><div style="font-size:13px;font-weight:600">'+(_nextPlan?_nextPlan.visit_date:'не запланирован')+'</div></div>'
    +'</div><div style="font-size:11px;color:var(--sub);margin-top:6px">Закрытие задачи и запись переговоров не заменяют фактический визит.</div></div>';

  const routeDatesBlock='<div style="margin-bottom:16px">'
    +'<div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:8px">📅 ВИЗИТЫ ПО МАРШРУТУ (этот месяц)</div>'
    +'<div style="background:var(--bg);border-radius:10px;padding:12px 14px">'
    +(_clientPlans.length
      ? _clientPlans.map(p=>{
          const d=(p.visit_date||'').split('-');
          const label=d.length===3?(parseInt(d[2],10)+'.'+d[1]):p.visit_date;
          const past=(p.visit_date||'')<TODAY;
          // Посещён / просрочен / запланирован
          const st=p.visited
            ? {t:'✓ был',bg:'var(--gb)',c:'var(--g)'}
            : (past?{t:'не был',bg:'var(--rb)',c:'var(--r)'}:{t:'план',bg:'#fff',c:'var(--sub)'});
          return '<span style="display:inline-block;margin:2px 6px 2px 0;padding:3px 9px;border-radius:6px;background:'+st.bg+';color:'+st.c+';font-size:12px;font-weight:600">'+label+' · '+st.t+'</span>';
        }).join('')
      : '<span style="font-size:12px;color:var(--sub)">В маршруте на этот месяц не запланирован</span>')
    +'</div></div>';

  const assortmentBlock='<div style="margin-bottom:16px">'
    +'<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">'
    +'<div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase">🏷 ЧЕМ ТОРГУЕТ</div>'
    +(_canEditAsrt?'<button onclick="openEditAssortment(\''+c.id+'\')" style="font-size:12px;padding:3px 10px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer">✏️ Изменить</button>':'')
    +'</div>'
    +'<div style="background:var(--bg);border-radius:10px;padding:12px 14px">'
    +(_asrt.cats.length
      ? _asrt.cats.map(cat=>'<span class="tag" style="background:var(--ab);color:var(--at);margin:2px 4px 2px 0;display:inline-block">'+esc(cat)+'</span>').join('')
        +(_asrt.note?'<div style="font-size:12px;color:var(--sub);margin-top:8px">📝 '+esc(_asrt.note)+'</div>':'')
      : '<span style="font-size:12px;color:var(--sub)">'+(_canEditAsrt?'Не заполнено — нажмите «Изменить», чтобы отметить разделы':'Не заполнено')+'</span>')
    +'</div></div>';

  // Маст-лист — что клиент покупает, по категориям, от большей выручки к меньшей
  const purchases = getClientPurchaseSummary(c);
  const maslistBlock = purchases.length
    ?'<div style="margin-bottom:16px"><div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:8px">🛒 МАСТ-ЛИСТ ЗАКУПОК</div>'
      +'<div style="background:var(--bg);border-radius:10px;padding:4px 14px">'
      +purchases.map((p,pi)=>{
        const rowId='mlcat_'+id+'_'+pi;
        const subgroups=Object.values(p.subgroups).sort((a,b)=>b.revenue_total-a.revenue_total);
        const subgroupsHtml=subgroups.map((sg,si)=>{
          const subRowId=rowId+'_sg'+si;
          const items=Object.values(sg.items).sort((a,b)=>(a.product_name||'').localeCompare(b.product_name||'','ru'));
          const itemsHtml=items.length
            ?items.map(it=>'<div data-master-skus="'+encodeURIComponent([...(it.skus||[])].join('|'))+'" style="display:flex;align-items:center;justify-content:space-between;padding:6px 0 6px 34px;border-bottom:1px solid var(--border);font-size:12px;color:var(--sub)"><span>'+it.product_name+(it.last_purchase_month?' <span style="color:var(--sub);opacity:0.7">· посл. '+monthLabel(it.last_purchase_month)+'</span>':'')+'</span><span style="white-space:nowrap;margin-left:10px">'+(it.qty_total?Math.round(it.qty_total)+' шт · ':'')+fmt(it.revenue_total)+' BYN</span></div>').join('')
            :'<div style="padding:6px 0 6px 34px;font-size:12px;color:var(--sub)">Нет детализации по товарам</div>';
          const sgLastTag=sg.last_purchase_month?'<span style="font-size:11px;color:var(--sub);margin-left:6px">посл. '+monthLabel(sg.last_purchase_month)+'</span>':'';
          return '<div>'
            +'<div style="display:flex;align-items:center;justify-content:space-between;padding:6px 0 6px 18px;cursor:pointer" onclick="toggleMlCat(\''+subRowId+'\',this)">'
              +'<span style="font-size:12px;color:var(--text)"><span class="mlcat-arrow" style="display:inline-block;transition:transform .15s;margin-right:6px;font-size:10px">▸</span>'+sg.subgroup+sgLastTag+'</span>'
              +'<span style="font-size:12px;color:var(--sub);white-space:nowrap;margin-left:10px">'+(sg.qty_total?Math.round(sg.qty_total)+' шт · ':'')+fmt(sg.revenue_total)+' BYN</span>'
            +'</div>'
            +'<div id="'+subRowId+'" style="display:none">'+itemsHtml+'</div>'
          +'</div>';
        }).join('');
        const yearsRow=['2023','2024','2025','2026'].map(y=>{
          const yd=p.years[y];
          if(!yd||(!yd.qty&&!yd.revenue))return'';
          return '<span style="margin-right:10px">'+y+': '+fmt(yd.revenue||0)+' BYN</span>';
        }).join('');
        const yearsHtml=yearsRow?'<div style="padding:4px 0 8px 18px;font-size:11px;color:var(--sub)">'+yearsRow+'</div>':'';
        const lastMonthTag=p.last_purchase_month?'<span style="font-size:11px;color:var(--sub);margin-left:8px">посл. отгрузка: '+monthLabel(p.last_purchase_month)+'</span>':'';
        return '<div style="border-bottom:1px solid var(--border)">'
          +'<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;cursor:pointer" onclick="toggleMlCat(\''+rowId+'\',this)">'
            +'<span style="font-size:13px;color:var(--text)"><span class="mlcat-arrow" style="display:inline-block;transition:transform .15s;margin-right:6px">▸</span>'+p.category+lastMonthTag+'</span>'
            +'<span style="font-size:13px;color:var(--sub);white-space:nowrap;margin-left:10px">'+(p.qty_total?Math.round(p.qty_total)+' шт · ':'')+fmt(p.revenue_total)+' BYN</span>'
          +'</div>'
          +'<div id="'+rowId+'" style="display:none">'+yearsHtml+subgroupsHtml+'</div>'
        +'</div>';
      }).join('')
      +'</div></div>'
    :'<div style="margin-bottom:16px"><div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:8px">🛒 МАСТ-ЛИСТ ЗАКУПОК</div>'
      +'<div style="background:var(--bg);border-radius:10px;padding:12px 14px;font-size:12px;color:var(--sub)">'
      +'По этому клиенту нет данных о закупках в истории из 1С.'
      +'</div></div>';

  const vh=cv.length?cv.map(v=>'<div class="visit-card has-task"><div class="visit-date">'+(v.date||v.created_at?.split('T')[0])+' · Визит</div><div class="visit-text">'+(v.text||'')+'</div>'+(v.result?'<div class="visit-result">✓ '+v.result+'</div>':'')+'</div>').join(''):'<div style="color:var(--sub);font-size:13px">Визитов пока нет</div>';
  const th=ct.length?ct.map(t=>{const d=daysDiff(t.due_date);const cls=d<0?'bad':d===0?'warn':'ok';const label=d<0?'Просрочено '+Math.abs(d)+'д':d===0?'Сегодня':'Через '+d+'д';return'<div class="visit-card has-task"><div class="visit-date">до '+t.due_date+'</div><div class="visit-text">'+esc(t.text||'')+'</div><div class="'+cls+'" style="font-size:11px;margin-top:4px">'+label+'</div><button onclick="doneTask(\''+t.id+'\')" style="margin-top:6px;font-size:11px;padding:5px 10px;border:1px solid var(--a);color:var(--a);border-radius:6px;background:none;cursor:pointer">📝 Отчитаться и закрыть</button></div>';}).join(''):'';
  const completedTasksHtml=completedTasks.length?completedTasks.map(t=>{
    const ach=t.result_achieved||'';
    const achLabel=ach==='yes'?'✅ Результат достигнут':ach==='partial'?'🟡 Достигнут частично':ach==='no'?'🔴 Результат не достигнут':(t.closed_by==='CRM'&&String(t.done_comment||'').includes('заменённая'))?'♻️ Заменена новой задачей':'✅ Задача закрыта';
    const achColor=(ach==='no'||ach==='partial')?'var(--r)':'var(--g)';
    const closedDate=(t.done_at||'').split('T')[0]||t.due_date||'—';
    const fact=t.fact_result||t.done_comment||'';
    const oldReport=!fact&&!t.proof&&!t.fail_reason&&!t.next_action;
    return '<div class="visit-card" style="border-left-color:'+(ach==='no'||ach==='partial'?'var(--r)':'var(--g)')+'">'
      +'<div class="visit-date">Закрыта '+closedDate+(t.closed_by?' · '+esc(t.closed_by):'')+'</div>'
      +'<div class="visit-text">'+esc(t.text||'')+'</div>'
      +'<div style="font-size:11px;font-weight:600;color:'+achColor+';margin-top:6px">'+achLabel+'</div>'
      +(fact?'<div style="font-size:12px;line-height:1.5;margin-top:5px"><b>Факт:</b> '+esc(fact)+'</div>':'')
      +(t.proof?'<div style="font-size:12px;line-height:1.5;margin-top:3px"><b>Подтверждение:</b> '+esc(t.proof)+'</div>':'')
      +(t.fail_reason?'<div style="font-size:12px;line-height:1.5;margin-top:3px;color:var(--r)"><b>Причина:</b> '+esc(t.fail_reason)+'</div>':'')
      +(t.next_action?'<div style="font-size:12px;line-height:1.5;margin-top:3px"><b>Следующее действие:</b> '+esc(t.next_action)+(t.next_contact_date?' · до '+t.next_contact_date:'')+'</div>':'')
      +(oldReport?'<div style="font-size:11px;color:var(--am);background:var(--amb);border-radius:6px;padding:6px 8px;margin-top:6px">Отчёт отсутствует: задача была закрыта по старой версии CRM.</div>':'')
      +'</div>';
  }).join(''):'';
  // Фото ТТ и мерчандайзинга — с датой съёмки, чтобы видеть, когда была последняя ревизия после визита
  const photosRaw = allClientPhotos.filter(p=>p.client_id===id).slice().sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
  const photoUrls = await Promise.all(photosRaw.map(p=>resolvePhotoUrl(p.url)));
  const photos = photosRaw.map((p,i)=>({...p,displayUrl:photoUrls[i]}));
  const ttPhotos = photos.filter(p=>p.type==='tt');
  const merchPhotos = photos.filter(p=>p.type==='merch');
  const photoThumb = p=>{
    const d=(p.created_at||'').split('T')[0];
    return '<div style="position:relative;flex-shrink:0"><img src="'+(p.displayUrl||'')+'" onclick="window.open(\''+(p.displayUrl||'')+'\',\'_blank\')" style="width:84px;height:84px;object-fit:cover;border-radius:8px;cursor:pointer;border:1px solid var(--border);display:block;background:var(--bg)">'
      +'<div style="position:absolute;bottom:2px;left:2px;right:2px;background:rgba(0,0,0,.55);color:#fff;font-size:9px;border-radius:4px;padding:1px 3px;text-align:center">'+d+'</div>'
      +'<button onclick="event.stopPropagation();deleteClientPhoto('+p.id+',\''+id+'\')" style="position:absolute;top:-4px;right:-4px;width:18px;height:18px;border-radius:50%;background:#fff;border:1px solid var(--border);font-size:10px;line-height:1;cursor:pointer;color:var(--r)">×</button></div>';
  };
  const addPhotoBtn=(type)=>'<button onclick="triggerPhotoUpload(\''+id+'\',\''+type+'\')" style="width:84px;height:84px;flex-shrink:0;border:1px dashed var(--border);border-radius:8px;background:none;cursor:pointer;font-size:20px;color:var(--sub)">📷+</button>';
  const photosBlock='<div style="margin-bottom:16px">'
    +'<div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:8px">📸 ФОТО ТТ И МЕРЧАНДАЙЗИНГА</div>'
    +'<div style="margin-bottom:12px"><div style="font-size:12px;color:var(--sub);margin-bottom:6px">Фото ТТ (внешний вид)'+(ttPhotos.length?' · '+ttPhotos.length:'')+'</div>'
      +'<div style="display:flex;gap:8px;overflow-x:auto;padding-bottom:4px">'+ttPhotos.map(photoThumb).join('')+addPhotoBtn('tt')+'</div></div>'
    +'<div><div style="font-size:12px;color:var(--sub);margin-bottom:6px">Мерчандайзинг'+(merchPhotos.length?' · '+merchPhotos.length:'')+'</div>'
      +'<div style="display:flex;gap:8px;overflow-x:auto;padding-bottom:4px">'+merchPhotos.map(photoThumb).join('')+addPhotoBtn('merch')+'</div></div>'
  +'</div>';

  document.getElementById('modal-client-content').innerHTML=
    '<div class="modal-head"><div>'
      +'<div class="modal-title">'+esc(c.name)+(isBoss?' <span style="cursor:pointer;font-size:14px" onclick="event.stopPropagation();openEditClientName(\''+id+'\')" title="Переименовать">✏️</span>':'')+'</div>'
      +'<div style="margin-top:4px">'+regionTag(c.region)+(c.code?' <span class="tag tag-gray">#'+c.code+'</span>':'')+' '+mgrTag
        +(c.client_status?'<span class="tag '+(c.client_status==='Рабочий'?'tag-m':'tag-gray')+'">'+c.client_status+'</span>':'')
      +'</div></div>'
      +'<button class="modal-close" onclick="closeModal(\'modal-client\')">×</button></div>'
    +claimBtn
    +((currentProfile?.access_scope||'standard')==='standard'&&(isBoss||currentProfile?.role==='manager'&&c.manager_name===currentProfile?.name)&&!c.is_archived?'<button type="button" class="cyr-entry" data-client-year-story="'+esc(c.id)+'"><span>Итоги года с Ресанта<small>Персональная анимация и поздравление клиента</small></span><b>→</b></button>':'')
    +(window.crmClientArchive?.allowed()&&(isBoss||c.manager_name===currentProfile?.name)?'<section id="client-archive-card" class="ca-panel"></section>':'')
    +((c.auto_created&&!c.reviewed)?'<div style="background:var(--amb);color:var(--am);border-radius:8px;padding:10px 12px;margin-bottom:10px;font-size:12px;line-height:1.5">'
      +'🆕 Карточка создана автоматически: клиент начал покупать в 1С. Заполните регион, категорию и ассортимент.'
      +(isBoss?'<div style="margin-top:8px"><div style="font-size:11px;margin-bottom:4px">Закрепить / переместить к менеджеру</div><select onchange="assignClientToManager(\''+id+'\',this.value)" style="width:100%;padding:7px;border:1px solid var(--a);border-radius:7px;background:#fff"><option value="">Выберите менеджера…</option>'+managerOptionsHtml(c.manager_name||'')+'</select></div>':'')
      +((isBoss||c.manager_name===currentProfile?.name)?'<button onclick="finishNew1CClient(\''+id+'\')" style="margin-top:8px;width:100%;padding:7px;border:1px solid var(--g);color:var(--g);background:#fff;border-radius:7px;cursor:pointer">✓ Завершить разбор карточки</button>':'')
      +'</div>':'')
    +addrBlock
    +'<section id="nt-client-point" class="nt-point" hidden></section>'
    +'<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;margin-top:12px">'
      +'<div class="cc-stat" style="cursor:pointer" onclick="openEditContact(\''+id+'\')"><div class="cc-stat-label">Контакт (ЛПР) ✏️</div><div style="font-size:13px;font-weight:500">'+(c.contact||'—')+'</div></div>'
      +'<div class="cc-stat" style="cursor:pointer" onclick="openEditContact(\''+id+'\')"><div class="cc-stat-label">Телефон ✏️</div><div style="font-size:13px;font-weight:500">'+(c.phone||'—')+'</div></div>'
      +'<div class="cc-stat" style="cursor:pointer" onclick="openEditContact(\''+id+'\')"><div class="cc-stat-label">Email ✏️</div><div style="font-size:12px;font-weight:500">'+(c.email?'<a href="mailto:'+c.email+'" style="color:var(--a)" onclick="event.stopPropagation()">'+c.email+'</a>':'—')+'</div></div>'
      +'<div class="cc-stat"><div class="cc-stat-label">Оборот BYN</div><div style="font-size:16px;font-weight:600">'+fmt(c.revenue_total)+'</div></div>'
      +'<div class="cc-stat" '+(canEditClientCategory(c)?'style="cursor:pointer" onclick="openEditClientDetails(\''+c.id+'\')" title="Изменить категорию"':'')+'><div class="cc-stat-label">Категория клиента'+(canEditClientCategory(c)?' ✏️':'')+'</div><div style="font-size:14px;font-weight:600">'+(c.role_type||'не задана')+'</div></div>'
      +'<div class="cc-stat" style="cursor:pointer" onclick="openEditSku(\''+c.id+'\')" title="Нажмите, чтобы изменить"><div class="cc-stat-label">SKU всего / наше ✏️</div><div style="font-size:14px;font-weight:600">'+(c.sku_count??'—')+' / '+(c.sku_our??'—')+'</div></div>'
      +'<div class="cc-stat"><div class="cc-stat-label">Визитов в CRM</div><div style="font-size:16px;font-weight:600">'+cv.length+'</div></div>'
    +'</div>'
    +'<div style="font-size:11px;color:var(--sub);margin-bottom:16px">Нажмите на контакт/телефон/email, чтобы изменить</div>'
    +activityStatusBlock
    +routeDatesBlock
    +assortmentBlock
    +photosBlock
    +abcClientCardHtml(c)
    +'<div data-stock-card data-stock-client="'+esc(id)+'"></div>'
    +maslistBlock
    +negBlock
    +(th?'<div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:8px">ОТКРЫТЫЕ ЗАДАЧИ</div>'+th:'')
    +(completedTasksHtml?'<div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin:16px 0 8px">ВЫПОЛНЕННЫЕ ЗАДАЧИ'+(clientTasks.filter(t=>t.done).length>10?' · последние 10':'')+'</div>'+completedTasksHtml:'')
    +'<div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase;margin:12px 0 8px">ИСТОРИЯ ВИЗИТОВ В CRM</div>'
    +vh
    +'<div style="display:flex;gap:8px;margin-top:16px">'
    +'<button class="btn-primary" style="flex:1" onclick="closeModal(\'modal-client\');openAddVisit(\''+id+'\')">+ Записать визит</button>'
    +'<button onclick="openAIAnalysis(\''+id+'\')" style="padding:12px 16px;background:linear-gradient(135deg,#7C3AED,#4F46E5);color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap">🤖 ИИ-анализ</button>'
    +'</div>'
    +(isBoss?'<div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">'
      +'<div style="font-size:11px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:8px">⚙️ Управление клиентом</div>'
      +'<div style="display:flex;gap:8px;flex-wrap:wrap">'
      +'<button onclick="openEditClientDetails(\''+id+'\')" style="padding:8px 14px;border:1px solid var(--border);border-radius:8px;background:none;cursor:pointer;font-size:12px">📝 Изменить регион/адрес/категорию/статус</button>'
      +'<button onclick="openMergeClient(\''+id+'\')" style="padding:8px 14px;border:1px solid var(--border);border-radius:8px;background:none;cursor:pointer;font-size:12px">🔗 Объединить с другим клиентом (дубль)</button>'
      +'</div></div>':'');
  document.getElementById('modal-client').classList.add('open');
  void window.crmStockAdvice?.mount(document.getElementById('modal-client-content'));
  window.crmNegotiations?.mountPoint(id);
  void window.crmClientArchive?.mount(c,document.getElementById('client-archive-card'));
}

// ===== КАТЕГОРИИ ПО РЕГЛАМЕНТУ =====
// Частота визитов (дней между визитами)
function visitFrequencyDays(cat){
  if(!cat)return 30;
  const c=cat.toString().toUpperCase();
  if(c.includes('ААА')||c.includes('AAA'))return 7;
  if(c==='А'||c==='A')return 7;
  if(c==='B'||c==='В')return 14;
  return 30; // C и остальные
}

function catTag(cat){
  if(!cat)return'<span class="tag tag-gray">—</span>';
  const c=cat.toString().toUpperCase();
  if(c.includes('ААА')||c.includes('AAA'))return'<span class="tag" style="background:#7C3AED20;color:#7C3AED">ААА</span>';
  if(c==='А'||c==='A')return'<span class="tag tag-r">А</span>';
  if(c==='B'||c==='В')return'<span class="tag tag-v">B</span>';
  if(c==='C'||c==='С')return'<span class="tag tag-m">C</span>';
  return'<span class="tag tag-gray">'+esc(cat)+'</span>';
}

function nextVisitDate(cat){
  const days=visitFrequencyDays(cat);
  return addLocalDays(TODAY,days);
}

function daysSinceVisit(clientId){
  const last=latestClientVisit(clientId);
  if(!last)return 9999;
  return Math.max(0,Math.abs(daysDiff(visitDate(last))));
}

function isDueToday(client){
  const freq=visitFrequencyDays(client.role_type);
  const since=daysSinceVisit(client.id);
  return since>=freq;
}

// ===== АВТОМАРШРУТ =====
// Ключ для сортировки по адресу — убираем разнобой в написании ("ул.", "б.",
// "бул.", "дом", "№" и т.д.), чтобы один и тот же адрес, записанный по-разному
// (например "Б. Дружбы, 11А" и "ул.Б. Дружбы, дом № 3а"), группировался вместе,
// а не разъезжался по списку. Числа в номере дома дополняются нулями,
// чтобы "дом 5" шёл раньше "дом 12" (обычная сортировка строк ставит "12" раньше "5").
// ВАЖНО: это упрощённая эвристика на основе текста адреса, а не реальные
// координаты — при сильно "кривых" адресах порядок может быть неидеальным.
// Для точной оптимизации маршрута нужны координаты (геокодирование), см. обсуждение.
function addressSortKey(addr){
  let s=(addr||'').toString().toLowerCase().trim();
  s=s.replace(/\(.*?\)/g,' '); // убираем координаты в скобках, если есть
  s=s.replace(/[№.,]/g,' ');
  // JS-регэксп \b не распознаёт кириллицу как "словесные" символы, поэтому
  // вместо \b убираем служебные слова токенами по пробелам
  const stop=new Set(['ул','улица','б','бул','бульвар','пр-т','пр','проспект','пер','переулок','мкр','микрорайон','дом','д']);
  s=s.split(/\s+/).filter(t=>t && !stop.has(t)).join(' ');
  return s.replace(/\d+/g, m=>m.padStart(6,'0'));
}

// Расстояние между двумя точками по координатам (км), формула гаверсинуса
function haversineKm(a,b){
  const R=6371;
  const dLat=(b.lat-a.lat)*Math.PI/180, dLng=(b.lng-a.lng)*Math.PI/180;
  const la1=a.lat*Math.PI/180, la2=b.lat*Math.PI/180;
  const h=Math.sin(dLat/2)**2+Math.cos(la1)*Math.cos(la2)*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(Math.min(1,h)));
}

// Простая "жадная" сортировка точек по маршруту: от текущей точки едем в ближайшую
// ещё не посещённую. Не идеальный оптимум (настоящий TSP решать дольше и незачем
// на 5-15 точках), но для реального маршрута по городу вполне достаточно.
function orderByNearestNeighbor(list){
  const pts=list.slice();
  const ordered=[];
  let current=pts.shift();
  ordered.push(current);
  while(pts.length){
    let bestIdx=0,bestDist=Infinity;
    pts.forEach((p,i)=>{const d=haversineKm(current,p); if(d<bestDist){bestDist=d;bestIdx=i;}});
    current=pts.splice(bestIdx,1)[0];
    ordered.push(current);
  }
  return ordered;
}

// Группируем список точек по городу, а внутри города — по улице/адресу
// (по регламенту: не прыгать между районами и улицами туда-обратно,
// закрывать один участок полностью, потом ехать в следующий).
// Если у всех точек города есть координаты (после геокодирования) — строим
// порядок по реальному расстоянию. Иначе — эвристика по тексту адреса.
function groupByCity(list){
  const order=[];
  const byCity={};
  list.forEach(c=>{
    const city=(c.city||c.region||'—').trim()||'—';
    if(!byCity[city]){byCity[city]=[];order.push(city);}
    byCity[city].push(c);
  });
  order.forEach(city=>{
    const group=byCity[city];
    const withCoords=group.filter(c=>c.lat!=null&&c.lng!=null);
    if(group.length>1 && withCoords.length===group.length){
      byCity[city]=orderByNearestNeighbor(group);
    } else {
      byCity[city]=group.slice().sort((a,b)=>addressSortKey(a.address).localeCompare(addressSortKey(b.address),'ru'));
    }
  });
  return order.flatMap(city=>byCity[city]);
}

// ===== ГЕОКОДИРОВАНИЕ АДРЕСОВ (для сортировки маршрута по реальному расстоянию) =====
// Используем бесплатный сервис OpenStreetMap Nominatim — без API-ключа,
// но с ограничением "не чаще 1 запроса в секунду", поэтому процесс не мгновенный.
let geocodingInProgress=false;
async function geocodeAllClients(){
  if(geocodingInProgress)return;
  const todo=allClients.filter(c=>c.address&&(c.lat==null||c.lng==null));
  if(!todo.length){alert('У всех клиентов с адресом уже есть координаты.');return;}
  const mins=Math.ceil(todo.length*1.1/60);
  if(!confirm('Геокодировать '+todo.length+' адрес(ов)?\nЭто займёт примерно '+mins+' мин. — не закрывайте вкладку, пока идёт процесс.'))return;
  geocodingInProgress=true;
  const btn=document.getElementById('geocode-btn');
  let done=0, failed=0;
  for(const c of todo){
    if(btn)btn.textContent='📍 Геокодирую... '+(done+failed)+'/'+todo.length;
    try{
      const q=encodeURIComponent((c.address||'')+', '+(c.city||c.region||'')+', Беларусь');
      const res=await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q='+q);
      const data=await res.json();
      if(data && data[0]){
        const lat=parseFloat(data[0].lat), lng=parseFloat(data[0].lon);
        await db.from('clients').update({lat,lng,geocoded_at:new Date().toISOString()}).eq('id',c.id);
        c.lat=lat; c.lng=lng;
        done++;
      } else {
        failed++;
      }
    }catch(e){ failed++; }
    await new Promise(r=>setTimeout(r,1100)); // не чаще 1 запроса/сек — правило Nominatim
  }
  geocodingInProgress=false;
  if(btn)btn.textContent='📍 Геокодировать адреса';
  alert('Готово: '+done+' успешно, '+failed+' не найдено (проверьте написание адреса вручную у этих клиентов).');
}

function autoRoute(mode){
  let candidates=allClients.filter(c=>c.address);
  const myName=currentProfile?.name;

  if(mode==='my'){
    // Мои клиенты которым пора визит
    candidates=candidates.filter(c=>c.manager_name===myName&&isDueToday(c));
    if(!candidates.length){
      alert('🎉 У всех ваших клиентов визиты в срок! Нет просроченных или запланированных на сегодня.');
      return;
    }
    // Сортировка: сначала просроченные ААА/А, потом B, потом C
    const priority={'ААА':0,'AAA':0,'А':1,'A':1,'В':2,'B':2,'С':3,'C':3};
    candidates.sort((a,b)=>{
      const pa=priority[a.role_type?.toUpperCase()]??5;
      const pb=priority[b.role_type?.toUpperCase()]??5;
      if(pa!==pb)return pa-pb;
      return daysSinceVisit(b.id)-daysSinceVisit(a.id);
    });
    // Берём топ-10 на день
    candidates=candidates.slice(0,10);
    candidates=groupByCity(candidates);
  } else if(mode==='overdue'){
    // Все клиенты у кого дата визита просрочена
    candidates=candidates.filter(c=>(c.manager_name===myName||!myName)&&daysSinceVisit(c.id)>visitFrequencyDays(c.role_type));
    candidates.sort((a,b)=>daysSinceVisit(b.id)-daysSinceVisit(a.id));
    candidates=candidates.slice(0,10);
    candidates=groupByCity(candidates);
  }

  routeClients=candidates;
  renderRoute();
  // Скроллим к списку
  setTimeout(()=>document.getElementById('route-list-wrap')?.scrollIntoView({behavior:'smooth'}),100);
}

// ===== МАРШРУТ ДНЯ =====
let routeClients = [];

function filterRouteClients(){
  const q=document.getElementById('route-search').value.toLowerCase();
  const res=document.getElementById('route-search-results');
  if(!q){res.style.display='none';return;}
  const filtered=allClients.filter(c=>c.address&&c.name.toLowerCase().includes(q)&&!routeClients.find(r=>r.id===c.id)).slice(0,10);
  res.style.display=filtered.length?'block':'none';
  res.innerHTML=filtered.map(c=>'<div style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--border);font-size:13px" onmousedown="addToRoute(\''+c.id+'\')"><div style="font-weight:500">'+catTag(c.role_type)+' '+esc(c.name)+'</div><div style="font-size:11px;color:var(--sub);margin-top:2px">📍 '+esc(c.address||'')+'</div></div>').join('');
}

function addToRoute(id){
  const c=allClients.find(x=>x.id===id);
  if(!c||routeClients.find(r=>r.id===id))return;
  if(!c.address){alert('У этого клиента нет адреса в базе');return;}
  routeClients.push(c);
  document.getElementById('route-search').value='';
  document.getElementById('route-search-results').style.display='none';
  renderRoute();
}

function removeFromRoute(id){
  routeClients=routeClients.filter(c=>c.id!==id);
  renderRoute();
}

function clearRoute(){routeClients=[];renderRoute();}

function fullAddr(c){
  var addr = (c.address||'').trim();
  var city = (c.city||'').trim();
  var region = (c.region||'').trim();

  // Если адрес пустой — пропускаем (не добавляем в маршрут)
  if(!addr) return '';

  // Если адрес уже содержит область/город — просто добавляем страну
  var hasGeo = addr.toLowerCase().includes('обл') ||
    addr.toLowerCase().includes('г.') ||
    addr.toLowerCase().includes('беларус') ||
    /витебск|могил|гомел|минск|орша|бобруй|мозыр|рогач|лельч|петрик|туров|житков|быхов|кричев|горк|полоцк|новополо|глубок|поставы|браслав|шумилин|чашник/i.test(addr);

  if(hasGeo) return addr;

  // Добавляем город из плана маршрута (самый точный источник)
  if(city) return 'Беларусь, '+city+', '+addr;

  // Иначе добавляем регион клиента
  if(region) return 'Беларусь, '+region+', '+addr;

  return 'Беларусь, '+addr;
}

let currentGeo=null, geoRequested=false;
function requestGeolocation(){
  if(geoRequested||!navigator.geolocation)return;
  geoRequested=true;
  navigator.geolocation.getCurrentPosition(
    pos=>{currentGeo={lat:pos.coords.latitude,lng:pos.coords.longitude};renderRoute();},
    err=>{console.log('Геолокация недоступна:',err.message);},
    {enableHighAccuracy:true,timeout:8000}
  );
}

function buildYandexUrl(){
  var valid=routeClients.filter(c=>fullAddr(c));
  if(!valid.length)return'#';
  var points=valid.map(c=>encodeURIComponent(fullAddr(c)));
  if(currentGeo)points.unshift(currentGeo.lat+','+currentGeo.lng);
  if(points.length===1)return'https://yandex.by/maps/?text='+points[0]+'&z=15';
  return'https://yandex.ru/maps/?rtext='+points.join('~')+'&rtt=auto&mode=routes';
}

function buildGoogleUrl(){
  var valid=routeClients.filter(c=>fullAddr(c));
  if(!valid.length)return'#';
  if(valid.length===1){
    var q=encodeURIComponent(fullAddr(valid[0]));
    return currentGeo
      ?'https://www.google.com/maps/dir/?api=1&origin='+currentGeo.lat+','+currentGeo.lng+'&destination='+q+'&travelmode=driving'
      :'https://www.google.com/maps/search/?api=1&query='+q;
  }
  var dest=encodeURIComponent(fullAddr(valid[valid.length-1]));
  var waypointsList=valid.slice(0,-1).map(c=>encodeURIComponent(fullAddr(c)));
  var url='https://www.google.com/maps/dir/?api=1&destination='+dest+'&waypoints=optimize:true|'+waypointsList.join('|')+'&travelmode=driving';
  if(currentGeo)url+='&origin='+currentGeo.lat+','+currentGeo.lng;
  return url;
}

function routeTaskHtml(tasks,id){
  if(!tasks||!tasks.length)return '';
  // Approved product names belong to the base route renderer as well as the
  // optional compatibility module. Never rewrite saved task text or quantities.
  const items=tasks.map((t,i)=>'<div class="route-task-item'+(isStandRouteTask(t)?' route-task-stand':'')+'">'+
    (tasks.length>1?'<b>'+(i+1)+'.</b> ':'')+esc(routeTaskDisplayText(t))+'</div>').join('');
  const photoPlacements=[...new Set(tasks.filter(t=>t.source==='stand_advice'&&t.ai_selection_context?.completion_visit_id&&!t.done)
    .map(t=>t.ai_selection_context.placement_id).filter(value=>/^[\da-f-]{36}$/i.test(value)))];
  const photoActions=photoPlacements.map(placement=>'<button type="button" class="btn-secondary" onclick="event.stopPropagation();window.crmOpenStandVisitPhoto(\''+placement+'\').catch(e=>alert(e.message))">Загрузить фото стенда</button>').join('');
  return '<div id="'+id+'" class="route-task-box route-task-collapsed" onclick="event.stopPropagation();toggleRouteTaskBlock(\''+id+'\')">'
    +'<div class="route-task-head">📌 '+(tasks.length===1?'Задача':'Задачи: '+tasks.length)+'</div>'
    +'<div class="route-task-text">'+items+'</div>'
    +'<span class="route-task-toggle">Показать полностью ▾</span>'
    +photoActions
    +'</div>';
}
function isStandRouteTask(task){
  return task.source==='stand_advice'||task.source==='stand_vision';
}
function routeTaskSlot(tasks,taskId,routeId,stops){
  const clientTasks=tasks.filter(task=>!isStandRouteTask(task));
  const html=routeTaskHtml(clientTasks,taskId);
  if(!routeId)return html;
  stops.push({routeId:String(routeId),taskId,tasks:clientTasks});
  return '<div data-stand-route-tasks="'+escAttr(routeId)+'">'+html+'</div>';
}
window.addEventListener('crm-stand-task-photo-saved',()=>{
  if(document.getElementById('page-route')?.classList.contains('active'))renderRoute();
  if(document.getElementById('page-my-routes')?.classList.contains('active'))renderMyRoutes();
});
function routeTaskDisplayText(t){
  let text=String(t.text||'');
  if(t.source==='stand_advice'&&t.ai_selection_context?.completion_visit_id&&!t.done)text+=' · Визит сохранён, ожидается новое фото стенда.';
  for(const item of Array.isArray(t.ai_stock_items)?t.ai_stock_items:[]){
    if(!item||typeof item!=='object')continue;
    const sku=String(item.sku||'').trim();
    let product=String(item.product||item.product_name||'').trim();
    if(!product&&sku&&typeof allPrice!=='undefined'){
      const names=[...new Set((Array.isArray(allPrice)?allPrice:[]).filter(x=>String(x.sku||'').trim()===sku).map(x=>String(x.product||x.product_name||'').trim()).filter(Boolean))];
      if(names.length===1)product=names[0];
    }
    if(!sku&&!product)continue;
    if(product&&text.includes(product)&&(!sku||text.includes(sku)))continue;
    if(sku&&product){
      const escaped=sku.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');let found=false;
      text=text.replace(new RegExp('(^|[^A-Za-z0-9/])'+escaped+'(?=$|[^A-Za-z0-9/])','g'),(_,prefix)=>{found=true;return prefix+sku+' · '+product;});
      if(found)continue;
    }
    const qty=Number(item.qty);
    const line=[sku,product||'Название товара не указано'].filter(Boolean).join(' · ')+(Number.isFinite(qty)&&qty>0?' — '+qty+' шт.':'');
    if(!text.includes(line))text+='\n'+line;
  }
  return text;
}

function toggleRouteTaskBlock(id){
  const el=document.getElementById(id);
  if(!el)return;
  const expanded=el.classList.toggle('expanded');
  const toggle=el.querySelector('.route-task-toggle');
  if(toggle)toggle.textContent=expanded?'Свернуть ▴':'Показать полностью ▾';
}
function toggleRouteTasks(id){
  const shortEl=document.getElementById(id+'_short');
  const fullEl=document.getElementById(id+'_full');
  if(!shortEl||!fullEl)return;
  const showingFull=fullEl.style.display==='block';
  shortEl.style.display=showingFull?'block':'none';
  fullEl.style.display=showingFull?'none':'block';
}

function renderRoute(){
  requestGeolocation();
  const empty=document.getElementById('route-empty');
  const wrap=document.getElementById('route-list-wrap');
  const today=new Date().toLocaleDateString('ru-RU',{weekday:'long',day:'numeric',month:'long'});
  document.getElementById('route-date-label').textContent=today;
  if(!routeClients.length){empty.style.display='block';wrap.style.display='none';return;}
  empty.style.display='none';wrap.style.display='block';
  document.getElementById('route-count').textContent=routeClients.length;
  let lastCity=null;
  const standStops=[];
  const routeList=document.getElementById('route-list');
  routeList.innerHTML=routeClients.map((c,i)=>{
    const isNetwork=!!c.is_network_point;
    const linkedVisitIds=isNetwork?[]:[...new Set([c.id,...(Array.isArray(c.linked_client_ids)?c.linked_client_ids:[])].filter(Boolean).map(String))];
    const since=isNetwork?0:Math.min(...linkedVisitIds.map(id=>daysSinceVisit(id)));
    const freq=isNetwork?9999:visitFrequencyDays(c.role_type);
    const overdue=!isNetwork&&since>=freq;
    const sinceLabel=isNetwork?(c.network_transfer_status==='completed'||c.visited?'Передача выполнена':'Сетевая передача по маршруту'):(since===9999?'Ни разу не посещён':since+'д назад');
    const visited=isNetwork?(c.network_transfer_status==='completed'||c.visited===true):allVisits.some(v=>linkedVisitIds.includes(String(v.client_id))&&(v.date||v.created_at?.split('T')[0])===TODAY);
    const clientTasks=isNetwork?[]:allTasks.filter(t=>linkedVisitIds.includes(String(t.client_id))&&t.source!=='stand_advice'&&isActiveTask(t));
    const rtTaskId='rttask_'+i+'_'+c.id;
    const taskLine=isNetwork?'':routeTaskSlot(clientTasks,rtTaskId,c.route_plan_id,standStops);
    const cityNow=(c.city||c.region||'—').trim()||'—';
    const cityHeader=cityNow!==lastCity?'<div style="font-size:12px;font-weight:600;color:var(--at);margin:14px 0 6px;padding-top:'+(lastCity===null?'0':'8px')+'">📍 '+cityNow+'</div>':'';
    lastCity=cityNow;
    const realClient=isNetwork?null:(String(c.id).startsWith('plan_')?allClients.find(x=>nameLooseMatch(x.name,c.name)):c);
    const infoClick=realClient?' onclick="openClient(\''+realClient.id+'\')" style="cursor:pointer"':'';
    const skuBtn=realClient?'<button onclick="event.stopPropagation();openEditSku(\''+realClient.id+'\')" title="Пересчёт SKU" style="padding:8px 10px;background:none;border:1px solid var(--border);border-radius:8px;font-size:12px;cursor:pointer;white-space:nowrap">🔢 SKU</button>':'';
    const gpsBtn=realClient?'<button onclick="event.stopPropagation();checkinHere(\''+realClient.id+'\',this,\'route\')" title="Снять текущие координаты торговой точки" style="padding:8px 10px;background:#fff;border:1px solid var(--g);color:var(--g);border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap">📍 На точке</button>':'';
    const action=isNetwork
      ?(visited?'<span style="font-size:11px;color:var(--g);font-weight:700">✓ Передача</span>':'<button onclick="event.stopPropagation();openNetworkTransfer(\''+c.route_plan_id+'\')" style="padding:8px 12px;background:#1D4ED8;color:#fff;border:none;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap">Отметить передачу</button>')
      :(visited?'<span style="font-size:11px;color:var(--g);font-weight:600">✓ Визит</span>':'<button onclick="event.stopPropagation();openQuickVisit(\''+c.id+'\',null,'+(c.route_plan_id?'\''+c.route_plan_id+'\'':'null')+')" style="padding:8px 12px;background:var(--a);color:#fff;border:none;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap">Визит ✍️</button>');
    return cityHeader+'<div class="route-client" style="'+(visited?'opacity:0.6;':'')+(overdue?'border-left:3px solid var(--r);':'')+(isNetwork?'border-left:3px solid #1D4ED8;':'')+'">'
      +'<div class="route-num" style="'+(visited?'background:#27500A':'')+'">'+(visited?'✓':i+1)+'</div>'
      +'<div class="route-info"'+infoClick+'>'
        +'<div class="route-name">'+(isNetwork?'🏬 <span class="tag" style="background:#DBEAFE;color:#1D4ED8">AAA · передача</span> ':catTag(c.role_type)+' ')+esc(c.name)+'</div>'
        +'<div class="route-addr">📍 '+esc(c.address||'')+'</div>'
        +'<div style="font-size:11px;margin-top:3px;color:'+(overdue?'var(--r)':isNetwork?'#1D4ED8':'var(--sub)')+'">'+sinceLabel+(overdue?' ⚠️':'')+'</div>'
        +taskLine
        +(!isNetwork&&c.route_plan_id?'<div class="crm-stand-photo-reminder" hidden data-stand-photo-route="'+escAttr(c.route_plan_id)+'"></div>':'')
      +'</div>'
      +'<div class="route-actions">'+action+gpsBtn+skuBtn+'</div>'
      +(isNetwork?'':'<button class="route-del" onclick="event.stopPropagation();removeFromRoute(\''+c.id+'\')">×</button>')
    +'</div>';
  }).join('');
  const stands=window.crmStandPhotoReminders;
  if(stands)void stands.mergeTasks(routeList,standStops).then(()=>stands.routeList(TODAY));
  document.getElementById('btn-yandex-route').href=buildYandexUrl();
  document.getElementById('btn-google-route').href=buildGoogleUrl();
  const geoEl=document.getElementById('geo-status');
  if(geoEl)geoEl.textContent=currentGeo?'📍 Ваше местоположение определено — навигатор построит маршрут от вас, Google также подберёт кратчайший порядок точек':'📍 Определяем ваше местоположение для построения маршрута от текущей точки...';
}

// ===== БЫСТРЫЙ ВИЗИТ (2 минуты) =====
let qvCurrentIndex = -1;

// ===== АВТОСОХРАНЕНИЕ ЧЕРНОВИКА ВИЗИТА =====
// Чинит потерю данных, если менеджер начал заполнять визит, переключился в другое
// приложение (например, звонилку) — и вкладка с CRM выгрузилась из памяти планшета
// или обновилась. Сохраняем в localStorage при каждом изменении поля и
// восстанавливаем при открытии формы для того же клиента.
const QV_DRAFT_MAX_AGE_MS = 1000*60*60*24*3; // не подсовываем черновик старше 3 суток
function saveQVDraft(){
  const cid=document.getElementById('qv-client-id')?.value;
  if(!cid)return;
  try{
    const draft={
      result:document.getElementById('qv-result-val').value,
      sku:document.getElementById('qv-sku').value,
      skuOur:document.getElementById('qv-sku-our').value,
      category:document.getElementById('qv-category').value,
      text:document.getElementById('qv-text').value,
      ts:Date.now()
    };
    localStorage.setItem('qvdraft_'+cid, JSON.stringify(draft));
  }catch(e){ /* localStorage недоступен (приватный режим и т.п.) — не критично, просто не восстановим */ }
}
function loadQVDraft(clientId){
  try{
    const raw=localStorage.getItem('qvdraft_'+clientId);
    if(!raw)return null;
    const draft=JSON.parse(raw);
    if(!draft||(Date.now()-(draft.ts||0))>QV_DRAFT_MAX_AGE_MS)return null;
    return draft;
  }catch(e){return null;}
}
function clearQVDraft(clientId){
  try{localStorage.removeItem('qvdraft_'+clientId);}catch(e){}
}
const QV_RESULT_BTN_BY_VALUE={'✅ Заказ':'qvr-order','🤝 Переговоры':'qvr-talk','❌ Не застал':'qvr-miss','📦 Мерчендайзинг':'qvr-merch','📚 Обучение':'qvr-edu','💬 Работа с ЛПР':'qvr-lpr','📞 Звонок':'qvr-call'};

// ===== ОТКРЫТЫЕ ЗАДАЧИ КЛИЕНТА В ФОРМЕ ВИЗИТА (универсально для обеих форм) =====
// По регламенту ("Главная логика сайта"): после каждого визита менеджер обязан
// отметить выполнение задачи или указать причину невыполнения — просто
// записать визит и молча оставить задачу висеть нельзя.
let qvTaskDecisions={};
let vTaskDecisions={};
let qvStandTaskRequest=null;
function renderOpenTasksBlock(clientId,containerId,prefix,decisions,standTasks=[]){
  for(const k in decisions)delete decisions[k];
  const el=document.getElementById(containerId);
  if(!el)return;
  const tasks=allTasks.filter(t=>t.client_id===clientId&&!isStandRouteTask(t)&&isActiveTask(t)).concat(standTasks);
  if(!tasks.length){el.style.display='none';el.innerHTML='';return;}
  el.style.display='block';
  const defaultNewDate=addLocalDays(TODAY,3);
  el.innerHTML='<div style="font-size:11px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:8px">✅ Открытые задачи по клиенту — отметьте результат</div>'
    +tasks.map(t=>{
      const tid=t.id;
      return '<div class="'+prefix+'-task-item" data-task-id="'+tid+'" style="background:var(--bg);border-radius:8px;padding:10px;margin-bottom:8px">'
        +'<div style="font-size:12px;color:var(--text);margin-bottom:8px;white-space:pre-line">'+esc(routeTaskDisplayText(t))+'</div>'
        +'<div style="display:flex;gap:6px">'
        +'<button type="button" onclick="setTaskDecision(\''+tid+'\',true,this,'+prefix+'TaskDecisions,\''+prefix+'\')" style="flex:1;padding:6px;border-radius:8px;border:2px solid var(--border);background:#fff;cursor:pointer;font-size:12px">✅ Выполнено</button>'
        +'<button type="button" onclick="setTaskDecision(\''+tid+'\',false,this,'+prefix+'TaskDecisions,\''+prefix+'\')" style="flex:1;padding:6px;border-radius:8px;border:2px solid var(--border);background:#fff;cursor:pointer;font-size:12px">❌ Не выполнено</button>'
        +'</div>'
        +'<div id="'+prefix+'-task-notdone-'+tid+'" style="display:none;margin-top:6px">'
          +'<input type="text" id="'+prefix+'-task-reason-'+tid+'" placeholder="Причина невыполнения (например: не было директора)..." style="width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:8px;font-size:12px;margin-bottom:6px" oninput="'+prefix+'TaskDecisions[\''+tid+'\'].reason=this.value">'
          +'<label style="font-size:11px;color:var(--sub);display:block;margin-bottom:3px">Перенести на дату (уйдёт руководителю на согласование)</label>'
          +'<input type="date" id="'+prefix+'-task-newdate-'+tid+'" value="'+defaultNewDate+'" style="width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:8px;font-size:12px" onchange="'+prefix+'TaskDecisions[\''+tid+'\'].newDate=this.value" oninput="'+prefix+'TaskDecisions[\''+tid+'\'].newDate=this.value">'
        +'</div>'
      +'</div>';
    }).join('');
}
function setTaskDecision(taskId,done,btn,decisions,prefix){
  decisions[taskId]={done,reason:decisions[taskId]?.reason||'',newDate:decisions[taskId]?.newDate||document.getElementById(prefix+'-task-newdate-'+taskId)?.value};
  const item=btn.closest('.'+prefix+'-task-item');
  item.querySelectorAll('button').forEach(b=>{b.style.borderColor='var(--border)';b.style.background='#fff';});
  if(done){btn.style.borderColor='var(--g)';btn.style.background='var(--gb)';}
  else{btn.style.borderColor='var(--r)';btn.style.background='var(--rb)';}
  const notDoneBlock=document.getElementById(prefix+'-task-notdone-'+taskId);
  notDoneBlock.style.display=done?'none':'block';
  if(!done)document.getElementById(prefix+'-task-reason-'+taskId).focus();
}
function validateOpenTasksBlock(containerId,decisions){
  const items=document.querySelectorAll('#'+containerId+' [data-task-id]');
  for(const item of items){
    const tid=item.getAttribute('data-task-id');
    const decision=decisions[tid];
    if(!decision)return 'Отметьте по каждой открытой задаче: выполнена она или нет';
    if(!decision.done&&!decision.reason?.trim())return 'Укажите причину невыполнения по задаче — без этого нельзя сохранить визит';
    if(!decision.done&&!decision.newDate)return 'Укажите новую дату для переноса задачи';
  }
  return null;
}
async function applyOpenTasksDecisions(containerId,decisions){
  const items=document.querySelectorAll('#'+containerId+' [data-task-id]');
  for(const item of items){
    const tid=item.getAttribute('data-task-id');
    const decision=decisions[tid];
    if(!decision)continue;
    if(decision.done){
      const doneUpd={done:true,done_at:new Date().toISOString(),closed_by:currentProfile?.name||null,done_comment:'Выполнено во время визита',result_achieved:'yes'};
      await db.from('tasks').update(doneUpd).eq('id',tid);
      allTasks=allTasks.map(t=>t.id===tid?{...t,...doneUpd}:t);
    } else {
      const t=allTasks.find(x=>x.id===tid);
      const newText=(t?.text||'')+' | ❌ Не выполнено ('+TODAY+'): '+decision.reason.trim()+' → предложен перенос на '+decision.newDate;
      const upd={text:newText,due_date:decision.newDate,review_status:'pending'};
      await db.from('tasks').update(upd).eq('id',tid);
      allTasks=allTasks.map(x=>x.id===tid?{...x,...upd}:x);
    }
  }
}
async function renderQvOpenTasks(clientId){
  window.crmStockAdvice?.visit('qv-open-tasks',clientId);
  const stands=window.crmStandPhotoReminders;
  const routeId=qvRoutePlanId;
  const day=qvVisitDate;
  const host=document.getElementById('qv-open-tasks');
  const saveButton=document.getElementById('qv-save-visit');
  if(saveButton)saveButton.textContent='✓ Сохранить и перейти к следующей точке';
  qvStandTaskRequest=null;
  if(!stands||!routeId||!host){
    renderOpenTasksBlock(clientId,'qv-open-tasks','qv',qvTaskDecisions);
    return;
  }
  const request={pending:true};
  qvStandTaskRequest=request;
  host.style.display='block';
  host.textContent='Загружаю задачи по визиту…';
  try{
    const tasks=await stands.tasks([routeId]);
    if(qvStandTaskRequest!==request||!host.closest('#modal-quick-visit.open'))return;
    for(const task of tasks){
      allTasks=allTasks.filter(row=>row.id!==task.id);
      allTasks.push(task);
    }
    renderOpenTasksBlock(clientId,'qv-open-tasks','qv',qvTaskDecisions,tasks);
    if(tasks.some(task=>task.source==='stand_advice')){
      if(saveButton)saveButton.textContent='✓ Сохранить визит';
      const notice=document.createElement('p');
      notice.style.cssText='font-size:12px;color:var(--sub);margin:8px 0';
      notice.textContent='После визита загрузите новое фото стенда. Оно завершит отмеченные задачи.';
      host.appendChild(notice);
    }
    void stands.visit(day,routeId,tasks);
  }catch(_){
    if(qvStandTaskRequest!==request||!host.closest('#modal-quick-visit.open'))return;
    renderOpenTasksBlock(clientId,'qv-open-tasks','qv',qvTaskDecisions);
    host.style.display='block';
    const notice=document.createElement('p');
    notice.setAttribute('role','status');
    notice.textContent='Не удалось обновить задачи по стенду. ';
    const retry=document.createElement('button');
    retry.type='button';retry.className='btn-secondary';retry.textContent='Повторить';
    retry.onclick=()=>void renderQvOpenTasks(clientId);
    notice.appendChild(retry);
    host.appendChild(notice);
    void stands.visit(day,routeId,cached);
  }finally{request.pending=false;}
}
function validateQvOpenTasks(){
  if(qvStandTaskRequest?.pending)return 'Дождитесь загрузки задач по визиту.';
  return validateOpenTasksBlock('qv-open-tasks',qvTaskDecisions);
}
function applyQvTaskDecisions(){return applyOpenTasksDecisions('qv-open-tasks',qvTaskDecisions);}

function setQVResult(val){
  document.getElementById('qv-result-val').value=val;
  document.querySelectorAll('.qv-result-btn').forEach(b=>b.style.borderColor='var(--border)');
  event.currentTarget.style.borderColor='var(--a)';
  saveQVDraft();
}

function calcCategory(){
  const total=parseInt(document.getElementById('qv-sku').value)||0;
  const our=parseInt(document.getElementById('qv-sku-our').value)||0;
  let cat='',label='',color='var(--sub)';
  if(total>=200){cat='А';label='А (200+)';color='var(--r)';}
  else if(total>=51){cat='B';label='B (51–199)';color='var(--at)';}
  else if(total>0){cat='C';label='C (0–50)';color='var(--g)';}
  const el=document.getElementById('qv-cat-auto');
  el.textContent=label||'—';el.style.color=label?color:'var(--sub)';
  // Доля полки
  const shareEl=document.getElementById('qv-share-calc');
  if(total>0&&our>0){
    const pct=Math.round(our/total*100);
    const norm=cat==='А'?40:50; // норматив по регламенту
    shareEl.textContent='Доля полки: '+pct+'% (норма '+norm+'%+)';
    shareEl.style.color=pct>=norm?'var(--g)':'var(--r)';
  } else {
    shareEl.textContent='';
  }
  if(cat)selectCategory(cat);
}

function selectCategory(cat){
  document.getElementById('qv-category').value=cat;
  ['ааа','а','b','c'].forEach(k=>{
    const btn=document.getElementById('cat-btn-'+k);
    if(btn)btn.style.background='#fff',btn.style.borderColor='var(--border)';
  });
  const key=cat.toLowerCase();
  const active=document.getElementById('cat-btn-'+key);
  if(active){active.style.background='var(--ab)';active.style.borderColor='var(--a)';}
  saveQVDraft();
}

let qvVisitDate=TODAY;
let qvRoutePlanId=null; // id конкретной строки route_plans (точки маршрута), если визит открыт оттуда —
                         // нужно, чтобы отмечать посещённой ТОЛЬКО эту точку, а не все точки с тем же именем клиента

function openQuickVisit(clientId,visitDate,routePlanId){
  const plan=routePlanId?allRoutePlans.find(r=>String(r.id)===String(routePlanId)):null;
  if(plan?.client_id&&String(plan.client_id)!==String(clientId)&&
      !(plan.linked_client_ids||[]).some(id=>String(id)===String(clientId))){
    const selected=clientForRoutePlan(plan);
    if(!selected){alert('Карточка торговой точки недоступна. Обновите маршрут.');return;}
    clientId=selected.id;
  }
  window.crmNegotiations?.resetVisit('quick');
  qvVisitDate=visitDate||TODAY;
  qvRoutePlanId=routePlanId||null;
  // Ищем клиента — сначала в allClients, потом в routeClients (план маршрута)
  var c=allClients.find(x=>x.id===clientId);
  if(!c) c=routeClients.find(x=>x.id===clientId);
  if(!c){alert('Клиент не найден');return;}
  qvCurrentIndex=routeClients.findIndex(x=>x.id===clientId);
  document.getElementById('qv-client-id').value=clientId;
  document.getElementById('qv-title').textContent=c.name;
  document.getElementById('qv-addr').textContent=c.address||'';
  document.getElementById('qv-text').value='';
  document.getElementById('qv-result-val').value='';
  document.getElementById('qv-sku').value='';
  document.getElementById('qv-sku-our').value='';
  document.getElementById('qv-share-calc').textContent='';
  document.getElementById('qv-category').value=c.role_type||'';
  document.getElementById('qv-cat-auto').textContent='—';
  document.getElementById('qv-cat-auto').style.color='var(--sub)';
  var cur=c.role_type;
  var skuNow=(c.sku_count!=null||c.sku_our!=null)?(( c.sku_our??'—')+' / '+(c.sku_count??'—')+' (наше/всего)'):null;
  document.getElementById('qv-sku-current').textContent=skuNow?'(сейчас: '+skuNow+')':'(первый пересчёт)';
  ['ааа','а','b','c'].forEach(function(k){var btn=document.getElementById('cat-btn-'+k);if(btn){btn.style.background='#fff';btn.style.borderColor='var(--border)';}});
  if(cur){var active=document.getElementById('cat-btn-'+cur.toLowerCase());if(active){active.style.background='var(--ab)';active.style.borderColor='var(--a)';}}
  document.querySelectorAll('.qv-result-btn').forEach(function(b){b.style.borderColor='var(--border)';});
  document.getElementById('qv-draft-notice').style.display='none';
  var draft=loadQVDraft(clientId);
  if(draft){
    if(draft.text)document.getElementById('qv-text').value=draft.text;
    if(draft.sku)document.getElementById('qv-sku').value=draft.sku;
    if(draft.skuOur)document.getElementById('qv-sku-our').value=draft.skuOur;
    if(draft.result){
      document.getElementById('qv-result-val').value=draft.result;
      var btnId=QV_RESULT_BTN_BY_VALUE[draft.result];
      var btn=btnId&&document.getElementById(btnId);
      if(btn)btn.style.borderColor='var(--a)';
    }
    if(draft.sku||draft.skuOur)calcCategory();
    if(draft.category)selectCategory(draft.category);
    if(draft.text||draft.sku||draft.skuOur||draft.result){
      document.getElementById('qv-draft-notice').style.display='block';
    }
  }
  document.getElementById('modal-quick-visit').classList.add('open');
  const reminder=document.getElementById('qv-stand-photo-reminder');
  if(reminder){reminder.hidden=true;reminder.replaceChildren();}
  void renderQvOpenTasks(clientId);
}


// Перед сохранением визита всегда проверяем client_id на сервере.
// После объединения дублей открытый маршрут или восстановленный черновик может
// ещё хранить id удалённой карточки. Раньше такой id напрямую уходил в visits и
// Supabase отклонял запись по visits_client_id_fkey. Теперь находим актуальную
// карточку по id, имени или сохранённому алиасу и сохраняем визит без потери.
async function resolveLiveClientForVisit(rawId,fallbackClient){
  const oldId=String(rawId||'').trim();
  const fallback=fallbackClient||null;
  const names=[...new Set([
    fallback?.name,
    ...(fallback?clientNameVariants(fallback):[])
  ].map(x=>String(x||'').trim()).filter(Boolean))];

  async function fetchClientById(id){
    if(!id)return null;
    const {data,error}=await db.from('clients').select('*').eq('id',id).maybeSingle();
    if(error)throw error;
    return data&&!clientIsArchived(data)?data:null;
  }
  function syncResolvedClient(c){
    if(!c)return null;
    allClients=allClients.filter(x=>String(x.id)!==oldId||String(x.id)===String(c.id));
    const idx=allClients.findIndex(x=>String(x.id)===String(c.id));
    if(idx>=0)allClients[idx]={...allClients[idx],...c}; else allClients.push(c);
    routeClients=routeClients.map(x=>{
      const sameId=oldId&&String(x.id)===oldId;
      const sameName=names.some(n=>nameLooseMatch(x.name,n));
      return (sameId||sameName)?{...x,...c,id:c.id,route_plan_id:x.route_plan_id||null}:x;
    });
    _clientNameMatchCache=null;
    return c;
  }

  if(oldId&&!oldId.startsWith('plan_')){
    const direct=await fetchClientById(oldId);
    if(direct)return syncResolvedClient(direct);
  }

  if(names.length){
    const {data:aliases,error:aliasError}=await db.from('client_aliases').select('client_id,alias_name');
    if(aliasError)console.warn('Не удалось проверить алиасы клиента перед визитом:',aliasError);
    const hit=(aliases||[]).find(a=>names.some(n=>nameLooseMatch(a.alias_name,n)));
    if(hit){
      const byAlias=await fetchClientById(hit.client_id);
      if(byAlias)return syncResolvedClient(byAlias);
    }

    const {data:serverClients,error:clientsError}=await db.from('clients').select('*');
    if(clientsError)throw clientsError;
    const byName=(serverClients||[]).filter(c=>!clientIsArchived(c)).find(c=>names.some(n=>nameLooseMatch(c.name,n)));
    if(byName)return syncResolvedClient(byName);
  }
  return null;
}

async function saveQuickVisit(){
  const cid=document.getElementById('qv-client-id').value;
  const date=qvVisitDate,routeId=qvRoutePlanId;
  await window.crmVisitSkuReadyV1?.(qvTaskDecisions);
  if(document.getElementById('qv-client-id').value!==cid||qvVisitDate!==date||qvRoutePlanId!==routeId)return;
  const result=document.getElementById('qv-result-val').value;
  if(!result){alert('Выберите результат визита');return;}
  const tasksError=validateQvOpenTasks();
  if(tasksError){alert('⚠️ '+tasksError);return;}
  const text=document.getElementById('qv-text').value.trim()||result;
  const nmsHit=findNMS(text);
  if(nmsHit){
    alert('⚠️ В заметке визита обнаружена фраза-НМС («'+nmsHit+'»). По регламенту переговоров такие формулировки недопустимы — перефразируйте перед сохранением.');
    return;
  }
  const newCat=document.getElementById('qv-category').value;
  // ВАЖНО: раньше тут было parseInt(...)||null — а это превращало легитимный
  // 0 (например "наше SKU = 0", товара совсем не осталось) в null, и такое
  // значение молча терялось при сохранении. Теперь проверяем именно "поле
  // пустое", а не "значение равно нулю/ложно".
  const skuRaw=document.getElementById('qv-sku').value;
  const skuOurRaw=document.getElementById('qv-sku-our').value;
  const sku=skuRaw===''?null:parseInt(skuRaw);
  const skuOur=skuOurRaw===''?null:parseInt(skuOurRaw);
  // Найти клиента — в базе или в плане маршрута. Затем обязательно
  // перепроверить id на сервере: открытый маршрут/черновик мог сохраниться до
  // объединения дублей и содержать уже удалённый client_id.
  var c=allClients.find(x=>String(x.id)===String(cid))||routeClients.find(x=>String(x.id)===String(cid));
  var realId=String(cid).startsWith('plan_')?null:cid;
  try{
    const liveClient=await resolveLiveClientForVisit(realId,c);
    if(liveClient){c=liveClient;realId=liveClient.id;}
  }catch(e){
    alert('Не удалось проверить актуальную карточку клиента: '+e.message);
    return;
  }
  // Плановая точка без прямого id тоже должна найти актуальную карточку по
  // имени/алиасу. Если карточки в CRM действительно нет — визит сохраняется
  // без client_id, как и раньше.
  if(!realId&&c){
    try{
      const liveClient=await resolveLiveClientForVisit(null,c);
      if(liveClient){c=liveClient;realId=liveClient.id;}
    }catch(e){console.warn('Клиент из плана не найден в актуальной базе:',e);}
  }
  // Определяем РОВНО одну точку маршрута, к которой относится визит.
  let qvMatchedPlan=qvRoutePlanId?allRoutePlans.find(r=>String(r.id)===String(qvRoutePlanId)):null;
  if(!qvMatchedPlan&&c){
    const probeVisit={client_id:realId||null,manager_name:currentProfile?.name||(c&&c.manager_name)||null,date:qvVisitDate};
    const exact=allRoutePlans.filter(r=>!r.removed&&!routePlanVerified(r)&&r.visit_date===qvVisitDate
      &&routeClientMatchesVisit(r,probeVisit)
      &&managerLooseMatch(r.manager_name,currentProfile?.name||(c&&c.manager_name)));
    // Без явного id связываем только однозначное совпадение на фактическую дату.
    qvMatchedPlan=exact.length===1?exact[0]:null;
  }
  // Быстрый визит из маршрута тоже фиксирует реальную координату визита.
  // Раньше быстрый визит сохранялся без GPS, поэтому руководитель видел запись
  // в карточке, но не мог подтвердить её на карте.
  const qvGeo=await getGeoNow(8000);
  const qvGpsPoint=qvGeo?await gpsResolveRoutePointForVisit(c,qvMatchedPlan):qvMatchedPlan;
  const qvGpsCheck=gpsCheckAgainstClient(c,qvGeo,qvGpsPoint);
  var visitData={
    date:qvVisitDate,text,result,manager_id:currentUser.id,
    manager_name:currentProfile?.name||(c&&c.manager_name)||null,
    route_plan_id:qvMatchedPlan?qvMatchedPlan.id:null,
    gps_lat:qvGeo?qvGeo.lat:null,
    gps_lng:qvGeo?qvGeo.lng:null,
    gps_accuracy:qvGeo?qvGeo.accuracy:null,
    gps_distance:qvGpsCheck.distance,
    gps_status:qvGpsCheck.status
  };
  if(realId)visitData.client_id=realId;
  const exactDuplicate=findExistingExactVisit(visitData);
  if(exactDuplicate){
    alert('Этот визит уже сохранён. Повторная запись не создана.');
    closeModal('modal-quick-visit');
    return;
  }
  // v22.6.4: быстрый визит также проходит через единую серверную
  // транзакцию — маршрут и задачи больше не могут сохраниться частично.
  const {data:saveBundle,error:visitErr}=await db.rpc('crm_v2264_save_visit',{
    p_visit:visitData,
    p_route_plan_id:qvMatchedPlan?String(qvMatchedPlan.id):null,
    p_task_decisions:v2264TaskPayload(qvTaskDecisions)
  });
  if(visitErr){alert('Не удалось полностью сохранить визит, маршрут и задачи: '+visitErr.message);return;}
  const visit=saveBundle&&saveBundle.visit?saveBundle.visit:null;
  if(!visit){alert('Сервер не вернул сохранённый визит. Обновите страницу и сообщите руководителю.');return;}
  if(!allVisits.some(x=>String(x.id)===String(visit.id)))allVisits.unshift(visit);
  v2264MergeReturnedTasks(saveBundle.tasks);
  if(!saveBundle.duplicate)window.dispatchEvent(new CustomEvent('resanta-negotiation-visit-saved',{
    detail:{form:'quick',visit,skippedSkuTasks:saveBundle.skipped_sku_tasks}
  }));
  if(qvGeo&&qvMatchedPlan?.physical_point_id && Number(qvGeo.accuracy)>0 && Number(qvGeo.accuracy)<=60){
    try{window.dispatchEvent(new CustomEvent('resanta-gps360-store-check',{detail:{
      route_plan_id:qvMatchedPlan.id,lat:qvGeo.lat,lng:qvGeo.lng,
      accuracy:Number(qvGeo.accuracy),taken_at:new Date().toISOString(),
      source:'quick_visit',visit_id:visit.id
    }}));}catch(e){console.warn('GPS360 координаты ТТ будут проверены позже',e);}
  }
  if(qvGeo&&c&&(!qvMatchedPlan?.physical_point_id||qvGpsPoint?.gps_anchor_linked_exact===true)){
    try{await gpsSaveSample(c,qvGeo,'quick_visit');}catch(e){console.warn('Дополнительный эталон GPS быстрого визита не сохранён',e);}
  }
  // Обновляем категорию и SKU у клиента — каждое поле проверяем отдельно
  // (раньше было одно общее условие на все три поля, и если, например,
  // "Всего SKU" не заполняли — "Наше SKU" тоже молча не сохранялось)
  if(realId&&c){
    const upd={};
    if(newCat&&newCat!==c.role_type)upd.role_type=newCat;
    if(sku!=null)upd.sku_count=sku;
    if(skuOur!=null)upd.sku_our=skuOur;
    if(Object.keys(upd).length){
      await db.from('clients').update(upd).eq('id',realId);
      allClients=allClients.map(x=>x.id===realId?{...x,...upd}:x);
      c={...c,...upd};
    }
  }
  // Автоматическая задача после быстрого визита отключена.
  // Руководитель видит визит в контроле и при необходимости ставит задачу вручную.
  // Сервер уже закрыл ровно одну конкретную точку маршрута.
  const linkedQvPlanId=String(visit.route_plan_id||qvMatchedPlan?.id||'');
  if(linkedQvPlanId){
    allRoutePlans=allRoutePlans.map(r=>String(r.id)===linkedQvPlanId?{...r,visited:true,linked_visit_id:String(visit.id),link_status:'verified_visit',linked_at:new Date().toISOString()}:r);
  }
  qvRoutePlanId=null;
  closeModal('modal-quick-visit');
  if(saveBundle.skipped_sku_tasks?.length)alert('Визит сохранён. Итоги по устаревшей задаче остались в черновике.');
  clearQVDraft(cid);
  if(realId&&String(realId)!==String(cid))clearQVDraft(realId);
  renderRoute();renderMyRoutes();buildDashboard();renderTasks();updateTasksAlertDot();
  // Автопереход к следующей непосещённой точке.
  // ВАЖНО: раньше тут был вызов openQuickVisit(next.id) БЕЗ даты и id точки —
  // из-за этого для следующего клиента терялась привязка к точке маршрута
  // (qvRoutePlanId=null, дата=сегодня), и если визит отмечался не в тот день,
  // на который стоит точка (или имя чуть отличалось), точка оставалась
  // "не посещена", хотя менеджер был и всё заполнил. Теперь передаём реальные
  // id точки и её дату — точка гарантированно отметится посещённой.
  const next=routeClients[qvCurrentIndex+1];
  const awaitingStandPhoto=saveBundle.tasks?.some(t=>t.source==='stand_advice'&&!t.done&&t.ai_selection_context?.completion_visit_id);
  if(next&&!awaitingStandPhoto){setTimeout(()=>openQuickVisit(next.id, next.route_plan_id?qvVisitDate:null, next.route_plan_id||null),400);}
}

function setTaskFilter(f,btn){taskFilter=f;document.querySelectorAll('#page-tasks .chip').forEach(b=>b.classList.remove('active'));btn.classList.add('active');renderTasks();}

// Для руководителя — какие папки менеджеров развёрнуты в списке задач
let taskGroupsOpen = new Set();

function renderTasks(){
  const isBoss = currentProfile?.role==='boss';
  const myName = currentProfile?.name;
  const clientById=new Map((allClients||[]).map(c=>[String(c.id),c]));
  const staleCount=allTasks.filter(isBacklogReviewTask).length;
  const staleCountEl=document.getElementById('tf-stale-count');
  if(staleCountEl)staleCountEl.textContent=staleCount?'('+staleCount+')':'';
  let list=allTasks;
  if(!isBoss){
    list=list.filter(t=>{
      if(t.manager_name) return t.manager_name===myName;
      const c=clientById.get(String(t.client_id));
      return c && c.manager_name===myName;
    });
  }
  // Просрочка считается по единой выборке актуальных утверждённых задач.
  if(taskFilter==='overdue')list=canonicalActiveTasks(list).filter(isTaskOverdue);
  else if(taskFilter==='today')list=canonicalActiveTasks(list).filter(t=>t.due_date===TODAY);
  else if(taskFilter==='upcoming')list=canonicalActiveTasks(list).filter(t=>t.due_date>TODAY);
  else if(taskFilter==='done')list=list.filter(t=>t.done);
  // Задачи, формально закрытые, но результат не достигнут (или вердикт ИИ:
  // факт не соответствует плану). Именно эти клиенты тихо выпадают из работы.
  else if(taskFilter==='no_result')list=list.filter(t=>t.done&&(t.result_achieved==='no'||t.result_achieved==='partial'||t.ai_check==='not_achieved'));
  else if(taskFilter==='stock_issue')list=canonicalActiveTasks(list).filter(t=>t.ai_stock_kpi_exempt||['low','out_of_stock','stale'].includes(String(t.ai_stock_status||'')));
  else if(taskFilter==='pending_approval')list=list.filter(isPendingTask);
  else if(taskFilter==='stale_review')list=list.filter(isBacklogReviewTask);
  else list=canonicalActiveTasks(list);
  if(!list.length){document.getElementById('tasks-list').innerHTML='<div style="color:var(--sub);font-size:14px;padding:20px 0">Нет задач в этой категории</div>';return;}

  // Группируем по клиенту — все задачи одного клиента в одной карточке,
  // а внутри карточки сортируем по сроку (ближайшая дата сверху)
  const byClient={};
  list.forEach(t=>{const key=t.source==='context_assignment'?'assignment:'+t.id:(t.client_id||'—');(byClient[key]=byClient[key]||[]).push(t);});
  const clientGroups=Object.values(byClient).map(tasks=>tasks.slice().sort((a,b)=>(a.due_date||'').localeCompare(b.due_date||'')));

  const renderTaskRow=t=>{
    const contextual=t.source==='context_assignment';
    const d=daysDiff(t.due_date);
    const late=contextual&&Date.parse(t.ai_selection_context?.due_at||'')<=Date.now();
    const isStale=isBacklogReviewTask(t);
    const cls=t.done?'ok':isStale?'ok':late||d<0?'bad':d===0?'warn':'ok';
    const label=t.done?'✅ Выполнено':isStale?'🗂 Архив на проверку · не входит в просрочку':late?'🔴 Просрочено':d<0?'🔴 Просрочено '+Math.abs(d)+'д':d===0?'🟡 Сегодня':'🟢 Через '+d+'д';
    const isPending=t.review_status==='pending';
    const autoTag=isStale
      ?' <span class="tag tag-gray">🗂 архив · не просрочка</span>'
      :isPending
        ?(t.auto_generated?' <span class="tag" style="background:var(--amb);color:var(--am)">🤖 авто · на согласовании</span>':' <span class="tag" style="background:var(--amb);color:var(--am)">📅 перенос · на согласовании</span>')
        :(t.auto_generated?' <span class="tag tag-gray">🤖 авто</span>':'');
    const approveBtn=isBoss&&isPending?'<button onclick="event.stopPropagation();approveAutoTask(\''+t.id+'\')" style="padding:4px 10px;border:none;border-radius:6px;background:var(--g);color:#fff;cursor:pointer;font-size:11px;white-space:nowrap">✅ Согласовать</button>':'';
    const restoreBtn=isBoss&&isStale?'<button onclick="event.stopPropagation();restoreBacklogTask(\''+t.id+'\')" style="padding:4px 10px;border:none;border-radius:6px;background:var(--g);color:#fff;cursor:pointer;font-size:11px;white-space:nowrap">↩ В работу</button>':'';
    const editBtn=isBoss&&!contextual?'<button onclick="event.stopPropagation();openEditTask(\''+t.id+'\')" style="padding:4px 8px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px;white-space:nowrap">✏️</button>':'';
    const chatBtn=contextual&&t.ai_selection_context?.room_id?'<button onclick="event.stopPropagation();window.crmConnectOpenRoom136?.(\''+esc(t.ai_selection_context.room_id)+'\')" style="padding:4px 8px;border:1px solid var(--a);border-radius:6px;background:none;color:var(--a);cursor:pointer;font-size:11px">Чат</button>':'';
    // ОТЧЁТ О ЗАКРЫТИИ: план против факта. Если результат не достигнут —
    // карточка краснеет, чтобы руководитель видел это без раскопок.
    let doneComment='';
    if(t.done){
      const ach=t.result_achieved||'';
      const achTag = ach==='yes' ? '<span class="tag tag-m">✅ результат достигнут</span>'
        : ach==='partial' ? '<span class="tag tag-g">🟡 частично</span>'
        : ach==='no' ? '<span class="tag tag-r">🔴 результат НЕ достигнут</span>' : '';
      const fact=t.fact_result||t.done_comment;
      if(fact||achTag){
        doneComment='<div style="margin-top:4px;padding:6px 9px;border-radius:7px;background:'+(ach==='no'||ach==='partial'?'var(--rb)':'var(--gb)')+'">'
          +(achTag?'<div style="margin-bottom:3px">'+achTag+'</div>':'')
          +(fact?'<div style="font-size:11px;line-height:1.45">📋 Факт: '+esc(fact)+'</div>':'')
          +(t.proof?'<div style="font-size:11px;line-height:1.45">✔️ Подтверждение: '+esc(t.proof)+'</div>':'')
          +(t.fail_reason?'<div style="font-size:11px;line-height:1.45">❗ Причина: '+esc(t.fail_reason)+'</div>':'')
          +(t.next_action?'<div style="font-size:11px;line-height:1.45">➡️ Далее: '+esc(t.next_action)+(t.next_contact_date?' (до '+t.next_contact_date+')':'')+'</div>':'')
          +(t.ai_check==='not_achieved'?'<div style="font-size:11px;line-height:1.45;margin-top:3px;font-weight:600">🤖 ИИ: факт не соответствует плану. '+esc(t.ai_check_note||'')+'</div>':'')
          +'</div>';
      }
    }
    // SMART-блок: менеджер должен видеть, какой результат от него ждут и чем он
    // подтверждается. Без этого задача — просто пожелание.
    const prio=(t.priority||'').toLowerCase();
    const prioTag=prio.includes('высок')?' <span class="tag tag-r">высокий</span>'
      :prio.includes('низк')?' <span class="tag tag-gray">низкий</span>':'';
    const smart=(t.expected_result||t.criteria||t.next_step)
      ? '<div style="margin-top:4px;padding-left:8px;border-left:2px solid var(--border)">'
        +(t.expected_result?'<div style="font-size:11px;color:var(--sub);line-height:1.45">🎯 Результат: '+esc(t.expected_result)+'</div>':'')
        +(t.criteria?'<div style="font-size:11px;color:var(--sub);line-height:1.45">✔️ Подтверждение: '+esc(t.criteria)+'</div>':'')
        +(t.basis?'<div style="font-size:11px;color:var(--sub);line-height:1.45">📊 Основание: '+esc(t.basis)+'</div>':'')
        +(t.next_step?'<div style="font-size:11px;color:var(--sub);line-height:1.45">➡️ Далее: '+esc(t.next_step)+'</div>':'')
        +'</div>'
      : '';
    const stockControl=(typeof v2268TaskStockHtml==='function')?v2268TaskStockHtml(t,isBoss):'';
    return '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:8px 0;border-top:1px solid var(--border)">'
      +'<div style="flex:1"><div style="font-size:13px;color:var(--text);line-height:1.5;white-space:pre-line">'+esc(t.text)+prioTag+autoTag+'</div>'+smart+stockControl+'<span class="'+cls+'" style="font-size:11px">'+label+' · до '+t.due_date+'</span>'+doneComment+'</div>'
      +'<div style="display:flex;gap:4px;flex-shrink:0">'+approveBtn+restoreBtn+editBtn+chatBtn+(!t.done&&!contextual?'<button onclick="event.stopPropagation();doneTask(\''+t.id+'\')" title="Открыть отчёт и закрыть задачу" style="padding:4px 10px;border:1px solid var(--a);color:var(--a);border-radius:6px;background:none;cursor:pointer;font-size:11px;white-space:nowrap">📝 Отчёт</button>':'')+'</div>'
    +'</div>';
  };
  const renderClientCard=tasks=>{
    const t0=tasks[0];
    const c=clientById.get(String(t0.client_id));
    const rowsHtml=tasks.map(renderTaskRow).join('');
    return '<div class="card" style="margin-bottom:10px;'+(c?'cursor:pointer':'')+'"'+(c?' onclick="openClient(\''+c.id+'\')"':'')+'>'
      +'<div style="font-size:13px;font-weight:600;margin-bottom:2px">'+(c?.name||(t0.source==='context_assignment'?'Поручение · '+esc(t0.ai_selection_context?.section||'CRM'):'—'))+(c?.role_type?' '+catTag(c.role_type):'')+(t0.manager_name?' <span class="tag tag-gray" style="margin-left:4px">👤 '+t0.manager_name+'</span>':'')+(tasks.length>1?' <span class="tag tag-v">'+tasks.length+' задачи</span>':'')+'</div>'
      +rowsHtml
    +'</div>';
  };

  if(!isBoss){
    clientGroups.sort((a,b)=>(a[0].due_date||'').localeCompare(b[0].due_date||''));
    document.getElementById('tasks-list').innerHTML=clientGroups.map(renderClientCard).join('');
    return;
  }

  // Для руководителя — папки по менеджеру, внутри каждой папки — подгруппы
  // по категории клиента (ААА → А → В → С → без категории), как в регламенте
  const catRankMap={'ААА':0,'AAA':0,'А':1,'A':1,'В':2,'B':2,'С':3,'C':3};
  const catRank=cat=>{if(!cat)return 9;const u=cat.toString().toUpperCase();return catRankMap[u]!==undefined?catRankMap[u]:9;};
  const catLabel=cat=>cat?cat.toString().toUpperCase():'БЕЗ КАТЕГОРИИ';

  const byMgr={};
  clientGroups.forEach(tasks=>{
    const t0=tasks[0];
    const c=clientById.get(String(t0.client_id));
    const mgr=t0.manager_name||c?.manager_name||'—';
    (byMgr[mgr]=byMgr[mgr]||[]).push(tasks);
  });
  const mgrNames=Object.keys(byMgr).sort((a,b)=>byMgr[b].length-byMgr[a].length);

  document.getElementById('tasks-list').innerHTML=mgrNames.map(mgr=>{
    const groups=byMgr[mgr];
    groups.sort((a,b)=>{
      const ca=clientById.get(String(a[0].client_id)), cb=clientById.get(String(b[0].client_id));
      const ra=catRank(ca?.role_type), rb=catRank(cb?.role_type);
      if(ra!==rb)return ra-rb;
      return (a[0].due_date||'').localeCompare(b[0].due_date||'');
    });
    const totalTasks=groups.reduce((s,g)=>s+g.length,0);
    const gid='tg_'+mgr.replace(/[^a-zA-Zа-яА-Я0-9]+/g,'_');
    const open=taskGroupsOpen.has(gid);
    let lastCat=null;
    const bodyHtml=groups.map(tasks=>{
      const c=clientById.get(String(tasks[0].client_id));
      const cat=catLabel(c?.role_type);
      const catHeader=cat!==lastCat?'<div style="font-size:11px;font-weight:600;color:var(--at);margin:'+(lastCat===null?'0':'14px')+' 0 6px;text-transform:uppercase">'+esc(cat)+'</div>':'';
      lastCat=cat;
      return catHeader+renderClientCard(tasks);
    }).join('');
    const wordEnd=totalTasks===1?'а':totalTasks<5?'и':'';
    return '<div class="card" style="margin-bottom:10px">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;cursor:pointer" onclick="toggleTaskGroup(\''+gid+'\')">'
      +'<div style="font-size:14px;font-weight:600">👤 '+mgr+' <span class="tag tag-gray">'+totalTasks+' задач'+wordEnd+'</span></div>'
      +'<div style="display:flex;align-items:center;gap:8px">'
      +(taskFilter==='stale_review'?'':'<button onclick="event.stopPropagation();bulkRescheduleOverdue(\''+escAttr(mgr)+'\')" style="padding:4px 10px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px;white-space:nowrap">📅 Перенести просроченные</button>')
      +'<span style="font-size:13px;color:var(--sub)" id="'+gid+'_arrow">'+(open?'▲':'▼')+'</span>'
      +'</div>'
      +'</div>'
      +'<div id="'+gid+'" style="display:'+(open?'block':'none')+';margin-top:10px">'+bodyHtml+'</div>'
    +'</div>';
  }).join('');
}

function toggleTaskGroup(gid){
  const el=document.getElementById(gid);
  const arrow=document.getElementById(gid+'_arrow');
  if(!el)return;
  const willOpen=el.style.display==='none';
  el.style.display=willOpen?'block':'none';
  if(arrow)arrow.textContent=willOpen?'▲':'▼';
  if(willOpen)taskGroupsOpen.add(gid); else taskGroupsOpen.delete(gid);
}

// Ручной перенос всех просроченных задач менеджера сразу (например, если
// менеджер был на больничном/в отпуске и просрочки накопились не по его вине).
// Переносит и задачи, и связанные с ними точки маршрута на ту же новую дату —
// иначе задача переехала бы, а точка в маршруте осталась бы висеть просроченной
// сама по себе (это отдельная таблица route_plans). Ничего не удаляется.
// Доступно только руководителю — кнопка рендерится в блоке, который вообще
// не строится для роли manager (см. renderTasks: isBoss-ветка).
async function bulkRescheduleOverdue(mgr){
  if(currentProfile?.role!=='boss'){alert('Перенос просроченных задач доступен только руководителю.');return;}
  const overdueTasks=allTasks.filter(t=>{
    if(!isTaskOverdue(t))return false; // все утверждённые рабочие просроченные
    if(t.manager_name)return t.manager_name===mgr;
    const c=allClients.find(x=>x.id===t.client_id);
    return c&&c.manager_name===mgr;
  });
  const overdueRoutePoints=allRoutePlans.filter(r=>!r.removed&&!r.visited&&!isLegacyRoutePlan(r)&&r.manager_name===mgr&&(r.visit_date||'')<TODAY);
  if(!overdueTasks.length&&!overdueRoutePoints.length){alert('У менеджера '+mgr+' сейчас нет просроченных задач или точек маршрута.');return;}
  const newDate=prompt('Перенести '+overdueTasks.length+' просроченных задач и '+overdueRoutePoints.length+' точек маршрута менеджера «'+mgr+'» на дату (ГГГГ-ММ-ДД):', TODAY);
  if(!newDate)return;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(newDate)){alert('Дата должна быть в формате ГГГГ-ММ-ДД, например '+TODAY);return;}
  if(!confirm('Перенести '+overdueTasks.length+' задач и '+overdueRoutePoints.length+' точек маршрута менеджера «'+mgr+'» на '+newDate+'?'))return;
  const taskIds=overdueTasks.map(t=>t.id);
  const routeIds=overdueRoutePoints.map(r=>r.id);
  if(taskIds.length){
    await db.from('tasks').update({due_date:newDate}).in('id',taskIds);
    allTasks=allTasks.map(t=>taskIds.includes(t.id)?{...t,due_date:newDate}:t);
  }
  if(routeIds.length){
    await db.from('route_plans').update({visit_date:newDate}).in('id',routeIds);
    allRoutePlans=allRoutePlans.map(r=>routeIds.includes(r.id)?{...r,visit_date:newDate}:r);
  }
  renderTasks();buildDashboard();updateTasksAlertDot();updateRoutesAlertDot();
}

function openEditTask(taskId){
  const t=allTasks.find(x=>x.id===taskId);
  if(!t)return;
  document.getElementById('et-id').value=t.id;
  document.getElementById('et-text').value=t.text||'';
  document.getElementById('et-date').value=t.due_date||'';
  document.getElementById('modal-edit-task').classList.add('open');
}

async function saveEditTask(){
  const id=document.getElementById('et-id').value;
  const text=document.getElementById('et-text').value.trim();
  const date=document.getElementById('et-date').value;
  if(!text||!date){alert('Заполните текст и срок');return;}
  await db.from('tasks').update({text,due_date:date,review_status:'approved'}).eq('id',id);
  allTasks=allTasks.map(t=>t.id===id?{...t,text,due_date:date,review_status:'approved'}:t);
  closeModal('modal-edit-task');renderTasks();buildDashboard();
}

async function deleteEditTask(){
  const id=document.getElementById('et-id').value;
  if(!confirm('Удалить эту задачу?'))return;
  await db.from('tasks').delete().eq('id',id);
  allTasks=allTasks.filter(t=>t.id!==id);
  closeModal('modal-edit-task');renderTasks();buildDashboard();
}

// ===== АВТО-РЕКОМЕНДАЦИИ (руководитель нажимает "Проверить клиентов") =====
// По логике из "Главная логика сайта.pdf": система НЕ ставит задачи сама,
// она формирует рекомендации со статусом "на согласовании" — решение всегда
// принимает руководитель (согласовать/изменить/отклонить — уже есть в интерфейсе).
// Тут считаем только то, что реально можно посчитать по нашим данным:
// 1) продажи клиента упали на 25%+ месяц к месяцу;
// 2) клиент, который раньше покупал, не заказывал уже больше 45 дней;
// 3) два визита подряд менеджер не застал ЛПР.
// Быстрый поиск истории продаж клиента: раньше на каждого клиента прогоняли
// ВСЮ историю продаж (allPurchaseHistory.filter с nameLooseMatch) — при 900+
// клиентах и почти 39000 строк истории это десятки миллионов сравнений и
// вешало сайт. Строим индекс один раз (там всего ~359 разных названий клиентов
// в истории), и матчим только по нему.
let _phHistIndex=null, _phHistKeys=null, _phHistByClientId=null;
function buildPurchHistIndex(){
  if(_phHistIndex)return;
  _phHistIndex={};
  _phHistByClientId={};
  allPurchaseHistory.forEach(r=>{
    const key=canonicalSalesClientName(r.client_name);
    if(key)(_phHistIndex[key]=_phHistIndex[key]||[]).push(r);
    const cid=String(r.client_id||'');
    if(cid)(_phHistByClientId[cid]=_phHistByClientId[cid]||[]).push(r);
  });
  _phHistKeys=Object.keys(_phHistIndex);
}
function getClientHistFast(clientOrName){
  buildPurchHistIndex();
  const c=typeof clientOrName==='object'&&clientOrName?clientOrName:allClients.find(x=>x.name===clientOrName);
  const groups=[];
  if(c&&c.id&&_phHistByClientId[String(c.id)])groups.push(_phHistByClientId[String(c.id)]);
  const variants=clientNameVariants(c||clientOrName);
  const used=new Set();
  variants.forEach(name=>{
    const key=canonicalSalesClientName(name);
    if(!key||used.has(key))return;
    used.add(key);
    if(_phHistIndex[key])groups.push(_phHistIndex[key]);
  });
  return _mergeRowsUnique(groups);
}

async function scanForAutoTasks(){
  const isBoss=currentProfile?.role==='boss';
  if(!isBoss)return;
  const btn=document.getElementById('scan-tasks-btn');
  const oldLabel=btn.textContent;
  btn.textContent='🤖 Проверяю...';
  btn.disabled=true;
  await new Promise(r=>setTimeout(r,30)); // даём браузеру отрисовать "Проверяю..." перед тяжёлым расчётом

  const curMonth=TODAY.slice(0,7);
  const prevD=new Date(TODAY+'T00:00:00'); prevD.setMonth(prevD.getMonth()-1);
  const prevMonth=toLocalDate(prevD).slice(0,7);
  const addDays=(dateStr,n)=>addLocalDays(dateStr,n);

  // Уже есть висящая (не согласованная) авто-рекомендация — не плодим вторую по этому клиенту
  const existingPendingClientIds=new Set(allTasks.filter(t=>t.auto_generated&&t.review_status==='pending'&&!t.done).map(t=>t.client_id));

  const toCreate=[];
  allClients.forEach(c=>{
    if(!c.manager_name||existingPendingClientIds.has(c.id))return;
    const hist=getClientHistFast(c);

    // Правило "продажи упали на 25%+ к прошлому месяцу" отключено — давало
    // слишком много шума и путаных формулировок и руководителю, и менеджерам.
    // Вернёмся к нему отдельно, когда согласуем как его правильно настроить.

    // Правило 2: раньше покупал, но давно не заказывал (45+ дней)
    if((c.revenue_total||0)>0){
      const withQty=hist.filter(r=>(r.qty||0)>0||(r.revenue||0)>0);
      if(withQty.length){
        const lastMonth=withQty.map(r=>r.month).sort().slice(-1)[0];
        const daysSince=Math.round((new Date(TODAY+'T00:00:00')-new Date(lastMonth+'T00:00:00'))/86400000);
        if(daysSince>45){
          toCreate.push({client_id:c.id,manager_name:c.manager_name,
            text:'🤖 Клиент не заказывал уже '+daysSince+' дней (последняя отгрузка: '+monthLabel(lastMonth)+') — узнать причину',
            due_date:addDays(TODAY,2)});
          return;
        }
      }
    }

    // Правило 3: два визита подряд без результата (не застали ЛПР)
    const cVisits=allVisits.filter(v=>v.client_id===c.id).slice().sort((a,b)=>(b.date||'').localeCompare(a.date||''));
    if(cVisits.length>=2&&cVisits.slice(0,2).every(v=>(v.result||'').includes('Не застал'))){
      toCreate.push({client_id:c.id,manager_name:c.manager_name,
        text:'🤖 Два визита подряд менеджер не застал ЛПР — стоит договориться о времени заранее (созвон перед визитом)',
        due_date:addDays(TODAY,2)});
    }
  });

  btn.textContent=oldLabel;
  btn.disabled=false;

  if(!toCreate.length){alert('Новых рекомендаций нет — по текущим данным поводов не найдено.');return;}
  if(!confirm('Найдено '+toCreate.length+' новых рекомендаций для согласования (по продажам, простою и визитам). Создать их как задачи «на согласовании»?'))return;

  for(const t of toCreate){
    const {data:row}=await db.from('tasks').insert({client_id:t.client_id,manager_name:t.manager_name,text:t.text,due_date:t.due_date,done:false,auto_generated:true,review_status:'pending'}).select().single();
    if(row)allTasks.push(row);
  }
  renderTasks();
  updateTasksAlertDot();
  alert('Создано '+toCreate.length+' новых рекомендаций — смотрите фильтр «🤖 Требуют согласования».');
}

async function approveAutoTask(id){
  await db.from('tasks').update({review_status:'approved'}).eq('id',id);
  allTasks=allTasks.map(t=>t.id===id?{...t,review_status:'approved'}:t);
  renderTasks();
  updateTasksAlertDot();
}

async function restoreBacklogTask(id){
  const t=allTasks.find(x=>x.id===id);
  if(!t)return;
  const newDate=prompt('Укажите новый срок задачи (ГГГГ-ММ-ДД):',addLocalDays(TODAY,3));
  if(!newDate)return;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(newDate)){alert('Введите дату в формате ГГГГ-ММ-ДД.');return;}
  const {error}=await db.from('tasks').update({review_status:'approved',due_date:newDate}).eq('id',id);
  if(error){alert('Не удалось вернуть задачу в работу: '+error.message);return;}
  allTasks=allTasks.map(x=>x.id===id?{...x,review_status:'approved',due_date:newDate}:x);
  renderTasks();buildDashboard();updateTasksAlertDot();
}

// ЗАКРЫТИЕ ЗАДАЧИ ПО РЕГЛАМЕНТУ. Менеджер не может просто нажать «✓»: он обязан
// отчитаться о ФАКТИЧЕСКОМ результате, сказать, достигнут ли плановый, чем это
// подтверждается, а если не достигнут — назвать причину и следующий шаг.
// Раньше хватало одной строки «что сделано» — по такому отчёту невозможно
// понять, привёз менеджер деньги или просто заехал поговорить.
function isPhoneCallTask(t){
  if(!t)return false;
  const src=String(t.source||'').toLowerCase();
  const txt=(String(t.title||'')+' '+String(t.text||'')).toLowerCase();
  return ['route_call','route_call_v224','route_call_monthly','call'].includes(src)
    || txt.includes('📞') || txt.includes('прозвон') || txt.includes('позвон');
}
function taskCallOutcomeLabel(v){
  return ({
    connected:'разговор состоялся',
    no_answer:'не дозвонился',
    callback:'клиент попросил перезвонить',
    refused:'клиент отказался от разговора',
    wrong_number:'неверный / недоступный номер'
  })[v]||v||'';
}
function doneTask(id){
  const t=allTasks.find(x=>x.id===id);
  if(!t)return;
  document.getElementById('td-task-id').value=id;
  document.getElementById('td-task-text').textContent=t.text||'';

  // Показываем ПЛАН, чтобы менеджер сверялся с ним, а не отчитывался вслепую.
  const plan=document.getElementById('td-plan');
  if(plan){
    plan.innerHTML=(t.expected_result||t.criteria)
      ? (t.expected_result?'<div>🎯 <b>Ожидался результат:</b> '+esc(t.expected_result)+'</div>':'')
        +(t.criteria?'<div style="margin-top:3px">✔️ <b>Подтверждение:</b> '+esc(t.criteria)+'</div>':'')
      : '<span style="color:var(--sub)">По этой задаче плановый результат не задавался.</span>';
  }

  ['td-comment','td-proof','td-reason','td-next'].forEach(k=>{const el=document.getElementById(k);if(el)el.value='';});
  const ach=document.getElementById('td-achieved'); if(ach)ach.value='';
  // Для задач-прозвонов фиксируем отдельный факт контакта. Время закрытия
  // записывается автоматически в done_at и не может быть введено задним числом.
  const callBox=document.getElementById('td-call-fields');
  const callOutcome=document.getElementById('td-call-outcome');
  const isCall=isPhoneCallTask(t);
  if(callBox)callBox.style.display=isCall?'block':'none';
  if(callOutcome)callOutcome.value='';
  // Дата следующего контакта по умолчанию — через неделю.
  const ndEl=document.getElementById('td-next-date'); if(ndEl)ndEl.value=addLocalDays(TODAY,7);
  tdToggleReason();

  document.getElementById('modal-task-done').classList.add('open');
  setTimeout(()=>document.getElementById('td-comment').focus(),100);
}

// Причина невыполнения нужна только если результат НЕ достигнут; подтверждение,
// наоборот, теряет смысл при полном провале.
function tdToggleReason(){
  const v=(document.getElementById('td-achieved')||{}).value||'';
  const rf=document.getElementById('td-reason-field');
  const pf=document.getElementById('td-proof-field');
  if(rf)rf.style.display=(v==='no'||v==='partial')?'block':'none';
  if(pf)pf.style.display=(v==='no')?'none':'block';
}

async function confirmDoneTask(){
  const id=document.getElementById('td-task-id').value;
  const t=allTasks.find(x=>x.id===id);
  if(!t)return;
  const g=k=>{const el=document.getElementById(k);return el?String(el.value||'').trim():'';};
  const fact=g('td-comment'), achieved=g('td-achieved'), proof=g('td-proof');
  const reason=g('td-reason'), next=g('td-next'), nextDate=g('td-next-date');
  const callOutcome=g('td-call-outcome');
  const isCall=isPhoneCallTask(t);

  if(isCall&&!callOutcome){alert('Для прозвона обязательно укажите факт контакта: разговор состоялся / не дозвонились / перезвонить / отказ / неверный номер.');return;}
  if(!fact){alert(isCall?'Опишите, что произошло при звонке и что сказал клиент.':'Опишите фактический результат — без этого закрыть нельзя.');return;}
  if(isCall&&fact.length<12){alert('Для прозвона нужен содержательный факт, а не короткая отметка. Напишите, что ответил клиент или почему разговор не состоялся.');return;}
  if(!achieved){alert('Укажите, достигнут ли ожидаемый результат.');return;}
  if(isCall&&callOutcome!=='connected'&&achieved==='yes'){alert('Нельзя отметить «результат достигнут полностью», если разговор с клиентом не состоялся.');return;}
  if(achieved!=='no' && !proof){alert(isCall?'Укажите подтверждение договорённости или результата звонка.':'Укажите, чем подтверждается результат (заказ, оплата, фото, договорённость).');return;}
  if((achieved==='no'||achieved==='partial') && !reason){alert('Укажите причину невыполнения — руководитель должен видеть, что помешало.');return;}
  if(!next){alert('Укажите следующее действие по клиенту.');return;}
  if(!nextDate){alert('Укажите дату следующего контакта.');return;}

  const callEvidence=isCall?('📞 Контакт: '+taskCallOutcomeLabel(callOutcome)+(proof?' · '+proof:'')):proof;
  const upd={
    done:true,
    done_comment:fact,                 // оставляем для старых экранов
    fact_result:fact,
    result_achieved:achieved,
    proof:(isCall?callEvidence:(achieved==='no'?null:proof)),
    fail_reason:((achieved==='no'||achieved==='partial')?reason:null),
    next_action:next,
    next_contact_date:nextDate,
    closed_by:currentProfile?.name||null,
    done_at:new Date().toISOString()
  };
  const {error}=await db.from('tasks').update(upd).eq('id',id);
  if(error){alert('Не удалось закрыть задачу: '+error.message);return;}
  allTasks=allTasks.map(t=>t.id===id?Object.assign({},t,upd):t);
  closeModal('modal-task-done');

  // Корректирующая задача автоматически не создаётся. Результат и следующее
  // действие остаются в отчёте; руководитель решает, какую задачу поставить.

  renderTasks();buildDashboard();updateTasksAlertDot();
  if(document.getElementById('modal-client')?.classList.contains('open')){
    const t=allTasks.find(x=>x.id===id);
    if(t&&t.client_id)openClient(t.client_id);
  }
}

// Корректирующая задача наследует плановый результат исходной: цель ведь не
// изменилась — она не достигнута.
async function _createCorrectiveTask(t, next, nextDate, reason){
  const {data,error}=await db.from('tasks').insert({
    client_id:t.client_id,
    manager_name:t.manager_name,
    text:'🔄 '+next,
    title:'Корректирующая: '+(t.title||'предыдущая задача не выполнена'),
    basis:'Предыдущая задача закрыта без результата. Причина: '+(reason||'не указана'),
    expected_result:t.expected_result||null,
    criteria:t.criteria||null,
    priority:'высокий',
    source:'correction',
    due_date:nextDate,
    done:false,
    auto_generated:true,
    review_status:(currentProfile?.role==='boss')?'approved':'pending'
  }).select().single();
  if(error){alert('Не удалось создать корректирующую задачу: '+error.message);return;}
  if(data)allTasks.unshift(data);
}

// Для руководителя — держим в памяти, какие папки менеджеров развёрнуты
let visitGroupsOpen = new Set();

function renderVisits(){
  const isBoss = currentProfile?.role==='boss';
  const visibleVisits=visibleVisitsForCurrentUser();
  const controlVisits=visibleVisits.filter(v=>visitDate(v)>=VISIT_CONTROL_START_DATE&&visitDate(v)<=TODAY);
  const pilotVisits=visibleVisits.filter(v=>visitDate(v)<VISIT_CONTROL_START_DATE);
  const routePlans=routePlansForCurrentUser();
  const truth=routeTruthMetrics(controlVisits,routePlans);
  const qualityStart=controlPeriodStart(29);
  const qualityVisits=controlVisits.filter(v=>visitDate(v)>=qualityStart&&visitDate(v)<=TODAY);
  const allIssueRows=qualityVisits.map(v=>({
    visit:v,
    result:visitResultEvidence(v),
    review:visitQualityReview(v)
  })).filter(x=>!x.result.ok);
  const activeIssueRows=allIssueRows.filter(x=>!x.review);
  const closedIssueRows=allIssueRows.filter(x=>!!x.review);
  const issueRows=activeIssueRows;
  const noResultCount=activeIssueRows.length;
  const todayCount=controlVisits.filter(v=>visitDate(v)===TODAY).length;
  const kpi=document.getElementById('visits-kpi');
  if(kpi)kpi.innerHTML=''
    +'<div class="kpi"><div class="kpi-label">Сегодня</div><div class="kpi-value">'+todayCount+'</div><div class="kpi-sub">контроль с '+VISIT_CONTROL_START_LABEL+'</div></div>'
    +'<div class="kpi"><div class="kpi-label">За неделю</div><div class="kpi-value">'+truth.weekVisits.length+'</div></div>'
    +'<div class="kpi" style="cursor:pointer" onclick="document.getElementById(\'visits-manager-summary\')?.scrollIntoView({behavior:\'smooth\'})"><div class="kpi-label">По плану до сегодня</div><div class="kpi-value">'+truth.verifiedDue.length+' / '+truth.duePlans.length+'</div><div class="kpi-sub">подтверждено / должно быть</div></div>'
    +'<div class="kpi"><div class="kpi-label">Внеплановые к разбору</div><div class="kpi-value '+(truth.offRouteWeek.length?'warn':'')+'">'+truth.offRouteWeek.length+'</div><div class="kpi-sub">за текущую неделю</div></div>'
    +'<div class="kpi" style="cursor:pointer" onclick="openVisitQuality(\'no_result\')"><div class="kpi-label">Без понятного результата</div><div class="kpi-value '+(noResultCount?'warn':'')+'">'+noResultCount+'</div><div class="kpi-sub">нажмите — видно текст и причину</div></div>';

  const explain=document.getElementById('visits-explain');
  if(explain)explain.innerHTML='<div class="card-title">Период честной оценки</div>'
    +'<div style="font-size:12px;line-height:1.65;color:var(--sub)">'
    +'<b style="color:var(--text)">Контроль начинается с '+VISIT_CONTROL_START_LABEL+'.</b> Данные 06–19.07 считаются пилотными и не влияют на KPI, сигналы и просрочку. '
    +'Тестовые записи руководителей Александр Паюшин и Сидарович К.Н. исключены из раздела полностью. '
    +'<b style="color:var(--text)">Контроль маршрута обнулён с '+ROUTE_CONTROL_START_LABEL+'.</b> Старые невыполненные точки прежней CRM до этой даты сохранены в базе, но больше не считаются просрочкой. '
    +'<b style="color:var(--text)">По плану до сегодня</b>: будущие точки недели исключены. Перенесённая штатной кнопкой точка учитывается только по новой дате. '
    +'<b style="color:var(--text)">Не выполнено</b> — согласованная точка с '+ROUTE_CONTROL_START_LABEL+', дата которой прошла, а подтверждающего визита нет даже позже. <b style="color:var(--text)">Выполнено с отклонением</b> — менеджер посетил этого же клиента после плановой даты; такая точка больше не считается невыполненной. '
    +'Пилотная история менеджеров сохранена в базе: '+pilotVisits.length+' визит(ов), но здесь не оценивается.'
    +(truth.markedOnlyWeek.length?' <span class="bad">Есть '+truth.markedOnlyWeek.length+' точек с ручной отметкой «Был», но без записи визита — в факт они не включены.</span>':'')
    +'</div>';

  const qualityBlock=document.getElementById('visits-quality-block');
  if(qualityBlock){
    const filtered=visitIssueFilter==='closed'?closedIssueRows:activeIssueRows;
    qualityBlock.style.display=(activeIssueRows.length||closedIssueRows.length)?'block':'none';
    let q=`<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
      <div>
        <div class="card-title">Проверка качества визитов</div>
        <div style="font-size:12px;color:var(--sub)">Здесь разбирается качество результата визита. Маршрут и следующую задачу назначает только руководитель.</div>
      </div>
      <div class="chips" style="margin:0">
        <button class="chip ${visitIssueFilter!=='closed'?'active':''}" onclick="openVisitQuality('active')">Требуют разбора ${activeIssueRows.length}</button>
        <button class="chip ${visitIssueFilter==='closed'?'active':''}" onclick="openVisitQuality('closed')">Закрытые ${closedIssueRows.length}</button>
      </div>
    </div>`;
    if(!filtered.length)q+='<div class="alert-item green"><div class="ai-body"><div class="ai-title">В этой вкладке записей нет</div></div></div>';
    filtered.slice(0,100).forEach(x=>{
      const v=x.visit,c=allClients.find(z=>z.id===v.client_id),closed=!!x.review;
      const visitId=escAttr(String(v.id||''));
      const clientId=c?escAttr(String(c.id||'')):'';
      const reviewHtml=closed?`<div style="margin-top:6px;padding:7px 9px;background:var(--gb);border-radius:7px;font-size:12px"><b>✅ Разбор закрыт:</b> ${esc(x.review.resolution||'—')}<div style="color:var(--sub);margin-top:3px">${esc(x.review.reviewer_name||'Руководитель')} · ${crmDateTime(x.review.reviewed_at)}</div></div>`:'';
      const actionBtn=currentProfile?.role==='boss'
        ?(closed
          ?`<button onclick="reopenVisitQualityIssue('${visitId}')" style="padding:5px 9px;border:1px solid var(--border);border-radius:6px;background:#fff;cursor:pointer;font-size:11px">Вернуть в разбор</button>`
          :`<button onclick="closeVisitQualityIssue('${visitId}')" style="padding:5px 9px;border:1px solid var(--g);color:var(--g);border-radius:6px;background:#fff;cursor:pointer;font-size:11px">✅ Закрыть сигнал</button>`)
        :'';
      q+=`<div class="alert-item ${closed?'green':'amber'}">
        <div class="ai-body">
          <div class="ai-title" ${c?`style="cursor:pointer" onclick="openClient('${clientId}')"`:''}>${esc(c?.name||'Клиент не найден')}</div>
          <div class="ai-sub">👤 ${esc(visitManagerName(v))} · ${esc(visitDate(v)||'—')} · итог: ${esc(v.result||'не выбран')}</div>
          ${v.text?`<div style="font-size:12px;margin-top:5px;color:var(--text)">${esc(String(v.text).slice(0,500))}</div>`:''}
          <div style="margin-top:6px"><span class="tag" style="background:var(--amb);color:#8a4d00">Почему попал</span><div style="font-size:12px;margin-top:4px">${esc(x.result.reasons.join('; '))}</div></div>
          ${reviewHtml}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${c?`<button onclick="openClient('${clientId}')" style="padding:5px 9px;border:1px solid var(--border);border-radius:6px;background:#fff;cursor:pointer;font-size:11px">Карточка</button>`:''}${actionBtn}</div>
      </div>`;
    });
    if(filtered.length>100)q+=`<div style="font-size:12px;color:var(--sub);padding-top:6px">Показаны первые 100 из ${filtered.length}.</div>`;
    qualityBlock.innerHTML=q;
  }
  const managerSummary=document.getElementById('visits-manager-summary');
  if(managerSummary){
    if(isBoss){
      const names=[...new Set(routePlans.map(r=>r.manager_name).concat(controlVisits.map(visitManagerName)).filter(n=>n&&!isControlExcludedManager(n)))].sort();
      const rows=names.map(name=>{
        const mv=controlVisits.filter(v=>visitManagerName(v)===name);
        const mp=routePlans.filter(r=>String(r.manager_name||'')===name);
        const mt=routeTruthMetrics(mv,mp);
        return '<tr><td>'+esc(name)+'</td><td>'+mt.weekPlans.length+'</td><td>'+mt.duePlans.length+'</td><td><b>'+mt.verifiedDue.length+'</b></td><td class="'+(mt.offRouteWeek.length?'warn':'')+'">'+mt.offRouteWeek.length+'</td><td class="'+(mt.overdue.length?'bad':'')+'">'+mt.overdue.length+'</td></tr>';
      }).join('');
      managerSummary.style.display='block';
      managerSummary.innerHTML='<div class="card-title">План / факт по менеджерам с '+ROUTE_CONTROL_START_LABEL+'</div>'
        +'<div style="font-size:11px;color:var(--sub);margin-bottom:8px">Руководители и пилотный период исключены.</div>'
        +'<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Менеджер</th><th>План недели</th><th>Должно быть до сегодня</th><th>Подтверждено</th><th>К разбору</th><th>Не выполнено</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
    }else managerSummary.style.display='none';
  }

  let overduePlans=truth.overdue.slice().sort((a,b)=>(a.visit_date||'').localeCompare(b.visit_date||''));
  const overdueBlock=document.getElementById('overdue-visits-block');
  overdueBlock.style.display=overduePlans.length?'block':'none';
  document.getElementById('overdue-visits-list').innerHTML=(overduePlans.length?'<div style="font-size:12px;color:var(--sub);padding-bottom:6px">Считаются только согласованные точки с '+ROUTE_CONTROL_START_LABEL+'. Перенос штатной кнопкой меняет дату этой же точки и не создаёт старую просрочку.</div>':'')+overduePlans.slice(0,100).map(r=>{
    const mc=clientForRoutePlan(r);
    const days=Math.abs(daysDiff(r.visit_date));
    return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-top:1px solid var(--border);gap:8px">'
      +'<div><span style="cursor:pointer;font-weight:500" '+(mc?'onclick="openClient(\''+mc.id+'\')"':'')+'>'+esc(r.client_name||'—')+'</span>'
      +(isBoss?' <span class="tag tag-gray">👤 '+esc(r.manager_name||'—')+'</span>':'')
      +'<div style="font-size:11px;color:var(--sub)">план на '+esc(r.visit_date||'—')+' · подтверждающего визита нет</div></div>'
      +'<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end">'
        +(mc?'<button onclick="event.stopPropagation();openQuickVisit(\''+mc.id+'\',\''+escAttr(r.visit_date||TODAY)+'\',\''+escAttr(String(r.id||''))+'\')" style="padding:6px 9px;border:1px solid var(--a);color:var(--at);background:#fff;border-radius:7px;cursor:pointer;font-size:11px;font-weight:600">✍️ Записать визит</button>':'')
        +'<span class="tag tag-r">'+days+' дн.</span>'
      +'</div>'
    +'</div>';
  }).join('')+(overduePlans.length>100?'<div style="font-size:12px;color:var(--sub);padding:6px 0">и ещё '+(overduePlans.length-100)+'...</div>':'');

  const offRouteControl=controlVisits.filter(v=>visitDate(v)>=qualityStart&&!visitIsRouteLinked(v,routePlans));
  const offBlock=document.getElementById('offroute-visits-block');
  offBlock.style.display=offRouteControl.length?'block':'none';
  document.getElementById('offroute-visits-list').innerHTML=offRouteControl.slice(0,100).map(v=>{
    const c=allClients.find(x=>x.id===v.client_id);
    return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-top:1px solid var(--border);gap:8px">'
      +'<div><span style="font-weight:500;cursor:pointer" '+(c?'onclick="openClient(\''+c.id+'\')"':'')+'>'+esc(c?.name||'Клиент не найден')+'</span>'
      +(isBoss?' <span class="tag tag-gray">👤 '+esc(visitManagerName(v))+'</span>':'')
      +'<div style="font-size:11px;color:var(--sub)">'+esc(v.result||v.text||'Результат не указан')+'</div></div>'
      +'<span class="tag tag-g">'+visitDate(v)+'</span>'
    +'</div>';
  }).join('')+(offRouteControl.length>100?'<div style="font-size:12px;color:var(--sub);padding:6px 0">и ещё '+(offRouteControl.length-100)+'...</div>':'');

  const renderVisitCard=v=>{
    const c=allClients.find(x=>x.id===v.client_id);
    const ga=v.goal_achieved||'';
    const gaTag = ga==='yes' ? '<span class="tag tag-m">🎯 цель достигнута</span>'
      : ga==='partial' ? '<span class="tag tag-g">🎯 частично</span>'
      : ga==='no' ? '<span class="tag tag-r">🎯 цель НЕ достигнута</span>' : '';
    const line=(icon,label,val)=>val?'<div style="font-size:12px;line-height:1.5;margin-top:2px"><span style="color:var(--sub)">'+icon+' '+label+':</span> '+esc(String(val))+'</div>':'';
    const re=visitResultEvidence(v);
    const warnings=!re.ok?'<span class="tag" style="background:var(--amb);color:#8a4d00">⚠️ результат не раскрыт</span>':'';
    return '<div class="card" style="margin-bottom:10px">'
      +'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px;flex-wrap:wrap">'
        +'<span style="font-size:14px;font-weight:600;cursor:pointer" onclick="openClient(\''+(c?.id)+'\')">'+(c?.name||'—')+'</span>'
        +'<span style="font-size:12px;color:var(--sub)">'+visitDate(v)+'</span>'
      +'</div>'
      +'<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">'
        +(v.result?'<span class="tag tag-m">'+esc(v.result)+'</span>':'')+gaTag
        +visitRouteBadge22710(v,routePlans)
        +(v.order_received?'<span class="tag tag-m">💰 заказ '+fmtMoney(v.order_amount||0)+' BYN</span>':'')+warnings
      +'</div>'
      +'<div style="font-size:13px;color:var(--text);line-height:1.5;margin-bottom:4px">'+esc(v.text||'')+'</div>'
      +line('👤','С кем говорили',v.contact_person)
      +line('🤝','Договорённости',v.agreements)
      +line('📌','Менеджер обещал',v.manager_promise)
      +line('📥','Клиент должен',v.client_promise)
      +line('⛔','Возражения',v.objections)
      +line('📅','Следующий контакт',v.next_contact_date)
    +'</div>';
  };

  if(!controlVisits.length){
    document.getElementById('visits-list').innerHTML='<div class="card"><div style="color:var(--sub);font-size:14px;padding:12px 0">С '+VISIT_CONTROL_START_LABEL+' визитов ещё нет. Пилотные записи сохранены, но не участвуют в оценке.</div></div>';
    return;
  }
  if(window.crmRenderVisitHistoryV1?.({visits:controlVisits,renderCard:renderVisitCard,isBoss,opened:visitGroupsOpen}))return;
  if(!isBoss){
    document.getElementById('visits-list').innerHTML=controlVisits.map(renderVisitCard).join('');
    return;
  }
  const byMgr={};
  controlVisits.forEach(v=>{
    const name=visitManagerName(v)||'—';
    if(isControlExcludedManager(name))return;
    (byMgr[name]=byMgr[name]||[]).push(v);
  });
  const names=Object.keys(byMgr).sort((a,b)=>byMgr[b].length-byMgr[a].length);
  document.getElementById('visits-list').innerHTML=names.map(name=>{
    const visits=byMgr[name];
    const open=visitGroupsOpen.has(name);
    const gid='vg_'+name.replace(/[^a-zA-Zа-яА-Я0-9]+/g,'_');
    const wordEnd=visits.length===1?'':visits.length<5?'а':'ов';
    return '<div class="card" style="margin-bottom:10px">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;cursor:pointer" onclick="toggleVisitGroup(\''+gid+'\')">'
      +'<div style="font-size:14px;font-weight:600">👤 '+esc(name)+' <span class="tag tag-gray">'+visits.length+' визит'+wordEnd+'</span></div>'
      +'<span style="font-size:13px;color:var(--sub)" id="'+gid+'_arrow">'+(open?'▲':'▼')+'</span>'
      +'</div>'
      +'<div id="'+gid+'" style="display:'+(open?'block':'none')+';margin-top:10px">'+visits.map(renderVisitCard).join('')+'</div>'
    +'</div>';
  }).join('');
}
function toggleVisitGroup(gid){
  const el=document.getElementById(gid);
  const arrow=document.getElementById(gid+'_arrow');
  if(!el)return;
  const willOpen=el.style.display==='none';
  el.style.display=willOpen?'block':'none';
  if(arrow)arrow.textContent=willOpen?'▲':'▼';
  if(willOpen)visitGroupsOpen.add(gid); else visitGroupsOpen.delete(gid);
}

let visitSelectionKeyV3=null;
function openAddVisit(clientId){
  window.crmNegotiations?.resetVisit('visit');
  visitSelectionKeyV3=null;
  visitClientId=clientId;
  document.getElementById('visit-modal-title').textContent=clientId?'Визит — '+(allClients.find(x=>x.id===clientId)?.name||''):'Записать визит';
  if(!clientId){
    document.getElementById('visit-client-select').innerHTML='<div class="form-field"><label class="form-label">Клиент</label><input type="text" class="form-input" id="v-client-search" placeholder="Поиск клиента..." oninput="filterVisitClients()" autocomplete="off"><div id="v-client-list" style="max-height:200px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;display:none;background:#fff;position:relative;z-index:10"></div><input type="hidden" id="v-client"></div>';
    window.crmStockAdvice?.visit('v-client-tasks',null);
    document.getElementById('v-client-tasks').style.display='none';
  } else {
    document.getElementById('visit-client-select').innerHTML='';
    showVisitClientTasks(clientId);
  }
  document.getElementById('v-text').value='';
  document.getElementById('v-result').value='';
  // Чистим структурные поля — иначе данные прошлого визита утекут в следующий.
  ['v-person','v-agreements','v-promise','v-client-promise','v-objections','v-order-amount','v-goal-achieved','v-order'].forEach(k=>{
    const el=document.getElementById(k); if(el)el.value=(k==='v-order'?'no':'');
  });
  vToggleOrder();
  document.querySelectorAll('.v-result-btn').forEach(b=>b.style.borderColor='var(--border)');
  document.getElementById('modal-visit').classList.add('open');
}

function setVResult(val){
  document.getElementById('v-result').value=val;
  document.querySelectorAll('.v-result-btn').forEach(b=>b.style.borderColor='var(--border)');
  event.currentTarget.style.borderColor='var(--a)';
}

function showVisitClientTasks(clientId){
  window.crmStockAdvice?.visit('v-client-tasks',clientId);
  renderOpenTasksBlock(clientId,'v-client-tasks','v',vTaskDecisions);
}
function validateVOpenTasks(){return validateOpenTasksBlock('v-client-tasks',vTaskDecisions);}
function applyVTaskDecisions(){return applyOpenTasksDecisions('v-client-tasks',vTaskDecisions);}

async function filterVisitClients(){
  const q=document.getElementById('v-client-search').value.toLowerCase();
  const list=document.getElementById('v-client-list');
  if(!q){list.style.display='none';return;}
  list.style.display='block';list.textContent='Загружаю торговые точки…';
  try{
    const plans=await window.crmRouteCatalogV3.load();
    if(document.getElementById('v-client-search')?.value.toLowerCase()!==q)return;
    const filtered=plans.filter(p=>(p.label+' '+p.names.join(' ')+' '+p.route_city+' '+p.route_address).toLowerCase().includes(q)).slice(0,20);
    list.innerHTML=filtered.map(p=>'<div style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--border);font-size:14px" onmousedown="selectVisitStoreV3(\''+escAttr(p.route_selection_key)+'\')"><b>'+esc(p.label)+'</b><div style="font-size:11px;color:var(--sub)">'+esc(p.route_city+' · '+p.route_address)+'</div></div>').join('')||'Торговые точки не найдены';
  }catch(e){list.textContent='Не удалось загрузить ТТ: '+String(e?.message||e);}
}

function selectVisitClient(id,name){
  visitSelectionKeyV3=null;
  document.getElementById('v-client').value=id;
  document.getElementById('v-client-search').value=name;
  document.getElementById('v-client-list').style.display='none';
  showVisitClientTasks(id);
}
function selectVisitStoreV3(key){
  const plan=window.crmRouteCatalogV3.find(key);if(!plan)return;
  selectVisitClient(plan.primary.id,plan.label+' · '+plan.route_city+', '+plan.route_address);
  visitSelectionKeyV3=key;
}

// ===== Проверка на НМС (негативные мыслительные стереотипы) =====
// По регламенту "Искусство переговоров" — фразы-самооправдания и
// перекладывание ответственности недопустимы в тексте визита.
const NMS_TRIGGERS=[
  'не знаю','не в курсе','меня не информируют','я здесь не причем','я не при чем',
  'нереально','невозможно','не получится','ничего не зависит','от нас не зависит',
  'не наша вина','не успеваем','не разобрался','не мое дело','не моя работа',
  'не могу сказать','не могу ничего сделать','меня не предупредили'
];
function findNMS(text){
  if(!text)return null;
  const t=text.toLowerCase();
  for(const phrase of NMS_TRIGGERS){
    if(t.includes(phrase))return phrase;
  }
  return null;
}

function vToggleOrder(){
  const v=(document.getElementById('v-order')||{}).value;
  const amt=document.getElementById('v-order-amount');
  if(amt)amt.style.display=(v==='yes')?'block':'none';
}

async function saveVisit(){
  const cid=visitClientId||document.getElementById('v-client')?.value;
  await window.crmVisitSkuReadyV1?.(vTaskDecisions);
  if((visitClientId||document.getElementById('v-client')?.value)!==cid)return;
  const result=document.getElementById('v-result').value.trim();
  const skuPanel=document.querySelector('#v-client-tasks .visit-sku-panel');
  const text=document.getElementById('v-text').value.trim()||(skuPanel?result:'');
  if(!cid||!text){alert('Выберите клиента и заполните описание визита');return;}
  if(!result){alert('Выберите результат визита — без этого сохранить нельзя');return;}

  const g=k=>{const el=document.getElementById(k);return el?String(el.value||'').trim():'';};
  const person=g('v-person'), goalAch=g('v-goal-achieved');
  if(!person){alert('Укажите, с кем говорили — без этого визит не имеет смысла для контроля.');return;}
  if(!goalAch){alert('Укажите, достигнута ли цель визита.');return;}

  const tasksError=validateVOpenTasks();
  if(tasksError){alert('⚠️ '+tasksError);return;}
  const nmsHit=findNMS(text)||findNMS(result);
  if(nmsHit){
    alert('⚠️ В тексте визита обнаружена фраза-НМС («'+nmsHit+'»). По регламенту переговоров такие формулировки недопустимы — перефразируйте перед сохранением.');
    return;
  }

  let c=allClients.find(x=>String(x.id)===String(cid));
  let liveCid=cid;
  try{
    const liveClient=await resolveLiveClientForVisit(cid,c);
    if(!liveClient){
      alert('Карточка клиента была объединена или удалена. Закройте визит, обновите маршрут и откройте клиента заново. Введённые данные сохранены в черновике.');
      return;
    }
    c=liveClient;
    liveCid=liveClient.id;
  }catch(e){
    alert('Не удалось проверить актуальную карточку клиента: '+e.message);
    return;
  }
  const promise=g('v-promise');
  const orderYes=g('v-order')==='yes';
  const amtRaw=g('v-order-amount');

  // GPS снимаем МОЛЧА: менеджер уже стоит у клиента и записывает визит — это
  // и есть естественный момент замера. Просить его нажать лишнюю кнопку значит
  // получить отказы и пустые данные. Если GPS не дали или он не поймался —
  // визит всё равно сохраняется, просто без подтверждения.
  const geo=await getGeoNow(8000);
  // First resolve the exact route store; its geofence cannot be taken from the legal entity.

  // Один фактический визит может закрыть только одну точку маршрута.
  let matchedVisitPlan=null;
  if(c){
    const probeVisit={client_id:liveCid,manager_name:currentProfile?.name||(c&&c.manager_name)||null,date:TODAY};
    const exact=allRoutePlans.filter(r=>!r.removed&&!routePlanVerified(r)&&r.visit_date===TODAY
      &&routeClientMatchesVisit(r,probeVisit)
      &&(!visitSelectionKeyV3||window.crmRouteCatalogV3.rowKeys(r).includes(visitSelectionKeyV3))
      &&managerLooseMatch(r.manager_name,currentProfile?.name||(c&&c.manager_name)));
    // Общая кнопка визита не должна закрывать старую или случайную точку.
    // Автосвязь разрешена только при одном точном совпадении на сегодня.
    matchedVisitPlan=exact.length===1?exact[0]:null;
  }
  const resolvedVisitPoint=geo?await gpsResolveRoutePointForVisit(c,matchedVisitPlan):matchedVisitPlan;
  const gchk=gpsCheckAgainstClient(c,geo,resolvedVisitPoint);
  const visitRow={
    client_id:liveCid, date:TODAY, text, result, manager_id:currentUser.id,
    manager_name:currentProfile?.name||(c&&c.manager_name)||null,
    route_plan_id:matchedVisitPlan?matchedVisitPlan.id:null,
    gps_lat:geo?geo.lat:null,
    gps_lng:geo?geo.lng:null,
    gps_accuracy:geo?geo.accuracy:null,
    gps_distance:gchk.distance,
    gps_status:gchk.status,
    contact_person:person,
    goal_achieved:goalAch,
    agreements:g('v-agreements')||null,
    manager_promise:promise||null,
    client_promise:g('v-client-promise')||null,
    objections:g('v-objections')||null,
    order_received:orderYes,
    order_amount:(orderYes&&amtRaw!=='')?parseFloat(amtRaw):null
  };
  const exactDuplicate=findExistingExactVisit(visitRow);
  if(exactDuplicate){
    alert('Этот визит уже сохранён. Повторная запись не создана.');
    closeModal('modal-visit');
    return;
  }
  // v22.6.4: визит, связь с конкретной точкой маршрута, контрольная
  // GPS-точка и результаты открытых задач сохраняются одной транзакцией.
  // Если сервер отклонит любой обязательный шаг, частично выполненный визит
  // в CRM не появится.
  const {data:saveBundle,error:vErr}=await db.rpc('crm_v2264_save_visit',{
    p_visit:visitRow,
    p_route_plan_id:matchedVisitPlan?String(matchedVisitPlan.id):null,
    p_task_decisions:v2264TaskPayload(vTaskDecisions)
  });
  if(vErr){alert('Не удалось полностью сохранить визит, маршрут и задачи: '+vErr.message);return;}
  const visit=saveBundle&&saveBundle.visit?saveBundle.visit:null;
  if(!visit){alert('Сервер не вернул сохранённый визит. Обновите страницу и сообщите руководителю.');return;}
  if(!allVisits.some(x=>String(x.id)===String(visit.id)))allVisits.unshift(visit);
  v2264MergeReturnedTasks(saveBundle.tasks);
  if(!saveBundle.duplicate)window.dispatchEvent(new CustomEvent('resanta-negotiation-visit-saved',{
    detail:{form:'visit',visit,skippedSkuTasks:saveBundle.skipped_sku_tasks}
  }));
  if(geo&&matchedVisitPlan?.physical_point_id && Number(geo.accuracy)>0 && Number(geo.accuracy)<=60){
    try{window.dispatchEvent(new CustomEvent('resanta-gps360-store-check',{detail:{
      route_plan_id:matchedVisitPlan.id,lat:geo.lat,lng:geo.lng,
      accuracy:Number(geo.accuracy),taken_at:new Date().toISOString(),
      source:'visit',visit_id:visit.id
    }}));}catch(e){console.warn('GPS360 координаты ТТ будут проверены позже',e);}
  }

  // Копим отдельный замер для уточнения эталонных координат клиента. Он не
  // влияет на факт визита: факт/маршрут/GPS-точка уже сохранены сервером.
  let gpsSaveWarning='';
  if(geo && c){
    const saved=await gpsSaveSample(c, geo, 'visit');
    if(!saved.ok) gpsSaveWarning=saved.error||'неизвестная ошибка GPS';
  }

  const linkedPlanId=String(visit.route_plan_id||matchedVisitPlan?.id||'');
  if(linkedPlanId){
    allRoutePlans=allRoutePlans.map(r=>String(r.id)===linkedPlanId?{...r,visited:true,linked_visit_id:String(visit.id),link_status:'verified_visit',linked_at:new Date().toISOString()}:r);
  }

  // Обещания и договорённости сохраняются в отчёте визита, но новые задачи
  // автоматически не создаются. Руководитель определяет следующее действие.
  closeModal('modal-visit');
  if(saveBundle.skipped_sku_tasks?.length)alert('Визит сохранён. Итоги по устаревшей задаче остались в черновике.');
  if(gpsSaveWarning){
    alert('Визит, маршрут и задачи сохранены, но дополнительный эталон координат клиента не записался.\n\n'+gpsSaveWarning+'\n\nПередайте этот текст руководителю.');
  }

  renderVisits();renderTasks();buildDashboard();updateTasksAlertDot();
}

// ===== ИИ: СЛЕДУЮЩАЯ ЗАДАЧА ПО ИТОГАМ ВИЗИТА =====
// Ключевое отличие от планировщика маршрута: здесь ИИ смотрит не только на
// цифры, но и на ХОД ПЕРЕГОВОРОВ — что обсуждали, что возразили, о чём
// договорились, достигнута ли цель. Задача должна продолжать разговор, а не
// начинать его заново.
async function _aiTaskFromVisit(c, visit, nextDate){
  if(!visit) return null;
  if(_aiUsageToday()>=AI_DAILY_LIMIT) return null;
  _bumpAiUsage();

  const allCats=[...new Set(allPurchaseHistory.map(r=>r.category).filter(Boolean))];
  let brief='';
  try{ brief=_aiClientBrief(c, allCats); }catch(_){ brief='  (данные по клиенту неполные)'; }

  // История переговоров: ИИ обязан учитывать, о чём уже говорили раньше.
  const prev=allVisits.filter(v=>v.client_id===c.id&&v.id!==visit.id).slice(0,3)
    .map(v=>'· '+v.date+' ('+(v.result||'')+', '+(v.contact_person||'—')+'): '+String(v.text||'').slice(0,140)
      +(v.agreements?' | договорились: '+v.agreements:'')
      +(v.manager_promise?' | менеджер обещал: '+v.manager_promise:'')).join('\n');

  const openT=allTasks.filter(t=>t.client_id===c.id&&isActiveTask(t))
    .slice(0,3).map(t=>'· '+String(t.text||'').slice(0,90)).join('\n');

  const goalMap={yes:'достигнута',partial:'достигнута частично',no:'НЕ достигнута'};
  const prompt='КЛИЕНТ: '+c.name+'\n\nСПРАВКА:\n'+brief+'\n\n'
    +'СЕГОДНЯШНИЙ ВИЗИТ ('+TODAY+'):\n'
    +'· Результат: '+(visit.result||'—')+'\n'
    +'· Говорили с: '+(visit.contact_person||'—')+'\n'
    +'· Цель визита: '+(goalMap[visit.goal_achieved]||'—')+'\n'
    +'· Что обсуждали: '+(visit.text||'—')+'\n'
    +(visit.agreements?'· Договорённости: '+visit.agreements+'\n':'')
    +(visit.client_promise?'· Клиент должен: '+visit.client_promise+'\n':'')
    +(visit.objections?'· ВОЗРАЖЕНИЯ: '+visit.objections+'\n':'')
    +(visit.order_received?'· ЗАКАЗ ПОЛУЧЕН на '+fmtMoney(visit.order_amount||0)+' BYN\n':'· Заказ НЕ получен\n')
    +(prev?'\nПРЕДЫДУЩИЕ ВИЗИТЫ:\n'+prev+'\n':'')
    +(openT?'\nОТКРЫТЫЕ ЗАДАЧИ:\n'+openT+'\n':'')
    +'\nДата следующего визита: '+(nextDate||'не назначена')
    +'\n\nСформируй ОДНУ следующую задачу.';

  const system='Ты — коммерческий директор B2B-дистрибуции (Ресанта, Беларусь). По итогам визита ты ставишь менеджеру СЛЕДУЮЩУЮ задачу.\n\n'
    +'ГЛАВНОЕ: задача должна ПРОДОЛЖАТЬ переговоры, а не начинать их заново.\n'
    +'· Если цель НЕ достигнута — определи причину по тексту визита и дай корректирующее действие. Не повторяй ту же задачу дословно.\n'
    +'· Если есть ВОЗРАЖЕНИЕ — задача должна его закрывать (дорого → расчёт наценки и оборачиваемости; есть поставщик → сравнение условий; нет места на полке → мерчендайзинг).\n'
    +'· Если клиент что-то должен (заявка, оплата) — задача проконтролировать это к сроку.\n'
    +'· Если заказ получен — задача проследить отгрузку и подготовить следующий заход (расширение маст-листа).\n'
    +'· Не дублируй уже открытые задачи по клиенту.\n\n'
    +SMART+'\n'
    +'ФОРМАТ — строго JSON-объект (не массив), без markdown:\n'
    +'{"title":"...","basis":"...","task":"1. Действие. 2. Действие","expected_result":"измеримый итог","criteria":"чем подтверждается","next_step":"...","priority":"высокий|средний|низкий"}';

  const res=await withTimeout(fetch('https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/dynamic-service',{
    method:'POST',
    headers:{'Content-Type':'application/json','Authorization':'Bearer '+SUPABASE_KEY},
    body:JSON.stringify({prompt, system})
  }), 60000, 'ИИ-задача по визиту');
  const data=await res.json();
  if(data.error) throw new Error(data.error);
  let p;
  try{ p=JSON.parse(String(data.text||'').trim().replace(/```json|```/g,'').trim()); }
  catch(e){ throw new Error('ИИ вернул неожиданный формат'); }
  if(!p||!p.task) throw new Error('ИИ не предложил задачу');

  const due=nextDate||addLocalDays(TODAY,7);
  const {data:t,error}=await db.from('tasks').insert({
    client_id:c.id, manager_name:c.manager_name||currentProfile?.name,
    text:(p.title?p.title+'\n':'')+p.task,
    title:p.title||null, basis:p.basis||null,
    expected_result:p.expected_result||null, criteria:p.criteria||null,
    next_step:p.next_step||null, priority:p.priority||'средний',
    source:'visit', ai_reason:p.basis||null,
    due_date:due, done:false, visit_id:visit.id, auto_generated:true,
    review_status:(currentProfile?.role==='boss')?'approved':'pending'
  }).select().single();
  if(error) throw new Error(error.message);
  if(t)allTasks.unshift(t);
  return t;
}

function openAddClient(){
  const manager=document.getElementById('nc-manager');
  if(manager){manager.innerHTML='<option value="">Выберите менеджера</option>'+managerOptionsHtml(currentProfile?.role==='manager'?currentProfile.name:'');manager.disabled=currentProfile?.role==='manager';}
  document.getElementById('nc-result').textContent='';
  document.getElementById('modal-add-client').classList.add('open');
}

async function saveNewClient(){
  const name=document.getElementById('nc-name').value.trim();
  const output=document.getElementById('nc-result'),button=document.getElementById('nc-save');
  if(button.disabled)return;
  const manager=currentProfile?.role==='manager'?currentProfile.name:document.getElementById('nc-manager').value;
  const city=document.getElementById('nc-city').value.trim(),address=document.getElementById('nc-address').value.trim();
  if(!['boss','manager'].includes(currentProfile?.role)){output.textContent='Недостаточно прав для создания клиента.';return;}
  if(name.length<2||!manager||city.length<2||address.length<5){output.textContent='Заполните название, менеджера, город и полный адрес ТТ.';return;}
  const payload={name,manager_name:manager,city,address,client_status:document.getElementById('nc-status').value,
    region:document.getElementById('nc-region').value,contact:document.getElementById('nc-contact').value.trim(),
    phone:document.getElementById('nc-phone').value.trim(),code:document.getElementById('nc-code').value.trim()||null,
    revenue_total:parseFloat(document.getElementById('nc-rev').value)||0,created_from:'crm_manual',reviewed:true};
  // Reuse an ID after an interrupted response, but never reuse it for edited input or another account.
  const signature=JSON.stringify([currentUser?.id,payload]);
  if(button.dataset.signature!==signature){button.dataset.signature=signature;button.dataset.clientId=crypto.randomUUID();}
  const id=button.dataset.clientId;
  button.disabled=true;output.textContent='Сохраняю клиента…';
  try{
    let {data:client,error}=await db.from('clients').insert({...payload,id}).select().single();
    if(error?.code==='23505'){
      const recovered=await db.from('clients').select('*').eq('id',id).single();client=recovered.data;error=recovered.error;
    }
    if(error||!client?.id)throw error||Error('Сервер не подтвердил сохранение');
    allClients=[client,...allClients.filter(c=>String(c.id)!==String(client.id))];
    _clientNameMatchCache=null;_phClientMatchCache=null;_phNameSet=null;
    window.dispatchEvent(new Event('resanta-client360-updated'));
    window.dispatchEvent(new CustomEvent('resanta-negotiation-client-saved',{detail:{id:client.id}}));
    // A newly saved card must not disappear behind an earlier search/status/manager filter.
    regionFilter='all';managerFilter=currentProfile?.role==='manager'?'mine':'all';statusFilter='all';
    window.__crmClientSearchQuery='';
    const search=document.getElementById('client-search');if(search)search.value='';
    delete button.dataset.signature;delete button.dataset.clientId;
    closeModal('modal-add-client');renderClients();
    try{openClient(client.id);}catch(e){console.warn('Client was saved, but its card could not open',e);}
    document.getElementById('nc-name').value='';document.getElementById('nc-address').value='';
  }catch(e){output.textContent='Клиент не сохранён: '+String(e?.message||e)+'. Данные формы сохранены — исправьте причину и повторите.';}
  finally{button.disabled=false;}
}

// openAddTask defined above

async function saveNewTask(){
  const cid=document.getElementById('nt-client').value;
  const text=document.getElementById('nt-text').value.trim();
  const date=document.getElementById('nt-date').value;
  if(!cid||!text||!date){alert('Заполните все поля');return;}
  const c=allClients.find(x=>x.id===cid);
  const {data:task}=await db.from('tasks').insert({client_id:cid,text,due_date:date,done:false,manager_name:(c&&c.manager_name)||null}).select().single();
  if(task)allTasks.unshift(task);
  closeModal('modal-add-task');renderTasks();
}

// ===== ЕДИНЫЙ ИСТОЧНИК ПРАВДЫ ДЛЯ СИГНАЛОВ =====
// Сигналы — не архив и не свалка всех замечаний. Здесь остаются только
// проверяемые события, которые требуют действия сейчас. У каждого блока есть
// свой период расчёта, а менеджер видит только собственных клиентов/задачи.
function signalActiveRoutePlan(r){
  if(!r||r.removed||isLegacyRoutePlan(r))return false;
  if(r.review_status==='pending'||r.review_status==='rejected')return false;
  return true;
}
function signalScopedClients(){
  const isBoss=currentProfile?.role==='boss';
  const myName=currentProfile?.name||'';
  return isBoss?allClients:allClients.filter(c=>c.manager_name===myName);
}
function signalUniqueNameIndex(clients){
  const tmp=new Map();
  (clients||[]).forEach(c=>{
    clientNameVariants(c).forEach(n=>{
      const k=canonicalSalesClientName(n);
      if(!k)return;
      if(!tmp.has(k))tmp.set(k,new Set());
      tmp.get(k).add(String(c.id));
    });
  });
  const out=new Map();
  tmp.forEach((ids,k)=>{if(ids.size===1)out.set(k,[...ids][0]);});
  return out;
}
function signalRouteMatchesClient(r,c,nameIndex){
  if(!r||!c)return false;
  if(r.client_id&&String(r.client_id)===String(c.id))return true;
  const k=canonicalSalesClientName(r.client_name||'');
  return !!k&&nameIndex.get(k)===String(c.id);
}
function buildSignalTruth(includeDataQuality=true){
  const isBoss=currentProfile?.role==='boss';
  const myName=currentProfile?.name||'';
  const clients=signalScopedClients();
  const clientIds=new Set(clients.map(c=>String(c.id)));

  let tasks=canonicalActiveTasks(allTasks);
  if(!isBoss)tasks=tasks.filter(t=>taskManagerName(t)===myName);
  const overdueTasks=tasks.filter(t=>{
    if(!isTaskOverdue(t))return false;
    // Менеджер видит просрочку с первого дня. Руководителю задача эскалируется
    // только со второго дня, чтобы однодневный хвост не создавал лишний шум.
    return !isBoss||daysDiff(t.due_date)<=-2;
  }).sort((a,b)=>String(a.due_date||'').localeCompare(String(b.due_date||'')));

  const visits=visibleVisitsForCurrentUser();
  const routes=routePlansForCurrentUser().filter(signalActiveRoutePlan);
  const routeTruth=routeTruthMetrics(visits,routes);
  const routeCutoff=controlPeriodStart(29);
  const overdueRoutes=routeTruth.overdue
    .filter(r=>(r.visit_date||'')>=routeCutoff)
    .sort((a,b)=>String(a.visit_date||'').localeCompare(String(b.visit_date||'')));

  const visitCutoff=controlPeriodStart(29);
  const recentVisits=visits.filter(v=>visitDate(v)>=visitCutoff&&visitDate(v)<=TODAY);
  const visitIssues=recentVisits.map(v=>({
    visit:v,
    noResult:!visitHasMeaningfulResult(v)
  })).filter(x=>x.noResult&&!visitQualityIsClosed(x.visit))
    .sort((a,b)=>visitDate(b.visit).localeCompare(visitDate(a.visit)));

  const nameIndex=signalUniqueNameIndex(clients);
  const futureRoutes=routes.filter(r=>(r.visit_date||'')>=TODAY);
  const activeContactIds=new Set(tasks.filter(t=>taskLane(t)==='contact').map(t=>String(t.client_id||'')));
  const atRiskClients=clients.filter(c=>{
    if(c.client_status!=='Рабочий'||!(Number(c.revenue_total)||0)||!c.manager_name)return false;
    if(activeContactIds.has(String(c.id)))return false;
    if(futureRoutes.some(r=>signalRouteMatchesClient(r,c,nameIndex)))return false;
    const dsv=controlDaysSinceVisit(c.id);
    const freq=visitFrequencyDays(c.role_type);
    // До истечения нормы после старта честного контроля клиент не считается
    // выпавшим: менеджер не отвечает за неполную пилотную историю 06–19.07.
    return dsv>freq;
  }).map(c=>({
    client:c,
    days:controlDaysSinceVisit(c.id),
    norm:visitFrequencyDays(c.role_type),
    overdue:controlDaysSinceVisit(c.id)-visitFrequencyDays(c.role_type)
  })).sort((a,b)=>{
    const ao=a.overdue, bo=b.overdue;
    return bo-ao||(Number(b.client.revenue_total)||0)-(Number(a.client.revenue_total)||0);
  });

  let vipDrops=(Array.isArray(allPurchaseHistory)&&allPurchaseHistory.length?getVipClientSummary():[]).filter(g=>
    g.matched&&g.growth_pct<=-30&&(Number(g.revenue_prev)||0)>=5000&&clientIds.has(String(g.matched.id))
  );
  vipDrops.sort((a,b)=>a.growth_pct-b.growth_pct);

  let noMaster=[],unassigned=[];
  if(includeDataQuality&&Array.isArray(allPurchaseHistory)&&allPurchaseHistory.length){
    noMaster=clients.filter(c=>c.client_status==='Рабочий'&&(Number(c.revenue_total)||0)>0&&getClientHistFast(c).length===0)
      .sort((a,b)=>(Number(b.revenue_total)||0)-(Number(a.revenue_total)||0));
    if(isBoss)unassigned=allClients.filter(c=>c.client_status==='Рабочий'&&(Number(c.revenue_total)||0)>0&&!c.manager_name)
      .sort((a,b)=>(Number(b.revenue_total)||0)-(Number(a.revenue_total)||0));
  }

  const promotionIssues=(allPromotions||[])
    .filter(p=>isBoss||p.manager_name===currentProfile?.name)
    .map(p=>({promotion:p,metric:promoMetric(p)}))
    .filter(x=>['bad','attention'].includes(x.metric.level));
  const criticalCount=overdueTasks.length+overdueRoutes.length;
  const actionCount=visitIssues.length+atRiskClients.length+vipDrops.length+promotionIssues.length;
  const dataCount=noMaster.length+unassigned.length;
  return {isBoss,clients,tasks,overdueTasks,overdueRoutes,visitIssues,atRiskClients,vipDrops,promotionIssues,noMaster,unassigned,criticalCount,actionCount,dataCount};
}
function updateSignalsAlertDot(signalData){
  const dot=document.getElementById('alert-dot');
  if(!dot)return;
  const d=signalData||buildSignalTruth(false);
  const count=d.criticalCount+d.actionCount;
  dot.style.display=count?'inline-flex':'none';
  dot.textContent=count?(count>99?'99+':String(count)):'';
  dot.title=count?'Требуют внимания: '+count:'';
  dot.style.width='auto';
  dot.style.minWidth='18px';
  dot.style.height='18px';
  dot.style.padding='0 5px';
  dot.style.alignItems='center';
  dot.style.justifyContent='center';
  dot.style.color='#fff';
  dot.style.fontSize='10px';
  dot.style.fontWeight='700';
}
function setSignalView(filter){signalViewFilter=['critical','action','data'].includes(filter)?filter:'all';renderAlerts();}
function signalShowSection(group){return signalViewFilter==='all'||signalViewFilter===group;}
function signalMoreLine(total,shown){
  return total>shown?'<div style="font-size:12px;color:var(--sub);padding-top:6px">и ещё '+(total-shown)+' — откройте соответствующий раздел</div>':'';
}
function renderAlerts(){
  const d=buildSignalTruth(true);
  updateSignalsAlertDot(d);
  const total=d.criticalCount+d.actionCount+d.dataCount;
  const displayedTotal=signalViewFilter==='critical'?d.criticalCount:signalViewFilter==='action'?d.actionCount:signalViewFilter==='data'?d.dataCount:total;
  const kpiStyle=f=>'cursor:pointer;'+(signalViewFilter===f?'box-shadow:0 0 0 2px var(--a) inset;background:var(--ab);':'');
  let html=`
    <div class="card" style="margin-bottom:12px">
      <div class="card-title">Как считаются сигналы</div>
      <div style="font-size:12px;line-height:1.65;color:var(--sub)">
        <b style="color:var(--text)">Задачи</b> — текущие активные задачи; руководителю показывается просрочка 2+ дня.
        <b style="color:var(--text)">ВИП</b> — только существенное подтверждённое падение продаж.
        <b style="color:var(--text)">Акции</b> — перерасход, отставание от плана, отсутствие отчёта или обязательных фото.
        <b style="color:var(--text)">Качество данных</b> вынесено отдельно и не считается провалом менеджера. Ложные оценки по маршрутам и визитам здесь больше не используются.
      </div>
    </div>
    <div class="kpi-row" style="margin-bottom:14px">
      <div class="kpi" style="${kpiStyle('critical')}" onclick="setSignalView('critical')"><div class="kpi-label">Критично сейчас</div><div class="kpi-value ${d.criticalCount?'bad':''}">${d.criticalCount}</div><div class="kpi-sub">нажмите: просроченные задачи</div></div>
      <div class="kpi" style="${kpiStyle('action')}" onclick="setSignalView('action')"><div class="kpi-label">Требует действия</div><div class="kpi-value ${d.actionCount?'warn':''}">${d.actionCount}</div><div class="kpi-sub">нажмите: ВИП + акции</div></div>
      <div class="kpi" style="${kpiStyle('data')}" onclick="setSignalView('data')"><div class="kpi-label">Качество данных</div><div class="kpi-value">${d.dataCount}</div><div class="kpi-sub">нажмите: не вина менеджера</div></div>
      <div class="kpi" style="${kpiStyle('all')}" onclick="setSignalView('all')"><div class="kpi-label">Всего на экране</div><div class="kpi-value">${total}</div><div class="kpi-sub">нажмите: показать всё</div></div>
    </div>`;

  if(signalShowSection('critical')&&d.overdueTasks.length){
    html+='<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center"><div class="card-title" style="color:var(--r)">🔴 Просроченные задачи ('+d.overdueTasks.length+')</div><button onclick="goToTasksFiltered(\'overdue\')" style="padding:5px 10px;border:1px solid var(--r);color:var(--r);background:none;border-radius:6px;cursor:pointer">Открыть задачи</button></div>';
    d.overdueTasks.slice(0,20).forEach(t=>{
      const c=allClients.find(x=>x.id===t.client_id);
      const days=Math.abs(daysDiff(t.due_date));
      html+='<div class="alert-item red"><div class="ai-body"><div class="ai-title" '+(c?'style="cursor:pointer" onclick="openClient(\''+c.id+'\')"':'')+'>'+esc(c?.name||'Задача без клиента')+'</div><div class="ai-sub">'+(d.isBoss?'👤 '+esc(taskManagerName(t))+' · ':'')+'срок '+esc(t.due_date||'—')+' · '+esc(t.text||'')+'</div></div><span class="tag tag-r">'+days+' дн.</span></div>';
    });
    html+=signalMoreLine(d.overdueTasks.length,20)+'</div>';
  }

  if(signalShowSection('critical')&&d.overdueRoutes.length){
    html+='<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center"><div class="card-title" style="color:var(--r)">🗺️ Просрочено по согласованному маршруту ('+d.overdueRoutes.length+')</div><button onclick="goPage(\'visits\',\'История визитов\')" style="padding:5px 10px;border:1px solid var(--r);color:var(--r);background:none;border-radius:6px;cursor:pointer">Открыть визиты</button></div>';
    d.overdueRoutes.slice(0,20).forEach(r=>{
      const c=matchClientByName(r.client_name);
      const days=Math.abs(daysDiff(r.visit_date));
      html+='<div class="alert-item red"><div class="ai-body"><div class="ai-title" '+(c?'style="cursor:pointer" onclick="openClient(\''+c.id+'\')"':'')+'>'+esc(r.client_name||'Клиент не найден')+'</div><div class="ai-sub">'+(d.isBoss?'👤 '+esc(r.manager_name||'—')+' · ':'')+'план '+esc(r.visit_date||'—')+' · подтверждающего визита нет</div></div><span class="tag tag-r">'+days+' дн.</span></div>';
    });
    html+=signalMoreLine(d.overdueRoutes.length,20)+'</div>';
  }

  if(signalShowSection('action')&&d.visitIssues.length){
    html+='<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center"><div class="card-title" style="color:var(--w)">📝 Визиты без понятного результата с '+VISIT_CONTROL_START_LABEL+' ('+d.visitIssues.length+')</div><button onclick="openVisitQuality(\'no_result\')" style="padding:5px 10px;border:1px solid var(--w);color:var(--w);background:none;border-radius:6px;cursor:pointer">Разобрать причины</button></div><div style="font-size:12px;color:var(--sub);margin:-4px 0 8px">Следующее действие здесь больше не проверяется: дата следующего визита определяется категорией клиента и утверждённым маршрутом.</div>';
    d.visitIssues.slice(0,20).forEach(x=>{
      const v=x.visit,c=allClients.find(z=>z.id===v.client_id);
      const re=visitResultEvidence(v);
      html+='<div class="alert-item amber"><div class="ai-body"><div class="ai-title" '+(c?'style="cursor:pointer" onclick="openClient(\''+c.id+'\')"':'')+'>'+esc(c?.name||'Клиент не найден')+'</div><div class="ai-sub">'+(d.isBoss?'👤 '+esc(visitManagerName(v))+' · ':'')+esc(visitDate(v)||'—')+' · '+esc(re.reasons.join('; '))+'</div>'+(v.text?'<div style="font-size:12px;margin-top:5px;color:var(--text)">'+esc(String(v.text).slice(0,300))+'</div>':'')+'</div><span class="tag" style="background:var(--amb);color:#8a4d00;cursor:pointer" onclick="openVisitQuality(\'no_result\')">нет результата</span></div>';
    });
    html+=signalMoreLine(d.visitIssues.length,20)+'</div>';
  }
  if(signalShowSection('action')&&d.atRiskClients.length){
    html+='<div class="card" style="margin-bottom:12px"><div class="card-title" style="color:var(--at)">📍 Рабочие клиенты выпали из плана ('+d.atRiskClients.length+')</div><div style="font-size:12px;color:var(--sub);margin:-4px 0 8px">Нет визита по норме, нет будущей согласованной точки маршрута и нет активной задачи на контакт.</div>';
    d.atRiskClients.slice(0,25).forEach(x=>{
      const c=x.client;
      const visitText='нет подтверждённого визита в контрольном периоде '+x.days+' дн. · норма '+x.norm+' дн.';
      html+='<div class="alert-item" style="background:var(--ab);border:1px solid var(--a)"><div class="ai-body"><div class="ai-title" style="cursor:pointer" onclick="openClient(\''+c.id+'\')">'+esc(c.name)+'</div><div class="ai-sub">'+(d.isBoss?'👤 '+esc(c.manager_name||'—')+' · ':'')+visitText+' · оборот '+fmt(c.revenue_total)+' BYN</div></div><span class="tag" style="background:var(--ab);color:var(--at)">'+esc(c.role_type||'без категории')+'</span></div>';
    });
    html+=signalMoreLine(d.atRiskClients.length,25)+'</div>';
  }

  if(signalShowSection('action')&&d.vipDrops.length){
    html+='<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center"><div class="card-title" style="color:var(--r)">💎 Существенное падение ВИП ('+d.vipDrops.length+')</div><button onclick="goPage(\'vip\',\'ВИП клиенты\')" style="padding:5px 10px;border:1px solid var(--r);color:var(--r);background:none;border-radius:6px;cursor:pointer">Открыть ВИП</button></div>';
    d.vipDrops.slice(0,10).forEach(g=>{html+='<div class="alert-item red"><div class="ai-body"><div class="ai-title">'+esc(g.client_name)+'</div><div class="ai-sub">'+(d.isBoss?'👤 '+esc(g.matched?.manager_name||'—')+' · ':'')+vipMonthLabel(g.period_prev)+' '+fmt(g.revenue_prev)+' → '+vipMonthLabel(g.period_cur)+' '+fmt(g.revenue_cur)+' BYN</div></div><span class="tag tag-r">'+g.growth_pct+'%</span></div>';});
    html+=signalMoreLine(d.vipDrops.length,10)+'</div>';
  }

  if(signalShowSection('action')&&d.promotionIssues&&d.promotionIssues.length){
    html+='<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center"><div class="card-title" style="color:var(--w)">🎯 Акции требуют внимания ('+d.promotionIssues.length+')</div><button onclick="goPage(\'promotions\',\'Акции\');document.getElementById(\'promo-status-filter\').value=\'problem\';renderPromotions()" style="padding:5px 10px;border:1px solid var(--w);color:var(--w);background:none;border-radius:6px;cursor:pointer">Открыть акции</button></div>';
    d.promotionIssues.slice(0,15).forEach(x=>{const p=x.promotion,m=x.metric;html+='<div class="alert-item amber"><div class="ai-body"><div class="ai-title" style="cursor:pointer" onclick="openPromotionDetail(\''+p.id+'\')">'+esc(p.title)+' — '+esc(p.client_name)+'</div><div class="ai-sub">'+(d.isBoss?'👤 '+esc(p.manager_name||'—')+' · ':'')+esc(m.reason)+' · продажи '+fmt(m.sales)+' / план '+fmt(m.plan)+' BYN</div></div><span class="tag" style="background:var(--amb);color:#8a4d00">'+Math.round(m.completion)+'%</span></div>';});
    html+=signalMoreLine(d.promotionIssues.length,15)+'</div>';
  }

  if(signalShowSection('data')&&(d.noMaster.length||d.unassigned.length)){
    html+='<div class="card" style="margin-bottom:12px"><div class="card-title">🧩 Качество данных — не оценка менеджера ('+d.dataCount+')</div>';
    d.unassigned.slice(0,15).forEach(c=>{html+='<div class="alert-item"><div class="ai-body"><div class="ai-title" style="cursor:pointer" onclick="openClient(\''+c.id+'\')">'+esc(c.name)+'</div><div class="ai-sub">Рабочий клиент с оборотом '+fmt(c.revenue_total)+' BYN не закреплён за менеджером</div></div><span class="tag tag-gray">не назначен</span></div>';});
    d.noMaster.slice(0,15).forEach(c=>{html+='<div class="alert-item"><div class="ai-body"><div class="ai-title" style="cursor:pointer" onclick="openClient(\''+c.id+'\')">'+esc(c.name)+'</div><div class="ai-sub">Оборот '+fmt(c.revenue_total)+' BYN есть, но строки маст-листа не сопоставились</div></div><span class="tag tag-gray">проверить 1С</span></div>';});
    html+=signalMoreLine(d.dataCount,30)+'</div>';
  }

  if(!displayedTotal)html+='<div class="alert-item green"><div class="ai-body"><div class="ai-title">На текущий момент критичных сигналов нет</div><div class="ai-sub">Просроченные задачи, ВИП, акции и качество данных проверены по единым правилам.</div></div></div>';
  document.getElementById('alerts-content').innerHTML=html;
}

// Ставит задачу-напоминание "позвонить клиенту" — для клиентов, которые давно
// не видели вживую и которых пока даже не запланировали в маршрут. Звонок —
// не замена личному визиту навсегда, а способ не потерять контакт, пока не
// дойдут руки поставить точку в маршрут. Срок — 2 дня для А/ААА (частые),
// 3 дня для остальных категорий. Задачу можно закрыть визитом с результатом
// "📞 Звонок" (кнопка есть в форме визита) или обычной галочкой в "Задачах".
async function createCallReminder(clientId){
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  const freq=visitFrequencyDays(c.role_type);
  const dueStr=monthEndDate(TODAY);
  const dsv=daysSinceVisit(clientId);
  const text='📞 Позвонить клиенту — '+(dsv===9999?'визитов ещё не было':'не был на точке '+dsv+' дн. (норма '+freq+' дн.)')+' — уточнить остатки/заказ по телефону, при возможности запланировать визит';
  const {data:task}=await db.from('tasks').insert({client_id:clientId,text,due_date:dueStr,done:false,manager_name:c.manager_name,source:'call',auto_generated:true,review_status:'approved'}).select().single();
  if(task)allTasks.unshift(task);
  renderAlerts();renderTasks();buildDashboard();updateTasksAlertDot();
}

async function bulkCreateCallReminders(){
  const isBoss=currentProfile?.role==='boss';
  const myName=currentProfile?.name;
  const activeRouteNames=new Set(allRoutePlans.filter(r=>!r.removed&&(r.visit_date||'')>=TODAY).map(r=>normalizeClientName(r.client_name)));
  const openCallTaskIds=new Set(allTasks.filter(t=>isActiveTask(t)&&(t.text||'').startsWith('📞')).map(t=>t.client_id));
  let list=allClients.filter(c=>{
    if(!c.manager_name)return false;
    if(c.client_status!=='Рабочий'&&c.client_status!=='Потенциальный')return false;
    if(openCallTaskIds.has(c.id))return false;
    if(activeRouteNames.has(normalizeClientName(c.name)))return false;
    return daysSinceVisit(c.id)-visitFrequencyDays(c.role_type)>0;
  });
  if(!isBoss)list=list.filter(c=>c.manager_name===myName);
  if(!list.length){alert('Подходящих клиентов не осталось — либо уже поставлено, либо все в пределах нормы.');return;}
  if(!confirm('Поставить напоминание "Позвонить" для '+list.length+' клиентов?'))return;
  for(const c of list){await createCallReminder(c.id);}
}

// Нормы по регламенту: АКБ и доля полки считаются ОТДЕЛЬНО по каждой категории
// клиента, а не одним средним числом — иначе крупные проблемы в одной категории
// прячутся за нормальными показателями в другой.
const KPI_NORMS = {
  'ААА': {akb:100, shelf:null}, // для ВИП/ААА доля полки — индивидуально, общей нормы нет
  'А':   {akb:90,  shelf:40},
  'B':   {akb:80,  shelf:50},
  'C':   {akb:80,  shelf:50},
  '—':   {akb:80,  shelf:50} // клиенты без категории — считаем по норме B/C
};
function kpiCategoryGroup(roleType){
  if(!roleType)return '—';
  const c=roleType.toString().toUpperCase();
  if(c.includes('ААА')||c.includes('AAA'))return 'ААА';
  if(c==='А'||c==='A')return 'А';
  if(c==='B'||c==='В')return 'B';
  if(c==='C'||c==='С')return 'C';
  return '—';
}

// Разбивка АКБ и доли полки по категориям для одного менеджера.
// Возвращает массив {group, akb, akbNorm, shelf, shelfNorm, clientsCount}
function managerKpiBreakdown(managerName){
  const clients=allClients.filter(c=>c.manager_name===managerName);
  if(!clients.length)return [];
  const curMonth=TODAY.slice(0,7);
  const shippedNames=new Set(
    allPurchaseHistory
      .filter(r=>(r.month||'').startsWith(curMonth)&&((r.qty||0)>0||(r.revenue||0)>0))
      .map(r=>normalizeClientName(r.client_name))
  );
  const byGroup={};
  clients.forEach(c=>{
    const g=kpiCategoryGroup(c.role_type);
    if(!byGroup[g])byGroup[g]={group:g,total:0,shipped:0,shelfSum:0,shelfCount:0};
    const bucket=byGroup[g];
    bucket.total++;
    if(shippedNames.has(normalizeClientName(c.name)))bucket.shipped++;
    if(c.sku_count>0){bucket.shelfSum+=(c.sku_our||0)/c.sku_count;bucket.shelfCount++;}
  });
  const order=['ААА','А','B','C','—'];
  return order.filter(g=>byGroup[g]).map(g=>{
    const b=byGroup[g];
    const norm=KPI_NORMS[g];
    return {
      group:g,
      clientsCount:b.total,
      akb:Math.round(b.shipped/b.total*100),
      akbNorm:norm.akb,
      shelf:b.shelfCount?Math.round(b.shelfSum/b.shelfCount*100):null,
      shelfNorm:norm.shelf
    };
  });
}

function kpiCatCell(items,field,normField){
  if(!items.length)return '<span class="tag tag-gray">нет данных</span>';
  return items.map(it=>{
    const val=it[field];
    if(val==null)return '<span class="tag tag-gray">'+it.group+': —</span>';
    const norm=it[normField];
    const ok=norm==null?true:val>=norm;
    const cls=norm==null?'tag-gray':(ok?'tag-m':'tag-r');
    const mark=norm==null?'':ok?' ✓':' ⚠';
    return '<span class="tag '+cls+'" title="норма '+(norm??'—')+'%">'+it.group+': '+val+'%'+mark+'</span>';
  }).join(' ');
}

// АКБ за текущий месяц: % клиентов менеджера, у которых есть отгрузка (qty/revenue)
// в purchase_history за этот месяц, от всех закреплённых за ним клиентов.
// Норма по регламенту: ААА/А — 90-100%, B/C — 80%. Тут считаем общий % без разбивки
// по категориям (упрощённо) — если нужна точная разбивка по категориям, дорабатывается отдельно.
function managerAKB(managerName){
  const clients=allClients.filter(c=>c.manager_name===managerName);
  if(!clients.length)return null;
  const curMonth=TODAY.slice(0,7);
  const shippedNames=new Set(
    allPurchaseHistory
      .filter(r=>(r.month||'').startsWith(curMonth)&&((r.qty||0)>0||(r.revenue||0)>0))
      .map(r=>normalizeClientName(r.client_name))
  );
  const shipped=clients.filter(c=>shippedNames.has(normalizeClientName(c.name))).length;
  return Math.round(shipped/clients.length*100);
}

// Доля полки: средний % "наше SKU / всего SKU" по клиентам менеджера, у которых
// вообще внесён пересчёт SKU. Норма по регламенту: A — 40%+, B/C — 50%+
// (тут упрощённо общий средний, без разбивки по категориям).
function managerShelfShare(managerName){
  const clients=allClients.filter(c=>c.manager_name===managerName&&c.sku_count>0);
  if(!clients.length)return null;
  const avg=clients.reduce((s,c)=>s+((c.sku_our||0)/(c.sku_count||1)),0)/clients.length*100;
  return Math.round(avg);
}

function kpiTag(value,goodFrom,okFrom){
  if(value==null)return '<span class="tag tag-gray">нет данных</span>';
  const cls=value>=goodFrom?'tag-m':value>=okFrom?'tag-v':'tag-r';
  return '<span class="tag '+cls+'">'+value+'%</span>';
}

// ===== КОНТРОЛЬ АВТОИМПОРТОВ 1С =====
// Таблица crm_import_status заполняется импортёрами продаж и ПДЗ только после
// успешной записи в Supabase. Поэтому дата здесь означает не дату письма, а
// момент, когда данные действительно попали в CRM.
function crmImportStatus(source){
  return (allImportStatus||[]).find(x=>String(x.source||'').toLowerCase()===String(source||'').toLowerCase())||null;
}
function crmDateTime(v){
  if(!v)return'—';
  const d=new Date(v);
  if(Number.isNaN(d.getTime()))return String(v).replace('T',' ').slice(0,16);
  return d.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
}
function crmHoursSince(v){
  if(!v)return null;
  const d=new Date(v);
  if(Number.isNaN(d.getTime()))return null;
  return Math.max(0,(Date.now()-d.getTime())/3600000);
}
function crmPeriodLabel(v){
  if(!v)return'—';
  const ym=String(v).slice(0,7);
  return /^\d{4}-\d{2}$/.test(ym)?vipMonthLabel(ym):String(v);
}
function salesFreshnessBanner(){
  const st=crmImportStatus('sales');
  if(!st){
    const latest=[...new Set((allPurchaseHistory||[]).map(r=>String(r.month||'').slice(0,7)).filter(x=>/^\d{4}-\d{2}$/.test(x)))].sort().slice(-1)[0];
    return '<div style="background:var(--amb);border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:12px;color:var(--am)">⚠️ Время последней загрузки продаж ещё не фиксируется. Последний период в базе: <b>'+(latest?vipMonthLabel(latest):'нет данных')+'</b>. Установите SQL-модуль контроля импортов.</div>';
  }
  const hours=crmHoursSince(st.last_success_at);
  const current=TODAY.slice(0,7);
  const report=String(st.report_period||'').slice(0,7);
  const failed=st.status==='error';
  const stale=hours==null||hours>30||report!==current;
  const warn=!stale&&(hours>18||failed);
  const bg=stale||failed?'var(--rb)':warn?'var(--amb)':'var(--gb)';
  const color=stale||failed?'var(--r)':warn?'var(--am)':'var(--g)';
  const icon=stale||failed?'⚠️':warn?'🕒':'✅';
  let txt=icon+' Продажи обновлены: <b>'+crmDateTime(st.last_success_at)+'</b> · период 1С: <b>'+crmPeriodLabel(st.report_period)+'</b> · строк: <b>'+(st.row_count??'—')+'</b>';
  if(st.source_message_at)txt+=' · письмо: '+crmDateTime(st.source_message_at);
  if(failed)txt+='<br>Последняя попытка завершилась ошибкой: '+esc(String(st.error_text||'смотрите GitHub Actions'));
  else if(stale)txt+='<br>Данные требуют проверки: текущий месяц '+vipMonthLabel(current)+', а в CRM загружен '+crmPeriodLabel(st.report_period)+'.';
  return '<div style="background:'+bg+';border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:12px;line-height:1.55;color:'+color+'">'+txt+'</div>';
}
function debtFreshnessBanner(){
  const st=crmImportStatus('pdz');
  const row=(allClientDebt||[]).find(d=>d.report_date||d.imported_at)||{};
  const rd=String((st&&st.report_date)||row.report_date||'').slice(0,10);
  const success=(st&&st.last_success_at)||row.imported_at||null;
  if(!st&&!rd&&!success)return '';
  const reportAge=rd?Math.round((new Date(TODAY+'T00:00:00')-new Date(rd+'T00:00:00'))/86400000):null;
  const hours=crmHoursSince(success);
  const failed=st&&st.status==='error';
  const stale=failed||(reportAge!=null&&reportAge>1)||(hours!=null&&hours>30);
  const warn=!stale&&((reportAge!=null&&reportAge===1)||(hours!=null&&hours>18));
  const bg=stale?'var(--rb)':warn?'var(--amb)':'var(--gb)';
  const color=stale?'var(--r)':warn?'var(--am)':'var(--g)';
  const icon=stale?'⚠️':warn?'🕒':'✅';
  let txt=icon+' ПДЗ загружена: <b>'+crmDateTime(success)+'</b>'+(rd?' · отчёт 1С на <b>'+rd+'</b>':'')+(st&&st.row_count!=null?' · должников: <b>'+st.row_count+'</b>':'');
  if(st&&st.source_message_at)txt+=' · письмо: '+crmDateTime(st.source_message_at);
  if(failed)txt+='<br>Последняя попытка завершилась ошибкой: '+esc(String(st.error_text||'смотрите GitHub Actions'));
  else if(reportAge===1)txt+='<br>Это вчерашний срез. До прихода сегодняшней рассылки он показывается как ожидающий обновления, а не как окончательная ошибка.';
  else if(stale)txt+='<br>Данные устарели — проверьте рассылку ПДЗ и GitHub Actions.';
  return '<div style="background:'+bg+';border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:12px;line-height:1.55;color:'+color+'">'+txt+'</div>';
}

// ===== ВИП КЛИЕНТЫ =====
// Сопоставляем ВИП-клиента (только текстовое имя в отчёте) с обычной карточкой
// клиента — чтобы узнать, какой менеджер за него отвечает (та же логика, что
// и везде: по нормализованному имени). Если совпадения нет — клиент всё равно
// показывается (и руководителю, и всем менеджерам), просто без привязки к менеджеру.
function vipMonthLabel(ym){
  if(!ym)return'—';
  const names=['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
  const y=String(ym).slice(0,4), m=parseInt(String(ym).slice(5,7),10);
  return (names[m-1]||ym)+' '+y;
}

function vipComparisonPeriod(){
  const months=[...new Set((allPurchaseHistory||[])
    .map(r=>String(r.month||'').slice(0,7))
    .filter(m=>/^\d{4}-\d{2}$/.test(m)))].sort();
  const currentMonth=TODAY.slice(0,7);

  // Оперативная работа всегда смотрит текущий месяц. Раньше CRM ждала его
  // закрытия и поэтому в конце июля продолжала показывать май → июнь.
  if(months.includes(currentMonth)){
    const calendarPrev=shiftMonth(currentMonth,-1);
    const prev=months.includes(calendarPrev)?calendarPrev:months.filter(m=>m<currentMonth).slice(-1)[0];
    return {prev:prev||null,cur:currentMonth,partial:true,currentMonth};
  }

  // Если сегодняшняя рассылка ещё не пришла, показываем последние доступные
  // месяцы, но прямо обозначаем, что текущего месяца в базе пока нет.
  if(months.length>=2){
    return {prev:months[months.length-2],cur:months[months.length-1],partial:false,currentMonth,missingCurrent:true};
  }
  return {prev:null,cur:months[0]||null,partial:false,currentMonth,missingCurrent:true};
}
function vipQuarterCode(ym){
  if(!ym)return null;
  const y=Number(String(ym).slice(0,4)),m=Number(String(ym).slice(5,7));
  return {year:y,q:Math.floor((m-1)/3)+1};
}
function vipQuarterLabel(code){
  if(!code)return'—';
  return ['','I','II','III','IV'][code.q]+' квартал '+code.year;
}
function vipPrevQuarter(code){
  if(!code)return null;
  return code.q===1?{year:code.year-1,q:4}:{year:code.year,q:code.q-1};
}
function vipRowInQuarter(row,code){
  const c=vipQuarterCode(String(row.month||'').slice(0,7));
  return !!(c&&code&&c.year===code.year&&c.q===code.q);
}

function vipMemberDefinitions(){
  const byKey=new Map();
  (allVipSales||[]).forEach(r=>{
    const name=String(r.client_name||'').trim();
    if(!name)return;
    const key=canonicalSalesClientName(name)||name.toLowerCase();
    if(!byKey.has(key))byKey.set(key,{
      client_name:name,
      holding_name:r.holding_name||'',
      department:r.department||'Без подразделения'
    });
  });
  return [...byKey.values()];
}

function vipMatchedClient(name){
  return allClients.find(c=>clientNameVariants(c).some(v=>nameLooseMatch(v,name)))||null;
}

function vipRowsForMember(def,matched){
  if(matched)return getClientHistFast(matched);
  return _mergeRowsUnique([
    allPurchaseHistory.filter(r=>nameLooseMatch(r.client_name,def.client_name))
  ]);
}

// ===== ВИП КЛИЕНТЫ: ЕДИНЫЙ ИСТОЧНИК — purchase_history из 1С =====
// Таблица vip_sales используется только как список ВИП-клиентов, холдингов и
// подразделений. Старые поля revenue_prev/revenue_cur больше не участвуют в
// расчётах: именно из-за них ВИП и раздел «Продажи» показывали разные суммы.
function getVipClientSummary(){
  const period=vipComparisonPeriod();
  const growthOf=(prev,cur)=>prev>0?Math.round((cur-prev)/prev*100):(cur>0?100:0);

  return vipMemberDefinitions().map(def=>{
    const matched=vipMatchedClient(def.client_name);
    const rows=vipRowsForMember(def,matched);
    const g={
      ...def,
      matched,
      period_prev:period.prev,
      period_cur:period.cur,
      period_partial:period.partial,
      quarter_prev_code:vipPrevQuarter(vipQuarterCode(period.cur||period.currentMonth)),
      quarter_cur_code:vipQuarterCode(period.cur||period.currentMonth),
      quarter_revenue_prev:0,
      quarter_revenue_cur:0,
      revenue_prev:0,
      revenue_cur:0,
      sku_prev:0,
      sku_cur:0,
      categories:{}
    };

    const prevSku=new Set(),curSku=new Set();
    rows.forEach(r=>{
      if(vipRowInQuarter(r,g.quarter_prev_code))g.quarter_revenue_prev+=(Number(r.revenue)||0);
      if(vipRowInQuarter(r,g.quarter_cur_code))g.quarter_revenue_cur+=(Number(r.revenue)||0);
      const month=String(r.month||'').slice(0,7);
      if(month!==period.prev&&month!==period.cur)return;
      const isPrev=month===period.prev;
      const rev=Number(r.revenue)||0;
      const qty=Number(r.qty)||0;
      const cat=r.category||'Без категории';
      const sub=r.subgroup||'Прочее';
      const product=r.product||'Без наименования';
      const sku=String(r.sku||product||'').trim();

      if(isPrev){
        g.revenue_prev+=rev;
        if(qty||rev)prevSku.add(sku);
      }else{
        g.revenue_cur+=rev;
        if(qty||rev)curSku.add(sku);
      }

      if(!g.categories[cat])g.categories[cat]={category:cat,revenue_prev:0,revenue_cur:0,subgroups:{}};
      const gc=g.categories[cat];
      if(isPrev)gc.revenue_prev+=rev; else gc.revenue_cur+=rev;

      if(!gc.subgroups[sub])gc.subgroups[sub]={subgroup:sub,revenue_prev:0,revenue_cur:0,items:{}};
      const gs=gc.subgroups[sub];
      if(isPrev)gs.revenue_prev+=rev; else gs.revenue_cur+=rev;

      const itemKey=(sku||product)+'|||'+product;
      if(!gs.items[itemKey])gs.items[itemKey]={product,sku,revenue_prev:0,revenue_cur:0,qty_prev:0,qty_cur:0};
      const it=gs.items[itemKey];
      if(isPrev){it.revenue_prev+=rev;it.qty_prev+=qty;}
      else{it.revenue_cur+=rev;it.qty_cur+=qty;}
    });

    g.sku_prev=prevSku.size;
    g.sku_cur=curSku.size;
    g.growth_pct=period.prev&&period.cur?growthOf(g.revenue_prev,g.revenue_cur):null;
    Object.values(g.categories).forEach(gc=>{
      gc.growth_pct=growthOf(gc.revenue_prev,gc.revenue_cur);
      Object.values(gc.subgroups).forEach(gs=>{
        gs.items=Object.values(gs.items);
        gs.growth_pct=growthOf(gs.revenue_prev,gs.revenue_cur);
      });
    });
    return g;
  });
}

// Хелпер: тег роста/падения с цветом — переиспользуем на всех уровнях (клиент/категория/подгруппа)
function vipGrowthTag(pct){
  if(pct==null)return '<span class="tag tag-gray">нет сравнения</span>';
  if(pct>0)return '<span class="tag tag-m">▲ +'+pct+'%</span>';
  if(pct<0)return '<span class="tag tag-r">▼ '+pct+'%</span>';
  return '<span class="tag tag-gray">0%</span>';
}

let vipFoldersOpen=new Set();
let _vipCardIdByName={};

function renderVip(){
  const isBoss=currentProfile?.role==='boss';
  const myName=currentProfile?.name;
  let clients=getVipClientSummary();
  if(!isBoss){
    clients=clients.filter(g=>g.matched&&g.matched.manager_name===myName);
  }
  clients.sort((a,b)=>b.revenue_cur-a.revenue_cur);

  const period=vipComparisonPeriod();
  const periodEl=document.getElementById('vip-period-info');
  if(periodEl){
    if(period.prev&&period.cur){
      const qCur=vipQuarterCode(period.cur||period.currentMonth),qPrev=vipPrevQuarter(qCur);
      periodEl.innerHTML='<div class="card-title">Как считается рост ВИП</div>'
        +'<div style="font-size:13px;line-height:1.65"><b>Оперативно:</b> '+vipMonthLabel(period.prev)+' → <b>'+vipMonthLabel(period.cur)+'</b>'
        +(period.partial?' <span class="tag" style="background:var(--amb);color:var(--am)">на '+TODAY.split('-').reverse().join('.')+', месяц не закрыт</span>':'')
        +(period.missingCurrent?' <span class="tag tag-r">текущий месяц ещё не загружен</span>':'')
        +'</div><div style="font-size:12px;color:var(--sub);margin-top:4px"><b>Квартал:</b> '+vipQuarterLabel(qPrev)+' → '+vipQuarterLabel(qCur)+' на текущую дату. Квартальная сумма показывается отдельно и не подменяет месячный оперативный рост.</div>'
        +'<div style="font-size:12px;color:var(--sub);margin-top:5px">Источник: purchase_history из 1С. '+(crmImportStatus('sales')?'Последняя успешная загрузка: <b>'+crmDateTime(crmImportStatus('sales').last_success_at)+'</b>.':'Время последней загрузки появится после установки контроля импортов.')+'</div>';
    }else{
      periodEl.innerHTML='<div class="card-title">Как считается рост ВИП</div><div style="font-size:12px;color:var(--sub)">Для сравнения пока недостаточно двух месяцев истории продаж из 1С.</div>';
    }
  }

  document.getElementById('vip-empty').style.display = clients.length? 'none':'block';
  document.getElementById('vip-empty').textContent = allVipSales.length
    ? 'У вас пока нет ВИП-клиентов, привязанных к вашему имени.'
    : 'ВИП-отчёт ещё не загружен — нужна разовая заливка таблицы vip_sales.';

  // Топ-5 просевших (только по видимым текущему пользователю клиентам)
  const decliners=clients.filter(g=>g.growth_pct<0).slice().sort((a,b)=>a.growth_pct-b.growth_pct).slice(0,5);
  document.getElementById('vip-decliners-block').style.display=decliners.length?'block':'none';
  document.getElementById('vip-decliners').innerHTML=decliners.map(g=>
    '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-top:1px solid var(--border)">'
    +'<span style="cursor:pointer" onclick="toggleVipCard(\''+escAttr(g.client_name)+'\')">'+g.client_name+(g.matched?' <span class="tag tag-gray">👤 '+g.matched.manager_name+'</span>':'')+'</span>'
    +'<span class="tag tag-r">'+g.growth_pct+'%</span>'
    +'</div>'
  ).join('');

  const renderClientCard=(g,cardId)=>{
    const cats=Object.values(g.categories).sort((a,b)=>b.revenue_cur-a.revenue_cur);
    const catsHtml=cats.map((c,ci)=>{
      const subRowId=cardId+'_c'+ci;
      const subs=Object.values(c.subgroups).sort((a,b)=>b.revenue_cur-a.revenue_cur);
      const subsHtml=subs.map(sg=>{
        const itemsHtml=sg.items.sort((a,b)=>(b.revenue_cur||0)-(a.revenue_cur||0)).map(it=>
          '<div style="display:flex;justify-content:space-between;padding:5px 0 5px 34px;border-bottom:1px solid var(--border);font-size:12px;color:var(--sub)">'
          +'<span>'+it.product+'</span>'
          +'<span style="white-space:nowrap;margin-left:10px">'+fmt(it.revenue_prev||0)+' → '+fmt(it.revenue_cur||0)+' BYN</span>'
          +'</div>'
        ).join('');
        const sgId=subRowId+'_'+sg.subgroup.replace(/[^a-zA-Zа-яА-Я0-9]+/g,'_');
        const sgDrop=sg.growth_pct<0;
        return '<div style="'+(sgDrop?'background:var(--rb);border-radius:6px;':'')+'"><div style="display:flex;justify-content:space-between;padding:5px 8px 5px 18px;cursor:pointer" onclick="toggleMlCat(\''+sgId+'\',this)">'
          +'<span style="font-size:12px"><span class="mlcat-arrow" style="display:inline-block;margin-right:6px;font-size:10px">▸</span>'+sg.subgroup+'</span>'
          +'<span style="font-size:12px;color:var(--sub);white-space:nowrap;display:flex;align-items:center;gap:6px">'+fmt(sg.revenue_prev)+' → '+fmt(sg.revenue_cur)+' BYN'+(sgDrop?vipGrowthTag(sg.growth_pct):'')+'</span>'
          +'</div><div id="'+sgId+'" style="display:none">'+itemsHtml+'</div></div>';
      }).join('');
      const cDrop=c.growth_pct<0;
      return '<div style="border-bottom:1px solid var(--border);'+(cDrop?'background:var(--rb);border-radius:6px;':'')+'"><div style="display:flex;justify-content:space-between;padding:7px 8px 7px 0;cursor:pointer" onclick="toggleMlCat(\''+subRowId+'\',this)">'
        +'<span style="font-size:13px"><span class="mlcat-arrow" style="display:inline-block;margin-right:6px">▸</span>'+c.category+'</span>'
        +'<span style="font-size:13px;color:var(--sub);white-space:nowrap;display:flex;align-items:center;gap:6px">'+fmt(c.revenue_prev)+' → '+fmt(c.revenue_cur)+' BYN'+(cDrop?vipGrowthTag(c.growth_pct):'')+'</span>'
        +'</div><div id="'+subRowId+'" style="display:none">'+subsHtml+'</div></div>';
    }).join('');
    return '<div class="card" style="margin-bottom:10px">'
      +'<div style="display:flex;justify-content:space-between;align-items:center;cursor:pointer" onclick="toggleVipCard(\''+cardId+'\')">'
      +'<div><div style="font-size:14px;font-weight:600">'+g.client_name+'</div>'
      +(g.holding_name&&g.holding_name!==g.client_name?'<div style="font-size:11px;color:var(--sub)">Холдинг: '+g.holding_name+'</div>':'')
      +(g.matched?'<span class="tag tag-gray" style="margin-top:4px">👤 '+g.matched.manager_name+'</span>':'<span class="tag tag-gray" style="margin-top:4px">не привязан к карточке клиента</span>')
      +'</div>'
      +'<div style="text-align:right"><div style="font-size:11px;color:var(--sub)">'+vipMonthLabel(g.period_prev)+' → '+vipMonthLabel(g.period_cur)+(g.period_partial?' на '+TODAY.split('-').reverse().join('.'):'')+'</div><div style="font-size:13px;font-weight:600">'+fmt(g.revenue_prev)+' → '+fmt(g.revenue_cur)+' BYN</div>'+vipGrowthTag(g.growth_pct)+'<div style="font-size:10px;color:var(--sub);margin-top:4px">'+vipQuarterLabel(g.quarter_prev_code)+': '+fmt(g.quarter_revenue_prev)+' · '+vipQuarterLabel(g.quarter_cur_code)+' на дату: '+fmt(g.quarter_revenue_cur)+' BYN</div></div>'
      +'</div>'
      +'<div id="'+cardId+'" style="display:none;margin-top:12px">'+vipCurrentSalesBlock(g.client_name,g.matched)+catsHtml+promotionVipLinkBlock(g.client_name)+'</div>'
    +'</div>';
  };

  // Группируем по подразделению (ВИП МПП / ВИП ДФ / ВИП ДФС) — папки, как в задачах/визитах
  const byDept={};
  clients.forEach(g=>{(byDept[g.department]=byDept[g.department]||[]).push(g);});
  const deptNames=Object.keys(byDept).sort((a,b)=>byDept[b].length-byDept[a].length);
  let gi=0;
  _vipCardIdByName={};
  document.getElementById('vip-list').innerHTML=deptNames.map(dept=>{
    const list=byDept[dept];
    const gid='vipdept_'+dept.replace(/[^a-zA-Zа-яА-Я0-9]+/g,'_');
    const open=vipFoldersOpen.has(gid);
    const cardsHtml=list.map(g=>{const cid='vipcard_'+gi;_vipCardIdByName[g.client_name]=cid;gi++;return renderClientCard(g,cid);}).join('');
    return '<div class="card" style="margin-bottom:10px">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;cursor:pointer" onclick="toggleVipFolder(\''+gid+'\')">'
      +'<div style="font-size:14px;font-weight:600">📁 '+dept+' <span class="tag tag-gray">'+list.length+' клиент'+(list.length===1?'':list.length<5?'а':'ов')+'</span></div>'
      +'<span style="font-size:13px;color:var(--sub)" id="'+gid+'_arrow">'+(open?'▲':'▼')+'</span>'
      +'</div>'
      +'<div id="'+gid+'" style="display:'+(open?'block':'none')+';margin-top:10px">'+cardsHtml+'</div>'
    +'</div>';
  }).join('');
}

function toggleVipFolder(gid){
  const el=document.getElementById(gid);
  const arrow=document.getElementById(gid+'_arrow');
  if(!el)return;
  const willOpen=el.style.display==='none';
  el.style.display=willOpen?'block':'none';
  if(arrow)arrow.textContent=willOpen?'▲':'▼';
  if(willOpen)vipFoldersOpen.add(gid); else vipFoldersOpen.delete(gid);
}

function toggleVipCard(id){
  const el=document.getElementById(id);
  if(el){el.style.display=el.style.display==='none'?'block':'none';return;}
  // вызвано из топ-списка просевших по имени клиента — находим карточку по точной карте
  const cardId=_vipCardIdByName[id];
  if(cardId){
    const card=document.getElementById(cardId);
    if(card){
      let el2=card.parentElement;
      while(el2){ if(el2.id&&el2.id.startsWith('vipdept_')){el2.style.display='block';const ar=document.getElementById(el2.id+'_arrow');if(ar)ar.textContent='▲';vipFoldersOpen.add(el2.id);} el2=el2.parentElement; }
      card.style.display='block';
      card.scrollIntoView({behavior:'smooth',block:'center'});
    }
  }
}


// ===== ЕДИНЫЙ МОДУЛЬ «АКЦИИ» =====
const PROMO_STAGE_LABELS={before:'До акции',start:'Старт',during:'В процессе',after:'После'};
const PROMO_STATUS_LABELS={draft_manager:'Черновик менеджера',pending_df:'На согласовании ДФ',pending_dfs:'На согласовании ДФС',approved:'Согласована',rejected:'Отклонена',completed:'Завершена'};
let promotionDetailId=null;
window.promoApprovalStageFilter='all';
function promoApprovalStageRows(rows,stage){return rows.filter(p=>promoActualStatus(p)===stage);}
window.openPromoApprovalQueue=function(stage){
  const ctl=window.RESANTA_PROMOTIONS_CONTROL_CENTER_V236203;
  if(ctl?.enabled){ctl.setView('decision');return;}
  window.promoApprovalStageFilter=stage||'all';
  const sf=document.getElementById('promo-status-filter');if(sf)sf.value='pending';
  renderPromotions();
  setTimeout(()=>document.getElementById('promo-approval-overview')?.scrollIntoView({behavior:'smooth',block:'start'}),0);
};
function renderPromoApprovalOverview(rows){
  const root=document.getElementById('promo-approval-overview');if(!root)return;
  const stages=[
    ['draft_manager','Ждём менеджера','Отправить заявку'],
    ['pending_df','Ждём Сидоровича','Первое согласование'],
    ['pending_dfs','Ждём Паюшина','Финальное согласование'],
    ['waiting_manager','Ждём менеджера','Принять в работу']
  ];
  const total=stages.reduce((sum,[code])=>sum+promoApprovalStageRows(rows,code).length,0);
  root.style.display='block';
  root.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px"><div><div class="card-title" style="margin:0">🔄 Кто сейчас должен действовать</div><div style="font-size:11px;color:var(--sub);margin-top:3px">Нажмите этап — ниже останутся только соответствующие акции.</div></div>'
    +(window.promoApprovalStageFilter!=='all'?'<button class="btn-secondary" onclick="openPromoApprovalQueue(&quot;all&quot;)">Показать все этапы</button>':'')+'</div>'
    +(total?'<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px">'+stages.map(([code,title,sub])=>{const list=promoApprovalStageRows(rows,code),active=window.promoApprovalStageFilter===code;return '<button type="button" onclick="openPromoApprovalQueue(&quot;'+code+'&quot;)" style="text-align:left;border:1px solid '+(active?'var(--a)':'var(--border)')+';background:'+(active?'var(--ab)':'#fff')+';border-radius:10px;padding:10px;cursor:pointer"><div style="display:flex;justify-content:space-between;gap:8px"><b>'+title+'</b><span class="tag tag-gray">'+list.length+'</span></div><div style="font-size:11px;color:var(--sub);margin-top:3px">'+sub+'</div>'+(list.length?'<div style="font-size:11px;margin-top:7px;line-height:1.45">'+list.slice(0,4).map(p=>'• '+esc(p.client_name)+' — '+esc(p.manager_name||'—')).join('<br>')+(list.length>4?'<br>… ещё '+(list.length-4):'')+'</div>':'<div style="font-size:11px;color:var(--g);margin-top:7px">Нет заявок</div>')+'</button>';}).join('')+'</div>':'<div style="color:var(--g);font-size:13px">✅ Сейчас нет акций, ожидающих согласования или принятия в работу.</div>');
}

function promoIsBoss(){return currentProfile?.role==='boss';}
function promoActorName(){return String(currentProfile?.name||'').trim();}
function promoActorNorm(){return promoNorm(promoActorName());}
function promoIsDF(){return promoIsBoss()&&promoActorNorm().includes('сидарович');}
function promoIsDFS(){return promoIsBoss()&&promoActorNorm().includes('паюшин');}
function promoIsOwnerManager(p){return !promoIsBoss()&&p&&p.manager_name===currentProfile?.name;}
function promoManagerSubmitted(p){return !!(p?.manager_submitted_at&&p?.manager_submitted_by);}
function promoCanSubmitManager(p){return promoIsOwnerManager(p)&&p&&['draft_manager','rejected'].includes(p.status);}
function promoCanFirstApprove(p){return promoIsDF()&&p&&p.status==='pending_df'&&promoManagerSubmitted(p);}
function promoCanFinalApprove(p){return promoIsDFS()&&p&&p.status==='pending_dfs';}
function promoCanAcceptWork(p){return promoIsOwnerManager(p)&&p.status==='approved';}
function promoCanExecute(p){return promoIsBoss()||(promoIsOwnerManager(p)&&['in_work','completed'].includes(p.status));}
function promoCanEditTerms(p){if(!p)return !promoIsBoss()||promoIsDF();if(promoIsBoss())return p.status!=='completed';return promoIsOwnerManager(p)&&['draft_manager','rejected'].includes(p.status);}
function promoNum(v){const n=Number(v);return Number.isFinite(n)?n:0;}
function promoMoney(v){return fmt(promoNum(v))+' BYN';}
function promoNorm(v){return String(v||'').trim().toLowerCase().replace(/ё/g,'е').replace(/[^a-zа-я0-9]+/g,' ');}
function promoSplit(v){return [...new Set(String(v||'').split(/[\n,;]+/).map(x=>x.trim()).filter(Boolean))];}
function promoMonthKey(d){return /^\d{4}-\d{2}/.test(String(d||''))?String(d).slice(0,7):'';}
function promoMonthStart(ym){return ym+'-01';}
function promoMonthEnd(ym){const y=Number(ym.slice(0,4)),m=Number(ym.slice(5,7));return toLocalDate(new Date(y,m,0));}
function promoNextMonthRange(){const ym=shiftMonth(promoMonthKey(TODAY),1);return{start:promoMonthStart(ym),end:promoMonthEnd(ym)};}
function promoMonthKeys(start,end){
  const a=promoMonthKey(start),b=promoMonthKey(end);if(!a||!b)return[];
  let cur=a,out=[],guard=0;while(cur<=b&&guard++<120){out.push(cur);cur=shiftMonth(cur,1);}return out;
}
function promoShiftMonths(months,n){return months.map(m=>shiftMonth(m,n));}
function promoIsPartialDates(p){
  const sm=promoMonthKey(p.start_date),em=promoMonthKey(p.end_date);if(!sm||!em)return true;
  return p.start_date!==promoMonthStart(sm)||p.end_date!==promoMonthEnd(em);
}
function promoClient(p){return allClients.find(c=>String(c.id)===String(p.client_id))||allClients.find(c=>nameLooseMatch(c.name,p.client_name));}
function promoCanManage(p){return promoIsBoss()||promoIsOwnerManager(p);}
function promoRowsForClient(p){
  const c=promoClient(p);if(c)return getClientHistFast(c);
  return allPurchaseHistory.filter(r=>nameLooseMatch(r.client_name,p.client_name));
}
function promoFilters(p){const f=p.product_filters||{};return{categories:Array.isArray(f.categories)?f.categories:[],subgroups:Array.isArray(f.subgroups)?f.subgroups:[],skus:Array.isArray(f.skus)?f.skus:[]};}
function promoScopeKey(p){
  const f=promoFilters(p),normList=arr=>[...new Set(arr.map(promoNorm).filter(Boolean))].sort().join(',');
  return [normList(f.categories),normList(f.subgroups),normList(f.skus)].join('|');
}
function promotionDuplicateKey(p){
  const client=String(p?.client_id||'').trim()||promoNorm(p?.client_name);
  return [client,promoNorm(p?.title),String(p?.start_date||''),String(p?.end_date||''),promoScopeKey(p||{})].join('||');
}
function promotionStatusRank(p){
  return {completed:90,in_work:80,approved:70,pending_dfs:60,pending_df:50,pending:50,draft_manager:40,rejected:10}[p?.status]||0;
}
function dedupePromotionRows(rows){
  const keep=new Map();
  (rows||[]).forEach(p=>{
    const key=promotionDuplicateKey(p),prev=keep.get(key);
    if(!prev||promotionStatusRank(p)>promotionStatusRank(prev)||(promotionStatusRank(p)===promotionStatusRank(prev)&&String(p.id||'')<String(prev.id||'')))keep.set(key,p);
  });
  return [...keep.values()];
}
function promoFullAmount(v){return Math.round(promoNum(v)).toLocaleString('ru-RU');}
function promoMonthsLabel(months){return months.length?months.map(vipMonthLabel).join(' — '):'период не определён';}
function promoUsesPreviousYear(p){return p?.status!=='completed'||p?.baseline_method==='previous_year';}
function promoBaselineExplanation(p,m){
  const months=promoMonthKeys(p.start_date,p.end_date);
  const baseMonths=promoShiftMonths(months,-12);
  if(promoUsesPreviousYear(p)){
    return 'Продажи за '+promoMonthsLabel(baseMonths)+': '+promoFullAmount(m.base)+' BYN по тем же товарам акции. Продажи за '+promoMonthsLabel(months)+': '+promoFullAmount(m.sales)+' BYN. Изменение к прошлому году: '+(m.additional>=0?'+':'')+promoFullAmount(m.additional)+' BYN.';
  }
  if(p.baseline_method==='manual')return 'Историческая база задана руководителем: '+promoFullAmount(m.base)+' BYN. Изменение: '+(m.additional>=0?'+':'')+promoFullAmount(m.additional)+' BYN.';
  const oldBaseMonths=promoShiftMonths(months,-months.length);
  return 'Историческая база: продажи за '+promoMonthsLabel(oldBaseMonths)+' — '+promoFullAmount(m.base)+' BYN. Изменение: '+(m.additional>=0?'+':'')+promoFullAmount(m.additional)+' BYN.';
}
function promoRowMatchesScope(r,p){
  const f=promoFilters(p),has=f.categories.length||f.subgroups.length||f.skus.length;if(!has)return true;
  const cat=promoNorm(r.category),sub=promoNorm(r.subgroup),sku=promoNorm(r.sku),prod=promoNorm(r.product);
  const match=(arr,val)=>arr.some(x=>{const n=promoNorm(x);return n&&(val===n||val.includes(n)||n.includes(val));});
  return match(f.categories,cat)||match(f.subgroups,sub)||match(f.skus,sku)||match(f.skus,prod);
}
function promoSalesForMonths(p,months){
  const set=new Set(months);return promoRowsForClient(p).filter(r=>set.has(promoMonthKey(r.month))&&promoRowMatchesScope(r,p)).reduce((s,r)=>s+promoNum(r.revenue),0);
}
function promoAutoSales(p){return promoSalesForMonths(p,promoMonthKeys(p.start_date,p.end_date));}
function promoBaseline(p){
  const months=promoMonthKeys(p.start_date,p.end_date);if(!months.length)return 0;
  if(promoUsesPreviousYear(p))return promoSalesForMonths(p,promoShiftMonths(months,-12));
  if(p.baseline_method==='manual')return promoNum(p.baseline_manual);
  return promoSalesForMonths(p,promoShiftMonths(months,-months.length));
}
function promoEffectiveSales(p){return p.confirmed_sales!==null&&p.confirmed_sales!==undefined&&p.confirmed_sales!==''?promoNum(p.confirmed_sales):promoAutoSales(p);}
function promoActualStatus(p){
  const raw=p.status==='pending'?'pending_df':p.status;
  if(raw==='draft_manager')return'draft_manager';
  if(raw==='rejected')return'rejected';
  if(raw==='completed')return'completed';
  if(raw==='pending_df')return'pending_df';
  if(raw==='pending_dfs')return'pending_dfs';
  if(raw==='approved')return'waiting_manager';
  if(raw!=='in_work')return'pending_df';
  if((p.start_date||'')>TODAY)return'planned';
  if((p.end_date||'')<TODAY)return'awaiting';
  return'active';
}
function promoStatusMeta(p){
  const s=promoActualStatus(p),m={
    draft_manager:['Черновик — ждёт подтверждения менеджера','var(--bg)','var(--sub)'],
    pending_df:['Согласование ДФ — Сидарович','var(--amb)','var(--am)'],
    pending_dfs:['Финальное согласование ДФС — Паюшин','var(--ab)','var(--at)'],
    waiting_manager:['Согласована — ждёт менеджера','var(--ab)','var(--at)'],
    rejected:['Отклонена','var(--rb)','var(--r)'],
    completed:['Завершена','var(--gb)','var(--g)'],
    planned:['Принята в работу · запланирована','var(--ab)','var(--at)'],
    awaiting:['Ждёт итог','var(--rb)','var(--r)'],
    active:['В работе','var(--amb)','var(--am)']
  }[s];return{code:s,label:m[0],bg:m[1],color:m[2]};
}
function promoApprovalChainHtml(p){
  const row=(n,title,done,who,at,comment,active)=>'<div style="display:grid;grid-template-columns:26px minmax(170px,1fr) minmax(160px,1fr);gap:8px;align-items:start;padding:8px 0;border-top:1px solid var(--border)"><b style="color:'+(done?'var(--g)':active?'var(--am)':'var(--sub)')+'">'+n+'</b><div><b>'+title+'</b><div style="font-size:11px;color:var(--sub)">'+(done?'Согласовано':'Ожидается')+'</div></div><div style="font-size:11px;color:var(--sub)">'+(done?esc(who||'—')+' · '+crmDateTime(at):'—')+(comment?'<div style="margin-top:3px">'+esc(comment)+'</div>':'')+'</div></div>';
  const s=promoActualStatus(p);
  return '<div class="card" style="margin-top:12px;padding:12px"><div class="card-title" style="margin-bottom:4px">Маршрут согласования</div>'
    +row('1','Менеджер создаёт и отправляет заявку',promoManagerSubmitted(p),p.manager_submitted_by,p.manager_submitted_at,null,s==='draft_manager')
    +row('2','ДФ Сидарович',!!p.df_approved_at,p.df_approved_by,p.df_approved_at,p.df_comment,s==='pending_df')
    +row('3','ДФС Александр Паюшин',!!p.dfs_approved_at,p.dfs_approved_by,p.dfs_approved_at,p.dfs_comment,s==='pending_dfs')
    +row('4','Менеджер принимает в работу',!!p.manager_accepted_at,p.manager_accepted_by,p.manager_accepted_at,null,s==='waiting_manager')
    +'</div>';
}
function promoPhotos(p){return allPromotionPhotos.filter(x=>String(x.promotion_id)===String(p.id));}
function promoRequiredStages(p){return Array.isArray(p.required_photo_stages)?p.required_photo_stages:[];}
function promoPhotoProgress(p){const have=new Set(promoPhotos(p).filter(x=>x.approved!==false).map(x=>x.stage));const req=promoRequiredStages(p);return{have:req.filter(x=>have.has(x)).length,total:req.length,missing:req.filter(x=>!have.has(x))};}
function promoBudgetRow(p){return allPromotionBudgets.find(b=>String(b.id)===String(p.budget_id))||null;}
function promoBudgetMovements(b,type){return allPromotionBudgetMovements.filter(x=>String(x.budget_id)===String(b.id)&&(!type||x.movement_type===type));}
function promoBudgetOpening(b){return promoNum(b.opening_balance!==null&&b.opening_balance!==undefined?b.opening_balance:b.budget_total);}
function promoPromotionExpenseMovements(p){return allPromotionBudgetMovements.filter(x=>x.movement_type==='expense'&&String(x.promotion_id||'')===String(p.id));}
function promoBudgetSummary(b,excludePromotionId){
  const moves=promoBudgetMovements(b),accrued=moves.filter(x=>x.movement_type==='accrual').reduce((s,x)=>s+promoNum(x.amount),0),adjustments=moves.filter(x=>x.movement_type==='adjustment').reduce((s,x)=>s+promoNum(x.amount),0),movementSpent=moves.filter(x=>x.movement_type==='expense').reduce((s,x)=>s+promoNum(x.amount),0);
  const promos=allPromotions.filter(p=>String(p.budget_id)===String(b.id)&&String(p.id)!==String(excludePromotionId||''));
  const legacySpent=promos.reduce((s,p)=>{const linked=promoPromotionExpenseMovements(p).reduce((a,x)=>a+promoNum(x.amount),0);return s+Math.max(0,promoNum(p.actual_spend)-linked);},0);
  const spent=movementSpent+legacySpent;
  const reserved=promos.filter(p=>['approved','in_work'].includes(p.status)).reduce((s,p)=>s+Math.max(0,promoNum(p.budget_reserved)-promoNum(p.actual_spend)),0);
  const total=promoBudgetOpening(b)+accrued+adjustments,free=total-spent-reserved;
  return{opening:promoBudgetOpening(b),accrued,adjustments,total,spent,reserved,free,movements:moves};
}
function promoBudgetCommittedForRow(b){const x=promoBudgetSummary(b);return x.spent+x.reserved;}
function promoBudgetSpentForRow(b){return promoBudgetSummary(b).spent;}
function promoMetric(p){
  const sales=promoEffectiveSales(p),base=promoBaseline(p),additional=sales-base,plan=promoNum(p.sales_plan),completion=plan>0?sales/plan*100:0;
  const spend=promoNum(p.actual_spend),reserved=promoNum(p.budget_reserved),photos=promoPhotoProgress(p),status=promoActualStatus(p);
  let level='neutral',reason='Акция ещё не оценена';
  const report=String(p.manager_report||'').trim();
  if(status==='rejected'){level='neutral';reason='Акция отклонена';}
  else if(['draft_manager','pending_df','pending_dfs','waiting_manager','planned'].includes(status)){level='neutral';reason=status==='draft_manager'?'Ожидает подтверждения назначенного менеджера':status==='pending_df'?'Ожидает согласования ДФ Сидаровича':status==='pending_dfs'?'Ожидает финального согласования ДФС Паюшина':status==='waiting_manager'?'Финально согласована — менеджер ещё не взял в работу':'Ещё не началась';}
  else if(spend>reserved&&reserved>0){level='bad';reason='Фактические расходы выше согласованного бюджета';}
  else if(status==='completed'||status==='awaiting'){
    if(promoIsPartialDates(p)&&p.confirmed_sales==null){level='attention';reason='Нужны подтверждённые продажи за неполный период';}
    else if(promoIsPartialDates(p)&&p.baseline_method!=='manual'){level='attention';reason='Для неполного периода нужна точная база сравнения';}
    else if(!report){level='bad';reason='Нет итогового отчёта';}
    else if(photos.missing.length){level='bad';reason='Не хватает обязательных фотографий';}
    else if(plan<=0){level='attention';reason='Не задан план продаж';}
    else if(completion<70){level='bad';reason='Выполнено менее 70% плана';}
    else if(additional<=0){level='bad';reason='Нет роста относительно выбранной базы';}
    else if(completion<100){level='attention';reason='План выполнен не полностью';}
    else{level='good';reason='План выполнен, бюджет не превышен';}
  }else if(status==='active'){
    const a=new Date(p.start_date+'T12:00:00'),z=new Date(p.end_date+'T12:00:00'),n=new Date(TODAY+'T12:00:00');
    const elapsed=Math.max(0,Math.min(1,(n-a)/Math.max(1,z-a))),pace=plan>0?completion/100:0;
    if(plan>0&&elapsed>.25&&pace+0.15<elapsed){level='attention';reason='Продажи отстают от темпа акции';}
    else{level='good';reason='Акция идёт без критических отклонений';}
  }
  return{sales,base,additional,plan,completion,spend,reserved,photos,level,reason,costPerAdditional:additional>0?spend/additional:null};
}
function promoIssueCount(){return allPromotions.filter(p=>promoIsBoss()||p.manager_name===currentProfile?.name).filter(p=>['bad','attention'].includes(promoMetric(p).level)||promoCanSubmitManager(p)||promoCanFirstApprove(p)||promoCanFinalApprove(p)||promoCanAcceptWork(p)).length;}
function updatePromotionsAlertDot(){const e=document.getElementById('promotions-alert-dot');if(!e)return;const n=promoIssueCount();e.textContent=n?(n>99?'99+':String(n)):'';e.style.display=n?'inline-flex':'none';e.style.width='auto';e.style.minWidth='18px';e.style.height='18px';e.style.padding='0 5px';e.style.alignItems='center';e.style.justifyContent='center';e.style.color='#fff';e.style.fontSize='10px';e.style.fontWeight='700';}
function promotionVipLinkBlock(clientName){
  const rows=allPromotions.filter(p=>nameLooseMatch(p.client_name,clientName)&&['active','planned','awaiting'].includes(promoActualStatus(p)));
  if(!rows.length)return'';
  return '<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:9px"><button onclick="event.stopPropagation();openPromotionsForClient(\''+escAttr(clientName)+'\')" style="border:none;background:var(--ab);color:var(--at);border-radius:8px;padding:7px 10px;cursor:pointer;font-size:12px">🎯 Активные акции: '+rows.length+' — открыть отдельный раздел</button></div>';
}
function openPromotionsForClient(name){goPage('promotions','Акции');const q=document.getElementById('promo-search');if(q){q.value=name;renderPromotions();}}
function promoStageLabel(s){return PROMO_STAGE_LABELS[s]||s||'—';}
function promoScopeLabel(p){const f=promoFilters(p),x=[];if(f.categories.length)x.push('группы: '+f.categories.join(', '));if(f.subgroups.length)x.push('подгруппы: '+f.subgroups.join(', '));if(f.skus.length)x.push('SKU: '+f.skus.join(', '));return x.join(' · ')||'все товары клиента';}
function promoBaselineLabel(p){return promoUsesPreviousYear(p)?'аналогичный период прошлого года':p.baseline_method==='manual'?'задана руководителем':'предыдущий такой же период';}

function renderPromotions(){
  const promo360=window.RESANTA_PROMOTIONS360_V1;
  if(promo360?.render && !promo360.showLegacy && promo360.enabled!==false)return promo360.render();
  const boss=promoIsBoss(),budgetBtn=document.getElementById('promo-budget-btn');if(budgetBtn)budgetBtn.style.display=window.RESANTA_PROMOTIONS_CONTROL_CENTER_V236203?'none':(boss?'inline-flex':'none');
  const createBtn=document.getElementById('promo-create-btn');if(createBtn)createBtn.style.display=boss?'none':'inline-flex';
  const mgrSel=document.getElementById('promo-manager-filter');if(mgrSel&&mgrSel.options.length<=1){[...new Set(allPromotions.map(p=>p.manager_name).filter(Boolean))].sort().forEach(n=>mgrSel.insertAdjacentHTML('beforeend','<option value="'+escAttr(n)+'">'+esc(n)+'</option>'));}
  const fresh=document.getElementById('promo-sales-freshness');if(fresh)fresh.innerHTML=salesFreshnessBanner();
  let visible=dedupePromotionRows(allPromotions).filter(p=>boss||p.manager_name===currentProfile?.name);
  const allowedClientIds=new Set(allClients.filter(c=>boss||c.manager_name===currentProfile?.name).map(c=>String(c.id)));
  const activeBudgets=allPromotionBudgets.filter(b=>b.period_start<=TODAY&&b.period_end>=TODAY&&(boss||allowedClientIds.has(String(b.client_id||''))));
  const sums=activeBudgets.map(promoBudgetSummary),totalBudget=sums.reduce((s,x)=>s+x.total,0),spent=sums.reduce((s,x)=>s+x.spent,0),reserved=sums.reduce((s,x)=>s+x.reserved,0),free=sums.reduce((s,x)=>s+x.free,0);
  const current=visible.filter(p=>['active','planned','awaiting'].includes(promoActualStatus(p))).length,pending=visible.filter(p=>['draft_manager','pending_df','pending_dfs','waiting_manager'].includes(promoActualStatus(p))).length,problem=visible.filter(p=>['bad','attention'].includes(promoMetric(p).level)).length;
  document.getElementById('promo-kpi').innerHTML='<div class="kpi"><div class="kpi-label">Активные / план</div><div class="kpi-value">'+current+'</div></div><div class="kpi" style="cursor:pointer" onclick="openPromoApprovalQueue(&quot;all&quot;)"><div class="kpi-label">Согласование / принятие</div><div class="kpi-value">'+pending+'</div><div class="kpi-sub">нажмите, чтобы увидеть кто ждёт</div></div><div class="kpi"><div class="kpi-label">Потрачено</div><div class="kpi-value">'+fmt(spent)+'</div><div class="kpi-sub">BYN</div></div><div class="kpi"><div class="kpi-label">Свободный бюджет</div><div class="kpi-value" style="color:'+(free<0?'var(--r)':'var(--g)')+'">'+fmt(free)+'</div><div class="kpi-sub">BYN</div></div><div class="kpi"><div class="kpi-label">Требуют внимания</div><div class="kpi-value" style="color:'+(problem?'var(--r)':'var(--g)')+'">'+problem+'</div></div>';
  const ctl=window.RESANTA_PROMOTIONS_CONTROL_CENTER_V236203;
  if(ctl?.enabled){
    const approval=document.getElementById('promo-approval-overview');if(approval)approval.style.display='none';
    const budgetEl=document.getElementById('promo-budget-overview');if(budgetEl){budgetEl.innerHTML='';budgetEl.style.display='none'}
    visible=visible.filter(p=>ctl.matches(p));
    visible=typeof ctl.sort==='function'?ctl.sort(visible):visible;
  }else{
    renderPromoApprovalOverview(visible);
    const budgetEl=document.getElementById('promo-budget-overview');
    budgetEl.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><div class="card-title" style="margin:0">💰 Бюджеты клиентов на текущую дату</div><div style="font-size:12px;color:var(--sub)">Доступно '+fmt(totalBudget)+' · потрачено '+fmt(spent)+' · зарезервировано '+fmt(reserved)+' · свободно '+fmt(free)+' BYN</div></div>'+(activeBudgets.length?'<div style="margin-top:10px">'+activeBudgets.slice(0,12).map(b=>{const x=promoBudgetSummary(b);return '<div style="display:grid;grid-template-columns:minmax(180px,1fr) repeat(4,100px) auto;gap:8px;align-items:center;border-top:1px solid var(--border);padding:8px 0;font-size:12px"><b>'+esc(b.client_name)+'</b><span>'+fmt(x.total)+' доступно</span><span>'+fmt(x.spent)+' расходы</span><span>'+fmt(x.reserved)+' резерв</span><span style="color:'+(x.free<0?'var(--r)':'var(--g)')+'">'+fmt(x.free)+' остаток</span><button onclick="openBudgetDetail(&quot;'+b.id+'&quot;)" style="border:none;background:none;cursor:pointer">Открыть</button></div>';}).join('')+'</div>':'<div style="font-size:12px;color:var(--sub);margin-top:8px">Бюджеты ещё не внесены.</div>');
    const sf=document.getElementById('promo-status-filter').value,mf=document.getElementById('promo-manager-filter').value,q=promoNorm(document.getElementById('promo-search').value);
    visible=visible.filter(p=>mf==='all'||p.manager_name===mf).filter(p=>!q||promoNorm(p.client_name+' '+p.title).includes(q));
    visible=visible.filter(p=>{const st=promoActualStatus(p),m=promoMetric(p);if(window.promoApprovalStageFilter!=='all'&&st!==window.promoApprovalStageFilter)return false;if(sf==='all')return true;if(sf==='active_now')return st==='active';if(sf==='pending')return ['draft_manager','pending_df','pending_dfs','waiting_manager'].includes(st);if(sf==='completed')return st==='completed';if(sf==='problem')return['bad','attention'].includes(m.level);return['active','planned','awaiting'].includes(st);});
    visible.sort((a,b)=>String(b.start_date||'').localeCompare(String(a.start_date||'')));
  }
  const list=document.getElementById('promo-list');if(!visible.length){list.innerHTML='<div class="card" style="text-align:center;color:var(--sub);padding:28px">По выбранному фильтру акций нет</div>';updatePromotionsAlertDot();return;}
  list.innerHTML=visible.map(p=>{const st=promoStatusMeta(p),m=promoMetric(p),level={good:['#E8F5E9','var(--g)'],attention:['var(--amb)','var(--am)'],bad:['var(--rb)','var(--r)'],neutral:['var(--bg)','var(--sub)']}[m.level],partial=promoIsPartialDates(p)&&p.confirmed_sales==null,b=promoBudgetRow(p),bs=b?promoClientBudgetSummary(p.client_id,null,p.client_name):null;return '<div class="promo-card"><div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><div style="min-width:0"><div style="font-size:16px;font-weight:700">'+esc(p.title)+'</div><div style="font-size:12px;color:var(--sub);margin-top:3px">'+esc(p.client_name)+' · 👤 '+esc(p.manager_name||'—')+' · '+p.start_date+' → '+p.end_date+'</div><div style="font-size:11px;color:var(--sub);margin-top:4px">Товары: '+esc(promoScopeLabel(p))+'</div></div><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end"><span class="promo-badge" style="background:'+st.bg+';color:'+st.color+'">'+st.label+'</span><span class="promo-badge" style="background:'+level[0]+';color:'+level[1]+'">'+esc(m.reason)+'</span></div></div><div class="promo-grid" style="margin-top:12px"><div class="promo-stat"><div class="promo-stat-label">Продажи</div><div class="promo-stat-value">'+fmt(m.sales)+' BYN</div><div style="font-size:10px;color:var(--sub)">'+(p.confirmed_sales!=null?'подтверждены руководителем':'из 1С')+'</div></div><div class="promo-stat"><div class="promo-stat-label">План</div><div class="promo-stat-value">'+fmt(m.plan)+' BYN</div><div class="promo-progress"><span style="width:'+Math.min(100,Math.max(0,m.completion))+'%"></span></div></div><div class="promo-stat"><div class="promo-stat-label">Продажи аналогичного периода прошлого года</div><div class="promo-stat-value">'+promoFullAmount(m.base)+' BYN</div><div style="font-size:11px;font-weight:700;color:'+(m.additional>=0?'var(--g)':'var(--r)')+';margin-top:4px">Изменение к прошлому году: '+(m.additional>=0?'+':'')+promoFullAmount(m.additional)+' BYN</div><div style="font-size:10px;color:var(--sub);line-height:1.35;margin-top:4px">'+esc(promoBaselineExplanation(p,m))+'</div></div><div class="promo-stat"><div class="promo-stat-label">Бюджет акции</div><div class="promo-stat-value">'+fmt(m.spend)+' / '+fmt(m.reserved)+'</div><div style="font-size:10px;color:var(--sub)">потрачено / согласовано'+(bs?' · у клиента свободно '+fmt(bs.free):'')+'</div></div></div>'+(partial?'<div class="promo-warning" style="margin-top:9px">⚠️ Отчёт 1С хранится помесячно. Период акции неполный, поэтому сумма предварительная; руководитель может внести подтверждённые продажи.</div>':'')+'<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:10px"><div style="font-size:11px;color:var(--sub)">Фото: '+m.photos.have+' из '+m.photos.total+(!window.RESANTA_PROMOTIONS_CONTROL_CENTER_V236203&&m.costPerAdditional!=null?' · затраты на 1 BYN доп. оборота: '+m.costPerAdditional.toFixed(2)+' BYN':'')+'</div><button onclick="openPromotionDetail(&quot;'+p.id+'&quot;)" class="btn-secondary" style="padding:6px 11px">Открыть</button></div></div>';}).join('');updatePromotionsAlertDot();
}
function promotionClientRows(){return allClients.filter(c=>promoIsBoss()||c.manager_name===currentProfile?.name).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),'ru'));}
function fillPromotionClientSelect(id,selected,query){const sel=document.getElementById(id);if(!sel)return;const q=promoNorm(query||''),rows=promotionClientRows().filter(c=>!q||promoNorm((c.name||'')+' '+(c.code_1c||'')+' '+(c.region||'')).includes(q));sel.innerHTML='<option value="">Выберите клиента</option>'+rows.map(c=>'<option value="'+c.id+'" '+(String(c.id)===String(selected)?'selected':'')+'>'+esc(c.name)+(c.manager_name?' · '+esc(c.manager_name):'')+'</option>').join('');if(selected&&!rows.some(c=>String(c.id)===String(selected))){const c=allClients.find(x=>String(x.id)===String(selected));if(c)sel.insertAdjacentHTML('beforeend','<option value="'+c.id+'" selected>'+esc(c.name)+'</option>');}}
function filterPromotionClientSelect(searchId,selectId){const q=document.getElementById(searchId)?.value||'',selected=document.getElementById(selectId)?.value||'';fillPromotionClientSelect(selectId,selected,q);}
function promotionClientChanged(){const c=allClients.find(x=>String(x.id)===String(document.getElementById('promotion-client').value));document.getElementById('promotion-manager').value=c?.manager_name||currentProfile?.name||'';fillPromotionBudgetOptions(c?.id,null);promotionBudgetChanged();}
function fillPromotionBudgetOptions(clientId,selected){const sel=document.getElementById('promotion-budget-id');if(!sel)return;const rows=allPromotionBudgets.filter(b=>String(b.client_id)===String(clientId)).sort((a,b)=>String(b.period_start).localeCompare(String(a.period_start)));sel.innerHTML='<option value="">Не выбран</option>'+rows.map(b=>{const x=promoBudgetSummary(b);return '<option value="'+b.id+'" '+(String(b.id)===String(selected)?'selected':'')+'>'+b.period_start+' — '+b.period_end+' · свободно '+fmt(x.free)+' BYN</option>';}).join('');promotionBudgetChanged();}
function promotionBudgetChanged(){const el=document.getElementById('promotion-budget-available'),id=document.getElementById('promotion-budget-id')?.value,b=allPromotionBudgets.find(x=>String(x.id)===String(id));if(!el)return;if(!b){el.textContent='';return;}const x=promoBudgetSummary(b);el.innerHTML='Доступно: <b>'+fmt(x.total)+'</b> · расходы: '+fmt(x.spent)+' · резерв: '+fmt(x.reserved)+' · свободно: <b style="color:'+(x.free<0?'var(--r)':'var(--g)')+'">'+fmt(x.free)+' BYN</b>';}
function togglePromotionBaselineManual(){document.getElementById('promotion-baseline-manual-wrap').style.display=document.getElementById('promotion-baseline-method').value==='manual'?'block':'none';}
function openPromotionEditor(id){
  const p=id?allPromotions.find(x=>String(x.id)===String(id)):null;
  if(!p&&promoIsBoss()&&!promoIsDF()){alert('Новую акцию может создать назначенный менеджер или ДФ Кирилл Сидарович. Финальное согласование выполняет Александр Паюшин.');return;}
  if(p&&!promoCanEditTerms(p)){alert('Условия акции сейчас нельзя изменить на этом этапе согласования.');return;}
  const boss=promoIsBoss();document.getElementById('promotion-edit-title').textContent=p?'Изменить акцию':'Новая акция';document.getElementById('promotion-id').value=p?.id||'';document.getElementById('promotion-client-search').value=p?.client_name||'';fillPromotionClientSelect('promotion-client',p?.client_id||'',p?.client_name||'');
  document.getElementById('promotion-client').disabled=!!p&&!boss;document.getElementById('promotion-client-search').disabled=!!p&&!boss;document.getElementById('promotion-manager').value=p?.manager_name||currentProfile?.name||'';document.getElementById('promotion-title').value=p?.title||'';document.getElementById('promotion-goal').value=p?.goal||'';document.getElementById('promotion-mechanics').value=p?.mechanics||'';const defaultPeriod=promoNextMonthRange();document.getElementById('promotion-start').value=p?.start_date||defaultPeriod.start;document.getElementById('promotion-end').value=p?.end_date||defaultPeriod.end;document.getElementById('promotion-plan').value=p?.sales_plan||'';
  const f=promoFilters(p||{});document.getElementById('promotion-categories').value=f.categories.join('\n');document.getElementById('promotion-subgroups').value=f.subgroups.join('\n');document.getElementById('promotion-skus').value=f.skus.join('\n');document.getElementById('promotion-baseline-method').value='previous_year';document.getElementById('promotion-baseline-manual').value=p?.baseline_manual??'';document.getElementById('promotion-budget-request').value=p?.requested_budget||p?.budget_reserved||'';document.getElementById('promotion-budget-request-label').textContent=boss?'Бюджет к согласованию, BYN':'Запрашиваемый бюджет, BYN';
  document.getElementById('promotion-budget-link-wrap').style.display=boss?'block':'none';document.getElementById('promotion-status-wrap').style.display='none';fillPromotionBudgetOptions(p?.client_id||'',p?.budget_id||'');
  const req=promoRequiredStages(p||{required_photo_stages:['before','start','during','after']});document.querySelectorAll('.promotion-photo-stage').forEach(x=>x.checked=req.includes(x.value));togglePromotionBaselineManual();document.getElementById('modal-promotion-edit').classList.add('open');
}
let promotionSaveBusy=false;
async function savePromotion(){
  if(promotionSaveBusy)return;
  const id=document.getElementById('promotion-id').value;
  const clientId=document.getElementById('promotion-client').value;
  const c=allClients.find(x=>String(x.id)===String(clientId));
  if(!c){alert('Выберите клиента');return;}

  const title=document.getElementById('promotion-title').value.trim();
  const startDate=document.getElementById('promotion-start').value;
  const endDate=document.getElementById('promotion-end').value;
  if(!title||!startDate||!endDate){alert('Заполните название и период');return;}
  if(endDate<startDate){alert('Дата окончания раньше даты начала');return;}

  const boss=promoIsBoss();
  const amount=promoNum(document.getElementById('promotion-budget-request').value);
  const old=id?allPromotions.find(x=>String(x.id)===String(id)):null;
  const dfCreates=!old&&promoIsDF();
  if(!old&&boss&&!dfCreates){alert('Создать новую акцию может назначенный менеджер или ДФ Кирилл Сидарович.');return;}
  if(old&&!promoCanEditTerms(old)){alert('Условия акции уже переданы на следующий этап и недоступны для изменения.');return;}

  const resubmit=!boss&&['rejected','draft_manager'].includes(old?.status);
  const submitNow=!boss&&(!old||resubmit);
  const row={
    client_id:c.id,
    client_name:c.name,
    manager_name:c.manager_name||old?.manager_name||currentProfile?.name||null,
    title,
    goal:document.getElementById('promotion-goal').value.trim()||null,
    mechanics:document.getElementById('promotion-mechanics').value.trim()||null,
    start_date:startDate,
    end_date:endDate,
    sales_plan:promoNum(document.getElementById('promotion-plan').value),
    product_filters:{
      categories:promoSplit(document.getElementById('promotion-categories').value),
      subgroups:promoSplit(document.getElementById('promotion-subgroups').value),
      skus:promoSplit(document.getElementById('promotion-skus').value)
    },
    baseline_method:'previous_year',
    baseline_manual:null,
    required_photo_stages:[...document.querySelectorAll('.promotion-photo-stage:checked')].map(x=>x.value),
    requested_budget:amount,
    budget_id:boss?(document.getElementById('promotion-budget-id').value||null):(old?.budget_id||null),
    status:old?.status||(dfCreates?'pending_dfs':'pending_df'),
    created_by:old?.created_by||currentProfile?.name||null,
    manager_submitted_by:old?.manager_submitted_by||(dfCreates?('Создано ДФ: '+promoActorName()):null),
    manager_submitted_at:old?.manager_submitted_at||(dfCreates?new Date().toISOString():null)
  };

  const duplicate=allPromotions.find(x=>String(x.id)!==String(id||'')&&promotionDuplicateKey(x)===promotionDuplicateKey(row));
  if(duplicate){
    alert('Такая акция уже существует: тот же клиент, название, период и товары. Повторная карточка не будет создана.');
    return;
  }

  if(dfCreates){
    // ДФ создаёт акцию сам: этап менеджера и первое согласование считаются
    // пройденными самим ДФ. Акция сразу уходит ДФС Паюшину на финал.
    const now=new Date().toISOString();
    Object.assign(row,{
      status:'pending_dfs',
      manager_submitted_by:'Создано ДФ: '+promoActorName(),
      manager_submitted_at:now,
      budget_reserved:0,
      df_approved_by:promoActorName(),
      df_approved_at:now,
      df_comment:'Акция создана ДФ напрямую и передана на финальное согласование ДФС.',
      dfs_approved_by:null,dfs_approved_at:null,dfs_comment:null,
      approved_by:null,approved_at:null,
      manager_accepted_by:null,manager_accepted_at:null,
      rejected_by:null,rejected_at:null
    });
  }else if(submitNow){
    Object.assign(row,{
      status:'pending_df',
      manager_submitted_by:currentProfile?.name||row.manager_name,
      manager_submitted_at:new Date().toISOString(),
      budget_reserved:0,
      df_approved_by:null,df_approved_at:null,df_comment:null,
      dfs_approved_by:null,dfs_approved_at:null,dfs_comment:null,
      approved_by:null,approved_at:null,
      manager_accepted_by:null,manager_accepted_at:null,
      rejected_by:null,rejected_at:null
    });
  }else if(boss&&old&&['approved','in_work','completed'].includes(old.status)){
    row.budget_reserved=old.budget_reserved;
  }

  const btn=document.getElementById('promotion-save-btn');
  promotionSaveBusy=true;
  if(btn){btn.disabled=true;btn.textContent='Сохранение...';}
  try{
    if(id){
      const {error}=await db.from('promotions').update(row).eq('id',id);
      if(error){
        if(error.code==='23505'||String(error.message||'').includes('promotions_no_exact_duplicates_idx'))alert('Такая акция уже существует. Дубликат не сохранён.');
        else alert('Ошибка: '+error.message);
        return;
      }
      allPromotions=allPromotions.map(x=>String(x.id)===String(id)?{...x,...row}:x);
    }else{
      const {data,error}=await db.from('promotions').insert(row).select().single();
      if(error){
        if(error.code==='23505'||String(error.message||'').includes('promotions_no_exact_duplicates_idx'))alert('Такая акция уже существует. Дубликат не создан.');
        else alert('Ошибка: '+error.message);
        return;
      }
      if(data)allPromotions.unshift(data);
    }
    allPromotions=dedupePromotionRows(allPromotions);
    closeModal('modal-promotion-edit');
    renderPromotions();
    if(document.getElementById('page-vip').classList.contains('active'))renderVip();
  }finally{
    promotionSaveBusy=false;
    if(btn){btn.disabled=false;btn.textContent='Сохранить';}
  }
}
function renderPromotionBudgetHistory(id){const el=document.getElementById('promotion-budget-history');if(!el)return;const moves=allPromotionBudgetMovements.filter(x=>String(x.budget_id)===String(id)).sort((a,b)=>String(b.occurred_on||b.created_at||'').localeCompare(String(a.occurred_on||a.created_at||''))).slice(0,8),aud=allPromotionBudgetAudit.filter(x=>String(x.budget_id)===String(id)).sort((a,b)=>String(b.changed_at||'').localeCompare(String(a.changed_at||''))).slice(0,3);if(!id||(!moves.length&&!aud.length)){el.style.display='none';el.innerHTML='';return;}el.style.display='block';el.innerHTML='<div style="font-size:12px;font-weight:700;margin-bottom:6px">Последние операции</div>'+moves.map(x=>'<div style="font-size:11px;border-top:1px solid var(--border);padding:6px 0">'+(x.occurred_on||'')+' · '+budgetMovementLabel(x.movement_type)+' · <b>'+(x.movement_type==='expense'?'-':x.movement_type==='adjustment'&&promoNum(x.amount)<0?'':'+')+fmt(x.amount)+' BYN</b> · '+esc(x.description||'—')+'</div>').join('')+(aud.length?'<div style="font-size:11px;color:var(--sub);margin-top:6px">Изменения стартового остатка: '+aud.length+'</div>':'');}
function openPromotionBudget(id){if(!promoIsBoss())return;const b=id?allPromotionBudgets.find(x=>String(x.id)===String(id)):null;document.getElementById('promotion-budget-title').textContent=b?'Изменить фактический бюджет':'Внести фактический бюджет';document.getElementById('promotion-budget-edit-id').value=b?.id||'';document.getElementById('promotion-budget-client-search').value=b?.client_name||'';fillPromotionClientSelect('promotion-budget-client',b?.client_id||'',b?.client_name||'');document.getElementById('promotion-budget-client').disabled=!!b;document.getElementById('promotion-budget-client-search').disabled=!!b;document.getElementById('promotion-budget-start').value=b?.period_start||TODAY.slice(0,4)+'-01-01';document.getElementById('promotion-budget-end').value=b?.period_end||TODAY.slice(0,4)+'-12-31';document.getElementById('promotion-budget-total').value=promoBudgetOpening(b||{})||'';document.getElementById('promotion-budget-as-of').value=b?.balance_as_of||TODAY;document.getElementById('promotion-budget-note').value=b?.note||'';renderPromotionBudgetHistory(b?.id||'');document.getElementById('modal-promotion-budget').classList.add('open');}
async function savePromotionBudget(){if(!promoIsBoss())return;const id=document.getElementById('promotion-budget-edit-id').value,c=allClients.find(x=>String(x.id)===String(document.getElementById('promotion-budget-client').value));if(!c){alert('Выберите клиента');return;}const ps=document.getElementById('promotion-budget-start').value,pe=document.getElementById('promotion-budget-end').value;if(!ps||!pe||pe<ps){alert('Проверьте период бюджета');return;}const total=promoNum(document.getElementById('promotion-budget-total').value),row={client_id:c.id,client_name:c.name,manager_name:c.manager_name||null,period_start:ps,period_end:pe,opening_balance:total,budget_total:total,balance_as_of:document.getElementById('promotion-budget-as-of').value||TODAY,vat_rate:20,note:document.getElementById('promotion-budget-note').value.trim()||null,updated_by:currentProfile?.name||null};if(id){const {error}=await db.from('promotion_budgets').update(row).eq('id',id);if(error){alert(error.message);return;}allPromotionBudgets=allPromotionBudgets.map(x=>String(x.id)===String(id)?{...x,...row}:x);}else{row.created_by=currentProfile?.name||null;const {data,error}=await db.from('promotion_budgets').insert(row).select().single();if(error){alert(error.message);return;}if(data)allPromotionBudgets.unshift(data);}try{const {data:audit}=await db.from('promotion_budget_audit').select('*').order('changed_at',{ascending:false}).limit(500);if(audit)allPromotionBudgetAudit=audit;}catch(e){}closeModal('modal-promotion-budget');renderPromotions();renderBudgetsPage();}
function budgetMovementLabel(t){return{accrual:'Начисление',expense:'Расход',adjustment:'Корректировка'}[t]||t;}
function toggleBudgetMovementFields(){const t=document.getElementById('budget-movement-type').value;document.getElementById('budget-movement-accrual-fields').style.display=t==='accrual'?'block':'none';document.getElementById('budget-movement-amount-wrap').style.display=t==='accrual'?'none':'block';document.getElementById('budget-movement-promotion-wrap').style.display=t==='expense'?'block':'none';document.getElementById('budget-movement-title').textContent=t==='accrual'?'Начислить бюджет':t==='expense'?'Добавить расход':'Корректировка бюджета';recalcBudgetMovement();}
function recalcBudgetMovement(){const t=promoNum(document.getElementById('budget-movement-turnover')?.value),pct=promoNum(document.getElementById('budget-movement-percent')?.value),calc=t*pct/100*1.20,el=document.getElementById('budget-movement-calc');if(el)el.innerHTML='Начисление: <b>'+fmt(calc)+' BYN</b> = '+fmt(t)+' × '+pct+'% × 1,20 (НДС 20%)';return calc;}
function openBudgetMovement(budgetId,type){if(!promoIsBoss())return;const b=allPromotionBudgets.find(x=>String(x.id)===String(budgetId));if(!b)return;document.getElementById('budget-movement-budget-id').value=b.id;document.getElementById('budget-movement-type').value=type||'accrual';document.getElementById('budget-movement-date').value=TODAY;document.getElementById('budget-movement-period-start').value='';document.getElementById('budget-movement-period-end').value='';document.getElementById('budget-movement-turnover').value='';document.getElementById('budget-movement-percent').value=b.budget_percent||'';document.getElementById('budget-movement-amount').value='';document.getElementById('budget-movement-description').value='';const promos=allPromotions.filter(p=>String(p.budget_id)===String(b.id)&&!['rejected'].includes(p.status));document.getElementById('budget-movement-promotion').innerHTML='<option value="">Без привязки к акции</option>'+promos.map(p=>'<option value="'+p.id+'">'+esc(p.title)+' · '+p.start_date+' — '+p.end_date+'</option>').join('');toggleBudgetMovementFields();document.getElementById('modal-budget-movement').classList.add('open');}
async function refreshPromotionSpend(promotionId){if(!promotionId)return;const total=allPromotionBudgetMovements.filter(x=>x.movement_type==='expense'&&String(x.promotion_id||'')===String(promotionId)).reduce((s,x)=>s+promoNum(x.amount),0);const {error}=await db.from('promotions').update({actual_spend:total}).eq('id',promotionId);if(!error)allPromotions=allPromotions.map(p=>String(p.id)===String(promotionId)?{...p,actual_spend:total}:p);}
async function saveBudgetMovement(){if(!promoIsBoss())return;const budgetId=document.getElementById('budget-movement-budget-id').value,b=allPromotionBudgets.find(x=>String(x.id)===String(budgetId));if(!b)return;const type=document.getElementById('budget-movement-type').value,description=document.getElementById('budget-movement-description').value.trim();let amount=type==='accrual'?recalcBudgetMovement():promoNum(document.getElementById('budget-movement-amount').value);if(type!=='adjustment'&&amount<=0){alert('Укажите сумму больше нуля');return;}if(type==='adjustment'&&!amount){alert('Укажите сумму корректировки. Для уменьшения используйте минус.');return;}if((type==='expense'||type==='adjustment')&&!description){alert('Обязательно укажите, за что расход или причина корректировки');return;}const ps=document.getElementById('budget-movement-period-start').value,pe=document.getElementById('budget-movement-period-end').value;if(type==='accrual'&&(!ps||!pe||pe<ps)){alert('Проверьте период отгрузок');return;}const row={budget_id:b.id,client_id:b.client_id,manager_name:b.manager_name||promoClient({client_id:b.client_id,client_name:b.client_name})?.manager_name||null,movement_type:type,amount,occurred_on:document.getElementById('budget-movement-date').value||TODAY,period_start:type==='accrual'?ps:null,period_end:type==='accrual'?pe:null,turnover_base:type==='accrual'?promoNum(document.getElementById('budget-movement-turnover').value):null,budget_percent:type==='accrual'?promoNum(document.getElementById('budget-movement-percent').value):null,vat_rate:type==='accrual'?20:null,description:description||('Начисление бюджета за '+ps+' — '+pe),promotion_id:type==='expense'?(document.getElementById('budget-movement-promotion').value||null):null,created_by:currentProfile?.name||null};const {data,error}=await db.from('promotion_budget_movements').insert(row).select().single();if(error){alert(error.message);return;}if(data)allPromotionBudgetMovements.unshift(data);if(type==='accrual'){const upd={turnover_base:row.turnover_base,budget_percent:row.budget_percent,vat_rate:20,calculated_budget:amount,updated_by:currentProfile?.name||null};await db.from('promotion_budgets').update(upd).eq('id',b.id);allPromotionBudgets=allPromotionBudgets.map(x=>String(x.id)===String(b.id)?{...x,...upd}:x);}if(row.promotion_id)await refreshPromotionSpend(row.promotion_id);closeModal('modal-budget-movement');openBudgetDetail(b.id);renderPromotions();renderBudgetsPage();}
async function deleteBudgetMovement(id){if(!promoIsBoss()||!confirm('Удалить эту операцию бюджета?'))return;const m=allPromotionBudgetMovements.find(x=>String(x.id)===String(id));if(!m)return;const {error}=await db.from('promotion_budget_movements').delete().eq('id',id);if(error){alert(error.message);return;}allPromotionBudgetMovements=allPromotionBudgetMovements.filter(x=>String(x.id)!==String(id));if(m.promotion_id)await refreshPromotionSpend(m.promotion_id);openBudgetDetail(m.budget_id);renderPromotions();renderBudgetsPage();}
function budgetMovementHtml(m,boss){const sign=m.movement_type==='expense'?'-':m.movement_type==='adjustment'&&promoNum(m.amount)<0?'':'+';const p=allPromotions.find(x=>String(x.id)===String(m.promotion_id));return '<div style="display:grid;grid-template-columns:90px 110px 110px minmax(180px,1fr) auto;gap:8px;align-items:start;border-top:1px solid var(--border);padding:8px 0;font-size:12px"><span>'+esc(m.occurred_on||'—')+'</span><b>'+budgetMovementLabel(m.movement_type)+'</b><span style="color:'+(m.movement_type==='expense'||promoNum(m.amount)<0?'var(--r)':'var(--g)')+'">'+sign+fmt(m.amount)+' BYN</span><span>'+esc(m.description||'—')+(p?'<div style="font-size:10px;color:var(--sub)">Акция: '+esc(p.title)+'</div>':'')+(m.movement_type==='accrual'?'<div style="font-size:10px;color:var(--sub)">'+fmt(m.turnover_base)+' × '+promoNum(m.budget_percent)+'% × 1,20</div>':'')+'</span>'+(boss?'<button onclick="deleteBudgetMovement(&quot;'+m.id+'&quot;)" style="border:none;background:none;color:var(--r);cursor:pointer">🗑</button>':'')+'</div>';}
function openBudgetDetail(id){const b=allPromotionBudgets.find(x=>String(x.id)===String(id));if(!b)return;const x=promoBudgetSummary(b),boss=promoIsBoss(),moves=x.movements.slice().sort((a,b)=>String(b.occurred_on||b.created_at||'').localeCompare(String(a.occurred_on||a.created_at||'')));document.getElementById('budget-detail-title').textContent=b.client_name;document.getElementById('budget-detail-body').innerHTML='<div style="font-size:12px;color:var(--sub)">Ответственный: '+esc(b.manager_name||promoClient({client_id:b.client_id,client_name:b.client_name})?.manager_name||'—')+' · период '+b.period_start+' — '+b.period_end+' · стартовый остаток на '+esc(b.balance_as_of||'—')+'</div><div class="budget-metrics"><div class="budget-metric"><div class="budget-metric-label">Стартовый остаток</div><div class="budget-metric-value">'+fmt(x.opening)+' BYN</div></div><div class="budget-metric"><div class="budget-metric-label">Начислено</div><div class="budget-metric-value">+'+fmt(x.accrued+x.adjustments)+' BYN</div></div><div class="budget-metric"><div class="budget-metric-label">Потрачено / резерв</div><div class="budget-metric-value">'+fmt(x.spent)+' / '+fmt(x.reserved)+'</div></div><div class="budget-metric"><div class="budget-metric-label">Свободный остаток</div><div class="budget-metric-value" style="color:'+(x.free<0?'var(--r)':'var(--g)')+'">'+fmt(x.free)+' BYN</div></div></div>'+(boss?'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="btn-primary" onclick="closeModal(&quot;modal-budget-detail&quot;);openBudgetMovement(&quot;'+b.id+'&quot;,&quot;accrual&quot;)">+ Начисление</button><button class="btn-secondary" onclick="closeModal(&quot;modal-budget-detail&quot;);openBudgetMovement(&quot;'+b.id+'&quot;,&quot;expense&quot;)">− Расход</button><button class="btn-secondary" onclick="closeModal(&quot;modal-budget-detail&quot;);openBudgetMovement(&quot;'+b.id+'&quot;,&quot;adjustment&quot;)">± Корректировка</button><button class="btn-secondary" onclick="closeModal(&quot;modal-budget-detail&quot;);openPromotionBudget(&quot;'+b.id+'&quot;)">✏️ Стартовый остаток</button></div>':'')+'<div class="card" style="padding:12px;margin-top:12px"><div class="card-title">Детализация операций</div>'+(moves.length?moves.map(m=>budgetMovementHtml(m,boss)).join(''):'<div style="font-size:12px;color:var(--sub)">Операций после переноса фактического остатка пока нет.</div>')+'</div>';document.getElementById('modal-budget-detail').classList.add('open');}
function renderBudgetsPage(){const boss=promoIsBoss(),btn=document.getElementById('budgets-create-btn');if(btn)btn.style.display=boss?'inline-flex':'none';const myClientIds=new Set(allClients.filter(c=>boss||c.manager_name===currentProfile?.name).map(c=>String(c.id))),q=promoNorm(document.getElementById('budgets-search')?.value||''),mf=document.getElementById('budgets-manager-filter');if(mf){mf.style.display=boss?'inline-block':'none';if(boss&&mf.options.length<=1){[...new Set(allPromotionBudgets.map(b=>b.manager_name||promoClient({client_id:b.client_id,client_name:b.client_name})?.manager_name).filter(Boolean))].sort().forEach(n=>mf.insertAdjacentHTML('beforeend','<option value="'+escAttr(n)+'">'+esc(n)+'</option>'));}}const managerFilter=mf?.value||'all';let rows=allPromotionBudgets.filter(b=>myClientIds.has(String(b.client_id||''))).filter(b=>{const mn=b.manager_name||promoClient({client_id:b.client_id,client_name:b.client_name})?.manager_name||'';return(managerFilter==='all'||mn===managerFilter)&&(!q||promoNorm(b.client_name+' '+mn).includes(q));});const sums=rows.map(promoBudgetSummary),total=sums.reduce((s,x)=>s+x.total,0),spent=sums.reduce((s,x)=>s+x.spent,0),reserved=sums.reduce((s,x)=>s+x.reserved,0),free=sums.reduce((s,x)=>s+x.free,0);document.getElementById('budgets-kpi').innerHTML='<div class="kpi"><div class="kpi-label">Клиентов с бюджетом</div><div class="kpi-value">'+rows.length+'</div></div><div class="kpi"><div class="kpi-label">Доступный бюджет</div><div class="kpi-value">'+fmt(total)+'</div><div class="kpi-sub">BYN</div></div><div class="kpi"><div class="kpi-label">Потрачено</div><div class="kpi-value">'+fmt(spent)+'</div></div><div class="kpi"><div class="kpi-label">Зарезервировано</div><div class="kpi-value">'+fmt(reserved)+'</div></div><div class="kpi"><div class="kpi-label">Свободно</div><div class="kpi-value" style="color:'+(free<0?'var(--r)':'var(--g)')+'">'+fmt(free)+'</div></div>';const groups={};rows.forEach(b=>{const mn=b.manager_name||promoClient({client_id:b.client_id,client_name:b.client_name})?.manager_name||'Не назначен';(groups[mn]=groups[mn]||[]).push(b);});const names=Object.keys(groups).sort();document.getElementById('budgets-list').innerHTML=names.length?names.map(mn=>{const list=groups[mn],gs=list.map(promoBudgetSummary),gf=gs.reduce((s,x)=>s+x.free,0);return '<div class="card" style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;align-items:center"><div class="card-title" style="margin:0">👤 '+esc(mn)+' · '+list.length+' клиент(ов)</div><b style="color:'+(gf<0?'var(--r)':'var(--g)')+'">Свободно '+fmt(gf)+' BYN</b></div><div style="margin-top:8px">'+list.sort((a,b)=>String(a.client_name).localeCompare(String(b.client_name),'ru')).map(b=>{const x=promoBudgetSummary(b);return '<div class="budget-card" onclick="openBudgetDetail(&quot;'+b.id+'&quot;)" style="cursor:pointer"><div style="display:flex;justify-content:space-between;gap:8px"><b>'+esc(b.client_name)+'</b><span style="color:'+(x.free<0?'var(--r)':'var(--g)')+'">остаток '+fmt(x.free)+' BYN</span></div><div class="budget-metrics"><div class="budget-metric"><div class="budget-metric-label">Доступно</div><div class="budget-metric-value">'+fmt(x.total)+'</div></div><div class="budget-metric"><div class="budget-metric-label">Потрачено</div><div class="budget-metric-value">'+fmt(x.spent)+'</div></div><div class="budget-metric"><div class="budget-metric-label">Резерв</div><div class="budget-metric-value">'+fmt(x.reserved)+'</div></div><div class="budget-metric"><div class="budget-metric-label">Свободно</div><div class="budget-metric-value">'+fmt(x.free)+'</div></div></div></div>';}).join('')+'</div></div>';}).join(''):'<div class="card" style="text-align:center;color:var(--sub);padding:28px">Бюджеты пока не внесены</div>';}

async function promoSignedPhoto(path,id){try{const {data,error}=await db.storage.from('promotion-photos').createSignedUrl(path,3600);if(!error&&data?.signedUrl){const img=document.getElementById('promo-photo-img-'+id);if(img)img.src=data.signedUrl;}}catch(e){console.warn(e);}}
function promoPhotoCard(ph,boss){const status=ph.approved===true?'✅ принято':ph.approved===false?'❌ отклонено':'⏳ не проверено';setTimeout(()=>promoSignedPhoto(ph.storage_path,ph.id),0);return '<div class="promo-photo"><img id="promo-photo-img-'+ph.id+'" alt="Фото акции" onclick="openPromotionPhotoViewer227329(\''+ph.id+'\')" style="cursor:zoom-in" title="Открыть фотографию"><div class="promo-photo-body"><b>'+promoStageLabel(ph.stage)+'</b><br>'+esc(ph.manager_name||'—')+' · '+crmDateTime(ph.created_at)+(ph.comment?'<div style="margin-top:4px">'+esc(ph.comment)+'</div>':'')+'<div style="margin-top:5px">'+status+'</div>'+(ph.latitude&&ph.longitude?'<div style="color:var(--sub)">📍 '+Number(ph.latitude).toFixed(5)+', '+Number(ph.longitude).toFixed(5)+'</div>':'')+(boss?'<div style="display:flex;gap:4px;margin-top:6px"><button onclick="approvePromotionPhoto(\''+ph.id+'\',true)" style="font-size:10px">✅</button><button onclick="approvePromotionPhoto(\''+ph.id+'\',false)" style="font-size:10px">❌</button><button onclick="deletePromotionPhoto(\''+ph.id+'\')" style="font-size:10px">🗑</button></div>':'')+'</div></div>';}
function openPromotionDetail(id){const p=allPromotions.find(x=>String(x.id)===String(id));if(!p)return;promotionDetailId=p.id;const st=promoStatusMeta(p),m=promoMetric(p),b=promoBudgetRow(p),photos=promoPhotos(p),boss=promoIsBoss(),canExecute=promoCanExecute(p),canEdit=promoCanEditTerms(p);document.getElementById('promotion-detail-title').textContent=p.title;const partial=promoIsPartialDates(p)&&p.confirmed_sales==null;
  const promoId=escAttr(String(p.id||''));
  const decisionButton=(action,label,css='btn-primary')=>`<button class="${css}" onclick="quickPromotionDecision('${promoId}','${action}')">${label}</button>`;
  const approvalButtons=promoCanSubmitManager(p)
    ?decisionButton('submit_manager','📨 Подтвердить и отправить ДФ')
    :promoCanFirstApprove(p)
      ?decisionButton('approve_df','✅ Согласовать ДФ')+decisionButton('reject','Отклонить','btn-secondary')
      :promoCanFinalApprove(p)
        ?decisionButton('approve_dfs','✅ Финально согласовать ДФС')+decisionButton('reject','Отклонить','btn-secondary')
        :promoCanAcceptWork(p)
          ?decisionButton('accept','▶ Взять в работу')
          :'';
  document.getElementById('promotion-detail-body').innerHTML='<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><div style="font-size:16px;font-weight:700">'+esc(p.client_name)+'</div><div style="font-size:12px;color:var(--sub)">👤 '+esc(p.manager_name||'—')+' · '+p.start_date+' → '+p.end_date+'</div></div><span class="promo-badge" style="background:'+st.bg+';color:'+st.color+'">'+st.label+'</span></div>'
    +promoApprovalChainHtml(p)
    +'<div class="card" style="margin-top:12px;padding:12px"><div><b>Цель:</b> '+esc(p.goal||'—')+'</div><div style="margin-top:6px"><b>Механика:</b> '+esc(p.mechanics||'—')+'</div><div style="margin-top:6px"><b>Товары:</b> '+esc(promoScopeLabel(p))+'</div><div style="margin-top:6px"><b>База сравнения:</b> '+esc(promoBaselineLabel(p))+'</div></div>'
    +'<div class="promo-grid" style="margin-top:12px"><div class="promo-stat"><div class="promo-stat-label">Продажи</div><div class="promo-stat-value">'+fmt(m.sales)+' BYN</div></div><div class="promo-stat"><div class="promo-stat-label">План / выполнение</div><div class="promo-stat-value">'+fmt(m.plan)+' / '+Math.round(m.completion)+'%</div></div><div class="promo-stat"><div class="promo-stat-label">Продажи аналогичного периода прошлого года</div><div class="promo-stat-value">'+promoFullAmount(m.base)+' BYN</div><div style="font-size:11px;font-weight:700;color:'+(m.additional>=0?'var(--g)':'var(--r)')+';margin-top:4px">Изменение к прошлому году: '+(m.additional>=0?'+':'')+promoFullAmount(m.additional)+' BYN</div><div style="font-size:10px;color:var(--sub);line-height:1.35;margin-top:4px">'+esc(promoBaselineExplanation(p,m))+'</div></div><div class="promo-stat"><div class="promo-stat-label">Расход / согласованный бюджет</div><div class="promo-stat-value">'+fmt(m.spend)+' / '+fmt(m.reserved)+'</div></div></div>'
    +(partial?'<div class="promo-warning" style="margin-top:10px">⚠️ Продажи из 1С доступны помесячно. Для неполного месяца руководитель должен подтвердить точную сумму по акции.</div>':'')
    +'<div class="card" style="margin-top:12px;padding:12px"><div style="font-weight:700">Оценка: '+esc(m.reason)+'</div><div style="font-size:12px;color:var(--sub);margin-top:5px">'+esc(promoBaselineExplanation(p,m))+(m.costPerAdditional!=null?' · затраты на 1 BYN дополнительного оборота: '+m.costPerAdditional.toFixed(2)+' BYN':'')+'</div><div style="font-size:12px;color:var(--sub);margin-top:5px">Бюджет клиента: '+(b?'общий бюджет '+fmt(promoClientBudgetSummary(p.client_id,null,p.client_name).total)+' BYN · свободно '+fmt(promoClientBudgetSummary(p.client_id,null,p.client_name).free)+' BYN':'не привязан')+'</div></div>'
    +'<div class="card" style="margin-top:12px;padding:12px"><div style="display:flex;justify-content:space-between;align-items:center"><div class="card-title" style="margin:0">📷 Фотографии '+m.photos.have+' / '+m.photos.total+'</div>'+(canExecute?'<button class="btn-secondary" onclick="openPromotionPhoto(\''+p.id+'\')">+ Фото</button>':'')+'</div><div style="font-size:11px;color:var(--sub);margin-top:5px">Фотографии и отчёт доступны менеджеру только после финального согласования и нажатия «Взять в работу».</div><div class="promo-photo-grid" style="margin-top:10px">'+(photos.length?photos.map(ph=>promoPhotoCard(ph,boss)).join(''):'<div style="color:var(--sub);font-size:12px">Фотографий пока нет</div>')+'</div></div>'
    +'<div class="card" style="margin-top:12px;padding:12px"><div class="card-title">Итоговый отчёт</div><div style="font-size:12px;white-space:pre-wrap">'+esc(p.manager_report||'Не заполнен')+'</div>'+(p.boss_comment?'<div style="margin-top:8px;font-size:12px;color:var(--at)"><b>Комментарий руководителя:</b> '+esc(p.boss_comment)+'</div>':'')+'</div>'
    +'<div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px">'+(boss&&b?'<button class="btn-secondary" onclick="closeModal(\'modal-promotion-detail\');openBudgetMovement(\''+b.id+'\',\'expense\');setTimeout(()=>{const s=document.getElementById(\'budget-movement-promotion\');if(s)s.value=\''+p.id+'\';},0)">💸 Добавить расход</button>':'')+(canExecute?'<button class="btn-secondary" onclick="openPromotionResult(\''+p.id+'\')">📝 Итоговый отчёт</button>':'')+(canEdit?'<button class="btn-secondary" onclick="closeModal(\'modal-promotion-detail\');openPromotionEditor(\''+p.id+'\')">✏️ Изменить</button>':'')+approvalButtons+'</div>';
  document.getElementById('modal-promotion-detail').classList.add('open');
}
function openPromotionPhoto(id){const p=allPromotions.find(x=>String(x.id)===String(id));if(!p||!promoCanExecute(p)){alert('Сначала акция должна пройти оба согласования, затем менеджер должен взять её в работу.');return;}document.getElementById('promotion-photo-promotion-id').value=id;const g=document.getElementById('promotion-photo-file'),cam=document.getElementById('promotion-photo-camera'),sel=document.getElementById('promotion-photo-selected');if(g)g.value='';if(cam)cam.value='';if(sel)sel.textContent='Файл не выбран';document.getElementById('promotion-photo-comment').value='';document.getElementById('modal-promotion-photo').classList.add('open');}
function promoGetCoords(){return new Promise(resolve=>{if(!navigator.geolocation)return resolve({});navigator.geolocation.getCurrentPosition(p=>resolve({latitude:p.coords.latitude,longitude:p.coords.longitude}),()=>resolve({}),{enableHighAccuracy:true,timeout:8000,maximumAge:0});});}
async function savePromotionPhoto(){const id=document.getElementById('promotion-photo-promotion-id').value,p=allPromotions.find(x=>String(x.id)===String(id));if(!p||!promoCanExecute(p)){alert('Акция ещё не принята в работу.');return;}const gallery=document.getElementById('promotion-photo-file'),camera=document.getElementById('promotion-photo-camera');const file=gallery?.files?.[0]||camera?.files?.[0];if(!p||!file){alert('Сделайте фотографию или выберите её из галереи');return;}const btn=document.getElementById('promotion-photo-save');btn.disabled=true;btn.textContent='Загрузка...';try{const ext=(file.name.split('.').pop()||'jpg').toLowerCase(),path=p.id+'/'+Date.now()+'_'+Math.random().toString(36).slice(2)+'.'+ext,coords=await promoGetCoords();const {error:upErr}=await db.storage.from('promotion-photos').upload(path,file,{upsert:false,contentType:file.type||'image/jpeg'});if(upErr)throw upErr;const row={promotion_id:p.id,client_id:p.client_id,manager_name:currentProfile?.name||p.manager_name,stage:document.getElementById('promotion-photo-stage').value,storage_path:path,comment:document.getElementById('promotion-photo-comment').value.trim()||null,...coords};const {data,error}=await db.from('promotion_photos').insert(row).select().single();if(error)throw error;if(data)allPromotionPhotos.unshift(data);closeModal('modal-promotion-photo');openPromotionDetail(p.id);renderPromotions();}catch(e){alert('Не удалось загрузить фото: '+e.message);}finally{btn.disabled=false;btn.textContent='Загрузить';}}
async function approvePromotionPhoto(id,ok){if(!promoIsBoss())return;const reason=ok?null:(prompt('Почему фотография отклонена?')||'Нужно заменить фотографию');const upd={approved:ok,approved_by:currentProfile?.name||null,approved_at:new Date().toISOString(),rejection_reason:reason};const {error}=await db.from('promotion_photos').update(upd).eq('id',id);if(error){alert(error.message);return;}allPromotionPhotos=allPromotionPhotos.map(x=>String(x.id)===String(id)?{...x,...upd}:x);openPromotionDetail(promotionDetailId);renderPromotions();}
async function deletePromotionPhoto(id){if(!promoIsBoss()||!confirm('Удалить фотографию?'))return;const ph=allPromotionPhotos.find(x=>String(x.id)===String(id));if(ph)await db.storage.from('promotion-photos').remove([ph.storage_path]);await db.from('promotion_photos').delete().eq('id',id);allPromotionPhotos=allPromotionPhotos.filter(x=>String(x.id)!==String(id));openPromotionDetail(promotionDetailId);renderPromotions();}
function openPromotionResult(id){const p=allPromotions.find(x=>String(x.id)===String(id));if(!p||!promoCanExecute(p)){alert('Акция ещё не принята в работу.');return;}const boss=promoIsBoss();document.getElementById('promotion-result-id').value=p.id;document.getElementById('promotion-manager-report').value=p.manager_report||'';document.getElementById('promotion-confirmed-sales').value=p.confirmed_sales??'';document.getElementById('promotion-actual-spend').value=promoNum(p.actual_spend);document.getElementById('promotion-boss-comment').value=p.boss_comment||'';document.getElementById('promotion-confirmed-sales-wrap').style.display=boss?'block':'none';document.getElementById('promotion-actual-spend-wrap').style.display='block';document.getElementById('promotion-boss-comment-wrap').style.display=boss?'block':'none';document.getElementById('promotion-close-btn').style.display=promoIsDFS()?'inline-flex':'none';document.getElementById('modal-promotion-result').classList.add('open');}
async function savePromotionResult(closeIt){const id=document.getElementById('promotion-result-id').value,p=allPromotions.find(x=>String(x.id)===String(id));if(!p)return;const boss=promoIsBoss(),report=document.getElementById('promotion-manager-report').value.trim(),upd={manager_report:report||null};if(boss){const cs=document.getElementById('promotion-confirmed-sales').value;upd.confirmed_sales=cs===''?null:promoNum(cs);upd.boss_comment=document.getElementById('promotion-boss-comment').value.trim()||null;}if(closeIt){if(!promoIsDFS()){alert('Финально закрыть акцию может только ДФС Александр Паюшин.');return;}const ph=promoPhotoProgress({...p,...upd});if(!report){alert('Сначала заполните итоговый отчёт');return;}if(promoIsPartialDates(p)&&upd.confirmed_sales==null){alert('Период акции не совпадает с полным месяцем. Укажите подтверждённые продажи по акции.');return;}if(promoIsPartialDates(p)&&!promoUsesPreviousYear(p)){alert('Для этой исторической акции проверьте базу сравнения.');return;}if(ph.missing.length){alert('Нельзя закрыть акцию. Не хватает фотографий: '+ph.missing.map(promoStageLabel).join(', '));return;}upd.status='completed';upd.closed_by=currentProfile?.name||null;upd.closed_at=new Date().toISOString();}const {error}=await db.from('promotions').update(upd).eq('id',id);if(error){alert(error.message);return;}allPromotions=allPromotions.map(x=>String(x.id)===String(id)?{...x,...upd}:x);closeModal('modal-promotion-result');openPromotionDetail(id);renderPromotions();}
async function promoApprovalAudit(p,stage,action,comment){try{await db.from('promotion_approval_audit').insert({promotion_id:p.id,stage,action,actor:promoActorName()||null,comment:comment||null});}catch(e){console.warn('promotion approval audit',e);}}
async function quickPromotionDecision(id,action){
  const p=allPromotions.find(x=>String(x.id)===String(id));if(!p)return;const now=new Date().toISOString(),upd={};let stage='',comment='';
  if(action==='submit_manager'){
    if(!promoCanSubmitManager(p)){alert('Подтвердить заявку может только назначенный менеджер.');return;}
    Object.assign(upd,{status:'pending_df',manager_submitted_by:promoActorName(),manager_submitted_at:now,budget_reserved:0,df_approved_by:null,df_approved_at:null,df_comment:null,dfs_approved_by:null,dfs_approved_at:null,dfs_comment:null,approved_by:null,approved_at:null,rejected_by:null,rejected_at:null});stage='manager_submit';
  }else if(action==='approve_df'){
    if(!promoCanFirstApprove(p)){alert('Первый этап может согласовать только ДФ Сидарович.');return;}
    comment=prompt('Комментарий ДФ к согласованию (можно оставить пустым):')||'';Object.assign(upd,{status:'pending_dfs',df_approved_by:promoActorName(),df_approved_at:now,df_comment:comment||null,rejected_by:null,rejected_at:null});stage='df';
  }else if(action==='approve_dfs'){
    if(!promoCanFinalApprove(p)){alert('Финальное согласование может выполнить только ДФС Александр Паюшин после согласования ДФ.');return;}
    comment=prompt('Комментарий ДФС к финальному согласованию (можно оставить пустым):')||'';const amount=promoNum(p.requested_budget);if(p.budget_id){const b=allPromotionBudgets.find(x=>String(x.id)===String(p.budget_id));if(b){const free=promoBudgetSummary(b,p.id).free;if(amount>free&&!confirm('Финальное согласование превысит свободный бюджет клиента на '+fmt(amount-free)+' BYN. Продолжить?'))return;}}
    Object.assign(upd,{status:'approved',budget_reserved:amount,dfs_approved_by:promoActorName(),dfs_approved_at:now,dfs_comment:comment||null,approved_by:promoActorName(),approved_at:now,rejected_by:null,rejected_at:null,manager_accepted_by:null,manager_accepted_at:null});stage='dfs';
  }else if(action==='reject'){
    const allowed=promoCanFirstApprove(p)||promoCanFinalApprove(p);if(!allowed){alert('Отклонить заявку может только текущий согласующий.');return;}comment=prompt('Причина отклонения:')||'';if(!comment.trim()){alert('Укажите причину отклонения.');return;}Object.assign(upd,{status:'rejected',rejected_by:promoActorName(),rejected_at:now,boss_comment:comment,budget_reserved:0});stage=promoCanFirstApprove(p)?'df':'dfs';
  }else if(action==='accept'){
    if(!promoCanAcceptWork(p)){alert('Взять акцию в работу может только назначенный менеджер после финального согласования.');return;}Object.assign(upd,{status:'in_work',manager_accepted_by:promoActorName(),manager_accepted_at:now});stage='manager';
  }else{return;}
  const {error}=await db.from('promotions').update(upd).eq('id',id);if(error){alert(error.message);return;}await promoApprovalAudit(p,stage,action,comment);allPromotions=allPromotions.map(x=>String(x.id)===String(id)?{...x,...upd}:x);openPromotionDetail(id);renderPromotions();
}

// ===== АКЦИИ ПО ВИП-КЛИЕНТАМ (№8) =====
// Кто может вести акции клиента: руководитель — любые, менеджер — только своих.
function canManagePromo(clientName,matchedManager){
  if(currentProfile?.role==='boss')return true;
  return matchedManager && matchedManager===currentProfile?.name;
}
function promoStatus(p){
  if(p.result)return{label:'Завершена',color:'var(--g)',bg:'var(--gb)'};
  if((p.end_date||'')<TODAY)return{label:'Ждёт результата',color:'var(--r)',bg:'var(--rb)'};
  if((p.start_date||'')>TODAY)return{label:'Запланирована',color:'var(--at)',bg:'var(--ab)'};
  return{label:'Идёт',color:'var(--am)',bg:'var(--amb)'};
}
// Блок акций внутри карточки ВИП-клиента.
function vipPromoBlock(clientName,matchedManager){
  const canManage=canManagePromo(clientName,matchedManager);
  const promos=allVipPromotions.filter(p=>nameLooseMatch(p.client_name,clientName))
    .sort((a,b)=>(b.start_date||'').localeCompare(a.start_date||''));
  let html='<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px">'
    +'<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">'
    +'<div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase">🎯 Акции</div>'
    +(canManage?'<button onclick="event.stopPropagation();openVipPromo(\''+escAttr(clientName)+'\',\''+escAttr(matchedManager||'')+'\')" style="font-size:12px;padding:3px 10px;border:1px solid var(--a);color:var(--a);border-radius:6px;background:none;cursor:pointer">+ Акция</button>':'')
    +'</div>';
  if(!promos.length){
    html+='<div style="font-size:12px;color:var(--sub)">Акций пока нет'+(canManage?' — нажмите «+ Акция»':'')+'</div>';
  } else {
    html+=promos.map(p=>{
      const st=promoStatus(p);
      const resultBtn=(!p.result&&canManage)?'<button onclick="event.stopPropagation();openVipPromoResult(\''+p.id+'\')" style="font-size:11px;padding:3px 8px;border:none;border-radius:6px;background:var(--a);color:#fff;cursor:pointer;white-space:nowrap">Заполнить результат</button>':'';
      const editBtn=canManage?'<button onclick="event.stopPropagation();editVipPromo(\''+p.id+'\')" style="border:none;background:none;cursor:pointer;font-size:12px" title="Изменить">✏️</button>':'';
      const delBtn=canManage?'<button onclick="event.stopPropagation();deleteVipPromo(\''+p.id+'\')" style="border:none;background:none;cursor:pointer;font-size:12px;color:var(--r)" title="Удалить">🗑</button>':'';
      return '<div style="background:'+st.bg+';border-radius:8px;padding:8px 10px;margin-bottom:6px">'
        +'<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">'
        +'<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600">'+p.title+' <span class="tag" style="background:#fff;color:'+st.color+'">'+st.label+'</span></div>'
        +'<div style="font-size:11px;color:var(--sub);margin-top:2px">'+(p.start_date||'')+' → '+(p.end_date||'')+'</div>'
        +(p.description?'<div style="font-size:12px;color:var(--text);margin-top:4px">'+p.description+'</div>':'')
        +(p.result?'<div style="font-size:12px;color:var(--g);margin-top:4px">✅ Итог: '+p.result+'</div>':'')
        +'</div>'
        +'<div style="display:flex;gap:4px;align-items:center">'+editBtn+delBtn+'</div>'
        +'</div>'
        +(resultBtn?'<div style="margin-top:6px">'+resultBtn+'</div>':'')
      +'</div>';
    }).join('');
  }
  html+='</div>';
  return html;
}
function openVipPromo(clientName,matchedManager){
  document.getElementById('vp-modal-title').textContent='Новая акция — '+clientName;
  document.getElementById('vp-id').value='';
  document.getElementById('vp-client-name').value=clientName;
  document.getElementById('vp-title').value='';
  document.getElementById('vp-desc').value='';
  document.getElementById('vp-start').value=TODAY;
  document.getElementById('vp-end').value='';
  // запомним менеджера для сохранения (в скрытом поле нет — берём из клиента при сохранении)
  document.getElementById('modal-vip-promo').dataset.manager=matchedManager||'';
  document.getElementById('modal-vip-promo').classList.add('open');
}
function editVipPromo(id){
  const p=allVipPromotions.find(x=>String(x.id)===String(id));
  if(!p)return;
  document.getElementById('vp-modal-title').textContent='Изменить акцию';
  document.getElementById('vp-id').value=p.id;
  document.getElementById('vp-client-name').value=p.client_name;
  document.getElementById('vp-title').value=p.title||'';
  document.getElementById('vp-desc').value=p.description||'';
  document.getElementById('vp-start').value=p.start_date||'';
  document.getElementById('vp-end').value=p.end_date||'';
  document.getElementById('modal-vip-promo').dataset.manager=p.manager_name||'';
  document.getElementById('modal-vip-promo').classList.add('open');
}
async function saveVipPromo(){
  const id=document.getElementById('vp-id').value;
  const clientName=document.getElementById('vp-client-name').value;
  const title=document.getElementById('vp-title').value.trim();
  const description=document.getElementById('vp-desc').value.trim()||null;
  const start_date=document.getElementById('vp-start').value;
  const end_date=document.getElementById('vp-end').value;
  const manager_name=document.getElementById('modal-vip-promo').dataset.manager||null;
  if(!title){alert('Введите название акции');return;}
  if(!start_date||!end_date){alert('Укажите даты начала и окончания');return;}
  if(end_date<start_date){alert('Дата окончания раньше начала');return;}
  if(id){
    const upd={title,description,start_date,end_date};
    // Если поменяли даты — сбрасываем флаг напоминания, чтобы задача пересоздалась под новый срок.
    upd.reminder_task_created=false;
    await db.from('vip_promotions').update(upd).eq('id',id);
    allVipPromotions=allVipPromotions.map(x=>String(x.id)===String(id)?{...x,...upd}:x);
  } else {
    const row={client_name:clientName,manager_name,title,description,start_date,end_date,created_by:currentProfile?.name||null,reminder_task_created:false};
    const {data,error}=await db.from('vip_promotions').insert(row).select().single();
    if(error){alert('Не удалось сохранить акцию: '+error.message);return;}
    if(data)allVipPromotions.unshift(data);
  }
  closeModal('modal-vip-promo');
  checkPromoReminders();
  renderVip();
}
function openVipPromoResult(id){
  const p=allVipPromotions.find(x=>String(x.id)===String(id));
  if(!p)return;
  document.getElementById('vpr-id').value=p.id;
  document.getElementById('vpr-info').textContent=p.title+' ('+(p.start_date||'')+' → '+(p.end_date||'')+')';
  document.getElementById('vpr-text').value=p.result||'';
  document.getElementById('modal-vip-promo-result').classList.add('open');
}
async function saveVipPromoResult(){
  const id=document.getElementById('vpr-id').value;
  const result=document.getElementById('vpr-text').value.trim();
  if(!result){alert('Заполните итог акции');return;}
  const upd={result,result_filled_at:new Date().toISOString()};
  await db.from('vip_promotions').update(upd).eq('id',id);
  allVipPromotions=allVipPromotions.map(x=>String(x.id)===String(id)?{...x,...upd}:x);
  // Закрываем связанную задачу-напоминание, если она ещё открыта.
  const p=allVipPromotions.find(x=>String(x.id)===String(id));
  if(p){
    const relTasks=allTasks.filter(t=>!t.done&&(t.text||'').includes('[АКЦИЯ #'+p.id+']'));
    for(const t of relTasks){
      await db.from('tasks').update({done:true}).eq('id',t.id);
      allTasks=allTasks.map(x=>x.id===t.id?{...x,done:true}:x);
    }
  }
  closeModal('modal-vip-promo-result');
  renderVip();buildDashboard();updateTasksAlertDot();renderTasks();
}
async function deleteVipPromo(id){
  const p=allVipPromotions.find(x=>String(x.id)===String(id));
  if(!p)return;
  if(!confirm('Удалить акцию «'+p.title+'»?'))return;
  await db.from('vip_promotions').delete().eq('id',id);
  allVipPromotions=allVipPromotions.filter(x=>String(x.id)!==String(id));
  // Заодно уберём незакрытую задачу-напоминание по этой акции.
  const relTasks=allTasks.filter(t=>!t.done&&(t.text||'').includes('[АКЦИЯ #'+id+']'));
  for(const t of relTasks){
    await db.from('tasks').update({done:true}).eq('id',t.id);
    allTasks=allTasks.map(x=>x.id===t.id?{...x,done:true}:x);
  }
  renderVip();renderTasks();updateTasksAlertDot();
}
// Создаёт задачи-напоминания "заполнить результат" за 1 день до конца акции.
// Вызывается при загрузке и после изменений акций. Идемпотентно: не плодит
// дубли (флаг reminder_task_created + проверка по метке [АКЦИЯ #id]).
async function checkPromoReminders(){
  const tomorrow=addLocalDays(TODAY,1);
  for(const p of allVipPromotions){
    if(p.result)continue;                       // уже завершена
    if(p.reminder_task_created)continue;         // напоминание уже ставили
    if(!p.end_date)continue;
    // Напоминаем, когда до конца остался 1 день или меньше (end_date <= завтра).
    if(p.end_date>tomorrow)continue;
    const already=allTasks.some(t=>!t.done&&(t.text||'').includes('[АКЦИЯ #'+p.id+']'));
    if(!already){
      const text='🎯 [АКЦИЯ #'+p.id+'] Заполнить результат акции «'+p.title+'» по клиенту '+p.client_name+' (заканчивается '+p.end_date+')';
      const {data}=await db.from('tasks').insert({text,due_date:p.end_date,done:false,manager_name:p.manager_name||null,client_id:null}).select().single();
      if(data)allTasks.unshift(data);
    }
    await db.from('vip_promotions').update({reminder_task_created:true}).eq('id',p.id);
    allVipPromotions=allVipPromotions.map(x=>x.id===p.id?{...x,reminder_task_created:true}:x);
  }
}

// ===== ПРОСРОЧЕННАЯ ЗАДОЛЖЕННОСТЬ (данные из 1С через почту) =====
// Таблицу client_debt наполняет скрипт import_pdz.py: он каждый час читает почту,
// находит письмо с отчётом ПДЗ из 1С и полностью перезаписывает таблицу.
// Здесь только показываем — в базе всегда актуальный срез "кто просрочил сейчас".
// Клиенты в отчёте 1С записаны текстом, поэтому связываем с карточками клиентов
// через nameLooseMatch (та же логика, что для истории закупок и маршрутов).
function debtDaysColor(days){
  if(days>=90)return{bg:'var(--rb)',color:'var(--r)'};   // критично
  if(days>=30)return{bg:'#FFF4E5',color:'#B26A00'};      // тревожно
  return{bg:'var(--bg)',color:'var(--sub)'};             // свежая просрочка
}
// Свёрнутые/развёрнутые папки менеджеров в разделе задолженности.
let debtFoldersOpen=new Set();
function toggleDebtFolder(gid){
  const el=document.getElementById(gid);
  const arrow=document.getElementById(gid+'_arrow');
  if(!el)return;
  const willOpen=el.style.display==='none';
  el.style.display=willOpen?'block':'none';
  if(arrow)arrow.textContent=willOpen?'▲':'▼';
  if(willOpen)debtFoldersOpen.add(gid); else debtFoldersOpen.delete(gid);
}
// Комментарий менеджера по долгу: на каком этапе оплата. Хранится отдельно от
// client_debt (её перезаписывает импорт), привязан к клиенту.
function openDebtComment(clientId, clientName){
  document.getElementById('dc-client-id').value=clientId;
  document.getElementById('dc-client-name').textContent=clientName||'';
  document.getElementById('dc-comment').value='';
  document.getElementById('dc-date').value='';
  document.getElementById('dc-amount').value='';
  document.getElementById('modal-debt-comment').classList.add('open');
  setTimeout(()=>document.getElementById('dc-comment').focus(),100);
}

async function saveDebtComment(){
  const clientId=document.getElementById('dc-client-id').value;
  const comment=document.getElementById('dc-comment').value.trim();
  const pd=document.getElementById('dc-date').value||null;
  const amtRaw=document.getElementById('dc-amount').value;
  if(!comment){alert('Напишите, что с оплатой.');return;}
  const row={
    client_id:clientId, comment,
    promised_date:pd,
    amount:(amtRaw!==''?parseFloat(amtRaw):null),
    author:currentProfile?.name||null
  };
  const {data,error}=await db.from('debt_comments').insert(row).select().single();
  if(error){alert('Не удалось сохранить: '+error.message);return;}
  if(data)allDebtComments.unshift(data);
  closeModal('modal-debt-comment');
  renderDebt();
}

function renderDebt(){
  const isBoss=currentProfile?.role==='boss';
  const myName=currentProfile?.name||'';

  // Дата отчёта и момент фактической успешной записи теперь приходят из
  // crm_import_status. Вчерашний отчёт утром — ожидание рассылки, а не повод
  // считать всю ПДЗ сломанной; ошибка workflow показывается отдельно.
  const banner=document.getElementById('debt-freshness');
  if(banner)banner.innerHTML=debtFreshnessBanner();

  if(!allClientDebt.length){
    const pdzStatus=crmImportStatus('pdz');
    document.getElementById('debt-summary').innerHTML='';
    document.getElementById('debt-list').innerHTML=(pdzStatus&&pdzStatus.status!=='error'&&Number(pdzStatus.row_count)===0)
      ?'<div class="alert-item green"><div class="ai-body"><div class="ai-title">✅ Просроченной задолженности нет</div><div class="ai-sub">Последний отчёт 1С проверен, должников по нашим менеджерам: 0.</div></div></div>'
      :'<div class="card" style="color:var(--sub);font-size:13px">Данных о задолженности пока нет. Отчёт из 1С загружается автоматически раз в час.</div>';
    return;
  }

  // Общий итог по ВСЕЙ компании — виден всем (и менеджерам тоже), чтобы каждый
  // понимал общую картину и свою долю в ней. Суммы отдельных коллег менеджерам
  // не показываем — только свою папку (решение согласовано с заказчиком).
  const totalAll=allClientDebt.reduce((s,d)=>s+(d.debt_overdue||0),0);
  const criticalAll=allClientDebt.filter(d=>(d.debt_overdue_days||0)>=90);

  // Клиенты текущего менеджера. В отчёте 1С менеджер записан полным ФИО
  // ("Руднев Александр Александрович"), а в CRM — фамилией, поэтому сверяем
  // по вхождению фамилии.
  const isMine=d=>(d.manager_name||'').toLowerCase().includes(myName.toLowerCase());
  const myDebt=allClientDebt.filter(isMine);
  const mySum=myDebt.reduce((s,d)=>s+(d.debt_overdue||0),0);

  // ---- Сводка сверху ----
  let summary='<div style="display:flex;gap:10px;margin-bottom:14px;flex-wrap:wrap">'
    +'<div class="card" style="flex:1;min-width:150px;padding:12px 14px"><div style="font-size:11px;color:var(--sub);text-transform:uppercase">Просрочено по компании</div><div style="font-size:22px;font-weight:700;color:var(--r);margin-top:4px">'+fmtMoney(totalAll)+'</div><div style="font-size:11px;color:var(--sub)">BYN · '+allClientDebt.length+' должников</div></div>';
  if(!isBoss){
    const sharePct=totalAll>0?Math.round(mySum/totalAll*100):0;
    summary+='<div class="card" style="flex:1;min-width:150px;padding:12px 14px"><div style="font-size:11px;color:var(--sub);text-transform:uppercase">Из них ваши</div><div style="font-size:22px;font-weight:700;color:'+(mySum>0?'var(--r)':'var(--g)')+';margin-top:4px">'+fmtMoney(mySum)+'</div><div style="font-size:11px;color:var(--sub)">BYN · '+myDebt.length+' клиентов · '+sharePct+'% от общей</div></div>';
  }
  summary+='<div class="card" style="flex:1;min-width:150px;padding:12px 14px"><div style="font-size:11px;color:var(--sub);text-transform:uppercase">Критично (90+ дней)</div><div style="font-size:22px;font-weight:700;color:'+(criticalAll.length?'var(--r)':'var(--g)')+';margin-top:4px">'+criticalAll.length+'</div><div style="font-size:11px;color:var(--sub)">'+(criticalAll.length?fmtMoney(criticalAll.reduce((s,d)=>s+(d.debt_overdue||0),0))+' BYN':'нет')+'</div></div>'
    +'</div>';
  document.getElementById('debt-summary').innerHTML=summary;

  // ---- Папки ----
  // Руководитель видит папки всех менеджеров, менеджер — только свою.
  const groups={};
  const source=isBoss?allClientDebt:myDebt;
  source.forEach(d=>{
    const m=d.manager_name||'Не определён';
    (groups[m]=groups[m]||[]).push(d);
  });
  const mgrNames=Object.keys(groups).sort((a,b)=>{
    const sa=groups[a].reduce((s,d)=>s+(d.debt_overdue||0),0);
    const sb=groups[b].reduce((s,d)=>s+(d.debt_overdue||0),0);
    return sb-sa; // у кого больше долг — тот выше
  });

  if(!mgrNames.length){
    document.getElementById('debt-list').innerHTML='<div class="alert-item green"><div class="ai-body"><div class="ai-title">Просрочки нет!</div><div class="ai-sub">Ни у одного вашего клиента нет просроченной задолженности</div></div></div>';
    return;
  }

  const html=mgrNames.map((mgr,gi)=>{
    const items=groups[mgr].slice().sort((a,b)=>(b.debt_overdue||0)-(a.debt_overdue||0));
    const sum=items.reduce((s,d)=>s+(d.debt_overdue||0),0);
    const crit=items.filter(d=>(d.debt_overdue_days||0)>=90).length;
    const gid='debtgrp_'+gi;
    // Своя папка открыта сразу, чужие свёрнуты.
    const mine=mgr.toLowerCase().includes(myName.toLowerCase());
    const open=debtFoldersOpen.has(gid)||(!isBoss&&mine)||(isBoss&&debtFoldersOpen.size===0&&gi===0);
    if(open)debtFoldersOpen.add(gid);

    const rows=items.map(d=>{
      const days=d.debt_overdue_days||0;
      const c=debtDaysColor(days);
      const mc=allClients.find(x=>nameLooseMatch(x.name,d.client_name));
      // Последний комментарий по этому клиенту — чтобы руководитель сразу видел
      // этап работы с долгом, не открывая карточку.
      const cmts=mc?allDebtComments.filter(x=>x.client_id===mc.id):[];
      const last=cmts.length?cmts[0]:null;
      const commentBlock=last
        ? '<div style="margin-top:6px;padding:6px 9px;background:var(--bg);border-radius:7px;font-size:12px;line-height:1.45">'
          +'💬 '+esc(String(last.comment))
          +(last.promised_date?' <span style="color:var(--a)">· обещал до '+last.promised_date+'</span>':'')
          +'<span style="color:var(--sub)"> · '+(last.author||'')+', '+String(last.created_at||'').slice(0,10)+'</span>'
          +'</div>'
        : '';
      return '<div style="padding:10px 0;border-top:1px solid var(--border)">'
        +'<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">'
          +'<div style="flex:1;min-width:160px'+(mc?';cursor:pointer" onclick="openClient(\''+mc.id+'\')':'"')+'>'
            +'<div style="font-size:13px;font-weight:600">'+d.client_name+(mc&&mc.role_type?' '+catTag(mc.role_type):'')+'</div>'
            +(mc?'':'<div style="font-size:11px;color:var(--a);margin-top:2px">нет карточки в CRM</div>')
          +'</div>'
          +'<div style="text-align:right">'
            +'<div style="font-size:14px;font-weight:700;color:var(--r)">'+fmtMoney(d.debt_overdue)+' BYN</div>'
            +'<div style="display:inline-block;margin-top:3px;padding:2px 8px;border-radius:6px;background:'+c.bg+';color:'+c.color+';font-size:11px;font-weight:600">'
              +days+' дн.'+(d.debt_overdue_pct!=null?' · '+Math.round(d.debt_overdue_pct)+'% долга':'')
            +'</div>'
          +'</div>'
        +'</div>'
        +commentBlock
        +(mc?'<button onclick="openDebtComment(\''+mc.id+'\',\''+escAttr(d.client_name)+'\')" style="margin-top:6px;padding:4px 10px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px">💬 '+(last?'Обновить статус':'Добавить комментарий')+'</button>':'')
      +'</div>';
    }).join('');

    return '<div class="card" style="margin-bottom:10px">'
      +'<div style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;gap:10px;flex-wrap:wrap" onclick="toggleDebtFolder(\''+gid+'\')">'
        +'<div style="font-size:14px;font-weight:600">👤 '+mgr+(mine?' <span class="tag tag-m">вы</span>':'')+'</div>'
        +'<div style="display:flex;align-items:center;gap:8px">'
          +(crit?'<span class="tag tag-r">'+crit+' критично</span>':'')
          +'<span class="tag tag-gray">'+items.length+' должников</span>'
          +'<span style="font-size:15px;font-weight:700;color:var(--r)">'+fmtMoney(sum)+' BYN</span>'
          +'<span style="font-size:13px;color:var(--sub)" id="'+gid+'_arrow">'+(open?'▲':'▼')+'</span>'
        +'</div>'
      +'</div>'
      +'<div id="'+gid+'" style="display:'+(open?'block':'none')+';margin-top:6px">'+rows+'</div>'
    +'</div>';
  }).join('');

  document.getElementById('debt-list').innerHTML=html;
}

// Свежие продажи ВИП-клиента из purchase_history (данные автоимпорта из 1С).
// Таблица vip_sales — это отдельный старый отчёт со своими цифрами, он обновляется
// не каждый день. Поэтому показываем рядом актуальные продажи текущего месяца,
// которые подтягиваются автоматически.
function vipCurrentSalesBlock(clientName){
  const curMonth=TODAY.slice(0,7);
  const rows=allPurchaseHistory.filter(r=>
    (r.month||'').startsWith(curMonth) && nameLooseMatch(r.client_name,clientName));
  if(!rows.length){
    return '<div style="background:var(--bg);border-radius:8px;padding:10px 12px;margin-bottom:10px;font-size:12px;color:var(--sub)">'
      +'📊 Продаж в этом месяце пока нет</div>';
  }
  const total=rows.reduce((s,r)=>s+(r.revenue||0),0);
  // Топ-категорий этого месяца — что клиент реально берёт сейчас.
  const byCat={};
  rows.forEach(r=>{
    const cat=r.category||'Без категории';
    byCat[cat]=(byCat[cat]||0)+(r.revenue||0);
  });
  const cats=Object.keys(byCat).sort((a,b)=>byCat[b]-byCat[a]).slice(0,5);
  const monthNames=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
  const mLabel=monthNames[parseInt(curMonth.slice(5,7),10)-1]+' '+curMonth.slice(0,4);
  return '<div style="background:var(--gb);border-radius:8px;padding:10px 12px;margin-bottom:10px">'
    +'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">'
    +'<span style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase">📊 Продажи · '+mLabel+'</span>'
    +'<span style="font-size:14px;font-weight:700;color:var(--g)">'+fmtMoney(total)+' BYN</span>'
    +'</div>'
    +cats.map(cat=>'<div style="display:flex;justify-content:space-between;font-size:12px;padding:2px 0">'
      +'<span style="color:var(--text)">'+esc(cat)+'</span>'
      +'<span style="color:var(--sub)">'+fmtMoney(byCat[cat])+'</span></div>').join('')
    +'</div>';
}

// ===== ПОИСК ДУБЛЕЙ КЛИЕНТОВ (№1) =====
// Находит клиентов с похожими названиями («Строй-АС ЧПТУП» и «ЧПТУП Строй-АС»).
// Автоматически НЕ объединяет — только показывает подозрения: слить разных
// клиентов легко, а откатить нельзя. Решение по каждой паре принимает руководитель.
function _dupeKey(name){
  // Убираем юр.форму, приводим к нижнему регистру, сортируем слова —
  // тогда порядок слов перестаёт иметь значение.
  return normalizeClientName(name).split(/\s+/).filter(Boolean).sort().join(' ');
}
function findDuplicates(){
  if(currentProfile?.role!=='boss'){alert('Поиск дублей доступен только руководителю.');return;}
  const groups={};
  allClients.forEach(c=>{
    const k=_dupeKey(c.name);
    if(!k)return;
    (groups[k]=groups[k]||[]).push(c);
  });
  const dupes=Object.keys(groups).filter(k=>groups[k].length>1).map(k=>groups[k]);
  const box=document.getElementById('dupes-list');
  if(!dupes.length){
    box.innerHTML='<div class="alert-item green"><div class="ai-body"><div class="ai-title">Дублей не найдено</div><div class="ai-sub">Все названия клиентов уникальны</div></div></div>';
  } else {
    box.innerHTML=dupes.map((grp,gi)=>{
      // Кого оставляем по умолчанию — у кого больше оборота (там больше истории).
      const sorted=grp.slice().sort((a,b)=>(b.revenue_total||0)-(a.revenue_total||0));
      const rows=sorted.map(c=>{
        const visits=allVisits.filter(v=>v.client_id===c.id).length;
        const tasks=allTasks.filter(t=>t.client_id===c.id).length;
        return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-top:1px solid var(--border)">'
          +'<div style="flex:1;min-width:0">'
            +'<div style="font-size:13px;font-weight:600;cursor:pointer" onclick="openClient(\''+c.id+'\')">'+esc(c.name)+'</div>'
            +'<div style="font-size:11px;color:var(--sub)">'+esc(c.region||'—')+' · '+esc(c.manager_name||'без менеджера')
            +' · оборот '+fmt(c.revenue_total||0)+' · визитов '+visits+' · задач '+tasks+'</div>'
          +'</div>'
          +'<button onclick="openMergeClient(\''+c.id+'\')" style="padding:4px 10px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px;white-space:nowrap">Объединить</button>'
        +'</div>';
      }).join('');
      return '<div class="card" style="margin-bottom:10px;padding:10px 12px">'
        +'<div style="font-size:12px;color:var(--sub);margin-bottom:2px">Пара '+(gi+1)+' · совпадение по названию</div>'
        +rows
      +'</div>';
    }).join('');
  }
  document.getElementById('modal-duplicates').classList.add('open');
}

// ===== ЗАПИСЬ ПЕРЕГОВОРОВ =====
// Свободные заметки по клиенту. Их читает ИИ-анализ — так он видит не только
// цифры, но и контекст (кто ЛПР, чего ждут, что делают конкуренты).
function openAddNegotiation(clientId){
  const c=allClients.find(x=>x.id===clientId);
  if(!c)return;
  document.getElementById('neg-client-id').value=clientId;
  document.getElementById('neg-client-name').textContent=c.name;
  document.getElementById('neg-notes').value='';
  document.getElementById('modal-negotiation').classList.add('open');
  setTimeout(()=>document.getElementById('neg-notes').focus(),100);
}
async function saveNegotiation(){
  const id=document.getElementById('neg-client-id').value;
  const notes=document.getElementById('neg-notes').value.trim();
  if(!notes){alert('Напишите заметку — пустую запись сохранять незачем.');return;}
  const c=allClients.find(x=>x.id===id);
  if(!c)return;
  const row={client_id:c.id,client_name:c.name,manager_name:currentProfile?.name||null,notes};
  const {data,error}=await db.from('negotiations').insert(row).select().single();
  if(error){alert('Не удалось сохранить: '+error.message);return;}
  if(data)allNegotiations.unshift(data);
  closeModal('modal-negotiation');
  openClient(id);
}

// ===== ИИ: ЗАДАЧИ НА НЕДЕЛЮ (для руководителя) =====
// Система сама находит проблемных и перспективных клиентов по ДАННЫМ (продажи,
// долги, дыры в ассортименте, давность визита), отдаёт их ИИ, и тот предлагает
// конкретные задачи менеджерам. Руководитель утверждает нужные — они уходят
// в работу как обычные задачи.
let _aiWeekProposals = [];
// Справка, которую реально отправили в ИИ. Держим её, чтобы руководитель мог
// одним кликом посмотреть, ЧТО модель видела: если задача всё равно пустая —
// сразу видно, дело в данных по клиенту или в модели.
let _aiLastBlock = '';
function toggleAiBrief(){
  const el=document.getElementById('aiweek-brief');
  if(!el)return;
  el.style.display = el.style.display==='none' ? 'block' : 'none';
}

// История закупок конкретного клиента. ПОЧЕМУ ЧЕРЕЗ ИНДЕКС, А НЕ filter():
// filter() по 39 000 строк на каждого клиента — это 303 клиента × 39 000 =
// ~12 млн сравнений имён при открытии шага «выбор дня» (там считаются критичные
// клиенты по всей базе менеджера). Именно на этом браузер и вис. Теперь строим
// индекс ОДИН РАЗ: уникальных названий в истории ~1000, и по клиенту мы
// сравниваем имя только с ними, а не с каждой строкой.
const _histIndex={n:-1, byName:null, keys:null};
function _buildHistIndex(){
  if(_histIndex.n===allPurchaseHistory.length) return;
  const byName=new Map();
  allPurchaseHistory.forEach(r=>{
    const k=normalizeClientName(r.client_name);
    if(!k)return;
    if(!byName.has(k))byName.set(k,[]);
    byName.get(k).push(r);
  });
  _histIndex.n=allPurchaseHistory.length;
  _histIndex.byName=byName;
  _histIndex.keys=[...byName.keys()];
  _histRowsCache.clear();
}
const _histRowsCache=new Map();
function _clientHistRows(clientName){
  // v22.7.25: единое сопоставление с purchase_history. Для рабочего клиента
  // сначала используем client_id + алиасы/объединённые карточки через
  // getClientHistFast(), и только затем оставляем старый name-index как fallback.
  if(_histRowsCache.has(clientName)) return _histRowsCache.get(clientName);
  let rows=[];
  try{
    const c=allClients.find(x=>nameLooseMatch(x.name,clientName));
    if(typeof getClientHistFast==='function')rows=getClientHistFast(c||clientName)||[];
  }catch(e){console.warn('v22.7.25 history match fallback',clientName,e);}
  if(!rows.length){
    _buildHistIndex();
    const nb=normalizeClientName(clientName);
    if(nb){
      const exact=_histIndex.byName.get(nb);
      if(exact)rows=exact;
      else _histIndex.keys.forEach(k=>{if(k.includes(nb)||nb.includes(k))rows=rows.concat(_histIndex.byName.get(k));});
    }
  }
  _histRowsCache.set(clientName,rows);
  return rows;
}

function _clientSalesStats(clientName){
  const rows=_clientHistRows(clientName);
  const byMonth={};
  rows.forEach(r=>{const m=(r.month||'').slice(0,7);if(m)byMonth[m]=(byMonth[m]||0)+(r.revenue||0);});
  const months=Object.keys(byMonth).sort();
  const last=months[months.length-1];
  const prev=months[months.length-2];
  const cats=[...new Set(rows.map(r=>r.category).filter(Boolean))];
  return {
    lastMonth:last||null,
    lastRev:last?byMonth[last]:0,
    prevRev:prev?byMonth[prev]:0,
    drop: (prev&&byMonth[prev]>0) ? Math.round((1-byMonth[last]/byMonth[prev])*100) : null,
    cats,
    totalRev: rows.reduce((s,r)=>s+(r.revenue||0),0)
  };
}

// Шаг 1: выбор менеджера.
// v22.7.32.2.10: после performance/lazy-load остатки больше не обязаны уже
// лежать в RAM. Поэтому окно сначала открывается, затем САМО получает свежие
// stock_balances + price_list и только после этого разрешает выбор менеджера.
let _aiWeekStockOpenPromise=null;
function _aiWeekManagersHtml2273210(){
  const mgrs=[...new Set((allClients||[]).map(c=>c.manager_name).filter(Boolean))].sort();
  if(!mgrs.length)return '<div style="padding:12px 14px;background:var(--bg);border-radius:10px;color:var(--sub)">Нет менеджеров с клиентами.</div>';
  return '<div style="font-size:13px;color:var(--sub);margin-bottom:14px">Шаг 1 — выберите менеджера.</div>'
    +mgrs.map(m=>{
      const cnt=(allClients||[]).filter(c=>c.manager_name===m).length;
      return '<button onclick="pickAIDay(\''+escAttr(m)+'\')" style="display:block;width:100%;text-align:left;padding:12px 14px;margin-bottom:8px;background:var(--bg);border:1px solid var(--border);border-radius:10px;cursor:pointer;font-size:14px;font-weight:600">'
        +'👤 '+m+' <span style="font-size:12px;color:var(--sub);font-weight:400">· '+cnt+' клиентов</span></button>';
    }).join('');
}
async function openAIWeekPlan(){
  if(currentProfile?.role!=='boss'){alert('Планирование задач доступно только руководителю.');return;}
  const modal=document.getElementById('modal-ai-week'),box=document.getElementById('aiweek-result');
  if(!modal||!box)return;
  modal.classList.add('open');
  box.innerHTML='<div style="margin-bottom:12px;padding:11px 13px;border:1px solid #BFDBFE;background:#EFF6FF;border-radius:9px;font-size:12px;line-height:1.5;color:#1E3A8A">⏳ <b>Проверяю актуальные остатки Витебска…</b><div style="margin-top:3px">CRM сама загружает остатки и прайс. Обновлять страницу не нужно.</div></div>';

  if(_aiWeekStockOpenPromise)return _aiWeekStockOpenPromise;
  _aiWeekStockOpenPromise=(async()=>{
    try{
      // Force a fresh read on every new planner opening. This is deliberate:
      // stock is the commercial safety gate and may have been imported moments ago.
      try{if(typeof v2273FeatureState!=='undefined')v2273FeatureState['tasks-stock']={loaded:false,promise:null};}catch(_){}
      if(typeof window.v2273EnsureFeature!=='function')throw new Error('загрузчик остатков недоступен');
      await window.v2273EnsureFeature('tasks-stock');

      // Rebuild stock/price indexes against the newly loaded arrays.
      try{_stockSig='';_priceSig='';_stockIdx={};_stockByProduct={};_priceByCat={};}catch(_){}
      const st=_stockStatus();
      if(!st.ok){
        box.innerHTML=_stockStatusHtml()
          +'<div style="font-size:12px;color:var(--sub);line-height:1.5">Импортируйте свежий остаток Витебска из 1С и снова откройте ИИ-план. Ctrl+F5 не требуется.</div>';
        return false;
      }
      box.innerHTML=_stockStatusHtml()+_aiWeekManagersHtml2273210();
      return true;
    }catch(e){
      box.innerHTML='<div style="margin-bottom:12px;padding:11px 13px;border:1px solid #FCA5A5;background:#FEF2F2;border-radius:9px;font-size:12px;line-height:1.5;color:#991B1B">⛔ <b>Не удалось проверить остатки Витебска.</b><div style="margin-top:4px">'+esc(e?.message||String(e))+'</div><div style="margin-top:4px">Страница CRM не требует перезагрузки — повторите открытие ИИ-плана после проверки импорта.</div></div>';
      return false;
    }finally{
      _aiWeekStockOpenPromise=null;
    }
  })();
  return _aiWeekStockOpenPromise;
}

// Шаг 2: выбор КОНКРЕТНОГО ДНЯ из маршрута этого менеджера.
// Маршрут уже составлен по дням — значит и задачи должны ставиться на день
// визита, а не размазываться на неделю. Менеджер едет во вторник к 12 клиентам —
// вот по этим 12 и нужны задачи, с датой этого вторника.
function pickAIDay(mgr){
  const horizon=addLocalDays(TODAY,14);

  const days={};
  allRoutePlans.forEach(r=>{
    if(r.removed||r.visited)return;
    if(r.manager_name!==mgr)return;
    const d=r.visit_date||'';
    if(d<TODAY||d>horizon)return;
    (days[d]=days[d]||[]).push(r);
  });
  const dates=Object.keys(days).sort();

  let html='<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:8px;flex-wrap:wrap">'
    +'<div style="font-size:13px;font-weight:600">Шаг 2 — выберите день маршрута «'+mgr+'»</div>'
    +'<button onclick="openAIWeekPlan()" style="padding:5px 10px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:12px">← Назад</button>'
    +'</div>';

  if(dates.length){
    html+=dates.map(d=>{
      const pts=days[d];
      return '<button onclick="runAIDayPlan(\''+escAttr(mgr)+'\',\''+d+'\')" style="display:block;width:100%;text-align:left;padding:11px 14px;margin-bottom:8px;background:var(--bg);border:1px solid var(--border);border-radius:10px;cursor:pointer">'
        +'<div style="font-size:14px;font-weight:600">📅 '+dateLabel(d)+'</div>'
        +'<div style="font-size:12px;color:var(--sub);margin-top:2px">'+pts.length+' точек · '+[...new Set(pts.map(p=>p.city).filter(Boolean))].join(', ')+'</div>'
        +'</button>';
    }).join('');
  } else {
    html+='<div style="background:var(--bg);border-radius:10px;padding:12px 14px;font-size:13px;color:var(--sub);margin-bottom:10px">Маршрут на ближайшие 2 недели не составлен</div>';
  }

  // Дни маршрута показываем СРАЗУ. Блок обзвона считается по всей базе менеджера
  // (300 клиентов) — раньше это делалось прямо здесь, синхронно, и окно висело
  // белым. Теперь считаем после отрисовки и дорисовываем блок отдельно.
  html+='<div id="aiweek-callblock" style="font-size:12px;color:var(--sub);margin-top:14px">Считаю критичных клиентов вне маршрута...</div>';
  document.getElementById('aiweek-result').innerHTML=html;

  setTimeout(()=>{
    const box=document.getElementById('aiweek-callblock');
    if(!box)return; // пользователь уже ушёл с этого шага
    let callCount=0;
    try{ callCount=_criticalCallClients(mgr).length; }
    catch(e){ console.error('Не удалось посчитать критичных клиентов',e); box.innerHTML=''; return; }
    if(!callCount){ box.innerHTML=''; return; }
    box.outerHTML='<div style="border-top:1px solid var(--border);margin:14px 0 10px;padding-top:12px">'
      +'<button onclick="runAICallPlan(\''+escAttr(mgr)+'\')" style="display:block;width:100%;text-align:left;padding:11px 14px;background:var(--ab);border:1px solid var(--a);border-radius:10px;cursor:pointer">'
      +'<div style="font-size:14px;font-weight:600;color:var(--at)">📞 Обзвон критичных клиентов</div>'
      +'<div style="font-size:12px;color:var(--sub);margin-top:2px">'+callCount+' клиентов вне маршрута: нет заказов, просрочка, обвал продаж</div>'
      +'</button></div>';
  }, 60);
}

// Индекс долгов по нормализованному имени — allClientDebt.find() внутри цикла
// по 300 клиентам давал ещё один квадрат.
const _debtIndex={n:-1, map:null, keys:null};
function _findDebt(clientName){
  if(_debtIndex.n!==allClientDebt.length){
    const m=new Map();
    allClientDebt.forEach(d=>{ const k=normalizeClientName(d.client_name); if(k&&!m.has(k))m.set(k,d); });
    _debtIndex.n=allClientDebt.length; _debtIndex.map=m; _debtIndex.keys=[...m.keys()];
  }
  const nb=normalizeClientName(clientName);
  if(!nb) return null;
  if(_debtIndex.map.has(nb)) return _debtIndex.map.get(nb);
  const k=_debtIndex.keys.find(x=>x.includes(nb)||nb.includes(x));
  return k?_debtIndex.map.get(k):null;
}

// Критичные клиенты менеджера, которых НЕТ в ближайшем маршруте.
function _criticalCallClients(mgr){
  const horizon=addLocalDays(TODAY,14);
  const inRoute=new Set(allRoutePlans
    .filter(r=>!r.removed&&!r.visited&&r.manager_name===mgr&&(r.visit_date||'')>=TODAY&&(r.visit_date||'')<=horizon)
    .map(r=>normalizeClientName(r.client_name)));

  const out=[];
  allClients.forEach(c=>{
    if(c.manager_name!==mgr)return;
    if(c.client_status!=='Рабочий'&&c.client_status!=='Потенциальный')return;
    if(inRoute.has(normalizeClientName(c.name)))return;

    const st=_clientSalesStats(c.name);
    const debt=_findDebt(c.name);
    let crit=null, prio=0;

    if(c.client_status==='Потенциальный'){
      const dsv=daysSinceVisit(c.id);
      if(dsv===9999||dsv>60){ crit='потенциальный, '+(dsv===9999?'ни разу не посещён':'визит '+dsv+' дн. назад'); prio=40; }
    } else {
      if(!st.lastMonth&&(c.revenue_total||0)>0){ crit='нет закупок в истории'; prio=90; }
      else if(st.lastMonth){
        const monthsAgo=Math.round((new Date(TODAY)-new Date(st.lastMonth+'-01'))/(1000*60*60*24*30));
        if(monthsAgo>=2){ crit='не заказывал '+monthsAgo+' мес.'; prio=75; }
      }
      if(debt&&debt.debt_overdue>0){
        crit=(crit?crit+'; ':'')+'просрочка '+fmtMoney(debt.debt_overdue)+' BYN';
        prio=Math.max(prio,(debt.debt_overdue_days>=60?95:70));
      }
      if(st.drop!==null&&st.drop>=40){
        crit=(crit?crit+'; ':'')+'обвал продаж '+st.drop+'%';
        prio=Math.max(prio,85);
      }
    }
    if(!crit)return;
    out.push({c, crit, prio, st, debt});
  });
  out.sort((a,b)=>b.prio-a.prio);
  return out;
}

// ===== БЕНЧМАРК ПО СЕГМЕНТУ (для ИИ-планировщика) =====
// ПОЧЕМУ: одиночный ИИ-анализ клиента даёт нормальные рекомендации именно потому,
// что видит, сколько берут клиенты того же уровня. Планировщик маршрута этого не
// видел — и ИИ выдавал воду («обсудить возможность закупки насосов»). Теперь
// считаем бенчмарк ОДИН РАЗ на весь план (а не по клиенту), иначе на 14 клиентах
// это O(n²) по 39 000 строк истории и планшет ляжет.
let _peerBenchCache=null;
function _coreToken(name){
  const w=normalizeClientName(name||'').split(/\s+/).filter(Boolean);
  if(!w.length)return '';
  return w.reduce((a,b)=>b.length>a.length?b:a);
}
function _peerBenchmarks(){
  if(_peerBenchCache && _peerBenchCache._n===allPurchaseHistory.length) return _peerBenchCache;

  // Имя из 1С и имя в CRM почти никогда не совпадают посимвольно, поэтому
  // связываем по самому длинному слову названия — как в fetchClientHistory.
  const roleByCore={};
  allClients.forEach(c=>{ const k=_coreToken(c.name); if(k)roleByCore[k]=c.role_type||'—'; });

  const agg={};        // роль -> категория -> {rev, clients:Set}
  const prodAgg={};    // роль -> категория -> товар -> {rev, clients:Set}
  const subAgg={};     // категория -> подгруппа -> выручка (запасной вариант)
  allPurchaseHistory.forEach(r=>{
    const cat=r.category||'—';
    const sub=r.subgroup||'';
    if(sub){ subAgg[cat]=subAgg[cat]||{}; subAgg[cat][sub]=(subAgg[cat][sub]||0)+(r.revenue||0); }
    const core=_coreToken(r.client_name);
    const role=roleByCore[core];
    if(!role)return;
    agg[role]=agg[role]||{};
    agg[role][cat]=agg[role][cat]||{rev:0,clients:new Set()};
    agg[role][cat].rev+=(r.revenue||0);
    agg[role][cat].clients.add(core);

    // ТОВАРНЫЙ УРОВЕНЬ: что конкретно берут клиенты этого же сегмента. Именно
    // отсюда менеджер получит "предложить вот эти позиции", а не абстрактное
    // "предложить насосы". Считаем и выручку, и СКОЛЬКИМ клиентам продано —
    // товар, который берут 30 из 40 похожих клиентов, продать проще всего.
    const p=(r.product||'').trim();
    if(!p || !(r.revenue>0))return;
    prodAgg[role]=prodAgg[role]||{};
    prodAgg[role][cat]=prodAgg[role][cat]||{};
    prodAgg[role][cat][p]=prodAgg[role][cat][p]||{rev:0,clients:new Set()};
    prodAgg[role][cat][p].rev+=(r.revenue||0);
    prodAgg[role][cat][p].clients.add(core);
  });

  const bench={};
  Object.keys(agg).forEach(role=>{
    bench[role]={};
    Object.keys(agg[role]).forEach(cat=>{
      const n=agg[role][cat].clients.size;
      if(n>=2) bench[role][cat]={avg:Math.round(agg[role][cat].rev/n), n};
    });
  });

  // Топ-товары сегмента по категории: сортируем по числу клиентов-покупателей
  // (популярность), а не только по деньгам — так меньше шанс подсунуть разовую
  // дорогую продажу как "ходовую позицию".
  const prodTops={};
  Object.keys(prodAgg).forEach(role=>{
    prodTops[role]={};
    Object.keys(prodAgg[role]).forEach(cat=>{
      prodTops[role][cat]=Object.keys(prodAgg[role][cat])
        .map(p=>({p, n:prodAgg[role][cat][p].clients.size, rev:prodAgg[role][cat][p].rev}))
        .filter(x=>x.n>=2)
        .sort((a,b)=>(b.n-a.n)||(b.rev-a.rev))
        .slice(0,4);
    });
  });

  // СТАРТОВЫЙ НАБОР для клиента без единой закупки: топ-категории его сегмента
  // и самые ходовые позиции в них. С этим менеджер идёт на первую отгрузку.
  const starter={};
  Object.keys(bench).forEach(role=>{
    const topCats=Object.keys(bench[role]).sort((a,b)=>bench[role][b].avg-bench[role][a].avg).slice(0,3);
    starter[role]=topCats.map(cat=>({
      cat,
      avg:bench[role][cat].avg,
      items:((prodTops[role]||{})[cat]||[]).slice(0,3)
    }));
  });

  const tops={};
  Object.keys(subAgg).forEach(cat=>{
    tops[cat]=Object.keys(subAgg[cat]).sort((a,b)=>subAgg[cat][b]-subAgg[cat][a]).slice(0,3);
  });

  _peerBenchCache={bench, tops, prodTops, starter, _n:allPurchaseHistory.length};
  return _peerBenchCache;
}

// ===== СЕЗОННОСТЬ ПО МАСТ-ЛИСТУ РАБОЧИХ КЛИЕНТОВ =====
// Логика: что РАБОЧИЕ клиенты реально закупали в этот же период года — это и
// есть сезон, подтверждённый деньгами, а не догадками ИИ. Отсюда:
//  · потенциальным клиентам заходим сезонным ходовым товаром;
//  · рабочим — напоминаем позиции из ИХ маст-листа, которые они брали в этот
//    сезон в прошлые годы, а в этом году ещё не взяли.
// Берём текущий месяц + следующий: менеджер едет к клиенту сейчас, а завозить
// товар нужно ДО пика продаж, а не после.
let _seasonCache=null;
function _monthRu(mm){
  const d=new Date(2000,parseInt(mm,10)-1,1);
  return d.toLocaleDateString('ru-RU',{month:'long'});
}
function _seasonIndex(){
  if(_seasonCache && _seasonCache._n===allPurchaseHistory.length) return _seasonCache;

  const mm=TODAY.slice(5,7);
  const nd=new Date(TODAY+'T12:00:00'); nd.setMonth(nd.getMonth()+1);
  const mm2=String(nd.getMonth()+1).padStart(2,'0');
  const months=[mm,mm2];

  // Сезон считаем ТОЛЬКО по рабочим клиентам — у них реальные закупки.
  const statusByCore={};
  allClients.forEach(c=>{ const k=_coreToken(c.name); if(k)statusByCore[k]=c.client_status||''; });

  const prod={}, cat={};
  allPurchaseHistory.forEach(r=>{
    const m=(r.month||'').slice(5,7);
    if(months.indexOf(m)<0)return;
    if(statusByCore[_coreToken(r.client_name)]!=='Рабочий')return;
    if(!(r.revenue>0))return;                       // возвраты в сезон не считаем
    const core=_coreToken(r.client_name);
    const ct=r.category||'—';
    cat[ct]=cat[ct]||{rev:0,clients:new Set()};
    cat[ct].rev+=r.revenue; cat[ct].clients.add(core);
    const p=(r.product||'').trim();
    if(!p)return;
    const key=ct+'|'+p;
    prod[key]=prod[key]||{p, cat:ct, rev:0, clients:new Set()};
    prod[key].rev+=r.revenue; prod[key].clients.add(core);
  });

  // Ранжируем по ЧИСЛУ клиентов-покупателей: товар, который в сезон берут 30
  // рабочих клиентов, продать новому проще всего.
  const topProds=Object.keys(prod).map(k=>({p:prod[k].p, cat:prod[k].cat, rev:prod[k].rev, n:prod[k].clients.size}))
    .filter(x=>x.n>=2).sort((a,b)=>(b.n-a.n)||(b.rev-a.rev)).slice(0,8);
  const topCats=Object.keys(cat).map(k=>({cat:k, rev:cat[k].rev, n:cat[k].clients.size}))
    .sort((a,b)=>b.rev-a.rev).slice(0,5);

  _seasonCache={months, topProds, topCats, label:_monthRu(mm)+'–'+_monthRu(mm2), _n:allPurchaseHistory.length};
  return _seasonCache;
}

// Позиции ИЗ МАСТ-ЛИСТА КЛИЕНТА, которые он брал в этот же сезон в прошлые годы,
// а в этом году ещё не взял. Самая конкретная задача из возможных: клиент уже
// доказал, что этот товар у него продаётся — надо просто повторить отгрузку.
function _seasonalRepeat(hist){
  const {months}=_seasonIndex();
  const curYear=TODAY.slice(0,4);
  const past={}, taken=new Set();
  hist.forEach(r=>{
    const mo=String(r.month||'');
    const m=mo.slice(5,7), y=mo.slice(0,4);
    if(months.indexOf(m)<0)return;
    if(!(r.revenue>0))return;
    const p=(r.product||'').trim();
    if(!p)return;
    if(y===curYear){ taken.add(p); return; }
    past[p]=past[p]||{p, cat:r.category||'—', rev:0, qty:0, year:y};
    past[p].rev+=r.revenue;
    past[p].qty+=(r.qty||0);
    if(y>past[p].year)past[p].year=y;
  });
  return Object.keys(past).map(k=>past[k])
    .filter(x=>!taken.has(x.p))
    .map(x=>{const st=_availableProductInfo(x.p);return st?{...x,sku:st.sku,product:st.product,avail:st.avail}:null;})
    .filter(Boolean)
    .sort((a,b)=>b.rev-a.rev)
    .slice(0,10);
}

// Подробная справка по клиенту для ИИ — чем богаче, тем конкретнее рекомендации.
// ===== ОСТАТКИ И ПРАЙС ДЛЯ ИИ-ЗАДАЧ =====
// Главное правило (ТЗ Александра): предлагать клиенту можно ТОЛЬКО то, что
// реально есть на складе. Нет в наличии — позиция не попадает в задачу, даже
// если по логике подходит. Связка идёт по артикулу (sku), общему для продаж,
// остатков и прайса.

let _stockIdx=null;       // нормализованный sku -> {sku, product, avail, warehouse, report_date}
let _priceByCat=null;     // category -> [{sku, product, subgroup}]
let _stockByProduct=null; // нормализованное название -> stock row
const AI_STOCK_WAREHOUSE='Витебск';
const AI_STOCK_MAX_AGE_DAYS=1; // сегодня или вчера: до утренней рассылки допустим вчерашний снимок

function _normSku(v){return String(v||'').trim().toUpperCase().replace(/\s+/g,'');}
function _normProduct(v){
  return String(v||'').toLowerCase().replace(/ё/g,'е').replace(/[«»"'`]/g,'')
    .replace(/[^a-zа-я0-9]+/gi,' ').replace(/\s+/g,' ').trim();
}
function _isVitebskStockRow(s){
  const w=String(s&&s.warehouse||'').toLowerCase().replace(/ё/g,'е').trim();
  // v22.6.8: для полевых ИИ-задач разрешён только явно указанный склад Витебск.
  // Пустой склад и Чехов больше не считаются доступным остатком.
  return !!w && w.includes('витебск');
}
function _stockRowDate(s){return String((s&&(s.report_date||s.updated_at||s.created_at))||'').slice(0,10);}

function _buildStockPrice(){
  // Сбрасываем индекс не только при изменении длины, но и при смене даты отчёта:
  // ежедневная загрузка часто заменяет строки тем же количеством.
  const stamp=allStock.map(x=>_stockRowDate(x)).sort().pop()||'';
  const sig=allStock.length+'|'+stamp+'|'+allPrice.length;
  if(_stockIdx && _stockIdx._sig===sig) return;

  _stockIdx={_sig:sig};
  _stockByProduct={};
  allStock.forEach(s=>{
    if(!_isVitebskStockRow(s))return;
    const sku=_normSku(s.sku);
    const a=Number(s.qty_avail)||0;
    if(!sku||a<=0)return;
    const row={sku:String(s.sku||'').trim(),product:String(s.product||'').trim(),avail:a,
      warehouse:s.warehouse||AI_STOCK_WAREHOUSE,report_date:_stockRowDate(s)};
    _stockIdx[sku]=row;
    const np=_normProduct(row.product);
    if(np)_stockByProduct[np]=row;
  });

  _priceByCat={_sig:sig};
  allPrice.forEach(p=>{
    const c=p.category||'—';
    const sku=_normSku(p.sku);
    const item={sku:String(p.sku||'').trim(),skuKey:sku,product:String(p.product||'').trim(),subgroup:p.subgroup};
    (_priceByCat[c]=_priceByCat[c]||[]).push(item);
    const st=_stockIdx[sku];
    if(st){
      const np=_normProduct(item.product);
      if(np&&!_stockByProduct[np])_stockByProduct[np]=st;
    }
  });
}

function _stockStatus(){
  _buildStockPrice();
  const rows=allStock.filter(_isVitebskStockRow);
  const dates=rows.map(_stockRowDate).filter(Boolean).sort();
  const latest=dates[dates.length-1]||'';
  const active=Object.keys(_stockIdx).filter(k=>!k.startsWith('_')).length;
  const total=Object.keys(_stockIdx).filter(k=>!k.startsWith('_')).reduce((sum,k)=>sum+(_stockIdx[k].avail||0),0);
  if(!rows.length)return {ok:false,latest:'',active:0,total:0,reason:'Таблица остатков склада Витебск не загрузилась.'};
  if(!active)return {ok:false,latest,active:0,total:0,reason:'В остатках Витебска нет ни одной позиции с количеством «Доступно» больше нуля.'};
  if(!latest)return {ok:false,latest:'',active,total,reason:'У остатков нет даты отчёта — нельзя подтвердить их актуальность.'};
  const age=Math.floor((new Date(TODAY+'T12:00:00')-new Date(latest+'T12:00:00'))/86400000);
  if(age<0)return {ok:false,latest,active,total,age,reason:'Дата остатков находится в будущем: '+latest+'.'};
  if(age>AI_STOCK_MAX_AGE_DAYS)return {ok:false,latest,active,total,age,reason:'Остатки Витебска устарели: отчёт от '+latest+' ('+age+' дн.).'};
  return {ok:true,latest,active,total,age,reason:''};
}
function _stockStatusHtml(){
  const st=_stockStatus();
  return '<div style="margin-bottom:12px;padding:10px 12px;border-radius:9px;border:1px solid '+(st.ok?'#86EFAC':'#FCA5A5')+';background:'+(st.ok?'#F0FDF4':'#FEF2F2')+';font-size:12px;line-height:1.45">'
    +(st.ok?'✅ <b>Остатки Витебск проверены:</b> отчёт '+st.latest+', '+st.active+' SKU доступно ('+Math.round(st.total)+' шт).'
           :'⛔ <b>ИИ-задачи заблокированы:</b> '+st.reason+' Запустите свежий импорт остатков из 1С и повторите проверку.')
    +'</div>';
}
function _requireFreshStock(showAlert){
  const st=_stockStatus();
  if(st.ok)return true;
  if(showAlert!==false)alert('ИИ-план не запущен.\n\n'+st.reason+'\n\nОбновите остатки Витебска из 1С и повторите запуск. Перезагрузка страницы не требуется.');
  return false;
}

function _stockLoaded(){return _stockStatus().ok;}
function _availBySku(sku){_buildStockPrice();return sku?_stockIdx[_normSku(sku)]:null;}
function _stockForProduct(product){
  _buildStockPrice();
  const n=_normProduct(product);
  if(!n)return null;
  if(_stockByProduct[n])return _stockByProduct[n];
  // Осторожное неполное совпадение только для длинных названий. Оно нужно,
  // когда в продажах и прайсе отличаются служебные хвосты, но модель совпадает.
  if(n.length<12)return null;
  const keys=Object.keys(_stockByProduct);
  const k=keys.find(x=>x.length>=12&&(x.includes(n)||n.includes(x)));
  return k?_stockByProduct[k]:null;
}
function _availableProductInfo(product){
  const st=_stockForProduct(product);
  return st?{sku:st.sku,product:st.product||String(product||''),avail:st.avail}:null;
}

// Конкретные позиции категории, которые реально доступны на складе Витебска.
function _availableInCategory(category, limit){
  _buildStockPrice();
  const list=_priceByCat[category]||[];
  const out=[],seen=new Set();
  for(const p of list){
    const st=_stockIdx[p.skuKey];
    if(!st||seen.has(p.skuKey))continue;
    seen.add(p.skuKey);
    out.push({sku:st.sku,product:st.product||p.product,avail:st.avail,subgroup:p.subgroup});
  }
  out.sort((a,b)=>b.avail-a.avail);
  return out.slice(0,limit||10);
}

// Категории в истории закупок и в прайсе могут называться по-разному
// (например, «РУЧНОЙ ИНСТРУМЕНТ» и более узкая категория прайса). Поэтому
// для рабочего клиента ищем товары не только по точному названию категории,
// а по всем совпадающим категориям и подгруппам. Это позволяет анализировать
// ВЕСЬ маст-лист клиента, а не только те разделы, чьи названия совпали дословно.
function _matchingPriceCategories(masterCat){
  _buildStockPrice();
  const out=[];
  Object.keys(_priceByCat||{}).filter(k=>!k.startsWith('_')).forEach(cat=>{
    if(cat===masterCat||_categoryMatchesHint(cat,masterCat))out.push(cat);
  });
  return [...new Set(out)];
}
function _availableForMasterCategory(masterCat,limit){
  _buildStockPrice();
  const out=[],seen=new Set();
  const addRow=(p,sourceCat)=>{
    const key=_normSku(p&&p.sku);
    const st=key&&_stockIdx[key];
    if(!st||seen.has(key))return;
    seen.add(key);
    out.push({sku:st.sku,product:st.product||p.product,avail:st.avail,
      subgroup:p.subgroup||'',sourceCat:sourceCat||p.category||'',cat:masterCat});
  };
  _matchingPriceCategories(masterCat).forEach(cat=>{
    (_priceByCat[cat]||[]).forEach(p=>addRow(p,cat));
  });
  // Дополнительная страховка: ищем совпадение по подгруппе прайса.
  if(out.length<3){
    allPrice.forEach(p=>{
      if(_categoryMatchesHint(p.category||'',masterCat)||_categoryMatchesHint(p.subgroup||'',masterCat))addRow(p,p.category||'');
    });
  }
  out.sort((a,b)=>b.avail-a.avail||String(a.product).localeCompare(String(b.product),'ru'));
  return out.slice(0,limit||80);
}

function _availableSeasonProducts(limit){
  if(!_stockLoaded())return [];
  return _seasonIndex().topProds.map(x=>{
    const st=_availableProductInfo(x.p);
    return st?{...x,sku:st.sku,product:st.product,avail:st.avail}:null;
  }).filter(Boolean).slice(0,limit||10);
}


// История последних задач нужна ИИ для защиты от повторов.
// Выполненную задачу нельзя ставить заново другими словами: нужно продолжить
// процесс с фактического результата предыдущей работы.
function _aiRecentTaskBrief(c){
  return allTasks
    .filter(t=>t.client_id===c.id)
    .sort((a,b)=>String(b.done_at||b.updated_at||b.created_at||b.due_date||'').localeCompare(String(a.done_at||a.updated_at||a.created_at||a.due_date||'')))
    .slice(0,6)
    .map(t=>{
      const status=isActiveTask(t)?'ОТКРЫТА':(t.done?'ВЫПОЛНЕНА':'ЗАКРЫТА');
      const fact=String(t.fact_result||t.done_comment||t.result||'').trim();
      return '    · ['+status+'] до '+(t.due_date||'—')+': '+String(t.text||'').replace(/\s+/g,' ').slice(0,150)
        +(fact?' | факт: '+fact.replace(/\s+/g,' ').slice(0,120):'');
    });
}


// ===== ПЕРСОНАЛЬНЫЙ ПОДБОР ТОВАРОВ ДЛЯ ИИ-ЗАДАЧ =====
// Для потенциального клиента собственного маст-листа ещё нет. Поэтому CRM
// больше не раздаёт всем один глобальный набор «ходовых» товаров. Товарная
// матрица строится только из профиля клиента и истории переговоров. Если
// профиль не определён — ИИ ставит задачу на квалификацию без случайных SKU.
// Для рабочего клиента база — его фактический маст-лист: сезонные повторы,
// потерянные позиции, расширение внутри уже продаваемых категорий и один
// обоснованный пробел относительно похожих клиентов.
let _aiClientPools={};

function _stableHash(v){
  let h=2166136261;
  const t=String(v||'');
  for(let i=0;i<t.length;i++){h^=t.charCodeAt(i);h=Math.imul(h,16777619);}
  return h>>>0;
}
function _monthNo(v){
  const m=String(v||'').slice(0,7).match(/^(\d{4})-(\d{2})$/);
  return m?(Number(m[1])*12+Number(m[2])):0;
}
function _uniqSkuRows(rows){
  const out=[],seen=new Set();
  (rows||[]).forEach(x=>{
    const k=_normSku(x&&x.sku); if(!k||seen.has(k))return;
    seen.add(k); out.push(x);
  });
  return out;
}
function _recentTaskSkus(c,days){
  const out=new Set();
  const cutoff=addLocalDays(TODAY,-(days||120));
  allTasks.filter(t=>t.client_id===c.id && (isActiveTask(t)||String(t.done_at||t.updated_at||t.created_at||t.due_date||'').slice(0,10)>=cutoff))
    .forEach(t=>{
      const txt=String(t.text||'')+' '+String(t.title||'')+' '+String(t.fact_result||t.done_comment||'');
      const re=/\[(?:SKU\s+)?([^\]]+)\]/gi; let m;
      while((m=re.exec(txt))){const k=_normSku(m[1]);if(_availBySku(k))out.add(k);}
    });
  return out;
}
function _clientConversationContext(c){
  const negos=allNegotiations.filter(n=>nameLooseMatch(n.client_name,c.name))
    .sort((a,b)=>String(b.date||b.created_at||'').localeCompare(String(a.date||a.created_at||'')));
  const visits=allVisits.filter(v=>v.client_id===c.id)
    .sort((a,b)=>String(b.date||b.created_at||'').localeCompare(String(a.date||a.created_at||'')));
  const lastNego=negos[0]||null, lastV=visits[0]||null;
  const text=[...negos.slice(0,3).map(n=>n.notes||n.text||''),...visits.slice(0,3).map(v=>[v.text,v.result,v.objections,v.agreements].filter(Boolean).join(' '))].join(' ').trim();
  const low=text.toLowerCase();
  let stage='⚫ ХОЛОДНЫЙ', action='Установить контакт с ЛПР и квалифицировать клиента.';
  if(text){
    if(/договор подпис|договор соглас|реквизит получ|готов.*заказ|пробн.*соглас|заявк.*соглас/.test(low)){
      stage='🟢 ГОТОВ К СДЕЛКЕ'; action='Получить подписанный договор и оформить первую отгрузку по согласованной матрице.';
    }else if(/договор|реквизит|сч[её]т|заявк|пробн/.test(low)){
      stage='🟢 ДОГОВОР / ПРОБНАЯ ОТГРУЗКА'; action='Продолжить с текущей договорённости: согласовать финальный перечень, договор и дату первой отгрузки.';
    }else if(/дорог|дешевле|цена высок|конкурент|у другог/.test(low)){
      stage='🔴 ВОЗРАЖЕНИЕ'; action='Отработать зафиксированное возражение и получить конкретное решение по следующему шагу.';
    }else if(/подума|позже|перезвон|не сейчас|решени/.test(low)){
      stage='🟠 ОЖИДАНИЕ РЕШЕНИЯ'; action='Получить решение в согласованный срок и зафиксировать причину отказа либо следующий этап.';
    }else if(/интерес|каталог|прайс|коммерч|предложен|ассортимент/.test(low)){
      stage='🟡 ИНТЕРЕС / ПРЕДЛОЖЕНИЕ'; action='Перевести интерес в согласованную стартовую матрицу и дату оформления договора.';
    }else{
      stage='⚪ КОНТАКТ БЫЛ'; action='Уточнить профиль, потребность и следующий измеримый этап сделки.';
    }
  }
  return {negos,visits,lastNego,lastV,text,low,stage,action};
}
function _catTokens(v){
  const n=_normProduct(v);
  if(!n)return[];
  const stems=[];
  const rules=[
    [/(?:^|\s)(?:сварк[а-яa-z0-9]*|свароч[а-яa-z0-9]*|маск[а-яa-z0-9]*)(?:\s|$)/, 'свар'],
    [/(?:^|\s)(?:садов[а-яa-z0-9]*|газон[а-яa-z0-9]*|триммер[а-яa-z0-9]*|опрыскив[а-яa-z0-9]*|бензопил[а-яa-z0-9]*|мотокос[а-яa-z0-9]*|газонокос[а-яa-z0-9]*|мойк[а-яa-z0-9]*)(?:\s|$)/, 'сад'],
    [/(?:^|\s)насос[а-яa-z0-9]*(?:\s|$)/, 'насос'],
    [/(?:^|\s)генератор[а-яa-z0-9]*(?:\s|$)/, 'генератор'],
    [/(?:^|\s)(?:стабилизатор[а-яa-z0-9]*|напряжен[а-яa-z0-9]*)(?:\s|$)/, 'стабилиз'],
    [/(?:^|\s)(?:климат[а-яa-z0-9]*|обогрев[а-яa-z0-9]*|теплов[а-яa-z0-9]*|вентилятор[а-яa-z0-9]*)(?:\s|$)/, 'климат'],
    [/(?:^|\s)ручн[а-яa-z0-9]*(?:\s|$)/, 'ручн'],
    [/(?:^|\s)измеритель[а-яa-z0-9]*(?:\s|$)/, 'измер'],
    [/(?:^|\s)(?:ламп[а-яa-z0-9]*|освещен[а-яa-z0-9]*|светильник[а-яa-z0-9]*)(?:\s|$)/, 'ламп'],
    [/(?:^|\s)(?:расходн[а-яa-z0-9]*|оснастк[а-яa-z0-9]*|аксессуар[а-яa-z0-9]*|леск[а-яa-z0-9]*)(?:\s|$)/, 'расход'],
    [/(?:^|\s)электроустанов[а-яa-z0-9]*(?:\s|$)/, 'электроустанов'],
    [/(?:^|\s)(?:инструмент[а-яa-z0-9]*|дрел[а-яa-z0-9]*|шуруповерт[а-яa-z0-9]*|болгарк[а-яa-z0-9]*|ушм[а-яa-z0-9]*|перфоратор[а-яa-z0-9]*)(?:\s|$)/, 'инструмент']
  ];
  rules.forEach(([r,x])=>{if(r.test(' '+n+' '))stems.push(x);});
  return [...new Set(stems)];
}
function _categoryMatchesHint(cat,hint){
  const a=_normProduct(cat),b=_normProduct(hint);
  if(!a||!b)return false;
  if(a===b)return true;
  // Точные многословные названия допускаются, но совпадение по части слова запрещено:
  // «сантехника» не может активировать «садовую технику».
  const phrase=v=>' '+v.replace(/\s+/g,' ').trim()+' ';
  if(phrase(a).includes(phrase(b))||phrase(b).includes(phrase(a)))return true;
  const A=_catTokens(a),B=_catTokens(b);
  return A.some(x=>B.includes(x));
}
function _profileCategories(c,allCats,conversationText,hist){
  const universe=[...new Set([...(allCats||[]),...allPrice.map(p=>p.category).filter(Boolean)])];
  const asrt=parseAssortment(c.assortment);
  const explicit=[...new Set(asrt.cats.filter(Boolean))];
  const hints=[...explicit];
  const text=' '+_normProduct(conversationText||'')+' ';

  // Свободный комментарий — только подсказка по сильным профильным словам.
  // Он никогда не считается подтверждением категории и сам не разрешает конкретные SKU.
  const textHints=[];
  ASSORTMENT_CATEGORIES.forEach(cat=>{
    const exact=' '+_normProduct(cat)+' ';
    if(exact.trim()&&text.includes(exact))textHints.push(cat);
    else if(_catTokens(cat).some(token=>_catTokens(text).includes(token)))textHints.push(cat);
  });
  hints.push(...textHints);

  // История продаж подтверждает направление только у рабочего клиента.
  const working=String(c.client_status||'').toLowerCase().includes('рабоч');
  if(working&&hist&&hist.length)hist.forEach(r=>{if(r.category)hints.push(r.category);});

  const matched=universe.filter(cat=>hints.some(h=>_categoryMatchesHint(cat,h)));
  const explicitMatched=universe.filter(cat=>explicit.some(h=>_categoryMatchesHint(cat,h)));
  return {
    categories:[...new Set(matched)],
    explicitCategories:[...new Set(explicitMatched)],
    inferredCategories:[...new Set(matched.filter(x=>!explicitMatched.includes(x)))],
    hints:[...new Set(hints)],
    note:asrt.note
  };
}
// Проверка полноты профиля потенциального клиента.
// Одних широких названий категорий недостаточно, чтобы подбирать SKU:
// необходимо понимать формат торговли и хотя бы один коммерческий параметр.
function _potentialProfileAudit(c,ctx,prof){
  const asrt=parseAssortment(c.assortment);
  const raw=[asrt.note||'',ctx.text||''].join(' ').replace(/\s+/g,' ').trim();
  const low=_normProduct(raw);
  const known=[],missing=[];
  // Для потенциального клиента конкретные SKU разрешает только явно заполненное
  // поле «Чем торгует клиент». Категории, найденные в свободном комментарии,
  // отображаются как подсказка, но не открывают товарную матрицу.
  const cats=(prof.explicitCategories||[]).slice(0,5);
  if(cats.length)known.push('Подтверждённые товарные направления: '+cats.join(', '));
  else missing.push('заполнить поле «Чем торгует клиент» и выбрать реальные товарные направления');

  const formatMatch=low.match(/магазин|розниц|опт|рынок|интернет|стройматериал|плитк|смес|сантех|хозтовар|инструмент|сервис|производств|монтаж/);
  if(formatMatch)known.push('Формат/деятельность: '+formatMatch[0]);
  else missing.push('формат торговли и чем занимается клиент');

  const supplierKnown=/поставщик|конкурент|закупает у|бер[её]т у|работает с/.test(low);
  if(supplierKnown)known.push('Зафиксированы текущие поставщики или конкуренты');
  else missing.push('действующие поставщики и причины выбора');

  const segmentKnown=/ценов|дорог|дешев|сегмент|средн.*чек|бюджет|наценк/.test(low);
  if(segmentKnown)known.push('Зафиксирован ценовой ориентир');
  else missing.push('ценовой сегмент и допустимый уровень цены');

  const shelfKnown=/площад|полк|выклад|место|метр|sku|позиц|ассортимент.*\d|объ[её]м/.test(low);
  if(shelfKnown)known.push('Зафиксированы ограничения по матрице/выкладке');
  else missing.push('место под выкладку и допустимое количество SKU');

  const decisionKnown=!!(c.contact||/лпр|директор|владел|закуп|решени|ответствен/.test(low));
  if(decisionKnown)known.push('Определён ЛПР или ответственный за решение');
  else missing.push('ЛПР и порядок принятия решения');

  const commercialSignals=[formatMatch?1:0,supplierKnown?1:0,segmentKnown?1:0,shelfKnown?1:0,decisionKnown?1:0].reduce((a,b)=>a+b,0);
  const complete=cats.length>0&&commercialSignals>=3;
  const next=complete
    ?'Подготовить стартовую матрицу только по явно подтверждённым направлениям и текущему сезону.'
    :'Сначала заполнить профиль клиента; после этого CRM сформирует отдельную товарную задачу с конкретными SKU.';
  return {complete,score:commercialSignals,categories:cats,known,missing,stage:ctx.stage,next,
    label:complete?'Профиль достаточен для товарного предложения':'Профиль требует уточнения'};
}

function _rankAvailableForClient(cat,c){
  const role=c.role_type||'—';
  const pb=_peerBenchmarks();
  const peer=(((pb.prodTops||{})[role]||{})[cat]||[]);
  const pop={}; peer.forEach(x=>{pop[_normProduct(x.p)]={n:x.n||0,rev:x.rev||0};});
  _seasonIndex().topProds.filter(x=>x.cat===cat).forEach(x=>{
    const k=_normProduct(x.p); pop[k]=pop[k]||{n:0,rev:0}; pop[k].n=Math.max(pop[k].n,x.n||0);pop[k].rev=Math.max(pop[k].rev,x.rev||0);
  });
  const arr=_availableForMasterCategory(cat,100).map(x=>{
    const p=pop[_normProduct(x.product)]||{n:0,rev:0};
    return {...x,cat,score:(p.n*100000)+(Math.min(x.avail,200)*100)+Math.min(p.rev||0,99999),buyers:p.n||0};
  }).sort((a,b)=>b.score-a.score);
  if(!arr.length)return arr;
  const top=arr.slice(0,Math.min(18,arr.length));
  const shift=_stableHash(c.id+'|'+c.name+'|'+cat)%Math.min(7,top.length);
  return top.slice(shift).concat(top.slice(0,shift),arr.slice(top.length));
}
function _potentialPool(c,allCats,ctx){
  const prof=_profileCategories(c,allCats,ctx.text,[]);
  const audit=_potentialProfileAudit(c,ctx,prof);
  const banned=_recentTaskSkus(c,120);
  if(!audit.complete){
    return {mode:'qualification',status:'Потенциальный',categories:audit.categories,items:[],stage:ctx.stage,action:ctx.action,audit,
      source:'Товарный профиль неполный: '+audit.missing.join('; ')+'. Случайный ассортимент и общий набор склада запрещены.'};
  }
  const cats=audit.categories.slice(0,3);
  const seasonCats=new Set((_seasonIndex().topCats||[]).map(x=>String(x.cat||x.category||x.name||x)));
  const lists=cats.map(cat=>{
    let rows=_rankAvailableForClient(cat,c).filter(x=>!banned.has(_normSku(x.sku)));
    // В стартовой матрице потенциального клиента приоритет получают позиции,
    // которые реально продаются в текущем сезоне. Если сезонной статистики по
    // категории нет, не отбрасываем всю категорию, а оставляем профильный набор.
    const seasonal=rows.filter(x=>seasonCats.has(x.cat)||x.buyers>0);
    return seasonal.length>=3?seasonal:rows;
  });
  const items=[]; const perCat={};
  let round=0;
  while(items.length<5 && round<20){
    let added=false;
    lists.forEach(list=>{
      if(items.length>=5)return;
      const row=list[round]; if(!row)return;
      if((perCat[row.cat]||0)>=3)return;
      if(items.some(x=>_normSku(x.sku)===_normSku(row.sku)))return;
      items.push({...row,reason:'Подтверждённый профиль клиента: '+row.cat+(row.buyers?' · позицию берут '+row.buyers+' рабочих клиентов':'')});
      perCat[row.cat]=(perCat[row.cat]||0)+1;added=true;
    });
    if(!added&&round>Math.max(...lists.map(x=>x.length),0))break;
    round++;
  }
  return {mode:items.length?'potential-profile':'qualification',status:'Потенциальный',categories:cats,items,stage:ctx.stage,action:ctx.action,audit,
    source:'Стартовая матрица сформирована только после проверки профиля клиента: '+cats.join(', ')+(prof.note?' · '+prof.note:'')+'.'};
}
// Полная карта доступного каталога компании: группа → подгруппа → SKU.
// В расчёт попадают только позиции, которые реально доступны на складе Витебска.
function _availableCatalogTree(){
  _buildStockPrice();
  const tree={};
  allPrice.forEach(p=>{
    const st=_availBySku(p.sku); if(!st)return;
    const cat=String(p.category||'Без группы').trim()||'Без группы';
    const sub=String(p.subgroup||'Без подгруппы').trim()||'Без подгруппы';
    const g=tree[cat]=tree[cat]||{category:cat,skuCount:0,stockQty:0,subgroups:{}};
    const sg=g.subgroups[sub]=g.subgroups[sub]||{subgroup:sub,skuCount:0,stockQty:0,items:[]};
    const row={sku:st.sku,product:st.product||p.product,avail:st.avail,cat,subgroup:sub};
    g.skuCount++;g.stockQty+=st.avail;sg.skuCount++;sg.stockQty+=st.avail;sg.items.push(row);
  });
  Object.values(tree).forEach(g=>Object.values(g.subgroups).forEach(sg=>sg.items.sort((a,b)=>b.avail-a.avail||String(a.product).localeCompare(String(b.product),'ru'))));
  return tree;
}
function _groupTokens(v){return _catTokens(String(v||'')).filter(x=>x.length>2);}
function _groupsRelated(a,b){
  if(_categoryMatchesHint(a,b))return true;
  const A=_groupTokens(a),B=_groupTokens(b);
  return A.some(x=>B.includes(x));
}
// Экспертные связи товарных направлений. Они не заменяют полный прайс, а
// помогают выбрать из него только логичные соседние группы для конкретного
// формата клиента вместо случайного ассортимента.
const _AI_RELATED_GROUP_HINTS={
  'ручн инструмент':['электроинструмент','инструмент ресанта','измерительн','абразив','оснастк','расходн','свароч'],
  'электроинструмент':['ручн инструмент','оснастк','абразив','измерительн','свароч'],
  'инструмент ресанта':['ручн инструмент','электроинструмент','оснастк','абразив','измерительн'],
  'садов':['триммер','газонокос','пил','мойк','насос','опрыскив','генератор','расходн'],
  'климат':['теплов','обогрев','стабилизатор','генератор'],
  'свароч':['маск','электрод','расходн','инструмент','генератор'],
  'насос':['шланг','мойк','садов','генератор'],
  'генератор':['стабилизатор','свароч','садов','насос'],
  'стабилизатор':['электрик','генератор','источник','климат']
};
function _relatedHintsFor(masterCats){
  const out=[];
  (masterCats||[]).forEach(cat=>{
    const n=_normProduct(cat);
    Object.entries(_AI_RELATED_GROUP_HINTS).forEach(([key,vals])=>{
      if(n.includes(key)||_normProduct(key).includes(n))vals.forEach(v=>out.push(v));
    });
  });
  return [...new Set(out)];
}
// v22.7.32: связанная допродажа разрешается не по общему бенчмарку/сезону,
// а только по явной товарной связи с реальным профилем клиента. Это закрывает
// ошибку «цепи/шины к садовой технике -> случайный ручной инструмент».
function _aiDomainEvidence227329(c,hist,re){
  const explicit=(parseAssortment(c.assortment).cats||[]).filter(x=>re.test(_normProduct(x)));
  const rows=(hist||[]).filter(r=>(Number(r.revenue)||0)>0&&re.test(_normProduct([r.category,r.subgroup,r.product].filter(Boolean).join(' '))));
  const total=Math.max(1,(hist||[]).reduce((z,r)=>z+(Number(r.revenue)||0),0));
  const rev=rows.reduce((z,r)=>z+(Number(r.revenue)||0),0);
  const months=new Set(rows.map(r=>String(r.month||'').slice(0,7)).filter(Boolean));
  const products=new Set(rows.map(r=>_normProduct(r.product)).filter(Boolean));
  const strong=explicit.length>0||(rows.length>=2&&products.size>=2&&(months.size>=2||rev/total>=0.10));
  return {explicit:explicit.length>0,rows:rows.length,months:months.size,products:products.size,share:rev/total,strong};
}
function _crossSellProfile(c,hist,masterCats){
  const domain={
    garden:_aiDomainEvidence227329(c,hist,/садов|триммер|мотокос|бензопил|газонокос|опрыскив|мойк/),
    power:_aiDomainEvidence227329(c,hist,/электроинструмент|дрел|шуруповерт|перфоратор|лобзик|ушм|болгарк|краскопульт|шлифов/),
    welding:_aiDomainEvidence227329(c,hist,/свароч|сварк|инвертор|полуавтомат/),
    pump:_aiDomainEvidence227329(c,hist,/насос|гидрофор|скважин|дренаж/),
    generator:_aiDomainEvidence227329(c,hist,/генератор|электростанц/)
  };
  const cardCats=parseAssortment(c.assortment).cats||[];
  const manualExplicit=cardCats.some(x=>/ручн.*инструмент/i.test(String(x)))||
    (hist||[]).filter(r=>(Number(r.revenue)||0)>0&&/ручн.*инструмент/i.test(String(r.category||'')+' '+String(r.subgroup||''))).length>=2;
  const accessoryHistory=_normProduct((hist||[]).filter(r=>(Number(r.revenue)||0)>0).map(r=>[r.subgroup,r.product].join(' ')).join(' '));
  return {garden:domain.garden.strong,power:domain.power.strong,welding:domain.welding.strong,pump:domain.pump.strong,generator:domain.generator.strong,manualExplicit,domain,accessoryHistory};
}
function _aiAccessoryLike227329(item){
  return /расход|оснаст|абразив|сверл|бур|диск|щетк|пилк|коронк|бит|полотн|цеп|шина|леск|масл|свеч|нож|катуш|ремень|фильтр|стартер|карбюратор|шланг|насадк|аксессуар|электрод|проволок|маск|краг|горелк|сопл|наконеч|фитинг|соедин|хомут|клапан|трос|кабель|удлинител|вилка|розет|ручн.*инструмент|ключ |ключи|отвертк|пассатиж|плоскогуб|кусач|молоток|рулетк/.test(_normProduct([item?.cat,item?.category,item?.subgroup,item?.product].filter(Boolean).join(' ')));
}
function _aiAccessoryFamilySeen227329(profile,item){
  const t=_normProduct([item?.subgroup,item?.product].filter(Boolean).join(' ')),h=profile?.accessoryHistory||'';
  const families=[/цеп|шина/,/леск|катуш|нож/,/масл|свеч|фильтр/,/шланг|фитинг|соедин|хомут/,/сверл|бур|бит|коронк|диск|абразив|оснаст/,/электрод|проволок|горелк|сопл|наконеч/,/кабель|удлинител|вилка|розет/,/ручн.*инструмент|ключ|отвертк|пассатиж|молоток/];
  const f=families.find(re=>re.test(t));return !!(f&&f.test(h));
}
function _crossSellItemReason(profile,item){
  const t=_normProduct([item?.cat,item?.category,item?.subgroup,item?.product].filter(Boolean).join(' '));
  const manual=/ручн.*инструмент|ключ |ключи|отвертк|пассатиж|плоскогуб|кусач|молоток|рулетк/.test(t);
  const generic=/хомут|кабель|трос|фильтр|шланг|фитинг|соедин|клапан|удлинител|вилка|розет/.test(t);
  const genericOk=domain=>(profile?.domain?.[domain]?.explicit||_aiAccessoryFamilySeen227329(profile,item));
  if(profile.garden){
    if(/цеп|шина|леск|масл|свеч|нож|катуш|головк.*трим|ремень|фильтр|стартер|карбюратор|шланг.*мойк|насадк.*мойк|аксессуар.*мойк/.test(t)){
      if(generic&&!genericOk('garden'))return null;
      return 'допродажа подтверждена садовым профилем клиента';
    }
    return null;
  }
  if(profile.power){
    if(manual){if(!profile.manualExplicit)return null;return 'ручной инструмент явно подтверждён ассортиментом клиента';}
    if(/оснаст|расход|абразив|сверл|бур|диск|щетк|пилк|коронк|бит|полотн/.test(t))return 'оснастка к подтверждённому электроинструменту';
  }
  if(profile.welding){
    if(/электрод|проволок|маск|краг|горелк|сопл|наконеч|расход|щетк/.test(t))return 'расходка к подтверждённому сварочному профилю';
    if(manual&&profile.manualExplicit)return 'ручной инструмент явно подтверждён ассортиментом клиента';
  }
  if(profile.pump&&/шланг|фитинг|соедин|хомут|клапан|фильтр|трос|кабель/.test(t)){
    if(generic&&!genericOk('pump'))return null;
    return 'комплектующие к подтверждённому насосному профилю';
  }
  if(profile.generator&&/масл|свеч|фильтр|удлинител|вилка|розет|кабель/.test(t)){
    if(generic&&!genericOk('generator'))return null;
    return 'аксессуары к подтверждённому генераторному профилю';
  }
  if(profile.manualExplicit&&manual)return 'ручной инструмент явно подтверждён ассортиментом клиента';
  return null;
}
function _workingCatalogAudit(c,hist,masterCats,byCat,bought){
  const tree=_availableCatalogTree();
  const boughtSubs={};
  hist.forEach(r=>{
    if(!(r.revenue>0))return;
    const cat=r.category||'—',sub=String(r.subgroup||'').trim();
    if(sub)(boughtSubs[cat]=boughtSubs[cat]||new Set()).add(sub);
  });
  const depth=[],missingSubs=[],coveredPriceCats=new Set();
  masterCats.forEach(masterCat=>{
    const priceCats=Object.keys(tree).filter(cat=>_groupsRelated(cat,masterCat));
    priceCats.forEach(priceCat=>coveredPriceCats.add(priceCat));
    priceCats.forEach(priceCat=>{
      const g=tree[priceCat];
      Object.values(g.subgroups).forEach(sg=>{
        const known=[...(boughtSubs[masterCat]||[])].some(x=>_groupsRelated(x,sg.subgroup));
        const notBought=sg.items.filter(x=>!bought.has(_normProduct(x.product)));
        if(known&&notBought.length){
          depth.push({type:'depth',masterCat,priceCat,subgroup:sg.subgroup,skuCount:notBought.length,stockQty:notBought.reduce((s,x)=>s+x.avail,0),items:notBought});
        }else if(!known&&notBought.length){
          missingSubs.push({type:'subgroup',masterCat,priceCat,subgroup:sg.subgroup,skuCount:notBought.length,stockQty:notBought.reduce((s,x)=>s+x.avail,0),items:notBought});
        }
      });
    });
  });
  depth.sort((a,b)=>b.skuCount-a.skuCount||b.stockQty-a.stockQty);
  missingSubs.sort((a,b)=>b.skuCount-a.skuCount||b.stockQty-a.stockQty);

  const pb=_peerBenchmarks(); const bench=(pb.bench||{})[c.role_type||'—']||{};
  const seasonCats=new Set((_seasonIndex().topCats||[]).map(x=>String(x.cat||x.category||x.name||x)));
  const profile=_crossSellProfile(c,hist,masterCats);
  const related=[];
  Object.values(tree).forEach(g=>{
    if(coveredPriceCats.has(g.category))return;
    const eligible=Object.values(g.subgroups).flatMap(s=>s.items).map(x=>({...x,crossSellReason:_crossSellItemReason(profile,x)})).filter(x=>x.crossSellReason);
    if(!eligible.length)return; // общая популярность больше НЕ разрешает чужую группу
    let score=55,reasons=['явная товарная связь'];
    const benchCat=Object.keys(bench).find(x=>_groupsRelated(x,g.category));
    if(benchCat&&Number(bench[benchCat].avg||0)>0){score+=15;reasons.push('покупают клиенты сегмента');}
    if([...seasonCats].some(x=>_groupsRelated(x,g.category))){score+=10;reasons.push('актуально по сезону');}
    const card=parseAssortment(c.assortment).cats||[];
    if(card.some(x=>_groupsRelated(x,g.category))){score+=20;reasons.push('указано в профиле клиента');}
    related.push({type:'group',category:g.category,skuCount:eligible.length,stockQty:eligible.reduce((z,x)=>z+(Number(x.avail)||0),0),score,reasons,items:eligible});
  });
  related.sort((a,b)=>b.score-a.score||b.skuCount-a.skuCount);
  return {
    priceSkuCount:allPrice.length,
    availableSkuCount:Object.values(tree).reduce((s,g)=>s+g.skuCount,0),
    clientCategoryCount:masterCats.length,
    clientSubgroupCount:Object.values(boughtSubs).reduce((s,x)=>s+x.size,0),
    depth:depth.slice(0,8),
    missingSubgroups:missingSubs.slice(0,8),
    relatedGroups:related.slice(0,4)
  };
}
function _workingPool(c,hist,allCats){
  const banned=_recentTaskSkus(c,120);
  const rows=[];
  const add=(x,reason,score,kind,group,subgroup)=>{
    if(!x||!x.sku||banned.has(_normSku(x.sku))||rows.some(y=>_normSku(y.sku)===_normSku(x.sku)))return;
    rows.push({...x,reason,score:score||0,growthKind:kind||'',growthGroup:group||x.cat||'',growthSubgroup:subgroup||x.subgroup||''});
  };

  // Полный фактический маст-лист клиента: все купленные SKU, группы и подгруппы.
  let maxM=_monthNo(TODAY.slice(0,7));
  const prod={},byCat={};
  hist.forEach(r=>{
    maxM=Math.max(maxM,_monthNo(r.month));
    if(!(r.revenue>0)||!r.product)return;
    const cat=r.category||'—',sub=String(r.subgroup||'').trim();
    byCat[cat]=byCat[cat]||{rev:0,qty:0,products:new Set(),subgroups:new Set(),last:''};
    byCat[cat].rev+=r.revenue||0;byCat[cat].qty+=r.qty||0;byCat[cat].products.add(_normProduct(r.product));if(sub)byCat[cat].subgroups.add(sub);
    if(String(r.month||'')>byCat[cat].last)byCat[cat].last=String(r.month||'');
    const k=_normProduct(r.product); if(!k)return;
    prod[k]=prod[k]||{product:r.product,cat,subgroup:sub,last:0,rev:0,qty:0};
    prod[k].last=Math.max(prod[k].last,_monthNo(r.month));prod[k].rev+=r.revenue||0;prod[k].qty+=r.qty||0;
  });
  const masterCats=Object.keys(byCat).sort((a,b)=>byCat[b].rev-byCat[a].rev);
  const bought=new Set(Object.keys(prod));
  const audit=_workingCatalogAudit(c,hist,masterCats,byCat,bought);

  // 1. Повторить сезонные позиции собственного маст-листа.
  _seasonalRepeat(hist).forEach((x,i)=>add(x,'Сезонный повтор из собственного маст-листа.',1300000-i,'season',x.cat||'',x.subgroup||''));
  // 2. Вернуть потерянные SKU.
  Object.values(prod).filter(x=>x.last&&maxM-x.last>=2).sort((a,b)=>b.rev-a.rev).forEach((x,i)=>{
    const st=_availableProductInfo(x.product);
    if(st)add({...st,cat:x.cat,subgroup:x.subgroup},'Потерянный SKU: не закупался '+(maxM-x.last)+' мес., ранее оборот '+fmtMoney(x.rev)+' BYN.',1150000-i,'lost',x.cat,x.subgroup);
  });
  // 3. Углубить уже покупаемые подгруппы.
  audit.depth.forEach((d,di)=>d.items.slice(0,4).forEach((x,i)=>add(x,
    'Углубление подгруппы «'+d.subgroup+'» в действующей группе «'+d.masterCat+'»: клиент эту подгруппу покупает, данного SKU ещё не было.',
    950000-(di*100)-i,'depth',d.masterCat,d.subgroup)));
  // 4. Новая подгруппа: оборудование может идти в основу. Расходка, ручник
  // и универсальные комплектующие проходят строгую проверку и относятся к cross.
  const strictProfile227329=_crossSellProfile(c,hist,masterCats);
  audit.missingSubgroups.forEach((d,di)=>d.items.slice(0,3).forEach((x,i)=>{
    if(_aiAccessoryLike227329(x)){
      const why=_crossSellItemReason(strictProfile227329,x);
      if(why)add(x,'Допродажа: '+why+'. Новая подгруппа «'+d.subgroup+'» внутри действующей группы «'+d.masterCat+'».',620000-(di*100)-i,'cross',d.masterCat,d.subgroup);
    }else add(x,'Новая подгруппа оборудования «'+d.subgroup+'» внутри действующей группы «'+d.masterCat+'»; в прайсе доступно '+d.skuCount+' SKU.',800000-(di*100)-i,'subgroup',d.masterCat,d.subgroup);
  }));
  // 5. Допродажа — только по строгому подтверждённому профилю клиента.
  audit.relatedGroups.slice(0,3).forEach((g,gi)=>g.items.slice(0,6).forEach((x,i)=>add(x,
    'Допродажа: '+(x.crossSellReason||'связанный товар')+'. '+g.reasons.join(', ')+'.',
    600000-(gi*100)-i,'cross',g.category,x.subgroup||'')));
  // 6. Действующие SKU — страховка для повторного заказа небольшого клиента.
  Object.values(prod).sort((a,b)=>b.rev-a.rev).forEach((x,i)=>{
    const st=_availableProductInfo(x.product);
    if(st)add({...st,cat:x.cat,subgroup:x.subgroup},'Повторная закупка действующего SKU; исторический оборот '+fmtMoney(x.rev)+' BYN.',450000-i,'repeat',x.cat,x.subgroup);
  });

  const sorted=_uniqSkuRows(rows.sort((a,b)=>b.score-a.score));
  // Формат предложения: до 10 SKU, из них основной ассортимент минимум 70%,
  // релевантная допродажа максимум 30%. Если сильных основных SKU мало — CRM
  // НЕ добивает список случайной допродажей ради количества.
  const core=sorted.filter(x=>x.growthKind!=='cross'),cross=sorted.filter(x=>x.growthKind==='cross');
  const selected=[],seen=new Set();
  const take=(x,mix)=>{if(!x||seen.has(_normSku(x.sku))||selected.length>=10)return false;seen.add(_normSku(x.sku));selected.push({...x,mixKind:mix});return true;};
  core.slice(0,7).forEach(x=>take(x,'core'));
  cross.forEach(x=>{
    const crossN=selected.filter(y=>y.mixKind==='cross').length;
    if(selected.length<10&&(crossN+1)/(selected.length+1)<=0.30)take(x,'cross');
  });
  core.slice(7).forEach(x=>{if(selected.length<10)take(x,'core');});

  const productCount=Object.keys(prod).length;
  return {mode:'working',status:'Рабочий',categories:masterCats,items:selected,audit,
    masterCategoryCount:masterCats.length,masterProductCount:productCount,
    mixPolicy:{coreMinPct:70,crossMaxPct:30,coreCount:selected.filter(x=>x.mixKind==='core').length,crossCount:selected.filter(x=>x.mixKind==='cross').length},
    source:'Сопоставлен весь маст-лист клиента со всем прайсом компании: '+allPrice.length+' позиций. Итоговый набор: основной ассортимент не менее 70%, релевантная допродажа не более 30%; чужие группы по одной лишь сезонности/популярности запрещены.'};
}
function _rememberClientPool(c,pool){
  _aiClientPools[_coreToken(c.name)||String(c.id)]=pool;
  return pool;
}
function _poolForProposal(p){return _aiClientPools[_coreToken(p&&p.client)||'']||null;}

// v22.7.26: единая идентификация клиента для ИИ. Нельзя определять статус
// только через первый nameLooseMatch: при объединённых/похожих карточках это
// могло выбрать Рабочего вместо Потенциального и ошибочно заблокировать задачу.
function _aiClientForRoutePlan(r){
  if(!r)return null;
  const direct=r.client_id?(allClients||[]).find(c=>String(c.id)===String(r.client_id)):null;
  if(direct)return direct;
  const linked=Array.isArray(r.linked_client_ids)?r.linked_client_ids.map(String):[];
  const linkedRows=linked.length?(allClients||[]).filter(c=>linked.includes(String(c.id))):[];
  const names=[r.client_name,...(Array.isArray(r.linked_client_names)?r.linked_client_names:[])].filter(Boolean);
  const exactToken=names.length?_coreToken(names[0]):'';
  let c=linkedRows.find(x=>exactToken&&_coreToken(x.name)===exactToken);
  if(c)return c;
  if(r.potential===true||String(r.client_status||'')==='Потенциальный'){
    c=linkedRows.find(x=>x.client_status==='Потенциальный');if(c)return c;
  }
  if(linkedRows.length)return linkedRows[0];
  const candidates=(allClients||[]).filter(x=>names.some(n=>nameLooseMatch(x.name,n)));
  c=candidates.find(x=>exactToken&&_coreToken(x.name)===exactToken);
  if(c)return c;
  if(r.potential===true||String(r.client_status||'')==='Потенциальный'){
    c=candidates.find(x=>x.client_status==='Потенциальный');if(c)return c;
  }
  return candidates[0]||null;
}
function _aiPoolIsPotential(pool){return !!(pool&&(pool.status==='Потенциальный'||pool.mode==='qualification'||String(pool.mode||'').startsWith('potential')));}
function _aiClientForProposal(p){
  if(!p)return null;
  const id=String(p._client_id||p.client_id||'');
  if(id){const byId=(allClients||[]).find(c=>String(c.id)===id);if(byId)return byId;}
  const name=String(p.client||'').trim(),pool=_poolForProposal(p);
  const candidates=(allClients||[]).filter(x=>name&&nameLooseMatch(x.name,name));
  if(!candidates.length)return null;
  const targetStatus=_aiPoolIsPotential(pool)?'Потенциальный':(pool&&pool.status==='Рабочий'?'Рабочий':'');
  const token=_coreToken(name);
  let exact=candidates.filter(x=>_coreToken(x.name)===token);
  if(targetStatus){const x=exact.find(c=>c.client_status===targetStatus)||candidates.find(c=>c.client_status===targetStatus);if(x)return x;}
  return exact[0]||candidates[0]||null;
}

// Подробная справка по клиенту для ИИ. В ней остаются только SKU, которые
// разрешены именно этому клиенту. Общий сезонный топ больше не выдаётся всем.
function _aiClientBrief(c, allCats){
  const st=_clientSalesStats(c.name);
  const debt=_findDebt(c.name);
  const hist=_clientHistRows(c.name);
  const role=c.role_type||'—';
  const asrt=parseAssortment(c.assortment);
  const ctx=_clientConversationContext(c);
  const L=[];
  L.push('  Статус клиента: '+(c.client_status||'Не указан')+' | Категория: '+role+' | Оборот: '+fmtMoney(c.revenue_total||0)+' BYN | SKU: '+(c.sku_our||'?')+' наших из '+(c.sku_count||'?'));
  if(debt&&debt.debt_overdue>0)L.push('  ⚠️ ПРОСРОЧКА: '+fmtMoney(debt.debt_overdue)+' BYN, '+(debt.debt_overdue_days||0)+' дней');
  if(asrt.cats.length)L.push('  Профиль ассортимента из карточки: '+asrt.cats.join(', ')+(asrt.note?' | '+asrt.note:''));

  if(!hist.length){
    if(c.client_status==='Рабочий'){
      const pool=_rememberClientPool(c,{mode:'working-data-missing',status:'Рабочий',categories:[],items:[],audit:null,source:'Рабочий клиент не сопоставился с purchase_history. Товарная ИИ-задача заблокирована до восстановления истории 1С/алиасов.'});
      L.push('  ⛔ РАБОЧИЙ КЛИЕНТ, НО ИСТОРИЯ ЗАКУПОК НЕ СОПОСТАВИЛАСЬ. Не считать его потенциальным и не ставить задачу на заполнение профиля.');
      L.push('  Оборот карточки: '+fmtMoney(c.revenue_total||0)+' BYN. Требуется проверить привязку purchase_history/client_id/алиасов.');
      L.push('  РАЗРЕШЁННЫЕ SKU: НЕТ — товарная задача автоматически блокируется до исправления данных.');
      return L.join('\n');
    }
    const pool=_rememberClientPool(c,_potentialPool(c,allCats,ctx));
    L.push('  ‼️ НЕТ НИ ОДНОЙ ЗАКУПКИ В 1С. У потенциального клиента НЕТ собственного маст-листа.');
    L.push('  🎯 СТАДИЯ ВОРОНКИ: '+ctx.stage);
    L.push('  → '+ctx.action);
    if(ctx.lastNego)L.push('  Последние переговоры ('+(ctx.lastNego.date||String(ctx.lastNego.created_at||'').slice(0,10))+'): '+String(ctx.lastNego.notes||ctx.lastNego.text||'').slice(0,220));
    if(ctx.lastV){
      if(ctx.lastV.objections)L.push('  Возражения: '+String(ctx.lastV.objections).slice(0,160));
      if(ctx.lastV.agreements)L.push('  Договорённости: '+String(ctx.lastV.agreements).slice(0,160));
      if(ctx.lastV.result)L.push('  Результат прошлого визита: '+String(ctx.lastV.result).slice(0,160));
    }
    if(pool.mode==='qualification'){
      L.push('  ⛔ ТОВАРНЫЙ ПРОФИЛЬ НЕ ОПРЕДЕЛЁН. Нельзя подставлять общий сезонный набор и нельзя придумывать маст-лист.');
      L.push('  РАЗРЕШЁННЫЕ SKU: НЕТ. Поле items должно быть пустым []. Задача — квалифицировать клиента и получить следующий измеримый этап сделки.');
      L.push('  Основание матрицы: '+pool.source);
    }else{
      L.push('  📦 ИНДИВИДУАЛЬНАЯ СТАРТОВАЯ МАТРИЦА ДЛЯ ЭТОГО КЛИЕНТА:');
      pool.items.forEach(x=>L.push('    · [SKU '+x.sku+'] '+x.product+' ['+x.cat+'] — доступно '+x.avail+' шт. '+x.reason));
      L.push('  Основание матрицы: '+pool.source);
      L.push('  Использовать только эти SKU. Не копировать набор другого клиента.');
    }
    const recent=_aiRecentTaskBrief(c);
    if(recent.length){L.push('  🧾 НЕДАВНИЕ ЗАДАЧИ — НЕ ПОВТОРЯТЬ:');L.push(recent.join('\n'));}
    if(c.contact)L.push('  ЛПР: '+c.contact);
    return L.join('\n');
  }

  const pool=_rememberClientPool(c,_workingPool(c,hist,allCats));
  const byCat={},lastByCat={},byMonth={};
  hist.forEach(r=>{
    const cat=r.category||'—';byCat[cat]=(byCat[cat]||0)+(r.revenue||0);
    if(r.month&&(!lastByCat[cat]||r.month>lastByCat[cat]))lastByCat[cat]=r.month;
    const m=String(r.month||'').slice(0,7);if(m)byMonth[m]=(byMonth[m]||0)+(r.revenue||0);
  });
  const topCats=Object.keys(byCat).sort((a,b)=>byCat[b]-byCat[a])
    .map(k=>k+' — '+fmtMoney(byCat[k])+' BYN (посл. '+String(lastByCat[k]||'?').slice(0,7)+')');
  if(st.drop!==null&&st.drop>=20)L.push('  📉 Продажи упали на '+st.drop+'%: '+fmtMoney(st.prevRev)+' → '+fmtMoney(st.lastRev));
  L.push('  Последняя закупка: '+(st.lastMonth||'НИКОГДА'));
  L.push('  СОБСТВЕННЫЙ МАСТ-ЛИСТ КЛИЕНТА — ПРОАНАЛИЗИРОВАН ПОЛНОСТЬЮ ('+Object.keys(byCat).length+' категорий): '+(topCats.join('; ')||'нет данных'));
  if(pool.audit){
    L.push('  🧭 СРАВНЕНИЕ С ПОЛНЫМ ПРАЙСОМ КОМПАНИИ: '+pool.audit.priceSkuCount+' позиций, доступно на складе '+pool.audit.availableSkuCount+' SKU.');
    L.push('  У клиента: '+pool.audit.clientCategoryCount+' групп и '+pool.audit.clientSubgroupCount+' подгрупп.');
    if(pool.audit.depth.length)L.push('  УГЛУБИТЬ ПОДГРУППЫ: '+pool.audit.depth.slice(0,5).map(x=>x.masterCat+' → '+x.subgroup+' ('+x.skuCount+' новых SKU)').join('; '));
    if(pool.audit.missingSubgroups.length)L.push('  ДОБАВИТЬ ПОДГРУППЫ: '+pool.audit.missingSubgroups.slice(0,5).map(x=>x.masterCat+' → '+x.subgroup+' ('+x.skuCount+' SKU)').join('; '));
    if(pool.audit.relatedGroups.length)L.push('  РЕЛЕВАНТНАЯ ДОПРОДАЖА (не более 30% набора): '+pool.audit.relatedGroups.slice(0,3).map(x=>x.category+' — '+x.reasons.join(', ')).join('; '));
  }
  const dyn=Object.keys(byMonth).sort().slice(-6).map(m=>m+': '+fmtMoney(byMonth[m])).join(' | ');
  if(dyn)L.push('  ДИНАМИКА: '+dyn);

  if(pool.items.length>=1){
    L.push('  📦 РАЗРЕШЁННЫЕ SKU ИМЕННО ДЛЯ ЭТОГО РАБОЧЕГО КЛИЕНТА:');
    pool.items.forEach(x=>L.push('    · ['+((x.mixKind||x.mix_kind)==='cross'?'ДОПРОДАЖА ≤30%':'ОСНОВНОЙ ≥70%')+'] [SKU '+x.sku+'] '+x.product+' ['+(x.cat||'—')+'] — доступно '+x.avail+' шт. ABC клиента '+(x.abc_client_class||'—')+' · ABC филиала '+(x.abc_branch_class||'—')+(x.growthKind==='novelty'?' · НОВИНКА — ОБЯЗАТЕЛЬНО ВКЛЮЧИТЬ':'')+'. '+x.reason));
    L.push('  Основание подбора: '+pool.source);
    L.push('  Итоговый товарный набор уже рассчитан CRM: до 10 SKU, ОСНОВНОЙ ассортимент не менее 70%, релевантная ДОПРОДАЖА не более 30%. Не менять соотношение и не добавлять свои категории. Если в списке есть пометка «НОВИНКА — ОБЯЗАТЕЛЬНО ВКЛЮЧИТЬ», взять минимум 1 такую позицию (максимум 2), при условии наличия. Фактическое количество определяется свободным остатком Витебска. Не брать общий набор маршрута и не копировать товары другого клиента.');
  }else{
    L.push('  ⚠️ В АКТУАЛЬНОМ СВОБОДНОМ ОСТАТКЕ НЕТ ПОДТВЕРЖДЁННЫХ SKU ДЛЯ ЭТОГО КЛИЕНТА. Не придумывать товарную задачу и не блокировать план.');
    L.push('  РАЗРЕШЁННЫЕ SKU: НЕТ. items должен быть пустым [].');
    L.push('  ЗАДАЧА: уточнить, чем занимается клиент, заполнить в карточке поле «Чем занимается / ассортимент клиента», выявить приоритетные товарные группы и согласовать дату следующего коммерческого шага.');
  }
  const open=allTasks.filter(t=>t.client_id===c.id&&isActiveTask(t));
  if(open.length)L.push('  Открытые задачи: '+open.slice(0,3).map(t=>String(t.text||'').replace(/\s+/g,' ').slice(0,130)).join(' / '));
  const recent=_aiRecentTaskBrief(c);
  if(recent.length){L.push('  🧾 НЕДАВНИЕ ЗАДАЧИ — НЕ ПОВТОРЯТЬ, А ПРОДОЛЖАТЬ С РЕЗУЛЬТАТА:');L.push(recent.join('\n'));}
  if(ctx.lastV&&ctx.lastV.result)L.push('  Итог прошлого визита: '+String(ctx.lastV.result).slice(0,180));
  return L.join('\n');
}

// Системный промпт планировщика. ПОЧЕМУ ОТДЕЛЬНОЙ ФУНКЦИЕЙ: он нужен и при
// первом запросе, и при авто-переделке водянистых задач — дублировать нельзя.
// ГЛАВНОЕ ИЗМЕНЕНИЕ: раньше были только запреты («не пиши воду»), и модель их
// игнорировала. Теперь даём образцы плохого и хорошего ответа — на примерах
// модель держится инструкции гораздо лучше, чем на списке запретов.
function _aiPlanSystem(mode){
  const common='Ты — коммерческий директор B2B-дистрибуции Ресанта, Вихрь, Huter и Eurolux в Беларуси. Формируй одну сильную SMART-задачу на каждого клиента маршрута.\n\n'
    +'КЛЮЧЕВОЕ РАЗДЕЛЕНИЕ:\n'
    +'1. РАБОЧИЙ клиент: сопоставь его собственный маст-лист со ВСЕМ прайсом компании. Анализируй иерархию группа → подгруппа → SKU: сезонные повторы, потерянные SKU, глубину уже покупаемых подгрупп и отсутствующие подгруппы внутри действующих групп. Допродажа разрешена ТОЛЬКО из помеченных CRM связанных позиций и максимум 30% набора; общая сезонность или популярность сама по себе не разрешает новую группу.\n'
    +'2. ПОТЕНЦИАЛЬНЫЙ клиент: собственного маст-листа у него нет. Нельзя выдавать общий набор товаров за его маст-лист. Основывайся на истории переговоров и профиле ассортимента. Если профиль не определён и в справке написано «РАЗРЕШЁННЫЕ SKU: НЕТ», items обязан быть пустым, а задача должна квалифицировать клиента и перевести его на следующий этап.\n\n'
    +'📦 ТОВАРЫ:\n'
    +'· У каждого клиента есть свой блок «РАЗРЕШЁННЫЕ SKU». Используй только позиции из его блока. Товар из блока другого клиента запрещён.\n'
    +'· Не повторяй одинаковый набор SKU у разных клиентов. Даже при одинаковом профиле подбирай разную стартовую комбинацию из разрешённого списка.\n'
    +'· В task не переписывай длинный список названий и SKU: конкретный ассортимент находится отдельно в items. В task опиши действия менеджера по согласованию этого набора.\n'
    +'· Для коммерческой задачи рабочего клиента используй только готовый персональный пул CRM: до 10 SKU, основной ассортимент ≥70%, релевантная допродажа ≤30%. Не заменяй основную матрицу ручным инструментом/расходкой и не добавляй чужие группы. Если персональный набор содержит 1–2 SKU — это допустимо. Если не содержит ни одного подтверждённого SKU — не выдумывай ассортимент: сформируй задачу на выявление потребности и заполнение поля «Чем занимается / ассортимент клиента», items оставь пустым. Для потенциального клиента с определённым профилем используй 1–5 SKU только из явно подтверждённых в карточке товарных направлений. Для квалификации, оплаты или чистого подписания договора items может быть пустым.\n'
    +'· Количество не может превышать доступный остаток.\n\n'
    +'🎯 ПОТЕНЦИАЛЬНЫЙ КЛИЕНТ:\n'
    +'· Продолжай переговоры с текущей стадии, а не начинай заново.\n'
    +'· Если ранее отправлено предложение — получить решение, согласовать финальные SKU, договор и дату первой отгрузки.\n'
    +'· Если договор уже обсуждается — довести до подписания и первой отгрузки.\n'
    +'· Если товарный профиль неизвестен — сначала определить категории, поставщиков, ценовой сегмент и место под выкладку; случайные SKU запрещены.\n\n'
    +'🎯 РАБОЧИЙ КЛИЕНТ:\n'
    +'· Сначала просрочка, если она есть. Затем сравни ВЕСЬ маст-лист клиента со всем прайсом компании: повтор, потерянный SKU, углубление действующей подгруппы и новая подгруппа внутри действующей группы. Допродажу бери только из строк, которые CRM уже пометила как ДОПРОДАЖА; самостоятельно расширять товарную семью запрещено. Универсальные хомуты, кабели, шланги, фильтры, ручной инструмент и другая расходка запрещены без отдельного подтверждения профилем или фактической историей клиента.\n'
    +'· Дай 3–5 пронумерованных действий, связанных с продажами, внутри одной итоговой задачи.\n'
    +'· Если для клиента не подтверждено ни одного доступного SKU, цель задачи — не случайный заказ, а квалификация рабочего клиента: уточнить, чем он занимается, заполнить профиль в CRM, выявить приоритетные товарные группы и согласовать следующий коммерческий шаг. Задачи с 1–2 подтверждёнными SKU разрешены.\n'
    +'· Задача должна приводить к заказу, восстановлению продаж, расширению матрицы, заполненному профилю клиента или конкретному решению клиента.\n'
    +'· ОБЯЗАТЕЛЬНО используй ABC самого клиента И ABC филиала/компании как два отдельных основания. Если в персональном блоке есть позиция с ABC филиала N / пометкой НОВИНКА, включи минимум 1 такую релевантную новинку в items (до 2), не заменяя ею работу с потерянными A и действующими A/B. Несвязанные с ассортиментом клиента новинки запрещены.\n\n'
    +'🔁 ЗАЩИТА ОТ ПОВТОРОВ:\n'
    +'· В справке есть недавние задачи. Не повторяй их другими словами и не предлагай недавно отработанные SKU. Продолжай с фактического результата: получить решение, оформить заказ, подписать договор или зафиксировать причину отказа.\n'
    +'· Ровно одна итоговая задача на клиента. Руководитель её одобрит или изменит; менеджер увидит только финальную версию.\n\n'
    +'Запрещена вода: «обсудить возможность», «предложить актуальные модели», «увеличить продажи». Все выводы — только из справки клиента и с измеримым результатом.\n\n';
  if(mode==='call')return common+SMART+'\nКОНТЕКСТ: это месячный план обзвона. Менеджер обрабатывает клиентов постепенно; срок система поставит на последний день текущего месяца.\n\n'+_smartFormat('звонок');
  return common+SMART+'\nКОНТЕКСТ: менеджер уже едет к клиенту. Не ставь задачу «посетить». Скажи, какой коммерческий результат получить на визите.\n\n'+_smartFormat('визит');
}

const SMART='📐 ОБЯЗАТЕЛЬНЫЕ ПОЛЯ SMART:\n'
  +'· title — цель: что конкретно должно измениться у клиента.\n'
  +'· basis — основание для руководителя: конкретные цифры и факты из справки, включая источник персонального подбора.\n'
  +'· task — 3–5 пронумерованных действий для рабочего клиента либо действия по текущей стадии потенциального. Не дублируй в task список SKU — он находится в items.\n'
  +'· items — для рабочего клиента до 10 конкретных товаров [{sku,product,qty}] только из персонального блока CRM: основной ассортимент ≥70%, релевантная допродажа ≤30%. Не меняй уже рассчитанную принадлежность товара к основе/допродаже. Если доступно 1–2 подтверждённых SKU, используй фактическое количество. Для нетоварной задачи items может быть пустым.\n'
  +'· expected_result — измеримый итог: заказ, сумма, количество SKU, договор, первая отгрузка или конкретное решение с датой.\n'
  +'· criteria — номер заказа в 1С, платёж, подписанный договор, фото выкладки или письменная договорённость.\n'
  +'· priority — высокий | средний | низкий. Высокий только при просрочке, сильном падении или риске потери клиента.\n\n'
  +'Срок система поставит автоматически. Существующую форму отчёта менеджера не менять и не описывать.\n\n';

function _smartFormat(type){
  return 'ФОРМАТ — строго JSON-массив без markdown:\n'
    +'[{'
    +'"client":"точное название клиента",'
    +'"type":"'+type+'",'
    +'"title":"краткая цель",'
    +'"basis":"цифры и факты из справки",'
    +'"task":"1. Действие. 2. Действие. 3. Действие",'
    +'"items":[{"sku":"точный SKU","product":"точное название","qty":2}],'
    +'"expected_result":"измеримый итог",'
    +'"criteria":"подтверждение",'
    +'"priority":"высокий|средний|низкий"'
    +'}]';
}


// ===== ПЛАН НА КОНКРЕТНЫЙ ДЕНЬ МАРШРУТА =====
async function runAIDayPlan(mgr, date){
  if(!_requireFreshStock(true))return;
  const used=_aiUsageToday();
  if(used>=AI_DAILY_LIMIT){alert('Дневной лимит ИИ исчерпан ('+AI_DAILY_LIMIT+').');return;}
  _bumpAiUsage();

  document.getElementById('aiweek-result').innerHTML='<div style="text-align:center;padding:40px;color:var(--sub)"><div style="font-size:36px;margin-bottom:12px">🎯</div><div style="font-size:14px">Готовлю задачи на '+dateLabel(date)+' для «'+mgr+'»...</div><div style="font-size:11px;margin-top:8px">20-40 секунд</div></div>';

  // Даём браузеру отрисовать спиннер ДО тяжёлого расчёта (бенчмарк по сегменту
  // + справки по клиентам). Без этой паузы окно выглядит зависшим.
  await new Promise(r=>setTimeout(r,50));

  // ВСЯ подготовка — ВНУТРИ try. Раньше она была снаружи, и ошибка на одном
  // клиенте отклоняла эту async-функцию целиком. Вызов идёт из onclick, никто
  // её не ждёт — исключение улетало в никуда, и спиннер крутился вечно.
  try{
    const allCats=[...new Set(allPurchaseHistory.map(r=>r.category).filter(Boolean))];
    _aiClientPools={};
    const pts=allRoutePlans.filter(r=>!r.removed&&!r.visited&&r.manager_name===mgr&&r.visit_date===date);
    const items=[];
    const seen=new Set();
    pts.forEach(r=>{
      const c=_aiClientForRoutePlan(r);
      if(!c||seen.has(c.id))return;
      seen.add(c.id);
      items.push(c);
    });
    if(!items.length){
      document.getElementById('aiweek-result').innerHTML='<div class="card" style="color:var(--sub);font-size:13px">В этом дне нет клиентов, привязанных к базе.</div>'
        +'<div style="margin-top:12px"><button onclick="pickAIDay(\''+escAttr(mgr)+'\')" style="padding:8px 14px;border:1px solid var(--border);border-radius:8px;background:none;cursor:pointer;font-size:13px">← Назад</button></div>';
      return;
    }

    // Справка по каждому клиенту — в своём try: кривые данные одного клиента
    // не должны обрушить план по всему дню.
    // Справки — массивом. Их отправляем ПАЧКАМИ, а не одним запросом: со SMART
    // ответ по 14 клиентам не укладывался в таймаут.
    const briefs=items.map(c=>{
      let brief;
      try{ brief=_aiClientBrief(c, allCats); }
      catch(err){
        console.error('Справка не построилась:', c.name, err);
        brief='  Категория: '+(c.role_type||'—')+' | Оборот: '+fmtMoney(c.revenue_total||0)+' BYN\n  (данные по клиенту неполные)';
      }
      return {name:c.name, client_id:c.id, text:brief};
    });

    const header='МАРШРУТ: '+mgr+', '+dateLabel(date)+' ('+date+')\n'
      +'Менеджер едет к этим клиентам сегодня. Дай задачу по КАЖДОМУ из списка ниже.';

    await _runAIPlanRequest(header, _aiPlanSystem('day'), mgr, date, 'day', briefs);
  }catch(e){
    _aiShowPlanError(e, mgr);
  }
}

// ===== ПЛАН ОБЗВОНА =====
async function runAICallPlan(mgr){
  if(!_requireFreshStock(true))return;
  const used=_aiUsageToday();
  if(used>=AI_DAILY_LIMIT){alert('Дневной лимит ИИ исчерпан ('+AI_DAILY_LIMIT+').');return;}
  _bumpAiUsage();

  document.getElementById('aiweek-result').innerHTML='<div style="text-align:center;padding:40px;color:var(--sub)"><div style="font-size:36px;margin-bottom:12px">📞</div><div style="font-size:14px">Готовлю план обзвона для «'+mgr+'»...</div></div>';
  await new Promise(r=>setTimeout(r,50));

  try{
    const allCats=[...new Set(allPurchaseHistory.map(r=>r.category).filter(Boolean))];
    _aiClientPools={};
    const list=_criticalCallClients(mgr).slice(0,10);
    if(!list.length){
      document.getElementById('aiweek-result').innerHTML='<div class="card" style="color:var(--sub);font-size:13px">Критичных клиентов вне маршрута нет.</div>'
        +'<div style="margin-top:12px"><button onclick="pickAIDay(\''+escAttr(mgr)+'\')" style="padding:8px 14px;border:1px solid var(--border);border-radius:8px;background:none;cursor:pointer;font-size:13px">← Назад</button></div>';
      return;
    }
    const briefs=list.map(x=>{
      let brief;
      try{ brief=_aiClientBrief(x.c, allCats); }
      catch(err){ console.error('Справка не построилась:', x.c.name, err); brief='  (данные по клиенту неполные)'; }
      return {name:x.c.name, client_id:x.c.id, text:'  ['+(x.c.client_status||'—')+']\n  ⚡ ПРОБЛЕМА: '+x.crit+'\n'+brief};
    });

    const header='ОБЗВОН: менеджер '+mgr+'\n'
      +'Эти клиенты НЕ в маршруте, но с ними проблема. Нужен звонок по каждому из списка ниже.';

    await _runAIPlanRequest(header, _aiPlanSystem('call'), mgr, null, 'call', briefs);
  }catch(e){
    _aiShowPlanError(e, mgr);
  }
}

// Единая точка показа ошибки. Спиннер НИКОГДА не должен остаться навсегда:
// что бы ни упало — пользователь видит текст ошибки и кнопку «Назад».
function _aiShowPlanError(e, mgr){
  console.error('ИИ-планировщик:', e);
  const msg=(e&&e.message)?e.message:String(e);
  const hint=/quota|billing/i.test(msg)?'<div style="font-size:12px;margin-top:8px;color:var(--sub)">Закончился баланс OpenAI.</div>':'';
  const box=document.getElementById('aiweek-result');
  if(!box)return;
  box.innerHTML='<div style="background:var(--rb);border-radius:10px;padding:16px;color:var(--r)"><b>Ошибка:</b> '+esc(msg)+hint+'</div>'
    +'<div style="margin-top:12px"><button onclick="pickAIDay(\''+escAttr(mgr)+'\')" style="padding:8px 14px;border:1px solid var(--border);border-radius:8px;background:none;cursor:pointer;font-size:13px">← Назад</button></div>';
}

// СТРАХОВКА ОТ ВЕЧНОГО СПИННЕРА: если какая-то ошибка всё-таки улетит мимо всех
// try/catch (необработанный промис), окно ИИ не должно остаться крутиться —
// показываем ошибку. Это последний рубеж, а не замена нормальной обработки.
window.addEventListener('unhandledrejection', function(ev){
  const box=document.getElementById('aiweek-result');
  const modal=document.getElementById('modal-ai-week');
  if(!box||!modal||!modal.classList.contains('open'))return;
  if(!/Готовлю/.test(box.innerHTML||''))return;
  console.error('Необработанная ошибка в ИИ-планировщике:', ev.reason);
  box.innerHTML='<div style="background:var(--rb);border-radius:10px;padding:16px;color:var(--r)"><b>Ошибка:</b> '
    +esc((ev.reason&&ev.reason.message)?ev.reason.message:String(ev.reason))
    +'<div style="font-size:12px;margin-top:8px">Сообщите эту строку — по ней видно, что именно упало.</div></div>'
    +'<div style="margin-top:12px"><button onclick="openAIWeekPlan()" style="padding:8px 14px;border:1px solid var(--border);border-radius:8px;background:none;cursor:pointer;font-size:13px">← К списку менеджеров</button></div>';
});

// Одна поездка к ИИ: запрос → парсинг JSON.
async function _aiPlanCall(prompt, system){
  const res = await withTimeout(fetch('https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/dynamic-service', {
    method:'POST',
    headers:{'Content-Type':'application/json','Authorization':'Bearer '+SUPABASE_KEY},
    body: JSON.stringify({prompt, system})
  }), 75000, 'ИИ-планирование');
  const data = await res.json();
  if(data.error) throw new Error(data.error);
  const text=(data.text||'').trim().replace(/```json|```/g,'').trim();
  let list;
  try{ list=JSON.parse(text); }
  catch(e){ throw new Error('ИИ вернул неожиданный формат. Попробуйте ещё раз.'); }
  if(!Array.isArray(list)||!list.length) throw new Error('ИИ не предложил задач.');
  return list;
}

// Задача считается браком, если она не проходит SMART: нет цифр в основании,
// нет ИЗМЕРИМОГО ожидаемого результата или нет критерия выполнения. Раньше
// проверялось только наличие цифры — и проходили формулировки вроде
// «активизировать покупки, используя потенциал 9 079 BYN». Это не результат.
const _AI_WATER=/обсудить возможн|обсудить сотрудничеств|укрепить отношени|проработать клиент|наладить контакт|поддерживать (контакт|отношени)|проверить интерес|предложить актуальные модели|активизировать закупк|начать отношени|увеличить продажи$|заинтересуется|подумает/i;
function _isWateryTask(p){
  if(!p) return true;
  const task=String(p.task||''), basis=String(p.basis||p.why||''), exp=String(p.expected_result||'');
  if(!task.trim()) return true;
  if(!/\d/.test(task)) return true;              // в действии нет ни одной цифры
  if(!/\d/.test(basis)) return true;             // основание без цифр
  if(!exp.trim()) return true;                   // нет ожидаемого результата
  // Результат обязан быть измеримым: цифра ИЛИ проверяемый факт (заказ, оплата,
  // договорённость, дата). «Клиент заинтересуется» не годится.
  if(!/\d/.test(exp) && !/заказ|оплат|платёж|платеж|договорённост|договоренност|дата|подпис|заявк|отгрузк|возврат/i.test(exp)) return true;
  if(!String(p.criteria||'').trim()) return true; // нечем подтвердить выполнение
  if(_AI_WATER.test(task+' '+exp)) return true;
  return false;
}

function _proposalIsNonProduct(p){
  const txt=[p&&p.title,p&&p.task,p&&p.expected_result].join(' ').toLowerCase();
  return /погаш|оплат|задолж|договор|реквизит|подпис/.test(txt) && !/sku|ассортимент|товар|отгруз|заказ на/.test(txt);
}

// Если после проверки остатков не подтверждено ни одного SKU, товарную задачу
// ставить нельзя. Задачи с 1–2 SKU разрешены и не блокируются. При полном
// отсутствии доступных SKU CRM переводит задачу в полезную квалификацию:
// менеджер уточняет профиль клиента, заполняет «Чем занимается / ассортимент»
// и фиксирует направления для следующего персонального предложения.
function _convertWorkingTaskToProfile(p,c,confirmedCount){
  const count=Math.max(0,Number(confirmedCount)||0);
  p.items=[];
  p.title='Актуализировать профиль клиента и выявить потребность';
  p.task='1. Уточнить у ЛПР, чем фактически занимается клиент: формат торговли, ключевые товарные группы, действующие поставщики и ценовой сегмент. 2. Заполнить в карточке CRM поле «Чем занимается / ассортимент клиента». 3. Выявить и зафиксировать минимум 3 приоритетные товарные группы, по которым клиент готов рассмотреть предложение. 4. Согласовать дату подготовки персонального предложения или следующего коммерческого шага.';
  p.expected_result='В карточке CRM заполнен профиль клиента, зафиксированы минимум 3 приоритетные товарные группы и конкретная дата следующего коммерческого шага.';
  p.criteria='Заполненная карточка клиента и запись договорённости в CRM.';
  const why='Подтверждено только '+count+' SKU из актуального остатка; данных для экономически обоснованной товарной задачи недостаточно.';
  if(!String(p.basis||'').includes('данных для экономически'))p.basis=(String(p.basis||'').trim()+' '+why).trim();
  p._convertedToProfile=true;
  return p;
}
function _convertPotentialTaskToQualification(p,c,pool){
  const audit=(pool&&pool.audit)||{known:[],missing:[],stage:'—',next:'Заполнить профиль клиента.'};
  p.items=[];
  const dealStage=/ГОТОВ К СДЕЛКЕ|ДОГОВОР/.test(String(audit.stage||''));
  p.title=dealStage?'Уточнить товарный профиль, подписать договор и согласовать первую отгрузку':'Квалифицировать клиента и определить товарный профиль';
  const start=dealStage
    ?'Продолжить текущую договорённость и не начинать переговоры заново.'
    :'Уточнить у ЛПР формат торговли и чем фактически занимается клиент.';
  p.task='1. '+start+' 2. Зафиксировать в CRM основные товарные группы, действующих поставщиков, ценовой сегмент и доступное место под выкладку. 3. Определить 1–3 приоритетных направления для стартового предложения и допустимое количество SKU. 4. Согласовать конкретную дату подготовки персональной матрицы'+(dealStage?' и дату подписания договора/первой отгрузки.':'.');
  p.expected_result='В карточке CRM заполнен товарный профиль клиента, подтверждены 1–3 приоритетных направления, допустимое количество SKU и конкретная дата следующего коммерческого шага.';
  p.criteria='Заполненное поле «Чем занимается / ассортимент клиента» и запись договорённости в истории переговоров.';
  p.basis='У потенциального клиента нет закупок в 1С, а данных недостаточно для безопасного выбора товаров. Не заполнено: '+(audit.missing||[]).join('; ')+'.';
  p._potentialQualification=true;
  p._potentialAudit=audit;
  return p;
}

// v22.6.8.2: синхронизирует текст задачи с фактическим количеством SKU
// после всех проверок склада. Раньше ИИ мог написать «5 SKU», а валидатор
// оставлял 1–2 позиции и одновременно блокировал задачу. Теперь 1–2 SKU
// разрешены, а при 0 SKU остаётся коммерческий следующий шаг без выдуманного
// товарного перечня.
function _syncProposalSkuCount(p,c){
  if(!p||_proposalIsNonProduct(p))return p;
  const items=Array.isArray(p.items)?p.items:[];
  const n=items.length;
  const replaceMatrix=s=>String(s||'')
    .replace(/индивидуальную стартовую матрицу из\s+\d+\s*SKU/gi,n===1?'индивидуальную стартовую матрицу по 1 SKU':'индивидуальную стартовую матрицу из '+n+' SKU')
    .replace(/стартовую матрицу из\s+\d+\s*SKU/gi,n===1?'стартовую матрицу по 1 SKU':'стартовую матрицу из '+n+' SKU');
  if(n>0){
    p.task=replaceMatrix(p.task);
    p.expected_result=replaceMatrix(p.expected_result);
    p.basis=String(p.basis||'').replace(/(?:нужно|требуется|необходимо)\s+минимум\s+3\s+SKU[^.]*\.?/gi,'').trim();
    return p;
  }
  if(c&&c.client_status==='Потенциальный'){
    p.items=[];
    p.task='1. Продолжить переговоры с текущей стадии и получить окончательное решение клиента. 2. Согласовать перечень товаров для пробной отгрузки без обязательного минимального количества SKU. 3. Зафиксировать условия договора и конкретную дату первой отгрузки. 4. Оформить заказ либо зафиксировать причину отказа и следующую дату решения.';
    p.expected_result='Подтверждённый перечень товаров и дата первой отгрузки либо конкретное решение клиента с датой.';
    p.criteria='Заказ или договорённость по перечню и дате зафиксированы в CRM.';
    p.basis=(String(p.basis||'').replace(/(?:нужно|требуется|необходимо)\s+минимум\s+3\s+SKU[^.]*\.?/gi,'').trim()+' Свободный остаток не дал подтверждённого товарного перечня; минимальное количество SKU не является условием постановки задачи.').trim();
  }
  return p;
}

function _validateAIProposalStock(p){
  const st=_stockStatus();
  const errors=[];
  if(!st.ok)errors.push(st.reason);
  const pool=_poolForProposal(p);
  const allowed=pool?new Set((pool.items||[]).map(x=>_normSku(x.sku))):null;
  const raw=Array.isArray(p&&p.items)?p.items:[];
  const valid=[],seen=new Set();
  raw.forEach(it=>{
    const sku=_normSku(it&&it.sku);
    if(!sku){errors.push('У товара не указан SKU.');return;}
    if(seen.has(sku))return;
    seen.add(sku);
    const stock=_availBySku(sku);
    if(!stock){errors.push('SKU '+String(it.sku||'')+' отсутствует в доступном остатке Витебска.');return;}
    if(allowed && !allowed.has(sku)){errors.push('SKU '+stock.sku+' не входит в персональный набор этого клиента.');return;}
    let qty=Math.floor(Number(it.qty)||0);
    if(qty<1){errors.push('По SKU '+stock.sku+' не указано количество.');return;}
    if(qty>stock.avail){errors.push('По SKU '+stock.sku+' запрошено '+qty+' шт, доступно '+stock.avail+' шт.');return;}
    valid.push({...it,sku:stock.sku,product:stock.product||String(it.product||''),qty,avail:stock.avail,mix_kind:it.mix_kind||it.mixKind||'core',selection_reason:it.selection_reason||it.reason||''});
  });
  p.items=valid;
  const c=_aiClientForProposal(p);
  const isWorking=(c&&c.client_status==='Рабочий');
  const isPotential=(c&&c.client_status==='Потенциальный');
  if(pool&&pool.mode==='qualification'&&valid.length){errors.push('У потенциального клиента не определён товарный профиль. Случайные SKU запрещены; сначала квалификация клиента.');}
  if(isWorking&&!_proposalIsNonProduct(p)&&valid.length===0){
    // v22.7.25: рабочего клиента больше НЕЛЬЗЯ автоматически превращать
    // в квалификационную задачу «заполнить профиль». Ноль безопасных SKU —
    // это сигнал проверить историю/ABC/остаток, а не отправлять менеджеру ложную задачу.
    errors.push('Рабочий клиент: не подтверждено ни одного безопасного SKU. Проверьте историю 1С, ABC клиента/филиала и свободный остаток Витебска. Задача менеджеру не отправляется.');
    p._workingDataBlocked=true;
  }
  // Для потенциального клиента нет минимального количества SKU: 1–2 позиции
  // допустимы. При 0 SKU сохраняется задача на согласование перечня и даты.
  _syncProposalSkuCount(p,c);
  p._stockErrors=errors;
  p._stockOk=errors.length===0;
  return p;
}
function _proposalItemsText(p){
  return (Array.isArray(p&&p.items)?p.items:[]).map((x,i)=>{
    const kind=(x.mix_kind||x.mixKind)==='cross'?'ДОПРОДАЖА 30%':'ОСНОВНОЙ 70%';
    const why=x.selection_reason||x.reason||'';
    return (i+1)+'. ['+kind+'] ['+x.sku+'] '+x.product+' — '+x.qty+' шт (доступно '+x.avail+')'+(why?' · Почему выбран: '+why:'');
  }).join('\n');
}


// Финальная страховка от одинаковых наборов. ИИ может проигнорировать текстовую
// инструкцию, поэтому CRM сама заполняет недостающие позиции из персонального
// пула клиента и старается не использовать один и тот же SKU у всего маршрута.
function _personalizeAIProposalItems(list){
  const used={};
  (list||[]).forEach(p=>{
    const pool=_poolForProposal(p);
    const c=_aiClientForProposal(p);
    if(!pool||!c)return;
    if(pool.mode==='qualification'||_proposalIsNonProduct(p)){
      if(c.client_status==='Потенциальный'){
        p._potentialAudit=pool.audit||null;
        if(pool.mode==='qualification')_convertPotentialTaskToQualification(p,c,pool);
      }
      return;
    }
    if(c.client_status==='Рабочий'&&(pool.items||[]).length===0){
      p._workingDataBlocked=true;
      p._workingDataIssue='Для рабочего клиента нет безопасного персонального SKU-пула после проверки истории, ABC и остатка Витебска.';
      return;
    }
    if(c.client_status==='Потенциальный')p._potentialAudit=pool.audit||null;
    if(c.client_status==='Рабочий')p._workingAudit=pool.audit||null;
    const target=c.client_status==='Рабочий'?Math.min(10,(pool.items||[]).length):Math.min(5,Math.max(3,(pool.items||[]).length));
    const candidates=(pool.items||[]).slice().sort((a,b)=>((used[_normSku(a.sku)]||0)-(used[_normSku(b.sku)]||0))||((b.score||0)-(a.score||0)));
    const items=[],perCat={},chosenSku=new Set();
    const pushItem=(a,mix)=>{
      if(!a||items.length>=target||chosenSku.has(_normSku(a.sku)))return false;
      const cat=a.cat||'—';
      if(c.client_status==='Рабочий'&&(perCat[cat]||0)>=4)return false;
      const qty=c.client_status==='Рабочий'?(a.avail>=10?2:1):1;
      items.push({sku:a.sku,product:a.product,qty:Math.min(qty,a.avail),avail:a.avail,cat,subgroup:a.subgroup||a.growthSubgroup||'',growthKind:a.growthKind||'',mix_kind:mix,selection_reason:a.reason||''});
      perCat[cat]=(perCat[cat]||0)+1;chosenSku.add(_normSku(a.sku));return true;
    };
    if(c.client_status==='Рабочий'){
      const core=candidates.filter(a=>(a.mixKind||a.mix_kind||a.growthKind)!=='cross');
      const cross=candidates.filter(a=>(a.mixKind||a.mix_kind||a.growthKind)==='cross');
      // Минимум 70% основы, максимум 30% допродажи. Недостающие позиции
      // добираются только основой — случайной допродажей список не заполняем.
      core.slice(0,7).forEach(a=>pushItem(a,'core'));
      cross.forEach(a=>{
        const crossN=items.filter(x=>x.mix_kind==='cross').length;
        if(items.length<target&&(crossN+1)/(items.length+1)<=0.30)pushItem(a,'cross');
      });
      core.slice(7).forEach(a=>{if(items.length<target)pushItem(a,'core');});
    }else{
      candidates.forEach(a=>{if(items.length<target)pushItem(a,'core');});
    }
    p._itemsAdjusted=true;
    p.items=items;
    items.forEach(x=>{const k=_normSku(x.sku);used[k]=(used[k]||0)+1;});
    if(p._itemsAdjusted){
      if(c.client_status==='Рабочий'){
        const actions=[];
        const chosen=items.map(it=>(pool.items||[]).find(x=>_normSku(x.sku)===_normSku(it.sku))).filter(Boolean);
        const seasonN=chosen.filter(x=>x.growthKind==='season').length;
        const lostN=chosen.filter(x=>x.growthKind==='lost').length;
        const depth=[...new Set(chosen.filter(x=>x.growthKind==='depth').map(x=>(x.growthGroup||x.cat)+' → '+(x.growthSubgroup||x.subgroup)).filter(Boolean))];
        const subs=[...new Set(chosen.filter(x=>x.growthKind==='subgroup').map(x=>(x.growthGroup||x.cat)+' → '+(x.growthSubgroup||x.subgroup)).filter(Boolean))];
        const groups=[...new Set(chosen.filter(x=>x.growthKind==='cross').map(x=>x.growthGroup||x.cat).filter(Boolean))];
        actions.push('Сопоставить маст-лист клиента со всем прайсом компании ('+(pool.audit?pool.audit.priceSkuCount:allPrice.length)+' позиций) и презентовать выбранные точки роста из блока «Товары из остатка».');
        if(seasonN)actions.push('Повторить сезонную закупку по '+seasonN+' SKU, которые клиент уже продавал.');
        if(lostN)actions.push('Восстановить '+lostN+' потерянных SKU и зафиксировать причину остановки по каждой позиции.');
        if(depth.length)actions.push('Углубить действующие подгруппы: '+depth.join(', ')+'.');
        if(subs.length)actions.push('Ввести отсутствующие подгруппы внутри действующих групп: '+subs.join(', ')+'.');
        if(groups.length)actions.push('Согласовать релевантную допродажу (не более 30% набора): '+groups.join(', ')+'.');
        actions.push('Получить заказ по конкретным SKU из блока «Товары из остатка» и оформить его в 1С; при отказе зафиксировать решение по каждому направлению.');
        p.task=actions.slice(0,5).map((x,i)=>(i+1)+'. '+x).join(' ');
      }else{
        const cats=(pool.categories||[]).join(', ')||'согласованные товарные группы';
        if(items.length){
          p.task='1. '+String(pool.action||'Продолжить переговоры с текущей стадии.')+' 2. Презентовать индивидуальную стартовую матрицу из '+items.length+' SKU по направлениям: '+cats+'. 3. Согласовать финальный перечень, условия договора и дату первой отгрузки. 4. Оформить заказ либо зафиксировать причину отказа и следующую дату решения.';
        }else{
          p.task='1. '+String(pool.action||'Продолжить переговоры с текущей стадии.')+' 2. Согласовать перечень товаров для пробной отгрузки без обязательного минимального количества SKU. 3. Зафиксировать условия договора и дату первой отгрузки. 4. Оформить заказ либо зафиксировать причину отказа и следующую дату решения.';
        }
      }
    }
    const note=pool.source;
    if(note&&!String(p.basis||'').includes('Персональн'))p.basis=(String(p.basis||'').trim()+' Персональный подбор: '+note).trim();
  });
  return list;
}

// Общий запрос к ИИ + автоматическая переделка водянистых задач.
// Запрос к ИИ ПАЧКАМИ. ПОЧЕМУ: после перехода на SMART модель пишет по каждому
// клиенту 7 полей вместо двух. На 14 клиентах ответ вырос в разы, и gpt-4o-mini
// перестал укладываться в таймаут («Превышено время ожидания»). Один огромный
// запрос заменён на несколько коротких: каждая пачка отвечает быстро, а
// руководитель видит прогресс, а не молчащий спиннер.
const AI_BATCH_SIZE = 5;

async function _runAIPlanRequest(header, system, mgr, date, mode, briefs){
  // briefs: [{name, text}] — справка по каждому клиенту.
  const box=()=>document.getElementById('aiweek-result');
  const progress=(doneN,total,icon)=>{
    const b=box(); if(!b)return;
    const pct=Math.round(doneN/total*100);
    b.innerHTML='<div style="text-align:center;padding:36px 20px;color:var(--sub)">'
      +'<div style="font-size:36px;margin-bottom:12px">'+icon+'</div>'
      +'<div style="font-size:14px">Готовлю задачи: '+doneN+' из '+total+' клиентов</div>'
      +'<div style="margin:14px auto 0;max-width:260px;height:6px;background:var(--border);border-radius:99px;overflow:hidden">'
        +'<div style="width:'+pct+'%;height:100%;background:var(--a);transition:width .3s"></div></div>'
      +'<div style="font-size:11px;margin-top:10px">Разбил на части, чтобы не упереться в таймаут</div>'
      +'</div>';
  };

  try{
    const icon = (mode==='call') ? '📞' : '🎯';
    const total=briefs.length;
    let list=[];

    // Пачками по AI_BATCH_SIZE клиентов. Если одна пачка упала — не роняем весь
    // план: помечаем этих клиентов и идём дальше. Лучше 10 задач из 14, чем ноль.
    for(let i=0;i<total;i+=AI_BATCH_SIZE){
      const chunk=briefs.slice(i,i+AI_BATCH_SIZE);
      progress(i,total,icon);
      const block=chunk.map((b,k)=>(i+k+1)+'. '+b.name+'\n'+b.text).join('\n\n');
      const prompt=header+'\n\n'+block;
      try{
        const part=await _aiPlanCall(prompt, system);
        list=list.concat(Array.isArray(part)?part:[]);
      }catch(err){
        console.error('Пачка клиентов не обработана:', err);
        chunk.forEach(b=>list.push({client:b.name, type:(mode==='call'?'звонок':'визит'),
          task:'ИИ не ответил по этому клиенту — сформулируйте задачу вручную.',
          basis:'', expected_result:'', criteria:'', priority:'средний', _weak:true}));
      }
    }
    progress(total,total,icon);

    if(!list.length) throw new Error('ИИ не предложил задач.');

    // ВТОРОЙ ПРОХОД: задачи, не прошедшие SMART, возвращаем модели вместе со
    // справкой и требуем переписать. Переделку тоже гоним пачками.
    const badIdx=list.map((p,ix)=>_isWateryTask(p)?ix:-1).filter(ix=>ix>=0);
    if(badIdx.length){
      const briefByName={};
      briefs.forEach(b=>{ briefByName[String(b.name).trim().toLowerCase()]=b.text; });
      for(let i=0;i<badIdx.length;i+=AI_BATCH_SIZE){
        const chunk=badIdx.slice(i,i+AI_BATCH_SIZE).map(ix=>list[ix]);
        // Клиентов, по которым ИИ вообще не ответил, переделывать нечем — они
        // уже помечены и ждут ручной формулировки.
        const redo=chunk.filter(p=>!p._weak||p.basis);
        if(!redo.length) continue;
        try{
          const fixPrompt='Ты уже дал план, но эти задачи НЕ ПРОШЛИ SMART: нет измеримого ожидаемого результата, нет критерия выполнения или нет цифр в основании. Это брак.\n\n'
            +'СПРАВКА ПО КЛИЕНТАМ (все цифры здесь):\n\n'
            +redo.map(p=>'· '+p.client+'\n'+(briefByName[String(p.client||'').trim().toLowerCase()]||'  (справка не найдена)')).join('\n\n')+'\n\n'
            +'ЗАБРАКОВАННЫЕ ЗАДАЧИ:\n'
            +redo.map(p=>'· '+p.client+': "'+(p.task||'')+'" | результат: "'+(p.expected_result||'—')+'" | критерий: "'+(p.criteria||'—')+'"').join('\n')+'\n\n'
            +'Перепиши ТОЛЬКО эти задачи. В каждой обязательны: цифры в основании, ИЗМЕРИМЫЙ expected_result (сумма BYN, дата оплаты, количество позиций) и criteria (подтверждение: заказ в 1С, платёж, фото выкладки). '
            +'Верни строго JSON-массив в том же формате, только по перечисленным клиентам.';
          const fixed=await _aiPlanCall(fixPrompt, system);
          const byName={};
          (Array.isArray(fixed)?fixed:[]).forEach(f=>{ if(f&&f.client) byName[String(f.client).trim().toLowerCase()]=f; });
          list=list.map(p=>{
            if(!_isWateryTask(p)) return p;
            const f=byName[String(p.client||'').trim().toLowerCase()];
            return f ? Object.assign({}, f, {_fixed:true}) : Object.assign({}, p, {_weak:true});
          });
        }catch(err){
          console.error('Переделка пачки не удалась:', err);
        }
      }
      list=list.map(p=>_isWateryTask(p)?Object.assign({},p,{_weak:true}):p);
    }

    // v22.7.26: сохраняем связь ответа ИИ с той карточкой клиента, по которой
    // строилась справка. Это защищает Потенциального клиента от выбора соседней
    // одноимённой/объединённой Рабочей карточки на финальной проверке.
    const briefClientId=new Map();
    (briefs||[]).forEach(b=>{const k=_coreToken(b&&b.name);if(k&&b&&b.client_id&&!briefClientId.has(k))briefClientId.set(k,String(b.client_id));});
    list.forEach(p=>{const id=briefClientId.get(_coreToken(p&&p.client));if(id)p._client_id=id;});
    list=_personalizeAIProposalItems(list);
    list=list.map(_validateAIProposalStock);
    _aiWeekProposals=list;
    _aiLastBlock=briefs.map((b,i)=>(i+1)+'. '+b.name+'\n'+b.text).join('\n\n');
    renderAIWeekProposals(mgr, date, mode);
  }catch(e){
    try{ localStorage.setItem('crm_ai_usage', JSON.stringify({date:TODAY, count:Math.max(0,_aiUsageToday()-1)})); }catch(_){}
    _aiShowPlanError(e, mgr);
  }
}

// ===== СВЕРКА ПЛАН / ФАКТ (для руководителя) =====
// Проблема, которую это решает: менеджер может закрыть задачу, поставив
// «результат достигнут», а в факте написать «клиент подумает». Формально
// задача выполнена, реально — нет. ИИ сравнивает ожидаемый результат с
// фактическим и помечает такие задачи. Проверяем только те, где менеджер
// заявил «достигнуто» — где он сам признал провал, проверять нечего.
async function runAIResultCheck(){
  if(currentProfile?.role!=='boss'){alert('Сверка доступна только руководителю.');return;}

  const cand=allTasks.filter(t=>t.done && t.result_achieved==='yes' && t.expected_result && (t.fact_result||t.done_comment) && !t.ai_checked_at);
  if(!cand.length){alert('Нет закрытых задач, требующих сверки.\n\nПроверяются задачи, где менеджер указал «результат достигнут» и заполнен плановый результат.');return;}

  const used=_aiUsageToday();
  if(used>=AI_DAILY_LIMIT){alert('Дневной лимит ИИ исчерпан ('+AI_DAILY_LIMIT+').');return;}
  _bumpAiUsage();

  const batch=cand.slice(0,20);
  const btn=document.getElementById('check-closed-btn');
  if(btn){btn.disabled=true;btn.textContent='🔍 Сверяю '+batch.length+'...';}

  const system='Ты — руководитель отдела продаж. Тебе дают ПЛАНОВЫЙ результат задачи и ФАКТИЧЕСКИЙ отчёт менеджера. '
    +'Твоя работа — понять, действительно ли результат достигнут, или задача закрыта формально.\n\n'
    +'Считай результат НЕ достигнутым, если в факте: обещания вместо действий («клиент подумает», «обещал заказать»), '
    +'нет суммы/заказа/оплаты, когда они были в плане, или факт вообще не относится к плану.\n'
    +'Считай достигнутым, если факт подтверждает плановый результат конкретикой (заказ, сумма, дата оплаты, договорённость).\n\n'
    +'ФОРМАТ — строго JSON-массив, без markdown:\n'
    +'[{"id":"id задачи","verdict":"achieved|not_achieved|unclear","note":"одно предложение: чего не хватает","corrective":"корректирующая задача, если не достигнут, иначе пустая строка"}]';

  try{
    const block=batch.map(t=>{
      const c=allClients.find(x=>x.id===t.client_id);
      return 'ID: '+t.id+'\nКлиент: '+((c&&c.name)||'—')
        +'\nЗАДАЧА: '+String(t.text||'').replace(/\n/g,' ')
        +'\nПЛАНОВЫЙ РЕЗУЛЬТАТ: '+t.expected_result
        +(t.criteria?'\nКРИТЕРИЙ: '+t.criteria:'')
        +'\nФАКТ ОТ МЕНЕДЖЕРА: '+(t.fact_result||t.done_comment)
        +(t.proof?'\nПОДТВЕРЖДЕНИЕ: '+t.proof:'\nПОДТВЕРЖДЕНИЕ: не указано');
    }).join('\n\n');

    const list=await _aiPlanCall('Проверь, достигнут ли результат по каждой задаче.\n\n'+block, system);
    let bad=0;
    for(const r of (Array.isArray(list)?list:[])){
      const t=allTasks.find(x=>x.id===r.id);
      if(!t)continue;
      const upd={ai_check:r.verdict||'unclear', ai_check_note:r.note||null, ai_checked_at:new Date().toISOString()};
      await db.from('tasks').update(upd).eq('id',t.id);
      Object.assign(t,upd);
      if(r.verdict==='not_achieved'){
        bad++;
        // Корректирующую задачу НЕ создаём молча — только предлагаем.
        t._corrective=r.corrective||'';
      }
    }
    renderTasks();buildDashboard();
    alert(bad
      ? '⚠️ Формально закрыто, но результат НЕ достигнут: '+bad+' задач(и).\n\nСмотрите фильтр «⚠️ Закрыты без результата».'
      : '✅ Проверено '+batch.length+' задач. Все результаты подтверждены.');
  }catch(e){
    alert('Сверка не удалась: '+(e.message||e));
  }finally{
    if(btn){btn.disabled=false;btn.textContent='🔍 Сверить план/факт';}
  }
}

function _workingAuditHtml(p){
  const a=p&&p._workingAudit;
  if(!a)return '';
  const points=[];
  (a.depth||[]).slice(0,3).forEach(x=>points.push('Углубить: '+x.masterCat+' → '+x.subgroup+' ('+x.skuCount+' доступных SKU)'));
  (a.missingSubgroups||[]).slice(0,3).forEach(x=>points.push('Добавить подгруппу: '+x.masterCat+' → '+x.subgroup+' ('+x.skuCount+' SKU)'));
  (a.relatedGroups||[]).slice(0,2).forEach(x=>points.push('Новая связанная группа: '+x.category+' — '+x.reasons.join(', ')));
  return '<div style="margin-top:7px;padding:9px 10px;border:1px solid #93C5FD;background:#EFF6FF;border-radius:8px;font-size:11px;line-height:1.5;color:#1E3A8A">'
    +'<div style="font-weight:700;margin-bottom:4px">👁 Анализ полного прайса компании</div>'
    +'<div><b>Каталог:</b> '+a.priceSkuCount+' позиций · доступно в Витебске '+a.availableSkuCount+' SKU</div>'
    +'<div><b>Маст-лист клиента:</b> '+a.clientCategoryCount+' групп · '+a.clientSubgroupCount+' подгрупп</div>'
    +(points.length?'<div style="margin-top:4px"><b>Лучшие точки роста:</b><br>'+points.map(x=>'• '+esc(x)).join('<br>')+'</div>':'<div style="margin-top:4px">Дополнительные точки роста по каталогу не подтверждены.</div>')
    +'</div>';
}

function _potentialAuditHtml(p){
  const a=p&&p._potentialAudit;
  if(!a)return '';
  const ok=!!a.complete;
  const bg=ok?'#F0FDF4':'#FFF7ED', border=ok?'#86EFAC':'#FDBA74', color=ok?'#166534':'#9A3412';
  const known=(a.known||[]).length?(a.known||[]).map(x=>'• '+esc(x)).join('<br>'):'• Подтверждённых данных пока недостаточно';
  const missing=(a.missing||[]).length?(a.missing||[]).map(x=>'• '+esc(x)).join('<br>'):'• Критичных пробелов нет';
  return '<div style="margin-top:7px;padding:9px 10px;border:1px solid '+border+';background:'+bg+';border-radius:8px;font-size:11px;line-height:1.5;color:'+color+'">'
    +'<div style="font-weight:700;margin-bottom:4px">👁 Профиль потенциального клиента: '+esc(a.label||'—')+'</div>'
    +'<div><b>Этап:</b> '+esc(a.stage||'—')+'</div>'
    +'<div style="margin-top:4px"><b>Что известно:</b><br>'+known+'</div>'
    +'<div style="margin-top:4px"><b>Что нужно уточнить:</b><br>'+missing+'</div>'
    +'<div style="margin-top:4px"><b>Следующий этап:</b> '+esc(a.next||'—')+'</div>'
    +'</div>';
}


let _aiMarkdownClientRowsV236206=new Map();
let _aiMarkdownClientChoiceV236206=new Map();
let _aiMarkdownClientKeyV236206='';
let _aiMarkdownClientFlightV236206=null;
let _aiMarkdownClientLoadErrorV236206='';
const _aiMarkdownClientApproveFlightV236206=new Set();

function _aiMarkdownMoneyV236206(v){
  const n=Number(v||0);
  return n.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' BYN';
}
function _aiMarkdownShortV236206(v,n=240){
  const s=String(v||'').replace(/\s+/g,' ').trim();
  return s.length>n?s.slice(0,n)+'…':s;
}
function _aiMarkdownExistingTaskV236206(clientId){
  return allTasks.find(t=>String(t.client_id||'')===String(clientId||'')&&t.source==='markdown_sale'&&!t.done);
}
function _aiMarkdownClientHtmlV236206(clientRow,mgr,date,mode){
  if(!clientRow?.id)return '';
  const cid=String(clientRow.id);
  const existing=_aiMarkdownExistingTaskV236206(cid);
  if(existing){
    return '<div style="margin-top:8px;padding:10px 11px;border:1px solid #93C5FD;background:#EFF6FF;border-radius:9px;font-size:11px;line-height:1.5;color:#1E3A8A">'
      +'<div style="font-weight:800">♻️ Уценка · уже в работе</div>'
      +'<div style="margin-top:3px">'+esc(String(existing.title||existing.text||'Задача по Уценке уже поставлена'))+'</div>'
      +'</div>';
  }
  if(_aiMarkdownClientLoadErrorV236206){
    return '<div style="margin-top:8px;padding:10px 11px;border:1px solid #FDE68A;background:#FFFBEB;border-radius:9px;font-size:11px;line-height:1.5;color:#92400E">'
      +'<div style="font-weight:800">♻️ Уценка · не удалось проверить</div>'
      +'<div style="margin-top:3px">'+esc(_aiMarkdownClientLoadErrorV236206)+'</div>'
      +'</div>';
  }
  if(!_aiMarkdownClientRowsV236206.has(cid)){
    return '<div style="margin-top:8px;padding:10px 11px;border:1px solid #D1FAE5;background:#F0FDF4;border-radius:9px;font-size:11px;line-height:1.5;color:#166534">'
      +'<div style="font-weight:800">♻️ Уценка · проверяю по этому клиенту…</div>'
      +'<div style="margin-top:3px">Сопоставляю маст-лист, историю закупок и готовые экземпляры с утверждённой ценой и фото.</div>'
      +'</div>';
  }
  const row=_aiMarkdownClientRowsV236206.get(cid)||{};
  const candidates=Array.isArray(row.candidates)?row.candidates:[];
  if(!candidates.length){
    return '<div style="margin-top:8px;padding:10px 11px;border:1px solid #E5E7EB;background:#F8FAFC;border-radius:9px;font-size:11px;line-height:1.5;color:#64748B">'
      +'<div style="font-weight:800;color:#334155">♻️ Уценка · подходящей позиции сейчас нет</div>'
      +'<div style="margin-top:3px">Готовые экземпляры есть, но под маст-лист / историю именно этого клиента релевантная позиция не подтверждена.</div>'
      +'</div>';
  }
  let idx=Number(_aiMarkdownClientChoiceV236206.get(cid)||0);
  if(idx<0||idx>=candidates.length)idx=0;
  const x=candidates[idx]||candidates[0];
  const busy=_aiMarkdownClientApproveFlightV236206.has(cid);
  return '<div style="margin-top:8px;padding:10px 11px;border:1px solid #86EFAC;background:#F0FDF4;border-radius:9px;font-size:11px;line-height:1.5;color:#166534">'
    +'<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">'
      +'<div style="flex:1;min-width:220px">'
        +'<div style="font-weight:800">♻️ Уценка · рекомендация по клиенту</div>'
        +'<div style="margin-top:3px"><b>'+esc(x.article||'—')+'</b> · '+esc(x.nomenclature||'—')+' · <b>1 шт.</b></div>'
        +'<div style="margin-top:2px">Цена: <b>'+_aiMarkdownMoneyV236206(x.final_price)+'</b>'
          +(Number(x.discount_pct||0)>0?' · скидка <b>'+Number(x.discount_pct).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%</b>':'')
          +' · фото <b>'+Number(x.photo_count||0)+'</b></div>'
        +'<div style="margin-top:2px"><b>Почему подходит:</b> '+esc(x.match_reason||'Совпадает с ассортиментом клиента')+'</div>'
        +(x.condition_comment?'<div style="margin-top:3px"><b>Состояние:</b> '+esc(_aiMarkdownShortV236206(x.condition_comment))+'</div>':'')
        +'<div style="margin-top:4px;color:#15803D">Отдельная SMART-рекомендация внутри карточки этого клиента. Руководитель решает, ставить её в работу или нет.</div>'
      +'</div>'
      +'<div style="display:flex;gap:5px;flex-wrap:wrap">'
        +'<button '+(busy?'disabled ':'')+'onclick="approveAIMarkdownClientV236206(\''+escAttr(cid)+'\',\''+escAttr(String(x.item_id||''))+'\',\''+escAttr(mgr)+'\',\''+escAttr(date||'')+'\',\''+escAttr(mode||'')+'\')" style="padding:6px 10px;background:var(--g);color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;opacity:'+(busy?'.55':'1')+'">'+(busy?'⏳ Ставлю…':'✓ Уценку в работу')+'</button>'
        +(candidates.length>1?'<button onclick="nextAIMarkdownClientV236206(\''+escAttr(cid)+'\',\''+escAttr(mgr)+'\',\''+escAttr(date||'')+'\',\''+escAttr(mode||'')+'\')" style="padding:6px 9px;background:#fff;border:1px solid #86EFAC;border-radius:6px;font-size:11px;cursor:pointer;white-space:nowrap">↻ Другая</button>':'')
      +'</div>'
    +'</div>'
  +'</div>';
}
async function _ensureAIMarkdownClientV236206(mgr,date,mode){
  if(currentProfile?.role!=='boss')return;
  const clients=[];
  const seen=new Set();
  (_aiWeekProposals||[]).forEach(p=>{
    const cr=_aiClientForProposal(p);
    if(cr?.id&&!seen.has(String(cr.id))){seen.add(String(cr.id));clients.push(cr);}
  });
  const ids=clients.map(x=>String(x.id));
  const key=ids.slice().sort().join('|');
  if(!ids.length)return;
  if(key===_aiMarkdownClientKeyV236206&&_aiMarkdownClientRowsV236206.size)return;
  if(_aiMarkdownClientFlightV236206&&key===_aiMarkdownClientKeyV236206)return _aiMarkdownClientFlightV236206;
  _aiMarkdownClientKeyV236206=key;
  _aiMarkdownClientRowsV236206=new Map();
  _aiMarkdownClientChoiceV236206=new Map();
  _aiMarkdownClientLoadErrorV236206='';
  const call=()=>db.rpc('markdown_ai_client_recommendations_v236206',{p_client_ids:ids});
  _aiMarkdownClientFlightV236206=(async()=>{
    const out=typeof window.crmAuthRetryV236166==='function'?await window.crmAuthRetryV236166(call):await call();
    if(out?.error)throw out.error;
    const rows=Array.isArray(out?.data?.rows)?out.data.rows:[];
    const byId=new Map(rows.map(r=>[String(r.client_id),r]));
    const used=new Set();
    clients.forEach(cr=>{
      const cid=String(cr.id),row=byId.get(cid)||{client_id:cid,client_name:cr.name,candidates:[]};
      const list=Array.isArray(row.candidates)?row.candidates:[];
      let pick=0;
      if(list.length){
        const free=list.findIndex(x=>!used.has(String(x.item_id)));
        pick=free>=0?free:0;
        if(list[pick]?.item_id)used.add(String(list[pick].item_id));
      }
      _aiMarkdownClientRowsV236206.set(cid,row);
      _aiMarkdownClientChoiceV236206.set(cid,pick);
    });
  })().catch(e=>{
    _aiMarkdownClientLoadErrorV236206=String(e?.message||e||'Ошибка загрузки Уценки');
  }).finally(()=>{
    _aiMarkdownClientFlightV236206=null;
    if(document.getElementById('modal-ai-week')?.classList.contains('open')){
      renderAIWeekProposals(mgr,date,mode);
    }
  });
  return _aiMarkdownClientFlightV236206;
}
function nextAIMarkdownClientV236206(clientId,mgr,date,mode){
  const row=_aiMarkdownClientRowsV236206.get(String(clientId))||{};
  const list=Array.isArray(row.candidates)?row.candidates:[];
  if(list.length<2)return;
  const cur=Number(_aiMarkdownClientChoiceV236206.get(String(clientId))||0);
  _aiMarkdownClientChoiceV236206.set(String(clientId),(cur+1)%list.length);
  renderAIWeekProposals(mgr,date,mode);
}
async function approveAIMarkdownClientV236206(clientId,itemId,mgr,date,mode){
  const cid=String(clientId||'');
  if(!cid||!itemId||_aiMarkdownClientApproveFlightV236206.has(cid))return;
  const due=(mode==='call')?monthEndDate(TODAY):(date||TODAY);
  _aiMarkdownClientApproveFlightV236206.add(cid);
  renderAIWeekProposals(mgr,date,mode);
  try{
    const call=()=>db.rpc('markdown_ai_assign_client_v236206',{p_client_id:cid,p_item_id:itemId,p_due_date:due});
    const out=typeof window.crmAuthRetryV236166==='function'?await window.crmAuthRetryV236166(call):await call();
    if(out?.error)throw out.error;
    const data=out?.data||{};
    if(!data.ok)throw new Error(data.reason||'Не удалось поставить Уценку');
    if(data.task&&!allTasks.some(t=>String(t.id)===String(data.task.id)))allTasks.unshift(data.task);
    _aiMarkdownClientRowsV236206.delete(cid);
    _aiMarkdownClientChoiceV236206.delete(cid);
    try{renderTasks();buildDashboard();updateTasksAlertDot();}catch(_){}
  }catch(e){
    alert('Не удалось поставить Уценку по клиенту: '+(e?.message||e));
    _aiMarkdownClientKeyV236206='';
  }finally{
    _aiMarkdownClientApproveFlightV236206.delete(cid);
    renderAIWeekProposals(mgr,date,mode);
  }
}
window.approveAIMarkdownClientV236206=approveAIMarkdownClientV236206;
window.nextAIMarkdownClientV236206=nextAIMarkdownClientV236206;

function renderAIWeekProposals(mgr, date, mode){
  const list=_aiWeekProposals;
  const isCall = mode==='call';
  const pending=list.filter(p=>!p._done).length;
  const title = isCall
    ? '📞 Обзвон · '+mgr
    : '🚗 '+dateLabel(date)+' · '+mgr;

  const html=_stockStatusHtml()+'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap">'
      +'<div style="font-size:14px;font-weight:700">'+title+'</div>'
      +'<button onclick="pickAIDay(\''+escAttr(mgr)+'\')" style="padding:5px 10px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:12px">← Назад</button>'
    +'</div>'
    +'<div style="font-size:12px;color:var(--sub);margin-bottom:8px">'+list.length+' задач'
      +(isCall?' · срок — до конца месяца ('+monthEndDate(TODAY)+')':' · срок — день визита ('+date+')')
      +(list.filter(p=>p._weak).length?' · ⚠️ '+list.filter(p=>p._weak).length+' слабых (нет цифр)':'')
      +'</div>'
    +(_aiLastBlock?'<div style="margin-bottom:10px"><button onclick="toggleAiBrief()" style="padding:4px 9px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px;color:var(--sub)">🔍 Данные, которые видел ИИ</button>'
      +'<pre id="aiweek-brief" style="display:none;margin-top:8px;background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:10px;font-size:11px;line-height:1.45;white-space:pre-wrap;max-height:260px;overflow:auto">'+esc(_aiLastBlock)+'</pre></div>':'')
    +(pending?'<div style="margin-bottom:12px"><button onclick="approveAllAIWeek(\''+escAttr(mgr)+'\',\''+(date||'')+'\',\''+(mode||'')+'\')" style="padding:8px 14px;background:var(--g);color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer">✅ Утвердить все ('+pending+')</button></div>':'')
    +list.map((p,i)=>{
      if(p._done){const doneClient=_aiClientForProposal(p);return '<div class="card" style="margin-bottom:8px;padding:10px 12px;opacity:0.75"><div style="font-size:13px">✅ '+p.client+' — основная задача поставлена</div>'+_aiMarkdownClientHtmlV236206(doneClient,mgr,date,mode)+'</div>';}
      const hi=(p.priority||'').toLowerCase().includes('высок');
      const clientRow=_aiClientForProposal(p);
      const clientStatus=(clientRow&&clientRow.client_status)||'Не указан';
      const statusTag=clientStatus==='Рабочий'
        ?'<span class="tag tag-g" title="Действующий клиент с историей закупок">Рабочий</span>'
        :clientStatus==='Потенциальный'
          ?'<span class="tag tag-m" title="Клиент в разработке, первая отгрузка ещё не подтверждена">Потенциальный</span>'
          :'<span class="tag tag-gray">Статус не указан</span>';
      // SMART-карточка: руководитель видит не только «что сделать», но и на чём
      // задача основана, какой результат ожидается и чем он подтверждается.
      // Любое поле можно поправить ДО постановки — ИИ предлагает, решает человек.
      const prio=(p.priority||'средний').toLowerCase();
      const prioTag=prio.includes('высок')?'<span class="tag tag-r">высокий</span>'
        :prio.includes('низк')?'<span class="tag tag-gray">низкий</span>'
        :'<span class="tag tag-g">средний</span>';
      const fld=(icon,label,val)=>val?'<div style="font-size:12px;margin-top:3px;line-height:1.45"><span style="color:var(--sub)">'+icon+' '+label+':</span> '+esc(String(val))+'</div>':'';
      return '<div class="card" style="margin-bottom:8px;padding:10px 12px;'+(hi?'border-left:3px solid var(--r)':'')+'">'
        +'<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">'
          +'<div style="flex:1;min-width:200px">'
            +'<div style="font-size:13px;font-weight:600">'+p.client+' '+statusTag+' '+prioTag
              +(p._weak?' <span class="tag tag-g" title="ИИ не смог дать конкретику — проверьте данные по клиенту">⚠️ не по SMART</span>':'')
              +(p._fixed?' <span class="tag tag-m" title="Задача не прошла SMART и была переписана ИИ">✍️ переделано</span>':'')
              +'</div>'
            +(p.title?'<div style="font-size:13px;font-weight:600;margin-top:4px;color:var(--a)">🎯 Цель: '+esc(String(p.title))+'</div>':'')
            +(clientStatus==='Потенциальный'?_potentialAuditHtml(p):clientStatus==='Рабочий'?_workingAuditHtml(p):'')
            +_aiMarkdownClientHtmlV236206(clientRow,mgr,date,mode)
            +'<div style="font-size:13px;margin-top:5px;line-height:1.5"><span style="color:var(--sub)">🛠 Действия:</span> '+esc(String(p.task||''))+'</div>'
            +((p.items&&p.items.length)?'<div style="font-size:12px;margin-top:5px;line-height:1.5"><span style="color:var(--sub)">📦 Товары к согласованию · основной ≥70% / допродажа ≤30%:</span><br>'+esc(_proposalItemsText(p)).replace(/\n/g,'<br>')+'</div>':'')
            +((p._stockErrors&&p._stockErrors.length)?'<div style="margin-top:7px;padding:7px 9px;border-radius:7px;background:#FEF2F2;color:#B91C1C;font-size:11px;line-height:1.4">⛔ '+p._stockErrors.map(esc).join('<br>⛔ ')+'</div>':'')
            +fld('📌','Плановый результат',p.expected_result)
            +fld('✔️','Подтверждение',p.criteria)
            +fld('⏰','Срок',isCall?('до '+dateLabel(monthEndDate(TODAY))):dateLabel(date))
            +fld('📊','Почему ИИ предлагает',p.basis||p.why)
          +'</div>'
          +'<div style="display:flex;gap:4px;flex-wrap:wrap">'
            +'<button '+((p._stockErrors&&p._stockErrors.length)?'disabled title="Исправьте товарные позиции" ':'')+'onclick="approveAIWeekTask('+i+',\''+escAttr(mgr)+'\',\''+(date||'')+'\',\''+(mode||'')+'\')" style="padding:5px 10px;background:var(--g);color:#fff;border:none;border-radius:6px;font-size:11px;cursor:'+((p._stockErrors&&p._stockErrors.length)?'not-allowed':'pointer')+';opacity:'+((p._stockErrors&&p._stockErrors.length)?'.45':'1')+';white-space:nowrap">✓ В работу</button>'
            +'<button onclick="editAIProposal('+i+',\''+escAttr(mgr)+'\',\''+(date||'')+'\',\''+(mode||'')+'\')" style="padding:5px 10px;background:none;border:1px solid var(--border);border-radius:6px;font-size:11px;cursor:pointer;white-space:nowrap">✏️ Изменить</button>'
            +'<button onclick="rejectAIWeekTask('+i+',\''+escAttr(mgr)+'\',\''+(date||'')+'\',\''+(mode||'')+'\')" style="padding:5px 10px;background:none;border:1px solid var(--border);border-radius:6px;font-size:11px;cursor:pointer">✕</button>'
          +'</div>'
        +'</div>'
      +'</div>';
    }).join('');
  document.getElementById('aiweek-result').innerHTML=html;
  _ensureAIMarkdownClientV236206(mgr,date,mode).catch(()=>{});
}

// Правка предложения ДО постановки. Главный принцип ТЗ: ИИ предлагает —
// решение и финальная формулировка всегда за человеком.
function editAIProposal(idx, mgr, date, mode){
  const p=_aiWeekProposals[idx];
  if(!p||p._done)return;
  const box=document.getElementById('aiweek-result');
  if(!box)return;
  const clientRow=_aiClientForProposal(p);
  const clientStatus=(clientRow&&clientRow.client_status)||'Не указан';
  const statusStyle=clientStatus==='Рабочий'?'background:#DCFCE7;color:#166534':clientStatus==='Потенциальный'?'background:#EDE9FE;color:#6D28D9':'background:#F3F4F6;color:#6B7280';
  const f=(id,label,val,rows)=>'<div style="margin-bottom:8px"><label style="font-size:11px;color:var(--sub);display:block;margin-bottom:3px">'+label+'</label>'
    +(rows?'<textarea id="'+id+'" rows="'+rows+'" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:7px;font-size:13px;font-family:inherit;resize:vertical">'+esc(String(val||''))+'</textarea>'
          :'<input id="'+id+'" type="text" value="'+escAttr(String(val||''))+'" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:7px;font-size:13px">')
    +'</div>';
  box.innerHTML='<div style="font-size:14px;font-weight:700;margin-bottom:6px">✏️ Правка задачи · '+esc(p.client)+'</div>'
    +'<div style="margin-bottom:10px"><span style="display:inline-block;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:600;'+statusStyle+'">'+esc(clientStatus)+'</span></div>'
    +f('ep-title','Цель: что должно измениться у клиента',p.title)
    +f('ep-task','Действия менеджера',p.task,4)
    +f('ep-items','Товары к согласованию: одна строка = SKU | название | количество', (p.items||[]).map(x=>x.sku+' | '+x.product+' | '+x.qty).join('\n'),4)
    +f('ep-exp','Плановый результат (измеримый)',p.expected_result,2)
    +f('ep-crit','Подтверждение результата',p.criteria)
    +f('ep-basis','Основание',p.basis||p.why,2)
    +'<div style="margin-bottom:10px"><label style="font-size:11px;color:var(--sub);display:block;margin-bottom:3px">Приоритет</label>'
      +'<select id="ep-prio" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:7px;font-size:13px">'
      +['высокий','средний','низкий'].map(x=>'<option'+(String(p.priority||'средний').toLowerCase().indexOf(x.slice(0,5))===0?' selected':'')+'>'+x+'</option>').join('')
      +'</select></div>'
    +'<div style="display:flex;gap:8px">'
      +'<button onclick="saveAIProposal('+idx+',\''+escAttr(mgr)+'\',\''+(date||'')+'\',\''+(mode||'')+'\')" style="padding:8px 14px;background:var(--g);color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer">Сохранить</button>'
      +'<button onclick="renderAIWeekProposals(\''+escAttr(mgr)+'\',\''+(date||'')+'\',\''+(mode||'')+'\')" style="padding:8px 14px;border:1px solid var(--border);border-radius:8px;background:none;cursor:pointer;font-size:13px">Отмена</button>'
    +'</div>';
}
function saveAIProposal(idx, mgr, date, mode){
  const p=_aiWeekProposals[idx];
  if(!p)return;
  const g=id=>{const el=document.getElementById(id);return el?el.value.trim():'';};
  p.title=g('ep-title'); p.task=g('ep-task'); p.expected_result=g('ep-exp');
  p.criteria=g('ep-crit'); p.basis=g('ep-basis');
  p.priority=g('ep-prio');
  p.items=g('ep-items').split(/\n+/).map(line=>{
    const a=line.split('|').map(x=>x.trim());
    return {sku:a[0]||'',product:a[1]||'',qty:Number(a[2])||0};
  }).filter(x=>x.sku||x.product);
  delete p._weak;                       // правил человек — метка брака больше не нужна
  p._edited=true;
  _validateAIProposalStock(p);
  renderAIWeekProposals(mgr, date, mode);
}

async function approveAIWeekTask(idx, mgr, date, mode){
  const p=_aiWeekProposals[idx];
  if(!p||p._done)return;
  if(!_requireFreshStock(true))return;
  _validateAIProposalStock(p);
  if(p._stockErrors&&p._stockErrors.length){
    alert('Задачу нельзя утвердить:\n\n'+p._stockErrors.join('\n')+'\n\nНажмите «Изменить» и выберите SKU из текущего остатка.');
    renderAIWeekProposals(mgr,date,mode);
    return;
  }
  const c=_aiClientForProposal(p);
  if(!c){alert('Клиент «'+p.client+'» не найден в базе.');return;}

  const due=(mode==='call')?monthEndDate(TODAY):(date||TODAY);
  const prefix=(mode==='call')?'📞 ':'';
  const itemBlock=(p.items&&p.items.length)?'\nТовары к согласованию (основа ≥70%, допродажа ≤30%):\n'+p.items.map((x,i)=>(i+1)+'. ['+((x.mix_kind||x.mixKind)==='cross'?'Допродажа':'Основной')+'] ['+x.sku+'] '+x.product+' — '+x.qty+' шт').join('\n'):'';
  const taskText=prefix+(p.title?'Цель: '+p.title+'\n':'')+'Действия: '+String(p.task||'')+itemBlock;
  const isBoss=currentProfile?.role==='boss';

  const fields={
    text:taskText,
    due_date:due,
    title:p.title||null,
    basis:p.basis||p.why||null,
    expected_result:p.expected_result||null,
    criteria:p.criteria||null,
    // Следующее действие менеджер укажет в уже существующей форме отчёта.
    // Логику закрытия задачи не меняем.
    next_step:null,
    priority:(p.priority||'средний'),
    source:(mode==='call'?'call':'must_list'),
    ai_reason:p.basis||p.why||null,
    ai_stock_items:(p.items||[]).map(x=>({
      sku:x.sku,product:x.product,qty:Number(x.qty)||0,warehouse:'Витебск',
      stock_at_approval:Number(x.avail)||0,free_at_approval:Number(x.free_avail??x.avail)||0,
      reserved_other:Number(x.reserved_other)||0,safety_stock:Number(x.safety_stock)||0,
      abc_class:x.abc_class||null,selection_reason:x.selection_reason||x.reason||null,
      category:x.cat||x.category||null,subgroup:x.subgroup||x.growthSubgroup||null,
      growth_kind:x.growthKind||null,mix_kind:x.mix_kind||x.mixKind||'core'
    })),
    ai_stock_snapshot_date:(_stockStatus().latest||null),
    ai_stock_checked_at:new Date().toISOString(),
    ai_stock_status:'ok',
    ai_stock_issue:null,
    ai_stock_kpi_exempt:false,
    ai_stock_policy_version:'v22.6.8',
    ai_stock_replacements:[],
    ai_selection_context:{client_status:c.client_status||null,master_list:true,abc:true,warehouse:'Витебск'},
    review_status:isBoss?'approved':'pending',
    reviewed_by:isBoss?(currentProfile?.name||null):null,
    reviewed_at:isBoss?new Date().toISOString():null
  };

  // Одна итоговая коммерческая задача на клиента в маршруте. Похожие ручные или
  // старые ИИ-задачи заменяются после подтверждения руководителя. Отдельные
  // задачи по долгам, акциям и обещаниям из визитов остаются как есть.
  const existing=allTasks.find(t=>t.client_id===c.id&&isActiveTask(t)
    && t.source!=='visit'
    && !/^🤝|^💰|^🎁/.test(String(t.text||''))
    && (t.due_date===due || t.source==='must_list' || t.source==='call' || t.auto_generated));

  if(existing){
    const ok=confirm('По клиенту «'+c.name+'» уже есть открытая задача:\n«'
      +String(existing.text||'').slice(0,110)+'»\n\nЗаменить её утверждённой задачей?\n\nЧтобы у менеджера не было дубля, новая задача отдельно не создаётся.');
    if(!ok)return;
    const {error}=await db.from('tasks').update(fields).eq('id',existing.id);
    if(error){alert('Не удалось обновить задачу: '+error.message);return;}
    allTasks=allTasks.map(t=>t.id===existing.id?{...t,...fields}:t);
  }else{
    const {data,error}=await db.from('tasks').insert({
      client_id:c.id,
      manager_name:c.manager_name,
      done:false,
      auto_generated:true,
      ...fields
    }).select().single();
    if(error){alert('Не удалось поставить задачу: '+error.message);return;}
    if(data)allTasks.unshift(data);
  }

  p._done=true;
  renderAIWeekProposals(mgr, date, mode);
  renderTasks();buildDashboard();updateTasksAlertDot();
}
function rejectAIWeekTask(idx, mgr, date, mode){
  _aiWeekProposals.splice(idx,1);
  renderAIWeekProposals(mgr, date, mode);
}
async function approveAllAIWeek(mgr, date, mode){
  _aiWeekProposals.forEach(_validateAIProposalStock);
  const invalid=_aiWeekProposals.filter(p=>!p._done&&p._stockErrors&&p._stockErrors.length);
  if(invalid.length){alert('Сначала исправьте '+invalid.length+' задач(и) с ошибками по остаткам. Массовое утверждение заблокировано.');renderAIWeekProposals(mgr,date,mode);return;}
  const pending=_aiWeekProposals.filter(p=>!p._done);
  if(!pending.length){alert('Все задачи уже обработаны.');return;}
  if(!confirm('Поставить все '+pending.length+' задач?'))return;
  for(let i=0;i<_aiWeekProposals.length;i++){
    if(!_aiWeekProposals[i]._done)await approveAIWeekTask(i, mgr, date, mode);
  }
}

// ===== ОТЧЁТ РУКОВОДИТЕЛЯ ПО ЗАДАЧАМ =====
// Отчёт не создаёт и не меняет задачи: он только собирает уже существующие
// данные в одном месте, чтобы руководителю не приходилось открывать каждого
// клиента отдельно.
function setControlTaskFilter(kind,value){
  if(kind==='period')controlTaskPeriod=value;
  if(kind==='manager')controlTaskManager=value;
  if(kind==='segment')controlTaskSegment=value;
  if(kind==='status')controlTaskStatus=value;
  renderControl();
}
function toggleControlTaskManager(name){
  if(controlTaskMgrOpen.has(name))controlTaskMgrOpen.delete(name); else controlTaskMgrOpen.add(name);
  renderControl();
}
function _controlPeriodStart(){
  if(controlTaskPeriod==='all')return '';
  const days=parseInt(controlTaskPeriod,10)||30;
  return addLocalDays(TODAY,-days+1);
}
function _taskCreatedDate(t){
  return String(t.created_at||t.due_date||'').slice(0,10);
}
function _taskClosedDate(t){
  return String(t.done_at||t.updated_at||t.due_date||'').slice(0,10);
}
function _taskHasFact(t){
  return !!String(t.fact_result||t.done_comment||'').trim();
}
function _taskHasResult(t){
  return !!t.done && t.result_achieved==='yes' && t.ai_check!=='not_achieved' && _taskHasFact(t);
}
// Старые задачи закрывались до появления обязательной оценки результата. Их
// нельзя автоматически записывать в провал: показываем как «без оценки».
function _taskUnclear(t){
  return !!t.done && _taskHasFact(t) && !t.result_achieved && t.ai_check!=='not_achieved';
}
function _taskNoResult(t){
  if(!t.done)return false;
  return t.result_achieved==='no' || t.result_achieved==='partial' || t.ai_check==='not_achieved' || !_taskHasFact(t);
}
function _taskNoNext(t){
  return !!t.done && (!String(t.next_action||'').trim() || !String(t.next_contact_date||'').trim());
}
function _taskReportStatus(t){
  if(t.done){
    if(_taskNoResult(t))return 'no_result';
    if(_taskUnclear(t))return 'unclear';
    if(_taskNoNext(t))return 'no_next';
    return 'achieved';
  }
  if(isTaskOverdue(t))return 'overdue';
  return 'active';
}
function _taskStatusLabel(t){
  const st=_taskReportStatus(t);
  if(st==='overdue')return '<span class="tag tag-r">Просрочено</span>';
  if(st==='active')return '<span class="tag tag-v">В работе</span>';
  if(st==='no_result')return '<span class="tag tag-r">Без результата</span>';
  if(st==='unclear')return '<span class="tag tag-gray">Выполнено · без оценки</span>';
  if(st==='no_next')return '<span class="tag tag-g">Нет следующего действия</span>';
  return '<span class="tag tag-m">Результат достигнут</span>';
}
function _vipDepartmentByClient(){
  const map=new Map();
  try{
    getVipClientSummary().forEach(g=>{
      if(g.matched&&g.matched.id)map.set(g.matched.id,String(g.department||''));
    });
  }catch(e){ console.error('Не удалось собрать ВИП-сегменты для отчёта',e); }
  return map;
}
function _clientSegmentInfo(c,vipMap){
  const dept=c&&vipMap.get(c.id)?String(vipMap.get(c.id)):'';
  const up=dept.toUpperCase();
  let vip='';
  if(up.includes('ДФС'))vip='vip_dfs';
  else if(up.includes('МПП'))vip='vip_mpp';
  else if(up.includes('ДФ'))vip='vip_df';
  const status=(c&&c.client_status)||'';
  return {vip,dept,status};
}
function _segmentMatches(c,vipMap){
  if(controlTaskSegment==='all')return true;
  if(!c)return false;
  const s=_clientSegmentInfo(c,vipMap);
  if(controlTaskSegment==='working')return s.status==='Рабочий';
  if(controlTaskSegment==='potential')return s.status==='Потенциальный';
  return s.vip===controlTaskSegment;
}
function _segmentBadges(c,vipMap){
  if(!c)return '<span class="tag tag-gray">клиент не найден</span>';
  const s=_clientSegmentInfo(c,vipMap);
  let h='';
  if(s.dept)h+='<span class="tag" style="background:#F3E8FF;color:#6D28D9">'+esc(s.dept)+'</span> ';
  if(s.status==='Рабочий')h+='<span class="tag tag-m">Рабочий</span>';
  else if(s.status==='Потенциальный')h+='<span class="tag" style="background:#EFF6FF;color:#1D4ED8">Потенциальный</span>';
  return h||'<span class="tag tag-gray">без сегмента</span>';
}
function _taskMatchesReportStatus(t){
  if(controlTaskStatus==='all')return true;
  const st=_taskReportStatus(t);
  if(controlTaskStatus==='done')return !!t.done;
  if(controlTaskStatus==='active')return !t.done;
  if(controlTaskStatus==='achieved')return _taskHasResult(t);
  if(controlTaskStatus==='no_result')return _taskNoResult(t);
  if(controlTaskStatus==='unclear')return _taskUnclear(t);
  if(controlTaskStatus==='no_next')return _taskNoNext(t);
  return st===controlTaskStatus;
}
function _controlTaskRows(){
  const start=_controlPeriodStart();
  const vipMap=_vipDepartmentByClient();
  const rows=[];
  const canonicalOpenIds=new Set(canonicalActiveTasks(allTasks).map(t=>t.id));
  allTasks.forEach(t=>{
    if(isPendingTask(t)||isBacklogReviewTask(t))return;
    if(!t.done&&!canonicalOpenIds.has(t.id))return;
    const c=allClients.find(x=>x.id===t.client_id)||null;
    const mgr=taskManagerName(t);
    if(controlTaskManager!=='all'&&mgr!==controlTaskManager)return;
    if(!_segmentMatches(c,vipMap))return;
    if(!_taskMatchesReportStatus(t))return;
    const created=_taskCreatedDate(t), closed=_taskClosedDate(t);
    // В отчёте всегда остаются текущие рабочие задачи. Выполненные показываем
    // только за выбранный период, чтобы старый архив не перегружал руководителя.
    const inPeriod=!t.done || !start || (closed&&closed>=start) || (created&&created>=start);
    if(!inPeriod)return;
    rows.push({t,c,mgr,created,closed,vipMap});
  });
  return rows;
}
function _taskReportMetrics(rows){
  const start=_controlPeriodStart();
  const assigned=rows.filter(r=>!start||(r.created&&r.created>=start)).length;
  const active=rows.filter(r=>!r.t.done).length;
  const done=rows.filter(r=>r.t.done).length;
  // Если товар закончился после постановки задачи, менеджер не получает минус
  // в KPI. Задача остаётся видимой руководителю, но не попадает в негативные
  // показатели до замены товара или восстановления наличия.
  const eligible=rows.filter(r=>!r.t.ai_stock_kpi_exempt);
  const achieved=eligible.filter(r=>_taskHasResult(r.t)).length;
  const noResult=eligible.filter(r=>_taskNoResult(r.t)).length;
  const unclear=eligible.filter(r=>_taskUnclear(r.t)).length;
  const overdue=eligible.filter(r=>isTaskOverdue(r.t)).length;
  const noNext=eligible.filter(r=>_taskNoNext(r.t)).length;
  const stockExempt=rows.length-eligible.length;
  return {assigned,active,done,achieved,noResult,unclear,overdue,noNext,stockExempt};
}
function _renderTaskControlDetail(r){
  const t=r.t,c=r.c;
  const fact=String(t.fact_result||t.done_comment||'').trim();
  const taskText=String(t.title||t.text||'—');
  const expected=String(t.expected_result||'').trim();
  const proof=String(t.proof||'').trim();
  const next=String(t.next_action||'').trim();
  const date=t.done ? (r.closed||'—') : (t.due_date||'—');
  return '<div style="padding:10px 0;border-top:1px solid var(--border)">'
    +'<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">'
      +'<div style="flex:1;min-width:240px">'
        +'<div style="font-size:13px;font-weight:700;cursor:'+(c?'pointer':'default')+'"'+(c?' onclick="openClient(\''+c.id+'\')"':'')+'>'+(c?esc(c.name):'Клиент не найден')+'</div>'
        +'<div style="margin-top:4px">'+_segmentBadges(c,r.vipMap)+'</div>'
      +'</div>'
      +'<div style="text-align:right">'+_taskStatusLabel(t)+'<div style="font-size:11px;color:var(--sub);margin-top:4px">'+(t.done?'закрыта ':'срок ')+date+'</div></div>'
    +'</div>'
    +'<div style="font-size:13px;line-height:1.45;margin-top:8px"><b>Задача:</b> '+esc(taskText)+'</div>'
    +(expected?'<div style="font-size:12px;line-height:1.45;margin-top:5px"><span style="color:var(--sub)">🎯 План:</span> '+esc(expected)+'</div>':'')
    +(t.done?'<div style="font-size:12px;line-height:1.45;margin-top:5px"><span style="color:var(--sub)">📋 Факт:</span> '+(fact?esc(fact):'<span style="color:var(--r)">не указан</span>')+'</div>':'')
    +(proof?'<div style="font-size:12px;line-height:1.45;margin-top:4px"><span style="color:var(--sub)">✔️ Подтверждение:</span> '+esc(proof)+'</div>':'')
    +(t.done?'<div style="font-size:12px;line-height:1.45;margin-top:4px"><span style="color:var(--sub)">➡️ Следующее действие:</span> '+(next?esc(next)+' · '+esc(t.next_contact_date||'дата не указана'):'<span style="color:var(--r)">не указано</span>')+'</div>':'')
    +(t.closed_by?'<div style="font-size:11px;color:var(--sub);margin-top:5px">Закрыл: '+esc(t.closed_by)+'</div>':'')
  +'</div>';
}
function _renderTaskControlReport(){
  const rows=_controlTaskRows();
  const M=_taskReportMetrics(rows);
  const managers=[...new Set(allTasks.map(taskManagerName).filter(Boolean))].sort();
  const opt=(v,l,cur)=>'<option value="'+escAttr(v)+'"'+(cur===v?' selected':'')+'>'+l+'</option>';
  const kpi=(label,val,sub,color)=>'<div style="flex:1;min-width:130px;background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:11px 12px">'
    +'<div style="font-size:11px;color:var(--sub);text-transform:uppercase">'+label+'</div>'
    +'<div style="font-size:23px;font-weight:700;margin-top:3px;color:'+(color||'var(--text)')+'">'+val+'</div>'
    +(sub?'<div style="font-size:11px;color:var(--sub);margin-top:2px">'+sub+'</div>':'')+'</div>';

  const byMgr={}; rows.forEach(r=>(byMgr[r.mgr]=byMgr[r.mgr]||[]).push(r));
  const mgrNames=Object.keys(byMgr).sort((a,b)=>{
    const A=_taskReportMetrics(byMgr[a]),B=_taskReportMetrics(byMgr[b]);
    return (B.overdue+B.noResult+B.unclear)-(A.overdue+A.noResult+A.unclear)||a.localeCompare(b,'ru');
  });
  const tableRows=mgrNames.map((mgr,idx)=>{
    const mr=byMgr[mgr],m=_taskReportMetrics(mr),open=controlTaskMgrOpen.has(mgr);
    const pct=m.done?Math.round(m.achieved/m.done*100):0;
    const sorted=mr.slice().sort((a,b)=>{
      const rank=x=>{const st=_taskReportStatus(x.t);return st==='overdue'?0:st==='no_result'?1:st==='unclear'?2:st==='no_next'?3:st==='active'?4:5;};
      return rank(a)-rank(b)||String(b.t.done_at||b.t.due_date||'').localeCompare(String(a.t.done_at||a.t.due_date||''));
    });
    const limit=50,shown=sorted.slice(0,limit);
    return '<tr style="cursor:pointer" onclick="toggleControlTaskManager(\''+escAttr(mgr)+'\')">'
      +'<td><b>'+esc(mgr)+'</b> <span style="color:var(--sub);font-size:11px">'+(open?'▲':'▼')+'</span></td>'
      +'<td>'+m.assigned+'</td><td>'+m.active+'</td><td>'+m.done+'</td>'
      +'<td><span class="tag tag-m">'+m.achieved+'</span><div style="font-size:10px;color:var(--sub);margin-top:2px">'+pct+'% закрытых</div></td>'
      +'<td>'+(m.noResult?'<span class="tag tag-r">'+m.noResult+'</span>':'0')+'</td>'
      +'<td>'+(m.unclear?'<span class="tag tag-gray">'+m.unclear+'</span>':'0')+'</td>'
      +'<td>'+(m.overdue?'<span class="tag tag-r">'+m.overdue+'</span>':'0')+'</td>'
      +'<td>'+(m.noNext?'<span class="tag tag-g">'+m.noNext+'</span>':'0')+'</td></tr>'
      +'<tr><td colspan="9" style="padding:0;border:0"><div style="display:'+(open?'block':'none')+';padding:0 12px 12px;background:var(--bg);border-radius:0 0 10px 10px">'
        +shown.map(_renderTaskControlDetail).join('')
        +(sorted.length>limit?'<div style="font-size:11px;color:var(--sub);padding:8px 0">Показаны первые '+limit+' задач. Ещё '+(sorted.length-limit)+'. Уточните фильтры.</div>':'')
      +'</div></td></tr>';
  }).join('');

  return '<div class="card" style="margin-bottom:16px;border:1px solid var(--a)">'
    +'<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:12px">'
      +'<div><div style="font-size:16px;font-weight:700">📊 Отчёт по выполнению задач</div>'
      +'<div style="font-size:11px;color:var(--sub);margin-top:3px">Текущие рабочие задачи + выполненные за выбранный период. Нажмите на менеджера, чтобы увидеть план, факт и следующее действие.</div></div>'
    +'</div>'
    +'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">'
      +'<select onchange="setControlTaskFilter(\'period\',this.value)" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:#fff;font-size:12px">'
        +opt('7','Последние 7 дней',controlTaskPeriod)+opt('30','Последние 30 дней',controlTaskPeriod)+opt('90','Последние 90 дней',controlTaskPeriod)+opt('all','За всё время',controlTaskPeriod)+'</select>'
      +'<select onchange="setControlTaskFilter(\'manager\',this.value)" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:#fff;font-size:12px">'
        +opt('all','Все менеджеры',controlTaskManager)+managers.map(m=>opt(m,m,controlTaskManager)).join('')+'</select>'
      +'<select onchange="setControlTaskFilter(\'segment\',this.value)" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:#fff;font-size:12px">'
        +opt('all','Все клиенты',controlTaskSegment)+opt('vip_dfs','ВИП ДФС',controlTaskSegment)+opt('vip_df','ВИП ДФ',controlTaskSegment)+opt('vip_mpp','ВИП МПП',controlTaskSegment)+opt('working','Рабочие',controlTaskSegment)+opt('potential','Потенциальные',controlTaskSegment)+'</select>'
      +'<select onchange="setControlTaskFilter(\'status\',this.value)" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:#fff;font-size:12px">'
        +opt('all','Все статусы',controlTaskStatus)+opt('active','В работе',controlTaskStatus)+opt('overdue','Просроченные',controlTaskStatus)+opt('done','Выполненные',controlTaskStatus)+opt('achieved','С результатом',controlTaskStatus)+opt('no_result','Без результата',controlTaskStatus)+opt('unclear','Выполнено без оценки',controlTaskStatus)+opt('no_next','Без следующего действия',controlTaskStatus)+'</select>'
    +'</div>'
    +'<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">'
      +kpi('Поставлено',M.assigned,'за период')+kpi('В работе',M.active,'сейчас','var(--a)')+kpi('Выполнено',M.done,'за период','var(--g)')
      +kpi('С результатом',M.achieved,'подтверждено','var(--g)')+kpi('Без результата',M.noResult,'нужно вмешательство','var(--r)')
      +kpi('Выполнено без оценки',M.unclear,'старый формат отчёта')+kpi('Просрочено',M.overdue,'сейчас','var(--r)')+kpi('Нет следующего действия',M.noNext,'после закрытия','var(--am)')
    +'</div>'
    +(mgrNames.length?'<div style="overflow-x:auto"><table class="tbl" style="min-width:1020px"><thead><tr><th>Менеджер</th><th>Поставлено</th><th>В работе</th><th>Выполнено</th><th>С результатом</th><th>Без результата</th><th>Без оценки</th><th>Просрочено</th><th>Нет следующего действия</th></tr></thead><tbody>'+tableRows+'</tbody></table></div>'
      :'<div style="font-size:13px;color:var(--sub);padding:14px 0">По выбранным фильтрам задач нет.</div>')
  +'</div>';
}

// ===== ПАНЕЛЬ КОНТРОЛЯ (руководитель) =====
// Смысл: собрать в одном месте всё, что ТИХО ВЫПАДАЕТ из работы. Задача,
// закрытая без результата; визит, после которого никто ничего не назначил;
// клиент, по которому вообще нет задач; обещание менеджера, повисшее в воздухе.
// По отдельности это незаметно, вместе — дыра в выручке.
function renderControl(){
  const box=document.getElementById('control-body');
  if(!box)return;
  if(currentProfile?.role!=='boss'){box.innerHTML='<div class="card">Раздел доступен только руководителю.</div>';return;}
  if(window._priceCount==null){ _loadPriceMeta().then(()=>renderControl()); }

  const D=_controlData();

  const card=(title, count, color, body, hint)=>
    '<div class="card" style="margin-bottom:12px">'
    +'<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:'+(count?'10px':'0')+'">'
      +'<div style="font-size:14px;font-weight:700">'+title+'</div>'
      +'<span class="tag '+(count?color:'tag-gray')+'">'+count+'</span>'
    +'</div>'
    +(hint&&count?'<div style="font-size:11px;color:var(--sub);margin-bottom:8px">'+hint+'</div>':'')
    +(count?body:'<div style="font-size:12px;color:var(--sub);margin-top:6px">Пусто — здесь всё в порядке.</div>')
    +'</div>';

  const row=(main, sub, tag)=>'<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:7px 0;border-top:1px solid var(--border)">'
    +'<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:500">'+main+'</div>'
    +(sub?'<div style="font-size:11px;color:var(--sub);line-height:1.45;margin-top:2px">'+sub+'</div>':'')+'</div>'
    +(tag||'')+'</div>';

  const cname=id=>{const c=allClients.find(x=>x.id===id);return c?esc(c.name):'—';};
  const more=(n)=>n>0?'<div style="font-size:11px;color:var(--sub);padding-top:6px">и ещё '+n+'…</div>':'';

  let html='';

  // Главная сводка: что поставлено, что выполнено и какой получен результат.
  html+=_renderTaskControlReport();

  // 0. Прайс-лист: загрузка каталога раз в месяц. Стоит первым — это данные,
  // без которых ИИ не знает полный ассортимент компании (видит только то, что
  // уже кто-то покупал). Грузится вручную из CSV.
  const priceCnt=(window._priceCount!=null)?window._priceCount:'—';
  const priceDate=window._priceDate||'';
  html+='<div class="card" style="margin-bottom:12px">'
    +'<div style="font-size:14px;font-weight:700;margin-bottom:8px">📋 Прайс-лист (каталог ассортимента)</div>'
    +'<div style="font-size:11px;color:var(--sub);margin-bottom:10px">Полный список того, что компания продаёт. Нужен, чтобы ИИ видел, каких категорий у клиента нет вообще. Обновляйте раз в месяц: в 1С сохраните прайс как CSV (Сохранить как → CSV) и загрузите файл сюда.</div>'
    +'<div style="font-size:13px;margin-bottom:10px">В базе: <b>'+priceCnt+'</b> позиций'+(priceDate?' · обновлён '+priceDate:'')+'</div>'
    +'<input type="file" id="price-file" accept=".xlsx,.xls,.csv,.txt" style="display:none" onchange="handlePriceFile(event)">'
    +'<button onclick="document.getElementById(\'price-file\').click()" style="padding:8px 14px;background:var(--a);color:#fff;border:none;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer">Загрузить прайс (Excel/CSV)</button>'
    +'<span id="price-status" style="font-size:12px;color:var(--sub);margin-left:10px"></span>'
    +'</div>';

  // 1. Запросы менеджеров на изменение срока
  html+=card('📅 Переносы сроков на согласовании', D.pending.length, 'tag-r',
    D.pending.slice(0,8).map(t=>row(
      cname(t.client_id)+' <span class="tag tag-gray">'+_srcLabel(t.source)+'</span>',
      esc(String(t.title||t.text||'').slice(0,110))+(t.ai_reason?'<br>💡 '+esc(String(t.ai_reason).slice(0,120)):''),
      '<button onclick="goPage(\'tasks\',\'Задачи\');setTimeout(()=>{const c=document.getElementById(\'tf-pending\');if(c)c.click();},50)" style="padding:4px 9px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px;white-space:nowrap">Открыть</button>'
    )).join('')+more(D.pending.length-8),
    'Здесь остаются только запросы менеджеров на перенос срока. Автозадачи отключены.');

  // 2. Закрыты без результата
  html+=card('⚠️ Закрыты, но результат не достигнут', D.noResult.length, 'tag-r',
    D.noResult.slice(0,8).map(t=>row(
      cname(t.client_id)+' <span class="tag tag-gray">'+esc(t.manager_name||'—')+'</span>',
      '🎯 Ждали: '+esc(String(t.expected_result||'—').slice(0,80))
      +'<br>📋 Факт: '+esc(String(t.fact_result||t.done_comment||'—').slice(0,80))
      +(t.fail_reason?'<br>❗ '+esc(String(t.fail_reason).slice(0,80)):'')
      +(t.ai_check==='not_achieved'?'<br>🤖 ИИ: '+esc(String(t.ai_check_note||'').slice(0,80)):''),
      ''
    )).join('')+more(D.noResult.length-8),
    'Задача закрыта, а денег нет. Нужна корректирующая задача.');

  // 3. Невыполненные обещания менеджеров
  html+=card('🤝 Невыполненные обещания менеджеров', D.promises.length, 'tag-r',
    D.promises.slice(0,8).map(t=>row(
      cname(t.client_id)+' <span class="tag tag-gray">'+esc(t.manager_name||'—')+'</span>',
      esc(String(t.text||'').replace(/^🤝 /,'').slice(0,110))+' · срок '+(t.due_date||'—')
      +(t.due_date<TODAY?' <span class="tag tag-r">просрочено</span>':''),
      ''
    )).join('')+more(D.promises.length-8),
    'Менеджер пообещал клиенту и не сделал — это дороже любого пробела в ассортименте.');

  // 4. Клиенты без активных задач
  html+=card('🏢 Рабочие клиенты без активных задач', D.noTaskClients.length, 'tag-g',
    D.noTaskClients.slice(0,10).map(c=>row(
      esc(c.name)+' <span class="tag tag-gray">'+esc(c.manager_name||'—')+'</span>',
      'Оборот '+fmtMoney(c.revenue_total||0)+' BYN · категория '+(c.role_type||'—'),
      '<button onclick="openClient(\''+c.id+'\')" style="padding:4px 9px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px">Открыть</button>'
    )).join('')+more(D.noTaskClients.length-10),
    'По этим клиентам вообще ничего не запланировано.');

  // 6. Просроченные задачи по менеджерам
  html+=card('⏰ Просроченные задачи', D.overdue.length, 'tag-r',
    Object.keys(D.overdueByMgr).sort((a,b)=>D.overdueByMgr[b]-D.overdueByMgr[a]).map(m=>row(
      esc(m), D.overdueByMgr[m]+' задач(и) просрочено', ''
    )).join(''),
    '');

  // 7. Повторяющиеся причины срыва — это уже про систему, а не про людей.
  html+=card('🔁 Повторяющиеся причины невыполнения', D.reasons.length, 'tag-g',
    D.reasons.slice(0,8).map(r=>row(
      esc(r.reason), 'встречается '+r.n+' раз', ''
    )).join(''),
    'Если причина повторяется — проблема не в менеджере, а в условиях или продукте.');

  // 8. Новые клиенты из 1С. Карточка заведена автоматически — значит в ней нет
  // ни адреса, ни категории, ни ассортимента. Без этого клиент не попадёт в
  // маршрут и будет получать пустые ИИ-задачи. Их нужно разобрать руками.
  const fresh=allClients.filter(c=>c.auto_created&&!c.reviewed);
  html+=card('🆕 Новые клиенты из 1С — нужно разобрать', fresh.length, 'tag-r',
    fresh.slice(0,10).map(c=>{
      const rev=_clientHistRows(c.name).reduce((s,r)=>s+(r.revenue||0),0);
      return row(
        esc(c.name)+' <span class="tag tag-gray">'+esc(c.manager_name||'—')+'</span>',
        'Закупки: '+fmtMoney(rev)+' BYN'
          +(c.address?'':' · <span style="color:var(--r)">нет адреса</span>')
          +(c.role_type?'':' · <span style="color:var(--r)">нет категории</span>'),
        '<button onclick="openClient(\''+c.id+'\')" style="padding:4px 9px;border:1px solid var(--a);color:var(--a);border-radius:6px;background:none;cursor:pointer;font-size:11px;white-space:nowrap">Заполнить</button>'
          +'<button onclick="markClientReviewed(\''+c.id+'\')" style="padding:4px 9px;margin-left:4px;border:1px solid var(--border);border-radius:6px;background:none;cursor:pointer;font-size:11px">✓</button>'
      );
    }).join('')+more(fresh.length-10),
    'Клиент начал покупать в 1С, карточка создана автоматически. Заполните адрес и категорию — иначе он не попадёт в маршрут.');

  // 9. GPS: ход выверки координат. Пока точки не выверены, контроль включать
  // нельзя — будем обвинять честных людей из-за кривого геокодера.
  const active=allClients.filter(c=>c.client_status==='Рабочий');
  const verified=active.filter(c=>{const g=clientGeofence(c);return g&&g.verified;});
  const partial=active.filter(c=>{const g=clientGeofence(c);return g&&!g.verified&&c.gps_samples_cnt>0;});
  const pctV=active.length?Math.round(verified.length/active.length*100):0;
  html+='<div class="card" style="margin-bottom:12px">'
    +'<div style="font-size:14px;font-weight:700;margin-bottom:8px">📡 Выверка координат торговых точек</div>'
    +'<div style="font-size:11px;color:var(--sub);margin-bottom:10px">Координаты копятся сами — при каждой записи визита. Контроль посещений включаем, когда выверено большинство точек: судить по геокодеру нельзя, он промахивается на сотни метров.</div>'
    +'<div style="height:8px;background:var(--border);border-radius:99px;overflow:hidden;margin-bottom:8px"><div style="width:'+pctV+'%;height:100%;background:var(--g)"></div></div>'
    +'<div style="font-size:13px"><b>'+verified.length+'</b> из '+active.length+' рабочих клиентов выверено ('+pctV+'%)</div>'
    +'<div style="font-size:12px;color:var(--sub);margin-top:3px">В процессе (1–2 замера): '+partial.length+' · Без координат: '+(active.length-verified.length-partial.length)+'</div>'
    +(pctV<60?'<div style="margin-top:8px;padding:8px 10px;background:var(--amb);border-radius:8px;font-size:12px;color:var(--am)">⚠️ Рано включать контроль посещений. Дайте менеджерам поработать 3–4 недели — точки выверятся сами.</div>':'')
    +'</div>';

  // 9. Главное на день / неделю / месяц
  html+='<div class="card" style="margin-bottom:12px">'
    +'<div style="font-size:14px;font-weight:700;margin-bottom:10px">🔥 Самое важное</div>'
    +['День','Неделя','Месяц'].map((lbl,i)=>{
      const list=[D.hotDay,D.hotWeek,D.hotMonth][i];
      return '<div style="margin-bottom:10px">'
        +'<div style="font-size:12px;font-weight:600;color:var(--sub);margin-bottom:3px">'+lbl+' · '+list.length+'</div>'
        +(list.length?list.slice(0,5).map(t=>'<div style="font-size:12px;padding:4px 0;border-top:1px solid var(--border)">'
            +'<b>'+cname(t.client_id)+'</b> · '+esc(String(t.title||t.text||'').slice(0,90))
            +' <span class="tag tag-gray">'+(t.due_date||'')+'</span></div>').join('')
          :'<div style="font-size:12px;color:var(--sub)">Нет задач с высоким приоритетом.</div>')
      +'</div>';
    }).join('')
    +'</div>';

  box.innerHTML=html;
}

// Руководитель разобрал автозаведённую карточку — убираем её из очереди.
async function markClientReviewed(id){
  await finishNew1CClient(id);
  renderControl();
}

// ===== ЗАГРУЗКА ПРАЙС-ЛИСТА =====
// Читаем CSV нативно, без тяжёлых библиотек — прайс грузится раз в месяц,
// незачем тащить SheetJS ради этого. Формат из 1С: две колонки (Артикул,
// Номенклатура), категории — строками без артикула, вложенностью.

// Эталонные категории берём из истории продаж — так прайс раскладывается по
// тем же категориям, что и закупки клиента, и они потом сойдутся.
function _priceTopCategories(){
  const cats=new Set(allPurchaseHistory.map(r=>r.category).filter(Boolean));
  // Плюс запасной список на случай пустой истории.
  ['Инструмент','Садовая техника','Сварка','Насосы','Генераторы','Стабилизаторы','Климатическое оборудование','Ручной инструмент']
    .forEach(c=>cats.add(c));
  return cats;
}

function _parseCsvLine(line){
  // Простой CSV: разделитель ; или ,. 1С обычно сохраняет с ;
  const sep=line.indexOf(';')>=0?';':',';
  const out=[]; let cur=''; let q=false;
  for(let i=0;i<line.length;i++){
    const ch=line[i];
    if(ch==='"'){ q=!q; continue; }
    if(ch===sep && !q){ out.push(cur); cur=''; continue; }
    cur+=ch;
  }
  out.push(cur);
  return out.map(s=>s.trim());
}

// Общая логика разбора прайса из пар [артикул, название]. Используется и для
// CSV, и для XLSX — чтобы иерархия категорий считалась одинаково.
function _parsePriceRows(pairs){
  const topCats=_priceTopCategories();
  const rows=[];
  const seen=new Set();   // в прайсе 1С один артикул иногда задвоен — берём раз
  let cat=null, sub=null;
  for(const [artRaw, nameRaw] of pairs){
    const art=String(artRaw||'').trim();
    let name=String(nameRaw||'').trim();
    if(/артикул/i.test(art) && /номенклатур/i.test(name)) continue; // шапка
    if(!name)continue;

    const isProduct = art && art!=='·' && /\//.test(art);
    if(!isProduct){
      const clean=name.replace(/,+$/,'').trim();
      if(topCats.has(clean)){ cat=clean; sub=null; }
      else { sub=clean; }
      continue;
    }
    if(seen.has(art)) continue;   // дубль артикула — пропускаем
    seen.add(art);
    const promo=/^АКЦИЯ/i.test(name);
    const product=name.replace(/,+$/,'').replace(/^АКЦИЯ!\s*/i,'').trim();
    rows.push({sku:art, product, category:cat, subgroup:sub, is_promo:promo});
  }
  return rows;
}

function parsePriceCsv(text){
  const pairs=text.split(/\r?\n/).filter(l=>l.trim()).map(l=>{
    const cells=_parseCsvLine(l);
    return [cells[0], cells[1]];
  });
  return _parsePriceRows(pairs);
}

// Разбор XLSX без предзагруженных библиотек: SheetJS подтягиваем с CDN только
// в момент загрузки прайса (раз в месяц), чтобы не утяжелять старт страницы.
function _loadSheetJS(){
  return new Promise((resolve,reject)=>{
    if(window.XLSX)return resolve(window.XLSX);
    const s=document.createElement('script');
    s.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload=()=>window.XLSX?resolve(window.XLSX):reject(new Error('SheetJS не загрузился'));
    s.onerror=()=>reject(new Error('Не удалось загрузить библиотеку чтения Excel (нет интернета?)'));
    document.head.appendChild(s);
  });
}

async function parsePriceXlsx(arrayBuffer){
  const XLSX=await _loadSheetJS();
  const wb=XLSX.read(arrayBuffer,{type:'array'});
  const ws=wb.Sheets[wb.SheetNames[0]];
  // Читаем как массив строк; берём первые две колонки (Артикул, Номенклатура).
  const grid=XLSX.utils.sheet_to_json(ws,{header:1,blankrows:false});
  const pairs=grid.map(r=>[r[0], r[1]]);
  return _parsePriceRows(pairs);
}

async function handlePriceFile(ev){
  const file=ev.target.files&&ev.target.files[0];
  if(!file)return;
  const status=document.getElementById('price-status');
  const setS=t=>{ if(status)status.textContent=t; };
  setS('Читаю файл...');

  const isXlsx=/\.xlsx?$/i.test(file.name);
  let rows;

  try{
    if(window.RESANTA_CRM_SALES_PRICE){
      rows=await window.RESANTA_CRM_SALES_PRICE.parseFile(file);
    } else if(isXlsx){
      setS('Читаю Excel...');
      const buf=await file.arrayBuffer();
      rows=await parsePriceXlsx(buf);
    } else {
      const text=await file.text();
      // 1С часто сохраняет CSV в windows-1251. Если видим «кракозябры» — просим
      // сохранить в UTF-8.
      if(/�/.test(text) || (!/[а-яА-Я]/.test(text) && /[\x80-\xff]/.test(text))){
        setS('Файл в неверной кодировке. В Excel: Сохранить как → CSV UTF-8 (или загрузите .xlsx).');
        return;
      }
      rows=parsePriceCsv(text);
    }
  }catch(e){ setS('Ошибка разбора: '+e.message); return; }

  if(!rows.length){
    setS('Не найдено ни одной позиции с артикулом. Проверьте, что это ПРАЙС из 1С (Артикул + Номенклатура), а не отчёт продаж.');
    return;
  }

  setS('Загружаю '+rows.length+' позиций...');
  try{
    const catalog=await db.rpc('crm_sales_price_page_v1',{p_search:'',p_offset:0});
    if(catalog.error)throw catalog.error;
    if(!confirm('Заменить действующий прайс? '+catalog.data.total+' → '+rows.length+' позиций.'))return;
    const update=await db.rpc('crm_sales_price_replace_v1',{p_rows:rows,p_expected_uploaded_at:catalog.data.uploaded_at});
    if(update.error)throw update.error;
    allPrice=rows.map(row=>({...row,uploaded_at:update.data.uploaded_at}));
    window._priceCount=rows.length;
    window._priceDate=TODAY;
    setS('✅ Прайс обновлён: '+rows.length+' позиций.');
    renderControl();
  }catch(e){
    setS('Не удалось загрузить: '+e.message);
  }
}

// Подтягиваем счётчик прайса при открытии панели (один лёгкий запрос).
async function _loadPriceMeta(){
  try{
    const {count}=await db.from('price_list').select('*',{count:'exact',head:true});
    if(count!=null)window._priceCount=count;
  }catch(_){}
}

function _srcLabel(s){
  return s==='visit'?'из визита':s==='call'?'обзвон':s==='correction'?'корректирующая':s==='must_list'?'маст-лист':'вручную';
}

// Считаем всё одним проходом — панель открывается на 700 клиентах и 39 000
// строк истории, второй раз наступать на квадратичные обходы не будем.
function _controlData(){
  const openTasks=canonicalActiveTasks(allTasks);
  const withTask=new Set(openTasks.map(t=>t.client_id));

  const pending=allTasks.filter(isPendingTask);
  const overdue=openTasks.filter(isTaskOverdue);
  const overdueByMgr={};
  overdue.forEach(t=>{const m=taskManagerName(t);overdueByMgr[m]=(overdueByMgr[m]||0)+1;});

  const noResult=allTasks.filter(t=>t.done&&(t.result_achieved==='no'||t.result_achieved==='partial'||t.ai_check==='not_achieved'));

  // Обещание менеджера = задача с source 'visit', в тексте которой стоит маркер
  // обещания. Просроченные — первыми.
  const promises=openTasks.filter(t=>t.source==='visit'&&/^🤝/.test(String(t.text||'')))
    .sort((a,b)=>String(a.due_date||'').localeCompare(String(b.due_date||'')));

  const noTaskClients=allClients.filter(c=>c.client_status==='Рабочий'&&!withTask.has(c.id))
    .sort((a,b)=>(b.revenue_total||0)-(a.revenue_total||0));

  // Повторяющиеся причины срыва: нормализуем регистр, иначе «нет денег» и
  // «Нет денег» посчитаются как разные.
  const rc={};
  allTasks.forEach(t=>{
    const r=String(t.fail_reason||'').trim().toLowerCase();
    if(!r)return;
    rc[r]=(rc[r]||0)+1;
  });
  const reasons=Object.keys(rc).map(r=>({reason:r, n:rc[r]})).filter(x=>x.n>1).sort((a,b)=>b.n-a.n);

  const wk=new Date(TODAY+'T00:00:00'); wk.setDate(wk.getDate()+7);
  const mo=new Date(TODAY+'T00:00:00'); mo.setMonth(mo.getMonth()+1);
  const wkS=toLocalDate(wk), moS=toLocalDate(mo);
  const hi=t=>String(t.priority||'').toLowerCase().indexOf('высок')===0;
  const hot=openTasks.filter(hi).sort((a,b)=>String(a.due_date||'').localeCompare(String(b.due_date||'')));

  return {
    pending, overdue, overdueByMgr, noResult, promises, noTaskClients, reasons,
    hotDay:hot.filter(t=>(t.due_date||'')<=TODAY),
    hotWeek:hot.filter(t=>(t.due_date||'')>TODAY&&(t.due_date||'')<=wkS),
    hotMonth:hot.filter(t=>(t.due_date||'')>wkS&&(t.due_date||'')<=moS)
  };
}

// Красная точка на пункте меню: есть что согласовать или что-то провалено.
function updateControlDot(){
  const dot=document.getElementById('control-alert-dot');
  if(!dot||currentProfile?.role!=='boss')return;
  const need=allTasks.some(t=>!t.done&&t.review_status==='pending')
    || allTasks.some(t=>t.done&&(t.result_achieved==='no'||t.ai_check==='not_achieved'));
  dot.style.display=need?'inline-block':'none';
}

function renderManagers(){
  const rows=allUsers.filter(u=>isFieldManagerUser(u)).map(u=>{
    const uv=sortVisitsDesc(allVisits.filter(v=>v.manager_id===u.id||visitManagerName(v)===u.name));
    const ut=canonicalTasksForManager(u.name);
    const uo=ut.filter(isTaskOverdue);
    const uc=allClients.filter(c=>c.manager_name===u.name);
    const kpi=managerKpiBreakdown(u.name);
    return '<tr><td><strong>'+esc(u.name)+'</strong></td><td>'+esc(u.region||'—')+'</td><td>'+uv.length+'</td><td>'+ut.length+'</td><td>'+(uo.length?'<span class="tag tag-r">'+uo.length+'</span>':'<span class="tag tag-m">0</span>')+'</td><td>'+uc.length+'</td><td>'+kpiCatCell(kpi,'akb','akbNorm')+'</td><td>'+kpiCatCell(kpi,'shelf','shelfNorm')+'</td></tr>';
  }).join('');
  document.getElementById('managers-table').innerHTML=rows||'<tr><td colspan="8" style="color:var(--sub);text-align:center">Нет данных</td></tr>';
}

function renderSales(){
  const isBoss=currentProfile?.role==='boss';
  const freshness=document.getElementById('sales-freshness');
  if(freshness)freshness.innerHTML=salesFreshnessBanner();
  const myName=currentProfile?.name;

  // Менеджер видит только своих клиентов, руководитель — всех.
  // Фильтр по менеджерам (кнопки) показываем только руководителю: менеджеру
  // выбирать не из чего, у него всегда своя выборка.
  const chips=document.getElementById('sh-mgr-chips');
  if(chips)chips.style.display=isBoss?'flex':'none';
  if(!isBoss)salesMgrFilter=myName; // жёстко фиксируем менеджера на себе

  const myClients=isBoss?allClients:allClients.filter(c=>c.manager_name===myName);

  const total=myClients.length;
  const rev=myClients.reduce((s,c)=>s+(c.revenue_total||0),0);
  const active=myClients.filter(c=>c.revenue_total>0).length;
  document.getElementById('s-total').textContent=total;
  document.getElementById('s-rev').textContent=fmt(rev);
  document.getElementById('s-active').textContent=active;

  // v22.7.32.2.9: regions use the same filtered 1C history as the chart below.
  renderSalesRegions227329();
  document.getElementById('sales-top').innerHTML=myClients.slice(0,15).map((c,i)=>'<tr class="tbl-tap" onclick="openClient(\''+c.id+'\')"><td>'+(i+1)+'</td><td>'+esc(c.name)+'</td><td>'+regionTag(c.region)+'</td><td style="font-weight:600">'+fmt(c.revenue_total)+'</td></tr>').join('');
  renderSalesHistory();
}

// ===== ИСТОРИЯ ПРОДАЖ ПО МЕСЯЦАМ (из purchase_history, загружено из 1С) =====
let salesYear='2026', salesMgrFilter='all';
let _phClientMatchCache=null;
let _phNameSet=null;
function purchaseHistoryNameSet(){
  if(_phNameSet)return _phNameSet;
  _phNameSet=new Set(allPurchaseHistory.map(r=>normalizeClientName(r.client_name)));
  return _phNameSet;
}
function matchPHClient(name){
  if(!_phClientMatchCache)_phClientMatchCache=new Map();
  if(_phClientMatchCache.has(name))return _phClientMatchCache.get(name);
  const found=allClients.find(c=>nameLooseMatch(c.name,name));
  _phClientMatchCache.set(name,found||null);
  return found||null;
}

function salesFilteredHistory227329(){
  let rows=(allPurchaseHistory||[]).filter(r=>String(r.month||'').startsWith(salesYear));
  if(salesMgrFilter!=='all'){
    rows=rows.filter(r=>{
      if(r.manager_name)return r.manager_name===salesMgrFilter;
      const c=matchPHClient(r.client_name);
      return !!(c&&c.manager_name===salesMgrFilter);
    });
  }
  return rows;
}
function salesHistoryClient227329(r){
  if(r?.client_id){
    const c=(allClients||[]).find(x=>String(x.id)===String(r.client_id));
    if(c)return c;
  }
  return matchPHClient(r?.client_name||'');
}
function renderSalesRegions227329(){
  const root=document.getElementById('sales-regions');if(!root)return;
  const title=document.getElementById('sales-regions-title');
  const mgr=salesMgrFilter==='all'?'все менеджеры':salesMgrFilter;
  if(title)title.textContent='По регионам · '+salesYear+' · '+mgr;
  if(!(allPurchaseHistory||[]).length){
    root.innerHTML='<div style="font-size:12px;color:var(--sub);padding:8px 0">История 1С ещё не загружена.</div>';
    return;
  }
  const by=new Map();
  salesFilteredHistory227329().forEach(r=>{
    const c=salesHistoryClient227329(r);
    const region=String(c?.region||r.region||'Не определён').trim()||'Не определён';
    if(!by.has(region))by.set(region,{revenue:0,clients:new Set()});
    const x=by.get(region);
    x.revenue+=Number(r.revenue)||0;
    x.clients.add(String(c?.id||normalizeClientName(r.client_name)||r.client_name||''));
  });
  const preferred=['Витебск','Могилёв','Гомель'];
  const regions=[...new Set([...preferred,...by.keys()])];
  const maxRev=Math.max(1,...regions.map(r=>by.get(r)?.revenue||0));
  root.innerHTML=regions.map(r=>{
    const x=by.get(r)||{revenue:0,clients:new Set()};
    return '<div class="bar-row"><div class="bar-head"><span>'+regionTag(r)+' '+esc(r)+' · '+x.clients.size+' клиентов</span><span style="font-weight:600">'+fmt(x.revenue)+' BYN</span></div><div class="bar-bg"><div class="bar-fill" style="width:'+Math.round(x.revenue/maxRev*100)+'%"></div></div></div>';
  }).join('');
}

function setSalesYear(y,btn){
  salesYear=y;
  document.querySelectorAll('#sh-year-chips .chip').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  renderSalesRegions227329();
  renderSalesHistory();
}

function setSalesMgr(m,btn){
  salesMgrFilter=m;
  document.querySelectorAll('#sh-mgr-chips .chip').forEach(b=>b.classList.remove('active'));
  btn.classList.add('active');
  renderSalesRegions227329();
  renderSalesHistory();
}

function renderSalesHistory(){
  if(!allPurchaseHistory.length){
    document.getElementById('sh-empty').style.display='block';
    document.getElementById('sh-empty').textContent='История продаж ещё не загружена — нужна разовая заливка выгрузки из 1С в таблицу purchase_history.';
    document.getElementById('sh-body').style.display='none';
    return;
  }
  let rows=salesFilteredHistory227329();
  if(!rows.length){
    document.getElementById('sh-empty').style.display='block';
    document.getElementById('sh-empty').textContent='Нет данных за '+salesYear+' год'+(salesMgrFilter!=='all'?' по менеджеру '+salesMgrFilter:'')+'.';
    document.getElementById('sh-body').style.display='none';
    return;
  }
  document.getElementById('sh-empty').style.display='none';
  document.getElementById('sh-body').style.display='block';

  // По месяцам: выручка + АКБ (сколько клиентов реально закупились в месяце).
  // АКБ — ключевая метрика: показывает не только сумму, но и сколько клиентов
  // «сработало». Можно продать много одному клиенту и мало кому ещё — АКБ это
  // покажет. Считаем из той же истории продаж, отдельный отчёт не нужен.
  const byMonth={}, akbMonth={};
  rows.forEach(r=>{
    const m=(r.month||'').slice(0,7);
    byMonth[m]=(byMonth[m]||0)+(r.revenue||0);
    if(!akbMonth[m])akbMonth[m]=new Set();
    if(r.client_name)akbMonth[m].add(normalizeClientName(r.client_name));
  });
  const monthNames=['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
  const months=Array.from({length:12},(_,i)=>salesYear+'-'+String(i+1).padStart(2,'0'));
  const maxM=Math.max(1,...months.map(m=>byMonth[m]||0));
  document.getElementById('sh-months').innerHTML=months.map((m,i)=>{
    const v=byMonth[m]||0;
    const akb=akbMonth[m]?akbMonth[m].size:0;
    return '<div class="bar-row"><div class="bar-head"><span>'+monthNames[i]+' '+salesYear
      +(akb?' <span class="tag tag-gray" style="font-size:10px">АКБ '+akb+'</span>':'')
      +'</span><span style="font-weight:600">'+fmt(v)+' BYN</span></div>'
      +'<div class="bar-bg"><div class="bar-fill" style="width:'+Math.round(v/maxM*100)+'%"></div></div></div>';
  }).join('');

  // По категориям (топ-10)
  const byCat={};
  rows.forEach(r=>{const cat=r.category||'Без категории';byCat[cat]=(byCat[cat]||0)+(r.revenue||0);});
  const cats=Object.entries(byCat).sort((a,b)=>b[1]-a[1]).slice(0,10);
  const maxC=Math.max(1,...cats.map(c=>c[1]));
  document.getElementById('sh-categories').innerHTML=cats.map(([cat,v])=>{
    return '<div class="bar-row"><div class="bar-head"><span>'+esc(cat)+'</span><span style="font-weight:600">'+fmt(v)+' BYN</span></div><div class="bar-bg"><div class="bar-fill" style="width:'+Math.round(v/maxC*100)+'%"></div></div></div>';
  }).join('');
}

function filterTaskClients(){
  const q=document.getElementById('nt-client-search').value.toLowerCase();
  const list=document.getElementById('nt-client-list');
  if(!q){list.style.display='none';return;}
  const filtered=allClients.filter(c=>c.name.toLowerCase().includes(q)).slice(0,10);
  list.style.display=filtered.length?'block':'none';
  list.innerHTML=filtered.map(c=>'<div style="padding:10px 12px;cursor:pointer;border-bottom:1px solid var(--border);font-size:14px" onmousedown="selectTaskClient(\''+c.id+'\',\''+escAttr(c.name)+'\')">'+esc(c.name)+'</div>').join('');
}

function selectTaskClient(id,name){
  document.getElementById('nt-client').value=id;
  document.getElementById('nt-client-search').value=name;
  document.getElementById('nt-client-list').style.display='none';
  showTaskClientSchedule(id);
}

function showTaskClientSchedule(clientId){
  const c=allClients.find(x=>x.id===clientId);
  const el=document.getElementById('nt-client-schedule');
  if(!c){el.style.display='none';return;}
  const freq=visitFrequencyDays(c.role_type);
  const perMonth=Math.max(1,Math.round(30/freq));
  const monthPrefix=TODAY.slice(0,7); // "2026-07"
  const monthPlans=allRoutePlans.filter(r=>nameLooseMatch(r.client_name,c.name)&&r.visit_date.startsWith(monthPrefix));
  const uniqueDates=[...new Set(monthPlans.map(r=>r.visit_date))].sort();
  const upcomingDates=uniqueDates.filter(d=>d>=TODAY);
  const dateFmt=d=>new Date(d+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'short'});
  const datesStr=uniqueDates.length?uniqueDates.map(dateFmt).join(', '):'нет запланированных визитов в этом месяце';
  el.style.display='block';
  el.innerHTML='📅 Категория '+(c.role_type||'—')+' · норматив ≈'+perMonth+' визит(а)/мес по регламенту<br>Визиты в этом месяце ('+uniqueDates.length+'): <strong>'+datesStr+'</strong>';
  if(upcomingDates.length){
    document.getElementById('nt-date').value=upcomingDates[0];
  }
  // Авто-рекомендация текста задачи — можно отредактировать перед сохранением
  const textEl=document.getElementById('nt-text');
  if(textEl) textEl.value=generateTaskRecommendation(c);
  // История переговоров по клиенту (та же логика сопоставления, что и в карточке клиента)
  showTaskClientNegotiations(c);
}

function showTaskClientNegotiations(c){
  const negEl=document.getElementById('nt-client-negotiations');
  if(!negEl)return;
  const cName=c.name.trim().toLowerCase();
  const cMgr=(c.manager_name||'').trim().toLowerCase();
  const neg=allNegotiations.filter(n=>{
    if(!n.client_name)return false;
    const nName=n.client_name.trim().toLowerCase();
    const nMgr=(n.manager_name||'').trim().toLowerCase();
    const nameMatch=nName===cName||nName.includes(cName)||cName.includes(nName);
    if(!nameMatch)return false;
    if(cMgr&&nMgr&&cMgr!==nMgr)return false;
    return true;
  });
  if(!neg.length){negEl.style.display='none';return;}
  negEl.style.display='block';
  negEl.innerHTML='<div style="font-size:11px;font-weight:600;color:var(--sub);text-transform:uppercase;margin-bottom:6px">📋 История переговоров</div>'
    +neg.map(n=>'<div style="background:var(--bg);border-radius:8px;padding:8px 10px;margin-bottom:6px;border-left:3px solid var(--am)"><div style="font-size:10px;color:var(--sub);margin-bottom:3px">👤 '+n.manager_name+'</div><div style="font-size:12px;color:var(--text);line-height:1.5;white-space:pre-wrap">'+n.notes+'</div></div>').join('');
}

function generateTaskRecommendation(c){
  const visits=sortVisitsDesc(allVisits.filter(v=>v.client_id===c.id));
  const lastVisit=visits[0];
  const parts=[];

  // Реальный анализ (та же логика, что в "Проверить клиентов"), а не шаблонная
  // фраза про "категорию с наибольшим оборотом" — это раньше сюда попадало
  // случайно и выглядело как бессмысленный авто-текст.
  const curMonth=TODAY.slice(0,7);
  const prevD=new Date(TODAY+'T00:00:00');prevD.setMonth(prevD.getMonth()-1);
  const prevMonth=toLocalDate(prevD).slice(0,7);
  const hist=getClientHistFast(c);
  const curRev=hist.filter(r=>(r.month||'').startsWith(curMonth)).reduce((s,r)=>s+(r.revenue||0),0);
  const prevRev=hist.filter(r=>(r.month||'').startsWith(prevMonth)).reduce((s,r)=>s+(r.revenue||0),0);
  const withQty=hist.filter(r=>(r.qty||0)>0||(r.revenue||0)>0);
  const lastPurchMonth=withQty.length?withQty.map(r=>r.month).sort().slice(-1)[0]:null;
  const daysSincePurchase=lastPurchMonth?Math.round((new Date(TODAY+'T00:00:00')-new Date(lastPurchMonth+'T00:00:00'))/86400000):null;

  parts.push('Плановый визит (категория '+(c.role_type||'—')+').');
  // Формулировка "продажи снизились на X%" отключена по тем же причинам, что и
  // в "Проверить клиентов" — вернёмся к ней отдельно, когда согласуем настройку.
  if(daysSincePurchase!=null&&daysSincePurchase>45){
    parts.push('Не заказывал уже '+daysSincePurchase+' дней (последняя отгрузка: '+monthLabel(lastPurchMonth)+') — узнать причину.');
  } else {
    parts.push('Проверить остатки на полке и предложить дозаказ по ассортименту.');
  }
  if(lastVisit){
    const d=Math.abs(daysDiff(lastVisit.date));
    if(d>0)parts.push('Предыдущий визит: '+d+' дн. назад'+(lastVisit.result?' ('+lastVisit.result+')':'')+'.');
    else if(lastVisit.result)parts.push('Итог визита: '+lastVisit.result+'.');
  } else {
    parts.push('Визитов в CRM ещё не было — уточнить контактное лицо и текущие остатки.');
  }
  return parts.join(' ');
}

function openAddTask(){
  document.getElementById('nt-client-search').value='';
  document.getElementById('nt-client').value='';
  document.getElementById('nt-client-list').style.display='none';
  document.getElementById('nt-client-schedule').style.display='none';
  document.getElementById('nt-client-negotiations').style.display='none';
  document.getElementById('nt-text').value='';
  document.getElementById('modal-add-task').classList.add('open');
}

function closeModal(id){
  document.getElementById(id).classList.remove('open');
}

document.querySelectorAll(".modal-bg").forEach(m=>m.addEventListener("click",e=>{if(e.target===m)m.classList.remove("open");}));

// ===== Перехват кнопки "Назад" на телефоне (№5) =====
// Раньше первое же нажатие "Назад" на телефоне закрывало весь сайт, потому что
// это одностраничное приложение и в истории браузера нет промежуточных шагов.
// Теперь:
//   1) если открыто какое-то модальное окно (карточка клиента, визит и т.д.) —
//      "Назад" просто закрывает его, а не выходит с сайта;
//   2) если ничего не открыто — спрашиваем подтверждение "Выйти из CRM?".
// Технически держим в истории браузера один "фиктивный" шаг и восстанавливаем
// его после каждого "Назад", чтобы кнопка не выкидывала со страницы без спроса.
(function(){
  function closeTopModal(){
    const open=document.querySelectorAll('.modal-bg.open');
    if(open.length){open[open.length-1].classList.remove('open');return true;}
    return false;
  }
  history.pushState({crm:true},'');
  window.addEventListener('popstate',function(){
    if(closeTopModal()){
      history.pushState({crm:true},'');
      return;
    }
    if(confirm('Выйти из CRM?')){
      history.back();
    } else {
      history.pushState({crm:true},'');
    }
  });
})();

// Auth handling

function crmIsRecoveryUrlV1(){
 try{
   const h=new URLSearchParams(location.hash.replace(/^#/,''));
   const q=new URLSearchParams(location.search);
   return h.get('type')==='recovery'||q.get('type')==='recovery';
 }catch(_){return false}
}
function crmShowPasswordRecoveryV1(){
 let screen=document.getElementById('crm-password-recovery-v1');
 if(screen){screen.style.display='flex';return}
 screen=document.createElement('div');
 screen.id='crm-password-recovery-v1';
 screen.style.cssText='position:fixed;inset:0;z-index:2147483000;background:#f3f6fb;display:flex;align-items:center;justify-content:center;padding:18px;font-family:Arial,sans-serif';
 screen.innerHTML='<form id="crm-recovery-form-v1" style="background:#fff;border:1px solid #dce5f0;border-radius:14px;padding:26px;width:min(440px,100%);box-shadow:0 10px 35px #152a4a18">'
  +'<h2 style="margin:0 0 8px;color:#143e65">РЕСАНТА CRM · Новый пароль</h2>'
  +'<p style="font-size:13px;color:#526176">Ссылка подтверждена. Установите новый пароль для своей учётной записи.</p>'
  +'<label style="display:block;font-size:12px;margin:12px 0 5px">Новый пароль</label>'
  +'<input id="crm-recovery-pass-v1" type="password" autocomplete="new-password" required minlength="10" style="width:100%;box-sizing:border-box;padding:11px;border:1px solid #cbd5e1;border-radius:8px">'
  +'<label style="display:block;font-size:12px;margin:12px 0 5px">Повторите новый пароль</label>'
  +'<input id="crm-recovery-confirm-v1" type="password" autocomplete="new-password" required minlength="10" style="width:100%;box-sizing:border-box;padding:11px;border:1px solid #cbd5e1;border-radius:8px">'
  +'<p style="font-size:12px;color:#6d7c89">Минимум 10 символов: заглавная и строчная латинские буквы и цифра.</p>'
  +'<div id="crm-recovery-error-v1" role="alert" style="font-size:13px;color:#a11b1b;margin:9px 0"></div>'
  +'<button type="submit" style="background:#1761a2;color:white;border:0;border-radius:8px;padding:12px 16px;cursor:pointer">Сохранить пароль</button></form>';
 document.body.appendChild(screen);
 const form=screen.querySelector('form');
 form.onsubmit=async(e)=>{
   e.preventDefault();
   const value=screen.querySelector('#crm-recovery-pass-v1').value;
   const confirm=screen.querySelector('#crm-recovery-confirm-v1').value;
   const error=screen.querySelector('#crm-recovery-error-v1');
   error.textContent='';
   if(!(value.length>=10&&/[a-z]/.test(value)&&/[A-Z]/.test(value)&&/[0-9]/.test(value))){error.textContent='Пароль не соответствует требованиям безопасности.';return}
   if(value!==confirm){error.textContent='Пароли не совпадают.';return}
   const btn=form.querySelector('button[type=submit]');btn.disabled=true;
   try{
     const result=await db.auth.updateUser({password:value});
     if(result.error)throw result.error;
     await db.auth.signOut({scope:'local'});
     try{history.replaceState({},'',location.pathname)}catch(_){}
     screen.remove();
     currentUser=null;currentProfile=null;
     document.body.classList.remove('crm-auditor-mode');
     document.getElementById('app').style.display='none';
     document.getElementById('login-wrap').style.display='flex';
     showLoginForm();
     const info=document.getElementById('login-info');
     if(info){info.style.display='block';info.textContent='✅ Пароль сохранён. Теперь войдите по email с новым паролем.'}
   }catch(err){error.textContent='Не удалось сохранить пароль: '+String(err?.message||err)}
   finally{btn.disabled=false}
 };
}
async function initAuth(){
  // Recovery URLs must never bootstrap sales, GPS or warehouse before the
  // PASSWORD_RECOVERY event has verified the one-time link.
  if(crmIsRecoveryUrlV1()){
    document.getElementById('login-wrap').style.display='flex';
    const info=document.getElementById('login-info');
    if(info){info.textContent='Проверяем ссылку для смены пароля…';info.style.display='block'}
    return;
  }
  const {data:{session}} = await db.auth.getSession();
  if(session && session.user){
    currentUser=session.user;
    await loadProfileAndStart();
    return;
  }
  document.getElementById('login-wrap').style.display='flex';
}

document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible')crmEnsureFreshSessionV236166(false).catch(e=>console.warn('CRM auth resume',e));
});
window.addEventListener('focus',()=>crmEnsureFreshSessionV236166(false).catch(e=>console.warn('CRM auth focus',e)));

function crmHandleAuthEventV20261105(event,session){
  if(event==='PASSWORD_RECOVERY'){
    // Defer user interaction until the auth callback returns: no auth calls
    // inside the onAuthStateChange handler (prevents session deadlock).
    setTimeout(crmShowPasswordRecoveryV1,0);
    return;
  }
  if(event==='SIGNED_OUT'){
    // Android WebView может прислать поздний SIGNED_OUT от старого refresh-потока
    // уже после успешного нового входа. Серверная свежая сессия при этом жива.
    if(!crmExplicitSignOutV236258&&Date.now()<=crmFreshSessionUntilV236258&&crmFreshSessionV236258){
      setTimeout(async()=>{
        const session=await crmRecoverFreshSessionV236258();
        if(session?.user){
          currentUser=session.user;
          if(!currentProfile)await loadProfileAndStart();
          return;
        }
        crmShowSignedOutUiV236258();
      },180);
      return;
    }
    crmShowSignedOutUiV236258();
  }
}
// Android WebView: await the *initial* session recovery before subscribing to
// auth events. Some supabase-js v2 versions may deadlock when onAuthStateChange
// registers during the initial token-refresh/lock acquisition.
// Desktop retains the verified legacy init order and all business logic.
const crmNativeAndroidAuthInitV20261105=/Android/i.test(navigator.userAgent||'') &&
  window.Capacitor?.isNativePlatform?.()===true &&
  window.Capacitor?.getPlatform?.()==='android';
function crmListenToAuthV20261105(){
  db.auth.onAuthStateChange(crmHandleAuthEventV20261105);
}
if(crmNativeAndroidAuthInitV20261105 && !crmIsRecoveryUrlV1()){
  void (async()=>{
    console.info('AIR3 auth diagnostic: initial session recovery started');
    try{
      await withTimeout(initAuth(),25000,'initial Android WebView session');
      console.info('AIR3 auth diagnostic: initial session recovery settled');
    }catch(e){
      // Auth init failures should not prevent password login or leave the
      // listener unregistered. Keep the pre-existing signed-out UI.
      console.warn('AIR3 initial auth recovery incomplete:',String(e?.message||e).slice(0,120));
    }finally{
      crmListenToAuthV20261105();
      console.info('AIR3 auth diagnostic: listener ready');
    }
  })();
}else{
  crmListenToAuthV20261105();
  initAuth();
}


// ===== ABC-АНАЛИЗ ПО 14 ТОВАРНЫМ ГРУППАМ =====
// Источник истины — purchase_history из 1С. Суммы используются с НДС ровно
// в том виде, в каком они пришли в CRM. Возвраты/отрицательные реализации
// уменьшают нетто-оборот конкретного SKU. Каждая группа рассчитывается отдельно.
const ABC_GROUPS=[
  'Инструмент','Инструмент Ресанта','Климатическое оборудование','Лампы',
  'Насосы','Насосы Ресанта','Оборудование','Расходные материалы',
  'Ручной инструмент','Садовая техника','Сварочные аппараты',
  'Стабилизаторы, ЛАТРы','ЭЛЕКТРОГЕНЕРАТОРЫ','ЭЛЕКТРОУСТАНОВОЧНЫЕ ИЗДЕЛИЯ'
];
let _abcUiReady=false,_abcLastExport=[];
let _abcClientMapSig='',_abcClientById=null,_abcClientByName=null,_abcAmbiguousNames=null;
let _abcGlobalFirstSig='',_abcGlobalFirstMonth=null;

function abcNorm(v){return String(v||'').toLowerCase().replace(/ё/g,'е').replace(/[«»"'`]/g,'').replace(/[^a-zа-я0-9]+/gi,' ').replace(/\s+/g,' ').trim();}
const _abcGroupMap=(()=>{const m=new Map();ABC_GROUPS.forEach(g=>m.set(abcNorm(g),g));return m;})();
function abcCanonicalGroup(v){return _abcGroupMap.get(abcNorm(v))||'';}
function abcMonthShift(month,delta){
  const m=String(month||'').match(/^(\d{4})-(\d{2})$/);if(!m)return '';
  const d=new Date(Number(m[1]),Number(m[2])-1+delta,1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
}
function abcPeriodMonths(mode,offset){
  const count=String(mode)==='12'?12:3, end=abcMonthShift(TODAY.slice(0,7),-(offset||0)*count), out=[];
  for(let i=count-1;i>=0;i--)out.push(abcMonthShift(end,-i));
  return out;
}
function abcPeriodText(mode,offset){const a=abcPeriodMonths(mode,offset);return monthLabel(a[0])+' — '+monthLabel(a[a.length-1]);}
function abcNumber(v){const n=Number(v);return Number.isFinite(n)?n:0;}

// Старые месяцы purchase_history могли быть загружены до появления колонки SKU.
// Поэтому артикул восстанавливается не только из строки продажи, но и из полного
// прайса/остатков. Автоподстановка выполняется ТОЛЬКО при однозначном совпадении:
// 1) точное нормализованное название товара;
// 2) уникальная модель внутри товарной группы;
// 3) уникальная модель во всём каталоге.
// Неоднозначные совпадения намеренно не подставляются, чтобы не приписать продаже
// артикул другого товара.
let _abcCatalogSkuSig='',_abcSkuByProduct=null,_abcSkuByGroupModel=null,_abcSkuByModel=null;
function abcModelTokens(v){
  const s=String(v||'').toUpperCase().replace(/Ё/g,'Е');
  const found=s.match(/[A-ZА-Я0-9]+(?:[-/][A-ZА-Я0-9]+)+/g)||[];
  return [...new Set(found.map(x=>x.replace(/\s+/g,'')).filter(x=>/[A-ZА-Я]/.test(x)&&/\d/.test(x)&&x.length>=4))];
}
function abcUniqueSkuMap(source){
  const out=new Map();
  source.forEach((set,key)=>{if(set&&set.size===1)out.set(key,[...set][0]);});
  return out;
}
function abcBuildCatalogSkuMap(){
  const priceStamp=(allPrice||[]).map(x=>String(x.updated_at||x.created_at||'')).sort().pop()||'';
  const stockStamp=(allStock||[]).map(x=>String(x.report_date||x.updated_at||x.created_at||'')).sort().pop()||'';
  const sig=(allPrice||[]).length+'|'+priceStamp+'|'+(allStock||[]).length+'|'+stockStamp;
  if(sig===_abcCatalogSkuSig&&_abcSkuByProduct)return;
  _abcCatalogSkuSig=sig;
  const byProduct=new Map(),byGroupModel=new Map(),byModel=new Map();
  const add=(row)=>{
    const sku=String(row&&row.sku||'').trim(),skuKey=_normSku(sku),product=String(row&&row.product||'').trim();
    if(!skuKey||!product)return;
    const p=abcNorm(product);
    if(p){if(!byProduct.has(p))byProduct.set(p,new Set());byProduct.get(p).add(sku);}
    const group=abcCanonicalGroup(row&&row.category);
    abcModelTokens(product).forEach(model=>{
      if(!byModel.has(model))byModel.set(model,new Set());byModel.get(model).add(sku);
      if(group){
        const key=group+'|'+model;
        if(!byGroupModel.has(key))byGroupModel.set(key,new Set());
        byGroupModel.get(key).add(sku);
      }
    });
  };
  (allPrice||[]).forEach(add);
  // Остатки используются как второй справочник, включая нулевые остатки:
  // артикул нужен для истории продаж независимо от текущего наличия.
  (allStock||[]).forEach(add);
  _abcSkuByProduct=abcUniqueSkuMap(byProduct);
  _abcSkuByGroupModel=abcUniqueSkuMap(byGroupModel);
  _abcSkuByModel=abcUniqueSkuMap(byModel);
}
function abcResolveSku(r,group){
  const direct=String(r&&r.sku||'').trim();
  if(direct)return direct;
  abcBuildCatalogSkuMap();
  const productKey=abcNorm(r&&r.product);
  if(productKey&&_abcSkuByProduct.has(productKey))return _abcSkuByProduct.get(productKey);
  const g=group||abcCanonicalGroup(r&&r.category);
  const models=abcModelTokens(r&&r.product);
  for(const model of models){
    const key=g?g+'|'+model:'';
    if(key&&_abcSkuByGroupModel.has(key))return _abcSkuByGroupModel.get(key);
  }
  for(const model of models)if(_abcSkuByModel.has(model))return _abcSkuByModel.get(model);
  return '';
}
function abcSkuKey(r,group){const sku=_normSku(abcResolveSku(r,group));return sku?'sku:'+sku:'p:'+abcNorm(r&&r.product);}
function abcDisplaySku(r,group){return abcResolveSku(r,group)||'—';}

function abcBuildClientMap(){
  const sig=allClients.length+'|'+allClientAliases.length+'|'+allClients.map(c=>c.id+':'+c.manager_name).join(';');
  if(_abcClientMapSig===sig&&_abcClientById)return;
  _abcClientMapSig=sig;_abcClientById=new Map();_abcClientByName=new Map();_abcAmbiguousNames=new Set();
  const put=(name,c)=>{const k=canonicalSalesClientName(name);if(!k)return;if(_abcClientByName.has(k)&&_abcClientByName.get(k)?.id!==c.id){_abcClientByName.delete(k);_abcAmbiguousNames.add(k);}else if(!_abcAmbiguousNames.has(k))_abcClientByName.set(k,c);};
  allClients.forEach(c=>{_abcClientById.set(String(c.id),c);put(c.name,c);clientNameVariants(c).forEach(n=>put(n,c));});
  (allClientAliases||[]).forEach(a=>{const c=_abcClientById.get(String(a.client_id));if(c)put(a.alias_name,c);});
}
function abcClientForRow(r){abcBuildClientMap();const id=String(r&&r.client_id||'');if(id&&_abcClientById.has(id))return _abcClientById.get(id);const k=canonicalSalesClientName(r&&r.client_name);return k&&!_abcAmbiguousNames.has(k)?(_abcClientByName.get(k)||null):null;}
function abcGlobalFirstMonths(){
  const sig=allPurchaseHistory.length+'|'+(allPurchaseHistory[allPurchaseHistory.length-1]?.month||'');
  if(sig===_abcGlobalFirstSig&&_abcGlobalFirstMonth)return _abcGlobalFirstMonth;
  _abcGlobalFirstSig=sig;_abcGlobalFirstMonth=new Map();
  allPurchaseHistory.forEach(r=>{const g=abcCanonicalGroup(r.category),k=abcSkuKey(r,g),m=String(r.month||'').slice(0,7);if(!g||!k||!/^\d{4}-\d{2}$/.test(m))return;const z=g+'|'+k;if(!_abcGlobalFirstMonth.has(z)||m<_abcGlobalFirstMonth.get(z))_abcGlobalFirstMonth.set(z,m);});
  return _abcGlobalFirstMonth;
}
function abcRowsFor(scope,manager,clientId,months,group){
  const monthSet=new Set(months),unresolved={count:0};
  let source=allPurchaseHistory;
  if(scope==='client'){
    const c=allClients.find(x=>String(x.id)===String(clientId));
    source=c?(_clientHistCache[c.name]||getClientHistFast(c)):[];
  }
  const rows=[];
  source.forEach(r=>{
    const m=String(r.month||'').slice(0,7),g=abcCanonicalGroup(r.category);
    if(!monthSet.has(m)||!g||(group&&group!=='all'&&g!==group))return;
    if(scope==='manager'){
      const c=abcClientForRow(r);if(!c){unresolved.count++;return;}
      if(manager!=='all'&&c.manager_name!==manager)return;
    }
    if(scope==='client'){
      const c=allClients.find(x=>String(x.id)===String(clientId));
      if(r.client_id&&String(r.client_id)!==String(clientId))return;
      if(!r.client_id&&c&&!clientNameVariants(c).some(n=>nameLooseMatch(r.client_name,n)))return;
    }
    rows.push({...r,_abcGroup:g});
  });
  rows._unresolved=unresolved.count;return rows;
}
function abcAggregate(rows){
  const groups=new Map(),first=abcGlobalFirstMonths();
  (rows||[]).forEach(r=>{
    const g=r._abcGroup||abcCanonicalGroup(r.category);if(!g)return;
    const k=abcSkuKey(r,g);if(!k||k==='p:')return;
    if(!groups.has(g))groups.set(g,new Map());const gm=groups.get(g);
    if(!gm.has(k))gm.set(k,{key:k,group:g,sku:abcDisplaySku(r,g),product:String(r.product||'Без наименования').trim(),subgroup:String(r.subgroup||'Прочее').trim(),revenue:0,qty:0,lastMonth:'',firstMonth:first.get(g+'|'+k)||'',rows:0});
    const x=gm.get(k);x.revenue+=abcNumber(r.revenue);x.qty+=abcNumber(r.qty);x.rows++;const m=String(r.month||'').slice(0,7);if(m>x.lastMonth)x.lastMonth=m;
    if(!x.sku||x.sku==='—')x.sku=abcDisplaySku(r,g);if((r.product||'').length>x.product.length)x.product=String(r.product).trim();
  });
  const out=[];
  ABC_GROUPS.forEach(g=>{
    const items=[...(groups.get(g)?.values()||[])];if(!items.length)return;
    const positive=items.filter(x=>x.revenue>0).sort((a,b)=>b.revenue-a.revenue||b.qty-a.qty),positiveTotal=positive.reduce((s,x)=>s+x.revenue,0),netTotal=items.reduce((s,x)=>s+x.revenue,0);
    let cum=0;positive.forEach(x=>{const prev=positiveTotal?cum/positiveTotal:0;x.baseClass=prev<.80?'A':prev<.95?'B':'C';x.share=positiveTotal?x.revenue/positiveTotal:0;cum+=x.revenue;x.cumulative=positiveTotal?cum/positiveTotal:0;const recentNew=x.firstMonth&&x.firstMonth>=abcMonthShift(TODAY.slice(0,7),-1);x.class=(recentNew&&x.baseClass==='C')?'N':x.baseClass;});
    items.filter(x=>x.revenue<=0).forEach(x=>{x.baseClass='R';x.class='R';x.share=0;x.cumulative=0;});
    items.sort((a,b)=>{const rank={A:0,B:1,C:2,N:3,R:4};return (rank[a.class]??9)-(rank[b.class]??9)||b.revenue-a.revenue;});
    out.push({group:g,items,positiveTotal,netTotal,counts:{A:items.filter(x=>x.class==='A').length,B:items.filter(x=>x.class==='B').length,C:items.filter(x=>x.class==='C').length,N:items.filter(x=>x.class==='N').length,R:items.filter(x=>x.class==='R').length}});
  });
  return out;
}
function abcManagerNames(){return [...new Set(allClients.map(c=>c.manager_name).filter(n=>n&&n!=='Не разобрано'))].sort((a,b)=>a.localeCompare(b,'ru'));}
function abcInitUI(){
  if(_abcUiReady)return;_abcUiReady=true;
  const gs=document.getElementById('abc-group');ABC_GROUPS.forEach(g=>gs.insertAdjacentHTML('beforeend','<option value="'+escAttr(g)+'">'+esc(g)+'</option>'));
  const ms=document.getElementById('abc-manager');abcManagerNames().forEach(n=>ms.insertAdjacentHTML('beforeend','<option value="'+escAttr(n)+'">'+esc(n)+'</option>'));
  if(currentProfile?.role!=='boss'){
    document.getElementById('abc-scope').value='manager';document.querySelector('#abc-scope option[value="branch"]').disabled=true;ms.value=currentProfile?.name||'';ms.disabled=true;
  }
  abcRefreshClientDatalist();abcScopeChanged(false);
}
function abcRefreshClientDatalist(){
  const dl=document.getElementById('abc-client-datalist');if(!dl)return;const mgr=document.getElementById('abc-manager')?.value||'all';
  const list=allClients.filter(c=>(currentProfile?.role==='boss'||c.manager_name===currentProfile?.name)&&(mgr==='all'||c.manager_name===mgr)).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  dl.innerHTML=list.map(c=>'<option value="'+escAttr(c.name)+'">'+esc(c.manager_name||'—')+'</option>').join('');
}
function abcResolveClient(rerender){
  const input=document.getElementById('abc-client-search'),hidden=document.getElementById('abc-client-id');if(!input||!hidden)return;
  const q=abcNorm(input.value),mgr=document.getElementById('abc-manager')?.value||'all';
  const matches=allClients.filter(c=>(mgr==='all'||c.manager_name===mgr)&&abcNorm(c.name)===q&&(currentProfile?.role==='boss'||c.manager_name===currentProfile?.name));
  hidden.value=matches.length===1?matches[0].id:'';if(rerender!==false)renderABC();
}
function abcScopeChanged(rerender){
  abcInitUI();const scope=document.getElementById('abc-scope').value;
  document.getElementById('abc-manager-wrap').style.display=scope==='branch'?'none':'';document.getElementById('abc-client-wrap').style.display=scope==='client'?'':'none';
  if(scope==='manager'&&currentProfile?.role!=='boss')document.getElementById('abc-manager').value=currentProfile?.name||'';
  abcRefreshClientDatalist();if(rerender!==false)renderABC();
}
function abcManagerChanged(){document.getElementById('abc-client-id').value='';document.getElementById('abc-client-search').value='';abcRefreshClientDatalist();renderABC();}
function abcClassBadge(c){return '<span class="abc-badge abc-'+c+'">'+c+'</span>';}
function abcStockHtml(x){const st=x.sku&&x.sku!=='—'?_availBySku(x.sku):_stockForProduct(x.product);return st?'<span style="color:var(--g);font-weight:600">'+fmt(st.avail)+' шт</span><div style="font-size:10px;color:var(--sub)">'+esc(st.report_date||'')+'</div>':'<span style="color:var(--sub)">нет доступного</span>';}
function abcItemRow(x){return '<tr><td>'+abcClassBadge(x.class)+'</td><td style="white-space:nowrap">'+esc(x.sku)+'</td><td><b>'+esc(x.product)+'</b><div style="font-size:10px;color:var(--sub)">'+esc(x.subgroup)+'</div></td><td style="white-space:nowrap;text-align:right"><b>'+fmt(x.revenue)+'</b></td><td style="white-space:nowrap;text-align:right">'+(x.share*100).toFixed(1)+'%</td><td style="white-space:nowrap;text-align:right">'+fmt(x.qty)+'</td><td style="white-space:nowrap">'+(x.lastMonth?monthLabel(x.lastMonth):'—')+'</td><td>'+abcStockHtml(x)+'</td></tr>';}
function abcGroupHtml(g,cls,search){
  let items=g.items.filter(x=>(cls==='all'||x.class===cls)&&(!search||abcNorm(x.sku+' '+x.product+' '+x.subgroup).includes(search)));
  const shown=items.slice(0,120),more=items.length-shown.length;
  return '<div class="card abc-group-card"><div class="abc-head"><div><div class="card-title" style="margin-bottom:4px">'+esc(g.group)+'</div><div style="font-size:11px;color:var(--sub)">Нетто-оборот с НДС: <b>'+fmt(g.netTotal)+' BYN</b> · SKU: '+g.items.length+'</div></div><div style="display:flex;gap:5px;flex-wrap:wrap">'+abcClassBadge('A')+'<span style="font-size:12px;padding-top:4px">'+g.counts.A+'</span>'+abcClassBadge('B')+'<span style="font-size:12px;padding-top:4px">'+g.counts.B+'</span>'+abcClassBadge('C')+'<span style="font-size:12px;padding-top:4px">'+g.counts.C+'</span>'+(g.counts.N?abcClassBadge('N')+'<span style="font-size:12px;padding-top:4px">'+g.counts.N+'</span>':'')+'</div></div>'+(shown.length?'<div class="abc-table-wrap"><table class="abc-table"><thead><tr><th>Класс</th><th>SKU</th><th>Товар</th><th style="text-align:right">Оборот с НДС</th><th style="text-align:right">Доля</th><th style="text-align:right">Кол-во</th><th>Последняя продажа</th><th>Остаток Витебск</th></tr></thead><tbody>'+shown.map(abcItemRow).join('')+'</tbody></table></div>':'<div style="font-size:12px;color:var(--sub)">По выбранному фильтру позиций нет.</div>')+(more>0?'<div style="font-size:11px;color:var(--sub);margin-top:7px">Показаны первые 120 из '+items.length+'. Используйте поиск или выгрузку CSV.</div>':'')+'</div>';
}
function abcRecommendations(client,mode,group){
  if(!client)return {hold:[],develop:[],lost:[],potential:[]};
  const curMonths=abcPeriodMonths(mode,0),prevMonths=abcPeriodMonths(mode,1);
  const cur=abcAggregate(abcRowsFor('client','all',client.id,curMonths,group)),prev=abcAggregate(abcRowsFor('client','all',client.id,prevMonths,group));
  const curMap=new Map(),prevMap=new Map();cur.forEach(g=>g.items.forEach(x=>curMap.set(g.group+'|'+x.key,x)));prev.forEach(g=>g.items.forEach(x=>prevMap.set(g.group+'|'+x.key,x)));
  const hold=[...curMap.values()].filter(x=>x.class==='A').sort((a,b)=>b.revenue-a.revenue);
  const develop=[...curMap.values()].filter(x=>x.class==='B').sort((a,b)=>b.revenue-a.revenue);
  const lost=[...prevMap.values()].filter(x=>x.class==='A'&&(!curMap.get(x.group+'|'+x.key)||curMap.get(x.group+'|'+x.key).revenue<=0)).sort((a,b)=>b.revenue-a.revenue);
  const branch=abcAggregate(abcRowsFor('branch','all','',curMonths,group)),clientKeys=new Set([...curMap.keys()]);const potential=[];
  branch.forEach(g=>g.items.filter(x=>x.class==='A').forEach(x=>{if(clientKeys.has(g.group+'|'+x.key))return;const st=x.sku&&x.sku!=='—'?_availBySku(x.sku):_stockForProduct(x.product);if(st&&st.avail>0)potential.push({...x,avail:st.avail});}));
  potential.sort((a,b)=>b.revenue-a.revenue);return {hold,develop,lost,potential};
}
function abcRecRows(arr,empty,limit,showPrev){
  const list=(arr||[]).slice(0,limit||8);if(!list.length)return '<div style="font-size:12px;color:var(--sub)">'+empty+'</div>';
  return list.map(x=>'<div class="abc-rec-row"><div><b>'+esc(x.sku!=='—'?x.sku:'')+'</b> '+esc(x.product)+'<div style="font-size:10px;color:var(--sub)">'+esc(x.group)+(showPrev?' · прошлый период '+fmt(x.revenue)+' BYN':'')+'</div></div><div style="white-space:nowrap;text-align:right">'+(x.avail!=null?'<b>'+fmt(x.avail)+' шт</b>':'<b>'+fmt(x.revenue)+' BYN</b>')+'</div></div>').join('');
}
function abcClientActionsHtml(client,mode,group){
  const r=abcRecommendations(client,mode,group);
  return '<div class="abc-rec-grid"><div class="abc-rec-card"><div class="abc-rec-title" style="color:var(--g)">✅ Удержать: A клиента</div>'+abcRecRows(r.hold,'Нет текущих A-позиций.',8,false)+'</div><div class="abc-rec-card"><div class="abc-rec-title" style="color:var(--r)">↩️ Вернуть: потерянные A</div>'+abcRecRows(r.lost,'Потерянных A не найдено.',8,true)+'</div><div class="abc-rec-card"><div class="abc-rec-title" style="color:var(--w)">📈 Развить: B клиента</div>'+abcRecRows(r.develop,'B-позиций для развития нет.',8,false)+'</div><div class="abc-rec-card"><div class="abc-rec-title" style="color:var(--a)">➕ Предложить: A филиала в наличии</div>'+abcRecRows(r.potential,'Доступных A-позиций, которых клиент не покупает, не найдено.',10,false)+'</div></div>';
}
function renderABC(){
  abcInitUI();const mode=document.getElementById('abc-period').value,group=document.getElementById('abc-group').value,scope=document.getElementById('abc-scope').value;
  let manager=document.getElementById('abc-manager').value;if(currentProfile?.role!=='boss')manager=currentProfile?.name||'';
  const clientId=document.getElementById('abc-client-id').value,cls=document.getElementById('abc-class').value,search=abcNorm(document.getElementById('abc-search').value),months=abcPeriodMonths(mode,0);
  const fresh=crmImportStatus('sales');document.getElementById('abc-freshness').innerHTML='<div style="padding:10px 12px;border-radius:9px;background:var(--bg);border:1px solid var(--border);font-size:12px;margin-bottom:12px">📥 Источник: продажи 1С с НДС. '+(fresh&&fresh.last_success_at?'Последнее успешное обновление: <b>'+crmDateTime(fresh.last_success_at)+'</b>.':'Дата обновления появится после успешного импорта продаж.')+'</div>';
  document.getElementById('abc-period-note').textContent='Расчёт: '+abcPeriodText(mode,0)+'. A — первые 80% оборота группы, B — следующие 15%, C — остаток. N — новая в истории позиция, R — нетто-возврат/оборот ≤ 0.';
  if(scope==='client'&&!clientId){document.getElementById('abc-kpi').innerHTML='';document.getElementById('abc-client-actions').style.display='none';document.getElementById('abc-results').innerHTML='<div class="card" style="font-size:13px;color:var(--sub)">Выберите клиента из подсказки, чтобы рассчитать его ABC и рекомендации.</div>';document.getElementById('abc-quality').innerHTML='';return;}
  const rows=abcRowsFor(scope,manager,clientId,months,group),groups=abcAggregate(rows),items=groups.flatMap(g=>g.items),net=groups.reduce((s,g)=>s+g.netTotal,0),counts={A:0,B:0,C:0,N:0,R:0};items.forEach(x=>counts[x.class]=(counts[x.class]||0)+1);
  let lostCount=0,client=null;if(scope==='client'){client=allClients.find(c=>String(c.id)===String(clientId));lostCount=abcRecommendations(client,mode,group).lost.length;}
  document.getElementById('abc-kpi').innerHTML='<div class="kpi"><div class="kpi-label">Оборот с НДС</div><div class="kpi-value">'+fmt(net)+'</div><div class="kpi-sub">BYN · '+abcPeriodText(mode,0)+'</div></div><div class="kpi"><div class="kpi-label">SKU класса A</div><div class="kpi-value ok">'+counts.A+'</div></div><div class="kpi"><div class="kpi-label">SKU класса B</div><div class="kpi-value warn">'+counts.B+'</div></div><div class="kpi"><div class="kpi-label">SKU C / N</div><div class="kpi-value">'+counts.C+' / '+counts.N+'</div></div>'+(scope==='client'?'<div class="kpi"><div class="kpi-label">Потерянные A</div><div class="kpi-value '+(lostCount?'bad':'ok')+'">'+lostCount+'</div><div class="kpi-sub">против '+abcPeriodText(mode,1)+'</div></div>':'');
  const actions=document.getElementById('abc-client-actions');if(scope==='client'&&client){actions.style.display='block';actions.innerHTML='<div class="card" style="margin-bottom:12px"><div class="abc-head"><div><div class="card-title" style="margin-bottom:3px">Рекомендации для '+esc(client.name)+'</div><div style="font-size:11px;color:var(--sub)">Конкретно: что удержать, вернуть, развить и предложить со склада Витебска.</div></div><button class="btn-secondary" onclick="openClient(\''+client.id+'\')">Открыть карточку клиента</button></div>'+abcClientActionsHtml(client,mode,group)+'</div>';}else{actions.style.display='none';actions.innerHTML='';}
  const unknown=allPurchaseHistory.filter(r=>months.includes(String(r.month||'').slice(0,7))&&r.category&&!abcCanonicalGroup(r.category)).length;
  document.getElementById('abc-quality').innerHTML=(rows._unresolved||unknown)?'<div style="padding:9px 11px;border-radius:8px;background:#FFFBEB;border:1px solid #FDE68A;color:#92400E;font-size:11px;margin-bottom:12px">Качество данных: '+(rows._unresolved?rows._unresolved+' строк не удалось однозначно привязать к клиенту/менеджеру. ':'')+(unknown?unknown+' строк относятся к группам вне утверждённого списка 14 групп и не участвуют в ABC.':'')+'</div>':'';
  _abcLastExport=[];groups.forEach(g=>g.items.filter(x=>(cls==='all'||x.class===cls)&&(!search||abcNorm(x.sku+' '+x.product+' '+x.subgroup).includes(search))).forEach(x=>_abcLastExport.push(x)));
  document.getElementById('abc-results').innerHTML=groups.length?groups.map(g=>abcGroupHtml(g,cls,search)).join(''):'<div class="card" style="font-size:13px;color:var(--sub)">За выбранный период продаж в утверждённых товарных группах не найдено.</div>';
}
function exportABCToCsv(){
  if(!_abcLastExport.length){alert('Сначала откройте ABC-анализ с нужными фильтрами.');return;}
  const rows=[['Группа','Класс','SKU','Товар','Подгруппа','Оборот с НДС BYN','Доля %','Количество','Последняя продажа']];
  _abcLastExport.forEach(x=>rows.push([x.group,x.class,x.sku,x.product,x.subgroup,x.revenue,(x.share*100).toFixed(2),x.qty,x.lastMonth]));
  const csv='\ufeff'+rows.map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(';')).join('\n'),blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='ABC_'+TODAY+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function openABCForClient(clientId){
  closeModal('modal-client');goPage('abc','ABC-анализ');abcInitUI();const c=allClients.find(x=>String(x.id)===String(clientId));if(!c)return;document.getElementById('abc-scope').value='client';document.getElementById('abc-manager').value=c.manager_name||'all';document.getElementById('abc-client-search').value=c.name;document.getElementById('abc-client-id').value=c.id;abcScopeChanged(false);renderABC();
}
function abcClientCardHtml(c){
  try{
    const r=abcRecommendations(c,'90','all'),lost=r.lost.slice(0,3),potential=r.potential.slice(0,3),hold=r.hold.slice(0,3);
    return '<div style="margin-bottom:16px"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px"><div style="font-size:12px;font-weight:600;color:var(--sub);text-transform:uppercase">🅰️ ABC · ЧТО ПРОДАВАТЬ</div><button onclick="openABCForClient(\''+c.id+'\')" style="font-size:11px;padding:4px 9px;border:1px solid var(--a);color:var(--a);background:none;border-radius:6px;cursor:pointer">Полный ABC</button></div><div class="abc-mini-grid"><div class="cc-stat"><div class="cc-stat-label">Удержать A</div><div style="font-size:13px;font-weight:700;color:var(--g)">'+r.hold.length+'</div><div style="font-size:10px;color:var(--sub);margin-top:3px">'+(hold.map(x=>esc(x.sku!=='—'?x.sku:x.product)).join(', ')||'нет')+'</div></div><div class="cc-stat"><div class="cc-stat-label">Вернуть A</div><div style="font-size:13px;font-weight:700;color:'+(r.lost.length?'var(--r)':'var(--g)')+'">'+r.lost.length+'</div><div style="font-size:10px;color:var(--sub);margin-top:3px">'+(lost.map(x=>esc(x.sku!=='—'?x.sku:x.product)).join(', ')||'потерь нет')+'</div></div><div class="cc-stat"><div class="cc-stat-label">Развить B</div><div style="font-size:13px;font-weight:700;color:var(--w)">'+r.develop.length+'</div></div><div class="cc-stat"><div class="cc-stat-label">Предложить A склада</div><div style="font-size:13px;font-weight:700;color:var(--a)">'+r.potential.length+'</div><div style="font-size:10px;color:var(--sub);margin-top:3px">'+(potential.map(x=>esc(x.sku!=='—'?x.sku:x.product)).join(', ')||'нет')+'</div></div></div><div style="font-size:10px;color:var(--sub);margin-top:6px">Период: текущий месяц и два предыдущих. Суммы — с НДС из 1С.</div></div>';
  }catch(e){console.warn('ABC карточки клиента не рассчитан',e);return '';}
}


/* Resanta CRM v23.6.72 · task truth
 * Auto-generated recommendations do not count as manager overdue.
 * stale_review is archive/review only.
 * Route-call completion records contact outcome + server-side close timestamp
 * through the normal task update flow; no polling and no data cleanup. */
window.RESANTA_TASK_TRUTH_V23672=Object.freeze({
  version:'v23.6.72',
  autoTasksExcludedFromOverdue:true,
  staleReviewNotOverdue:true,
  phoneCallEvidenceRequired:true,
  phoneCallTimestampField:'done_at',
  noHistoricalDeletes:true,
  noPolling:true
});


window.RESANTA_VIP_ACTIONS_ACCESS_V23673=Object.freeze({
  version:'v23.6.73',
  permanentNav:true,
  boss:true,
  standardManager:true,
  triovist:false
});
