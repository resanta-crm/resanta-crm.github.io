import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

Deno.serve(async (req: Request) => {
  const secret=req.headers.get('x-crm-cleanup');
  if(req.method!=='POST'||!secret)return new Response('Unauthorized',{status:401});
  const supabase=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
  const {data:paths,error}=await supabase.rpc('crm_year_export_expired_v1',{p_secret:secret});
  if(error)return new Response('Unauthorized',{status:403});
  if(!Array.isArray(paths))return new Response('Cleanup list unavailable',{status:500});
  let count=0;
  for(let i=0;i<paths.length;i+=100){
    const {error:removeError}=await supabase.storage.from('crm-year-exports').remove(paths.slice(i,i+100));
    if(removeError)return new Response('Cleanup failed',{status:500});
    count+=paths.slice(i,i+100).length;
  }
  return Response.json({deleted:count});
});
