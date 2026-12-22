import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import worker, { merge, MAX_DOC } from '../src/api.mjs';
const core = createRequire(import.meta.url)('../public/core.js');

/* D1 is SQLite, so the tests run the real SQL against a SQLite file on disk. */
const d1 = db => ({ prepare: sql => { const s = db.prepare(sql); let args = []; const api = { bind: (...a) => (args = a, api), first: async () => s.get(...args) ?? null, all: async () => ({ results: s.all(...args) }), run: async () => ({ meta: { changes: Number(s.run(...args).changes) } }) }; return api; } });
const A = 'a'.repeat(43), B = 'b'.repeat(43);
let file, env;
const boot = () => { env = { DB: d1(new DatabaseSync(file)) }; };
beforeEach(() => { file = join(mkdtempSync(join(tmpdir(), 'deals-')), 'test.db'); boot(); });
const req = (key, body) => worker.fetch(new Request('https://x.test/api/docs', { method: body ? 'POST' : 'GET', headers: key ? { authorization: 'Bearer ' + key } : {}, body: body && JSON.stringify(body) }), env);
const put = (id, data, op = 'set', key = A) => req(key, { op, collection: 'deals', id, data });
const read = async key => (await (await req(key)).json()).docs;

test('data survives a restart of the server', async () => {
  await put('d1', { client: 'Ann' }); boot();
  assert.deepEqual(await read(A), [{ collection: 'deals', id: 'd1', data: { client: 'Ann' } }]);
});
test('a workspace key only sees its own data', async () => { await put('d1', { client: 'Ann' }); assert.deepEqual(await read(B), []); });
test('a request without a valid key is refused', async () => { assert.equal((await req('')).status, 401); assert.equal((await req('short')).status, 401); });
test('the key itself is never stored', async () => { await put('d1', {}); assert.equal(readFileSync(file).includes(A), false); });
test('update merges and set replaces', async () => {
  await put('d1', { client: 'Ann', tasks: { t1: { title: 'call', due: 'x' } } });
  await put('d1', { tasks: { t1: { due: 'y' }, t2: { title: 'new' } } }, 'update');
  assert.deepEqual((await read(A))[0].data, { client: 'Ann', tasks: { t1: { title: 'call', due: 'y' }, t2: { title: 'new' } } });
  await put('d1', { client: 'Bo' }); assert.deepEqual((await read(A))[0].data, { client: 'Bo' });
});
test('updates sent at the same moment are all kept', async () => {
  await put('d1', { notes: {} });
  const r = await Promise.all([1, 2, 3, 4].map(n => put('d1', { notes: { ['n' + n]: { text: String(n) } } }, 'update')));
  assert.ok(r.every(x => x.status === 200)); assert.equal(Object.keys((await read(A))[0].data.notes).length, 4);
});
test('delete removes, and updating a deleted deal does not bring it back', async () => {
  await put('d1', { a: 1 }); await put('d1', undefined, 'delete'); assert.equal((await put('d1', { a: 2 }, 'update')).status, 404); assert.deepEqual(await read(A), []);
});
test('bad input is refused', async () => {
  assert.equal((await req(A, { op: 'set', collection: 'users', id: 'x', data: {} })).status, 400);
  assert.equal((await put('../x', {})).status, 400); assert.equal((await put('d1', [1])).status, 400);
  assert.equal((await put('d1', { x: 'a'.repeat(MAX_DOC) })).status, 413);
});
test('browser and server merge the same way', () => {
  for (const [a, p] of [[{ a: 1, b: { c: 1, d: 2 } }, { b: { c: null, e: { f: 1 } } }], [undefined, { a: { b: 1 } }], [{ a: 1 }, { a: { b: 1 } }], [{ a: [1, 2] }, { a: [3] }]]) assert.deepEqual(merge(a, p), core.merge(a, p));
});
