const escape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const brands=new Map([['ресанта','Ресанта'],['вихрь','Вихрь'],['huter','Huter'],['eurolux','Eurolux']]);
const evidence={
 ocr_exact_alias:'Подтверждён надписью',
 joint_visual:'Визуальная гипотеза',
 ambiguous_ocr:'Конфликт надписей',
 unconfirmed_visual:'Нужна проверка',
};
let active=null;

function ownBrand(product){
 return brands.get(String(product.brand||'').trim().toLocaleLowerCase('ru'));
}

function outline(ctx,points,color,width){
 if(!points.length)return;
 ctx.beginPath();
 points.forEach(([x,y],i)=>i?ctx.lineTo(x*ctx.canvas.width,y*ctx.canvas.height):ctx.moveTo(x*ctx.canvas.width,y*ctx.canvas.height));
 ctx.closePath();
 ctx.strokeStyle=color;
 ctx.lineWidth=width;
 ctx.stroke();
}

function draw(canvas,report,selected){
 const context=canvas.getContext('2d');
 if(!context)return;
 context.clearRect(0,0,canvas.width,canvas.height);
 report.shelves.forEach(shelf=>outline(context,shelf.outline,'#16a34a',3));
 report.products.forEach((product,index)=>{
  const highlight=product.id===selected;
  const color=highlight?'#f59e0b':product.source==='ocr_exact_alias'?'#059669':ownBrand(product)?'#1976d2':'#64748b';
  context.setLineDash(product.origin==='package'&&!highlight?[5,3]:[]);
  outline(context,product.outline,color,highlight?5:2);
  context.setLineDash([]);
  const [x,y]=product.outline[0],left=x*canvas.width,top=Math.max(14,y*canvas.height);
  context.font='bold 14px sans-serif';
  context.lineWidth=4;
  context.strokeStyle='#182234';
  context.strokeText(String(index+1),left,top);
  context.fillStyle='#fff';
  context.fillText(String(index+1),left,top);
 });
 const region=report.regions?.find(area=>area.id===selected);
 if(region)outline(context,region.outline,'#f59e0b',5);
}

function result(report,matches){
 const products=report.products;
 const enhanced=report.evidence_version===3;
 const confirmed=new Map();
 const skus=new Set(Object.values(matches||{}).map(x=>x.sku).filter(Boolean));
 let unconfirmed=0;
 let packageCandidates=0;
 let brandOnly=0;
 for(const product of products){
  const match=matches?.[product.id];
  const brand=ownBrand(match||product);
  if(brand&&(match||report.ocr_complete&&product.source==='ocr_exact_alias')){
   confirmed.set(brand,(confirmed.get(brand)||0)+1);
   if(!match)brandOnly++;
  }else if(!match){
   if(product.origin==='package')packageCandidates++;
   else unconfirmed++;
  }
 }
 const brandsFound=[...brands.values()].filter(brand=>confirmed.has(brand)).map(brand=>brand+' '+confirmed.get(brand));
 const scale=900/Math.max(report.width,report.height);
 const width=Math.max(1,Math.round(report.width*scale)),height=Math.max(1,Math.round(report.height*scale));
 const productIds=new Set(products.map(product=>product.id));
 const rows=products.map((p,i)=>{
  const match=matches?.[p.id];
  const location=p.origin==='package'?(p.shelf?'Область упаковки':'Область в кадре'):'Товар';
  return '<tr><td><button type="button" class="s268-secondary" data-s268-archive-product="'+escape(p.id)+'" aria-label="Выделить область '+(i+1)+'" aria-pressed="false">'+(i+1)+'</button><small>'+location+'</small></td>'+
   '<td><b>'+escape(match?.brand||p.brand||'Бренд не определён')+'</b><small>'+escape(match?(match.evidence==='manual'?'Подтверждён вручную':'Подтверждён по номенклатуре'):evidence[p.source]||'Нужна проверка')+'</small></td>'+
   '<td>'+(match?'<b>'+escape(match.sku)+'</b><small>'+escape(match.product)+'</small>':
    'Не подтверждён'+(p.reference_sku?'<small>По фото похож на '+escape(p.reference_sku)+'</small>':
     p.category?'<small>'+escape([p.category,p.subcategory].filter(Boolean).join(' · '))+'</small>':''))+
    (matches?skuButton(p.id,'',match?.sku,match?'Уточнить артикул':'Ввести артикул'):'')+'</td></tr>';
 }).join('');
 const manualRows=Object.entries(matches||{}).filter(([id,entry])=>entry.evidence==='manual'&&!productIds.has(id))
  .map(([,entry])=>'<tr><td>Добавлено вручную</td><td>'+escape(entry.brand||'—')+'</td><td><b>'+
   escape(entry.sku)+'</b><small>'+escape(entry.product)+'</small>'+skuButton('',entry.slot,entry.sku,'Изменить')+'</td></tr>').join('');
 const skuSummary=matches?'Подтверждено уникальных SKU · '+skus.size:'Сверяю артикулы с номенклатурой…';
 const regionLabels={price:'Цена',brand:'Надпись бренда',marking:'Маркировка'};
 const regions=(report.regions||[]).map(r=>'<li><button type="button" class="s268-secondary" data-s268-archive-product="'+escape(r.id)+
  '" aria-pressed="false">'+(regionLabels[r.kind]||'Маркировка')+' · '+escape(r.text)+'</button></li>').join('');
 const looseBrands=[...new Set((report.regions||[]).filter(r=>r.kind==='brand').map(r=>r.text))];
 const boundary=report.shelves.length?'':products.length||regions?
  'Программа не выделила контур стенда. Метки показаны по всему снимку. Проверьте нужные товары и внесите читаемые артикулы.':
  'Программа не выделила контур стенда. Откройте оригинал и внесите читаемые артикулы или загрузите снимок стенда целиком.';
 return '<div class="s268-archive-count"><b data-s268-sku-summary>'+skuSummary+'</b><span>Бренды по фото · '+(brandsFound.join(', ')||'—')+
  '</span>'+(matches?'<span>Только бренд · '+brandOnly+'</span>':'')+
  (unconfirmed?'<span>Товары без идентификации · '+unconfirmed+'</span>':'')+
  (packageCandidates?'<span>Области для проверки · '+packageCandidates+'</span>':'')+'</div>'+
  (looseBrands.length?'<p class="s268-muted">Надписи брендов без привязки к товару · '+escape(looseBrands.join(', '))+'</p>':'')+
  (boundary?'<p class="s268-muted" role="status">'+boundary+'</p>':'')+
  (enhanced&&report.regional_ocr==='unavailable'?'<p class="s268-muted">Часть надписей могла остаться непрочитанной. Можно повторить анализ.</p>':'')+
  (enhanced&&products.some(p=>p.origin==='package')?'<p class="s268-muted">Пунктир отмечает области упаковок для проверки. Подтверждённые артикулы указаны в таблице.</p>':'')+
  '<section data-s268-visit-advice hidden></section>'+
  '<div class="s268-archive-actions">'+(matches?skuButton('','','','Добавить артикул вручную'):'')+
   '<button type="button" class="s268-secondary" data-s268-open-recognition-photo>Открыть оригинал</button></div>'+
  '<div data-s268-manual-editor></div>'+
  '<figure class="s268-archive-photo" hidden><div class="s268-archive-frame" style="aspect-ratio:'+width+'/'+height+'">'+
  '<img alt="Фото стенда с обводкой найденных товаров"><canvas aria-hidden="true" width="'+width+'" height="'+height+'"></canvas></div></figure>'+
  (rows||manualRows?'<div class="s268-skus s268-archive-rows"><table><thead><tr><th scope="col">Метка</th><th scope="col">Бренд</th><th scope="col">Артикул</th></tr></thead><tbody>'+rows+manualRows+'</tbody></table></div>':
   '<p role="status">Отдельные товары на фото не выделены.</p>')+
  (regions?'<details class="s268-archive-markings"><summary>Надписи и ценники без привязки к товару</summary><ul>'+regions+'</ul></details>':'');
}

function paint(view){
 const data=view.data;
 const mismatch=data&&data.photo_path!==view.photoPath;
 const busy=data?.status==='processing'||data?.status==='queued';
 let state='';
 let action='';
 if(mismatch)state='Фото обновилось. Обновите список стендов и откройте карточку заново.';
 else if(view.error) {
  state='Не удалось загрузить распознавание.';
  action='Обновить';
 }else if(view.sending||!data)state='Проверяю состояние распознавания…';
 else if(data.status==='completed'&&data.report){
  if(data.report.evidence_version!==3||data.report.regional_ocr==='unavailable')action='Пересчитать по фото';
 }
 else if(busy)state=!data.worker_online?'Фото в очереди. Обработка начнётся, когда компьютер распознавания снова подключится.':
  data.status==='queued'?'Фото в очереди на распознавание.':'Определяю товары и читаю надписи…';
 else if(data.status==='failed'){
  state=data.error==='PHOTO_UNAVAILABLE'?'Снимок недоступен для распознавания. Загрузите актуальное фото.':'Не удалось завершить распознавание.';
  if(data.error!=='PHOTO_UNAVAILABLE'&&data.error!=='PHOTO_REPLACED')action='Повторить распознавание';
 }else{
  if(!data.worker_online)state='Компьютер распознавания отключён. Фото можно поставить в очередь.';
  action='Распознать товары и бренды';
 }

 const report=!mismatch&&data?.status==='completed'?data.report:null;
 view.host.innerHTML='<div class="s268-archive-head"><h3>Товары и бренды на фото</h3>'+
  (action?'<button type="button" class="s268-secondary" data-s268-archive-action>'+action+'</button>':'')+'</div>'+
  (state?'<p class="s268-muted" role="status">'+state+'</p>':'')+(report?result(report,view.advice?.matches):'');
 const button=view.host.querySelector('[data-s268-archive-action]');
 if(button)button.onclick=()=>void update(view,action==='Обновить'?'status':action==='Повторить распознавание'?'retry':
  action==='Пересчитать по фото'?'refresh':'request');
 if(report){
  void annotate(view,report);
  view.host.querySelectorAll('[data-s268-edit-sku]').forEach(button=>{
   button.onclick=()=>showSkuEditor(view,button);
  });
  const original=view.host.querySelector('[data-s268-open-recognition-photo]');
  if(original)original.onclick=()=>{
   const area=[...report.products,...(report.regions||[])].find(x=>x.id===view.selectedProduct);
   const midpoint=area?.outline.reduce(([x,y],[a,b])=>[x+a/area.outline.length,y+b/area.outline.length],[0,0]);
   view.options.openPhoto?.(original,midpoint);
  };
  const advice=view.host.querySelector('[data-s268-visit-advice]');
  if(view.advice)showAdvice(view,advice);
  else void loadAdvice(view);
 }
}

async function annotate(view,report){
 const figure=view.host.querySelector('.s268-archive-photo');
 const canvas=figure?.querySelector('canvas'),image=figure?.querySelector('img');
 if(!image||!canvas)return;
 view.host.querySelectorAll('[data-s268-archive-product]').forEach(button=>{
  button.onclick=()=>{
   view.host.querySelector('[data-s268-archive-product][aria-pressed=true]')?.setAttribute('aria-pressed','false');
   button.setAttribute('aria-pressed','true');
   view.selectedProduct=button.dataset.s268ArchiveProduct;
   draw(canvas,report,view.selectedProduct);
   if(!figure.hidden)figure.scrollIntoView({block:'nearest'});
  };
 });
 try{
  const {data,error}=await view.db.storage.from('stand-files').createSignedUrl(view.photoPath,600);
  if(error||!data?.signedUrl||!figure.isConnected)return;
  image.onload=()=>{
   figure.hidden=false;
   view.host.querySelectorAll('[data-s268-archive-product]').forEach(button=>{
    button.setAttribute('aria-pressed',String(button.dataset.s268ArchiveProduct===view.selectedProduct));
   });
   draw(canvas,report,view.selectedProduct);
  };
  image.src=data.signedUrl;
 }catch(_){return;}
}

function skuButton(product,slot,sku,label){
 return '<button class="s268-secondary" type="button" data-s268-edit-sku data-product="'+escape(product)+
  '" data-slot="'+escape(slot)+'" data-sku="'+escape(sku||'')+'">'+label+'</button>';
}

function showSkuEditor(view,button){
 const editor=view.host.querySelector('[data-s268-manual-editor]');
 if(!editor)return;
 const {product,slot,sku}=button.dataset;
 const item=view.advice?.matches?.[product]||Object.values(view.advice?.matches||{}).find(x=>slot&&x.slot===slot);
 editor.innerHTML='<form class="s268-advice-edit"><label>Артикул из номенклатуры'+
  '<input name="sku" maxlength="80" required value="'+escape(sku)+'" placeholder="Например, 70/13/53"></label>'+
  '<div class="s268-advice-actions"><button type="submit" class="s268-primary">Сохранить артикул</button>'+
  '<button type="button" class="s268-secondary" data-find>Найти в каталоге</button>'+
  (item?.evidence==='manual'?'<button type="button" class="s268-secondary" data-remove>Убрать ручную запись</button>':'')+
  '<button type="button" class="s268-secondary" data-cancel>Отмена</button></div>'+
  '<p role="status" data-message></p><div data-results></div></form>';
 const form=editor.querySelector('form'),input=form.elements.sku,message=form.querySelector('[data-message]');
 form.querySelector('[data-cancel]').onclick=()=>{editor.replaceChildren();button.focus();};
 const save=async sku=>{
  if(form.dataset.saving)return;
  form.dataset.saving='1';
  const actions=[...form.querySelectorAll('button')];
  actions.forEach(x=>{x.disabled=true;});
  message.textContent='Сохраняю артикул…';
  try{
   const {error}=await view.db.rpc('crm_stand_photo_sku_save_v3',{
    p_placement_id:view.id,p_photo_path:view.photoPath,p_product_id:product||null,p_slot:slot||null,p_sku:sku,
   });
   if(error)throw error;
   if(active===view&&editor.isConnected)view.options.onSkuSaved?.(sku?'Артикул сохранён.':'Ручная запись удалена.');
  }catch(error){message.textContent=error.message||'Не удалось сохранить артикул.';}
  finally{delete form.dataset.saving;actions.forEach(x=>{x.disabled=false;});}
 };
 form.onsubmit=event=>{event.preventDefault();void save(input.value.trim());};
 const remove=form.querySelector('[data-remove]');
 if(remove)remove.onclick=()=>void save(null);
 form.querySelector('[data-find]').onclick=async()=>{
  const results=form.querySelector('[data-results]');
  const query=input.value.trim();
  if(query.length<3){message.textContent='Введите хотя бы три символа артикула или названия.';return;}
  message.textContent='Ищу в номенклатуре…';
  try{
   const {data,error}=await view.db.rpc('crm_stands_catalog_v236350',{
    p_placement_id:view.id,p_search:query,p_category:null,p_subgroup:null,p_brand_only:false,p_mo2_only:false,p_limit:12,
   });
   if(error)throw error;
   if(!form.isConnected)return;
   message.textContent=data?.rows?.length?'Выберите точный артикул.':'Совпадений нет.';
   results.innerHTML=(data?.rows||[]).map(row=>'<button class="s268-secondary" type="button" data-value="'+escape(row.sku)+'">'+
    escape(row.sku)+' · '+escape(row.product_name)+'</button>').join('');
   for(const option of results.querySelectorAll('button'))option.onclick=()=>{
    input.value=option.dataset.value;results.replaceChildren();message.textContent='Артикул выбран.';input.focus();
   };
  }catch(error){message.textContent=error.message||'Каталог временно недоступен.';}
 };
 input.focus();
}

function showAdvice(view,host){
 const data=view.advice;
 if(!host||!data?.enabled||!data.recommendations?.length)return;
 const date=data.visit_date?.split('-').reverse().join('.');
 const hasOpenTask=Object.values(data.saved_tasks||{}).some(task=>!task.done);
 const visit=data.point_ambiguous?'Сверьте адрес стенда и выберите точную торговую точку для маршрута.':
  [data.outlet_address,date?'Ближайший визит · '+date:hasOpenTask?
   'CRM добавит сохранённую задачу к ближайшему визиту по этой точке.':
   'Задачу можно поставить без даты визита.'].filter(Boolean).join(' · ');
 host.hidden=false;
 host.className='s268-visit-advice';
 host.innerHTML='<h3>Рекомендации к визиту</h3><p class="s268-muted">'+escape(visit)+'</p><ul>'+
  data.recommendations.map(item=>{
   const saved=data.saved_tasks?.[item.key];
   const delegate=view.options.canDelegate?'<button type="button" class="s268-secondary" data-s268-delegate="'+escape(item.key)+'">Поручить директору филиала</button>':'';
   const savedDate=saved?.visit_date?.split('-').reverse().join('.');
   const edit=data.can_approve&&(!saved||saved.auto_prepared&&!saved.done&&!saved.awaiting_photo)?
    '<button type="button" class="s268-primary" data-s268-choose-advice="'+escape(item.key)+'">'+(saved?'Уточнить задачу менеджеру':'Поставить менеджеру')+'</button>':'';
   const action=saved?'<span class="s268-pill '+(saved.awaiting_photo&&!saved.done?'warn':'good')+'">'+
    (saved.done?'Задача выполнена':saved.awaiting_photo?'Визит сохранён · ожидает фото':savedDate?
    'Задача поставлена · '+escape(savedDate):'Задача поставлена · ожидает визита')+'</span>':
    '';
   const locate=item.product_id?'<button type="button" class="s268-secondary" data-s268-locate-advice="'+escape(item.product_id)+'">Товар №'+escape(item.product_number)+' на фото</button>':'';
   return '<li><b>'+escape(item.title)+'</b><p>'+escape(item.instruction)+'</p><small class="s268-muted">'+escape(item.reason)+
    '</small><div class="s268-advice-actions">'+locate+action+edit+delegate+'</div></li>';
  }).join('')+'</ul><p data-s268-advice-message aria-live="polite">'+escape(view.adviceStatus||'')+'</p>';
 host.querySelectorAll('[data-s268-locate-advice]').forEach(button=>{
  button.onclick=()=>[...view.host.querySelectorAll('[data-s268-archive-product]')]
   .find(item=>item.dataset.s268ArchiveProduct===button.dataset.s268LocateAdvice)?.click();
 });
 host.querySelectorAll('[data-s268-delegate]').forEach(button=>{
  const item=data.recommendations.find(row=>row.key===button.dataset.s268Delegate);
  button.onclick=()=>view.options.onDirectorAdvice?.(item,view.photoPath);
 });
 host.querySelectorAll('[data-s268-choose-advice]').forEach(button=>{
  button.onclick=()=>{
   if(view.adviceLoading)return;
   host.querySelector('form')?.remove();
   const message=host.querySelector('[data-s268-advice-message]');
   if(message)message.textContent='';
   const item=data.recommendations.find(row=>row.key===button.dataset.s268ChooseAdvice);
   const form=document.createElement('form');
   form.className='s268-advice-edit';
   form.innerHTML='<label>Название задачи<input name="title" maxlength="160" required value="'+escape(item.title)+'"></label>'+
    '<label>Что сделать<textarea name="instruction" rows="3" maxlength="2000" required>'+escape(item.instruction)+'</textarea></label>'+
    '<div class="s268-advice-actions"><button class="s268-primary" type="submit">Подтвердить задачу</button>'+
    '<button class="s268-secondary" type="button" data-s268-cancel-advice>Отмена</button></div>';
   button.closest('li').appendChild(form);
   form.querySelector('[data-s268-cancel-advice]').onclick=()=>{form.remove();button.focus();};
   form.onsubmit=event=>{
    event.preventDefault();
    void loadAdvice(view,item.key,{title:form.elements.title.value,instruction:form.elements.instruction.value});
   };
   form.elements.title.focus();
  };
 });
}

async function loadAdvice(view,key,edit){
 const host=view.host.querySelector('[data-s268-visit-advice]');
 if(!host||view.adviceLoading)return;
 view.adviceLoading=true;
 const message=host.querySelector('[data-s268-advice-message]');
 const buttons=[...host.querySelectorAll('button')];
 buttons.forEach(button=>{button.disabled=true;});
 if(message)message.textContent='Сохраняю…';
 try{
  const args={p_placement_id:view.id,p_photo_path:view.photoPath};
  if(key)Object.assign(args,{p_action_key:key,p_title:edit.title,p_instruction:edit.instruction});
  const {data,error}=await view.db.rpc(key?'crm_stand_photo_review_v2':'crm_stand_photo_followup_v3',args);
  if(error)throw error;
  if(key)window.crmStandPhotoReminders?.invalidate();
  if(active!==view||!host.isConnected)return;
  view.advice=data;
  if(key){
   view.adviceStatus=data.visit_date?'Задача поставлена на '+data.visit_date.split('-').reverse().join('.')+'.':
    'Задача поставлена. Она появится в маршруте после добавления торговой точки.';
   showAdvice(view,host);
  }else paint(view);
 }catch(error){
  if(active!==view||!host.isConnected)return;
  if(message)message.textContent=error.code==='22023'?error.message:'Не удалось поставить задачу. Повторите попытку.';
  else{
   host.hidden=false;
   const summary=view.host.querySelector('[data-s268-sku-summary]');
   if(summary)summary.textContent='Сверка артикулов недоступна';
   host.innerHTML='<p role="status">Не удалось загрузить сверку и рекомендации.</p>'+
    '<button type="button" class="s268-secondary">Повторить загрузку</button>';
   host.querySelector('button').onclick=()=>void loadAdvice(view);
  }
 }finally{
  view.adviceLoading=false;
  buttons.forEach(button=>{button.disabled=false;});
 }
}

async function update(view,action='status'){
 if(active!==view||!view.host.isConnected||view.loading)return;
 clearTimeout(view.timer);
 view.loading=true;
 view.error=false;
 if(action!=='status'){
  view.sending=true;view.advice=null;view.adviceStatus='';view.data=null;view.selectedProduct=null;
  paint(view);
 }
 try{
  const {data,error}=await view.db.rpc('crm_stand_archive_recognition_v1',{
   p_placement_id:view.id,p_action:action,p_expected_photo_path:view.photoPath,
  });
  if(error)throw error;
  view.data=data;
 }catch(_){view.error=true;}
 finally{view.loading=false;view.sending=false;}
 if(active!==view||!view.host.isConnected)return;
 paint(view);
 if(!view.error&&view.data?.photo_path===view.photoPath&&['queued','processing'].includes(view.data.status)){
  view.timer=setTimeout(()=>void update(view),view.data.worker_online?6000:20000);
 }
}

export function mount(host,id,photoPath,db,options={}){
 if(!host||!photoPath||!db)return;
 if(active)clearTimeout(active.timer);
 active={host,id,photoPath,db,options};
 paint(active);
 void update(active);
}
