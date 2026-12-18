import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBranchRows } from '../supabase/functions/vitebsk-branch-sales-refresh-v1/parse.mjs';

const sent = new Date('2026-12-01T22:30:00Z');
const report = [
  ['Валовая прибыль предприятия (BYN)'],
  ['Параметры:', null, 'Период: 01.12.2026 — 31.12.2026'],
  [null, null, 'Данные продаж: В валюте регл. учета с НДС'],
  ['Отбор:', null, 'Подразделение В группе из списка «Витебск»'],
  ['Контрагент', 'Декабрь 2026 г.', null, 'Руднев Александр Александрович', null, 'Александренко Александр Викторович', null, 'Азаров Кирилл Владимирович'],
  ['Номенклатура', 'Количество', 'Выручка', 'Количество', 'Выручка', 'Количество', 'Выручка', 'Количество', 'Выручка'],
  ['Триовист ООО', 2, '200,55', null, null, 2, '200,55'],
  ['ИМВБРБ ООО', 3, 300, null, null, null, null, 3, 300],
  ['Итого', 9, '900,55', 4, 400, 2, '200,55', 3, 300],
];

test('uses the full branch total, keeps channels separate and applies Minsk cutoff', () => {
  assert.deepEqual(parseBranchRows(report, sent), {
    p_day: '2026-12-02', p_source_at: sent.toISOString(), p_total: 900.55,
    p_field: 400, p_triovist: 200.55, p_imvbrb: 300,
  });
});

test('rejects other branches and filters on a client', () => {
  const replaceScope = report.with(3, ['Отбор:', null, 'Подразделение В группе из списка «Могилев»']);
  const extraFilter = [...report.slice(0, 4), ['Контрагент Равно Триовист ООО'], ...report.slice(4)];
  assert.equal(parseBranchRows(replaceScope, sent), null);
  assert.equal(parseBranchRows(extraFilter, sent), null);
});

test('keeps full turnover even when manager columns do not reconcile', () => {
  const result = parseBranchRows(report.with(8, ['Итого', 9, 800.55, 4, 400, 2, 200.55, 3, 300]), sent);
  assert.equal(result.p_total, 800.55);
  assert.equal(result.p_field, null);
});

test('rejects duplicated or empty totals and preserves an actual zero total', () => {
  assert.equal(parseBranchRows([...report, report.at(-1)], sent), null);
  assert.equal(parseBranchRows(report.with(8, ['Итого', 9, '']), sent), null);
  assert.equal(parseBranchRows(report.with(8, ['Итого', 0, 0]), sent).p_total, 0);
});

import { parseUnifiedRows,worksheetIndent } from '../supabase/functions/vitebsk-branch-sales-refresh-v1/unified.mjs';
import { attachClientIds,missingClients } from '../supabase/functions/vitebsk-branch-sales-refresh-v1/clients.mjs';

test('detail fallback reconciles all three managers and Triovist, preserving SKU groups and returns',()=>{
 const rows=[
  ['Валовая прибыль предприятия (BYN)'],['Параметры:',null,'Период: 01.12.2026 - 31.12.2026'],
  [null,null,'Данные продаж: В валюте регл. учета с НДС'],['Отбор:',null,'Подразделение В группе из списка «Витебск»'],
  ['Контрагент','Декабрь 2026 г.',null,'Руднев',null,'Ачинович',null,'Шкуран',null,'Александренко'],
  ['Номенклатура','Количество','Выручка','Количество','Выручка','Количество','Выручка','Количество','Выручка','Количество','Выручка'],
  ['Триовист ООО',2,100,null,null,null,null,null,null,2,100],
  ['Инструмент',2,100,null,null,null,null,null,null,2,100],
  ['Дрели',2,100,null,null,null,null,null,null,2,100],
  ['Дрель А',2,100,null,null,null,null,null,null,2,100],['72/1/1'],
  ['Клиент А',2,28,2,30,1,8,-1,-10],['Инструмент',2,28,2,30,1,8,-1,-10],
  ['Ключи',2,28,2,30,1,8,-1,-10],['Ключ А',2,28,2,30,1,8,-1,-10],['73/1/1'],
  ['Итого',4,128,2,30,1,8,-1,-10,2,100],
 ];
 const styles='<cellXfs count="5"><xf/><xf><alignment indent="2"/></xf><xf><alignment indent="4"/></xf><xf><alignment indent="6"/></xf><xf><alignment indent="8"/></xf></cellXfs>';
 const sheet='<sheetData>'+[7,8,9,10,11,12,13,14,15,16].map((r,i)=>`<c r="A${r}" s="${i%5}"/>`).join('')+'</sheetData>';
 const indents=worksheetIndent(styles,sheet);
 const result=parseUnifiedRows(rows,indents);
 assert.equal(result.field.length,3);assert.equal(result.fieldRevenue,28);assert.equal(result.triRevenue,100);
 assert.deepEqual(result.field.map(r=>[r.manager_name,r.qty,r.revenue]),[['Руднев',2,30],['Ачинович',1,8],['Шкуран',-1,-10]]);
 assert.deepEqual(result.tri,[{category:'Инструмент',subgroup:'Дрели',product:'Дрель А',sku:'72/1/1',qty:'2.000',revenue:'100.00'}]);
 const corrupted=structuredClone(rows);corrupted[11][4]=39;
 assert.throws(()=>parseUnifiedRows(corrupted,indents),/detail_client_total_mismatch/);
});

test('fallback uses an active unique alias and excludes VIP or ambiguous names from auto-creation',()=>{
 const rows=[{client_name:'Старое имя ООО',manager_name:'Руднев'},{client_name:'Сеть ООО',manager_name:'Руднев'},{client_name:'Новая организация',manager_name:'Шкуран'}];
 const clients=[{id:'one',name:'Наша точка'},{id:'old',name:'Старое имя ООО',is_archived:true}];
 const aliases=[{client_id:'one',alias_name:'Старое имя ООО'}];
 attachClientIds(rows,clients,aliases);assert.equal(rows[0].client_id,'one');assert.equal(rows[1].client_id,null);
 assert.deepEqual(missingClients(rows,clients,aliases,[{client_name:'Сеть ООО',active:true}]).map(c=>c.name),['Новая организация']);
});
