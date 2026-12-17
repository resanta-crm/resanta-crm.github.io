/* RESANTA CRM v23.6.82 · WAREHOUSE CONTROL
 * Warehouse control, restricted stock and demand tabs.
 * Reads only warehouse_* RPCs and existing stock/chekhov sources on the server.
 */
(function(){
'use strict';
if(window.RESANTA_WAREHOUSE_CONTROL_V23620)return;
const V='v23.6.320';
let dash=null,mode='overview',offset=0,limit=100,search='',flight=null,installed=false,months=[],selectedMonth='',loadedMonth=null;
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=v=>Number(v)||0;
const money=(v,cur='BYN')=>n(v).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2})+' '+cur;
const qty=v=>n(v).toLocaleString('ru-RU',{maximumFractionDigits:2});
function dbx(){try{return typeof db!=='undefined'?db:window.db}catch(_){return window.db}}
function isBoss(){try{return String(currentProfile?.role||'').toLowerCase()==='boss'}catch(_){return false}}
function isAuditor(){try{return String(currentProfile?.role||'').toLowerCase()==='auditor'&&String(currentProfile?.email||'').trim().toLowerCase()==='sazonov_ks@resanta.ru'&&String(currentUser?.email||'').trim().toLowerCase()==='sazonov_ks@resanta.ru'}catch(_){return false}}
function canSeeWarehouseDashboard(){return isBoss()||isAuditor()}
function currentEmail(){try{return String(currentProfile?.email||currentUser?.email||'').trim().toLowerCase()}catch(_){return''}}
function canReceiving(){return isAuditor()||['payushin_ar@resanta.ru','vitebsk@resanta.ru','sidarovich_kn@resanta.ru'].includes(currentEmail())}
function demandModule(){return window.crmWarehouseDemandV1}
function canPicking(){const x=window.RESANTA_WAREHOUSE_PICKER_SESSION_V1;return x?.role==='warehouse'&&x?.email===currentEmail()}
async function rpc(name,args={}){const d=dbx();if(!d)throw new Error('Соединение с базой ещё не готово');if(isAuditor()){
const allowed={'warehouse_control_get_dashboard_v2':'warehouse_auditor_get_dashboard_v1','warehouse_control_get_items_v2':'warehouse_auditor_get_items_v1','warehouse_control_months_v1':'warehouse_auditor_months_v1'};
if(name==='warehouse_control_set_fx_v1')throw new Error('Изменение финансового курса доступно только руководителю');
if(allowed[name])name=allowed[name];
}
const call=()=>d.rpc(name,args);const out=typeof window.crmAuthRetryV236166==='function'?await window.crmAuthRetryV236166(call):await call();const {data,error}=out||{};if(error)throw error;return data;}
function ensureCss(){if($('warehouse-v23620-css'))return;const s=document.createElement('style');s.id='warehouse-v23620-css';s.textContent=`
#wc-v23620 .wc-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:14px}#wc-v23620 .wc-head-actions{display:flex;gap:8px;align-items:end;flex-wrap:wrap}#wc-v23620 .wc-month-box{display:flex;flex-direction:column;gap:3px}#wc-v23620 .wc-month-box label{font-size:9px;color:var(--sub);font-weight:800;text-transform:uppercase}#wc-v23620 .wc-month-box select{min-width:145px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:#fff;font-size:12px}
#wc-v23620 .wc-tabs{display:flex;gap:7px;overflow-x:auto;padding-bottom:4px;margin:0 0 14px}#wc-v23620 .wc-tab{border:1px solid var(--border);background:#fff;border-radius:9px;padding:9px 13px;white-space:nowrap;cursor:pointer;font-weight:700;font-size:12px}#wc-v23620 .wc-tab.active{background:var(--ab);border-color:#60A5FA;color:var(--at)}
#wc-v23620 .crm-workspace-help[data-overlimit-detail] > .crm-workspace-help-body{width:min(820px,calc(100vw - 24px));max-height:75vh;z-index:35}#wc-v23620 .wc-financial-detail .wc-table-wrap{margin-bottom:8px}#wc-v23620 .wc-financial-detail .wc-alert{margin:8px 0;padding:8px 10px}#wc-v23620 .wc-financial-detail .wc-muted{overflow-wrap:anywhere}#wc-v23620 .wc-kpis{display:grid;grid-template-columns:repeat(4,minmax(160px,1fr));gap:10px;margin-bottom:14px}#wc-v23620 .wc-kpi{background:#fff;border:1px solid var(--border);border-radius:11px;padding:13px}#wc-v23620 .wc-kpi small{display:block;color:var(--sub);font-size:10px;text-transform:uppercase;font-weight:700}#wc-v23620 .wc-kpi b{display:block;font-size:20px;margin-top:5px}#wc-v23620 .wc-kpi .sub{font-size:10px;color:var(--sub);margin-top:4px;line-height:1.35}
#wc-v23620 .wc-alert{padding:12px 14px;border-radius:10px;margin-bottom:14px;font-size:12px;line-height:1.5}#wc-v23620 .red{background:#FEF2F2;border:1px solid #FECACA;color:#991B1B}#wc-v23620 .green{background:#ECFDF5;border:1px solid #A7F3D0;color:#166534}#wc-v23620 .blue{background:#EFF6FF;border:1px solid #BFDBFE;color:#1E3A8A}
#wc-v23620 .wc-grid{display:grid;grid-template-columns:1.35fr .65fr;gap:12px;margin-bottom:14px}#wc-v23620 .wc-card{background:#fff;border:1px solid var(--border);border-radius:11px;padding:14px}#wc-v23620 .wc-card h3{margin:0 0 8px;font-size:15px}.wc-form{display:grid;grid-template-columns:1fr 1fr auto;gap:8px;align-items:end}.wc-form label{font-size:10px;color:var(--sub);font-weight:700}.wc-form input{width:100%;padding:9px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px}.wc-form button{padding:10px 13px;border:0;border-radius:8px;background:var(--a);color:#fff;font-weight:700;cursor:pointer}
#wc-v23620 .wc-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px}.wc-tools input{flex:1;min-width:230px;padding:9px 11px;border:1px solid var(--border);border-radius:8px}.wc-tools button{padding:9px 12px;border:1px solid var(--border);background:#fff;border-radius:8px;cursor:pointer}.wc-tools .primary{background:var(--a);color:#fff;border-color:var(--a);font-weight:700}
#wc-v23620 .wc-table-wrap{overflow:auto;border:1px solid var(--border);border-radius:10px;background:#fff}#wc-v23620 table{width:100%;border-collapse:collapse;min-width:1050px}#wc-v23620 th{background:#F8FAFC;color:var(--sub);font-size:10px;text-align:left;padding:9px;border-bottom:1px solid var(--border);white-space:nowrap}#wc-v23620 td{padding:9px;border-bottom:1px solid var(--border);font-size:12px;vertical-align:top}#wc-v23620 tr:last-child td{border-bottom:0}.wc-bad{color:#B91C1C;font-weight:800}.wc-good{color:#166534;font-weight:800}.wc-warn{color:#B45309;font-weight:800}.wc-muted{color:var(--sub);font-size:10px}.wc-page{display:flex;justify-content:space-between;gap:8px;align-items:center;margin-top:10px}.wc-page button{padding:8px 11px;border:1px solid var(--border);background:#fff;border-radius:8px;cursor:pointer}.wc-page button:disabled{opacity:.4;cursor:default}
@media(max-width:900px){#wc-v23620 .wc-kpis{grid-template-columns:repeat(2,1fr)}#wc-v23620 .wc-grid{grid-template-columns:1fr}.wc-form{grid-template-columns:1fr 1fr}}@media(max-width:560px){#wc-v23620 .wc-kpis{grid-template-columns:1fr}.wc-form{grid-template-columns:1fr}}
`;document.head.appendChild(s)}
function ensureDom(){
  ensureCss();
  const enter=()=>{try{goPage('warehouse-control','Склад')}catch(_){}if($('page-warehouse-control')?.classList.contains('active'))setTimeout(open,0)};
  let nav=$('nav-warehouse-control');
  if(!nav){
    nav=document.createElement('button');nav.type='button';nav.className='nav-item';nav.id='nav-warehouse-control';
    nav.innerHTML='<span class="icon">🏭</span> Склад';nav.onclick=enter;
    const anchor=$('nav-gps-control')||$('nav-control');
    if(anchor)anchor.insertAdjacentElement('afterend',nav);else document.querySelector('.sidebar')?.append(nav);
  }
  let mobile=$('bn-warehouse-control');
  if(!mobile){
    mobile=document.createElement('button');mobile.type='button';mobile.className='bn-item';mobile.id='bn-warehouse-control';
    mobile.innerHTML='🏭<span>Склад</span>';mobile.onclick=enter;document.querySelector('.bottom-nav')?.append(mobile);
  }
  let page=$('page-warehouse-control');
  if(!page){page=document.createElement('div');page.className='page';page.id='page-warehouse-control';page.innerHTML='<div id="wc-v23620"><div class="page-title">Склад</div><div class="card">Загрузка…</div></div>';($('main-content')||document.querySelector('.main'))?.appendChild(page)}
  const visible=canSeeWarehouseDashboard()||canReceiving()||canPicking()||demandModule()?.allowed('chekhov');
  nav.style.display=visible?'flex':'none';
  mobile.style.display=visible?'flex':'none';
  installed=true;
}
function setBusy(text='Загрузка…'){
    const root=$('wc-v23620');if(!root)return;
    const rendered=!!root.querySelector('.wc-head')&&!!dash?.has_data;
    if(rendered){
      let note=$('wc-inline-busy-v23682');
      if(!note){
        note=document.createElement('div');note.id='wc-inline-busy-v23682';
        note.style.cssText='font-size:10px;color:var(--sub);padding:5px 8px;margin:0 0 8px;border-radius:7px;background:#F8FAFC;border:1px solid #E5E7EB';
        root.insertBefore(note,root.firstChild);
      }
      note.textContent='↻ '+String(text||'Обновляю данные…');
      return;
    }
    root.innerHTML='<div class="page-title">Склад</div><div class="card">'+esc(text)+'</div>'
  }
  function clearBusy(){const x=$('wc-inline-busy-v23682');if(x)x.remove()}
  function rpcTimeout(p,ms=12000){return Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej(new Error('Склад отвечает дольше '+Math.round(ms/1000)+' сек. Повторите обновление.')),ms))])}
function dateRu(v){if(!v)return'—';try{return new Date(String(v)+'T00:00:00').toLocaleDateString('ru-RU')}catch(_){return String(v)}}
function monthLabel(v){if(!v)return'—';try{return new Date(String(v).slice(0,7)+'-01T00:00:00').toLocaleDateString('ru-RU',{month:'long',year:'numeric'})}catch(_){return String(v)}}
function monthArg(){return selectedMonth?selectedMonth+'-01':null}
function kpi(label,val,sub='',cls='',note=''){return `<div class="wc-kpi"><div class="wc-kpi-label"><small>${esc(label)}</small>${note}</div><b class="${cls}">${val}</b>${sub?`<div class="sub">${sub}</div>`:''}</div>`}
function renderShell(){
  const d=dash||{};
  const monthOptions=(months||[]).map(x=>{
    const m=String(x.month||x.report_month||'').slice(0,7);
    return m?`<option value="${esc(m)}" ${m===selectedMonth?'selected':''}>${esc(monthLabel(m))}</option>`:'';
  }).join('');
  const tabs=[['overview','Обзор'],['inventory','Инвентаризация'],['receiving','Приёмка товара'],['orders','Заказы'],
    ['excess','Перелимит'],...(demandModule()?.tabs()||[])];
  if(demandModule()?.allowed('order'))tabs.push(['order','Автозаказ']);
  if(!tabs.some(([key])=>key===mode))mode='overview';
  const help=window.crmWorkspaceHelp||(()=> '');
  const source=`Себестоимость 1С · ${esc(dateRu(d.report_date))}. Остаток Витебска · ${esc(dateRu(d.vitebsk_stock_date))}. Остаток Чехова · ${esc(dateRu(d.chekhov_stock_date))}. Норма месяца ×${qty(d.norm_factor)}.`;
  $('wc-v23620').innerHTML=`<div class="wc-head"><div class="crm-workspace-heading"><div class="page-title">Склад</div>
    ${help('Отчёты 1С и себестоимость',source)}
    ${help('Что делать сегодня','<p>Проверьте «Перелимит». В «Автозаказе» доступен проект пополнения из Чехова с учётом остатков и упаковки. Проект утверждает руководитель.</p><p>Группа 900 исключена из предложений на возврат.</p>')}
    <div id="wc-workspace-order" class="wc-workspace-notes" hidden></div>
  </div><div class="wc-head-actions"><div class="wc-month-box"><label for="wc-month-filter">Месяц расчёта</label><select id="wc-month-filter"><option value="">Последний доступный · ${esc(monthLabel(d.report_month||d.report_date))}</option>${monthOptions}</select></div><button class="btn-secondary" id="wc-refresh">↻ Обновить расчёт</button></div></div>
  <div class="wc-tabs" aria-label="Разделы склада">${tabs.filter(([key])=>key!=='orders'||!isAuditor()).map(([key,label])=>`<button type="button" class="wc-tab" data-mode="${key}">${label}</button>`).join('')}</div>
  <div id="wc-workspace-status" hidden></div><div id="wc-body"></div>`;
  $('wc-refresh').onclick=()=>open(true);
  const mf=$('wc-month-filter');
  mf.onchange=async()=>{const v=String(mf.value||'').slice(0,7);if(v===selectedMonth)return;selectedMonth=v;offset=0;search='';await open(true)};
  document.querySelectorAll('#wc-v23620 .wc-tab').forEach(b=>b.onclick=()=>switchMode(b.dataset.mode));
  switchMode(mode,true);
  document.dispatchEvent(new Event('crm-warehouse-shell-ready'));
}
function financialMoney(value,currency='BYN'){return value==null?'—':money(value,currency)}
function overlimitReportFromWorkbook(X,book,month){
  const results=[];
  for(const name of book.SheetNames){
    const sheet=book.Sheets[name];
    const rows=X.utils.sheet_to_json(sheet,{header:1,defval:'',blankrows:true});
    const heading=rows.slice(0,8).flat().join(' ');
    const period=heading.match(/(\d{1,2})\.(\d{1,2})\.(\d{2,4})\s*[-–—]\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
    if(!period||!/оборотная ведомость/i.test(heading)||!/руб/i.test(heading))continue;
    const year=period[3].length===2?'20'+period[3]:period[3];
    const endYear=period[6].length===2?'20'+period[6]:period[6];
    const m=String(period[2]).padStart(2,'0');
    const last=new Date(Number(year),Number(m),0).getDate();
    if(Number(period[1])!==1||Number(period[4])!==last||Number(period[5])!==Number(m)||year!==endYear||year+'-'+m+'-01'!==month)continue;
    const header=rows.findIndex(r=>/нач остаток/i.test(r[4])&&/выручка по себ/i.test(r[8])&&/сверхнорматив/i.test(r[9]));
    if(header<0)continue;
    const range=X.utils.decode_range(sheet['!ref']);
    rows.forEach((row,i)=>{
      if(String(row[0]).trim().toLowerCase()!=='витебск')return;
      if([1,4,5,7,8,10].some(j=>typeof row[j]!=='number'||!Number.isFinite(row[j])))throw Error('В строке Витебска отсутствуют числовые показатели');
      const formula=sheet[X.utils.encode_cell({r:range.s.r+i,c:range.s.c+5})]?.f;
      const deduction=formula?.match(/^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/);
      if(formula&&!deduction)throw Error('Формулу корректировки остатка необходимо расшифровать перед загрузкой');
      const raw=deduction?Number(deduction[1]):row[5];
      const minus=deduction?Number(deduction[2]):0;
      if(Math.abs(raw-minus-row[5])>.01)throw Error('Формула начального остатка расходится с итогом');
      results.push({p_month:month,p_opening_raw:raw,p_deduction:minus,p_opening_qty:row[4],p_realization_cost:row[8],p_realization_qty:row[1],p_norm:row[7],p_assessed:Math.round(row[10]*100)/100,sheet:name,row:range.s.r+i+1});
    });
  }
  if(results.length!==1)throw Error('В файле должна быть одна строка Витебска за выбранный полный месяц');
  return results[0];
}
function financialSection(d){
  const f=d.overlimit_financial||{},co=f.co;
  const status={reconciled:'Сверено с ЦО',discrepancy:'Расхождение с ЦО',rub_pending:'Рублёвый расчёт ожидает сверки',byn_estimate:'Расчёт по продажам и себестоимости SKU',byn_preliminary:'Предварительный расчёт в BYN',missing_realization:'Ожидается отчёт себестоимости реализации'}[f.status]||'Ожидается финансовый расчёт';
  const line=(label,byn,rub,units=false)=>'<tr><td>'+esc(label)+'</td><td>'+esc(units?(byn==null?'—':qty(byn)+' шт.'):financialMoney(byn))+'</td><td>'+esc(units?(rub==null?'—':qty(rub)+' шт.'):financialMoney(rub,'RUB'))+'</td></tr>';
  const owner=isBoss()&&currentEmail()==='payushin_ar@resanta.ru';
  return '<div class="wc-financial-detail"><div class="wc-alert '+(f.reconciled?'green':'blue')+'">'+esc(status)+' · '+esc(monthLabel(d.report_month))+' · норма ×'+esc(qty(f.norm_factor??d.norm_factor))+'</div>'+
   '<div class="wc-table-wrap"><table style="min-width:0"><thead><tr><th>Показатель</th><th>1С · BYN</th><th>1С · RUB</th></tr></thead><tbody>'+
   line('Начальный остаток',f.byn_opening,f.rub_opening)+line('Начальный остаток, шт.',f.byn_opening_qty,f.rub_opening_qty,true)+line(f.byn_realization_estimated?'Себестоимость реализации (оценка)':'Себестоимость реализации',f.byn_realization,f.rub_realization)+line('Реализовано, шт.',f.byn_realization_qty,f.rub_realization_qty,true)+
   line('Сверхнормативный остаток',f.byn_excess,f.rub_excess)+line('Начисление 1%',f.byn_penalty,f.rub_penalty)+
   (!f.calendar_closed?line('Прогноз начисления на конец месяца',f.byn_forecast_penalty,f.rub_forecast_penalty):'')+'</tbody></table></div>'+
   '<p class="wc-muted">Источники BYN: '+esc(f.byn_opening_source||'ожидается остаток')+' · '+esc(f.byn_realization_source||'ожидается реализованная себестоимость')+' · по '+esc(dateRu(f.byn_through))+'</p>'+
   (f.byn_realization_note?'<p class="wc-muted">'+esc(f.byn_realization_note)+'</p>':'')+
   (f.daily_estimate?'<p class="wc-muted">Охват ежедневных отчётов: '+esc(f.daily_estimate.covered_days)+' из '+esc(f.daily_estimate.expected_days)+' дн. · себестоимость найдена для '+esc(qty(f.daily_estimate.coverage_pct))+'% количества'+(f.daily_estimate.missing_skus?' · без цены: '+esc(f.daily_estimate.missing_skus)+' SKU, '+esc(qty(f.daily_estimate.missing_qty))+' шт.':'')+'.</p>':'')+
   (f.daily_estimate?.missing_sample?.length?'<p class="wc-muted">Без цены: '+f.daily_estimate.missing_sample.map(x=>esc(x.sku+' · '+x.product+' ('+qty(x.qty)+' шт.)')).join('; ')+'</p>':'')+
   '<p class="wc-muted">Источники RUB: '+esc(f.rub_opening_source||'ожидается согласованная оценка остатка')+' · '+esc(f.rub_realization_source||'ожидается себестоимость реализации в RUB')+' · по '+esc(dateRu(f.rub_through))+'</p>'+
   '<p class="wc-muted">Автоматические источники: «Себестоимость реализации для CRM BYN / RUB» и «Начальный остаток для CRM RUB».</p>'+
   (co?'<details open><summary><b>Отчёт ЦО · '+esc(financialMoney(co.penalty_rub,'RUB'))+'</b></summary><p>Начальный остаток: '+esc(financialMoney(co.opening_raw_rub,'RUB'))+' − '+esc(financialMoney(co.deduction_rub,'RUB'))+' = '+esc(financialMoney(co.opening_rub,'RUB'))+'</p><p>Себестоимость реализации: '+esc(financialMoney(co.realization_cost_rub,'RUB'))+' · начисление по формуле '+esc(financialMoney(co.recalculated_penalty_rub,'RUB'))+'</p><p>Количество: начальный остаток '+esc(co.opening_qty==null?'—':qty(co.opening_qty))+' шт. · реализация '+esc(co.realization_qty==null?'—':qty(co.realization_qty))+' шт.</p><p>'+esc(co.source_file)+' · '+(co.arithmetic_ok?'формула сходится':'расхождение в формуле')+' · '+(co.norm_matches?'норма соответствует требованиям':'норма отличается от требований')+'</p>'+
   (co.deduction_rub>0?'<p class="wc-warn">Корректировка остатка: '+esc(co.deduction_note||'основание не указано')+'</p>':'')+
   '<p>Разница ЦО − CRM: остаток '+esc(financialMoney(co.opening_gap_rub,'RUB'))+' · реализация '+esc(financialMoney(co.sales_gap_rub,'RUB'))+' · начисление '+esc(financialMoney(co.penalty_gap_rub,'RUB'))+'</p></details>':'<p class="wc-muted">Отчёт ЦО за месяц ещё не загружен.</p>')+
   (owner&&f.calendar_closed?'<details><summary>Загрузить отчёт ЦО за месяц</summary><input type="file" id="wc-co-file" accept=".xls,.xlsx"><div id="wc-co-preview" aria-live="polite"></div><label>Основание корректировки, если известно <input id="wc-co-note" maxlength="500"></label><button id="wc-co-save" type="button" class="btn-secondary" disabled>Сохранить отчёт ЦО</button></details>':'')+'</div>';
}
function bindCoUpload(d){
  const input=$('wc-co-file'),button=$('wc-co-save'),preview=$('wc-co-preview');
  if(!input||!button||!preview)return;
  let pending=null;
  input.onchange=async()=>{
    button.disabled=true;pending=null;preview.textContent='';
    const file=input.files?.[0];if(!file)return;
    try{
      if(!window.XLSX&&typeof _loadSheetJS==='function')await _loadSheetJS();
      const X=window.XLSX;if(!X)throw Error('Не удалось загрузить Excel');
      const book=X.read(await file.arrayBuffer(),{type:'array',cellFormula:true});
      const row=overlimitReportFromWorkbook(X,book,d.report_month);
      const {sheet,row:rowNumber,...values}=row;
      pending={...values,p_source:file.name+' · '+sheet+', строка '+rowNumber};
      preview.textContent='Витебск · '+financialMoney(values.p_assessed,'RUB')+' · корректировка '+financialMoney(values.p_deduction,'RUB');
      button.disabled=false;
    }catch(error){preview.textContent=error.message||String(error)}
  };
  button.onclick=async()=>{
    if(!pending)return;
    button.disabled=true;
    try{await rpc('warehouse_overlimit_record_co_v1',{...pending,p_deduction_note:$('wc-co-note').value.trim()||null});await open(true)}
    catch(error){preview.textContent=error.message||String(error);button.disabled=false}
  };
}
function renderOverview(){
 const d=dash;
 if(!d?.has_data){$('wc-body').innerHTML='<div class="wc-card">Ожидается отчёт 1С по себестоимости.</div>';return}
 const help=window.crmWorkspaceHelp||(()=>''),f=d.overlimit_financial||{};
 const isRub=f.rub_excess!=null,over=isRub?f.rub_excess:f.byn_excess;
 const currency=isRub?'RUB':'BYN';
 const adjustment='<p>SN = MAX(0; OT − VF × NO). OT — начальный остаток, VF — себестоимость реализации, NO — норма месяца.</p>'+financialSection(d);
 const details=help('Расчёт и сверка перелимита',adjustment,{floating:true}).replace('class="crm-workspace-help"','class="crm-workspace-help" data-overlimit-detail');
 const estimated=!isRub&&f.byn_realization_estimated;
 const estimateNote=estimated?'Оценка на '+dateRu(f.byn_through):'';
 $('wc-body').innerHTML=`<div class="wc-kpis wc-overview-kpis">
 ${kpi('Остаток по себестоимости',money(d.closing_cost_byn),'','',help('Себестоимость 1С',esc(dateRu(d.report_date))+' · '+money(d.closing_cost_rub,'RUB')))}
 ${kpi('Себестоимость реализации',financialMoney(isRub?f.rub_realization:f.byn_realization,currency),estimateNote,'',help('Источник 1С',esc(isRub?f.rub_realization_source||'Ожидается отчёт':f.byn_realization_source||'Ожидается отчёт')))}
 ${kpi('Сверхнорматив',financialMoney(over,currency),f.reconciled?'Сверено с ЦО':isRub?'Ожидается сверка':estimated?estimateNote:over!=null?'Предварительно':'Ожидается отчёт',over>0?'wc-bad':'',details)}</div>
 <div id="wc-workspace-vitebsk"></div>
 <details class="wc-workspace-settings"><summary>Курс BYN/RUB (для складских оценок)</summary>
 <div class="wc-form"><div><label for="wc-byn-usd">BYN за 1 USD</label><input id="wc-byn-usd" type="number" step="0.0001" value="${n(d.byn_per_usd)}" ${isAuditor()?'readonly':''}></div><div><label for="wc-rub-usd">RUB за 1 USD</label><input id="wc-rub-usd" type="number" step="0.01" value="${n(d.rub_per_usd)}" ${isAuditor()?'readonly':''}></div>
 ${isAuditor()?'':'<button id="wc-save-fx">Сохранить</button>'}</div></details>`;
 const fxSave=$('wc-save-fx');if(fxSave)fxSave.onclick=saveFx;
 bindCoUpload(d);
 try{window.crmWarehouseVitebsk360V1?.mount?.()}catch(e){console.warn('Склад Витебск',e)}
}
function activateTab(m){
 mode=m;
 document.querySelectorAll('#wc-v23620 .wc-tabs > .wc-tab').forEach(b=>{
   const active=b.dataset.mode===mode;
   b.classList.toggle('active',active);
   b.setAttribute('aria-pressed',String(active));
 });
 const calculation=['overview','stockout'].includes(mode);
 const headActions=document.querySelector('#wc-v23620 .wc-head-actions');
 if(headActions)headActions.hidden=!calculation;
 for(const id of ['wc-workspace-status','wc-workspace-order']){
   const box=$(id);if(box)box.hidden=!calculation;
 }
}
async function switchMode(m,skip=false){
  if(['chekhov','triovist','field','order'].includes(m)){
    if(!demandModule()?.allowed(m))return;
    activateTab(m);
    return demandModule().open(m,$('wc-body'));
  }
  if(m==='orders'&&!isBoss()&&currentEmail()!=='vitebsk@resanta.ru'&&!canPicking())return;if(canPicking()&&!isBoss()&&!canReceiving()&&m!=='orders')return;if(m==='receiving'&&!isBoss()&&!canReceiving())return;activateTab(m);offset=0;if(mode==='overview'){renderOverview();return}if(mode==='inventory'){const body=$('wc-body');if(window.crmWarehouseInventoryV236139?.open){await window.crmWarehouseInventoryV236139.open(body)}else if(body){body.innerHTML='<div class="card">Загружаю модуль инвентаризации…</div>';setTimeout(()=>{if(mode==='inventory'&&window.crmWarehouseInventoryV236139?.open)window.crmWarehouseInventoryV236139.open(body)},400)}return}if(mode==='receiving'){const body=$('wc-body');if(window.crmWarehouseReceivingV236154?.open){await window.crmWarehouseReceivingV236154.open(body)}else if(body){body.innerHTML='<div class="card">Загружаю модуль приёмки…</div>';setTimeout(()=>{if(mode==='receiving'&&window.crmWarehouseReceivingV236154?.open)window.crmWarehouseReceivingV236154.open(body)},400)}return}if(mode==='orders'){const body=$('wc-body');if(!body)return;if(window.crmWarehouseOrdersV1?.open){await window.crmWarehouseOrdersV1.open(body)}else{body.innerHTML='<div class="wc-alert blue">Модуль заказов загружается. Повторите открытие вкладки через секунду.</div>'}return}if(mode==='excess'&&window.crmWarehouseSmartExcessV23645){await window.crmWarehouseSmartExcessV23645.open();return}await loadItems()}
function modeTitle(){return mode==='excess'?'Перелимит и кандидаты на возврат':mode==='stockout'?'Нет товара / критический дефицит':mode==='order'?'Автозаказ на Чехов':'Все SKU'}
async function loadItems(){const body=$('wc-body');if(!body)return;body.innerHTML='<div class="card">Загрузка списка…</div>';try{const data=await rpc('warehouse_control_get_items_v2',{p_month:monthArg(),p_mode:mode,p_search:search,p_limit:limit,p_offset:offset});renderItems(data)}catch(e){body.innerHTML='<div class="wc-alert red"><b>Не удалось загрузить список.</b><br>'+esc(e?.message||e)+'</div>'}}
function renderItems(data){
  const rows=Array.isArray(data?.rows)?data.rows:[];const total=Number(data?.total)||0;let head='';
  if(mode==='excess')head='<th>SKU / товар</th><th>Витебск</th><th>Прогноз/цель</th><th>Излишек</th><th>Излишек BYN</th><th>Решение</th>';
  else if(mode==='order'||mode==='stockout')head='<th>SKU / товар</th><th>Витебск</th><th>Прогноз/цель</th><th>Нужно</th><th>Чехов</th><th>Упак.</th><th>Автозаказ</th><th>Стоимость</th>';
  else head='<th>SKU / товар</th><th>Витебск</th><th>Расход мес.</th><th>Прогноз</th><th>Цель</th><th>Нужно</th><th>Излишек</th><th>Чехов</th>';
  const bodyRows=rows.map(r=>{
    const name=`<b>${esc(r.sku)}</b><div>${esc(r.product||'')}</div>`;const vb=qty(r.vitebsk_avail??r.closing_qty);const ft=`${qty(r.forecast_qty)} / ${qty(r.target_qty)}`;
    if(mode==='excess'){const ret=r.return_allowed?'<span class="wc-warn">Остановить заказ / рассмотреть возврат</span>':'<span class="wc-bad">Группа 900 — возврат запрещён</span>';return `<tr><td>${name}</td><td>${vb}</td><td>${ft}</td><td class="wc-bad">${qty(r.excess_qty)}</td><td class="wc-bad">${money(r.excess_cost_byn)}<div class="wc-muted">${money(r.excess_cost_rub,'RUB')}</div></td><td>${ret}</td></tr>`}
    if(mode==='order'||mode==='stockout'){return `<tr><td>${name}</td><td class="${n(r.vitebsk_avail)<=0?'wc-bad':''}">${vb}</td><td>${ft}</td><td class="wc-warn">${qty(r.need_qty)}</td><td>${qty(r.chekhov_qty)}</td><td>${qty(r.box_qty)}</td><td class="wc-good">${qty(r.recommended_order_qty)}</td><td>${money(r.estimated_order_cost_byn)}${window.crmWorkspaceHelp('Стоимость в российских рублях',money(r.estimated_order_cost_rub,'RUB'),{floating:true})}</td></tr>`}
    return `<tr><td>${name}</td><td>${vb}</td><td>${qty(r.expense_qty)}</td><td>${qty(r.forecast_qty)}</td><td>${qty(r.target_qty)}</td><td>${qty(r.need_qty)}</td><td>${qty(r.excess_qty)}</td><td>${qty(r.chekhov_qty)}</td></tr>`
  }).join('')||'<tr><td colspan="8" style="text-align:center;color:var(--sub);padding:20px">По выбранному фильтру товаров нет.</td></tr>';
  $('wc-body').innerHTML=`<div class="wc-tools"><b style="font-size:14px">${esc(modeTitle())}</b><input id="wc-search" placeholder="Артикул или товар" value="${esc(search)}"><button id="wc-find">Найти</button>${mode==='order'?'<button class="primary" id="wc-export">⬇ Скачать автозаказ Чехов</button>':''}</div><div class="wc-table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${bodyRows}</tbody></table></div><div class="wc-page"><span class="wc-muted">Показано ${rows.length} из ${total} · ${dateRu(data.report_date)}</span><div><button id="wc-prev" ${offset<=0?'disabled':''}>← Назад</button> <button id="wc-next" ${offset+limit>=total?'disabled':''}>Вперёд →</button></div></div>`;
  $('wc-find').onclick=()=>{search=$('wc-search').value.trim();offset=0;loadItems()};$('wc-search').onkeydown=e=>{if(e.key==='Enter')$('wc-find').click()};$('wc-prev').onclick=()=>{offset=Math.max(0,offset-limit);loadItems()};$('wc-next').onclick=()=>{offset+=limit;loadItems()};if($('wc-export'))$('wc-export').onclick=exportOrder;
  try{window.crmWarehouseVitebsk360V1?.attachOrderRows?.(rows,data,mode,$('wc-body'))}catch(e){console.warn('Vitebsk360 order explanation',e)}
}
async function saveFx(){const b=n($('wc-byn-usd').value),r=n($('wc-rub-usd').value);if(b<=0||r<=0){alert('Введите положительные курсы');return}try{await rpc('warehouse_control_set_fx_v1',{p_byn_per_usd:b,p_rub_per_usd:r});await open(true)}catch(e){alert('Не удалось сохранить курс: '+(e?.message||e))}}
async function allOrderRows(){let out=[],off=0;for(let i=0;i<20;i++){const d=await rpc('warehouse_control_get_items_v2',{p_month:monthArg(),p_mode:'order',p_search:'',p_limit:500,p_offset:off});const rows=Array.isArray(d?.rows)?d.rows:[];out.push(...rows);off+=rows.length;if(rows.length<500||off>=Number(d?.total||0))break}return out.filter(r=>n(r.recommended_order_qty)>0)}
function csvCell(v){const s=String(v??'');return '"'+s.replace(/"/g,'""')+'"'}
async function exportOrder(){try{const rows=await allOrderRows();if(!rows.length){alert('Сейчас нет позиций для заказа из Чехова.');return}const total=rows.reduce((s,r)=>s+n(r.estimated_order_cost_byn),0);const lines=[['Артикул','Товар','Остаток Витебск','Прогноз месяца','Целевой остаток','Нужно','Остаток Чехов','Мин. упаковка','Заказать','Оценка BYN'].map(csvCell).join(';'),...rows.map(r=>[r.sku,r.product,r.vitebsk_avail,r.forecast_qty,r.target_qty,r.need_qty,r.chekhov_qty,r.box_qty,r.recommended_order_qty,n(r.estimated_order_cost_byn).toFixed(2)].map(csvCell).join(';'))];lines.push(['','','','','','','','','ИТОГО',total.toFixed(2)].map(csvCell).join(';'));const blob=new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='Автозаказ_Чехов_'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}catch(e){alert('Не удалось сформировать автозаказ: '+(e?.message||e))}}
function renderRestrictedShell(force){
  const root=$('wc-v23620');
  const tabs=demandModule()?.tabs()||[];
  if(canPicking()||currentEmail()==='vitebsk@resanta.ru')tabs.unshift(['orders','Заказы']);
  if(canReceiving())tabs.unshift(['receiving','Приёмка товара']);
  if(!root||!tabs.length)return;
  const key=currentEmail()+'|'+tabs.map(([tab])=>tab).join('|');
  if(!force&&root.dataset.wcRestricted===key&&$('wc-body'))return;
  root.dataset.wcRestricted=key;
  root.innerHTML='<div class="wc-head"><div class="page-title">Склад</div></div>'+
    '<div class="wc-tabs" aria-label="Разделы склада">'+tabs.map(([tab,label])=>
      '<button type="button" class="wc-tab" data-mode="'+tab+'">'+esc(label)+'</button>').join('')+
    '</div><div id="wc-body"></div>';
  root.querySelectorAll('[data-mode]').forEach(button=>button.onclick=()=>switchMode(button.dataset.mode));
  const selected=tabs.some(([tab])=>tab===mode)?mode:tabs[0][0];
  switchMode(selected);
}
async function open(force=false){
  ensureDom();
  const title=$('topbar-title');
  if(title&&$('page-warehouse-control')?.classList.contains('active'))title.textContent='Склад';
  if(!canSeeWarehouseDashboard())return renderRestrictedShell(force);
  delete $('wc-v23620').dataset.wcRestricted;
  const root=$('wc-v23620'),already=!!dash?.has_data&&!!root?.querySelector('.wc-head');
  if(flight){
    if(!force)return flight;
    await flight;
    return monthArg()===loadedMonth?dash:open(true);
  }
  if(already&&!force){try{window.crmWarehouseAfterRenderV23682?.()}catch(_){};return dash}
  setBusy(already?'Обновляю расчёт…':'Загрузка…');
  const requestedMonth=monthArg();
  flight=(async()=>{
    try{
      const pair=await Promise.all([rpcTimeout(rpc('warehouse_control_get_dashboard_v2',{p_month:requestedMonth}),12000),!force&&months.length?Promise.resolve(months):rpcTimeout(rpc('warehouse_control_months_v1',{}),6000).catch(()=>months)]);const next=pair[0];
      if(requestedMonth!==monthArg())return;
      months=Array.isArray(pair[1])?pair[1]:months;dash=next;loadedMonth=requestedMonth;
      renderShell();clearBusy();
      try{window.crmWarehouseAfterRenderV23682?.()}catch(_){}
    }catch(e){
      clearBusy();
      if(already){
        let warn=$('wc-inline-error-v23682');
        if(!warn){warn=document.createElement('div');warn.id='wc-inline-error-v23682';warn.className='wc-alert red';root.insertBefore(warn,root.firstChild)}
        warn.innerHTML='<b>Не удалось обновить склад прямо сейчас.</b> '+esc(e?.message||e)+' Старый расчёт оставлен на экране.';
      }else{
        renderShell();
        if(mode==='overview')$('wc-body').innerHTML='<div class="wc-alert red"><b>Не удалось открыть складской контроль.</b><br>'+esc(e?.message||e)+'</div>';

      }
    }finally{flight=null}
  })();
  return flight
}
function install(){ensureDom();if($('page-warehouse-control')?.classList.contains('active')&&(canSeeWarehouseDashboard()||canReceiving()||canPicking()||demandModule()?.allowed('chekhov')))open(false)}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
[300,800,1600,3000,6000].forEach(ms=>setTimeout(install,ms));
window.addEventListener('focus',()=>{if(!$('page-warehouse-control')?.classList.contains('active'))return;try{window.crmWarehouseAfterRenderV23682?.()}catch(_){}});
window.crmWarehouseControlV1={open,switchMode,activateTab,getMonth:()=>selectedMonth,getMonthDate:()=>monthArg(),getMonths:()=>months.slice()};
window.crmWarehouseActionOpen=async function(tab,id){
 if((tab!=='receiving'&&tab!=='orders')||!/^[a-f0-9-]{36}$/i.test(id))return;
 goPage('warehouse-control','Склад');
 await open();
 await switchMode(tab);
 if(!document.getElementById('page-warehouse-control')?.classList.contains('active'))return;
 if(tab==='receiving')await window.crmWarehouseReceivingV236154?.refresh(id);
 else await window.crmWarehouseOrdersV1?.refresh(id);
};
window.RESANTA_WAREHOUSE_CONTROL_V23620=Object.freeze({version:V,monthFilter:true,noMonthPolling:true,bossOnly:false,receivingEmails:['payushin_ar@resanta.ru','vitebsk@resanta.ru','sidarovich_kn@resanta.ru'],lazy:true,stableScreenDuringRefresh:true,focusDoesNotReload:true,dashboardTimeoutSeconds:12,autoOrderChekhov:true,officialOverlimitFormula:true,group900ReturnBlocked:true,fxFormula:'BYN / BYN_USD * RUB_USD'});
})();
