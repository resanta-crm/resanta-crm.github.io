import {analyzeSnapshot,VERSION} from './research.mjs';
import {respond,serviceRpc,validKey} from './service-rpc.mjs';

const JOBS_PER_TICK=2;
const errorCodes=new Set(['input_rpc_failed','missing_source','group_mismatch','result_rpc_failed']);
const uuidOrInteger = value => String(value??'').match(/^(?:[0-9]{1,20}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i);
export function rankingWorker({url,secretKey,cronKey,fetchImpl=fetch,includeStrategy=false}) {
  const rpc=serviceRpc({url,secretKey,cronKey,fetchImpl});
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
          const args={p_category:job.category,p_subgroup:job.subgroup,p_as_of:job.source_at};
          let snapshot;
          if (includeStrategy) {
            try {
              const [input,feedback]=await Promise.all([
                rpc('triovist_strategy_input_v1',args,'input_rpc_failed'),
                rpc('triovist_strategy_worker_v1',{p_action:'feedback',p_payload:{group_id:job.group_id,limit:20}},'result_rpc_failed'),
              ]);
              snapshot={...input,pilot_feedback:feedback.items??[]};
            } catch {
              const fallback=await rpc('triovist_ranking_input_v2',args,'input_rpc_failed');
              snapshot={...fallback,market_scope_map:{},sources:{...fallback.sources,strategy_context:'unavailable'}};
            }
          } else {
            snapshot=await rpc('triovist_ranking_input_v2',args,'input_rpc_failed');
          }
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
