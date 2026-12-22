import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const C = createRequire(import.meta.url)('../public/core.js');

// Every test runs as if today were Tuesday, December 22, 2026.
beforeEach(() => { C.clock.now = () => new Date(2026, 11, 22, 9, 0); });
const at = n => C.addD('2026-12-22', n);
const deal = (o, ...tasks) => C.newDeal({ client: 'Ann Lee', stage: 'Active', ...o, tasks: Object.fromEntries(tasks.map((t, i) => ['t' + i, C.mkTask(t)])) });
const titles = a => a.map(x => x.t?.title ?? 'closing');

test('dates cross months, years and daylight saving without drifting', () => {
  assert.equal(C.addD('2026-12-30', 3), '2027-01-02');
  assert.equal(C.addD('2028-02-28', 1), '2028-02-29');
  assert.equal(C.addD('2027-03-13', 2), '2027-03-15');
  assert.equal(C.diff('2026-12-21'), -1);
  assert.equal(C.okDate('2026-02-30'), false);
});

test('Today: sorts each task into late, today, this week or waiting', () => {
  const g = C.buildToday({ a: deal({}, { title: 'late', due: at(-1) }, { title: 'now', due: at(0) }, { title: 'day 7', due: at(7) }, { title: 'day 8', due: at(8) }, { title: 'loan', who: 'Rosa', followUp: at(3) }) });
  assert.deepEqual([g.overdue, g.today, g.week, g.waiting].map(titles), [['late'], ['now'], ['day 7'], ['loan']]);
  assert.equal(g.none.length, 0);
});

test('Today: a late deadline outranks an older late task', () => {
  const g = C.buildToday({ a: deal({}, { title: 'old task', due: at(-9) }, { title: 'deadline', due: at(-1), kind: 'deadline' }) });
  assert.deepEqual(titles(g.overdue), ['deadline', 'old task']);
});

test('Today: a waiting item is late when its follow-up date has passed', () => {
  const g = C.buildToday({ a: deal({}, { title: 'loan', who: 'Rosa', followUp: at(-1), due: at(20) }) });
  assert.deepEqual(titles(g.overdue), ['loan']);
});

test('Today: a waiting item needed within 7 days shows as a dated item', () => {
  const g = C.buildToday({ a: deal({}, { title: 'loan', who: 'Rosa', followUp: at(2), due: at(5) }) });
  assert.deepEqual(titles(g.week), ['loan']); assert.equal(g.week[0].date, at(5));
});

test('Today: open deals with no dated step are flagged, closed deals are not', () => {
  const g = C.buildToday({ empty: deal({}), undated: deal({}, { title: 'someday' }), done: deal({}, { title: 'x', due: at(1), done: true }), closed: deal({ stage: 'Closed' }) });
  assert.deepEqual(g.none.map(x => x.id).sort(), ['done', 'empty', 'undated']);
});

test('Today: a closing date shows without a task, and only once with one', () => {
  assert.deepEqual(titles(C.buildToday({ a: deal({ closing: at(3) }) }).week), ['closing']);
  assert.deepEqual(titles(C.buildToday({ a: deal({ closing: at(3) }, { title: 'Closing day', due: at(3) }) }).week), ['Closing day']);
  assert.equal(C.buildToday({ a: deal({ closing: at(-3), stage: 'Closed' }) }).overdue.length, 0);
});

test('every open deal is accounted for', () => {
  const g = C.buildToday({ a: deal({}), b: deal({}, { title: 'far', due: at(30) }), c: deal({}, { title: 'now', due: at(0) }) });
  assert.equal(g.none.length + g.track + g.today.length, 3);
});

test('templates: dates count from the contract, the closing or today', () => {
  const r = { contract: '2026-12-20', closing: '2027-01-20' };
  assert.equal(C.calc(r, { anchor: 'contract', offset: 10 }), '2026-12-30');
  assert.equal(C.calc(r, { anchor: 'closing', offset: -3 }), '2027-01-17');
  assert.equal(C.calc(r, { anchor: 'today', offset: 0 }), '2026-12-22');
  assert.equal(C.calc({ contract: '', closing: '' }, { anchor: 'closing', offset: -3 }), '');
});

test('templates: a saved copy replaces the built-in one, and a deleted one stays gone', () => {
  const t = C.templates({ buyer: { name: 'Mine', items: [] }, seller: { deleted: true } });
  assert.equal(t.find(x => x.id === 'buyer').name, 'Mine'); assert.equal(t.some(x => x.id === 'seller'), false);
});

test('undo: the inverse of a change restores what the agent sees', () => {
  const d = deal({ closing: at(5) }, { title: 'call', due: at(1) });
  const patch = { closing: at(9), tasks: { t0: { due: at(4) }, extra: C.mkTask({ title: 'new' }) } };
  const back = C.merge(C.merge(d, patch), C.inverse(d, patch));
  assert.equal(back.closing, at(5)); assert.equal(back.tasks.t0.due, at(1));
  assert.deepEqual(C.list(back.tasks).map(t => t.id), ['t0']);
});

test('edits to different parts of one deal do not overwrite each other', () => {
  const d = C.merge(C.merge(deal({}), { notes: { n1: { text: 'phone' } } }), { stage: 'Offer', notes: { n2: { text: 'laptop' } } });
  assert.deepEqual([d.stage, C.list(d.notes).length], ['Offer', 2]);
});

test('CSV: quotes, commas, line breaks, semicolons and a byte order mark', () => {
  assert.deepEqual(C.parseCSV('\uFEFFName,Note\r\n"Lee, Ann","says ""hi""\nthen leaves"\r\n\r\n'), [['Name', 'Note'], ['Lee, Ann', 'says "hi"\nthen leaves']]);
  assert.deepEqual(C.parseCSV('a;b\n1,5;2'), [['a', 'b'], ['1,5', '2']]);
});

test('import dates: common formats, and null rather than a guess', () => {
  for (const s of ['2027-01-05', '1/5/2027', '01/05/27', 'Jan 5, 2027', '5 January 2027', 'Tue, Jan 5', '1/5', '46392']) assert.equal(C.parseDate(s), '2027-01-05', s);
  assert.equal(C.parseDate('5/1/2027', true), '2027-01-05');
  assert.equal(C.parseDate(''), ''); assert.equal(C.parseDate('soon'), null); assert.equal(C.parseDate('13/45/2027'), null);
});

test('import prices and stages', () => {
  assert.deepEqual(['$465,000', '410k', '1.2M', 'tbd', ''].map(C.parsePrice), [465000, 410000, 1200000, null, null]);
  assert.deepEqual(['Pending', 'Active under contract', 'Showing', 'Sold', 'Clear to close', 'Lost', 'Prospect'].map(C.guessStage), ['Under Contract', 'Under Contract', 'Active', 'Closed', 'Closing', 'skip', 'New Lead']);
});

const importing = csv => { const [h, ...rows] = C.parseCSV(csv); return { ...C.guessColumns(h), rows, stages: {}, dmy: false }; };
test('import: finds duplicates against saved deals and inside the file', () => {
  const saved = { x: deal({ client: 'Maria Reyes', property: '1418 Alder Ct' }) };
  const r = C.importRows(importing('Client,Address\n"Reyes, Maria","1418 Alder Court, Austin"\nBo Fox,9 Elm Street\nBo Fox,9 Elm St.\nZed Kay,77 Oak Rd\n'), saved);
  assert.deepEqual(r.map(x => x.match?.why ?? null), ['Same client and property', null, 'Same client and property', null]);
  assert.equal(r[0].match.id, 'x'); assert.equal(r[2].match.row, 1);
});

test('import: a different unit at the same address is not a duplicate', () => {
  const r = C.importRows(importing('Client,Address\nA One,17 Orchard Ct Unit 4\nB Two,17 Orchard Ct Unit 5\n'), {});
  assert.equal(r[1].match, null);
});

test('import: unreadable values are reported and kept, and empty rows are blocked', () => {
  const [a, b] = C.importRows(importing('Client,Due,Price\nAnn,soon,call me\n,1/5/2027,100\n'), {});
  assert.equal(a.due, ''); assert.equal(a.iss.length, 2); assert.match(a.raw.join(), /soon.*call me/); assert.ok(b.block);
});

test('quick add: reads the deal, date, time and type', () => {
  const D = { tom: deal({ client: 'Tom Hart' }), owen: deal({ client: 'Owen Gale' }) };
  const p = s => { const { title, date, time, deal: d, who, kind } = C.parseQuick(s, D); return [title, date, time, d, who, kind]; };
  assert.deepEqual(p('Call Tom Thursday about repairs'), ['Call Tom about repairs', '2026-12-24', '', 'tom', '', 'task']);
  assert.deepEqual(p('Walk the property with Owen tomorrow at 3pm'), ['Walk the property with Owen', '2026-12-23', '15:00', 'owen', '', 'appt']);
  assert.deepEqual(p('Waiting on Tom for the pay stubs by Friday'), ['Pay stubs', '2026-12-25', '', 'tom', 'Tom', 'task']);
  assert.equal(p('Owen likes the garage')[5], 'note');
});

test('quick add: does not guess between two matching deals', () => {
  assert.equal(C.parseQuick('Call Tom tomorrow', { a: deal({ client: 'Tom Hart' }), b: deal({ client: 'Tom Webb' }) }).deal, '');
});

test('commission: defaults, per-deal overrides, and nothing without a rate', () => {
  assert.equal(C.commission({ price: 400000 }, { rate: 3, split: 70 }), 8400);
  assert.equal(C.commission({ price: 400000, rate: 2.5, split: 100 }, { rate: 3, split: 70 }), 10000);
  assert.equal(C.commission({ price: 400000 }, { rate: 3 }), 12000);
  assert.equal(C.commission({ price: 400000 }, {}), null); assert.equal(C.commission({}, { rate: 3 }), null);
});

test('relationships: quiet after 14 days, and check-ins up to 45 days ahead', () => {
  const ago = n => ({ l: { at: C.clock.now() - n * 864e5, text: 'x' } });
  assert.deepEqual(C.quiet({ a: deal({ log: ago(13) }), b: deal({ log: ago(14) }), c: deal({ stage: 'Closed', log: ago(90) }) }).map(x => x.id), ['b']);
  const t = C.touches({ a: deal({ stage: 'Closed', closing: '2026-12-01' }), b: deal({ stage: 'Closed', closing: '2024-01-10', side: 'Buyer' }) });
  assert.deepEqual(t.map(x => [x.date, x.label]), [['2026-12-31', '30-day check-in'], ['2027-01-10', '3-year home anniversary']]);
});
