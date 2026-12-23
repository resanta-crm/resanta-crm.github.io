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
  const friendly=s=>{const t=label(s),name=t===t.toUpperCase()?t.charAt(0)+t.slice(1).toLowerCase():t;return name.replace(/ресанта/giu,'Ресанта').replace(/латры/giu,'ЛАТРы');};
  const list=a=>Array.isArray(a)?a:[];
  const sum=(a,k)=>a.reduce((n,x)=>n+num(x[k]),0);
  const hasSales=data=>{const s=data.sales||{};return !data.partial_scope&&!s.legacy_mismatch&&!num(s.ambiguous_rows)&&(!s.quality_reason||s.quality_reason==='verified')&&num(s.available_months)>0&&num(s.total_qty)>0;};
  const hasRelationship=data=>hasSales(data)||num(data.activity?.visits)>0||num(data.activity?.promotions)>0;
  const defaultGreeting=data=>'Желаем вам новых возможностей, роста продаж и процветания! '+(hasRelationship(data)?'Спасибо за доверие и партнёрство.':'Пусть новый год принесёт успех и новые достижения!');
  function proposals(data){
    const groups=list(hasSales(data)?data.sales?.categories:[]).filter(x=>x.name!=='Группа не указана'&&num(x.qty)>0);
    const ideas=[
      [/садов|садовая/i,'Заранее сформировать весенний ассортимент и пополнять ходовые модели в сезон.'],
      [/ручной инструмент/i,'Расширить линейку востребованного ручного инструмента и регулярно пополнять полку.'],
      [/инструмент ресанта/i,'Пополнить ходовые модели Ресанта и согласовать демонстрацию новинок.'],
      [/насосы ресанта/i,'Расширить выбор насосов Ресанта по типам и подобрать сервисные комплекты.'],
      [/климат/i,'Подготовить сезонные поставки отопления, вентиляции и обогревателей.'],
      [/электроустанов|ламп/i,'Расширить выбор измерительных и электротехнических товаров по спросу покупателей.'],
      [/свароч/i,'Развивать ассортимент сварочного оборудования, масок и расходных материалов.'],
      [/расходн/i,'Поддерживать наличие расходников к наиболее востребованным моделям.'],
      [/стабилизатор|латр/i,'Подобрать ходовые мощности и согласовать их регулярное пополнение.'],
      [/электростанц/i,'Подобрать ассортимент генераторов с учётом сезонного спроса.'],
      [/насос/i,'Подготовить линейку насосов к сезону и обеспечить наличие ходовых моделей.'],
      [/инструмент/i,'Расширить выбор востребованных моделей и совместно проработать новые позиции.'],
      [/оборудован/i,'Согласовать новые позиции оборудования по запросам покупателей.']
    ];
    if(groups.length)return groups.map(g=>`${friendly(g.name)} — ${ideas.find(([re])=>re.test(g.name))?.[1]||'Уточнить спрос, согласовать новые позиции и регулярное пополнение.'}`);
    return ['Обсудить актуальные потребности и ассортимент вашего магазина.','Подобрать востребованные товары с менеджером.','Согласовать календарь поставок и совместных акций.'];
  }
  const unbranded=n=>/^(?:бренд не определён|без маркировки|товары без маркировки|бренд не указан)$/i.test(String(n||''));
  function shares(source,limit){
    const positive=list(source).filter(x=>num(x.qty)>0).sort((a,b)=>num(b.qty)-num(a.qty));
    const total=sum(positive,'qty');
    if(!total)return [];
    const head=positive.slice(0,limit),tail=positive.slice(limit);
    if(tail.length)head.push({name:'Остальные',qty:sum(tail,'qty')});
    const rows=head.map(x=>({name:friendly(x.name),value:num(x.qty)/total}));
    // Round at the same precision as the chart labels, with a total of 100%.
    const tenths=rows.map(row=>Math.floor(row.value*1000));
    const remainder=1000-tenths.reduce((n,x)=>n+x,0);
    const order=rows.map((row,i)=>({i,rest:row.value*1000-tenths[i]})).sort((a,b)=>b.rest-a.rest||a.i-b.i);
    for(const {i} of order.slice(0,remainder))tenths[i]++;
    return rows.map((row,i)=>({...row,percent:tenths[i]/10}));
  }
  function buildSlides(data,options={}){
    const s=data.sales||{},a=data.activity||{},year=data.year,next=year+1,verified=hasSales(data);
    const months=list(s.months),matched=months.filter(m=>m.comparable),purchased=months.filter(m=>m.available&&num(m.qty)>0);
    const foot=`Закупки у Ресанта · по ${date(data.through)}`;
    const partial=data.partial_scope||num(s.ambiguous_rows)>0||num(s.available_months)<months.filter(x=>x.month<=data.through).length;
    const disclosure=partial?'По подтверждённым доступным данным.':'';
    const fact=(title,body)=>({title,body});
    const slides=[{kind:'cover',theme:'navy',eyebrow:'ВАШ ГОД С РЕСАНТА',title:String(year),subtitle:data.name,
      text:hasRelationship(data)?'Спасибо за доверие и совместную работу!':'С наилучшими пожеланиями в новом году!',foot:verified?'Итоги нашего сотрудничества':'Новогоднее поздравление'}];
    if(verified){
      slides.push({kind:'metric',theme:'navy',eyebrow:'ГОД В ЦИФРАХ',title:'Вместе больше возможностей',value:fmt(s.total_qty),unit:'ед. товара с учётом возвратов',
        facts:[fact(fmt(s.purchase_months)+' мес.','с закупками'),fact(fmt(s.known_sku),'подтверждённых артикулов'),...(options.money&&num(s.total_revenue)>0?[fact(fmt(s.total_revenue)+' BYN','сумма закупок')]:[])],note:disclosure,foot});
      if(matched.length&&s.prior_verified!==false){
        const field=options.money&&num(s.total_revenue)>0?'revenue':'qty',previous=sum(matched,'prior_'+field),current=sum(matched,field);
        if(previous>0&&current>=0){
          const compared=matched.map(m=>SHORT[Number(m.month.slice(5,7))-1]);
          const contiguous=matched.every((m,i)=>Number(m.month.slice(5,7))===i+1);
          const period=contiguous?(matched.length===1?'Январь':`Январь – ${MONTHS[matched.length-1].toLowerCase()}`):compared.join(', ');
          const delta=previous>0?Math.round((current/previous-1)*100):null;
          slides.push({kind:'comparison',theme:'red',eyebrow:'ДИНАМИКА ЗАКУПОК',title:period,value:delta===null?'':`${delta>0?'+':''}${delta}%`,
            unit:field==='revenue'?'BYN, с учётом возвратов':'ед. товара, с учётом возвратов',compare:[{name:String(year-1),qty:previous},{name:String(year),qty:current}],note:'Сравнение одинаковых завершённых месяцев.',foot});
        }
      }
      if(purchased.length){
        const best=[...purchased].sort((a,b)=>num(b.qty)-num(a.qty))[0];
        slides.push({kind:'months',theme:'navy',eyebrow:'ПИК ГОДА',title:MONTHS[Number(best.month.slice(5,7))-1],value:fmt(best.qty),unit:'ед. товара за месяц',months,foot,note:'Объёмы по месяцам · с учётом возвратов'});
      }
      const categories=shares(s.categories,4);
      if(categories.length)slides.push({kind:'shares',theme:'light',eyebrow:'ВАШ АССОРТИМЕНТ',title:'Товарные группы года',rows:categories,
        note:'Доли по количеству отгруженного товара до возвратов.',foot});
      const brands=shares(s.brands,10).map(b=>unbranded(b.name)?{...b,name:'Бренд не указан'}:b).sort((a,b)=>Number(unbranded(a.name))-Number(unbranded(b.name))||b.value-a.value),favorite=brands.find(b=>!unbranded(b.name)&&b.name!=='Остальные');
      if(favorite)slides.push({kind:'shares',theme:'light',eyebrow:'БРЕНДЫ ГОДА',title:favorite.name,rows:brands,
        note:'Доли от всех отгруженных единиц. Для части товаров бренд не указан в данных о закупках.',foot});
      const products=list(s.products).filter(x=>x.product&&num(x.qty)>0).slice(0,3);
      if(products.length)slides.push({kind:'products',theme:'light',eyebrow:'ХИТЫ ГОДА',title:'Ваши лидеры закупок',products,
        note:'Рейтинг по количеству закупленных единиц с учётом возвратов.',foot});
      if(s.prior_verified!==false&&!num(s.prior_sku_without_code)&&s.new_known_sku!=null&&num(s.new_known_sku)>0){
        slides.push({kind:'metric',theme:'light',eyebrow:'РАЗВИВАЕМ АССОРТИМЕНТ',title:'Новые позиции в истории закупок',value:fmt(s.new_known_sku),unit:`артикулов в ${year}, которых нет в данных ${year-1}`,
          facts:[fact(fmt(s.known_sku),'артикулов в '+year)],note:'Сравнение подтверждённых артикулов в данных 1С за предыдущий год.',foot});
      }
    }
    if(num(a.visits)>0||num(a.promotions)>0){
      const facts=[];
      if(num(a.visits)>0)facts.push(fact(fmt(a.visits),'встреч с вашим менеджером'));
      if(num(a.visited_points)>0)facts.push(fact(fmt(a.visited_points),'торговые точки, где мы побывали'));
      if(num(a.promotions)>0)facts.push(fact(fmt(a.promotions),'завершённых совместных акций'));
      slides.push({kind:'activity',theme:'navy',eyebrow:'СОВМЕСТНАЯ РАБОТА',title:'Ваш менеджер рядом',facts,
        note:a.visits_from?'Учтены встречи с '+date(a.visits_from)+'.':'По истории нашего сотрудничества.',foot:'Спасибо за партнёрство'});
    }
    const proposal=list(options.plan).map(label).filter(Boolean);
    const groupFacts=Object.fromEntries(list(verified?s.categories:[]).filter(g=>g.name!=='Группа не указана'&&num(g.qty)>0).map(g=>[friendly(g.name),num(g.qty)]));
    const pageCount=Math.ceil(proposal.length/3);
    for(let i=0;i<pageCount;i++)slides.push({kind:'plan',theme:'light',eyebrow:'ВОЗМОЖНОСТИ '+next+(pageCount>1?' · '+(i+1)+'/'+pageCount:''),title:pageCount>1?'Развитие товарных групп':'Вместе планируем новый год',items:proposal.slice(i*3,i*3+3),groupFacts,year,note:'Предложения для обсуждения с менеджером.',foot:'Предложения на '+next+' год'});
    slides.push({kind:'wish',theme:'red',eyebrow:'С НАСТУПАЮЩИМ НОВЫМ ГОДОМ!',title:String(next),text:label(options.greeting)||defaultGreeting(data),signature:label(options.signature)||'Команда Ресанта',photo:options.photo||null,foot:'До встречи в новом году!'});
    return slides;
  }

  function slideSeconds(slide){
    if(slide.kind==='plan')return Math.max(8,Math.min(14,Math.ceil(slide.items.join(' ').length/36)+2));
    if(['shares','products','activity','wish'].includes(slide.kind))return 6;
    if(slide.kind==='comparison')return 5;
    return SECONDS;
  }
  function timeline(slides){
    let total=0;
    const segments=slides.map(slide=>{const start=total;total+=slideSeconds(slide);return {start,end:total};});
    return {segments,total};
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
  function dot(ctx,x,y,r,color){ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();}
  function pathLine(ctx,points,color,width=4){ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();for(let i=0;i<points.length;i++){if(i===0)ctx.moveTo(...points[i]);else ctx.lineTo(...points[i]);}ctx.stroke();}
  function star(ctx,x,y,r,color){ctx.fillStyle=color;ctx.beginPath();for(let i=0;i<8;i++){const a=i*Math.PI/4-Math.PI/2,rr=i%2?r*.25:r;ctx.lineTo(x+Math.cos(a)*rr,y+Math.sin(a)*rr);}ctx.closePath();ctx.fill();}
  function gift(ctx,x,y,w,h,body,ribbon){rect(ctx,x,y,w,h,5,body);rect(ctx,x+w*.44,y,w*.12,h,1,ribbon);rect(ctx,x,y+h*.33,w,h*.13,1,ribbon);ctx.strokeStyle=ribbon;ctx.lineWidth=3;ctx.beginPath();ctx.ellipse(x+w*.38,y-4,w*.16,6,.45,0,Math.PI*2);ctx.ellipse(x+w*.62,y-4,w*.16,6,-.45,0,Math.PI*2);ctx.stroke();}
  // Original vector illustration, drawn locally into every frame of the animation.
  function santaSleigh(ctx,x,y,scale,time){
    ctx.save();ctx.translate(x,y);ctx.scale(scale,scale);const bob=Math.sin(time*5)*2;ctx.translate(0,bob);
    // Gold runners and sled body.
    ctx.fillStyle='#b6253d';ctx.beginPath();ctx.moveTo(-92,34);ctx.quadraticCurveTo(-75,57,38,53);ctx.quadraticCurveTo(83,48,98,18);ctx.lineTo(86,10);ctx.quadraticCurveTo(66,26,37,29);ctx.lineTo(-92,28);ctx.closePath();ctx.fill();
    pathLine(ctx,[[-90,62],[62,62],[82,56],[96,46]],'#f7ce76',5);pathLine(ctx,[[-60,43],[-60,61],[27,51],[27,62]],'#daa74e',4);
    gift(ctx,-84,-3,31,34,'#238b91','#f4ce80');gift(ctx,-58,-17,30,46,'#f8cb7c','#b33243');
    // Santa's coat and fur trim.
    rect(ctx,-28,-42,70,78,19,'#ec4050');rect(ctx,-27,20,68,11,5,'#fff5e6');rect(ctx,-25,2,64,10,3,'#28394a');rect(ctx,1,1,12,12,3,'#ffd476');
    // Face, beard and hat.
    dot(ctx,7,-54,28,'#ffd5b5');dot(ctx,-18,-47,12,'#fff2e4');dot(ctx,30,-47,11,'#fff2e4');
    ctx.fillStyle='#fff5e8';ctx.beginPath();ctx.moveTo(-19,-50);ctx.quadraticCurveTo(-30,-18,4,-9);ctx.quadraticCurveTo(34,-17,33,-51);ctx.quadraticCurveTo(17,-37,6,-43);ctx.quadraticCurveTo(-7,-37,-19,-50);ctx.fill();
    dot(ctx,-2,-60,2.7,'#253044');dot(ctx,17,-60,2.7,'#253044');dot(ctx,8,-51,5,'#e78d87');
    ctx.fillStyle='#ee4052';ctx.beginPath();ctx.moveTo(-22,-71);ctx.quadraticCurveTo(-10,-100,24,-95);ctx.quadraticCurveTo(47,-90,47,-70);ctx.lineTo(25,-78);ctx.lineTo(-22,-71);ctx.fill();rect(ctx,-24,-77,59,12,6,'#fff5e6');dot(ctx,48,-71,8,'#fff5e6');
    // A waving mitten, animated throughout the slide.
    ctx.save();ctx.translate(33,-29);ctx.rotate(-.30+Math.sin(time*7)*.30);rect(ctx,0,-12,39,23,11,'#f04c58');rect(ctx,26,-13,10,25,5,'#fff5e6');dot(ctx,39,0,10,'#b92e44');ctx.restore();
    ctx.restore();
  }
  function festiveBackground(ctx,p,theme,time,celebrate){
    const light=theme==='light';ctx.save();
    for(let i=0;i<34;i++){const x=((i*137.51+37)%W+Math.sin(time+i)*13+W)%W;const y=(i*91.7+time*(13+i%4*7))%H;
      if(x>65&&x<W-65&&y>155&&y<1080)continue;ctx.globalAlpha=light?.19:.25;dot(ctx,x,y,1.8+i%3,light?'#7aa7ca':'#f9fcff');}
    ctx.globalAlpha=light?.28:.30;for(let i=0;i<7;i++){const x=i%2?W-35-i*4:25+i*5,y=185+i*143+(Math.sin(time*2+i)*6);star(ctx,x,y,7+i%3*3,light?'#6290bd':'#fbd99d');}
    if(celebrate){
      const colors=['#ffd27d','#ec6e7c','#c8ebf3','#8fcce3','#f7f0e2'];
      for(let i=0;i<62;i++){const x=((i*91.37+18)%W+time*(i%3-1)*21+W)%W;const y=((i*53.91+time*(35+i%7*8))%H);if(x>42&&x<W-42&&y>170&&y<1040)continue;ctx.globalAlpha=.72;ctx.save();ctx.translate(x,y);ctx.rotate(i+time*2.7);ctx.fillStyle=colors[i%colors.length];ctx.fillRect(-3,-8,6,16);ctx.restore();}
      for(let k=0;k<2;k++){const age=(time+k*.8)%2.4,fade=1-age/2.4;ctx.globalAlpha=.48*fade;const cx=k?72:620,cy=k?1075:160;for(let n=0;n<12;n++){const a=n*Math.PI/6;const r=25+age*61;star(ctx,cx+Math.cos(a)*r,cy+Math.sin(a)*r,3+fade*5,colors[n%colors.length]);}}
    }
    ctx.restore();
  }
  function visualNumber(ctx,v,x,y,palette,maxSize=136){
    const size=String(v).length>8?Math.min(maxSize,76):String(v).length>6?Math.min(maxSize,98):maxSize;
    return write(ctx,v,x,y,{size,color:palette.accent,weight:900,lines:1});
  }
  function growthRide(ctx,compare,p,time,top){
    if(top>965)return;const x0=90,x1=622,bottom=1070,height=Math.min(175,bottom-top-8);if(height<70)return;
    const nums=compare.map(c=>num(c.qty)),lo=Math.min(0,...nums),hi=Math.max(1,...nums),plotY=v=>bottom-12-(v-lo)/(hi-lo)*height;
    const y0=plotY(nums[0]),y1=plotY(nums[1]);const travel=1-Math.pow(1-clamp(time/2.7,0,1),2);
    ctx.save();ctx.globalAlpha=.55;pathLine(ctx,[[x0,y0],[x1,y1]],p.secondary,4);ctx.restore();
    const x=x0+(x1-x0)*travel,y=y0+(y1-y0)*travel;pathLine(ctx,[[x0,y0],[x,y]],p.accent,6);dot(ctx,x0,y0,7,p.bar);dot(ctx,x1,y1,7,p.accent);
    santaSleigh(ctx,clamp(x,112,610),y-25,.65,time);if(time>2.0)star(ctx,x1-21,y1-65,13,'#ffd27d');
  }
  function draw(canvas,slide,position,total,progress=1,time=3.8){
    const ctx=canvas.getContext('2d');const p=palettes[slide.theme]||palettes.navy;
    const fraction=clamp(progress,0,1);const ease=1-Math.pow(1-fraction,3);const stagger=i=>1-Math.pow(1-clamp((time-i*.18)/1.15,0,1),3);
    ctx.clearRect(0,0,W,H);const gradient=ctx.createLinearGradient(0,0,W,H);gradient.addColorStop(0,p.bg);gradient.addColorStop(1,slide.theme==='light'?'#dcebf7':slide.theme==='red'?'#611e42':'#081e3b');ctx.fillStyle=gradient;ctx.fillRect(0,0,W,H);festiveBackground(ctx,p,slide.theme,time,slide.kind==='wish');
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
      const end=write(ctx,slide.text,48,y,{size:38,color:p.secondary,lines:5});
      if(end<940){santaSleigh(ctx,495-75*(1-clamp(time/2.2,0,1)),1050,1.45,time);gift(ctx,75,982,49,62,'#298b97','#f9d581');gift(ctx,130,1007,43,37,'#e34d65','#f9d581');}
    }else if(slide.kind==='metric'){
      y=visualNumber(ctx,slide.value,48,y+6,p,136)+4;
      y=write(ctx,slide.unit,48,y,{size:31,weight:600,color:p.ink,lines:3})+26;
      const facts=slide.facts||[];
      facts.forEach((f,i)=>{const x=48+(i%2)*320,fy=y+Math.floor(i/2)*126;const bottom=write(ctx,f.title,x,fy,{size:38,weight:850,color:p.ink,max:300,lines:2,line:1.04});write(ctx,f.body,x,bottom+4,{size:23,color:p.secondary,max:300,lines:2,line:1.1});});
    }else if(slide.kind==='comparison'){
      if(slide.value)y=visualNumber(ctx,slide.value,48,y,p,126)+12;
      y=write(ctx,slide.unit,48,y,{size:28,color:p.secondary,lines:2})+28;
      const max=Math.max(1,...slide.compare.map(x=>Math.abs(x.qty)));
      for(const [i,item] of slide.compare.entries()){const f=stagger(i);y=write(ctx,`${item.name} · ${fmt(item.qty)}`,48,y,{size:35,weight:750,color:p.ink,lines:1})+10;rect(ctx,48,y,624,30,8,p.track);if(f&&item.qty)rect(ctx,48,y,624*Math.abs(item.qty)/max*f,30,8,item.qty<0?'#ff8b8b':p.bar);y+=77;}
      growthRide(ctx,slide.compare,p,time,y+18);
    }else if(slide.kind==='months'){
      y=visualNumber(ctx,slide.value,48,y,p,120)+5;y=write(ctx,slide.unit,48,y,{size:30,color:p.secondary,lines:2})+35;
      const chartH=280,barW=39,gap=13;
      const available=slide.months.filter(m=>m.available).map(m=>num(m.qty)),hi=Math.max(0,...available),lo=Math.min(0,...available);
      const scale=chartH/Math.max(1,hi-lo),baseline=y+hi*scale;
      pathLine(ctx,[[48,baseline],[672,baseline]],p.track,2);
      slide.months.forEach((m,i)=>{const month=Number(m.month.slice(5,7))-1,x=48+month*(barW+gap),v=num(m.qty),bh=Math.abs(v)*scale*stagger(i*.5);
        if(m.available&&bh>0)rect(ctx,x,v<0?baseline:baseline-bh,barW,bh,4,v<0?'#ff7885':v===hi?p.accent:p.bar);
        if(!m.available)write(ctx,'—',x+10,baseline-22,{size:18,color:p.secondary,lines:1});
        write(ctx,SHORT[month],x-2,y+chartH+14,{size:16,weight:650,color:p.secondary,max:47,lines:1});
      });
    }else if(slide.kind==='shares'){
      for(const [i,row] of slide.rows.entries()){const f=stagger(i),muted=unbranded(row.name);y=write(ctx,`${row.name} · ${fmt(row.percent)}%`,48,y,{size:30,weight:700,color:muted?p.secondary:p.ink,lines:2})+10;rect(ctx,48,y,624,22,6,p.track);if(f&&row.value)rect(ctx,48,y,624*row.value*f,22,6,muted?'#839cb6':i===0?p.accent:p.bar);y+=54;}
    }else if(slide.kind==='products'){
      slide.products.forEach((product,i)=>{y=write(ctx,`${i+1}. ${product.product}`,48,y,{size:34,weight:750,color:p.ink,lines:3,line:1.1})+5;y=write(ctx,`${fmt(product.qty)} шт.`,48,y,{size:43,weight:850,color:p.accent,lines:1})+24;});
    }else if(slide.kind==='activity'){
      for(const [i,f] of slide.facts.entries()){y=visualNumber(ctx,f.title,48,y,p,106)+3;y=write(ctx,f.body,48,y,{size:32,color:p.ink,lines:2})+38;}
    }else if(slide.kind==='plan'){
      slide.items.forEach((item,i)=>{const split=item.indexOf(' — '),name=split<0?'':item.slice(0,split),action=split<0?item:item.slice(split+3),qty=slide.groupFacts?.[name];const start=y,f=stagger(i);ctx.save();ctx.globalAlpha=Math.max(.12,f);ctx.translate(0,(1-f)*12);
        if(name)y=write(ctx,name,73,y,{size:33,weight:800,color:p.ink,max:597,lines:2,line:1.1})+6;
        if(qty!=null)y=write(ctx,`${fmt(qty)} ед. отгружено в ${slide.year}`,73,y,{size:22,weight:700,color:p.accent,max:597,lines:1})+5;
        y=write(ctx,action,73,y,{size:28,weight:500,color:p.ink,max:597,lines:3,line:1.18})+24;
        rect(ctx,48,start,6,Math.max(40,y-start-24),3,p.accent);ctx.restore();});
    }else if(slide.kind==='wish'){
      y=write(ctx,slide.text,48,y+10,{size:39,weight:700,color:p.ink,lines:7,line:1.2})+34;
      if(slide.photo){const img=slide.photo;const side=145;const scale=Math.max(side/img.width,side/img.height);ctx.save();ctx.beginPath();ctx.arc(48+side/2,y+side/2,side/2,0,Math.PI*2);ctx.clip();ctx.drawImage(img,48+(side-img.width*scale)/2,y+(side-img.height*scale)/2,img.width*scale,img.height*scale);ctx.restore();y+=side+24;}
      const end=write(ctx,slide.signature,48,y,{size:30,weight:600,color:p.secondary,lines:3});
      if(end<970){santaSleigh(ctx,300+192*(1-Math.pow(1-clamp(time/2.5,0,1),2)),1080,1.18,time);gift(ctx,75,1047,53,60,'#2c9794','#ffe2ad');gift(ctx,135,1064,45,43,'#ecc777','#a52942');}else santaSleigh(ctx,573,205,.57,time);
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
  async function animatedImage(slide,index,total,check){
    const {GIFEncoder,quantize,applyPalette}=await import(new URL('vendor/gifenc-1.0.3.esm.js',base).href);
    const c=canvas(),small=canvas();small.width=360;small.height=640;
    const cx=small.getContext('2d',{willReadFrequently:true}),gif=GIFEncoder(),fps=10;
    for(let i=0;i<slideSeconds(slide)*fps;i++){
      check();const t=i/fps;draw(c,slide,index,total,Math.min(1,t/.62),t);cx.drawImage(c,0,0,small.width,small.height);
      const rgba=cx.getImageData(0,0,small.width,small.height).data;
      const palette=quantize(rgba,192,{format:'rgb444'}),indexed=applyPalette(rgba,palette,'rgb444');
      gif.writeFrame(indexed,small.width,small.height,{palette,delay:100,repeat:0});
      if(i%4===0)await new Promise(r=>setTimeout(r,0));
    }
    gif.finish();const bytes=gif.bytes();let binary='';for(let i=0;i<bytes.length;i+=16000)binary+=String.fromCharCode(...bytes.subarray(i,i+16000));
    return 'data:image/gif;base64,'+btoa(binary);
  }
  async function powerpoint(slides,check=()=>{},progress=()=>{}){
    await localScript('pptxgenjs-4.0.1.bundle.js');check();
    const ppt=new root.PptxGenJS();ppt.defineLayout({name:'STORY',width:7.5,height:13.333333});ppt.layout='STORY';
    ppt.author='Ресанта';ppt.subject='Персональные итоги года';ppt.title='Ваш год с Ресанта';
    const c=canvas();
    for(let i=0;i<slides.length;i++){
      check();draw(c,slides[i],i,slides.length);const slide=ppt.addSlide();let data=c.toDataURL('image/png');
      if(['cover','comparison','wish'].includes(slides[i].kind))data=await animatedImage(slides[i],i,slides.length,check);
      slide.addImage({data,x:0,y:0,w:7.5,h:13.333333});progress((i+1)/slides.length*.65);await new Promise(r=>setTimeout(r,0));
    }
    const raw=await ppt.write({outputType:'arraybuffer'});check();
    // PptxGenJS emits a normal slide package. Add a native PowerPoint fade and timed advance.
    const zip=await root.JSZip.loadAsync(raw);
    for(let i=1;i<=slides.length;i++){
      const name=`ppt/slides/slide${i}.xml`,xml=await zip.file(name).async('string');
      const advance=i<slides.length?` advTm="${slideSeconds(slides[i-1])*1000}"`:'';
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
      encoder.configure(support.config);const rate=24,{segments,total:duration}=timeline(slides),total=duration*rate;let index=0;
      for(let f=0;f<total;f++){
        check();if(failure)throw failure;
        while(encoder.encodeQueueSize>8){await new Promise(r=>setTimeout(r,12));check();if(failure)throw failure;}
        while(f>=segments[index].end*rate)index++;const inSlide=f-segments[index].start*rate;
        draw(c,slides[index],index,slides.length,Math.min(1,inSlide/18),inSlide/rate);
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
    const rate=15,{segments,total:duration}=timeline(slides),total=duration*rate;let index=0;
    try{
      check();encoder.width=scaled.width;encoder.height=scaled.height;encoder.frameRate=rate;
      encoder.speed=8;encoder.kbps=1200;encoder.groupOfPictures=SECONDS*rate;encoder.initialize();
      for(let f=0;f<total;f++){
        check();while(f>=segments[index].end*rate)index++;const inSlide=f-segments[index].start*rate;
        draw(original,slides[index],index,slides.length,Math.min(1,inSlide/11),inSlide/rate);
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
        let raf,started=performance.now(),done=false,index=0;const {segments,total}=timeline(slides);
        const stop=err=>{if(done)return;done=true;cancelAnimationFrame(raf);if(recorder.state!=='inactive')recorder.stop();if(err)reject(err);};
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};recorder.onerror=e=>stop(e.error||Error('Не удалось записать видео'));
        recorder.onstop=()=>resolve();
        function tick(now){try{check();if(document.hidden)throw Error('Вернитесь в CRM и повторите выгрузку видео.');const elapsed=Math.max(0,(now-started)/1000);if(elapsed>=total){stop();return;}
          while(elapsed>=segments[index].end)index++;const inSlide=elapsed-segments[index].start;draw(c,slides[index],index,slides.length,Math.min(1,inSlide/.75),inSlide);progress(elapsed/total);raf=requestAnimationFrame(tick);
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
  const api={buildSlides,proposals,draw,powerpoint,video,SECONDS,slideSeconds,timeline};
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
  function clearFile(s){if(s.fileUrl)URL.revokeObjectURL(s.fileUrl);s.fileUrl=null;s.file=null;s.securePath=null;s.linkExpires=0;s.download.removeAttribute('href');s.download.removeAttribute('target');s.download.removeAttribute('download');s.download.hidden=true;s.share.hidden=true;s.secure.hidden=true;}
  function stop(s){cancelAnimationFrame(s.animation);s.animation=0;s.play.textContent='▶ Смотреть';}
  function repaint(s,animated=true){
    if(!alive(s)){close();return;}
    s.index=clamp(s.index,0,s.slides.length-1);s.indexLabel.textContent=`${s.index+1} / ${s.slides.length}`;
    s.prev.disabled=s.index===0;s.next.disabled=s.index===s.slides.length-1;
    for(const [i,b] of [...s.chapters.children].entries())b.setAttribute('aria-pressed',String(i===s.index));
    if(!animated){draw(s.canvas,s.slides[s.index],s.index,s.slides.length);return;}
    const started=performance.now();
    function frame(now){if(!alive(s))return;const elapsed=Math.max(0,(now-started)/1000),p=Math.min(1,elapsed/.62);draw(s.canvas,s.slides[s.index],s.index,s.slides.length,p,elapsed);if(elapsed<slideSeconds(s.slides[s.index]))s.animation=requestAnimationFrame(frame);else s.animation=0;}
    cancelAnimationFrame(s.animation);s.animation=requestAnimationFrame(frame);
  }
  function navigate(s,index){stop(s);s.index=index;repaint(s);}
  function autoplay(s){
    if(s.animation&&s.play.textContent.includes('Пауза')){stop(s);return;}
    stop(s);if(s.index===s.slides.length-1)s.index=0;
    s.play.textContent='Ⅱ Пауза';let started=performance.now();
    function tick(now){if(!alive(s))return;const delta=(now-started)/1000;if(delta>=slideSeconds(s.slides[s.index])){s.index++;if(s.index>=s.slides.length){s.index=s.slides.length-1;stop(s);repaint(s,false);return;}started=now;}
      s.indexLabel.textContent=`${s.index+1} / ${s.slides.length}`;s.prev.disabled=s.index===0;s.next.disabled=s.index===s.slides.length-1;
      for(const [i,b] of [...s.chapters.children].entries())b.setAttribute('aria-pressed',String(i===s.index));
      draw(s.canvas,s.slides[s.index],s.index,s.slides.length,Math.min(1,(now-started)/620),Math.max(0,(now-started)/1000));s.animation=requestAnimationFrame(tick);
    }s.animation=requestAnimationFrame(tick);
  }
  function build(s,kind,planText){
    stop(s);clearFile(s);const last=s.slides[s.index]?.kind;
    s.slides=buildSlides(s.data,{money:s.money.checked,plan:s.plan.map(x=>x.value),greeting:s.greeting.value,signature:s.signature.value,photo:s.photo});
    s.chapters.replaceChildren(...s.slides.map((slide,i)=>button(`${i+1}. ${slide.eyebrow.toLocaleLowerCase('ru-RU')}`,'cyr-chapter',()=>{navigate(s,i);if(root.matchMedia('(max-width:700px)').matches)s.canvas.scrollIntoView({block:'center',behavior:'smooth'});})));
    const planIndex=planText?s.slides.findIndex(x=>x.kind==='plan'&&x.items.includes(label(planText))):-1;s.index=planIndex>=0?planIndex:Math.max(0,s.slides.findIndex(x=>x.kind===(kind||last)));repaint(s);
    s.status.textContent='';
  }
  function fileName(s,extension){return `Ресанта – ${s.data.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g,' ').slice(0,100)} – ${s.data.year}.${extension}`;}
  const nativeDownload=()=>root.Capacitor?.isNativePlatform?.()===true;
  async function deliveryTimeout(promise,ms){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Сервер не ответил вовремя')),ms);})]);}finally{clearTimeout(timer)}}
  async function secureDownload(s){
    if(!alive(s)||!s.file)return;
    const file=s.file;const checkFile=()=>{check(s);if(s.file!==file)throw Error('Файл изменился');};
    s.secure.disabled=true;s.status.textContent='Готовим защищённую ссылку для скачивания…';
    try{
      const bucket=db.storage.from('crm-year-exports');
      if(!s.securePath){
        const extension=file.name.split('.').pop().toLowerCase(),path=`${currentUser.id}/${crypto.randomUUID()}.${extension}`;
        const {error}=await deliveryTimeout(bucket.upload(path,file,{upsert:false,contentType:file.type.split(';')[0]}),45000);if(error)throw error;
        checkFile();s.securePath=path;
      }
      const {data,error}=await deliveryTimeout(bucket.createSignedUrl(s.securePath,900,{download:file.name}),15000);
      checkFile();if(error||!data?.signedUrl){s.securePath=null;throw error||Error('Не удалось получить ссылку');}
      if(!String(data.signedUrl).startsWith('https://'))throw Error('Некорректная ссылка');
      s.download.href=data.signedUrl;s.download.removeAttribute('download');s.download.target='_blank';s.download.rel='noopener noreferrer';s.download.textContent=`Скачать ${file.name.split('.').pop().toUpperCase()}`;s.linkExpires=Date.now()+900000;s.download.hidden=false;
      s.secure.textContent='Обновить ссылку';s.secure.hidden=false;
      s.status.textContent='Готово. Нажмите «Скачать», затем откройте «Загрузки» на планшете. Сохранённый файл можно отправить клиенту в мессенджере. Ссылка действует 15 минут.';s.download.scrollIntoView({block:'nearest'});
    }catch(error){if(alive(s)&&s.file===file){s.status.textContent='Не удалось подготовить ссылку. Повторите скачивание — файл уже готов.';s.secure.textContent='Повторить скачивание';s.secure.hidden=false;}}
    finally{if(alive(s))s.secure.disabled=false;}
  }
  async function generate(s,format){
    if(s.busy||!alive(s))return;stop(s);clearFile(s);s.busy=true;s.exportButtons.forEach(b=>b.disabled=true);s.controls.forEach(c=>c.disabled=true);s.status.textContent='Формируем файл на устройстве…';
    const slides=s.slides.slice();
    const update=p=>{if(alive(s))s.status.textContent=`Формируем ${format==='pptx'?'PowerPoint':'видео'} · ${Math.round(p*100)}%`;};
    try{const out=await (format==='pptx'?powerpoint:video)(slides,()=>check(s),update);check(s);
      if(!out.blob.size)throw Error('Получен пустой файл');s.file=new File([out.blob],fileName(s,out.extension),{type:out.blob.type});
      s.share.hidden=!(navigator.share&&navigator.canShare?.({files:[s.file]}));
      s.secure.textContent='Ссылка для скачивания';s.secure.hidden=false;
      if(nativeDownload()){await secureDownload(s);}
      else{
        s.fileUrl=URL.createObjectURL(s.file);s.download.href=s.fileUrl;s.download.download=s.file.name;s.download.textContent=`Скачать ${out.extension.toUpperCase()}`;s.download.hidden=false;
        s.status.textContent=out.extension==='webm'?'Готово. Этот браузер записывает WEBM. Можно отправить файл или скачать PowerPoint.':'Готово. Скачайте файл или отправьте через меню «Поделиться».';s.download.scrollIntoView({block:'nearest'});
      }
    }catch(error){if(alive(s))s.status.textContent='Не удалось сформировать файл: '+String(error.message||error).slice(0,180);}
    finally{if(alive(s)){s.busy=false;s.exportButtons.forEach(b=>b.disabled=false);s.controls.forEach(c=>c.disabled=false);}}
  }
  function field(parent,title,tag,value,limit){const label=el('label','cyr-field');label.append(el('span','',title));const input=el(tag);input.value=value;input.maxLength=limit;if(tag==='textarea')input.rows=2;label.append(input);parent.append(label);return input;}
  function show(s){
    const data=s.data,sales=data.sales||{},verified=hasSales(data);s.body.replaceChildren();s.dialog.querySelector('h2').textContent=`Итоги ${data.year} года · ${data.name}`;
    const controls=el('section','cyr-controls'),preview=el('section','cyr-preview');s.body.append(controls,preview);
    controls.append(el('div','cyr-kicker','ДАННЫЕ 1С И CRM'),el('p','cyr-source',verified?`Закупки по ${date(data.through)} · доступных месяцев: ${sales.available_months??0} из 12`:'Персональное поздравление'));
    if(!verified){
      const messages={ambiguous:'Закупки в 1С относятся к другой карточке или нескольким торговым точкам.',historical_mismatch:'История закупок требует сверки с отчётом 1С.',scope:'История юрлица доступна частично.',missing_month:'История закупок за год неполная.',nonpositive:'С учётом возвратов нет положительного итога закупок.',no_history:'Подтверждённых закупок за год в этой карточке пока нет.'};
      controls.append(el('p','cyr-warning',(messages[sales.quality_reason]||'Подтверждённых данных о закупках недостаточно.')+' Можно отправить персональное поздравление с пожеланиями. Цифры закупок скрыты.'));
    }else if(sales.prior_verified===false){
      controls.append(el('p','cyr-source',`Закупки ${data.year} года подтверждены. Сопоставимых данных за ${data.year-1} год пока нет.`));
    }
    const money=el('label','cyr-check'),checkInput=el('input');checkInput.type='checkbox';money.hidden=!verified||num(sales.total_revenue)<=0;checkInput.disabled=money.hidden;money.append(checkInput,document.createTextNode(' Показывать суммы закупок в BYN'));if(!money.hidden)controls.append(money);s.money=checkInput;
    s.signature=field(controls,'Подпись','input',(data.manager?`${data.manager} · `:'')+'команда Ресанта',100);
    s.greeting=field(controls,'Поздравление','textarea',defaultGreeting(data),210);
    const photo=el('label','cyr-field');photo.append(el('span','','Фото менеджера (по желанию)'));
    const fileInput=el('input');fileInput.type='file';fileInput.accept='image/png,image/jpeg,image/webp';photo.append(fileInput);controls.append(photo);
    controls.append(el('h3','','Возможности на '+(data.year+1)+' год'),el('p','cyr-source',verified?'Предложения по товарным группам из подтверждённых закупок. Можно отредактировать каждое.':'Общие предложения к сотрудничеству. Можно отредактировать каждое.'));
    s.plan=proposals(data).map((text,i)=>field(controls,text.includes(' — ')?text.split(' — ')[0]:`Предложение ${i+1}`,'textarea',text,220));
    s.chapters=el('div','cyr-chapters');controls.append(el('h3','','Слайды'),s.chapters);
    const top=el('div','cyr-top');top.append(el('strong','','Предпросмотр для клиента'));s.indexLabel=el('span');top.append(s.indexLabel);preview.append(top);
    s.canvas=canvas();s.canvas.className='cyr-canvas';s.canvas.setAttribute('role','img');s.canvas.setAttribute('aria-label','Персональная история года клиента');preview.append(s.canvas);
    const nav=el('div','cyr-nav');s.prev=button('← Назад','cyr-secondary',()=>navigate(s,s.index-1));s.play=button('▶ Смотреть','cyr-primary',()=>autoplay(s));s.next=button('Далее →','cyr-secondary',()=>navigate(s,s.index+1));nav.append(s.prev,s.play,s.next);preview.append(nav);
    const exports=el('div','cyr-exports');s.exportButtons=[button('Подготовить видео','cyr-primary',()=>generate(s,'mp4')),button('Подготовить PowerPoint','cyr-secondary',()=>generate(s,'pptx'))];exports.append(...s.exportButtons);preview.append(exports);
    s.status=el('p','cyr-status');s.status.setAttribute('role','status');preview.append(s.status);
    const actions=el('div','cyr-exports');s.download=el('a','cyr-primary','Скачать');s.download.hidden=true;s.download.addEventListener('click',e=>{if(!alive(s)||!s.file){e.preventDefault();return;}if(s.linkExpires&&Date.now()>=s.linkExpires){e.preventDefault();void secureDownload(s);}});
    s.share=button('Поделиться','cyr-secondary',async()=>{if(!alive(s)||!s.file)return;try{await navigator.share({files:[s.file],title:'Итоги '+data.year+' года с Ресанта'});}catch(e){if(e.name!=='AbortError'&&alive(s))s.status.textContent='Отправка недоступна. Скачайте файл и прикрепите в мессенджере.';}});s.share.hidden=true;s.secure=button('Ссылка для скачивания','cyr-secondary',()=>secureDownload(s));s.secure.hidden=true;actions.append(s.download,s.share,s.secure);preview.append(actions);
    s.controls=[...(money.hidden?[]:[s.money]),s.signature,s.greeting,fileInput,...s.plan];s.slides=[];s.index=0;
    s.money.addEventListener('change',()=>build(s,'metric'));s.signature.addEventListener('input',()=>build(s,'wish'));s.greeting.addEventListener('input',()=>build(s,'wish'));
    s.plan.forEach(x=>x.addEventListener('input',()=>build(s,'plan',x.value)));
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
