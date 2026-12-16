import {timingSafeEqual} from 'node:crypto';

export const respond=(body,status=200)=>new Response(JSON.stringify(body),{
  status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'},
});

export function validKey(provided,expected) {
  return typeof provided==='string' && /^[a-f0-9]{64}$/.test(provided) &&
    typeof expected==='string' && /^[a-f0-9]{64}$/.test(expected) &&
    timingSafeEqual(new TextEncoder().encode(provided),new TextEncoder().encode(expected));
}

export function serviceRpc({url,secretKey,cronKey,fetchImpl=fetch}) {
  const instance=new URL(url);
  if (instance.protocol!=='https:' || !instance.hostname.endsWith('.supabase.co') ||
      instance.username || instance.password || !secretKey || !/^[a-f0-9]{64}$/.test(cronKey??'')) {
    throw Error('ranking_worker_invalid_config');
  }
  return async (name,args,code)=>{
    try {
      const result=await fetchImpl(new URL('/rest/v1/rpc/'+name,instance.origin),{
        method:'POST',headers:{apikey:secretKey,Authorization:'Bearer '+secretKey,
          'content-type':'application/json',Accept:'application/json'},body:JSON.stringify(args),
        signal:AbortSignal.timeout(18000),redirect:'error',
      });
      if (!result.ok) throw Error(code);
      return result.json();
    } catch {throw Error(code);}
  };
}
