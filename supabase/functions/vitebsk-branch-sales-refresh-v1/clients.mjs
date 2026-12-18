// Match the Python importer's legal-name and alias rules; an ambiguous name must
// never be attached to a chosen customer just because it has similar spelling.
const legalForms=new Set(['ооо','одо','уп','чуп','чтуп','чпуп','чтпуп','ип','оао','зао','учп','чп','тт','головной']);
const legalPattern=/(?:^|[\s,;/]+)(ООО|ОДО|УП|ЧУП|ЧТУП|ЧПУП|ЧТПУП|ИП|ОАО|ЗАО|УЧП|ЧП)\s+/gi;
const normalized=value=>String(value??'').trim().toLowerCase().replace(/[«»"'.,()\-–—]/g,' ').split(/\s+/).filter(t=>t&&!legalForms.has(t)).join(' ');
const exact=value=>String(value??'').trim().toLowerCase().replaceAll('ё','е').replace(/[^0-9a-zа-я]+/g,' ').trim().replace(/\s+/g,' ');
const canonical=value=>normalized(value).replaceAll('ё','е').replace(/[^a-zа-я0-9]+/g,'');
const near=(a,b)=>a&&b&&(a===b||a.length>=6&&b.length>=6&&(a.includes(b)||b.includes(a)));
export function clientVariants(client,aliases=[]){
  const name=String(client.name||'').trim(),names=[name];
  const packed=String(client.assortment||'').match(/\[\[CRM_ALIASES:([^\]]*)\]\]\s*$/);
  if(packed)try{const decoded=JSON.parse(decodeURIComponent(packed[1]));if(Array.isArray(decoded))names.push(...decoded);}catch{ /* legacy invalid alias remains ignored */ }
  const starts=[...name.matchAll(legalPattern)].map(m=>m.index+m[0].indexOf(m[1]));
  if(starts.length>1)for(let i=0;i<starts.length;i++)names.push(name.slice(starts[i],starts[i+1]).replace(/^[ ,;/]+|[ ,;/]+$/g,''));
  for(const entry of aliases)if(entry.client_id===client.id)names.push(entry.alias_name);
  return [...new Set(names.filter(Boolean))];
}
function add(map,key,id){if(!key)return;if(!map.has(key))map.set(key,new Set());map.get(key).add(id);}
export function attachClientIds(rows,clients,aliases){
  const strict=new Map(),normal=new Map();
  for(const c of clients){
    if(c.is_archived||c.to_delete)continue;
    for(const n of clientVariants(c,aliases)){add(strict,exact(n),c.id);add(normal,canonical(n),c.id);}
  }
  const unique=ids=>ids?.size===1?[...ids][0]:null;
  for(const row of rows)row.client_id=unique(strict.get(exact(row.client_name)))||unique(normal.get(canonical(row.client_name)))||null;
  return rows;
}
export function missingClients(rows,clients,aliases,vipMembership){
  const known=clients.flatMap(c=>clientVariants(c,aliases)).map(normalized).filter(Boolean);
  const protectedKeys=new Set(['триовист',...vipMembership.filter(v=>v.active===true).map(v=>canonical(v.client_name))]);
  const pending=[],seen=new Set();
  for(const row of rows){
    const norm=normalized(row.client_name);
    if(!norm||seen.has(norm)||protectedKeys.has(canonical(row.client_name))||known.some(n=>near(norm,n)))continue;
    seen.add(norm);pending.push({name:row.client_name.trim(),manager_name:row.manager_name,client_status:'Рабочий',auto_created:true,created_from:'1С: продажи',reviewed:false});
  }
  return pending;
}
export function vipRows(rows,clients,aliases,definitions){
  const names=[...new Set(definitions.map(v=>normalized(v.client_name)).filter(Boolean))];
  const ids=new Set(clients.filter(c=>clientVariants(c,aliases).map(normalized).some(n=>names.some(v=>near(n,v)))).map(c=>c.id));
  return rows.filter(r=>ids.has(r.client_id)||names.some(n=>near(normalized(r.client_name),n)));
}
