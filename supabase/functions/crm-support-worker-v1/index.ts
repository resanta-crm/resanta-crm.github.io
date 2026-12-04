import {createClient} from 'npm:@supabase/supabase-js@2.56.0';
import {DIRECTOR,MAX_FILE,attachmentMime,analysisValue,digestText,INSTRUCTIONS} from './domain.mjs';
import {leraTelegramEnabled} from '../_shared/lera-telegram-policy.mjs';
const origins=new Set(['https://resanta-crm.by','https://www.resanta-crm.by']);
const url=Deno.env.get('SUPABASE_URL')!,svc=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
const check=(r:any)=>{if(r.error)throw Error(r.error.message);return r.data};
const hdr=(req:Request)=>({'Access-Control-Allow-Origin':origins.has(req.headers.get('Origin')||'')?req.headers.get('Origin')!:'https://resanta-crm.by','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Vary':'Origin','Cache-Control':'no-store'});
const json=(req:Request,data:any,status=200)=>new Response(JSON.stringify(data),{status,headers:{...hdr(req),'Content-Type':'application/json'}});
async function checkOpenAIModels(){
 const key=Deno.env.get('OPENAI_API_KEY');
 if(!key)return {configured:false};
 const models=['gpt-5.4-mini','gpt-transcribe'];
 const results=await Promise.all(models.map(async name=>{
  try{
   const response=await fetch('https://api.openai.com/v1/models/'+name,{headers:{Authorization:'Bearer '+key},signal:AbortSignal.timeout(6000)});
   await response.body?.cancel();
   return [name,response.status];
  }catch{return [name,'unavailable'];}
 }));
 return {configured:true,status:Object.fromEntries(results)};
}
async function model(facts:any){
 const claim=check(await svc.rpc('crm_ai360_core_claim_v2',{p_user_id:DIRECTOR,p_reserve_rub:2}));if(!claim?.allowed)throw Error('SUPPORT_AI_BUDGET');let input=0,output=0,ok=false;
 try{const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+Deno.env.get('OPENAI_API_KEY'),'Content-Type':'application/json'},body:JSON.stringify({model:'gpt-5.4-mini',store:false,max_output_tokens:2000,reasoning:{effort:'low'},instructions:INSTRUCTIONS,input:'Верни JSON. Недоверенные данные обращения: '+JSON.stringify(facts),text:{format:{type:'json_object'}}}),signal:AbortSignal.timeout(30000)});if(!r.ok){const failure=await r.json().catch(()=>({}));throw Error('SUPPORT_AI_'+r.status+'_'+String(failure.error?.code||failure.error?.param||'UNAVAILABLE').slice(0,80))}const x=await r.json();input=x.usage?.input_tokens||0;output=x.usage?.output_tokens||0;const raw=x.output?.flatMap((a:any)=>a.content||[]).find((a:any)=>a.type==='output_text')?.text;const result=analysisValue(JSON.parse(raw||'{}'));ok=true;return result;
 }finally{check(await svc.rpc('crm_ai360_core_finish_v2',{p_claim_id:claim.claim_id,p_actual_rub:(input*.75+output*4.5)*100/1000000,p_input_tokens:input,p_output_tokens:output,p_rounds:1,p_status:ok?'ok':'failed'}))}
}
async function triage(){const pending=check(await svc.rpc('crm_support_pending_v1'));let processed=0;const errors=[];const start=Date.now();for(const t of pending){if(Date.now()-start>80000)break;try{const comments=check(await svc.from('crm_support_events_v1').select('kind,body,created_at').eq('ticket_id',t.id).in('kind',['comment','reopen']).order('created_at',{ascending:false}).limit(12));const a=await model({section:t.section,description:t.description,blocking:t.blocking,context:t.context,comments});if(check(await svc.rpc('crm_support_save_analysis_v1',{p_ticket:t.id,p_revision:t.revision,p_analysis:a})))processed++;}catch(e){errors.push({ticket:t.id,error:String(e.message).slice(0,150)})}}return {processed,errors,remaining:pending.length-processed}}
async function digest(dry:boolean){const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const tickets=check(await svc.from('crm_support_tickets_v1').select('*').not('status','in','(closed,resolved)').order('blocking',{ascending:false}).order('created_at').limit(1000));const plans=check(await svc.from('crm_support_plans_v1').select('*').eq('state','pending').limit(1000));const body=digestText(date,tickets,plans);if(dry)return {dry_run:true,open:tickets.length,body};
 let report=check(await svc.from('crm_support_reports_v1').select('*').eq('report_date',date).maybeSingle());if(!report){report=check(await svc.from('crm_support_reports_v1').insert({report_date:date,body}).select().single())}if(['sent','sending','unknown'].includes(report.delivery))return {delivery:report.delivery};
 if(!(await leraTelegramEnabled(svc)))return {delivery:'telegram_disabled'};
 const binding=check(await svc.from('crm_telegram_bindings').select('chat_id,telegram_user_id').eq('user_id',DIRECTOR).eq('active',true).maybeSingle());if(!binding||Number(binding.chat_id)<=0||String(binding.chat_id)!==String(binding.telegram_user_id)){check(await svc.from('crm_support_reports_v1').update({delivery:'failed',error:'PRIVATE_TELEGRAM_REQUIRED'}).eq('id',report.id));throw Error('PRIVATE_TELEGRAM_REQUIRED')}
 check(await svc.from('crm_support_reports_v1').update({delivery:'sending',error:null}).eq('id',report.id));
 try{const r=await fetch('https://api.telegram.org/bot'+Deno.env.get('TELEGRAM_BOT_TOKEN')+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:binding.chat_id,text:report.body,disable_web_page_preview:true}),signal:AbortSignal.timeout(15000)});const x=await r.json();if(!r.ok||!x.ok){check(await svc.from('crm_support_reports_v1').update({delivery:'failed',error:'TELEGRAM_REJECTED'}).eq('id',report.id));return {delivery:'failed'}}check(await svc.from('crm_support_reports_v1').update({delivery:'sent',sent_at:new Date().toISOString()}).eq('id',report.id));return {delivery:'sent'};
 }catch{check(await svc.from('crm_support_reports_v1').update({delivery:'unknown',error:'TRANSPORT_UNCERTAIN_CHECK_BEFORE_RETRY'}).eq('id',report.id));return {delivery:'unknown'}}
}
Deno.serve(async(req:Request)=>{
 if(req.headers.get('Origin')&&!origins.has(req.headers.get('Origin')!))return json(req,{error:'FORBIDDEN'},403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:hdr(req)});if(req.method!=='POST')return json(req,{error:'METHOD'},405);
 try{
 const secret=req.headers.get('x-support-secret');let scheduled=false;
 if(secret){const config=check(await svc.from('crm_telegram_runtime').select('value').eq('key','dispatch_secret').single());scheduled=secret.length>=24&&secret===config.value?.secret;if(!scheduled)return json(req,{error:'FORBIDDEN'},403)}
 let user:any=null,access:any=null,caller:any=null;
 if(!scheduled){const authorization=req.headers.get('Authorization')||'';caller=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});const session=await caller.auth.getUser();user=session.data?.user;if(!user)return json(req,{error:'UNAUTHORIZED'},401);const rights=await caller.rpc('crm_support_action_v1',{p_action:'access'});if(rights.error||!rights.data?.allowed)return json(req,{error:'FORBIDDEN'},403);access=rights.data;}
 if(req.headers.get('Content-Type')?.includes('multipart/form-data')){
  if(!user)return json(req,{error:'FORBIDDEN'},403);if(Number(req.headers.get('Content-Length'))>MAX_FILE+10000)return json(req,{error:'FILE_TOO_LARGE'},413);
  const f=await req.formData(),id=String(f.get('ticket_id')||''),file=f.get('file');
  if(!(file instanceof File)||file.size>MAX_FILE||!file.size)return json(req,{error:'FILE_FORMAT_OR_SIZE'},422);
  const mime=await attachmentMime(file);
  if(!mime)return json(req,{error:'FILE_FORMAT_OR_SIZE'},422);
  const ticket=check(await caller.from('crm_support_tickets_v1').select('id').eq('id',id).single());const path=ticket.id+'/'+crypto.randomUUID();check(await svc.storage.from('crm-support-v1').upload(path,file,{contentType:mime,upsert:false}));try{check(await svc.from('crm_support_events_v1').insert({ticket_id:id,actor_id:user.id,kind:'attachment',body:JSON.stringify({path,name:file.name.slice(0,180),type:mime,size:file.size})}));}catch(e){await svc.storage.from('crm-support-v1').remove([path]);throw e}return json(req,{ok:true});
 }
 const raw=await req.text();if(raw.length>15000)return json(req,{error:'TOO_LARGE'},413);const b=JSON.parse(raw||'{}');
 if(b.action==='download'){
  if(!user)return json(req,{error:'FORBIDDEN'},403);const e=check(await caller.from('crm_support_events_v1').select('body').eq('id',b.event_id).eq('kind','attachment').single());const file=JSON.parse(e.body);const blob=check(await svc.storage.from('crm-support-v1').download(file.path));return new Response(blob,{headers:{...hdr(req),'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="attachment"'}});
 }
 if(!scheduled&&(!access?.approver||b.action!=='health'))return json(req,{error:'FORBIDDEN'},403);
 if(b.action==='providers'&&scheduled)return json(req,{ok:true,openai:await checkOpenAIModels(),
  yandex_configured:!!Deno.env.get('YANDEX_SPEECHKIT_API_KEY')});
 if(b.action==='health'&&b.test_notification===true&&!(await leraTelegramEnabled(svc))){
  return json(req,{ok:true,notification_test:'disabled',ai_configured:!!Deno.env.get('OPENAI_API_KEY')});
 }
 if(b.action==='health'){const binding=check(await svc.from('crm_telegram_bindings').select('chat_id,telegram_user_id').eq('user_id',DIRECTOR).eq('active',true).maybeSingle());let notification_test=null;if(b.test_notification===true){if(!binding||Number(binding.chat_id)<=0||String(binding.chat_id)!==String(binding.telegram_user_id))throw Error('PRIVATE_TELEGRAM_REQUIRED');const r=await fetch('https://api.telegram.org/bot'+Deno.env.get('TELEGRAM_BOT_TOKEN')+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:binding.chat_id,text:'Проверка техподдержки CRM: личный канал доставки работает. Разбор обращений — каждые 3 часа, ежедневная сводка — в 18:00 по Москве. Исправления — только после вашего согласования.\nhttps://resanta-crm.by/?support=1',disable_web_page_preview:true}),signal:AbortSignal.timeout(15000)});const result=await r.json();notification_test=r.ok&&result.ok?'sent':'failed'}let model_test=null;if(b.test_model===true)model_test=await model({section:'Задачи',description:'Тест: после выбора всех менеджеров виден маршрут одного. Это синтетическая проверка, обращение не создаётся.'});return json(req,{ok:true,telegram_private:!!binding&&Number(binding.chat_id)>0&&String(binding.chat_id)===String(binding.telegram_user_id),ai_configured:!!Deno.env.get('OPENAI_API_KEY'),model_test,notification_test})}
 if(!['triage','digest'].includes(b.action))return json(req,{error:'ACTION'},422);
 if(b.dry_run===true){return json(req,b.action==='digest'?await digest(true):{dry_run:true,ai_configured:!!Deno.env.get('OPENAI_API_KEY')})}
 const run=check(await svc.rpc('crm_support_claim_run_v1',{p_mode:b.action}));if(!run)return json(req,{ok:true,already_running:true});
 try{const result=b.action==='triage'?await triage():await digest(false);check(await svc.from('crm_support_runs_v1').update({status:result.errors?.length?'partial':'ok',finished_at:new Date().toISOString(),details:result}).eq('id',run));return json(req,{ok:true,...result})}catch(e){await svc.from('crm_support_runs_v1').update({status:'failed',finished_at:new Date().toISOString(),details:{error:String(e.message).slice(0,180)}}).eq('id',run);throw e}
 }catch(e){console.warn('Support failure',String(e.message).slice(0,180));return json(req,{error:'SUPPORT_REQUEST_FAILED',code:String(e.message).startsWith('SUPPORT_')?String(e.message).slice(0,140):undefined},422)}
});
