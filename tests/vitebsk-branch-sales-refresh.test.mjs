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
