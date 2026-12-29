// Verified catalog supplements for articles without specifications in the CRM feed.
const catalog = {
  "900/70/5/127": {facts:[["Тип изделия","Мотокультиватор"],["Модель","GMC-28 DIGGER PRO"]]},
  "70/1/28": {
    "source": "https://utake.ru/files/70/1/28/passport.pdf#page=7",
    "facts": [
      [
        "Аккумулятор",
        "Li-ion"
      ],
      [
        "Толщина реза",
        "до 8 мм"
      ]
    ]
  },
  "65/96": {
    "source": "https://resanta.ru/apparat-dlya-svarki-pvkh-trub-aspt-1000a-resanta/",
    "facts": [
      [
        "Сварка труб",
        "Раструбная"
      ],
      [
        "Температура",
        "50–300 °C"
      ]
    ]
  },
  "74/4/13": {
    "source": "https://www.vseinstrumenti.ru/product/bachok-s-elektronagrevatelem-vihr-belyj-74-4-13-8602970/",
    "facts": [
      [
        "Объём бака",
        "17 л"
      ],
      [
        "Цвет",
        "Белый"
      ]
    ]
  },
  "61/10/530": {
    "source": "https://resanta-profi.ru/product/resanta-pl-3-green-lazernyj-uroven-61-10-530/",
    "facts": [
      [
        "Линии",
        "Зелёные"
      ],
      [
        "Точность",
        "±0,5 мм/м"
      ]
    ]
  },
  "65/78": {
    "source": "https://resanta24.ru/products/svarochnyj-apparat-sai-205t-lux",
    "facts": [
      [
        "Тип сварки",
        "MMA"
      ],
      [
        "Электрод",
        "до 5 мм"
      ]
    ]
  },
  "67/2/10": {
    "source": "https://resanta.ru/teploventilyator-resanta-tvk-1800/",
    "facts": [
      [
        "Питание",
        "220–230 В"
      ],
      [
        "Нагреватель",
        "Керамический"
      ]
    ]
  },
  "70/6/21": {
    "source": "https://huter-tehnika.ru/benzopila-huter-bs-4514/",
    "facts": [
      [
        "Длина шины",
        "350 мм"
      ],
      [
        "Мощность",
        "3,1 л. с."
      ]
    ]
  },
  "71/3/51": {
    "source": "https://huter.ru/products/gruntozatsep-s-kronshteinom-huter-430-200-dlya-mk-7000-mk-7500-mk-8000-shestigrannik-23-mm",
    "facts": [
      [
        "Крепление",
        "Шестигранник 23 мм"
      ],
      [
        "Комплект",
        "2 шт."
      ]
    ]
  },
  "72/6/7": {
    "source": "https://myski.tmktools.ru/product/ekstsentrikovaya-shlifovalnaya-mashina-vikhr-eshm-125a/",
    "facts": [
      [
        "Подошва",
        "125 мм"
      ],
      [
        "Частота вращения",
        "4000–14 000 об/мин"
      ]
    ]
  },
  "75/2/2": {
    "source": "https://resanta-profi.ru/product/resanta-fe-2000ek-stroitelnyj-fen/",
    "facts": [
      [
        "Мощность",
        "2000 Вт"
      ],
      [
        "Температура",
        "50–550 °C"
      ]
    ]
  },
  "75/6/4": {
    "source": "https://www.http.compute.ru/index.php?id=796897&r=item%2Findex",
    "facts": [
      [
        "Мощность",
        "300 Вт"
      ],
      [
        "Диаметр круга",
        "125 мм"
      ]
    ]
  },
  "900/70/1/146": {
    "source": "https://market.yandex.ru/card/trimmer-elektricheskiy-dlya-travy-1200vt-8000-obmin-get-1-turbo-huter/5836500794",
    "facts": [
      [
        "Мощность",
        "1200 Вт"
      ],
      [
        "Обороты",
        "8000 об/мин"
      ]
    ]
  },
  "900/70/6/62": {
    "source": "https://www.vseinstrumenti.ru/category/pily-1348/huter-1008/",
    "facts": [
      [
        "Длина шины",
        "50,5 см"
      ],
      [
        "Мощность",
        "3,8 л. с."
      ]
    ]
  }
};

export function warrantyFor(unit) {
  if (unit.warranty_active!==true) return 'Требует уточнения';
  const months=Number(unit.warranty_months);
  return Number.isInteger(months) && months>0 ? months+' мес.' : 'Сохраняется';
}
export function coverFacts(item,rows) {
  if (rows?.length) return rows;
  const entry=catalog[item.article];
  if(entry) return entry.facts.map(([label,value])=>({label,value}));
  const brand=item.title.match(/\b(Huter|Eurolux)\b/i)?.[1] || item.title.match(/Ресанта|Вихрь/i)?.[0];
  return [{label:'Артикул',value:item.article},...(brand?[{label:'Марка',value:brand}]:[])];
}
function wrap(ctx,text,width) {
  const lines=[];
  let line='';
  for(const word of String(text).split(/\s+/)) {
    if(line && ctx.measureText(line+' '+word).width>width){lines.push(line);line='';}
    line+=(line?' ':'')+word;
  }
  if(line) lines.push(line);
  return lines;
}
export async function makeCover(photoUrl,item,facts,warranty) {
  const photo=new Image();
  photo.crossOrigin='anonymous';
  await new Promise((resolve,reject)=>{photo.onload=resolve;photo.onerror=()=>reject(Error('Не удалось загрузить фото экземпляра'));photo.src=photoUrl;});
  const canvas=document.createElement('canvas');
  canvas.width=1200;
  let ctx=canvas.getContext('2d');
  ctx.font='bold 46px Arial';
  const title=wrap(ctx,item.title,1104);
  const rows=[...facts,{label:'Гарантия',value:warranty}];
  ctx.font='32px Arial';
  const specs=rows.map(({label,value})=>wrap(ctx,label+' · '+value,1104));
  const photoTop=94+title.length*55;
  canvas.height=photoTop+664+specs.reduce((sum,lines)=>sum+lines.length*40+16,0)+32;
  ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#485467';ctx.font='27px Arial';ctx.fillText('Артикул '+item.article,48,53);
  ctx.fillStyle='#182331';ctx.font='bold 46px Arial';
  title.forEach((s,i)=>ctx.fillText(s,48,113+i*55,1104));
  const scale=Math.min(1104/photo.naturalWidth,620/photo.naturalHeight);
  const width=photo.naturalWidth*scale,height=photo.naturalHeight*scale;
  ctx.drawImage(photo,(1200-width)/2,photoTop+(620-height)/2,width,height);
  let y=photoTop+667;
  ctx.font='32px Arial';
  for(const lines of specs){for(const line of lines){ctx.fillText(line,48,y,1104);y+=40;}y+=16;}
  return canvas.toDataURL('image/jpeg',0.90);
}
let zipPromise;
async function zipLibrary(){
  if(window.JSZip)return window.JSZip;
  if(!zipPromise)zipPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=new URL('./vendor/pptxgenjs-4.0.1.bundle.js',import.meta.url).href;
    script.onload=()=>window.JSZip?resolve(window.JSZip):reject(Error('Библиотека ZIP недоступна'));
    script.onerror=()=>reject(Error('Не удалось загрузить библиотеку ZIP'));
    document.head.append(script);
  }).catch(e=>{zipPromise=null;throw e;});
  return zipPromise;
}
export async function exportKit(item,photos,facts,warranty,cover) {
  const Zip=await zipLibrary(),zip=new Zip();
  zip.file('01-oblozhka.jpg',cover.split(',')[1],{base64:true});
  const originals=await Promise.all(photos.map(async(photo,i)=>{
    const res=await fetch(photo.signed_url);
    if(!res.ok)throw Error('Не удалось скачать фото '+(i+1));
    const blob=await res.blob();
    if(!blob.size || !['image/png','image/jpeg'].includes(blob.type))throw Error('Фото экземпляра недоступно');
    const name=String(i+2).padStart(2,'0')+'-'+photo.photo_type+(blob.type==='image/png'?'.png':'.jpg');
    return {name:(i>=8?'originals/':'')+name,bytes:await blob.arrayBuffer()};
  }));
  for(const original of originals)zip.file(original.name,original.bytes);
  zip.file('obyavlenie.txt',[item.title,'Артикул '+item.article,Number(item.price).toFixed(2)+' BYN','',item.description.trim(),'',
    ...facts.map(f=>f.label+' · '+f.value),'Гарантия · '+warranty].join('\n'));
  const url=URL.createObjectURL(await zip.generateAsync({type:'blob'})),link=document.createElement('a');
  link.href=url;link.download=item.instance_code+'-Kufar.zip';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
