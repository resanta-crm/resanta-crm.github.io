import {timingSafeEqual} from 'node:crypto';
import {analyzeSnapshot,VERSION} from './research.mjs';

const JOBS_PER_TICK=2;
const errorCodes=new Set(['input_rpc_failed','missing_source','group_mismatch','result_rpc_failed']);
const uuidOrInteger = value => String(value??'').match(/^(?:[0-9]{1,20}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i);
const respond=(body,status=200)=>new Response(JSON.stringify(body),{
  status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'},
});

function validKey(provided,expected) {
  return typeof provided==='string' && /^[a-f0-9]{64}$/.test(provided) &&
    typeof expected==='string' && /^[a-f0-9]{64}$/.test(expected) &&
    timingSafeEqual(new TextEncoder().encode(provided),new TextEncoder().encode(expected));
}

export function rankingWorker({url,secretKey,cronKey,fetchImpl=fetch}) {
  const instance=new URL(url);
  if (instance.protocol!=='https:' || !instance.hostname.endsWith('.supabase.co') ||
      instance.username || instance.password || !secretKey || !/^[a-f0-9]{64}$/.test(cronKey??'')) {
    throw Error('ranking_worker_invalid_config');
  }
  async function rpc(name,args,code) {
    try {
      const result=await fetchImpl(new URL('/rest/v1/rpc/'+name,instance.origin),{
        method:'POST',headers:{apikey:secretKey,Authorization:'Bearer '+secretKey,
          'content-type':'application/json',Accept:'application/json'},body:JSON.stringify(args),
        signal:AbortSignal.timeout(18000),redirect:'error',
      });
      if (!result.ok) throw Error(code);
      return result.json();
    } catch {throw Error(code);}
  }
  const work=(action,payload={},code='result_rpc_failed')=>rpc('triovist_ranking_work_v2',{p_action:action,p_payload:payload},code);

  return async request=>{
    if (request.method!=='POST') return respond({status:'method_not_allowed'},405);
    if (!validKey(request.headers.get('x-resanta-research-key'),cronKey)) return respond({status:'unauthorized'},401);
    if (Number(request.headers.get('content-length'))>1024) return respond({status:'invalid_request'},400);
    let options;
    try {
      const raw=await request.text();
      if (raw.length>1024) return respond({status:'invalid_request'},400);
      options=JSON.parse(raw||'{}');
      if (!options||typeof options!=='object'||Array.isArray(options)) return respond({status:'invalid_request'},400);
    } catch {return respond({status:'invalid_request'},400);}
    let processed=0,failed=0,run_id=null,last_error=null;
    try {
      if (options.enqueue===true) {
        const requested=typeof options.source_at==='string'?new Date(options.source_at):new Date();
        if (!Number.isFinite(requested.getTime()) || requested.getTime()>Date.now()+60000) {
          return respond({status:'invalid_request'},400);
        }
        const sourceAt=typeof options.source_at==='string'?options.source_at:requested.toISOString();
        const queued=await work('enqueue',{
          source_at:sourceAt,source_key:'daily:'+requested.toISOString().slice(0,10),history:35,worker_version:VERSION,
        });
        run_id=queued?.run_id??null;
      }
      for (let i=0;i<JOBS_PER_TICK;i++) {
        const job=await work('claim',run_id?{run_id}:{});
        if (!job) break;
        if (!uuidOrInteger(job.job_id)||!job.lease_token) throw Error('result_rpc_failed');
        run_id=job.run_id;
        const lease={job_id:job.job_id,lease_token:job.lease_token};
        try {
          const snapshot=await rpc('triovist_ranking_input_v2',{
            p_category:job.category,p_subgroup:job.subgroup,p_as_of:job.source_at,
          },'input_rpc_failed');
          if (!snapshot?.portfolio?.length) throw Error('missing_source');
          const result=analyzeSnapshot(snapshot,job.source_at,{allowEmptyGroupHistory:true});
          if (result.results.length!==1||result.results[0].group.id!==job.group_id) throw Error('group_mismatch');
          const ready=result.results[0];
          await work('publish',{...lease,result:{...ready,coverage:snapshot.sources??{}}});
          processed++;
        } catch (error) {
          const code=errorCodes.has(error?.message)?error.message:'analysis_failed';
          last_error=code;
          await work('fail',{...lease,error_code:code});
          failed++;
        }
      }
      return respond({status:'ok',run_id,processed,failed,last_error});
    } catch {
      return respond({status:'worker_unavailable',run_id,processed,failed},503);
    }
  };
}
