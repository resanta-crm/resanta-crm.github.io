(function (w, d) {
  'use strict';
  const table = 'crm_vip_assortment_reports_v1';
  const esc = value => String(value ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const key = value => w.crmVipAssortmentExcel.key(value);
  const profile = () => typeof currentProfile==='undefined'?w.currentProfile:currentProfile;
  const database = () => typeof db==='undefined'?w.db:db;
  const uid = () => {
    const user=typeof currentUser==='undefined'?w.currentUser:currentUser;
    return user?.id&&user.id===profile()?.id?user.id:'';
  };
  const date = value => value ? value.split('-').reverse().join('.') : '';
  const n = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0});
  const pct = new Intl.NumberFormat('ru-RU',{style:'percent',maximumFractionDigits:1});
  const value = input => input==null?'—':n.format(input);
  const signed = input => input==null?'—':(input>0?'+':'')+n.format(input);
  const monthEnd = ym => new Date(Date.UTC(+ym.slice(0,4),+ym.slice(5,7),0)).toISOString().slice(0,10);
  const signedPct = input => input==null?'—':(input>0?'+':'')+pct.format(input);
  const tone = input => input>0?'vipa-rise':input<0?'vipa-fall':'';
  const reports=new Map(), openRows=new Map();
  let actor='',meta=null,metaFlight=null,revision=0,needsOnly=false,metaError=false;

  function reset() {
    if (actor===uid()) return;
    actor=uid();meta=null;metaFlight=null;metaError=false;needsOnly=false;
    reports.clear();openRows.clear();revision++;
  }
  function readMeta(force=false) {
    reset();
    if (!actor||metaFlight||(!force&&(meta||metaError))) return metaFlight||Promise.resolve();
    const owner=actor;
    const flight=(async()=>{
      const {data,error}=await database().from(table)
        .select('id,client_id,partner_name,reported_client,point_id,period_start,period_end,counted_on,source_filename,summary,created_at')
        .order('counted_on',{ascending:false}).order('created_at',{ascending:false}).limit(800);
      if (owner!==uid()||metaFlight!==flight) return;
      if (error) throw error;
      meta=data||[];metaError=false;revision++;
    })().catch(()=>{
      if (owner===uid()&&metaFlight===flight){metaError=true;revision++;}
    }).finally(()=>{
      if (metaFlight!==flight) return;
      metaFlight=null;
      if (d.getElementById('page-vip')?.classList.contains('active')) w.renderVip?.();
    });
    metaFlight=flight;
    return flight;
  }
  function bounds(period) {
    const fallback=(month,tail)=>/^\d{4}-\d{2}$/u.test(month||'')?(tail?monthEnd(month):month+'-01'):null;
    return {
      from:period.currentFrom||fallback(period.cur,false),
      to:period.currentTo||fallback(period.cur,true),
      previousFrom:period.previousFrom||fallback(period.prev,false),
      previousTo:period.previousTo||fallback(period.prev,true),
    };
  }
  function knownFor(summary) {
    return (meta||[]).filter(row=>row.client_id===summary.matched?.id||key(row.partner_name)===key(summary.client_name));
  }
  function chosenFor(summary,period,point=null) {
    const {from,to}=bounds(period);
    const candidates=knownFor(summary).filter(row=>(row.point_id||null)===point&&(!to||row.counted_on<=to));
    const selected=candidates.find(row=>from&&row.counted_on>=from);
    return {selected, latest:selected||candidates[0]};
  }
  function requiresShares(summary,period) {
    if (!meta) return false;
    const {selected}=chosenFor(summary,period);
    return !selected||!selected.summary.valid_shares||selected.summary.unresolved_shares>0;
  }
  function statusBadge(summary,period) {
    if (!meta) return '';
    const {selected,latest}=chosenFor(summary,period);
    if (selected) {
      const partial=requiresShares(summary,period);
      return '<span class="vipa-pill '+(partial?'vipa-warn':'')+'">'+
        (partial?'Неполный срез':'Доли · '+esc(date(selected.counted_on)))+'</span>';
    }
    return '<span class="vipa-pill vipa-warn">'+(latest?'Нет долей за период':'Нет долей')+'</span>';
  }
  function selectVisible(list,period) {
    const control=d.getElementById('vip-assortment-coverage');
    if (control) {
      const total=list.filter(row=>requiresShares(row,period)).length;
      control.innerHTML=metaError?'<button class="btn-secondary" type="button" data-vipa-retry>Повторить загрузку долей</button>':
        meta===null?'':total?'<button type="button" class="btn-secondary" data-vipa-needs aria-pressed="'+needsOnly+
        '">'+(needsOnly?'Все ВИП-клиенты':'Требуют долей · '+total)+'</button>':'';
      if (!total) needsOnly=false;
    }
    return needsOnly?list.filter(row=>requiresShares(row,period)):list;
  }
  function pair(items,counts) {
    if (counts) return [counts.current?new Set(items.filter(row=>counts.current.has(row.sku)).map(row=>row.sku)).size:null,
      counts.previous?new Set(items.filter(row=>counts.previous.has(row.sku)).map(row=>row.sku)).size:null];
    return ['cur','prev'].map(side=>new Set(items.filter(row=>row['qty_'+side]||row['revenue_'+side]).map(row=>row.sku||row.product).filter(Boolean)).size);
  }
  function metric(before,after,change,reportType,mobileLabel) {
    return '<div class="vipa-metric"><small>'+mobileLabel+' · Было / Стало / Δ</small><span>'+value(before)+
      '</span><span>'+value(after)+'</span><span class="'+tone(change)+'">'+reportType(change)+'</span></div>';
  }
  function rowHtml(name,level,values,sku,share,period,point) {
    const before=point||!(period.hasPrevious??period.comparable)?null:values.revenue_prev;
    const after=point?null:values.revenue_cur;
    const oldSku=point||period.hasPrevious||period.comparable?sku[1]:null;
    const delta=period.comparable&&before>0&&after!==null?(after-before)/before:null;
    const skuDelta=oldSku===null||sku[0]===null?null:sku[0]-oldSku;
    const percent=input=>input==null?'—':pct.format(input);
    return '<div class="vipa-name vipa-level-'+level+'">'+esc(name)+'</div>'+
      metric(before,after,delta,signedPct,'Продажи, BYN')+metric(oldSku,sku[0],skuDelta,signed,'SKU')+
      '<div class="vipa-share"><small>Доли</small>'+(share?
        'Полка '+percent(share.shelf_share)+'<br>Продажи '+percent(share.sales_share):'—')+'</div>';
  }
  const groupAliases=new Map([
    ['электрогенераторы','генераторы'],
    ['стабилизаторылатры','стабилизаторы'],
    ['компрессорыресанта','компрессоры'],
  ]);
  function namedShares(rows) {
    const index=new Map((rows||[]).map(row=>[key(row.name),row]));
    return (name,category)=>{
      if (category&&key(category)==='расходныематериалы') return null;
      return index.get(key(name))||index.get(groupAliases.get(key(name)))||null;
    };
  }
  function listShares(report,point=null) {
    if (!report) return '';
    const display = input => input==null?'—':pct.format(input);
    const rows = report.rows.map(row=>{
      const brands=row.breakdown.filter(entry=>entry.share!=null);
      return '<tr><th scope="row">'+esc(row.name)+'</th><td>'+value(row.shelf_ours)+' / '+value(row.shelf_total)+'</td>'+
        '<td>'+display(row.shelf_share)+'</td><td>'+display(row.sales_share)+'</td>'+
        '<td>'+display(row.segment_sales_share)+'</td><td>'+display(row.group_sales_share)+'</td>'+
        '<td>'+brands.map(entry=>esc(entry.brand||entry.label)+' '+display(entry.share)).join(' · ')+'</td></tr>';
    }).join('');
    const totals = report.summary.totals.map(summary=>'<tr><th scope="row">'+esc(summary.label)+'</th><td>'+value(summary.shelf_ours)+' / '+value(summary.shelf_total)+
      '</td><td>'+display(summary.shelf_share)+'</td><td>'+display(summary.sales_share)+'</td><td>—</td><td>—</td><td></td></tr>').join('');
    return '<details class="vipa-source" data-vipa-open="source"><summary>Все строки Excel · '+report.rows.length+' групп'+(point?' · ТТ':'')+'</summary>'+
      '<p class="vipa-note">'+esc(report.source_filename)+' · '+esc(date(report.period_start))+' — '+esc(date(report.period_end))+
      ' · пересчёт '+esc(date(report.counted_on))+' <button class="btn-secondary" type="button" data-vipa-download>Скачать исходный Excel</button></p>'+
      '<div class="vipa-scroll"><table><thead><tr><th scope="col">Группа отчёта</th><th scope="col">Наши / все SKU</th>'+
      '<th scope="col">Доля на полке</th><th scope="col">Доля продаж</th><th scope="col">Наш сегмент</th>'+
      '<th scope="col">Доля группы в обороте</th><th scope="col">Конкуренты · доля продаж</th></tr></thead>'+
      '<tbody>'+totals+rows+'</tbody></table></div></details>';
  }
  function remember(root,state) {
    state.open=new Set([...root.querySelectorAll('details[open][data-vipa-open]')].map(e=>e.dataset.vipaOpen));
    openRows.set(state.summary.client_name,state.open);
  }
  function showProducts(details,state) {
    const list=details.querySelector('[data-vipa-products]');
    if (!list||list.dataset.loaded||!details.open) return;
    const render=state.products.get(details.dataset.vipaOpen);
    if (!render) return;
    list.innerHTML=render();
    list.dataset.loaded='1';
  }
  function mountReport(root,state) {
    const {summary,detail,point,report,scans,points,changed,pending}=state;
    const {selected,latest}=chosenFor(summary,detail.period,point);
    const counts=point?Object.fromEntries(['current','previous'].map(side=>[side,scans.find(s=>s.side===side&&s.point_id===point)?.skus]).map(([side,skus])=>[side,skus?new Set(skus):null])):null;
    const shares=namedShares(report?.rows);
    const allItems=detail.categories.flatMap(category=>[...category.subgroups.values()].flatMap(sub=>[...sub.items.values()]));
    const diffs=items=>items.some(item=>{
      const [after,before]=pair([item],counts);return after!==null&&before!==null&&after!==before;
    });
    state.products.clear();
    const lines=detail.categories.map(category=>{
      const entries=[...category.subgroups.values()];
      const items=entries.flatMap(sub=>[...sub.items.values()]);
      if (changed&&!diffs(items)) return '';
      return '<details data-vipa-open="'+esc(category.category)+'"><summary class="vipa-row">'+rowHtml(category.category,0,category,pair(items,counts),shares(category.category),detail.period,point)+'</summary>'+
        entries.map(sub=>{
          const skus=[...sub.items.values()];
          if (changed&&!diffs(skus)) return '';
          const id=category.category+'|'+sub.subgroup;
          state.products.set(id,()=>skus.filter(item=>!changed||diffs([item])).map(item=>
            '<div class="vipa-row">'+rowHtml(item.product,2,item,pair([item],counts),null,detail.period,point)+'</div>').join(''));
          return '<details data-vipa-open="'+esc(id)+'"><summary class="vipa-row">'+
            rowHtml(sub.subgroup,1,sub,pair(skus,counts),shares(sub.subgroup,category.category),detail.period,point)+
            '</summary><div data-vipa-products></div></details>';
        }).join('')+'</details>';
    }).join('');
    const totalSku=counts?[counts.current?.size??null,counts.previous?.size??null]:pair(allItems,null);
    const totalShare=report?{shelf_share:report.summary.shelf_share,sales_share:report.summary.totals[0]?.sales_share}:null;
    const buttons=state.clientId?'<label class="btn-secondary vipa-file">Приложить Excel<input type="file" accept=".xlsx" data-vipa-file></label>'+
      '<button class="btn-secondary" type="button" data-vipa-points>Из пересчёта ТТ</button>':'';
    const pointSelect=points.length?'<label>Торговая точка <select class="form-input" data-vipa-point><option value="">Весь клиент</option>'+
      points.map(o=>'<option value="'+esc(o.id)+'"'+(point===o.id?' selected':'')+'>'+esc(o.label||'Торговая точка')+'</option>').join('')+'</select></label>':'';
    const measuredPoint=point&&scans.some(scan=>scan.point_id===point);
    const status=report?'Срез долей · '+date(report.counted_on)+(selected?'':' · за выбранный период среза нет'):
      state.loading?'Загружаю доли…':latest?'Доли временно недоступны':
      measuredPoint?'Неполный срез · в пересчёте только наши SKU':meta?'Нет долей за выбранный период':'';
    const scanDate=side=>scans.find(s=>s.side===side&&s.point_id===point)?.counted_at?.slice(0,10);
    const skuNote=point?'Пересчёты ТТ · было '+(date(scanDate('previous'))||'—')+
      ' · стало '+(date(scanDate('current'))||'—')+'. Оборот доступен на уровне клиента.':'SKU в продажах 1С за выбранные периоды.';
    root.innerHTML='<div class="vipa-toolbar">'+buttons+pointSelect+
      '<button class="btn-secondary" type="button" data-vipa-changes aria-pressed="'+changed+'">Только изменения SKU</button>'+
      '<span class="vipa-note">'+esc(status)+'</span></div>'+
      (pending?'<div class="vipa-preview"><b>'+esc(pending.source_filename)+'</b><p>'+esc(pending.reported_client)+' · '+esc(date(pending.period_start))+' — '+esc(date(pending.period_end))+
       ' · '+pending.rows.length+' групп · доля известна в '+pending.summary.valid_shares+' группах</p>'+
       '<button class="btn-primary" type="button" data-vipa-save'+(state.saving?' disabled':'')+'>Подтвердить и сохранить</button> '+
       '<button type="button" class="btn-secondary" data-vipa-cancel>Отмена</button></div>':'')+
      '<div class="vipa-note" role="status">'+esc(state.message||skuNote)+'</div>'+
      '<div class="vipa-row vipa-head"><div>Группа / подгруппа / артикул</div><div>Продажи, BYN<div class="vipa-metric"><span>Было</span><span>Стало</span><span>Изм.</span></div></div>'+
      '<div>SKU<div class="vipa-metric"><span>Было</span><span>Стало</span><span>Разница</span></div></div><div>Доли</div></div>'+
      '<div class="vipa-row vipa-total">'+rowHtml('Итого по клиенту',0,summary,totalSku,totalShare,detail.period,point)+'</div>'+
      (lines||(changed?'<p class="vipa-note">Изменения SKU в доступных данных отсутствуют.</p>':''))+listShares(report,point);
    for (const element of root.querySelectorAll('details[data-vipa-open]')) {
      element.open=state.open.has(element.dataset.vipaOpen);
      showProducts(element,state);
    }
  }
  async function loadReport(root,state) {
    const {latest}=chosenFor(state.summary,state.detail.period,state.point);
    state.report=null;state.loading=Boolean(latest);
    if (latest&&reports.has(latest.id)) state.report=reports.get(latest.id);
    mountReport(root,state);
    if (!latest||state.report) return;
    const owner=uid();
    let response;
    try {response=await database().from(table).select('rows').eq('id',latest.id).single();}
    catch (error) {response={error};}
    const {data,error}=response;
    if (!root.isConnected||owner!==uid()||chosenFor(state.summary,state.detail.period,state.point).latest?.id!==latest.id) return;
    state.loading=false;
    if (error) state.message='Не удалось прочитать строки отчёта. Откройте карточку повторно.';
    else {state.report={...latest,rows:data.rows};reports.set(latest.id,state.report);}
    remember(root,state);
    mountReport(root,state);
  }
  async function fetchPoints(root,state) {
    const scope=bounds(state.detail.period),owner=uid();
    if (state.pointFlight) return;
    state.pointFlight=true;
    try {
      const {data,error}=await database().rpc('crm_vip_assortment_recounts_v1',{
        p_client:state.clientId,p_from:scope.from,p_to:scope.to,
        p_previous_from:scope.previousFrom,p_previous_to:scope.previousTo,
      });
      if (error) throw error;
      if (!root.isConnected||owner!==uid()) return;
      state.points=data?.points||[];state.scans=data?.scans||[];
      state.message=state.points.length?'Выберите точку, чтобы увидеть её пересчёты.':'В карточке нет привязанных торговых точек.';
    } catch {state.message='Не удалось загрузить пересчёты торговых точек.';}
    finally {state.pointFlight=false;}
    if (root.isConnected&&owner===uid()) {remember(root,state);mountReport(root,state);}
  }
  async function downloadSource(root,state) {
    const report=state.report,owner=uid();
    if (!report||state.downloadFlight) return;
    state.downloadFlight=true;
    try {
      const {data,error}=await database().from(table).select('source_workbook').eq('id',report.id).single();
      if (error||!data?.source_workbook) throw error||Error('Файл отсутствует');
      if (!root.isConnected||owner!==uid()) return;
      const bytes=Uint8Array.from(w.atob(data.source_workbook),char=>char.charCodeAt(0));
      const url=w.URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
      const link=d.createElement('a');
      link.href=url;link.download=report.source_filename;link.click();
      setTimeout(()=>w.URL.revokeObjectURL(url),2000);
    } catch {state.message='Не удалось скачать исходный Excel.';if(root.isConnected&&owner===uid())mountReport(root,state);}
    finally {state.downloadFlight=false;}
  }
  function init(root,summary,detail) {
    reset();
    const state={summary,detail,clientId:knownFor(summary)[0]?.client_id||summary.matched?.id,
      open:openRows.get(summary.client_name)||new Set(),report:null,point:null,points:[],scans:[],changed:false,
      message:'',pending:null,saving:false,loading:false,pointFlight:false,products:new Map(),readSequence:0};
    root.addEventListener('toggle',event=>{
      if (event.target.matches('details[data-vipa-open]')) showProducts(event.target,state);
    },true);
    root.addEventListener('change',async event=>{
      const target=event.target;
      if (target.matches('[data-vipa-point]')) {
        remember(root,state);state.readSequence++;state.point=target.value||null;state.pending=null;state.message='';
        await loadReport(root,state);return;
      }
      const file=target.matches('[data-vipa-file]')&&target.files?.[0];
      if (!file) return;
      const owner=uid(),sequence=++state.readSequence;
      remember(root,state);state.message='Проверяю Excel…';mountReport(root,state);
      try {
        const draft=await w.crmVipAssortmentExcel.read(file);
        if (!root.isConnected||owner!==uid()||sequence!==state.readSequence) return;
        const aliases=[summary.client_name,summary.matched?.name,...knownFor(summary).map(row=>row.reported_client)];
        const normalize=w.crmVipAssortmentExcel.entityKey;
        if (!aliases.filter(Boolean).some(name=>normalize(name)===normalize(draft.reported_client)))
          throw Error('Клиент из Excel не совпадает с открытой карточкой · '+draft.reported_client+'.');
        if (!draft.summary.total_reconciled) throw Error('Итоги SKU в Excel расходятся с товарными строками. Проверьте файл.');
        state.pending=draft;state.message=state.point?'Источник будет сохранён для выбранной ТТ.':'Источник будет сохранён для клиента.';
      } catch (error) {
        if (sequence!==state.readSequence) return;
        state.pending=null;state.message=error.message||'Не удалось прочитать Excel.';
      }
      if (root.isConnected&&owner===uid()&&sequence===state.readSequence) mountReport(root,state);
    });
    root.addEventListener('click',async event=>{
      const target=event.target.closest('button');
      if (!target) return;
      remember(root,state);
      if (target.hasAttribute('data-vipa-download')) {await downloadSource(root,state);return;}
      if (target.hasAttribute('data-vipa-points')) {await fetchPoints(root,state);return;}
      if (target.hasAttribute('data-vipa-changes')) state.changed=!state.changed;
      else if (target.hasAttribute('data-vipa-cancel')) {state.pending=null;state.message='';}
      else if (target.hasAttribute('data-vipa-save')&&state.pending&&!state.saving) {
        const owner=uid(),draft=state.pending;
        state.saving=true;mountReport(root,state);
        try {
          const {error}=await database().from(table).upsert({...draft,client_id:state.clientId,partner_name:summary.client_name,point_id:state.point},{
            onConflict:'client_id,scope_key,counted_on,source_checksum',ignoreDuplicates:true,
          });
          if (error) throw error;
          if (!root.isConnected||owner!==uid()) return;
          state.pending=null;state.message='Доли из Excel сохранены.';
          await readMeta(true);
          if (root.isConnected&&owner===uid()) await loadReport(root,state);
        } catch {state.message='Не удалось сохранить доли. Проверьте доступ и повторите.';}
        finally {state.saving=false;}
      } else return;
      if (root.isConnected) mountReport(root,state);
    });
    void loadReport(root,state);
  }
  d.addEventListener('click',event=>{
    if (event.target.closest('[data-vipa-needs]')) {needsOnly=!needsOnly;revision++;w.renderVip?.();}
    else if (event.target.closest('[data-vipa-retry]')) void readMeta(true);
  });
  w.crmVipAssortment=Object.freeze({
    refresh:readMeta,revision:()=>revision,statusBadge,selectVisible,init,
    ownsVisible:summary=>Boolean(knownFor(summary).length),
  });
})(window,document);
