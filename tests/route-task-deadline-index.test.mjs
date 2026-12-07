import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../assets/06-root-fixes.js', import.meta.url), 'utf8');
const deadlineCode = source.slice(source.indexOf('(function(){', source.indexOf('ROUTE TASK DEADLINE TRUTH ROOT FIX')),
 source.indexOf('/* ===== ORIGINAL INLINE SCRIPT 67 ===== */'));
const today = '2026-12-07';
const task = (clientId, extra = {}) => ({ client_id: clientId, manager_name: 'Руднев', source: 'must_list', due_date: '2026-12-04', ...extra });
const route = (clientId, extra = {}) => ({ client_id: clientId, manager_name: 'Руднев', visit_date: '2026-12-09', ...extra });

function fixture(clients, routes) {
 let nameReads = 0;
 const noop = () => {};
 const normalize = name => String(name || '').toLowerCase().replace(/^ооо /, '');
 const match = (a, b) => normalize(a).includes(normalize(b)) || normalize(b).includes(normalize(a));
 const context = {
  allClients: clients, allRoutePlans: routes, TODAY: today,
  clientNameVariants(c) { nameReads++; return [c.name, ...c.aliases || []]; },
  matchClientByName: name => name && clients.find(c => match(c.name, name)), normalizeClientName: normalize,
  managerLooseMatch: (a, b) => a.includes(b) || b.includes(a), taskManagerName: t => t.manager_name,
  isActiveTask: t => !t.done && !['pending', 'stale_review'].includes(t.review_status),
  isTaskOverdue: t => !t.done && t.due_date < today,
  v18MoveRouteRows: noop, moveSinglePoint: noop, saveBossRouteDay: noop, loadData: noop, setTimeout: noop
 };
 context.window = context;
 vm.runInNewContext(deadlineCode, context);
 return { overdue: context.isTaskOverdue, withIndex: context.RESANTA_ROUTE_TASK_DEADLINE_TRUTH_V2273215.withIndex,
  nameReads: () => nameReads };
}

test('route deadline index keeps date precedence, alias matches, manager scope and current edits', () => {
 const moved = route('a', { rescheduled_from: '2026-12-04' });
 const original = route('a', { visit_date: '2026-12-04' });
 const routes = [moved, original, route('unknown', { client_name: 'ООО Витрина' }),
  route('third', { manager_name: 'Шкуран' }), route('third', { review_status: 'pending' }),
  route('third', { review_status: 'rejected' }), route('third', { removed: true }),
  route('fourth', { rescheduled_from: '2026-12-04', visit_date: '2026-12-05' }), route('fourth'),
  route('fifth', { client_id: null, client_name: 'ООО Мастер' })];
 const clients = [{ id: 'a', name: 'Азимут' }, { id: 'b', name: 'Дом', aliases: ['Витрина'] },
  { id: 'third', name: 'Третий' }, { id: 'fourth', name: 'Четвёртый' }, { id: 'fifth', name: 'Мастер' }];
 const { overdue, withIndex } = fixture(clients, routes);
 assert.deepEqual(withIndex(() => [task('a'), task('b'), task('third'), task('fourth'), task('fifth'),
  task('b', { source: 'manual' }), task('b', { done: true })].map(overdue)), [true, false, true, true, false, true, false]);
 original.removed = true;
 assert.equal(withIndex(() => overdue(task('a'))), false);
 moved.manager_name = 'Шкуран';
 assert.equal(withIndex(() => overdue(task('a'))), true);
});

test('a full task paint resolves client aliases once per client at production volume', () => {
 const clients = Array.from({ length: 703 }, (_, i) => ({ id: String(i), name: `Клиент-${i}-ООО` }));
 const routes = Array.from({ length: 5354 }, (_, i) => {
  const client = clients[i % clients.length];
  return route(client.id, { client_name: client.name });
 });
 const tasks = Array.from({ length: 1190 }, (_, i) => task(clients[i % clients.length].id));
 const { overdue, withIndex, nameReads } = fixture(clients, routes);
 assert.deepEqual(withIndex(() => tasks.filter(overdue)), []);
 assert.equal(nameReads(), clients.length);
});
