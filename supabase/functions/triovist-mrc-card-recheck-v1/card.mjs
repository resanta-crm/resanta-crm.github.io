export function merchantCardUrl(value){
 const url=new URL(value);
 if(url.protocol!=='https:'||!['www.21vek.by','21vek.by'].includes(url.hostname)||
    url.port||url.username||url.password||url.search||url.hash||!url.pathname.endsWith('.html')){
  throw new Error('В реестре нет действующей ссылки на карточку 21vek.');
 }
 return url;
}
const priceValue=value=>{
 const amount=Number(value);
 return Number.isFinite(amount)&&amount>0?amount:null;
};
export function parseCardPrice(html,cardKey){
 const script=html.match(/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
 if(!script)throw new Error('21vek не вернул данные карточки.');
 const raw=JSON.parse(script[1]).props?.pageProps?.initialState;
 const state=typeof raw==='string'?JSON.parse(raw):raw;
 const product=state?.productCard?.fullProductData;
 if(!product?.code)throw new Error('21vek не вернул артикул карточки.');
 if(cardKey?.startsWith('donor:')&&String(product.code).replace(/\s+/g,'')!==cardKey.slice(6)){
  throw new Error('Артикул на 21vek отличается от карточки в реестре.');
 }
 const regular=priceValue(product.prices?.price);
 const sale=priceValue(product.prices?.salePrice);
 const price=sale!==null&&(regular===null||sale<regular)?sale:regular;
 const status=String(product.status||'').trim().toLowerCase();
 const inStock=status==='in'?true:status?false:null;
 if(price===null&&inStock!==false)throw new Error('На карточке нет цены для сравнения.');
 return {price,in_stock:inStock};
}
