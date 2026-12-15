import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const source = name => readFileSync(new URL('../assets/'+name,import.meta.url),'utf8');
const excel = source('crm-vip-assortment-excel.js');
const report = source('crm-vip-assortment.js');

function grid() {
  const rows=Array.from({length:15},()=>Array(31).fill(null));
  rows[0][0]='Филиал';rows[0][3]='Витебск';
  rows[1][0]='Наименование клиента';rows[1][3]='Бензоленд';
  rows[4][0]='Дата составления';rows[4][3]='2026-06-30';
  rows[6][0]='За какой период взята информация';rows[6][3]='2026-05-31 - 2026-06-30';
  rows[10][0]='Группа товара';rows[10][5]='Всего СКЮ на полке (нас и конкурентов)';
  rows[11][7]='Доля (итого)';rows[11][9]='СКЮ на полке';
  rows[12][0]='Генераторы';rows[12][5]=6;rows[12][7]=0.22;rows[12][9]=1;
  rows[13][0]='Компрессоры';rows[13][5]=3;
  rows[14][5]=9;rows[14][9]=1;
  return rows;
}

test('preserves the source period and treats reported sales share and shelf ratio independently',()=>{
  const root={};
  runInNewContext(excel,{window:root});
  const parse=root.crmVipAssortmentExcel.parse;
  const data=parse(grid());
  assert.equal(data.counted_on,'2026-06-30');
  assert.equal(data.period_start,'2026-05-31');
  assert.equal(data.rows[0].sales_share,0.22);
  assert.equal(data.rows[0].shelf_share,1/6);
  assert.equal(data.rows[1].sales_share,null);
  assert.equal(data.rows[1].shelf_share,0);
  assert.equal(data.rows[1].ours_from_total,true);
  assert.equal(data.summary.total_reconciled,true);
  assert.equal(root.crmVipAssortmentExcel.entityKey('Бензоленд ЧТУП'),'бензоленд');
  const incomplete=grid();incomplete[14][9]=2;
  const partial=parse(incomplete);
  assert.equal(partial.rows[1].shelf_share,null);
  assert.equal(partial.summary.unresolved_shares,1);
  assert.equal(partial.summary.total_reconciled,false);
});

test('renders sales, SKU and matched source shares in the same row, with historical data labeled',async()=>{
  const {parseHTML}=await import(process.env.CRM_DOM_MODULE||'linkedom');
  const {window,document}=parseHTML('<html><body><main id="page-vip" class="active"><div id="vip-assortment-coverage"></div><div class="vipa-card"></div></main></body></html>');
  const actor={id:'manager'};
  const group={category:'Электрогенераторы', revenue_prev:100,revenue_cur:140,
    subgroups:new Map([['Бензиновые',{subgroup:'Бензиновые',revenue_prev:100,revenue_cur:140,
      items:new Map([
        ['before',{product:'Генератор A',sku:'A',qty_prev:1,revenue_prev:100}],
        ['after',{product:'Генератор B',sku:'B',qty_cur:1,revenue_cur:140}],
      ]),
    }]])};
  const dbReport={id:'id-1',client_id:'client',partner_name:'Бензоленд ЧТУП',point_id:null,
    source_filename:'test.xlsx',created_at:'2026-07-01',counted_on:'2026-06-30',
    period_start:'2026-05-31',period_end:'2026-06-30',summary:null,rows:null};
  const db={from:()=>({
    select(columns){
      if (columns==='rows') return {eq:()=>({single:async()=>({data:{rows:dbReport.rows}})})};
      return {order:()=>({order:()=>({limit:async()=>({data:[dbReport]})})})};
    },
  })};
  const globals={window,document,db,currentUser:actor,currentProfile:actor};
  runInNewContext(excel,globals);
  Object.assign(dbReport,window.crmVipAssortmentExcel.parse(grid()));
  runInNewContext(report,globals);
  const api=window.crmVipAssortment;
  await api.refresh();
  const summary={client_name:'Бензоленд ЧТУП',matched:{id:'client'},revenue_prev:100,revenue_cur:140};
  const period={hasPrevious:true,comparable:true,currentFrom:'2026-01-01',currentTo:'2026-06-30'};
  const root=document.querySelector('.vipa-card');
  api.init(root,summary,{categories:[group],period});
  await new Promise(resolve=>setImmediate(resolve));
  const row=root.querySelector('summary.vipa-row');
  assert.match(row.textContent,/Электрогенераторы/);
  const [sales,sku]=row.querySelectorAll('.vipa-metric');
  assert.deepEqual([...sales.querySelectorAll('span')].map(e=>e.textContent),['100','140','+40\u00a0%']);
  assert.deepEqual([...sku.querySelectorAll('span')].map(e=>e.textContent),['1','1','0']);
  const cells=row.querySelectorAll('.vipa-share > div');
  assert.equal(cells[0].textContent,'На полке16,7\u00a0%');
  assert.equal(cells[1].textContent,'В продажах клиента22\u00a0%');
  assert.match(root.querySelector('.vipa-source-bar p').textContent,
    /часть продаж по группе приходится на наши товары с 31\.05\.2026 по 30\.06\.2026/);
  assert.equal(root.querySelectorAll('.vipa-source th[scope="col"]').length,4);
  assert.equal(root.querySelectorAll('.vipa-source tbody tr').length,dbReport.summary.totals.length+dbReport.rows.length);
  assert.ok(root.querySelector('[data-vipa-download]'));
  assert.doesNotMatch(root.textContent,/SKU в продажах 1С|Все строки Excel|test\.xlsx/);
  assert.match(api.statusBadge(summary,period),/Доли · 30.06.2026/);
  assert.match(api.statusBadge(summary,{...period,currentFrom:'2026-12-01',currentTo:'2026-12-15'}),/Нет долей за период/);
});
