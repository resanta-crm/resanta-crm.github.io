import {digest,epoch,keyForGroup} from './strategy-data.mjs';
import {respond,serviceRpc,validKey} from './service-rpc.mjs';
import {analyzePlan,STRATEGY_VERSION} from './strategy-analysis.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const allowedErrors=new Set(['strategy_input_failed','strategy_handoff_failed','strategy_checkpoint_failed','strategy_group_mismatch']);

export function strategyWorker({url,secretKey,cronKey,fetchImpl=fetch,now=()=>Date.now()}) {
  const rpc=serviceRpc({url,secretKey,cronKey,fetchImpl});
  const work=(action,payload={},code='strategy_checkpoint_failed')=>
    rpc('triovist_strategy_worker_v1',{p_action:action,p_payload:payload},code);

  return async request=>{
    if (request.method!=='POST') return respond({status:'method_not_allowed'},405);
    if (!validKey(request.headers.get('x-resanta-strategy-key'),cronKey)) return respond({status:'unauthorized'},401);
    if (Number(request.headers.get('content-length'))>256) return respond({status:'invalid_request'},400);
    const raw=await request.text().catch(()=>null);
    if (raw===null || !['','{}'].includes(raw.trim())) return respond({status:'invalid_request'},400);
    let updated=0,unchanged=0,failed=0,last_error=null;
    try {
      const {plans}=await work('watch',{limit:2});
      if (!Array.isArray(plans)||plans.length>2) throw Error('strategy_checkpoint_failed');
      for (const {plan,events=[],checkpoints=[],lease_token} of plans) {
        if (!uuid.test(plan?.id??'')||!uuid.test(lease_token??'')) throw Error('strategy_checkpoint_failed');
        const lease={plan_id:plan.id,lease_token};
        try {
          if (keyForGroup(plan.category,plan.subgroup)!==plan.group_id) throw Error('strategy_group_mismatch');
          const time=now(),end=epoch(plan.ends_at);
          const deadline=Number.isFinite(end)&&time>=end;
          const cutoff=deadline?plan.ends_at:new Date(time).toISOString();
          const [snapshot,handoff,model]=await Promise.all([
            rpc('triovist_strategy_input_v1',{p_category:plan.category,p_subgroup:plan.subgroup,p_as_of:cutoff},'strategy_input_failed'),
            work('handoff',{group_id:plan.group_id,cutoff},'strategy_handoff_failed'),
            rpc('triovist_listing_python_service_read_v1',{p_group_id:plan.group_id,p_cutoff:cutoff},'strategy_handoff_failed')
              .catch(()=>null),
          ]);
          if (!snapshot?.portfolio?.length) throw Error('strategy_input_failed');
          const at=epoch(cutoff);
          const published=model?.model;
          const validated=published&&Number.isFinite(epoch(model.source_at))&&Number.isFinite(epoch(model.finished_at))&&
            epoch(model.source_at)<=at&&epoch(model.finished_at)<=at&&
            (!published.group_id||published.group_id===plan.group_id);
          const target=published?.metrics?.targets?.[String(plan.target_rank)];
          const python_model=validated?{status:published.status??model.status,source_at:model.source_at,
            finished_at:model.finished_at,version:published.active_model?.version??null,
            target_rank:plan.target_rank,decision:target?.decision??null,
            qualified:target?.qualified_for_forecasts===true,
            baseline_brier:target?.baseline?.brier??null,active_brier:target?.active?.brier??null}:null;
          const report=analyzePlan(snapshot,plan,{events,checkpoints,handoff:{...handoff,python_model},now:time});
          const key=digest(JSON.stringify([STRATEGY_VERSION,plan.status,events[0]?.id??null,
            deadline,report.summary,report.actions,report.result]));
          if (!deadline&&checkpoints[0]?.checkpoint_key===key) {
            const completion=await work('touch',lease);
            if (completion.status==='unchanged') unchanged++;
          } else {
            const completion=await work('checkpoint',{...lease,checkpoint_key:key,...report,observed_at:cutoff});
            if (completion.status==='saved') updated++;
          }
        } catch (error) {
          last_error=allowedErrors.has(error?.message)?error.message:'strategy_analysis_failed';
          await work('failure',{...lease,code:last_error}).catch(()=>{});
          failed++;
        }
      }
      return respond({status:'ok',updated,unchanged,failed,last_error});
    } catch {
      return respond({status:'worker_unavailable',updated,unchanged,failed},503);
    }
  };
}
