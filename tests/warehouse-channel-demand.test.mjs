import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const asset = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const sandbox = { window: {}, document: {} };
runInNewContext(asset('assets/321-warehouse-channel-demand-v1.js'), sandbox);
const { allowed, tabs, parseText, rowsFromWorkbook } = sandbox.window.crmWarehouseDemandV1;
const plain = value => JSON.parse(JSON.stringify(value));

test('tab rights match the two manager channels and leadership', () => {
  const boss = { id: 'a', role: 'boss' };
  const triovist = { id: 'b', role: 'manager', access_scope: 'triovist' };
  const field = { id: 'c', role: 'manager', email: 'achinovich_e@resanta.ru' };
  const office = { id: 'd', role: 'office_manager' };
  const modes = actor => plain(tabs(actor)).map(([mode]) => mode);
  assert.deepEqual(modes(boss), ['chekhov', 'triovist', 'field']);
  assert.deepEqual(modes(triovist), ['chekhov', 'triovist']);
  assert.deepEqual(modes(field), ['chekhov', 'field']);
  assert.deepEqual(modes(office), ['chekhov']);
  assert.deepEqual(modes({ id: 'e', role: 'auditor_pending' }), []);
  assert.equal(allowed('order', boss), true);
  assert.equal(allowed('order', triovist), false);
  assert.equal(allowed('order', field), false);
});

test('manual entry and Excel paste retain the original SKU and additive quantities', () => {
  const rows = parseText("Наш артикул\tКоличество\n'74/2/1\t10\n74 / 2 / 1;10\n01/02 5");
  assert.deepEqual(plain(rows), [
    { sku: '74/2/1', qty: 10 },
    { sku: '74/2/1', qty: 10 },
    { sku: '01/02', qty: 5 }
  ]);
  assert.throws(() => parseText('74/2/1\t-5'), /Строка 1/);
  assert.throws(() => parseText('74/2/1\t5,5'), /Строка 1/);
  assert.throws(() => parseText('Артикул\tКоличество'), /хотя бы один/);
});

test('Excel sheet and column position follow the demand headers', () => {
  const workbook = {
    SheetNames: ['Вводная', 'Заявка'],
    Sheets: {
      'Вводная': [['Титул']],
      'Заявка': [['Несколько колонок'], ['Количество', 'Модель', 'Наш артикул'], ['1 000', 'ABC', '74/2/1']]
    }
  };
  const xlsx = { utils: { sheet_to_json: sheet => sheet } };
  assert.deepEqual(plain(rowsFromWorkbook(workbook, xlsx)), [{ sku: '74/2/1', qty: 1000 }]);
});

test('the legacy compact renderer cannot claim the new order tab', () => {
  const compact = asset('assets/51-warehouse-compact-days-v23637.js');
  const root = asset('assets/36-warehouse-control-v23620.js');
  assert.match(compact, /ownedModes:\['all','excess','stockout'\]/);
  assert.match(root, /return demandModule\(\).open\(m,\$\('wc-body'\)\)/);
});
