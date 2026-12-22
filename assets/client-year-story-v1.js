/* Customer year in review: scoped facts from 1C/CRM, rendered and exported locally. */
(function(root){
  'use strict';
  const W=720,H=1280,SECONDS=4;
  const MONTHS=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
  const SHORT=['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'];
  const num=n=>Number.isFinite(Number(n))?Number(n):0;
  const fmt=n=>num(n).toLocaleString('ru-RU',{maximumFractionDigits:2});
  const date=d=>/^\d{4}-\d{2}-\d{2}/.test(d||'')?d.slice(8,10)+'.'+d.slice(5,7)+'.'+d.slice(0,4):'—';
  const label=s=>String(s||'').trim();
  const friendly=s=>{const t=label(s);return t===t.toUpperCase()?t.charAt(0)+t.slice(1).toLowerCase():t;};
  const list=a=>Array.isArray(a)?a:[];
  const sum=(a,k)=>a.reduce((n,x)=>n+num(x[k]),0);
  function proposals(data){
    const groups=list(data.sales?.categories).filter(x=>x.name!=='Группа не указана'&&num(x.qty)>0);
    const top=groups[0];
    const product=list(data.sales?.products)[0];
    const peak=list(data.sales?.months).filter(x=>x.available&&num(x.qty)>0).sort((a,b)=>num(b.qty)-num(a.qty))[0];
    return [top?`Обсудить развитие группы «${friendly(top.name)}».`:'Обсудить актуальные потребности и ассортимент вашего магазина.',
      product?.product?`Рассмотреть пополнение запасов и дополнения к товару «${product.product}».`:'Подобрать востребованные товары с менеджером.',
      peak?`Заранее согласовать поставки к активному сезону (пик закупок — ${MONTHS[Number(peak.month.slice(5,7))-1].toLowerCase()}).`:'Согласовать календарь поставок и совместных акций.'];
  }
  function shares(rows,limit){
    const positive=list(rows).filter(x=>num(x.qty)>0).sort((a,b)=>num(b.qty)-num(a.qty));
    const total=sum(positive,'qty');
    if(!total)return [];
    const head=positive.slice(0,limit),tail=positive.slice(limit);
    if(tail.length)head.push({name:'Остальные',qty:sum(tail,'qty')});
    return head.map(x=>({name:friendly(x.name),value:num(x.qty)/total}));
  }
  function buildSlides(data,options={}){
    const s=data.sales||{},a=data.activity||{},year=data.year,next=year+1;
    const months=list(s.months),matched=months.filter(m=>m.comparable),purchased=months.filter(m=>m.available&&num(m.qty)>0);
    const foot=`Закупки у Ресанта · по ${date(data.through)}`;
    const partial=data.partial_scope||num(s.ambiguous_rows)>0||num(s.available_months)<months.filter(x=>x.month<=data.through).length;
    const disclosure=partial?'По подтверждённым доступным данным.':'';
    const fact=(title,body)=>({title,body});
    const slides=[{kind:'cover',theme:'navy',eyebrow:'ВАШ ГОД С РЕСАНТА',title:String(year),subtitle:data.name,
      text:'Спасибо за доверие и совместную работу!',foot:'Итоги нашего сотрудничества'}];
    if(num(s.available_months)>0&&s.total_qty!=null){
      slides.push({kind:'metric',theme:'navy',eyebrow:'ГОД В ЦИФРАХ',title:'Вместе больше возможностей',value:fmt(s.total_qty),unit:'ед. товара с учётом возвратов',
        facts:[fact(fmt(s.purchase_months)+' мес.','с закупками'),fact(fmt(s.known_sku)+' SKU','с известными артикулами'),...(options.money?[fact(fmt(s.total_revenue)+' BYN','сумма закупок')]:[])],note:disclosure,foot});
      if(matched.length){
        const field=options.money?'revenue':'qty',previous=sum(matched,'prior_'+field),current=sum(matched,field);
        if(previous>0||current>0){
          const compared=matched.map(m=>SHORT[Number(m.month.slice(5,7))-1]);
          const contiguous=matched.every((m,i)=>Number(m.month.slice(5,7))===i+1);
          const period=contiguous?(matched.length===1?'Январь':`Январь – ${MONTHS[matched.length-1].toLowerCase()}`):compared.join(', ');
          const delta=previous>0?Math.round((current/previous-1)*100):null;
          slides.push({kind:'comparison',theme:'red',eyebrow:'ДИНАМИКА ЗАКУПОК',title:period,value:delta===null?'':`${delta>0?'+':''}${delta}%`,
            unit:options.money?'BYN, с учётом возвратов':'ед. товара, с учётом возвратов',compare:[{name:String(year-1),qty:previous},{name:String(year),qty:current}],note:'Сравнение одинаковых завершённых месяцев.',foot});
        }
      }
      if(purchased.length){
        const best=[...purchased].sort((a,b)=>num(b.qty)-num(a.qty))[0];
        slides.push({kind:'months',theme:'navy',eyebrow:'ПИК ГОДА',title:MONTHS[Number(best.month.slice(5,7))-1],value:fmt(best.qty),unit:'ед. товара за месяц',months,foot,note:'Объёмы по месяцам · с учётом возвратов'});
      }
      const categories=shares(s.categories,4);
      if(categories.length)slides.push({kind:'shares',theme:'light',eyebrow:'ВАШ АССОРТИМЕНТ',title:'Товарные группы года',rows:categories,
        note:'Доля по количеству отгруженного товара до возвратов.',foot});
      const brands=shares(s.brands,4),favorite=brands.find(b=>b.name!=='Бренд не определён'&&b.name!=='Остальные');
      if(favorite)slides.push({kind:'shares',theme:'light',eyebrow:'БРЕНДЫ ГОДА',title:favorite.name,rows:brands,
        note:'Доли по количеству отгруженных единиц. Неопределённые бренды учтены отдельно.',foot});
      const products=list(s.products).filter(x=>x.product&&num(x.qty)>0).slice(0,3);
      if(products.length)slides.push({kind:'products',theme:'light',eyebrow:'ХИТЫ ГОДА',title:'Ваши популярные товары',products,
        note:'Рейтинг по количеству закупленных единиц с учётом возвратов.',foot});
      if(s.new_known_sku!=null&&num(s.new_known_sku)>0){
        slides.push({kind:'metric',theme:'light',eyebrow:'РАЗВИВАЕМ АССОРТИМЕНТ',title:'Новые позиции в истории закупок',value:fmt(s.new_known_sku),unit:`артикулов в ${year}, которых нет в данных ${year-1}`,
          facts:[fact(fmt(s.known_sku),'SKU в '+year)],note:num(s.prior_sku_without_code)>0?'Сравниваем только известные артикулы в выгрузках 1С.':'Сравнение по артикулам 1С за предыдущий год.',foot});
      }
    }
    if(num(a.visits)>0||num(a.promotions)>0){
      const facts=[];
      if(num(a.visits)>0)facts.push(fact(fmt(a.visits),'встреч по отчётам CRM'));
      if(num(a.visited_points)>0)facts.push(fact(fmt(a.visited_points),'ТТ с подтверждённой привязкой визита'));
      if(num(a.promotions)>0)facts.push(fact(fmt(a.promotions),'завершённых совместных акций'));
      slides.push({kind:'activity',theme:'navy',eyebrow:'СОВМЕСТНАЯ РАБОТА',title:'Ваш менеджер рядом',facts,
        note:a.visits_from?'Встречи по данным CRM с '+date(a.visits_from)+'.':'По подтверждённой истории CRM.',foot:'Спасибо за партнёрство'});
    }
    const proposal=list(options.plan).map(label).filter(Boolean).slice(0,3);
    if(proposal.length)slides.push({kind:'plan',theme:'light',eyebrow:'ВОЗМОЖНОСТИ '+next,title:'Вместе планируем новый год',items:proposal,note:'Предложения для обсуждения с менеджером.',foot:'Ваши планы на '+next+' год'});
    slides.push({kind:'wish',theme:'red',eyebrow:'С НАСТУПАЮЩИМ НОВЫМ ГОДОМ!',title:String(next),text:label(options.greeting)||'Желаем вам новых возможностей, роста продаж и процветания! Спасибо за доверие и партнёрство.',signature:label(options.signature)||'Команда Ресанта',photo:options.photo||null,foot:'До встречи в новом году!'});
    return slides;
  }

  const palettes={navy:{bg:'#102b50',ink:'#ffffff',accent:'#ff6975',secondary:'#c9ddf5',track:'#345475',bar:'#84bdff'},light:{bg:'#edf4fb',ink:'#17375b',accent:'#be273d',secondary:'#365a7d',track:'#d3e2f1',bar:'#2167a6'},red:{bg:'#9d1f38',ink:'#ffffff',accent:'#ffd9b2',secondary:'#ffe2e6',track:'#c04a5b',bar:'#fff0df'}};
  const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
  function write(ctx,text,x,y,{size=32,color='#fff',weight=500,max=600,line=1.28,lines=4}={}){
    ctx.font=`${weight} ${size}px Arial, sans-serif`;ctx.fillStyle=color;ctx.textBaseline='top';
    const words=String(text??'').split(/\s+/).filter(Boolean),out=[];let current='';
    for(const word of words){
      const attempt=current?current+' '+word:word;
      if(ctx.measureText(attempt).width<=max){current=attempt;continue;}
      if(current){out.push(current);current='';}
      let part='';for(const char of word){if(part&&ctx.measureText(part+char).width>max){out.push(part);part='';}part+=char;}current=part;
    }
    if(current)out.push(current);
    if(out.length>lines){out.length=lines;let tail=out[lines-1];while(tail&&ctx.measureText(tail+'…').width>max)tail=tail.slice(0,-1);out[lines-1]=tail+'…';}
    out.forEach((v,i)=>ctx.fillText(v,x,y+i*size*line));return y+out.length*size*line;
  }
  function rect(ctx,x,y,w,h,r,color){ctx.fillStyle=color;ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fill();}
  function visualNumber(ctx,v,x,y,palette,maxSize=136){
    const size=String(v).length>8?Math.min(maxSize,76):String(v).length>6?Math.min(maxSize,98):maxSize;
    return write(ctx,v,x,y,{size,color:palette.accent,weight:900,lines:1});
  }
  function draw(canvas,slide,position,total,progress=1){
    const ctx=canvas.getContext('2d');const p=palettes[slide.theme]||palettes.navy;
    const fraction=clamp(progress,0,1);const ease=1-Math.pow(1-fraction,3);
    ctx.clearRect(0,0,W,H);ctx.fillStyle=p.bg;ctx.fillRect(0,0,W,H);
    ctx.strokeStyle=p.track;ctx.lineWidth=2;[220,292,364].forEach(r=>{ctx.beginPath();ctx.arc(670,1180,r,0,Math.PI*2);ctx.stroke();});
    for(let i=0;i<total;i++)rect(ctx,48+i*624/total,42,624/total-5,5,2,i<=position?p.ink:p.track);
    write(ctx,'РЕСАНТА',48,76,{size:35,weight:900,color:p.ink,lines:1});
    write(ctx,'ВМЕСТЕ',540,85,{size:22,weight:700,color:p.secondary,max:140,lines:1});
    ctx.save();ctx.globalAlpha=fraction<1?Math.max(.15,ease):1;ctx.translate(0,(1-ease)*22);
    const eyebrowY=180;write(ctx,slide.eyebrow,48,eyebrowY,{size:23,weight:700,color:p.secondary,lines:2});
    let y=255;
    const titleSize=slide.kind==='cover'||slide.kind==='wish'?142:slide.kind==='shares'?57:49;
    y=write(ctx,slide.title,48,y,{size:titleSize,weight:900,color:slide.kind==='cover'||slide.kind==='wish'?p.accent:p.ink,lines:3,line:1.04})+22;
    if(slide.kind==='cover'){
      y=write(ctx,slide.subtitle,48,y+25,{size:53,weight:850,color:p.ink,lines:5,line:1.12})+40;
      write(ctx,slide.text,48,y,{size:38,color:p.secondary,lines:5});
      ctx.fillStyle=p.accent;ctx.font='90px Arial';ctx.fillText('✳',50,1012);
    }else if(slide.kind==='metric'){
      y=visualNumber(ctx,slide.value,48,y+6,p)+4;
      y=write(ctx,slide.unit,48,y,{size:31,weight:600,color:p.ink,lines:3})+26;
      const facts=slide.facts||[];
      facts.forEach((f,i)=>{const x=48+(i%2)*320,fy=y+Math.floor(i/2)*126;const bottom=write(ctx,f.title,x,fy,{size:38,weight:850,color:p.ink,max:300,lines:2,line:1.04});write(ctx,f.body,x,bottom+4,{size:23,color:p.secondary,max:300,lines:2,line:1.1});});
    }else if(slide.kind==='comparison'){
      if(slide.value)y=visualNumber(ctx,slide.value,48,y,p,126)+16;
      y=write(ctx,slide.unit,48,y,{size:28,color:p.secondary,lines:2})+54;
      const max=Math.max(1,...slide.compare.map(x=>Math.abs(x.qty)));
      for(const item of slide.compare){y=write(ctx,`${item.name} · ${fmt(item.qty)}`,48,y,{size:35,weight:750,color:p.ink,lines:1})+10;rect(ctx,48,y,624,32,8,p.track);rect(ctx,48,y,Math.max(1,624*Math.abs(item.qty)/max*ease),32,8,item.qty<0?'#ff8b8b':p.bar);y+=100;}
    }else if(slide.kind==='months'){
      y=visualNumber(ctx,slide.value,48,y,p,120)+5;y=write(ctx,slide.unit,48,y,{size:30,color:p.secondary,lines:2})+35;
      const max=Math.max(1,...slide.months.map(m=>Math.abs(num(m.qty)))),chartH=280,barW=39,gap=13,baseline=y+chartH;
      slide.months.forEach((m,i)=>{const x=48+i*(barW+gap),v=num(m.qty),bh=Math.max(2,Math.abs(v)/max*chartH*ease);
        rect(ctx,x,baseline-bh,barW,bh,4,m.available?(v<0?'#ff7885':v===max?p.accent:p.bar):p.track);
        write(ctx,SHORT[i],x-2,baseline+14,{size:16,weight:650,color:p.secondary,max:47,lines:1});
      });
    }else if(slide.kind==='shares'){
      for(const row of slide.rows){y=write(ctx,`${row.name} · ${Math.round(row.value*100)}%`,48,y,{size:32,weight:700,color:p.ink,lines:2})+11;rect(ctx,48,y,624,22,6,p.track);rect(ctx,48,y,Math.max(1,624*row.value*ease),22,6,p.bar);y+=55;}
    }else if(slide.kind==='products'){
      slide.products.forEach((product,i)=>{y=write(ctx,`${i+1}. ${product.product}`,48,y,{size:34,weight:750,color:p.ink,lines:3,line:1.1})+5;y=write(ctx,`${fmt(product.qty)} шт.`,48,y,{size:43,weight:850,color:p.accent,lines:1})+24;});
    }else if(slide.kind==='activity'){
      for(const f of slide.facts){y=visualNumber(ctx,f.title,48,y,p,106)+3;y=write(ctx,f.body,48,y,{size:32,color:p.ink,lines:2})+38;}
    }else if(slide.kind==='plan'){
      slide.items.forEach((item,i)=>{rect(ctx,48,y,6,104,3,p.accent);y=write(ctx,`${i+1}. ${item}`,73,y,{size:31,weight:650,color:p.ink,max:597,lines:4,line:1.2})+36;});
    }else if(slide.kind==='wish'){
      y=write(ctx,slide.text,48,y+10,{size:39,weight:700,color:p.ink,lines:7,line:1.2})+34;
      if(slide.photo){const img=slide.photo;const side=145;const scale=Math.max(side/img.width,side/img.height);ctx.save();ctx.beginPath();ctx.arc(48+side/2,y+side/2,side/2,0,Math.PI*2);ctx.clip();ctx.drawImage(img,48+(side-img.width*scale)/2,y+(side-img.height*scale)/2,img.width*scale,img.height*scale);ctx.restore();y+=side+24;}
      write(ctx,slide.signature,48,y,{size:30,weight:600,color:p.secondary,lines:3});
    }
    ctx.restore();
    if(slide.note)write(ctx,slide.note,48,1093,{size:22,color:p.secondary,lines:3,line:1.15});
    ctx.fillStyle=p.track;ctx.fillRect(48,1186,624,2);write(ctx,slide.foot,48,1204,{size:20,weight:600,color:p.secondary,lines:2,line:1.1});
    return canvas;
  }
  function canvas(){const c=document.createElement('canvas');c.width=W;c.height=H;return c;}
  function asBlob(c,type='image/png'){return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('Не удалось сформировать изображение')),type));}
  const base=typeof document!=='undefined'&&document.currentScript?.src?new URL('.',document.currentScript.src).href:'';
  const scripts=new Map();
  function localScript(name){
    if(!scripts.has(name))scripts.set(name,new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src=new URL('vendor/'+name,base).href;
      script.onload=resolve;script.onerror=()=>{scripts.delete(name);script.remove();reject(Error('Не удалось загрузить модуль экспорта. Проверьте соединение.'));};document.head.append(script);
    }));return scripts.get(name);
  }
  async function powerpoint(slides,check=()=>{},progress=()=>{}){
    await localScript('pptxgenjs-4.0.1.bundle.js');check();
    const ppt=new root.PptxGenJS();ppt.defineLayout({name:'STORY',width:7.5,height:13.333333});ppt.layout='STORY';
    ppt.author='Ресанта';ppt.subject='Персональные итоги года';ppt.title='Ваш год с Ресанта';
    const c=canvas();
    for(let i=0;i<slides.length;i++){check();draw(c,slides[i],i,slides.length);const slide=ppt.addSlide();slide.addImage({data:c.toDataURL('image/png'),x:0,y:0,w:7.5,h:13.333333});progress((i+1)/slides.length*.65);await new Promise(r=>setTimeout(r,0));}
    const raw=await ppt.write({outputType:'arraybuffer'});check();
    // PptxGenJS emits a normal slide package. Add a native PowerPoint fade and timed advance.
    const zip=await root.JSZip.loadAsync(raw);
    for(let i=1;i<=slides.length;i++){
      const name=`ppt/slides/slide${i}.xml`,xml=await zip.file(name).async('string');
      const advance=i<slides.length?` advTm="${SECONDS*1000}"`:'';
      const transition=`<p:transition spd="med" advClick="1"${advance}><p:fade/></p:transition>`;
      if(!xml.includes('</p:sld>'))throw Error('Не удалось добавить переход PowerPoint');
      zip.file(name,xml.replace('</p:sld>',transition+'</p:sld>'));
    }
    const file=await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation'});check();progress(1);return {blob:file,extension:'pptx'};
  }
  async function encodedMp4(slides,check,progress){
    if(!root.VideoEncoder||!root.VideoFrame)return null;
    const config={codec:'avc1.42001f',width:W,height:H,bitrate:2500000,framerate:24,avc:{format:'avc'}};
    let support;
    try{support=await root.VideoEncoder.isConfigSupported(config);}catch(_){return null;}
    if(!support.supported)return null;
    await localScript('mp4-muxer-5.2.2.js');check();
    const {Muxer,ArrayBufferTarget}=root.Mp4Muxer;
    const target=new ArrayBufferTarget();const muxer=new Muxer({target,video:{codec:'avc',width:W,height:H},fastStart:'in-memory'});
    const c=canvas();let failure=null;
    const encoder=new root.VideoEncoder({output:(chunk,meta)=>{try{muxer.addVideoChunk(chunk,meta);}catch(e){failure=e;}},error:e=>{failure=e;}});
    try{
      encoder.configure(support.config);const rate=24,framesPerSlide=SECONDS*rate,total=slides.length*framesPerSlide;
      for(let f=0;f<total;f++){
        check();if(failure)throw failure;
        while(encoder.encodeQueueSize>8){await new Promise(r=>setTimeout(r,12));check();if(failure)throw failure;}
        const index=Math.floor(f/framesPerSlide),inSlide=f%framesPerSlide;
        draw(c,slides[index],index,slides.length,Math.min(1,inSlide/18));
        const frame=new root.VideoFrame(c,{timestamp:Math.round(f*1e6/rate),duration:Math.round((f+1)*1e6/rate)-Math.round(f*1e6/rate)});
        try{encoder.encode(frame,{keyFrame:inSlide===0});}finally{frame.close();}
        if(f%12===0){progress(f/total);await new Promise(r=>setTimeout(r,0));}
      }
      await encoder.flush();check();if(failure)throw failure;muxer.finalize();progress(1);
      return {blob:new Blob([target.buffer],{type:'video/mp4'}),extension:'mp4'};
    }finally{if(encoder.state!=='closed')encoder.close();}
  }
  // Some browser builds only record VP9 in an MP4 container. Software AVC keeps
  // the file playable in common messengers, without sending frames to a server.
  async function softwareMp4(slides,check,progress){
    if(!root.WebAssembly)return null;
    await localScript('h264-mp4-encoder-1.0.12.js');check();
    const encoder=await root.HME.createH264MP4Encoder();
    const original=canvas(),scaled=canvas();scaled.width=540;scaled.height=960;
    const context=scaled.getContext('2d',{willReadFrequently:true});
    const rate=15,framesPerSlide=SECONDS*rate,total=slides.length*framesPerSlide;
    try{
      check();encoder.width=scaled.width;encoder.height=scaled.height;encoder.frameRate=rate;
      encoder.speed=8;encoder.kbps=1200;encoder.groupOfPictures=framesPerSlide;encoder.initialize();
      for(let f=0;f<total;f++){
        check();const index=Math.floor(f/framesPerSlide),inSlide=f%framesPerSlide;
        draw(original,slides[index],index,slides.length,Math.min(1,inSlide/11));
        context.drawImage(original,0,0,scaled.width,scaled.height);
        encoder.addFrameRgba(context.getImageData(0,0,scaled.width,scaled.height).data);
        if(f%4===0){progress(f/total);await new Promise(r=>setTimeout(r,0));}
      }
      check();encoder.finalize();const bytes=encoder.FS.readFile(encoder.outputFilename);const blob=new Blob([bytes],{type:'video/mp4'});
      if(!blob.size)throw Error('Кодировщик вернул пустой файл');progress(1);return {blob,extension:'mp4'};
    }finally{encoder.delete();}
  }
  async function recordedVideo(slides,check,progress){
    if(!root.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)throw Error('В этом браузере видео недоступно. Скачайте анимированный PowerPoint.');
    const mime=['video/mp4;codecs=avc1.42001f','video/mp4','video/webm;codecs=vp8','video/webm'].find(t=>root.MediaRecorder.isTypeSupported(t));
    if(!mime)throw Error('Браузер не поддерживает видеовыгрузку. Доступен PowerPoint.');
    const c=canvas();draw(c,slides[0],0,slides.length,0);const stream=c.captureStream(24),chunks=[];
    let recorder;
    try{recorder=new root.MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:2300000});
      await new Promise((resolve,reject)=>{
        let raf,started=performance.now(),done=false;
        const stop=err=>{if(done)return;done=true;cancelAnimationFrame(raf);if(recorder.state!=='inactive')recorder.stop();if(err)reject(err);};
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onerror=e=>stop(e.error||Error('Не удалось записать видео'));
        recorder.onstop=()=>resolve();
        function tick(now){try{check();if(document.hidden)throw Error('Вернитесь в CRM и повторите выгрузку видео.');const elapsed=Math.max(0,(now-started)/1000),total=slides.length*SECONDS;if(elapsed>=total){stop();return;}
          const i=Math.floor(elapsed/SECONDS);draw(c,slides[i],i,slides.length,Math.min(1,(elapsed%SECONDS)/.75));progress(elapsed/total);raf=requestAnimationFrame(tick);
        }catch(e){stop(e);}}
        recorder.start(800);raf=requestAnimationFrame(tick);
      });
      check();const type=recorder.mimeType||mime,extension=type.includes('mp4')?'mp4':'webm';const blob=new Blob(chunks,{type});if(!blob.size)throw Error('Записанное видео пустое');return {blob,extension};
    }finally{if(recorder&&recorder.state!=='inactive')recorder.stop();stream.getTracks().forEach(t=>t.stop());}
  }
  async function video(slides,check,progress){
    try{const mp4=await encodedMp4(slides,check,progress);if(mp4)return mp4;}catch(e){check();console.info('MP4 encoder unavailable; using local recorder',e?.name);}
    try{const mp4=await softwareMp4(slides,check,progress);if(mp4)return mp4;}catch(e){check();console.info('Software AVC unavailable; using local recorder',e?.name);}
    return recordedVideo(slides,check,progress);
  }
  const api={buildSlides,proposals,draw,powerpoint,video,SECONDS};
  if(typeof module!=='undefined'&&module.exports){module.exports=api;return;}
  if(!root.document)return;
  let active=null;
  const identity=()=>{try{return `${currentUser?.id||''}|${currentProfile?.id||''}|${currentProfile?.role||''}|${currentProfile?.access_scope||'standard'}`;}catch(_){return '';}};
  const authorized=()=>{try{return !!currentUser?.id&&currentUser.id===currentProfile?.id&&['boss','manager'].includes(currentProfile.role)&&(currentProfile.access_scope||'standard')==='standard';}catch(_){return false;}};
  const alive=s=>active===s&&authorized()&&s.identity===identity();
  function check(s){if(!alive(s)||s.cancelled)throw Error('Выгрузка отменена');}
  const el=(tag,cls,text)=>{const a=document.createElement(tag);if(cls)a.className=cls;if(text!==undefined)a.textContent=text;return a;};
  function button(text,cls,action){const b=el('button',cls,text);b.type='button';b.addEventListener('click',action);return b;}
  function close(){const s=active;if(!s)return;active=null;s.cancelled=true;clearInterval(s.authTimer);cancelAnimationFrame(s.animation);if(s.fileUrl)URL.revokeObjectURL(s.fileUrl);s.dialog.close();s.dialog.remove();}
  function clearFile(s){if(s.fileUrl)URL.revokeObjectURL(s.fileUrl);s.fileUrl=null;s.file=null;s.download.hidden=true;s.share.hidden=true;}
  function stop(s){cancelAnimationFrame(s.animation);s.animation=0;s.play.textContent='▶ Смотреть';}
  function repaint(s,animated=true){
    if(!alive(s)){close();return;}
    s.index=clamp(s.index,0,s.slides.length-1);s.indexLabel.textContent=`${s.index+1} / ${s.slides.length}`;
    s.prev.disabled=s.index===0;s.next.disabled=s.index===s.slides.length-1;
    for(const [i,b] of [...s.chapters.children].entries())b.setAttribute('aria-pressed',String(i===s.index));
    if(!animated){draw(s.canvas,s.slides[s.index],s.index,s.slides.length);return;}
    const started=performance.now();
    function frame(now){if(!alive(s))return;const p=Math.min(1,(now-started)/620);draw(s.canvas,s.slides[s.index],s.index,s.slides.length,p);if(p<1)s.animation=requestAnimationFrame(frame);else s.animation=0;}
    cancelAnimationFrame(s.animation);s.animation=requestAnimationFrame(frame);
  }
  function navigate(s,index){stop(s);s.index=index;repaint(s);}
  function autoplay(s){
    if(s.animation&&s.play.textContent.includes('Пауза')){stop(s);return;}
    stop(s);if(s.index===s.slides.length-1)s.index=0;
    s.play.textContent='Ⅱ Пауза';let started=performance.now();
    function tick(now){if(!alive(s))return;const delta=(now-started)/1000;if(delta>=SECONDS){s.index++;if(s.index>=s.slides.length){s.index=s.slides.length-1;stop(s);repaint(s,false);return;}started=now;}
      s.indexLabel.textContent=`${s.index+1} / ${s.slides.length}`;s.prev.disabled=s.index===0;s.next.disabled=s.index===s.slides.length-1;
      for(const [i,b] of [...s.chapters.children].entries())b.setAttribute('aria-pressed',String(i===s.index));
      draw(s.canvas,s.slides[s.index],s.index,s.slides.length,Math.min(1,(now-started)/620));s.animation=requestAnimationFrame(tick);
    }s.animation=requestAnimationFrame(tick);
  }
  function build(s,kind){
    stop(s);clearFile(s);const last=s.slides[s.index]?.kind;
    s.slides=buildSlides(s.data,{money:s.money.checked,plan:s.plan.map(x=>x.value),greeting:s.greeting.value,signature:s.signature.value,photo:s.photo});
    s.chapters.replaceChildren(...s.slides.map((slide,i)=>button(`${i+1}. ${slide.eyebrow.toLocaleLowerCase('ru-RU')}`,'cyr-chapter',()=>{navigate(s,i);if(root.matchMedia('(max-width:700px)').matches)s.canvas.scrollIntoView({block:'center',behavior:'smooth'});})));
    s.index=Math.max(0,s.slides.findIndex(x=>x.kind===(kind||last)));repaint(s);
    s.status.textContent='';
  }
  function fileName(s,extension){return `Ресанта – ${s.data.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,' ').slice(0,100)} – ${s.data.year}.${extension}`;}
  async function generate(s,format){
    if(s.busy||!alive(s))return;stop(s);clearFile(s);s.busy=true;s.exportButtons.forEach(b=>b.disabled=true);s.controls.forEach(c=>c.disabled=true);s.status.textContent='Формируем файл на устройстве…';
    const slides=s.slides.slice();
    const update=p=>{if(alive(s))s.status.textContent=`Формируем ${format==='pptx'?'PowerPoint':'видео'} · ${Math.round(p*100)}%`;};
    try{const out=await (format==='pptx'?powerpoint:video)(slides,()=>check(s),update);check(s);
      if(!out.blob.size)throw Error('Получен пустой файл');s.file=new File([out.blob],fileName(s,out.extension),{type:out.blob.type});s.fileUrl=URL.createObjectURL(s.file);s.download.href=s.fileUrl;s.download.download=s.file.name;s.download.textContent=`Скачать ${out.extension.toUpperCase()}`;s.download.hidden=false;
      s.share.hidden=!(navigator.share&&navigator.canShare?.({files:[s.file]}));
      s.status.textContent=out.extension==='webm'?'Готово. Этот браузер записывает WEBM. Можно отправить файл или скачать PowerPoint.':'Готово. Скачайте файл или отправьте через меню «Поделиться».';
      if(root.Capacitor?.isNativePlatform?.()&&!navigator.canShare?.({files:[s.file]}))s.status.textContent+=' Если в приложении Android скачивание недоступно, откройте CRM в Chrome и выгрузите там.';
      s.download.scrollIntoView({block:'nearest'});
    }catch(error){if(alive(s))s.status.textContent='Не удалось сформировать файл: '+String(error.message||error).slice(0,180);}
    finally{if(alive(s)){s.busy=false;s.exportButtons.forEach(b=>b.disabled=false);s.controls.forEach(c=>c.disabled=false);}}
  }
  function field(parent,title,tag,value,limit){const label=el('label','cyr-field');label.append(el('span','',title));const input=el(tag);input.value=value;input.maxLength=limit;if(tag==='textarea')input.rows=2;label.append(input);parent.append(label);return input;}
  function show(s){
    const data=s.data,sales=data.sales||{};s.body.replaceChildren();s.dialog.querySelector('h2').textContent=`Итоги ${data.year} года · ${data.name}`;
    const controls=el('section','cyr-controls'),preview=el('section','cyr-preview');s.body.append(controls,preview);
    controls.append(el('div','cyr-kicker','ДАННЫЕ 1С И CRM'),el('p','cyr-source',num(sales.available_months)>0?`Закупки по ${date(data.through)} · доступных месяцев: ${sales.available_months??0} из 12`:'Доступной истории закупок за год пока нет'));
    if(data.partial_scope||num(sales.ambiguous_rows)>0){controls.append(el('p','cyr-warning','В историю включены только подтверждённые доступные данные. Есть неполная привязка или ограничение доступа; проверьте перед отправкой.'));}
    if(!num(sales.available_months)||sales.total_qty==null)controls.append(el('p','cyr-warning','Подтверждённых закупок за выбранный год нет в доступной истории. Можно подготовить персональное поздравление.'));
    const money=el('label','cyr-check'),checkInput=el('input');checkInput.type='checkbox';money.append(checkInput,document.createTextNode(' Показывать суммы закупок в BYN'));controls.append(money);s.money=checkInput;
    s.signature=field(controls,'Подпись','input',(data.manager?`${data.manager} · `:'')+'команда Ресанта',100);
    s.greeting=field(controls,'Поздравление','textarea','Желаем вам новых возможностей, роста продаж и процветания! Спасибо за доверие и партнёрство.',210);
    const photo=el('label','cyr-field');photo.append(el('span','','Фото менеджера (по желанию)'));
    const fileInput=el('input');fileInput.type='file';fileInput.accept='image/png,image/jpeg,image/webp';photo.append(fileInput);controls.append(photo);
    controls.append(el('h3','','Возможности на '+(data.year+1)+' год'),el('p','cyr-source','Предложения по истории закупок. Менеджер подтверждает или редактирует их перед отправкой. Пустое поле скрывает предложение.'));
    s.plan=proposals(data).map((text,i)=>field(controls,`Предложение ${i+1}`,'textarea',text,220));
    s.chapters=el('div','cyr-chapters');controls.append(el('h3','','Слайды'),s.chapters);
    const top=el('div','cyr-top');top.append(el('strong','','Предпросмотр для клиента'));s.indexLabel=el('span');top.append(s.indexLabel);preview.append(top);
    s.canvas=canvas();s.canvas.className='cyr-canvas';s.canvas.setAttribute('role','img');s.canvas.setAttribute('aria-label','Персональная история года клиента');preview.append(s.canvas);
    const nav=el('div','cyr-nav');s.prev=button('← Назад','cyr-secondary',()=>navigate(s,s.index-1));s.play=button('▶ Смотреть','cyr-primary',()=>autoplay(s));s.next=button('Далее →','cyr-secondary',()=>navigate(s,s.index+1));nav.append(s.prev,s.play,s.next);preview.append(nav);
    const exports=el('div','cyr-exports');s.exportButtons=[button('Подготовить PowerPoint','cyr-primary',()=>generate(s,'pptx')),button('Подготовить видео','cyr-secondary',()=>generate(s,'mp4'))];exports.append(...s.exportButtons);preview.append(exports);
    s.status=el('p','cyr-status');s.status.setAttribute('role','status');preview.append(s.status);
    const actions=el('div','cyr-exports');s.download=el('a','cyr-primary','Скачать');s.download.hidden=true;s.download.addEventListener('click',e=>{if(!alive(s)||!s.file)e.preventDefault();});
    s.share=button('Поделиться','cyr-secondary',async()=>{if(!alive(s)||!s.file)return;try{await navigator.share({files:[s.file],title:'Итоги '+data.year+' года с Ресанта'});}catch(e){if(e.name!=='AbortError'&&alive(s))s.status.textContent='Отправка недоступна. Скачайте файл и прикрепите в мессенджере.';}});s.share.hidden=true;actions.append(s.download,s.share);preview.append(actions);
    s.controls=[s.money,s.signature,s.greeting,fileInput,...s.plan];s.slides=[];s.index=0;
    s.money.addEventListener('change',()=>build(s,'metric'));s.signature.addEventListener('input',()=>build(s,'wish'));s.greeting.addEventListener('input',()=>build(s,'wish'));
    s.plan.forEach(x=>x.addEventListener('input',()=>build(s,'plan')));
    fileInput.addEventListener('change',async()=>{const file=fileInput.files?.[0];if(!file){s.photo=null;build(s,'wish');return;}if(file.size>8*1024*1024){fileInput.value='';s.status.textContent='Выберите фото до 8 МБ.';return;}
      const url=URL.createObjectURL(file);try{const image=new Image();image.src=url;await image.decode();if(alive(s)&&fileInput.files?.[0]===file){s.photo=image;build(s,'wish');}}catch(_){if(alive(s))s.status.textContent='Не удалось открыть фото.';}finally{URL.revokeObjectURL(url);}});
    build(s,'cover');
  }
  async function open(id){
    if(!authorized())return;close();const dialog=el('dialog','cyr-dialog'),head=el('header','cyr-header');head.append(el('h2','','Итоги года'),button('Закрыть','cyr-secondary',close));const body=el('div','cyr-body');body.append(el('p','cyr-status','Собираем подтверждённые данные клиента…'));dialog.append(head,body);document.body.append(dialog);
    const s={dialog,body,identity:identity(),cancelled:false,animation:0,authTimer:0,fileUrl:null};active=s;dialog.addEventListener('cancel',e=>{e.preventDefault();close();});dialog.showModal();s.authTimer=setInterval(()=>{if(!alive(s))close();},1000);
    try{
      let q=db.rpc('crm_client_year_story_v1',{p_client_id:id,p_year:2026});const controller=new AbortController();if(q.abortSignal)q=q.abortSignal(controller.signal);let timeout;
      const result=await Promise.race([q,new Promise((_,reject)=>{timeout=setTimeout(()=>{controller.abort();reject(Error('Время ожидания истекло'));},15000);})]).finally(()=>clearTimeout(timeout));
      if(!alive(s))return;if(result.error)throw result.error;if(result.data?.version!=='client.year.story.1'||result.data?.client_id!==id)throw Error('Неподтверждённый ответ сервера');s.data=result.data;show(s);
    }catch(e){if(alive(s)){body.replaceChildren(el('p','cyr-warning','Не удалось получить данные клиента. '+String(e.message||e).slice(0,150)),button('Повторить','cyr-primary',()=>open(id)));}}
  }
  document.addEventListener('click',e=>{const target=e.target.closest?.('[data-client-year-story]');if(target)void open(target.dataset.clientYearStory);});
  root.addEventListener('pagehide',close);
  document.addEventListener('visibilitychange',()=>{if(active&&!authorized())close();});
  root.RESANTA_CLIENT_YEAR_STORY_V1=Object.freeze({...api,open});
})(typeof window!=='undefined'?window:globalThis);
