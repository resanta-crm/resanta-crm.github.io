// OCR is local. Only the closing balance on the customer's side can be proposed.
(function(w){
'use strict';
const base=new URL('./recon-local/',document.currentScript.src).href;
const money=x=>(x<0?'−':'')+Math.floor(Math.abs(x)/100).toLocaleString('ru-RU')+','+String(Math.abs(x)%100).padStart(2,'0')+' BYN';
function minor(raw){
  const m=String(raw).trim().match(/^([+-]?)(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d{1,13})(?:[,.](\d{1,2}))?$/);
  if(!m)return null;
  const value=Number(m[2].replace(/\s/g,''))*100+Number((m[3]||'').padEnd(2,'0'));
  return Number.isSafeInteger(value)&&value<=999999999999999?(m[1]==='-'?-value:value):null;
}
function extract(line) {
  const match=line.trim().toLowerCase().replace(/[–−—‒]/g,'-').match(/(?:сальдо\s+конечное|конечное\s+сальдо|сальдо\s+на\s+конец\s+периода)\s*[:|]?\s*(.*)$/);
  if(!match)return null;
  const cells=match[1].replace(/[|\[\]{}]/g,' ').replace(/(\d)\s*([.,])\s*(\d)/g,'$1$2$3').trim();
  const values=cells.match(/\d{1,3}(?:\s\d{3})+[,.]\d{1,2}|\d+[,.]\d{1,2}|0|-+/g);
  // A printed em dash can split into two OCR boxes. Collapse only the
  // middle empty pair flanked by two complete nonzero monetary figures.
  if(values?.length===5 && /[,.]/.test(values[0]) && /[,.]/.test(values[4]) &&
      values.slice(1,4).every(x=>x.startsWith('-')))values.splice(2,1);
  if(values?.length!==4||cells.replace(/\d{1,3}(?:\s\d{3})+[,.]\d{1,2}|\d+[,.]\d{1,2}|0|-+/g,'').trim())return null;
  const a=values.map(s=>s.startsWith('-')?0:minor(s));
  if(a.some(x=>x===null)||a[0]&&a[1]||a[2]&&a[3])return null;
  // 1С prints our debit/credit, then the client's debit/credit (opposite sign).
  return {value:a[3]-a[2],ours:a[0]-a[1]};
}
async function documentPdf(file){
  const pdf=await import(base+'pdf.mjs');
  pdf.GlobalWorkerOptions.workerSrc=base+'pdf.worker.mjs';
  return pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,useSystemFonts:true,
    enableXfa:false,useWasm:false,disableFontFace:true,maxImageSize:24000000}).promise;
}
function canvas(width,height){
  const el=document.createElement('canvas');
  el.width=Math.floor(width);el.height=Math.floor(height);
  return el;
}
async function draw(file,pdf,n){
  if(pdf){
    const page=await pdf.getPage(n);
    const v=page.getViewport({scale:1});
    const viewport=page.getViewport({scale:Math.min(2300/v.width,3300/v.height)});
    const c=canvas(viewport.width,viewport.height);
    await page.render({canvasContext:c.getContext('2d'),viewport}).promise;
    return c;
  }
  const image=await createImageBitmap(file,{imageOrientation:'from-image'});
  try{
    if(image.width*image.height>42000000)throw Error('Размер');
    const scale=Math.min(2,2400/Math.max(image.width,image.height));
    const c=canvas(image.width*scale,image.height*scale);
    const ctx=c.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(image,0,0,c.width,c.height);
    return c;
  }finally{image.close()}
}
let core;
async function engine(){
  if(!w.Tesseract)await (core ||= new Promise((ok,no)=>{
    const script=document.createElement('script');
    script.src=base+'tesseract.min.js';script.onload=ok;script.onerror=no;
    document.head.append(script);
  }));
  const worker=await w.Tesseract.createWorker('rus',1,{
    langPath:base.slice(0,-1),workerPath:base+'worker.min.js',corePath:base.slice(0,-1),
    workerBlobURL:false,cacheMethod:'none',errorHandler:()=>{}
  });
  await worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'});
  return worker;
}
function fields(doc){
  return '<section class="va-check"><b>Проверка сальдо · '+money(doc.balance)+' по 1С</b>'+
   '<p data-note>Добавьте скан PDF или фото JPEG / PNG. Сверяем строку «Сальдо конечное».</p>'+
   '<div class="va-line"><button type="button" data-rotate hidden>Повернуть ↻</button>'+
   '<label hidden data-pages>Страница <select name="sheet"></select></label></div>'+
   '<div class="va-image"></div><div class="va-line">'+
   '<label>По данным клиента <input type="text" inputmode="decimal" name="total" placeholder="0,00" required maxlength="22"></label>'+
   '<select name="direction" aria-label="Кто должен" required><option value="">Направление долга</option><option value="1">Клиент должен нам</option><option value="-1">Мы должны клиенту</option><option value="0">Нет долга</option></select></div>'+
   '<output aria-live="polite"></output><p><label><input required name="verified" type="checkbox" value="yes"> Сверил сумму, сторону долга, период и контрагента по скану</label></p></section>';
}
const active=new WeakMap();
function amount(form){
  const {total,direction}=form.elements;
  const n=minor(total.value);
  if(n===null||n<0||!direction.value||(n===0)!==(direction.value==='0'))return null;
  return n*Number(direction.value);
}
function payload(form){
  const st=active.get(form), n=amount(form);
  if(!st?.ready || st.file!==form.elements.scan.files[0] || n===null || !form.elements.verified.checked)throw Error('ACT_READING');
  return {balance:String(n),page:st.page,reading:st.reading,confidence:st.confidence,
    recognition:st.reading===null?'manual':st.reading===n&&st.confidence>=65?'ocr':'corrected'};
}
function mount(form,doc){
  const {scan,total,direction,verified,sheet}=form.elements;
  const note=form.querySelector('[data-note]'),area=form.querySelector('.va-image'),turn=form.querySelector('[data-rotate]');
  const send=form.querySelector('button[value="sign"]'),out=form.querySelector('output');
  let session;
  const valid=st=>active.get(form)===st && form.isConnected;
  function refresh(){
    verified.checked=false;
    const n=amount(form);
    const delta=n===null?null:n-doc.balance;
    out.className=delta===0?'ok':delta!==null?'warn':'';
    out.textContent=delta===null?'Укажите сумму и направление по данным клиента.':delta===0?'Суммы совпадают · разница 0,00 BYN':
     'Расхождение · '+money(delta)+' (клиент минус 1С). Акт останется открытым.';
    send.textContent=delta?'Сохранить с расхождением':'Сохранить подписанный акт';
    send.disabled=!session?.ready||delta===null;
  }
  function reset(){
    total.value=direction.value='';verified.checked=false;out.textContent='';send.disabled=true;
    area.replaceChildren();turn.hidden=true;
  }
  async function read(file,page,rotation){
    const previous=session;
    const st={file,page,rotation,reading:null,confidence:null,ready:false};
    session=st;active.set(form,st);previous?.worker?.terminate();
    reset();
    if(!file)return;
    const isPdf=file.type==='application/pdf'||/\.pdf$/i.test(file.name);
    let pdf;
    try{
      note.textContent='Открываем файл…';
      if(file.size>4194304){note.textContent='Файл больше 4 МБ. Уменьшите размер или снимите акт ещё раз.';return}
      if(isPdf)pdf=await documentPdf(file);
      if(!valid(st))return;
      if(pdf&&pdf.numPages>200)throw Error('PDF');
      sheet.parentElement.hidden=!pdf||pdf.numPages<2;
      if(pdf){
        sheet.replaceChildren(...Array.from({length:pdf.numPages},(_,i)=>new Option(String(i+1),String(i+1))));
        sheet.value=String(page);
      }
      const c=await draw(file,pdf,page);
      if(!valid(st))return;
      const image=rotation?canvas(rotation%2?c.height:c.width,rotation%2?c.width:c.height):c;
      if(rotation){
        const ctx=image.getContext('2d');
        ctx.translate(image.width/2,image.height/2);ctx.rotate(rotation*Math.PI/2);
        ctx.drawImage(c,-c.width/2,-c.height/2);
      }
      area.append(image);turn.hidden=false;
      note.textContent='Читаем сальдо на этом устройстве…';
      const timeout=new Promise((_,no)=>{st.timer=setTimeout(()=>no(Error('OCR_TIMEOUT')),65000)});
      const recognize=async()=>{
        const worker=await engine();
        if(!valid(st)||st.finished){worker.terminate();throw Error('Смена страницы')}
        st.worker=worker;
        const {data}=await worker.recognize(image,{}, {text:true,blocks:true});
        const lines=(data.blocks||[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines));
        const hits=lines.map(l=>({...extract(l.text),score:Math.min(l.confidence,...l.words.slice(-2).filter(v=>/\d/.test(v.text)).map(v=>v.confidence))})).filter(x=>x.value!==undefined);
        if(hits.length!==1)return;
        const hit=hits[0];
        st.reading=hit.value;
        st.confidence=Math.max(0,Math.min(100,Math.floor(hit.score||0)));
        if(hit.ours!==doc.balance||hit.value===0 && hit.ours===0)st.confidence=0;
      };
      await Promise.race([recognize(),timeout]);
      if(!valid(st))return;
      if(st.reading!==null&&st.confidence>=65){
        total.value=(Math.abs(st.reading)/100).toFixed(2).replace('.',',');
        direction.value=String(Math.sign(st.reading));
        note.textContent='Прочитано с фото или скана: '+money(st.reading)+'. Сверьте с оригиналом ниже.';
      }else note.textContent='Требуется проверка. Укажите конечное сальдо со стороны клиента вручную или выберите другую страницу.';
      st.ready=true;refresh();
    }catch{
      if(!valid(st))return;
      st.ready=true;note.textContent='Сумма не прочитана. Проверьте вложение и внесите сальдо вручную.';refresh();
    }finally{
      st.finished=true;clearTimeout(st.timer);st.worker?.terminate();pdf?.destroy();
    }
  }
  scan.onchange=()=>read(scan.files[0],1,0);
  sheet.onchange=()=>read(scan.files[0],+sheet.value,0);
  turn.onclick=()=>read(scan.files[0],session.page,(session.rotation+1)%4);
  total.oninput=()=>{if(minor(total.value)===0)direction.value='0';refresh()};
  direction.onchange=refresh;
  send.disabled=true;
  form.closest('dialog').addEventListener('close',()=>{active.delete(form);session?.worker?.terminate()},{once:true});
}
w.crmActScan={fields,mount,payload,money,extract};
})(window);
