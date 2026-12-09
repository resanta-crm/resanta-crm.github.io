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
  outline(context,product.outline,color,highlight?5:2);
  const [x,y]=product.outline[0],left=x*canvas.width,top=Math.max(14,y*canvas.height);
  context.font='bold 14px sans-serif';
  context.lineWidth=4;
  context.strokeStyle='#182234';
  context.strokeText(String(index+1),left,top);
  context.fillStyle='#fff';
  context.fillText(String(index+1),left,top);
 });
}

function result(report){
 const products=report.products;
 const counts=new Map();
 let confirmed=0;
 for(const product of products){
  const brand=ownBrand(product);
  if(!brand)continue;
  counts.set(brand,(counts.get(brand)||0)+1);
  if(product.source==='ocr_exact_alias')confirmed++;
 }
 const brandsFound=[...brands.values()].filter(brand=>counts.has(brand)).map(brand=>brand+' '+counts.get(brand));
 const scale=900/Math.max(report.width,report.height);
 const width=Math.max(1,Math.round(report.width*scale)),height=Math.max(1,Math.round(report.height*scale));
 if(!report.shelves.length)return '<p role="status">Брендированный стенд на фото не найден. Проверьте ракурс и попробуйте снимок целиком.</p><section data-s268-visit-advice hidden></section>';
 const rows=products.map((p,i)=>'<tr><td><button type="button" class="s268-secondary" data-s268-archive-product="'+escape(p.id)+'" aria-label="Выделить товар '+(i+1)+'">'+(i+1)+'</button></td>'+
  '<td><b>'+escape(p.brand||'Бренд не определён')+'</b><small>'+escape(evidence[p.source]||'Нужна проверка')+'</small></td>'+
  '<td>'+escape([p.category,p.subcategory].filter(Boolean).join(' · ')||'—')+'</td></tr>').join('');
 return '<div class="s268-archive-count"><b>Позиций · '+products.length+'</b><span>Наши бренды · '+(brandsFound.join(', ')||'—')+
  '</span><span>Наши бренды подтверждены надписью · '+confirmed+'</span></div>'+
  (products.length&&!report.ocr_complete?'<p class="s268-muted">Чтение надписей завершилось частично.</p>':'')+
  '<figure class="s268-archive-photo" hidden><div class="s268-archive-frame" style="aspect-ratio:'+width+'/'+height+'">'+
  '<img alt="Фото стенда с обводкой найденных товаров"><canvas aria-hidden="true" width="'+width+'" height="'+height+'"></canvas></div></figure>'+
  '<section data-s268-visit-advice hidden></section>'+
  (rows?'<div class="s268-skus s268-archive-rows"><table><thead><tr><th>Товар</th><th>Бренд</th><th>Категория</th></tr></thead><tbody>'+rows+'</tbody></table></div>':
   '<p role="status">Стенд найден. Товары на нём не выделены.</p>');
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
 else if(data.status==='completed'&&data.report)state='';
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
  (state?'<p class="s268-muted" role="status">'+state+'</p>':'')+(report?result(report):'');
 const button=view.host.querySelector('[data-s268-archive-action]');
 if(button)button.onclick=()=>void update(view,action==='Обновить'?'status':action==='Повторить распознавание'?'retry':'request');
 if(report){
  void annotate(view,report);
  void loadAdvice(view);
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
  image.onload=()=>{figure.hidden=false;draw(canvas,report,view.selectedProduct);};
  image.src=data.signedUrl;
 }catch(_){return;}
}

function showAdvice(view,host){
 const data=view.advice;
 if(!data?.enabled||!data.recommendations?.length)return;
 const date=data.visit_date?.split('-').reverse().join('.');
 const visit=data.point_ambiguous?'Уточните торговую точку в карточке стенда.':
  date?'Следующий утверждённый визит · '+date:'У торговой точки пока нет утверждённого визита.';
 const saved=new Set(data.saved_keys);
 host.hidden=false;
 host.className='s268-visit-advice';
 host.innerHTML='<h3>Рекомендации к визиту</h3><p class="s268-muted">'+escape(visit)+'</p><ul>'+
  data.recommendations.map(item=>{
   const added=saved.has(item.key);
   const action=added?'<span class="s268-pill good">Добавлено в визит</span>':
    data.route_id&&!data.point_ambiguous?'<button type="button" class="s268-primary" data-s268-add-advice="'+escape(item.key)+'" aria-label="Добавить к визиту: '+escape(item.title)+'">Добавить к визиту</button>':'';
   const locate=item.product_id?'<button type="button" class="s268-secondary" data-s268-locate-advice="'+escape(item.product_id)+'">Товар №'+escape(item.product_number)+' на фото</button>':'';
   return '<li><b>'+escape(item.title)+'</b><p>'+escape(item.instruction)+'</p><small class="s268-muted">'+escape(item.reason)+
    '</small><div class="s268-advice-actions">'+locate+action+'</div></li>';
  }).join('')+'</ul><p data-s268-advice-message aria-live="polite"></p>';
 host.querySelectorAll('[data-s268-locate-advice]').forEach(button=>{
  button.onclick=()=>[...view.host.querySelectorAll('[data-s268-archive-product]')]
   .find(item=>item.dataset.s268ArchiveProduct===button.dataset.s268LocateAdvice)?.click();
 });
 host.querySelectorAll('[data-s268-add-advice]').forEach(button=>{
  button.onclick=()=>void loadAdvice(view,button.dataset.s268AddAdvice);
 });
}

async function loadAdvice(view,key){
 const host=view.host.querySelector('[data-s268-visit-advice]');
 if(!host||view.adviceLoading)return;
 view.adviceLoading=true;
 const previous=view.advice;
 const message=host.querySelector('[data-s268-advice-message]');
 const buttons=[...host.querySelectorAll('[data-s268-add-advice]')];
 buttons.forEach(button=>{button.disabled=true;});
 if(message)message.textContent='Сохраняю…';
 try{
  const args={p_placement_id:view.id,p_photo_path:view.photoPath};
  if(key)Object.assign(args,{p_action_key:key,p_route_id:previous.route_id,p_visit_date:previous.visit_date});
  const {data,error}=await view.db.rpc('crm_stand_visit_advice_v1',args);
  if(error)throw error;
  if(key)window.crmStandPhotoReminders?.invalidate();
  if(active!==view||!host.isConnected)return;
  view.advice=data;
  showAdvice(view,host);
  const status=host.querySelector('[data-s268-advice-message]');
  if(key&&status)status.textContent='Рекомендация добавлена.';
 }catch(error){
  if(active!==view||!host.isConnected)return;
  if(message)message.textContent=error.code==='22023'?error.message:'Не удалось добавить рекомендацию. Повторите попытку.';
  if(key&&error.code==='22023'){
   view.adviceLoading=false;
   await loadAdvice(view);
   const status=host.querySelector('[data-s268-advice-message]');
   if(status)status.textContent=error.message;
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
 if(action!=='status'){view.sending=true;paint(view);}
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

export function mount(host,id,photoPath,db){
 if(!host||!photoPath||!db)return;
 if(active)clearTimeout(active.timer);
 active={host,id,photoPath,db};
 paint(active);
 void update(active);
}
