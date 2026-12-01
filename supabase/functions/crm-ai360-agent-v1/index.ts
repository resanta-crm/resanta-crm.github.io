// RESANTA AI Agent 360 - isolated unified entry point, phase 1.
// Authentication and data scope are checked HERE and AGAIN in the existing
// independently reviewed director/staff dialog gateways.
// No service-role CRM reads, direct SQL, generic LLM tools, or write actions.
import {createClient} from 'npm:@supabase/supabase-js@2.56.0';
import {agentPrincipal,agentCapabilities,normalizeAgentRequest,agentGreeting} from './contract.mjs';
import {classifyAgentQuestion,runFreeConversation} from './conversation.mjs';
import {historyAction,historyEnabled,saveHistoryTurn,recentFreeMemory} from './history.mjs';
import {readMeetingContext} from './meeting-context.mjs';
import {controlCenterPlanRequest,readControlCenterPlan} from './control-center.mjs';
import {prepareRouteRequest} from './route-tasks.mjs';
import {selectedTaskQuestion} from './task-context.mjs';
import {weatherRequest,weatherReply} from './weather.mjs';
import {clientSalesRequest,readClientSales} from './client-sales.mjs';

const ORIGINS=new Set(['https://resanta-crm.by','https://www.resanta-crm.by']);
const headers=origin=>({
 'Access-Control-Allow-Origin':ORIGINS.has(origin||'')?origin:'https://resanta-crm.by',
 'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type',
 'Access-Control-Allow-Methods':'POST,OPTIONS',
 'Vary':'Origin',
 'Content-Type':'application/json; charset=utf-8',
 'Cache-Control':'no-store'
});
const reply=(req,result,status=200)=>new Response(JSON.stringify(result),{
 status,headers:headers(req.headers.get('Origin'))
});
const fault=(req,error,status)=>reply(req,{error,read_only:true,answer_verified:false},status);

Deno.serve(async req=>{
 const origin=req.headers.get('Origin');
 if(origin&&!ORIGINS.has(origin))return fault(req,'origin_not_allowed',403);
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:headers(origin)});
 if(req.method!=='POST')return fault(req,'method_not_allowed',405);
 const auth=String(req.headers.get('Authorization')||'');
 if(!/^Bearer \S+$/.test(auth))return fault(req,'not_authorized',401);
 const token=auth.slice(7);
 if(token.length<15||token.length>6000)return fault(req,'not_authorized',401);
 const url=Deno.env.get('SUPABASE_URL')||'';
 const svcKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
 const anon=Deno.env.get('SUPABASE_ANON_KEY')||'';
 if(!url||!svcKey||!anon)return fault(req,'service_unavailable',503);
 const svc=createClient(url,svcKey,{auth:{persistSession:false,autoRefreshToken:false}});
 const session=await svc.auth.getUser(token).catch(()=>null);
 const user=session?.data?.user;
 if(!user?.id)return fault(req,'not_authorized',401);
 // Immutable roles must match this authenticated user. Never use user_metadata.
 // PostgrestBuilder is PromiseLike (thenable), NOT a Promise: it has no .catch().
 // Await the query first, then handle actual transport failures explicitly.
 let profile;
 try{
  profile=await svc.from('users').select('id,name,role,region,access_scope,email')
   .eq('id',user.id).maybeSingle();
 }catch{return fault(req,'profile_unavailable',503);}
 if(!profile||profile.error)return fault(req,'profile_unavailable',503);
 const principal=agentPrincipal(user.id,profile.data,user);
 if(!principal)return fault(req,'agent_access_not_enabled',403);
 let input;
 try{
  const body=await req.text();
  if(body.length>24000)return fault(req,'request_too_large',413);
  input=JSON.parse(body);
 }catch{return fault(req,'invalid_request',400);}
 // All history actions are scoped exclusively to this authenticated user.
 // Other staff, including directors, cannot query a different user's journal.
 if(typeof input?.action==='string'&&input.action.startsWith('history:')){
  const h=await historyAction(svc,user.id,input.action,input);
  if(h.error)return fault(req,h.error,h.status||400);
  return reply(req,h);
 }
 // Server-side rollout cannot silently depend on an old browser bundle or URL.
 if(input?.action!=='capabilities')
  input={...input,protocol:'lera_dialogue_v2'};
 const parsed=normalizeAgentRequest(input,principal);
 if(parsed.error)return fault(req,parsed.error,parsed.error==='not_authorized'?403:400);
 if(parsed.action==='capabilities'){
  const h=await historyEnabled(svc,user.id);
  return reply(req,{...agentCapabilities(principal),history_enabled:h.enabled===true,
   history_retention_days:30,history_audio_saved:false,dialogue_protocol:'lera_dialogue_v2'});
 }
 if(input.workspace_v1===true)parsed.payload.workspace_v1=true;
 const taskCaller=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Minsk',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const question=input.question;
 const utterance=question.split(/\nКонтекст (?:интерфейса|карточки клиента), не подтверждение цифр:/iu,1)[0];
 const memory=parsed.payload.memory;
 const weather=weatherRequest(utterance,memory,profile.data.region);
 const sales=weather?null:clientSalesRequest(utterance,memory,today);
 if(weather||sales){
  const result=weather
   ?await weatherReply(svc,weather)
   :await readClientSales({caller:taskCaller,svc,principal,profile:profile.data,request:sales})
    .catch(()=>({answer:'Отчёт 1С сейчас недоступен. Попробуй позже.',answer_verified:false,memory}));
  const stored=await saveHistoryTurn(svc,user.id,{mode:weather?'chat':'crm',question,answer:result.answer,
   answerVerified:result.answer_verified});
  return reply(req,{...result,brief:result.answer,protocol:'lera_dialogue_v2',
   agent:'resanta_ai_agent360_v1',route_tier:principal.tier,role:principal.tier,
   scope:principal.tier==='triovist_category'?'Триовист / 21vek.by':'Витебск',
   mode:principal.tier==='network_director'?'ai360_shared_core_v1':'staff_ai360_shared_core_v1',
   subject_manager:['field_manager','triovist_category'].includes(principal.tier)?profile.data.name:'',
   domains_used:sales&&result.answer_verified?['sales']:[],as_of:sales?.date?.to||today,
   answer_source:weather?'met_norway_locationforecast':'1c_field_sales',
   read_only:true,writes_enabled:false,history_saved:stored.saved,
   history_enabled:stored.enabled===true,history_turn_id:stored.turn_id||null});
 }
 try{
  const routeRequest=await prepareRouteRequest(taskCaller,input,profile.data,today);
  if(routeRequest)return reply(req,{...routeRequest,agent:'resanta_ai_agent360_v1',route_tier:principal.tier});
 }catch(e){return fault(req,String(e.message||'route_context_unavailable'),503);}
 const taskQuestion=input.task_context?selectedTaskQuestion(input):null;
 if(taskQuestion){
  try{
   const result=await fetch(url+'/functions/v1/crm-tasks-assistant-v4',{method:'POST',headers:{Authorization:auth,apikey:anon,'Content-Type':'application/json'},body:JSON.stringify(taskQuestion),signal:AbortSignal.timeout(45000)});
   const data=await result.json();if(!result.ok||data.error)return fault(req,data.error||'task_context_unavailable',result.status);
   const stored=await saveHistoryTurn(svc,user.id,{mode:'crm',question:input.question,answer:data.answer,answerVerified:false});
   return reply(req,{...data,protocol:'lera_dialogue_v2',read_only:true,agent:'resanta_ai_agent360_v1',route_tier:principal.tier,mode:'task_context_v4',writes_enabled:false,history_saved:stored.saved});
  }catch{return fault(req,'task_context_unavailable',503);}
 }
 // Calendar context is owner-scoped and uses only server-created preparation records.
 if(input.meeting_context){
  const calendar=await readMeetingContext(svc,user,profile.data,input.meeting_context,today);
  if(calendar.error)return fault(req,calendar.error,403);
  parsed.payload.memory={...parsed.payload.memory,month:calendar.month};
  if(principal.tier!=='network_director')parsed.payload.month=calendar.month;
  // Detailed business questions retain the original scoped tool gateway and their own subject.
  // Meeting explanations consume only the selected preparation, never inject its names into routing.
  const calendarCommand=/^(?:лера[,\s]+)?(?:(?:пожалуйста|можешь|можно|давай|прошу|мне|нам)\s+){0,3}(?:создай|создать|назначь|назначить|запланируй|запланировать|перенеси|перенести|отмени|отменить|сохрани|сохранить|запиши|записать|напомни)\s/iu.test(input.question);
  if(!calendarCommand&&/совещан|повестк|приоритет|подготов|что.{0,20}обсуд|^а?\s*почему|итог.{0,15}встреч/iu.test(input.question)){
   const answer=await runFreeConversation({svc,userId:user.id,question:input.question,
    history:parsed.payload.history,meetingFacts:calendar.text,apiKey:Deno.env.get('OPENAI_API_KEY')||''});
   if(answer.error)return fault(req,answer.error,answer.status||503);
   const stored=await saveHistoryTurn(svc,user.id,{mode:'crm',question:input.question,answer:answer.answer,answerVerified:false});
   return reply(req,{...answer,protocol:'lera_dialogue_v2',agent:'resanta_ai_agent360_v1',route_tier:principal.tier,
    memory:parsed.payload.memory,writes_enabled:false,history_saved:stored.saved});
  }
 }
 // Ordinary conversation is explicitly isolated from CRM reads. Every caller is
 // still authenticated, identity-scoped and metered before contacting OpenAI.
 if(input.protocol!=='lera_dialogue_v2'&&classifyAgentQuestion(input.question,{history:parsed.payload.history,
     memory:parsed.payload.memory})==='chat'){
  // Persisted history is read for the SAME user only, and chat-mode turns
  // cannot carry previous CRM client figures into general conversation.
  const memory=await recentFreeMemory(svc,user.id);
  const conversation=await runFreeConversation({
   svc,userId:user.id,question:input.question,
   history:memory.history.length?memory.history:parsed.payload.history,
   feedback:memory.feedback,
   apiKey:Deno.env.get('OPENAI_API_KEY')||''
  });
  if(conversation.error)return fault(req,conversation.error,conversation.status||503);
  const stored=await saveHistoryTurn(svc,user.id,{mode:'chat',
   question:input.question,answer:conversation.answer,answerVerified:false});
  return reply(req,{
   ...conversation,agent:'resanta_ai_agent360_v1',
   route_tier:principal.tier,greeting:agentGreeting(principal),writes_enabled:false,
   history_saved:stored.saved,history_enabled:stored.enabled===true,
   history_turn_id:stored.turn_id||null
  });
 }

 // This one deterministic UI-card explanation uses the caller's JWT and the
 // exact same existing RPCs as the screen. No service-role financial reads.
 const card=controlCenterPlanRequest(input,principal,profile.data);
 if(card){
  const claim=await svc.rpc('crm_ai360_core_claim_v2',{p_user_id:user.id,p_reserve_rub:0.01});
  if(claim.error)return fault(req,'budget_meter_unavailable',503);
  if(claim.data?.allowed!==true)return fault(req,'budget_limit_reached',429);
  const caller=createClient(url,anon,{global:{headers:{Authorization:auth}},
   auth:{persistSession:false,autoRefreshToken:false}});
  const result=await readControlCenterPlan(caller,card);
  const finish=await svc.rpc('crm_ai360_core_finish_v2',{p_claim_id:claim.data.claim_id,
   p_actual_rub:0,p_input_tokens:0,p_output_tokens:0,p_rounds:0,p_status:result.error?'failed':'ok'});
  if(finish.error||finish.data?.ok!==true)return fault(req,'budget_settlement_unavailable',503);
  if(result.error)return fault(req,result.error,result.status||503);
  const stored=await saveHistoryTurn(svc,user.id,{mode:'crm',question:card.question,
   answer:result.answer,answerVerified:true});
  return reply(req,{...result,agent:'resanta_ai_agent360_v1',route_tier:principal.tier,
   mode:principal.tier==='network_director'?'ai360_shared_core_v1':'staff_ai360_shared_core_v1',
   scope:'Витебск',role:principal.tier,subject_manager:card.field?profile.data.name:'',
   memory:{...parsed.payload.memory,month:card.month},greeting:agentGreeting(principal),writes_enabled:false,
   history_saved:stored.saved,history_enabled:stored.enabled===true,history_turn_id:stored.turn_id||null});
 }
 // The existing gateways own their rate limits, cost claims, query guards, and
 // policy enforcement. Never call them with service-role credentials.
 let upstream;
 try{
  upstream=await fetch(url+'/functions/v1/'+parsed.endpoint,{
   method:'POST',
   headers:{
    'Authorization':'Bearer '+token,
    'apikey':anon,
    'Content-Type':'application/json'
   },
   body:JSON.stringify(parsed.payload),
   signal:AbortSignal.timeout(26000)
  });
 }catch{return fault(req,'agent_upstream_timeout',503);}
 let result;
 try{result=await upstream.json();}catch{return fault(req,'agent_invalid_upstream',503);}
 if(!result||typeof result!=='object'||Array.isArray(result))
  return fault(req,'agent_invalid_upstream',503);
 // Keep the upstream's exact answer_verified/read_only semantics. Do not
 // upgrade an LLM-generated answer to a verified factual answer.
 const sourceNames=key=>[...new Set((Array.isArray(result[key])?result[key]:[])
  .filter(name=>typeof name==='string'&&principal.domains.includes(name)))];
 const sourceMeta={...(Array.isArray(result.failed_domains)?{failed_domains:sourceNames('failed_domains')}:{}),
  ...(Array.isArray(result.partial_sources)?{partial_sources:sourceNames('partial_sources')}:{})};
 if(!upstream.ok)return reply(req,{error:typeof result.error==='string'?result.error.slice(0,90):
  'agent_upstream_unavailable',read_only:true,answer_verified:false,...sourceMeta},
  upstream.status>=400&&upstream.status<600?upstream.status:503);
 const stored=await saveHistoryTurn(svc,user.id,{mode:'crm',
  question:input.question,answer:String(result.answer||result.brief||''),
  answerVerified:result.answer_verified===true});
 return reply(req,{
  ...result,...sourceMeta,
  ...(input.protocol==='lera_dialogue_v2'?{protocol:'lera_dialogue_v2'}:{}),
  agent:'resanta_ai_agent360_v1',
  route_tier:principal.tier,
  read_only:true,
  greeting:agentGreeting(principal),
  writes_enabled:false,
  history_saved:stored.saved,history_enabled:stored.enabled===true,
  history_turn_id:stored.turn_id||null
 });
});
