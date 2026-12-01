import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const index=read('index.html'),core=read('assets/01-crm-core.js');
const agg=read('assets/113-analytics-aggregates-v236342.js');
const dash=read('assets/187-abc-director360-v1.js');
const sql=read('docs/abc360_fast_rpc_v1.sql');
const filters=read('assets/186-abc-periods-v1.js');
const gps=read('assets/124-gps-director-report-v236427.js');
test('ABC 360 loads after core and server aggregate; unrelated navigations stay intact',()=>{
 assert.match(index,/assets\/187-abc-director360-v1\.js\?v=20261109-manager-tabs-fix2/);
 assert.ok(index.indexOf('assets/01-crm-core.js')<index.indexOf('assets/113-analytics-aggregates-v236342.js'));
 assert.ok(index.indexOf('assets/113-analytics-aggregates-v236342.js')<index.indexOf('assets/187-abc-director360-v1.js'));
 assert.match(index,/id="page-abc"/);
 for(const name of ['nav-sales','nav-abc','nav-tasks','nav-vip'])assert.ok(index.includes(name),name);
});
test('ABC uses optimized live SQL function and safe prior-month normalization',()=>{
 assert.match(agg,/db\.rpc\('crm_abc_slice_v20261109'/);
 assert.match(sql,/FUNCTION public\.crm_abc_slice_v20261109/);
 assert.match(sql,/where ph\.month = any\(p\.all_month_dates\)/);
 assert.doesNotMatch(sql,/where to_char\(ph\.month,'YYYY-MM'\)=any/);
 assert.match(sql,/firsts as materialized/);
 assert.doesNotMatch(sql,/join item_keys k/);
 assert.match(sql,/REVOKE ALL ON FUNCTION .* FROM PUBLIC,anon/);
 assert.match(sql,/GRANT EXECUTE ON FUNCTION .* TO authenticated,service_role/);
});
test('ABC SKU reconciliation displays R, and absent stock is not zero',()=>{
 assert.match(filters,/g\.counts\.R/);
 assert.match(filters,/if\(qty===undefined\).*нет данных об остатке/);
 assert.match(filters,/function abcLatestVitebskStock/);
 assert.match(filters,/window\.RESANTA_ABC360\?\.render\(\{scope,group,subgroup/);
});
test('ABC 360 stays confined to ABC page and offers two exports and the shared calendar',()=>{
 assert.match(dash,/#page-abc\.abc360-on/);
 assert.match(dash,/id='abc360-root'/);
 assert.match(dash,/existing ABC \+ 1C/);
 assert.match(dash,/readOnly:true/);
 assert.doesNotMatch(dash,/db\.(?:from|rpc|insert|update|delete)\(/);
 assert.match(core,/function exportABCToCsv\(\)/);
 assert.doesNotMatch(index,/goPage\('tasks','Задачи ИИ'\)/);
 assert.match(index,/exportABCToXlsx/);
 assert.match(filters,/controls\.monthCalendar\(dialog/);
 assert.match(index,/window\.abc360DebouncedSearch\?abc360DebouncedSearch\(\):renderABC\(\)/);
});

test('All managers returns a real dataset and manager filter is indexed by sale month',()=>{
 assert.match(sql,/p\.manager_name is null or lower\(p\.manager_name\)='all'/);
 assert.match(sql,/b\.sale_month=any\(p\.current_dates\)/);
 assert.match(sql,/b\.sale_month=any\(p\.previous_dates\)/);
 assert.match(agg,/pending=new Map\(\)/);
 assert.match(agg,/if\(pending\.has\(k\)\)return pending\.get\(k\)/);
 assert.match(agg,/requestId!==abcRequestVersion/);
 assert.match(index,/id="abc-manager"/);
 assert.match(dash,/abcScopeChanged\(false\)/);
});
test('Sidarovich GPS director uses resilient delegated click without changing access controls',()=>{
 assert.match(gps,/const ALLOWED=new Set\(\['payushin_ar@resanta\.ru','sidarovich_kn@resanta\.ru'\]\)/);
 assert.match(gps,/const allowed=\(\)=>profile\(\)\?\.role==='boss'&&ALLOWED\.has\(email\(\)\)/);
 assert.match(gps,/const existing=document\.getElementById\('gps-director-view-v236427'\)/);
 assert.match(gps,/const director=e\.target\.closest\?\.\('#gps-tab-director-v236427'\)/);
 assert.match(gps,/setMode\(director\?'director':'route'\)/);
 assert.doesNotMatch(gps,/tabs\.querySelector\('#gps-tab-director-v236427'\)\.addEventListener\('click'/);
 assert.match(index,/124-gps-director-report-v236427\.js\?v=20261109-decisions1&fix=sidarovich-tabs2/);
});

test('ABC fast filter transitions reuse compiled snapshots and do not call the RPC for local group/class/search',()=>{
 assert.match(agg,/ABC_TTL=300000/);
 assert.match(agg,/if\(!force&&k===lastAbcKey&&allPurchaseHistory===lastAbcRows\)return true/);
 assert.match(agg,/const managerKey=p.scope==='branch'\?'all':p.manager/);
 assert.match(agg,/const viewer=String\(currentProfile/);
 assert.match(agg,/abcCompiled=new Map/);
 assert.match(dash,/installCatalogGenerationGuard/);
 assert.match(dash,/window\.abcBuildCatalogSkuMap=wrapper/);
 assert.match(dash,/'abc-period-from','abc-period-to','abc-scope','abc-manager'/);
 assert.match(dash,/event\.stopPropagation\(\)/);
 assert.match(dash,/if\(window\.crmFastAbcCurrentReady\?\.\(\)\)\{renderABC\(\);return;\}/);
 assert.match(dash,/clearTimeout\(filterTimer\)/);
 assert.match(dash,/if\(id==='abc-client-search'\)/);
 assert.doesNotMatch(core,/installCatalogGenerationGuard/);
});
