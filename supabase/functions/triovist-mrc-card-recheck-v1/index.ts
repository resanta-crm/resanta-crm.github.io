import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { merchantCardUrl, parseCardPrice } from "./card.mjs";

type MrcRow = {sku:string;product_url:string;price:number;observed_at:string;live_rechecked:boolean};
const allowedOrigins = new Set(["https://resanta-crm.by","https://www.resanta-crm.by"]);
const skuPattern = /^\d{1,6}(?:\/\d{1,8}){1,5}$/;

Deno.serve(async (req:Request) => {
 const origin=req.headers.get("origin")||"";
 const headers={
  "Access-Control-Allow-Origin":allowedOrigins.has(origin)?origin:"https://resanta-crm.by",
  "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods":"POST, OPTIONS",
  "Content-Type":"application/json; charset=utf-8",
  "Vary":"Origin"
 };
 const response=(code:number,data:unknown)=>new Response(JSON.stringify(data),{status:code,headers});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return response(405,{error:"Метод не поддерживается."});
 const token=req.headers.get("authorization");
 if(!token?.startsWith("Bearer "))return response(401,{error:"Войдите в CRM."});
 const project=Deno.env.get("SUPABASE_URL")!;
 const publicKey=Deno.env.get("SUPABASE_ANON_KEY")!;
 const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
 const client=createClient(project,publicKey,{global:{headers:{Authorization:token}},auth:{persistSession:false}});
 const service=createClient(project,serviceKey,{auth:{persistSession:false}});
 const {data:session,error:sessionError}=await client.auth.getUser(token.slice(7));
 if(sessionError||!session?.user)return response(401,{error:"Обновите вход в CRM."});
 const body=await req.json().catch(()=>null);
 const skus=Array.isArray(body?.skus)?[...new Set<string>(body.skus.map(String))]:[];
 if(!skus.length||skus.length>12||skus.some(sku=>!skuPattern.test(sku))){
  return response(400,{error:"Укажите от 1 до 12 артикулов."});
 }
 const {data:dashboard,error:accessError}=await client.rpc("triovist_21vek_mrc_dashboard_v236220");
 if(accessError)return response(accessError.code==="42501"?403:503,{error:accessError.code==="42501"?"Нет доступа к контролю МРЦ.":"Не удалось загрузить список отклонений."});
 const cards=new Map<string,MrcRow>((dashboard?.rows||[]).map((row:MrcRow)=>[row.sku,row]));
 const {data:registry,error:registryError}=await service.from("triovist_21vek_registry_v236214")
  .select("sku,product_url,card_key").in("sku",skus);
 if(registryError)return response(503,{error:"Не удалось сверить реестр карточек."});
 const results=[];
 let limited=false;
 async function recheck(sku:string){
  const card=cards.get(sku);
  if(!card)return {sku,status:"no_deviation"};
  const match=registry?.find(item=>item.sku===sku&&item.product_url===card.product_url);
  if(!match)return {sku,status:"error",message:"Ссылка в снимке отличается от действующего реестра."};
  if(card.live_rechecked&&Date.now()-Date.parse(card.observed_at)<15*60*1000){
   return {sku,status:"recent",price:card.price,observed_at:card.observed_at};
  }
  if(limited)return {sku,status:"rate_limited",message:"21vek временно ограничил запросы."};
  try{
   const url=merchantCardUrl(match.product_url);
   const request=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(12000),
    headers:{"Accept":"text/html","Accept-Language":"ru-BY,ru;q=0.9","Cache-Control":"no-cache","User-Agent":"Mozilla/5.0"}});
   if(request.status===429){
    limited=true;
    return {sku,status:"rate_limited",message:"21vek временно ограничил запросы."};
   }
   if(!request.ok)throw new Error("Карточка недоступна на 21vek (HTTP "+request.status+").");
   const observation=parseCardPrice(await request.text(),match.card_key);
   const observedAt=new Date().toISOString();
   const {error}=await service.rpc("triovist_mrc_record_recheck_v1",{p_sku:sku,p_url:card.product_url,
    p_price:observation.price,p_in_stock:observation.in_stock,p_observed_at:observedAt});
   if(error)return {sku,status:"error",message:"Не удалось сохранить результат проверки."};
   return {sku,status:observation.price===null?"unavailable":"checked",price:observation.price,observed_at:observedAt};
  }catch(error){
   return {sku,status:"error",message:error instanceof Error?error.message:"Карточку не удалось проверить."};
  }
 }
 for(const sku of skus){
  const row=await recheck(sku);
  results.push(row);
  if(row.status==="checked"||row.status==="unavailable"){
   await new Promise(resolve=>setTimeout(resolve,450));
  }
 }
 return response(200,{results,rate_limited:limited});
});
