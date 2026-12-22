{
/* Rules (dates, priorities, import, templates) live in core.js. */
const { today, STAGES, pad, iso, addD, diff, okDate, list, merge, inverse, newDeal, mkTask, openTasks, attn, action, sortT, isClosing, nextOf, buildToday, ANCH, templates, calc, parsePrice, FIELDS, parseCSV, guessStage, nTel, stageVals, guessColumns, importRows, D } = window.DealCore;

/* ---------- helpers ---------- */
const $ = id => document.getElementById(id), main = $('main'), dlg = $('dlg');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-5);
const fmt = s => { if (!okDate(s)) return ''; const d = D(s), o = { weekday: 'short', month: 'short', day: 'numeric' }; if (Math.abs(diff(s)) > 180) { o.year = 'numeric'; delete o.weekday; } return d.toLocaleDateString('en-US', o); };
const rel = s => { const n = diff(s); return n < -1 ? -n + ' days late' : n === -1 ? '1 day late' : n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : fmt(s); };
const stamp = ms => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const money = n => n ? '$' + Number(n).toLocaleString('en-US') : '';
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const opts = (a, v) => a.map(o => { const [k, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`; }).join('');
const TICK = '<i><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M2.5 8.5l3.5 3.5 7.5-8"/></svg></i>';
const CAL = '<svg class="cal" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="2.5" y="4" width="15" height="13.5" rx="2"/><path d="M2.5 8.5h15M6.5 2v4M13.5 2v4"/></svg>';

/* Patches merge like the database does: nested objects merge, null removes an entry. */

/* ---------- templates that ship with the app ---------- */

/* ---------- state ---------- */
const S = { op: {}, deals: {}, tpls: {}, set: {}, all: false, ready: false, slow: false, mode: '', filter: 'all', view: 'board', q: '', stage: '', sort: 'due', dir: 1, tl: false, last: '#today', review: null, edit: null, imp: null };
try { Object.assign(S, JSON.parse(localStorage.getItem('adp-ui') || '{}')); } catch {}
const allTemplates = () => templates(S.tpls);
const saveUI = () => { try { localStorage.setItem('adp-ui', JSON.stringify({ view: S.view, sort: S.sort, dir: S.dir, op: S.op })); } catch {} };

/* ---------- storage: one document per deal, writes queued per deal ---------- */
const COLS = [['deals', 'deals'], ['templates', 'tpls'], ['settings', 'set']];
const base = { deals: {}, templates: {}, settings: {} }, pend = {}, chain = {};
let db = null;
const LS = 'adp-data';
const rebuild = () => { for (const [c, k] of COLS) { const o = { ...base[c] }; for (const key in pend) { const [cc, id] = key.split('/'); if (cc !== c) continue; for (const w of pend[key]) { if (w.op === 'del') delete o[id]; else o[id] = w.op === 'set' ? w.data : merge(o[id], w.data); } } S[k] = o; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function send(c, id, w) {
  if (S.mode === 'local') {
    let all; try { all = JSON.parse(localStorage.getItem(LS) || '{}'); } catch { all = {}; }
    all[c] ??= {};
    if (w.op === 'del') delete all[c][id]; else all[c][id] = w.op === 'set' ? w.data : merge(all[c][id], w.data);
    localStorage.setItem(LS, JSON.stringify(all)); base[c] = all[c]; return;
  }
  const ref = db.doc(c + '/' + id);
  for (let n = 0; ; n++) {
    try { await (w.op === 'del' ? ref.delete() : w.op === 'set' ? ref.set(w.data) : ref.update(w.data)); break; }
    catch (e) { if (n < 4 && ['unavailable', 'resource_exhausted'].includes(e?.code)) await wait(500 * 2 ** n + Math.random() * 300); else throw e; }
  }
  if (w.op === 'del') delete base[c][id]; else base[c][id] = w.op === 'set' ? w.data : merge(base[c][id], w.data);
}
function write(c, id, op, data, quiet) {
  if (!S.ready || !S.mode) { toast('Your saved deals are not connected, so nothing was changed.'); return Promise.reject(new Error('offline')); }
  const key = c + '/' + id, w = { op, data };
  (pend[key] ??= []).push(w); rebuild(); if (!quiet) render();
  const done = (chain[key] ?? Promise.resolve()).catch(() => {}).then(() => send(c, id, w)).finally(() => { pend[key] = pend[key].filter(x => x !== w); if (!pend[key].length) delete pend[key]; rebuild(); });
  chain[key] = done;
  if (!quiet) done.catch(e => { render(); toast(e?.code === 'quota_exceeded' ? 'Storage is full. That change was not saved.' : 'That change was not saved. Check your connection.', [['Try again', () => write(c, id, op, data).catch(() => {})]], 12000); });
  return done;
}
const logged = (p, text, type) => ({ ...p, updated: Date.now(), ...(text ? { log: { ...p.log, [uid()]: { at: Date.now(), text, type: type || 'update' } } } : {}) });
/* change a deal, record it on the timeline, and offer Undo */
function change(id, p, text, msg, extra = [], type) {
  const prev = S.deals[id]; if (!prev) return;
  const full = logged(p, text, type), inv = inverse(prev, full);
  write('deals', id, 'update', full).catch(() => {});
  if (msg) toast(msg, [['Undo', () => write('deals', id, 'update', inv).catch(() => {})], ...extra]);
}

let snaps = 0;
async function connect() {
  if (!window.claude?.use && !window.DealStore) {
    S.mode = 'local';
    const load = () => { let a = {}; try { a = JSON.parse(localStorage.getItem(LS) || '{}'); } catch {} base.deals = a.deals || {}; base.templates = a.templates || {}; base.settings = a.settings || {}; rebuild(); S.ready = true; render(); };
    addEventListener('storage', e => e.key === LS && load()); load(); return;
  }
  const t = setTimeout(() => { S.slow = true; bar(); }, 10000);
  const fail = () => { clearTimeout(t); S.mode = ''; S.off = true; bar(); if (!S.ready) main.innerHTML = `<div class="wrap hi"><div><h1>Your deals could not be opened</h1><p>${window.DealStore ? 'Check your connection, then refresh this page.' : 'Sign in to Claude and open this page again. If it was shared with you, ask the owner for Contributor access.'}</p></div></div>`; };
  try { db = window.claude?.use ? await claude.use('db') : await window.DealStore.open(); } catch { db = null; }
  if (!db) return fail();
  S.mode = 'db';
  const got = {};
  for (const [c] of COLS) db.collection(c).onSnapshot(s => {
    if (s.metadata.fromCache && s.empty && !got[c]) return;
    const o = {}; for (const d of s.docs) o[d.id] = d.data(); base[c] = o; rebuild();
    if (!s.metadata.fromCache) { got[c] = 1; if (COLS.every(x => got[x[0]])) { clearTimeout(t); S.slow = false; bar(); } }
    if (c === 'deals') S.ready = true;
    if (S.ready) render();
  }, fail);
}
function bar() { const m = S.off ? 'Disconnected from your saved deals. Changes cannot be saved until you reopen this page.' : S.slow ? 'Still connecting to your saved deals. What you see may be out of date.' : ''; $('bar').hidden = !m; $('bar').firstElementChild.textContent = m; }

/* ---------- what needs attention ---------- */
const nameOf = d => d.client || d.property || 'Unnamed deal';
const place = d => d.client ? d.property || 'No property yet' : 'No client yet';
const key = it => `data-id="${esc(it.id)}" data-t="${esc(it.t?.id || '')}"`;
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const IC = { business: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>', more: '<path d="M4 7h16M4 12h16M4 17h16"/>', msg: '<path d="M4 5.5h16v11H10l-4.5 4v-4H4z"/>', today: '<path d="M4 11l8-7 8 7v8a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/><path d="M9 14l2.2 2.2L15.5 12"/>', pipeline: '<rect x="3.5" y="4" width="4.6" height="16" rx="1.6"/><rect x="9.8" y="4" width="4.6" height="10" rx="1.6"/><rect x="16" y="4" width="4.6" height="13" rx="1.6"/>', templates: '<rect x="4.5" y="3.5" width="15" height="17" rx="3"/><path d="M8 9l1.2 1.2L11.4 8M8 15l1.2 1.2 2.2-2.2M14 9.5h2.5M14 15.5h2.5"/>', import: '<path d="M12 3.5v11M7.5 10.5L12 15l4.5-4.5M4.5 16v2.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V16"/>', plus: '<path d="M12 5v14M5 12h14"/>', right: '<path d="M9 5l7 7-7 7"/>', eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>' };
const vol = a => a.reduce((n, d) => n + (+d.price || 0), 0);
const short = n => !n ? '–' : n >= 1e6 ? '$' + (n / 1e6).toFixed(n >= 1e7 ? 1 : 2) + 'M' : '$' + Math.round(n / 1e3) + 'K';
const stg = x => 'k' + Math.max(0, STAGES.indexOf(x));
const chip = x => `<span class="chip ${stg(x)}">${esc(x)}</span>`;
const seg6 = d => `<div class="s6 ${stg(d.stage)}" aria-hidden="true">${STAGES.map((x, i) => `<i${i <= STAGES.indexOf(d.stage) ? ' class="on"' : ''}></i>`).join('')}</div>`;
const narrow = matchMedia('(max-width:1000px)'); narrow.addEventListener('change', () => render());
const fold = (id, title, count, body, def, cls = '') => `<details class="fd ${cls}" id="${id}" data-p${(S.op[id] ?? def) ? ' open' : ''}><summary><h2>${title}</h2>${count === '' ? '' : `<span class="pill">${count}</span>`}</summary><div class="fb">${body}</div></details>`;
const pill = (t, n) => `<span class="pill${n < 0 ? ' l' : n === 0 ? ' n' : ''}">${t}</span>`;
function pills(it) {
  const { t } = it, n = diff(it.date), fu = t?.who && it.date !== t.due, a = [pill(fu ? n < 0 ? 'Follow-up ' + rel(it.date) : 'Follow up ' + rel(it.date).replace(/^To/, 'to') : rel(it.date) + (t?.kind === 'appt' && t.time ? ' at ' + E.clock(t.time) : ''), n)];
  if (fu && okDate(t.due)) a.push(pill((it.deadline ? 'Deadline ' : 'Needed by ') + fmt(t.due), diff(t.due) < 0 ? -1 : 1)); else if (it.deadline) a.push(pill('Deadline', 1));
  if (t?.who && it.date === t.due && okDate(t.followUp)) a.push(pill('Follow up ' + (diff(t.followUp) <= 0 ? 'today' : fmt(t.followUp)), 1));
  return `<span class="ps">${a.join('')}</span>`;
}
const whoWhere = d => `<span class="d">${esc(nameOf(d))} · ${esc(place(d))}</span>`;
function itemRow(it) {
  const { t } = it, title = t ? action(t) : 'Closing day';
  const doneL = !t ? 'Mark deal closed' : t.who ? 'Mark received' : 'Mark done';
  return `<div class="it"><button class="tick" ${key(it)} data-a="${t ? 'done' : 'closeDeal'}" aria-label="${doneL}: ${esc(title)}" title="${doneL}">${TICK}</button>
  <button class="go" data-a="open" ${key(it)}><b>${esc(title)}</b>${whoWhere(it.d)}${pills(it)}</button>
  ${t?.who ? `<button class="mv" data-a="fu" ${key(it)} aria-label="Follow up with ${esc(t.who)}"><i class="cal">${svg(IC.msg)}</i><span>Follow up</span></button>` : `<button class="mv" data-a="move" ${key(it)} aria-label="Reschedule ${esc(title)}">${CAL}<span>Reschedule</span></button>`}</div>`;
}
const noneRow = it => `<div class="it np"><button class="go" data-a="open" ${key(it)}><b>${esc(nameOf(it.d))}</b><span class="d">${esc(place(it.d))} · ${esc(it.d.stage)}${it.t ? ' · No date on “' + esc(it.t.title) + '”' : ''}</span></button><button class="soft" data-a="${it.t ? 'move' : 'task'}" ${key(it)}>${it.t ? 'Set date' : 'Set next step'}</button></div>`;
function hero(it, label) {
  if (!it) return `<div class="first"><div class="go"><b>You're all caught up</b><span class="d">Nothing is due in the next seven days.</span></div></div>`;
  if (it.none) return `<div class="first"><button class="go" data-a="open" ${key(it)}><span class="ps">${pill('Up next', 1)}</span><b>Choose a next step for ${esc(nameOf(it.d))}</b><span class="d">${esc(place(it.d))}</span></button><div class="row"><button class="b p" data-a="${it.t ? 'move' : 'task'}" ${key(it)}>${it.t ? 'Set date' : 'Set next step'}</button><button class="b" data-a="open" ${key(it)}>Open deal</button></div></div>`;
  const { t } = it, title = t ? action(t) : 'Closing day';
  return `<div class="first"><button class="go" data-a="open" ${key(it)}><span class="d" style="margin-bottom:8px;font-weight:700">${label}</span>${pills(it)}<b>${esc(title)}</b>${whoWhere(it.d)}</button><div class="row">${t?.who ? `<button class="b p" data-a="fu" ${key(it)}>Follow up</button><button class="b" data-a="done" ${key(it)}>Received</button><button class="b" data-a="move" ${key(it)}>Reschedule</button>` : `<button class="b p" data-a="${t ? 'done' : 'closeDeal'}" ${key(it)}>${t ? 'Mark done' : 'Mark closed'}</button><button class="b" data-a="move" ${key(it)}>Reschedule</button><button class="b" data-a="open" ${key(it)}>Open deal</button>`}</div></div>`;
}
/* a line-drawn street elevation under the opening screen */
function street() {
  const G = 214, win = (x, y, w = 20, h = 30) => `<path d="M${x} ${y}h${w}v${h}h-${w}zM${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}M${x - 3} ${y + h + 3}h${w + 6}"/>`;
  const door = x => `<path d="M${x} ${G}v-42h22v42M${x + 4} ${G}v-38h14v38M${x - 6} ${G - 42}h34M${x - 6} ${G - 42}l17 -9 17 9M${x - 5} ${G}v-4h32v4"/>`;
  const gable = (x, w, h, c) => `<path d="M${x} ${G}v-${h}M${x + w} ${G}v-${h}M${x - 8} ${G - h + 5}L${x + w / 2} ${G - h - 46}L${x + w + 8} ${G - h + 5}M${x + 3} ${G - h + 6}L${x + w / 2} ${G - h - 36}L${x + w - 3} ${G - h + 6}"/><circle cx="${x + w / 2}" cy="${G - h - 8}" r="7"/>${c ? `<path d="M${x + w * .78} ${G - h - 20}v-24h13v34"/>` : ''}${win(x + 14, G - h + 18)}${win(x + w - 34, G - h + 18)}${h > 110 ? win(x + 14, G - h + 70) : win(x + 14, G - 40, 20, 24)}${door(x + w - 36)}`;
  const flat = (x, w, h, n) => { let a = `<path d="M${x} ${G}v-${h}h${w}v${h}M${x - 5} ${G - h}v-8h${w + 10}v8zM${x} ${G - h + 10}h${w}"/>`; const s = w / n; for (let r = 0; r < Math.floor((h - 60) / 44); r++) for (let i = 0; i < n; i++) a += win(x + s * i + s / 2 - 10, G - h + 22 + r * 44, 20, 28); return a + door(x + w / 2 - 11) + win(x + 12, G - 40, 22, 26) + win(x + w - 34, G - 40, 22, 26); };
  const hip = (x, w, h) => `<path d="M${x} ${G}v-${h}h${w}v${h}M${x - 9} ${G - h}h${w + 18}l-28 -36h-${w - 38}zM${x + 26} ${G - h - 36}v-14h12v14"/>${win(x + 12, G - 52, 26, 30)}${win(x + w - 38, G - 52, 26, 30)}${door(x + w / 2 - 11)}`;
  const tree = (x, h) => `<path d="M${x} ${G}v-${h}M${x} ${G - h * .55}l9 -10M${x} ${G - h * .4}l-8 -9"/><ellipse cx="${x}" cy="${G - h}" rx="${h * .3}" ry="${h * .42}"/>`;
  return `<svg class="street" viewBox="0 0 900 250" preserveAspectRatio="xMidYMax slice" fill="none" stroke="#b9c9e6" stroke-width="1.15" aria-hidden="true">${hip(18, 118, 66)}${tree(160, 62)}${flat(186, 112, 150, 3)}${gable(312, 88, 92)}${tree(420, 74)}${gable(446, 92, 126, 1)}${hip(566, 122, 70)}${tree(706, 58)}${flat(732, 84, 106, 2)}${tree(842, 76)}<path d="M0 ${G}h900M0 ${G + 9}h900" /></svg>`;
}
const vEmpty = () => { const o = (a, x, ic, t, d, p) => `<button class="opt${p ? ' p' : ''}" data-a="${a}"${x}>${svg(IC[ic])}<span><b>${t}</b><span>${d}</span></span>${svg(IC.right)}</button>`;
  return `<div class="start"><div class="wrap"><h1>Every deal, every deadline, in one place</h1><p>Add your deals to see what needs attention today and what to do next.</p><div class="lst">${o('nav', ' data-to="import"', 'import', 'Import from a spreadsheet', 'Bring in your current deals from a CSV file', 1)}${o('newDeal', '', 'plus', 'Add a deal', 'Enter a client, property and next step')}${o('sample', '', 'eye', 'View with sample deals', '30 made-up deals you can remove anytime')}</div></div>${street()}</div>`; };
function weekStrip(all) {
  return `<div class="wk"><div class="days">${Array.from({ length: 7 }, (_, i) => { const s = addD(today(), i), d = D(s), a = all.filter(x => x.date === s), on = S.filter === 'd:' + s; return `<button data-a="day" data-k="d:${s}" class="${i ? '' : 't'}" aria-pressed="${on}" aria-label="${fmt(s)}, ${plural(a.length, 'item')}"><span>${d.toLocaleDateString('en-US', { weekday: 'short' })}</span><b>${d.getDate()}</b><em>${a.sort((x, y) => y.deadline - x.deadline).slice(0, 3).map(x => `<i${x.deadline ? ' class="r"' : ''}></i>`).join('')}</em></button>`; }).join('')}</div><p class="dim sm" style="padding-inline:8px"><span class="days" style="display:inline"><em style="display:inline-block;height:auto"><i class="r" style="display:inline-block"></i></em></span> marks a deadline. Tap a day to see only that day.</p></div>`;
}
function vToday() {
  const deals = Object.values(S.deals); if (!deals.length) return vEmpty();
  const g = buildToday(S.deals), dated = [...g.overdue, ...g.today, ...g.week, ...g.waiting]; let f = S.filter; if (f.startsWith('d:') && diff(f.slice(2)) < 0) f = S.filter = 'all';
  const n = new Set([...g.overdue, ...g.today].map(i => i.id)).size, top = g.overdue[0] || g.today[0] || g.week[0] || g.waiting[0] || g.none[0];
  const now = [...g.overdue, ...g.today], rowsOf = a => `<div class="lst">${a.map(x => x.none ? noneRow(x) : itemRow(x)).join('')}</div>`, day = f.startsWith('d:') ? f.slice(2) : '';
  const rest = now.filter(x => x !== top), wk = day ? dated.filter(x => x.date === day).sort(sortT) : g.week.filter(x => x !== top), wt = g.waiting.filter(x => x !== top), nn = g.none.filter(x => x !== top);
  const cl = deals.filter(d => d.stage !== 'Closed' && okDate(d.closing) && diff(d.closing) >= 0 && diff(d.closing) <= 7).sort((a, b) => a.closing.localeCompare(b.closing)), ap = g.today.filter(x => x.t?.kind === 'appt').length;
  const brief = [ap && `${plural(ap, 'appointment')} today.`, cl.length && `${plural(cl.length, 'closing')} this week, ${cl.length > 1 ? 'starting with ' : ''}${esc(nameOf(cl[0]))} ${diff(cl[0].closing) < 2 ? rel(cl[0].closing).toLowerCase() : 'on ' + fmt(cl[0].closing)}.`].filter(Boolean).join(' ');
  const note = deals.some(d => d.sample) ? `<p class="dim sm smp">You are looking at made-up sample deals. <button class="b t" data-a="clearSample">Remove them</button></p>` : '';
  const P = E.plan(), mine = E.planItems(g);
  if (P && !S.all) { const total = P.picks.length, left = mine.length, od = g.overdue.filter(x => !mine.includes(x)).length, td = g.today.filter(x => !mine.includes(x)).length;
    return `<div class="wrap" style="max-width:820px"><div class="hi"><p>${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p><h1>${left ? `${left} of ${total} left in your plan` : 'Your plan is done'}</h1></div><div class="gb" role="img" aria-label="${total - left} of ${total} done"><i style="width:${(total - left) / total * 100}%"></i></div>${left ? hero(mine[0], 'Do this first') + (left > 1 ? `<div class="lst" style="margin-top:12px">${mine.slice(1).map(itemRow).join('')}</div>` : '') : '<p style="margin:16px 0">Nice work. Everything you picked is handled.</p>'}<div class="rest2"><p>${od || td ? `Outside your plan: ${[od && od + ' overdue', td && td + ' due today'].filter(Boolean).join(', ')}.` : 'Nothing else is due today.'}</p><div class="row"><button class="b" data-a="planAll">Show everything</button><button class="b t" data-a="plan">Change plan</button></div></div>${note}</div>`; }
  return `<div class="wrap"><div class="hi"><p>${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p><h1>${n ? plural(n, 'deal') + (n === 1 ? ' needs' : ' need') + ' attention today' : 'Nothing is due today'}</h1>${brief ? `<p class="br">${brief}</p>` : ''}<div class="row" style="margin-top:10px">${P ? '<button class="b" data-a="planBack">Back to my plan</button><button class="b t" data-a="planEnd">End plan</button>' : g.overdue.length + g.today.length + g.week.length > 3 ? '<button class="b" data-a="plan">Plan my day</button>' : ''}${[5, 6].includes(new Date().getDay()) ? '<button class="b" data-a="wrev">Weekly review</button>' : ''}</div></div>
  <div class="td"><div>${hero(top, n ? 'Top priority' : 'Up next')}
  ${rest.length ? `<section class="sec z-${g.overdue.some(x => x !== top) ? 'ov' : 'to'}"><h2>${g.overdue.some(x => x !== top) ? 'Late and due today' : 'Also due today'} <span>${rest.length}</span></h2>${rowsOf(rest)}</section>` : ''}
  ${g.week.length || day ? fold('t-week', 'Next 7 days', g.week.length, weekStrip(dated) + (wk.length ? rowsOf(wk) : '<p class="dim" style="padding:14px 16px">Nothing on this day.</p>'), !now.length || !!day) : ''}
  ${wt.length ? fold('t-wait', 'Waiting on others', wt.length, rowsOf(wt), false, 'z-wa') : ''}
  ${nn.length ? fold('t-none', 'No next step', nn.length, rowsOf(nn), false, 'z-no') : ''}${note}</div>
  <section class="panel gl desk"><h2>Pipeline</h2>${E.stageTable()}</section></div></div>`;
}

/* ---------- pipeline ---------- */
const stageSel = (id, d, pre) => `<select class="ks ${stg(d.stage)}" id="${pre}-${esc(id)}" data-c="stage" data-id="${esc(id)}" aria-label="Stage for ${esc(nameOf(d))}">${opts(STAGES, d.stage)}</select>`;
function dealRows() {
  const q = S.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return Object.entries(S.deals).map(([id, d]) => { const n = nextOf(d); return { id, d, n, next: n ? action(n.t) : '', due: n?.date || '' }; })
    .filter(r => { const h = [r.d.client, r.d.property, r.d.stage, r.next, ...list(r.d.contacts).flatMap(c => [c.name, c.phone, c.email])].join(' ').toLowerCase(); return q.every(w => h.includes(w)); });
}
const dueCell = r => r.due ? `<span class="${diff(r.due) < 0 ? 'late' : ''}">${diff(r.due) < 0 ? fmt(r.due) + ', ' + rel(r.due) : rel(r.due)}</span>` : r.n ? 'No date' : '';
const needs = r => r.next ? esc(r.next) : r.d.stage === 'Closed' ? 'None' : '<span class="late">No next step</span>';
/* phones and narrow windows: one stage at a time in short rows */
const SHORT = ['Lead', 'Active', 'Offer', 'Contract', 'Closing', 'Closed'];
const SWAP = '<path d="M4 8.5h14M14.5 5L18 8.5 14.5 12M20 15.5H6M9.5 12L6 15.5 9.5 19"/>';
const mRow = (r, st) => { const n = r.due ? diff(r.due) : 1, c = r.d.closing; return `<div class="pr"><button class="go" data-a="open" data-id="${esc(r.id)}"><span class="ln"><b>${esc(nameOf(r.d))}</b><span class="num">${money(r.d.price)}</span></span><span class="ln d"><span>${esc(place(r.d))}</span><span>${c ? (r.d.stage === 'Closed' ? 'Closed ' : 'Closing ') + D(c).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No closing date'}</span></span><span class="nl">${r.next ? `${esc(r.next)} <span class="du${n < 0 ? ' late' : n === 0 ? ' now' : ''}">${r.due ? n < 0 ? rel(r.due) : 'Due ' + rel(r.due).replace(/^To/, 'to') : 'No due date'}</span>` : r.d.stage === 'Closed' ? '<span class="dim">Nothing left to do</span>' : '<span class="late">No next step</span>'}</span>${st ? `<span class="d" style="margin-top:6px">${chip(r.d.stage)}</span>` : ''}</button><button class="sw" data-a="stageSheet" data-id="${esc(r.id)}" aria-label="Change stage for ${esc(nameOf(r.d))}, now ${esc(r.d.stage)}">${svg(SWAP)}<span>Move</span></button></div>`; };
const urgency = (a, b) => (a.due || '0').localeCompare(b.due || '0');
const none = t => `<p class="dim" style="padding:22px 16px">${t}</p>`;
/* the next closings across every stage */
function closings() {
  const a = Object.entries(S.deals).filter(([, d]) => d.stage !== 'Closed' && okDate(d.closing) && diff(d.closing) >= 0).sort((x, y) => x[1].closing.localeCompare(y[1].closing)).slice(0, 5); if (!a.length) return '';
  return `<section class="panel nxt"><h2>Next closings</h2><div>${a.map(([id, d]) => `<button data-a="open" data-id="${esc(id)}"><span class="cd ${stg(d.stage)}"><small>${D(d.closing).toLocaleDateString('en-US', { month: 'short' })}</small><b>${D(d.closing).getDate()}</b></span><span><b>${esc(nameOf(d))}</b><span class="d">${esc(place(d))}</span></span><span class="r"><b>${money(d.price)}</b><span class="d">${diff(d.closing) === 0 ? 'Today' : diff(d.closing) === 1 ? 'Tomorrow' : 'In ' + diff(d.closing) + ' days'}</span></span></button>`).join('')}</div></section>`;
}
function mBoard(rows, all) {
  const q = S.q.trim(), i = S.tab ??= Math.max(0, STAGES.findIndex(x => rows.some(r => r.d.stage === x))), every = q || all;
  const a = q ? [...rows].sort(urgency) : all || rows.filter(r => r.d.stage === STAGES[i]).sort((x, y) => i === 5 ? (y.d.closing || '').localeCompare(x.d.closing || '') : urgency(x, y));
  const right = q ? '' : all ? `<select id="so" data-c="sort" aria-label="Sort deals">${opts([['due', 'By due date'], ['client', 'By client'], ['closing', 'By closing'], ['stage', 'By stage']], S.sort)}</select>` : `<button data-a="view" data-k="table">View all deals</button>`;
  return `${q ? '' : `<div class="stabs" role="group" aria-label="Stage">${STAGES.map((x, k) => { const c = rows.filter(r => r.d.stage === x).length; return `<button class="k${k}" data-a="tab" data-i="${k}" aria-pressed="${!all && k === i}" aria-label="${x}, ${plural(c, 'deal')}"><b>${c}</b><span>${SHORT[k]}</span></button>`; }).join('')}</div>`}<div class="shd ${every ? '' : 'k' + i}"><h2>${q ? (a.length === 1 ? '1 match' : a.length + ' matches') : all ? 'All deals' : STAGES[i]}</h2>${right}</div><div class="lst joined">${a.map(r => mRow(r, every)).join('') || none(q ? 'No deals match that search.' : 'No deals in this stage.')}</div>`;
}
function pipeBody() {
  const rows = dealRows();
  if (narrow.matches && S.view === 'board') return mBoard(rows);
  if (S.view === 'board') {
    const by = s => rows.filter(r => r.d.stage === s).sort((a, b) => s === 'Closed' ? (b.d.closing || '').localeCompare(a.d.closing || '') : (a.due || '0').localeCompare(b.due || '0'));
    return `<div class="stg" id="stg">${STAGES.map((s, i) => `<button data-a="col" data-i="${i}">${s}<b>${by(s).length}</b></button>`).join('')}</div><div id="board" tabindex="0" aria-label="Deals by stage">${STAGES.map((s, i) => { const a = by(s); return `<section class="col k${i}" id="col${i}" data-stage="${s}"><h3>${s}<span>${a.length}</span></h3>${a.map(r => `<article class="card" draggable="true" data-id="${esc(r.id)}"><div class="who"><button class="go" data-a="open" data-id="${esc(r.id)}"><b>${esc(nameOf(r.d))}</b><span class="d">${esc(place(r.d))}</span></button>${r.d.price ? `<div class="vol">${money(r.d.price)}</div>` : ''}</div><div class="nx">${needs(r)}<div class="ps">${r.due ? pill((diff(r.due) >= 0 ? 'Due ' + rel(r.due).replace(/^To/, 'to') : rel(r.due)), diff(r.due)) : ''}${r.d.closing ? pill((r.d.stage === 'Closed' ? 'Closed ' : 'Closing ') + fmt(r.d.closing), 1) : ''}</div></div>${stageSel(r.id, r.d, 'bs')}</article>`).join('') || '<p class="dim sm" style="padding:4px">No deals here.</p>'}</section>`; }).join('')}</div>`;
  }
  const val = { client: r => nameOf(r.d).toLowerCase(), property: r => (r.d.property || '').toLowerCase(), stage: r => STAGES.indexOf(r.d.stage), next: r => r.next.toLowerCase(), due: r => r.due || '9', closing: r => r.d.closing || '9' }[S.sort] || (r => r.due || '9');
  const a = rows.filter(r => narrow.matches || !S.stage || r.d.stage === S.stage).sort((x, y) => { const p = val(x), q = val(y); return (p < q ? -1 : p > q ? 1 : 0) * S.dir; });
  const H = [['client', 'Client'], ['property', 'Property'], ['stage', 'Stage'], ['next', 'Next action'], ['due', 'Due'], ['closing', 'Closing']];
  if (narrow.matches) return mBoard(rows, a);
  return `<div class="two tf" style="margin-bottom:10px"><label>Stage<select id="fs" data-c="fstage">${opts([['', 'All stages'], ...STAGES], S.stage)}</select></label><label class="sortsel">Sort by<select id="so" data-c="sort">${opts(H.map(([k, l]) => [k, l]), S.sort)}</select></label></div>
  <table class="stack"><thead><tr>${H.map(([k, l]) => `<th aria-sort="${S.sort === k ? (S.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-a="sort" data-k="${k}">${l}${S.sort === k ? (S.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr></thead><tbody>${a.map(r => `<tr><td class="full"><button class="go" data-a="open" data-id="${esc(r.id)}"><b>${esc(nameOf(r.d))}</b></button></td><td data-l="Property">${esc(r.d.property)}</td><td data-l="Stage">${stageSel(r.id, r.d, 'ts')}</td><td data-l="Next action"><span>${needs(r)}</span></td><td data-l="Due">${dueCell(r)}</td><td data-l="Closing">${fmt(r.d.closing)}</td></tr>`).join('')}</tbody></table>${a.length ? '' : '<p class="dim" style="padding:20px 0">No deals match. Clear the search or choose another stage.</p>'}`;
}
const volBar = o => { const v = vol(o); return v ? `<div class="vb" role="img" aria-label="Open volume: ${STAGES.slice(0, 5).map(x => x + ' ' + short(vol(o.filter(d => d.stage === x)))).join(', ')}">${STAGES.slice(0, 5).map((x, i) => { const n = vol(o.filter(d => d.stage === x)); return n ? `<i class="k${i}" style="flex:${n / v * 100}"></i>` : ''; }).join('')}</div>` : ''; };
const ABOUT = ['People who may buy or sell', 'Working together now', 'An offer is out or in', 'Signed, with deadlines running', 'Final checks before closing day', 'Finished deals'];
const vPipe0 = () => `<div class="fill"><div class="wrap wide"><div class="head"><h1>Deals</h1><p class="dim" style="margin-top:4px">Your deals will be grouped into these six stages.</p></div><div class="kg">${STAGES.map((x, i) => `<div class="k${i}"><b>${x}</b><span>${ABOUT[i]}</span></div>`).join('')}</div><div class="row" style="margin-top:18px"><button class="b p" data-a="nav" data-to="import">Import a spreadsheet</button><button class="b" data-a="newDeal">Add a deal</button></div></div>${street()}</div>`;
const vPipe = () => { if (!Object.keys(S.deals).length) return vPipe0(); const o = Object.values(S.deals).filter(d => d.stage !== 'Closed'), m = narrow.matches; return `<div class="wrap wide"><div class="head pipe"><div><h1>Deals</h1><p class="dim">${plural(o.length, 'open deal')}${vol(o) ? ', ' + short(vol(o)) : ''}</p></div>${m ? '' : `<div class="seg" role="group" aria-label="View"><button data-a="view" data-k="board" aria-pressed="${S.view === 'board'}">Board</button><button data-a="view" data-k="table" aria-pressed="${S.view === 'table'}">Table</button></div>`}<input id="q" type="search" data-i="q" placeholder="Search client, address or next step" aria-label="Search deals" value="${esc(S.q)}">${m ? '' : volBar(o)}</div><div id="pb">${pipeBody()}</div></div>`; };

/* ---------- deal page ---------- */
function vDeal(id) {
  const d = S.deals[id];
  if (!d) return '<div class="wrap head"><h1>That deal is gone</h1><p style="margin:12px 0">It may have been deleted.</p><button class="b p" data-a="nav" data-to="today">Go to Today</button></div>';
  const n = nextOf(d), e = `data-id="${esc(id)}"`, w = !narrow.matches;
  const T = openTasks(d).sort((a, b) => (attn(a) || '9').localeCompare(attn(b) || '9')), done = list(d.tasks).filter(t => t.done).sort((a, b) => b.doneAt - a.doneAt);
  const C = list(d.contacts), N = list(d.notes).sort((a, b) => b.at - a.at), L = list(d.log).sort((a, b) => b.at - a.at), shown = S.tl ? L : L.slice(0, 12);
  const top = n ? `<div class="first"><button class="go" data-a="task" ${e} data-t="${esc(n.t.id)}"><span class="d" style="margin-bottom:8px;font-weight:700">Next step</span>${n.date ? pills({ t: n.t, date: n.date, deadline: n.deadline }) : `<span class="ps">${pill('No date set', 1)}</span>`}<b>${esc(action(n.t))}</b></button><div class="row">${n.t.who ? `<button class="b p" data-a="fu" ${e} data-t="${esc(n.t.id)}">Follow up</button><button class="b" data-a="done" ${e} data-t="${esc(n.t.id)}">Received</button>` : `<button class="b p" data-a="done" ${e} data-t="${esc(n.t.id)}">Mark done</button>`}<button class="b" data-a="move" ${e} data-t="${esc(n.t.id)}">${n.date ? 'Reschedule' : 'Set date'}</button></div></div>` : `<div class="first"><div class="go"><b>${d.stage === 'Closed' ? 'This deal is closed' : 'No next step'}</b><span class="d">${d.stage === 'Closed' ? 'Add a task if anything is left to do.' : 'Choose what happens next so this deal keeps moving.'}</span></div><div class="row"><button class="b p" data-a="task" ${e}>${d.stage === 'Closed' ? 'Add task' : 'Set next step'}</button></div></div>`;
  return `<div class="wrap"><button class="mv" data-a="back" aria-label="Back" style="margin-top:18px;padding:0 14px 0 8px;display:inline-flex;align-items:center;gap:2px"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>Back</button><div class="dh"><div><h1>${esc(nameOf(d))}</h1><p class="dim">${esc(place(d))}</p><p class="dl">${[money(d.price), d.closing && (d.stage === 'Closed' ? 'Closed ' : 'Closing ') + fmt(d.closing)].filter(Boolean).join(' · ')}</p></div><button class="mv" data-a="editDeal" ${e} aria-label="Edit deal">Edit</button></div>${E.dealActions(id, d)}
  <div class="dst panel">${seg6(d)}<label class="stl">Stage ${stageSel(id, d, 'ds')}</label></div>${top}</div>
  <div class="wrap dgrid"><div>
  <section class="blk"><div class="row sp"><h2>Tasks and deadlines</h2><div class="row"><button class="b" data-a="setup" ${e}>Use a template</button><button class="b p" data-a="task" ${e}>Add task</button></div></div>
  ${T.map(t => { const fl = okDate(t.followUp) && diff(t.followUp) < 0; return `<div class="it"><button class="tick" data-a="done" ${e} data-t="${esc(t.id)}" aria-label="${t.who ? 'Mark received' : 'Mark done'}: ${esc(t.title)}">${TICK}</button><button class="go" data-a="task" ${e} data-t="${esc(t.id)}"><b>${esc(t.title)}</b>${t.who ? `<span class="d">Waiting on ${esc(t.who)}</span>` : ''}<span class="ps">${okDate(t.due) ? pill(rel(t.due) + (t.kind === 'appt' && t.time ? ' at ' + E.clock(t.time) : ''), diff(t.due)) : t.who ? '' : pill('No date set', 1)}${t.kind === 'deadline' ? pill('Deadline', 1) : ''}${t.who ? okDate(t.followUp) ? pill((fl ? 'Follow-up ' + rel(t.followUp) : 'Follow up ' + rel(t.followUp).replace(/^To/, 'to')), diff(t.followUp)) : pill('No follow-up date', 1) : ''}</span></button><button class="mv" data-a="move" ${e} data-t="${esc(t.id)}" aria-label="Reschedule ${esc(t.title)}">${CAL}<span>Reschedule</span></button></div>`; }).join('') || '<p class="dim li">No open tasks.</p>'}
  ${done.length ? `<details id="dn"><summary>${plural(done.length, 'completed item')}</summary>${done.map(t => `<div class="li row sp"><span><s>${esc(t.title)}</s> <span class="dim sm">${stamp(t.doneAt)}</span></span><button class="b t" data-a="reopen" ${e} data-t="${esc(t.id)}">Reopen</button></div>`).join('')}</details>` : ''}</section>
  ${fold('nt', 'Notes', N.length || '', `<form data-f="note" ${e} class="f" style="gap:8px;margin-bottom:12px"><textarea id="note-${esc(id)}" aria-label="New note" placeholder="Write a note"></textarea><div><button class="b p">Save note</button></div></form>${N.map(x => `<div class="li"><p>${esc(x.text)}</p><div class="row sp"><span class="dim sm">${stamp(x.at)}</span><button class="b t" data-a="note" ${e} data-t="${esc(x.id)}">Edit</button></div></div>`).join('')}`, w)}</div>
  <div>${fold('ct', 'Contacts', C.length || '', `${C.map(c => `<div class="li row sp"><div><b>${esc(c.name)}</b>${c.role ? ` <span class="tag">${esc(c.role)}</span>` : ''}${c.phone ? `<br><a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${esc(c.phone)}</a>` : ''}${c.email ? `<br><a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ''}</div><button class="b t" data-a="contact" ${e} data-t="${esc(c.id)}">Edit</button></div>`).join('') || '<p class="dim li">No contacts yet.</p>'}<div style="margin-top:10px"><button class="b" data-a="contact" ${e}>Add contact</button></div>`, w)}
  ${E.dealExtras(id, d, w)}
  ${fold('fd', 'Deal details', '', `<dl class="facts"><div><dt>Closing</dt><dd>${fmt(d.closing) || 'Not set'}</dd></div><div><dt>Contract date</dt><dd>${fmt(d.contract) || 'Not set'}</dd></div><div><dt>Price</dt><dd>${money(d.price) || 'Not set'}</dd></div><div><dt>Representing</dt><dd>${esc(d.side) || 'Not set'}</dd></div>${E.commission(d) ? `<div><dt>Your commission</dt><dd>${money(Math.round(E.commission(d)))}</dd></div>` : ''}${d.source ? `<div><dt>Lead source</dt><dd>${esc(d.source)}</dd></div>` : ''}</dl><button class="b" data-a="editDeal" ${e} style="margin-top:12px">Edit details</button>`, w)}
  ${fold('hi', 'History', '', `<form data-f="log" ${e} class="f" style="gap:8px"><div style="display:grid;grid-template-columns:120px minmax(0,1fr);gap:8px"><select id="lt" aria-label="Activity type">${opts(['Call', 'Text', 'Email', 'Showing', 'Meeting'])}</select><input id="log-${esc(id)}" aria-label="What happened" placeholder="What happened?"></div><div><button class="b">Log activity</button></div></form><ol class="tl">${shown.map(x => `<li><span>${esc(x.text)}</span><br><span class="dim sm">${stamp(x.at)}</span></li>`).join('')}</ol>${L.length > shown.length ? `<button class="b" data-a="tl">Show all ${L.length}</button>` : ''}`, false)}</div></div>`;
}

/* ---------- sheets (dialogs) ---------- */
const SH = {
  deal: ({ id }) => { const d = S.deals[id] || { stage: 'New Lead' }; return `<h2 id="dh">${id ? 'Edit deal' : 'Add a deal'}</h2><label>Client<input id="d-client" value="${esc(d.client)}" autocomplete="off"></label><label>Property<input id="d-property" value="${esc(d.property)}" autocomplete="off"></label><div class="two">${id ? '' : `<label>Stage<select id="d-stage">${opts(STAGES, d.stage)}</select></label>`}<label>Representing<select id="d-side">${opts([['', 'Not set'], 'Buyer', 'Seller', 'Both'], d.side || '')}</select></label><label>Price<input id="d-price" inputmode="numeric" value="${esc(d.price)}"></label></div><div class="two"><label>Contract date<input type="date" id="d-contract" value="${esc(d.contract)}"></label><label>Closing date<input type="date" id="d-closing" value="${esc(d.closing)}"></label></div><details id="d-more"><summary>Lead source and commission</summary><div class="f"><label>Lead source<select id="d-source">${opts([['', 'Not set'], ...E.SRC], d.source || '')}</select></label><div class="two"><label>Commission rate, %<input id="d-rate" inputmode="decimal" value="${esc(d.rate)}"></label><label>Your share, %<input id="d-split" inputmode="decimal" value="${esc(d.split)}"></label></div><p class="dim sm">Leave the percentages blank to use your usual numbers.</p></div></details>${id ? '' : `<div class="two"><label>Next step<input id="d-next" autocomplete="off"></label><label>Next step due<input type="date" id="d-due"></label></div>`}`; },
  task: ({ id, t }) => { const k = S.deals[id]?.tasks?.[t] || { kind: 'task' }; return `<h2 id="dh">${t ? 'Edit task' : 'Add a next step'}</h2><p class="dim">${esc(nameOf(S.deals[id] || {}))}</p><label>What needs to happen<input id="t-title" value="${esc(k.title)}" autocomplete="off"></label><div class="two"><label>Type<select id="t-kind" data-c="kind">${opts([['task', 'Task'], ['deadline', 'Deadline'], ['appt', 'Appointment']], k.kind)}</select></label><label>Date<input type="date" id="t-due" value="${esc(k.due)}"></label><label id="t-tl"${k.kind === 'appt' ? '' : ' hidden'}>Time<input type="time" id="t-time" value="${esc(k.time)}"></label></div><label class="chk"><input type="checkbox" id="t-wait" data-c="wait"${k.who ? ' checked' : ''}>Waiting on someone else</label><div class="two" id="t-w"${k.who ? '' : ' hidden'}><label>Who owes the response<input id="t-who" list="t-names" value="${esc(k.who)}" autocomplete="off"><datalist id="t-names">${list(S.deals[id]?.contacts).map(c => `<option value="${esc(c.name)}">`).join('')}</datalist></label><label>Follow up on<input type="date" id="t-fu" value="${esc(k.followUp || addD(today(), 2))}"></label></div>`; },
  move: ({ id, t }) => { const d = S.deals[id] || {}, k = t ? d.tasks?.[t] || {} : { title: 'Closing day', due: d.closing, kind: 'deadline' }; const mon = addD(today(), (8 - new Date().getDay()) % 7 || 7); const Q = [['Tomorrow', addD(today(), 1)], ['In 3 days', addD(today(), 3)], ['Next Monday', mon], ['In a week', addD(today(), 7)]];
    return `<h2 id="dh">${k.who ? 'Follow up later' : k.due ? 'Reschedule' : 'Set a date'}</h2><p>${esc(k.who ? action(k) : k.title)}<br><span class="dim">${esc(nameOf(d))}</span></p>${k.kind === 'deadline' && !k.who && k.due ? '<p class="sm late">This is a deadline. Move it only if the agreed date changed.</p>' : ''}<div class="quick">${Q.map(([l, v]) => `<button type="button" class="b" data-a="quick" data-v="${v}">${l}<small>${fmt(v)}</small></button>`).join('')}</div><label>${k.who ? 'Follow up on' : 'New date'}<input type="date" id="m-date" value="${esc((k.who ? k.followUp : k.due) || '')}"></label>${k.who ? `<label>Response needed by<input type="date" id="m-due" value="${esc(k.due)}"></label>${okDate(k.due) && diff(k.due) <= 0 ? `<p class="sm late">The response was needed by ${fmt(k.due)}. This stays on Today until you change that date too.</p>` : ''}` : ''}`; },
  contact: ({ id, t }) => { const c = S.deals[id]?.contacts?.[t] || {}; return `<h2 id="dh">${t ? 'Edit contact' : 'Add a contact'}</h2><label>Name<input id="c-name" value="${esc(c.name)}" autocomplete="off"></label><label>Role<input id="c-role" list="c-roles" value="${esc(c.role)}" autocomplete="off"><datalist id="c-roles">${['Client', 'Lender', 'Title company', 'Inspector', 'Other agent', 'Appraiser', 'Attorney', 'Contractor'].map(r => `<option value="${r}">`).join('')}</datalist></label><div class="two"><label>Phone<input id="c-phone" type="tel" value="${esc(c.phone)}" autocomplete="off"></label><label>Email<input id="c-email" type="email" value="${esc(c.email)}" autocomplete="off"></label></div>`; },
  stage: ({ id }) => { const d = S.deals[id] || {}; return `<h2 id="dh">Move to stage</h2><p>${esc(nameOf(d))}<br><span class="dim">${esc(place(d))}</span></p><div class="lst" style="margin:0">${STAGES.map(x => `<button type="button" class="sto" data-a="setSt" data-k="${x}"${x === d.stage ? ' aria-current="true"' : ''}><span><i class="sq ${stg(x)}"></i>${x}</span>${x === d.stage ? '<span class="dim sm">Current</span>' : ''}</button>`).join('')}</div>`; },
  note: ({ id, t }) => `<h2 id="dh">Edit note</h2><label>Note<textarea id="n-text" rows="6">${esc(S.deals[id]?.notes?.[t]?.text)}</textarea></label>`
};
const DEL = { home: 'Delete home', deal: 'Delete deal', task: 'Delete task', contact: 'Delete contact', note: 'Delete note' };
let sheet = null;
function open(name, args = {}, vals) {
  sheet = { name, args }; const T = { ...SH, ...E.SH }, del = DEL[name] && (name === 'deal' ? args.id : args.t);
  dlg.innerHTML = `<form class="f" data-f="sheet" novalidate>${T[name](args)}<p class="err" id="se" role="alert"></p>${['stage'].includes(name) ? '' : `<div class="row sp"><button class="b p">${{ fu: 'I sent it', upd: 'I sent it', plan: 'Start with these' }[name] || 'Save'}</button>${del ? `<button type="button" class="b t x" data-a="del">${DEL[name]}</button>` : ''}</div>`}</form><button id="xx" data-a="shut" aria-label="Close">×</button>`;
  for (const [k, v] of Object.entries(vals || {})) if ($(k)) { if (v === true || v === false) $(k).checked = v; else $(k).value = v; }
  if ($('t-w')) $('t-w').hidden = !$('t-wait').checked;
  if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; E.opened(name);
  if (!['more', 'move', 'stage', 'quick', 'fu', 'upd', 'plan'].includes(name) && matchMedia('(pointer:fine)').matches) dlg.querySelector('input,textarea')?.focus();
}
const shut = () => { sheet = null; if (dlg.open) dlg.close(); };
dlg.addEventListener('close', () => { if (!dlg.open) sheet = null; });
const v = id => ($(id)?.value || '').trim();
const bad = m => { $('se').textContent = m; };

function saveSheet() {
  const { name, args: { id, t } } = sheet; if (E.SH[name]) return E.save(name, sheet.args);
  if (name === 'deal') {
    const o = { client: v('d-client'), property: v('d-property'), side: v('d-side'), price: parsePrice(v('d-price')), contract: v('d-contract'), closing: v('d-closing'), source: v('d-source'), rate: E.num(v('d-rate'), 100), split: E.num(v('d-split'), 100) };
    if (Number.isNaN(o.rate) || Number.isNaN(o.split)) { $('d-more').open = true; return bad('Enter percentages from 0 to 100.'); }
    if (!o.client && !o.property) return bad('Enter a client or a property.');
    if (v('d-price') && o.price === null) return bad('Enter the price as a number, such as 425000.');
    if (o.contract && o.closing && o.closing < o.contract) return bad('The closing date is before the contract date.');
    if (id) {
      const d = S.deals[id], ch = Object.keys(o).filter(k => (o[k] ?? '') !== (d[k] ?? '')); shut(); if (!ch.length) return;
      const L = { client: 'client', property: 'property', side: 'representation', price: 'price', contract: 'contract date', closing: 'closing date', source: 'lead source', rate: 'commission rate', split: 'commission share' }, p = {}; ch.forEach(k => p[k] = o[k]);
      const moved = openTasks(d).some(x => ch.includes(x.anchor) && o[x.anchor]);
      change(id, p, 'Changed ' + ch.map(k => k === 'closing' || k === 'contract' ? L[k] + (o[k] ? ' to ' + fmt(o[k]) : ' (removed)') : L[k]).join(', '), 'Deal updated');
      if (moved) startShift(id, ch);
    } else {
      const next = v('d-next'), due = v('d-due'); if (due && !next) return bad('Name the next step for that due date.');
      const nid = uid(), dd = newDeal({ ...o, stage: v('d-stage') }); if (next) dd.tasks[uid()] = mkTask({ title: next, due }); dd.log[uid()] = { at: Date.now(), text: 'Deal added', type: 'update' };
      shut(); write('deals', nid, 'set', dd).catch(() => {}); go('deal-' + nid); toast('Deal added');
    }
  }
  if (name === 'task') {
    const w = $('t-wait').checked, o = { title: v('t-title'), kind: v('t-kind'), due: v('t-due'), time: v('t-kind') === 'appt' ? v('t-time') : '', who: w ? v('t-who') : '', followUp: w ? v('t-fu') : '' };
    if (!o.title) return bad('Say what needs to happen.');
    if (w && !o.who) return bad('Enter who owes the response.'); if (w && !o.followUp) return bad('Choose a follow-up date.');
    if (o.kind !== 'task' && !o.due) return bad(o.kind === 'appt' ? 'An appointment needs a date.' : 'A deadline needs a due date.');
    const old = S.deals[id].tasks?.[t]; if (old && old.due !== o.due) { o.anchor = ''; o.offset = 0; }
    shut(); change(id, { tasks: { [t || uid()]: old ? { ...old, ...o } : mkTask(o) } }, (old ? 'Updated: ' : 'Added: ') + o.title + (o.who ? `. Waiting on ${o.who}` : '') + (o.due ? `, due ${fmt(o.due)}` : ''), old ? 'Task updated' : 'Next step saved');
  }
  if (name === 'move') doMove(v('m-date'), $('m-due') ? v('m-due') : undefined);
  if (name === 'contact') { const o = { name: v('c-name'), role: v('c-role'), phone: v('c-phone'), email: v('c-email') }; if (!o.name) return bad('Enter a name.'); shut(); change(id, { contacts: { [t || uid()]: o } }, (t ? 'Updated contact ' : 'Added contact ') + o.name, 'Contact saved'); }
  if (name === 'note') { const x = v('n-text'); if (!x) return bad('Write something, or delete the note.'); shut(); change(id, { notes: { [t]: { ...S.deals[id].notes[t], text: x } } }, 'Edited a note', 'Note saved'); }
}
function doMove(date, due) {
  const { id, t } = sheet.args, d = S.deals[id]; if (!okDate(date)) return bad('Choose a date.');
  shut();
  if (!t) { change(id, { closing: date }, 'Closing moved to ' + fmt(date), 'Closing moved to ' + fmt(date)); if (openTasks(d).some(x => x.anchor === 'closing')) startShift(id, ['closing']); return; }
  const k = d.tasks[t], p = k.who ? { followUp: date, ...(due !== undefined ? { due } : {}) } : { due: date, anchor: '', offset: 0 };
  const x = k.who ? `Follow up with ${k.who} on ${fmt(date)}: ${k.title}` : `Moved “${k.title}” to ${fmt(date)}`;
  change(id, { tasks: { [t]: p } }, x, k.who ? 'Follow-up set for ' + fmt(date) : 'Moved to ' + fmt(date));
}
function delSheet() {
  const { name, args: { id, t } } = sheet; shut();
  if (name === 'deal') { const prev = S.deals[id]; write('deals', id, 'del').catch(() => {}); go('pipeline'); toast('Deal deleted', [['Undo', () => write('deals', id, 'set', prev).catch(() => {})]], 12000); }
  if (name === 'task') change(id, { tasks: { [t]: null } }, 'Deleted task: ' + S.deals[id].tasks[t].title, 'Task deleted');
  if (name === 'contact') change(id, { contacts: { [t]: null } }, 'Removed contact ' + S.deals[id].contacts[t].name, 'Contact deleted');
  if (name === 'home') change(id, { homes: { [t]: null } }, 'Removed ' + S.deals[id].homes[t].address, 'Home deleted');
  if (name === 'note') change(id, { notes: { [t]: null } }, 'Deleted a note', 'Note deleted');
}
function setStage(id, s) {
  const d = S.deals[id]; if (!d || d.stage === s) return;
  const extra = s === 'Under Contract' && !openTasks(d).some(t => t.anchor) ? [['Add deadlines', () => startReview(id)]] : [];
  change(id, { stage: s }, `Stage changed from ${d.stage} to ${s}`, `Moved to ${s}`, extra);
}
function complete(id, t) {
  const d = S.deals[id], k = d?.tasks?.[t]; if (!k) return;
  const left = openTasks(d).filter(x => x.id !== t), extra = isClosing(k) && d.stage !== 'Closed' ? [['Mark deal closed', () => setStage(id, 'Closed')]] : !left.length && d.stage !== 'Closed' ? [['Set next step', () => open('task', { id })]] : [];
  change(id, { tasks: { [t]: { done: true, doneAt: Date.now() } } }, (k.who ? `Received from ${k.who}: ` : 'Completed: ') + k.title, k.who ? 'Marked received' : 'Done', extra);
}

/* ---------- deadline review ---------- */
function startReview(id) {
  const d = S.deals[id], T = allTemplates(); if (!T.length) { go('templates'); return toast('Create a template first.'); }
  const want = d.side === 'Seller' ? (STAGES.indexOf(d.stage) < 2 ? 'listing' : 'seller') : 'buyer';
  S.review = { id, tpl: (T.find(t => t.id === want) || T[0]).id, contract: d.contract || '', closing: d.closing || '', rows: [] }; fillReview(); go('deadlines-' + id);
}
function fillReview() {
  const r = S.review, t = allTemplates().find(x => x.id === r.tpl), have = openTasks(S.deals[r.id]).map(x => x.title.toLowerCase());
  r.rows = (t?.items || []).map(i => { const dup = have.includes(i.title.toLowerCase()); return { ...i, due: calc(r, i), st: dup ? 'no' : '', dup }; });
}
function startShift(id, anchors) {
  const d = S.deals[id];
  const rows = openTasks(d).filter(t => anchors.includes(t.anchor)).map(t => ({ tid: t.id, title: t.title, kind: t.kind, anchor: t.anchor, offset: t.offset, old: t.due, due: calc({ contract: d.contract, closing: d.closing }, t), st: '' })).filter(x => x.due && x.due !== x.old);
  if (!rows.length) return; S.review = { id, shift: 1, rows }; go('deadlines-' + id);
}
const rvStatus = (r, x, i) => { const wk = okDate(x.due) && [0, 6].includes(D(x.due).getDay()); return `<div class="row sp"><span class="sm">${okDate(x.due) ? fmt(x.due) : x.anchor ? 'Needs the ' + ANCH.find(a => a[0] === x.anchor)[1] : 'Needs a date'}${wk ? '. <b>Falls on a weekend.</b>' : ''}${okDate(x.due) && diff(x.due) < 0 ? '. <b class="late">Already past.</b>' : ''}${x.dup ? '. Already on this deal.' : ''}${x.old ? `. Was ${fmt(x.old)}` : ''}</span><div class="row"><button class="b${x.st === 'no' ? ' p' : ''}" data-a="rv" data-i="${i}" data-k="no" aria-pressed="${x.st === 'no'}" id="rn${i}">${r.shift ? 'Keep old date' : 'Skip'}</button><button class="b${x.st === 'ok' ? ' p' : ''}" data-a="rv" data-i="${i}" data-k="ok" aria-pressed="${x.st === 'ok'}" id="ry${i}">${x.st === 'ok' ? 'Confirmed' : 'Confirm'}</button></div></div>`; };
const rvFoot = r => { const left = r.rows.filter(x => !x.st).length, yes = r.rows.filter(x => x.st === 'ok').length; return `<span>${left ? `${left} left to confirm or skip` : plural(yes, 'date') + ' confirmed'}</span><button class="b p" data-a="rsave"${left || (!yes && !r.shift) ? ' disabled' : ''}>${r.shift ? 'Save changes' : 'Save ' + plural(yes, 'date')}</button>`; };
function patchReview() { const r = S.review; r.rows.forEach((x, i) => { const e = $(`r${i}-due`); if (e !== document.activeElement && e.value !== x.due) e.value = x.due; $('rw' + i).className = 'rv ' + x.st; $('rs' + i).innerHTML = rvStatus(r, x, i); }); $('rf').innerHTML = rvFoot(r); }
function vReview(id) {
  const d = S.deals[id], r = S.review; if (!d) return vDeal(id); if (!r || r.id !== id) { setTimeout(() => startReview(id)); return ''; }
  return `<div class="wrap" style="max-width:920px"><div class="head"><button class="b" data-a="open" data-id="${esc(id)}">Cancel</button><h1 style="margin-top:16px">${r.shift ? 'Move these dates too?' : 'Add deadlines'}</h1><p style="margin-top:8px">${esc(nameOf(d))}, ${esc(place(d))}</p></div>
  ${r.shift ? '<p>These dates were based on the date you just changed. Confirm each new date, or keep the old one.</p><br>' : `<div class="two"><label>Template<select id="r-tpl" data-c="rtpl">${opts(allTemplates().map(t => [t.id, t.name]), r.tpl)}</select></label><label>Contract date<input type="date" id="r-contract" data-c="rdate" data-k="contract" value="${esc(r.contract)}"></label><label>Closing date<input type="date" id="r-closing" data-c="rdate" data-k="closing" value="${esc(r.closing)}"></label></div><p class="dim" style="margin:12px 0 18px">Dates count calendar days. Check each one against the signed contract, then confirm or skip it. Nothing is saved until you do.</p>`}
  ${r.rows.map((x, i) => { return `<div class="rv ${x.st}" id="rw${i}"><div class="rvg"><label>Milestone<input id="r${i}-title" data-c="rrow" data-k="title" data-i="${i}" value="${esc(x.title)}"${r.shift ? ' readonly' : ''}></label><label>Date<input type="date" id="r${i}-due" data-c="rrow" data-k="due" data-i="${i}" value="${esc(x.due)}"></label><label>Type<select id="r${i}-kind" data-c="rrow" data-k="kind" data-i="${i}">${opts([['deadline', 'Deadline'], ['task', 'Task']], x.kind)}</select></label></div><div id="rs${i}">${rvStatus(r, x, i)}</div></div>`; }).join('')}
  ${r.shift ? '' : '<button class="b" data-a="radd" style="margin-top:12px">Add another</button>'}
  <p class="err" id="re" role="alert"></p><div class="foot row sp" id="rf">${rvFoot(r)}</div></div>`;
}
function saveReview() {
  const r = S.review, ok = r.rows.filter(x => x.st === 'ok'), tasks = {}; if (r.rows.some(x => !x.st)) return;
  for (const x of ok) tasks[x.tid || uid()] = x.tid ? { due: x.due, kind: x.kind } : mkTask({ title: x.title.trim(), kind: x.kind, due: x.due, anchor: x.anchor && calc(r, x) === x.due && x.anchor !== 'today' ? x.anchor : '', offset: +x.offset || 0 });
  const p = { tasks }; if (!r.shift) { if (r.contract) p.contract = r.contract; if (r.closing) p.closing = r.closing; }
  S.review = null; go('deal-' + r.id); if (ok.length) change(r.id, p, `${r.shift ? 'Moved' : 'Added'} ${plural(ok.length, 'date')}: ${ok.map(x => x.title).join(', ')}`, `${plural(ok.length, 'date')} saved`);
}

/* ---------- template editor ---------- */
function vTpls() {
  const e = S.edit;
  if (e) return `<div class="wrap" style="max-width:920px"><div class="head"><button class="b" data-a="tcancel">Cancel</button><h1 style="margin-top:16px">${e.isNew ? 'New template' : 'Edit template'}</h1></div><label>Template name<input id="e-name" data-c="ename" value="${esc(e.name)}"></label><br>${e.items.map((x, i) => `<div class="rv"><div class="rvg" style="grid-template-columns:minmax(0,1fr)"><label>Milestone<input id="e${i}-title" data-c="erow" data-k="title" data-i="${i}" value="${esc(x.title)}"></label></div><div class="two" style="grid-template-columns:repeat(auto-fit,minmax(128px,1fr))"><label>Type<select id="e${i}-kind" data-c="erow" data-k="kind" data-i="${i}">${opts([['deadline', 'Deadline'], ['task', 'Task']], x.kind)}</select></label><label>Days<input id="e${i}-days" type="number" min="0" inputmode="numeric" data-c="erow" data-k="days" data-i="${i}" value="${Math.abs(x.offset)}"></label><label>Before or after<select id="e${i}-dir" data-c="erow" data-k="dir" data-i="${i}">${opts([['1', 'after'], ['-1', 'before']], (x.dir ?? (x.offset < 0 ? -1 : 1)) + '')}</select></label><label>Based on<select id="e${i}-anchor" data-c="erow" data-k="anchor" data-i="${i}">${opts(ANCH, x.anchor)}</select></label></div><div><button class="b t x" data-a="erm" data-i="${i}">Remove</button></div></div>`).join('')}<button class="b" data-a="eadd">Add milestone</button><p class="err" id="ee" role="alert"></p><div class="foot row sp"><button class="b p" data-a="tsave">Save template</button>${e.isNew ? '' : '<button class="b t x" data-a="tdel">Delete template</button>'}</div></div>`;
  return `<div class="wrap"><div class="head row sp"><div><button class="b bk" data-a="nav" data-to="more">Back to menu</button><h1>Deadline templates</h1><p style="margin-top:8px;max-width:62ch">Reusable checklists for your deals. The day counts are starting points, so set them to match the contracts you use.</p></div><button class="b p" data-a="tnew">New template</button></div><div style="display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(min(100%,350px),1fr))">${allTemplates().map(t => `<section class="box"><div class="row sp"><h2>${esc(t.name)}</h2><button class="b" data-a="tedit" data-k="${esc(t.id)}" aria-label="Edit ${esc(t.name)}">Edit</button></div>${t.items.map(i => `<div class="li row sp" style="padding:8px 0;flex-wrap:nowrap"><span>${esc(i.title)}</span><span class="dim sm" style="text-align:right">${offText(i)}</span></div>`).join('')}</section>`).join('')}</div></div>`;
}
const offText = i => { const a = { contract: 'contract', closing: 'closing', today: 'adding' }[i.anchor]; return +i.offset === 0 ? (i.anchor === 'today' ? 'Day added' : i.anchor === 'closing' ? 'Closing date' : 'Contract date') : `${plural(Math.abs(i.offset), 'day')} ${i.offset < 0 ? 'before' : 'after'} ${a}`; };

/* ---------- CSV import ---------- */
function loadCSV(text, file) {
  const rows = parseCSV(text); if (rows.length < 2) return toast('That file has no deal rows under its header.');
  const { head, map } = guessColumns(rows[0]);
  const I = S.imp = { step: 2, file, head, rows: rows.slice(1), map, stages: {}, dmy: false, off: {}, dup: {} };
  const cells = ['due', 'closing', 'contract'].filter(k => map[k] >= 0).flatMap(k => I.rows.map(r => r[map[k]] || '')).map(s => s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-]\d/)).filter(Boolean);
  I.dmy = cells.some(m => +m[1] > 12) && !cells.some(m => +m[2] > 12);
  render(); scrollTo(0, 0);
}
const EXAMPLE = () => `Client,Address,Status,Next Step,Due,Closing Date,List Price,Phone,Notes
"Whitfield, Dana",2210 Juniper Lane,Pending,Order appraisal,${addD(today(), 2)},${addD(today(), 24)},"$465,000",555-0171,Lender prefers email
Tom Barlow,88 Quarry Road,Active,Send new listings,${addD(today(), 1)},,410k,555-0172,"Wants a garage, no HOA"
Tom Barlow,88 Quarry Rd.,Active,,,,410000,,
Ines Calder,17 Orchard Court Unit 4,Showing,Book second showing,sometime soon,,$352000,555-0173,
Priya Nair,,Prospect,,,,,555-0174,Met at open house`;
const steps = n => `<ol class="stp">${['Choose file', 'Match columns', 'Check rows'].map((x, i) => `<li${i + 1 === n ? ' aria-current="step"' : i + 1 < n ? ' class="ok"' : ''}><i>${i + 1 < n ? '✓' : i + 1}</i>${x}</li>`).join('')}</ol>`;
const READS = [['Client', 'k1', ['Name', 'Phone', 'Email', 'Lead source']], ['Property', 'k2', ['Address', 'Price', 'Buyer or seller']], ['Progress', 'k3', ['Stage', 'Next step', 'Due date', 'Waiting on']], ['Dates and notes', 'k4', ['Contract date', 'Closing date', 'Notes']]];
function vImport() {
  const I = S.imp;
  if (!I) return `<div class="fill"><div class="wrap"><div class="head"><button class="b bk" data-a="nav" data-to="more">Back to menu</button><h1>Import deals</h1><p class="dim" style="margin-top:4px">Bring in your spreadsheet. You check every row before anything is saved.</p>${steps(1)}</div><div class="ig"><div><div class="drop" id="drop"><span class="ui">${svg(IC.import)}</span><p><b>Drop your CSV file here</b></p><label class="b p" for="file">Choose a file</label><input type="file" id="file" data-c="file" accept=".csv,.tsv,.txt,text/csv" style="position:absolute;opacity:0;width:1px;height:1px;min-height:0"><button class="b t" data-a="example">Try an example file</button></div>
    <details id="ps" class="panel" style="margin-top:14px;padding-block:4px"><summary>Paste rows instead</summary><label>Rows, including the header<textarea id="paste" rows="6"></textarea></label><button class="b" data-a="paste" style="margin-block:8px 12px">Continue</button></details>
    <section class="panel how"><h2>Save your sheet as CSV</h2><dl><dt>Excel</dt><dd>File, Save As, then choose CSV</dd><dt>Google Sheets</dt><dd>File, Download, then Comma-separated values</dd></dl></section></div>
    <section class="panel"><h2>Columns it can read</h2><p class="dim" style="margin:4px 0 12px">Each row needs a client or a property. Everything else is optional, and your column names can differ.</p><div class="rd">${READS.map(([t, k, a]) => `<div class="${k}"><b>${t}</b><span>${a.join(', ')}</span></div>`).join('')}</div></section></div></div>${street()}</div>`;
  if (I.step === 4) return `<div class="wrap" style="max-width:920px"><div class="head"><h1>${I.saving ? `Saving ${I.n} of ${I.total}` : I.failed ? 'Some rows were not saved' : 'Import finished'}</h1><p style="margin:12px 0 20px">${I.saving ? 'Keep this page open.' : `${plural(I.made, 'deal')} added, ${I.upd} updated, ${plural(I.skipped, 'row')} left out.${I.failed ? ` ${plural(I.failed, 'row')} failed. Import the file again to add them; the saved ones will show as duplicates.` : ''}`}</p>${I.saving ? '' : `<div class="row"><button class="b p" data-a="impDone" data-to="today">See what needs you today</button><button class="b" data-a="impDone" data-to="import">Import another</button>${I.undo.length ? '<button class="b t x" data-a="impUndo">Undo this import</button>' : ''}</div>`}</div></div>`;
  if (I.step === 2) { const sv = stageVals(I); return `<div class="wrap" style="max-width:920px"><div class="head"><button class="b" data-a="impCancel">Cancel</button><h1 style="margin-top:16px">Match your columns</h1><p style="margin-top:8px">${esc(I.file)}, ${plural(I.rows.length, 'row')}. Check the guesses and fix any that are wrong.</p>${steps(2)}</div><div class="panel">
    ${FIELDS.map(([k, l]) => { const c = I.map[k], s = c >= 0 ? I.rows.map(r => r[c]).find(Boolean) : ''; return `<div class="map"><label for="m-${k}">${l}${s ? `<span class="dim" style="display:block;font-weight:400;overflow-wrap:anywhere">e.g. ${esc(s.slice(0, 50))}</span>` : ''}</label><select id="m-${k}" data-c="map" data-k="${k}">${opts([['-1', 'Not in my file'], ...I.head.map((h, i) => [i + '', h])], c + '')}</select></div>`; }).join('')}
    <div class="map"><label for="m-dmy">Dates like 3/4 mean</label><select id="m-dmy" data-c="dmy">${opts([['0', 'March 4 (month first)'], ['1', '3 April (day first)']], I.dmy ? '1' : '0')}</select></div>
    ${sv.length ? `<h2 style="margin:28px 0 8px">Match your stages</h2>${sv.map((s, i) => `<div class="map"><label for="sv${i}">${s ? esc(s) : '(blank)'}</label><select id="sv${i}" data-c="sv" data-i="${i}">${opts([...STAGES, ['skip', 'Do not import']], I.stages[s] || (s ? guessStage(s) : 'New Lead'))}</select></div>`).join('')}` : ''}
    <p class="err" id="ie" role="alert"></p></div><div class="foot row sp"><span class="dim sm">Nothing is saved yet</span><button class="b p" data-a="impNext">Check rows</button></div></div>`; }
  const R = importRows(S.imp, S.deals), dups = R.filter(r => r.match && !I.off[r.i]), open_ = dups.filter(r => !I.dup[r.i]).length, go_ = R.filter(r => !r.block && !I.off[r.i] && !(r.match && I.dup[r.i] === 'skip')).length, iss = R.filter(r => r.iss.length).length;
  return `<div class="wrap"><div class="head"><button class="b" data-a="impBack">Back to columns</button><h1 style="margin-top:16px">Check before importing</h1><p style="margin-top:8px">${plural(R.length, 'row')}${dups.length ? `, ${plural(dups.length, 'possible duplicate')}` : ', no duplicates found'}${iss ? `, ${iss} with something to check` : ''}.</p>${steps(3)}</div>
  ${dups.length ? `<h2 style="margin-bottom:10px">Possible duplicates</h2>${dups.length > 1 ? `<div class="row" style="margin-bottom:12px"><span>For all:</span><button class="b" data-a="dupAll" data-k="skip">Skip</button><button class="b" data-a="dupAll" data-k="update">Update</button><button class="b" data-a="dupAll" data-k="new">Import as new</button></div>` : ''}${dups.map(r => { const m = r.match, a = I.dup[r.i], B = (k, l) => `<button class="b${a === k ? ' p' : ''}" id="dup${r.i}${k}" data-a="dup" data-i="${r.i}" data-k="${k}" aria-pressed="${a === k}">${l}</button>`, side = (h, x) => `<div><b>${h}</b><br>${esc(x.client) || 'No client'}<br>${esc(x.property) || 'No property'}<br>${esc(x.stage)}${x.next ? '<br>' + esc(x.next) : ''}${x.closing ? '<br>Closing ' + fmt(x.closing) : ''}</div>`; return `<div class="box"><h3>${m.why}</h3><div class="cmp">${side(m.id ? 'Already saved' : 'Row ' + (m.row + 2) + ' of this file', m)}${side('Row ' + (r.i + 2) + ' of this file', r)}</div><div class="row">${B('skip', 'Skip this row')}${m.id ? B('update', 'Update saved deal') : ''}${B('new', m.id ? 'Import as new' : 'Import both')}</div></div>`; }).join('')}<p class="dim sm" style="margin-bottom:22px">Update fills in the values your file has and adds the next step. It never clears a saved value, and your existing notes and tasks stay.</p>` : ''}
  <h2 style="margin-bottom:6px">Rows</h2><table class="stack"><thead><tr><th>Import</th><th>Client</th><th>Property</th><th>Stage</th><th>Next step</th><th>Due</th><th>Closing</th></tr></thead><tbody>${R.slice(0, 300).map(r => `<tr><td data-l="Import"><input type="checkbox" id="on${r.i}" data-c="on" data-i="${r.i}" aria-label="Import row ${r.i + 2}"${r.block ? ' disabled' : I.off[r.i] ? '' : ' checked'}></td><td data-l="Client"><span><b>${esc(r.client) || '<span class="dim">None</span>'}</b>${r.iss.map(x => `<br><span class="late sm">${esc(x)}</span>`).join('')}</span></td><td data-l="Property">${esc(r.property)}</td><td data-l="Stage"><span>${r.stage === 'skip' ? 'Not imported' : chip(r.stage)}</span></td><td data-l="Next step"><span>${esc(r.next)}${r.who ? `<br><span class="dim sm">Waiting on ${esc(r.who)}</span>` : ''}</span></td><td data-l="Due">${fmt(r.due)}</td><td data-l="Closing">${fmt(r.closing)}</td></tr>`).join('')}</tbody></table>${R.length > 300 ? `<p class="dim">Showing the first 300 of ${R.length} rows. All of them will be imported.</p>` : ''}
  <p class="dim sm" style="margin-top:10px">Values that can't be read are kept in the deal's notes.</p>
  <div class="foot row sp"><span class="sm">${open_ ? `Decide on ${plural(open_, 'duplicate')} first` : ''}</span><button class="b p" data-a="impGo"${open_ || !go_ ? ' disabled' : ''}>Import ${plural(go_, 'row')}</button></div></div>`;
}
const rowTask = r => r.next ? { [uid()]: mkTask({ title: r.next, due: r.due, who: r.who, followUp: r.who ? r.due || addD(today(), 2) : '' }) } : {};
async function runImport() {
  const I = S.imp, R = importRows(S.imp, S.deals), jobs = [], now = Date.now(); I.undo = []; I.made = I.upd = I.failed = I.n = 0;
  for (const r of R) {
    const a = r.match && I.dup[r.i]; if (r.block || I.off[r.i] || a === 'skip') continue;
    const nt = [r.notes, r.raw.length ? 'From import, could not be read as entered. ' + r.raw.join('; ') : ''].filter(Boolean).join('\n'), notes = nt ? { [uid()]: { text: nt, at: now } } : {};
    if (a === 'update' && r.match.id) {
      const d = S.deals[r.match.id], p = {}; if (!d) continue;
      for (const k of ['client', 'property', 'side', 'price', 'closing', 'contract', 'source']) if (r[k]) p[k] = r[k]; if (r.hasStage) p.stage = r.stage;
      if (r.next && !openTasks(d).some(t => t.title.toLowerCase() === r.next.toLowerCase())) p.tasks = rowTask(r);
      if (nt && !list(d.notes).some(n => n.text === nt)) p.notes = notes;
      if ((r.phone || r.email) && !list(d.contacts).some(c => (r.phone && nTel(c.phone) === nTel(r.phone)) || (r.email && c.email === r.email))) p.contacts = { [uid()]: { name: r.client || 'Client', role: 'Client', phone: r.phone, email: r.email } };
      const full = logged(p, 'Updated from CSV import'), inv = inverse(d, full); jobs.push([r.match.id, 'update', full, () => { I.upd++; I.undo.push([r.match.id, 'update', inv]); }]);
    } else {
      const id = uid(), contacts = r.client || r.phone || r.email ? { [uid()]: { name: r.client || 'Client', role: 'Client', phone: r.phone, email: r.email } } : {};
      jobs.push([id, 'set', newDeal({ client: r.client, property: r.property, stage: r.stage, side: r.side, price: r.price, closing: r.closing, contract: r.contract, source: r.source, contacts, notes, tasks: rowTask(r), log: { [uid()]: { at: now, text: 'Imported from CSV', type: 'update' } } }), () => { I.made++; I.undo.push([id, 'del']); }]);
    }
  }
  I.skipped = I.rows.length - jobs.length; I.total = jobs.length; I.step = 4; I.saving = true; render(); scrollTo(0, 0);
  await pool(jobs, I); I.saving = false; render();
}
async function pool(jobs, I) { const q = [...jobs]; await Promise.all(Array.from({ length: 4 }, async () => { let j; while (j = q.shift()) { try { await write('deals', j[0], j[1], j[2], true); j[3]?.(); } catch { if (I) I.failed++; } if (I) { I.n++; if (I.n % 5 === 0) render(); } } })); }

/* ---------- export and samples ---------- */
let dl = null;
async function exportCSV() {
  const q = x => /[",\n]/.test(x = String(x ?? '')) ? '"' + x.replace(/"/g, '""') + '"' : x;
  const rows = Object.values(S.deals).map(d => { const n = nextOf(d), c = list(d.contacts).find(x => x.role === 'Client') || {}; return [d.client, d.property, d.stage, n?.t.title, n?.t.due || n?.date, n?.t.who, d.closing, d.contract, d.price, d.side, c.phone, c.email, d.source, list(d.notes).sort((a, b) => a.at - b.at).map(x => x.text).join('\n')]; });
  const csv = [['Client', 'Property', 'Stage', 'Next step', 'Due', 'Waiting on', 'Closing date', 'Contract date', 'Price', 'Side', 'Phone', 'Email', 'Lead source', 'Notes'], ...rows].map(r => r.map(q).join(',')).join('\r\n'), filename = `deals-${today()}.csv`;
  shut();
  if (window.claude?.use) { try { if (!dl) throw 0; await dl.save({ filename, data: csv }); toast('Export ready'); } catch { toast('The export was not saved.'); } }
  else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = filename; a.click(); toast('Exported'); }
}
/* client, property, stage, side, price, closing offset, tasks: title|kind(d or t)|due offset|who|follow-up offset */
const SAMPLE = `Maria Reyes;1418 Alder Ct;Under Contract;Buyer;438000;16;Deliver earnest money receipt|d|-2,Schedule home inspection|t|1
Tom and Lena Hart;77 Mill Pond Rd;Under Contract;Seller;612000;21;Repair response|d|4|Buyer's agent, Joel Kim|-1
Aisha Bello;305 Sycamore St Unit 2;Closing;Buyer;289500;3;Confirm clear to close|t|0|Lender, Rosa Diaz|0,Final walkthrough|t|2
Greg Olsen;9 Harbor View Ln;Offer;Buyer;725000;;Send counteroffer to client|d|0
Chen Family;2210 Juniper Ln;Active;Seller;465000;;Review showing feedback with sellers|t|-1
Dev Patel;640 Foundry Ave;Under Contract;Buyer;398000;27;Inspection period ends|d|3,Send repair list|t|1
Nora Quinn;118 Larkspur Way;Closing;Seller;540000;6;Collect repair receipts|t|2,Sign deed package|d|5|Title company, Ana Ruiz|3
Marcus Webb;52 Orchard Ct;Active;Buyer;360000;;Set up Saturday tour|t|2
Helen Sato;801 Prairie Dr;New Lead;Seller;;;
Brooke Lindgren;44 Cedar Hollow;Offer;Seller;515000;;Reply to second offer|d|1
The Okafors;1290 Ridgeline Blvd;Under Contract;Buyer;689000;33;Appraisal report|t||Appraiser, Dale Price|4
Sam Whitaker;;New Lead;Buyer;420000;;Call about pre-approval|t|0
Priya Nair;16 Garnet Pl;Active;Seller;334000;;Listing photos|t||Photographer, Eli Stone|2
Julian Cross;230 Old Station Rd;Under Contract;Seller;475000;19;Financing contingency ends|d|7|Buyer's lender|5
Fatima Haddad;67 Beacon Hill Ter;Active;Buyer;805000;;
Owen Gallagher;3901 Lakeshore Dr;Active;Seller;1150000;;Price review with seller|t|9
Rita Morales;14 Willow Bend;New Lead;Buyer;;;Send buyer agreement|t|5
Ben Kowalski;508 Elm Grove;Offer;Buyer;382000;;Seller's answer on offer|t||Listing agent, Tess Ward|1
Grace Liu;72 Copper Ln;Closing;Buyer;450000;12;Review closing disclosure|d|9
Hank Dawson;1507 Meadowlark Rd;Active;Seller;298000;;HOA documents|t||HOA office|6
Tara Singh;33 Summit Cir;New Lead;Seller;;;Prepare market analysis|t|10
Victor Almeida;960 Quarry Rd;Active;Buyer;530000;;Send new listings|t|8
Joan Fischer;25 Birch Ter;New Lead;Buyer;310000;;Check in after open house|t|12
Leo Martin;411 Canal St Unit 9;Active;Buyer;275000;;Tour new condo listings|t|11
Diane Brooks;1842 Fox Run;Under Contract;Seller;560000;40;Confirm appraisal result|t|14
Kofi Mensah;7 Stonegate Dr;Active;Seller;645000;;Refresh listing photos|t|15
Emily Tran;219 Magnolia Ave;New Lead;Seller;;;
Carl Jensen;86 Harvest Ln;Closed;Buyer;372000;-9;
Sofia Rossi;1033 Bluebird Ct;Closed;Seller;488000;-20;Ask for a review|t|13
Andre Lewis;5 Granite Way;Closed;Buyer;415000;-31;`;
const NOTES = { 0: 'Prefers texts after 5 pm. Lender is ready to lock the rate.', 1: 'Sellers will pay for the water heater but not the deck.', 2: 'Lender still needs the last two pay stubs.', 3: 'Top of budget is 740. Wants a quick close.', 13: 'Buyer changed jobs last month, so watch the loan.' };
async function sample() {
  shut(); const t = today(), jobs = SAMPLE.split('\n').map((l, i) => {
    const [client, property, stage, side, price, cl, tk] = l.split(';'), now = Date.now(), d = newDeal({ client, property, stage, side, price: +price || null, closing: cl ? addD(t, +cl) : '', contract: ['Under Contract', 'Closing'].includes(stage) ? addD(t, -9 - i % 5) : '', sample: true });
    for (const p of joinNames(tk || '')) { const [title, k, due, who, fu] = p.split('|'); d.tasks[uid()] = mkTask({ title, kind: k === 'd' ? 'deadline' : 'task', due: due === '' ? '' : addD(t, +due), who: whoName(who), followUp: who ? addD(t, +fu) : '' }); if (who?.includes(', ')) { const [role, name] = who.split(', '); d.contacts[uid()] = { name, role, phone: '555-01' + pad(50 + i), email: '' }; } }
    d.contacts[uid()] = { name: client, role: 'Client', phone: '555-01' + pad(10 + i), email: '' };
    d.source = ['Referral', 'Past client', 'Open house', 'Online', 'Referral', 'Yard sign'][i % 6];
    if (['Under Contract', 'Closing'].includes(stage)) E.DOCS[side].forEach((n, k) => { d.docs[uid()] = { name: n, status: k < 3 ? 'Signed' : k === 3 ? 'With client' : 'Needed' }; });
    if (i === 7) { d.homes[uid()] = { address: '18 Tanager Ct', date: addD(t, -4), reaction: 'Loved it', note: 'Wants a second visit', photo: '' }; d.homes[uid()] = { address: '402 Mill St', date: addD(t, -4), reaction: 'Not for them', note: 'Yard too small', photo: '' }; }
    if (i === 15) d.tasks[uid()] = mkTask({ title: 'Walk the property with Owen', kind: 'appt', due: t, time: '15:00' });
    if (NOTES[i]) d.notes[uid()] = { text: NOTES[i], at: now - 864e5 * 2 };
    d.log[uid()] = { at: now - 864e5 * (9 + i % 7), text: 'Deal added', type: 'update' }; if (stage !== 'New Lead') d.log[uid()] = { at: now - 864e5 * (2 + i % 5), text: `Stage changed to ${stage}`, type: 'update' };
    return ['deals', d]; }).map(([, d]) => [uid(), 'set', d]);
  if (!S.mode) return toast('Your saved deals are not connected yet.');
  const I = { failed: 0, n: 0 }; toast('Adding sample deals…', [], 6000); await pool(jobs, I); go('today'); render(); toast(I.failed ? `${I.failed} sample deals could not be saved.` : 'Sample deals added');
}
const whoName = w => { if (!w) return ''; const [role, name] = w.split(', '); return name ? `${name} (${role.toLowerCase()})` : w; };
function joinNames(s) { const out = []; for (const p of s.split(',')) { if (/\|[dt]\|/.test(p)) out.push(p); else if (p) out[out.length - 1] += ',' + p; } return out; }
async function clearSample() { shut(); const all = Object.entries(S.deals).filter(e => e[1].sample), I = { failed: 0, n: 0 }; toast('Removing sample deals…', [], 6000); await pool(all.map(([id]) => [id, 'del']), I); render(); toast(I.failed ? 'Some sample deals could not be removed.' : 'Sample deals removed', [['Undo', async () => { await pool(all.map(([id, d]) => [id, 'set', d]), I); render(); }]], 10000); }

const E = window.makeExtras({ S, $, esc, uid, iso, today, D, addD, diff, okDate, fmt, rel, money, plural, list, opts, STAGES, svg, IC, fold, closings, narrow, short, vol, stg, pill, nameOf, place, openTasks, attn, action, change, write, toast: (...a) => toast(...a), open, shut, go: x => go(x), render: () => render(), mkTask, buildToday: () => buildToday(S.deals), itemRow, street, parsePrice });

/* ---------- toast, routing, rendering ---------- */
let tt, tacts = [];
function toast(m, acts = [], ms = 7000) { clearTimeout(tt); tacts = acts; const t = $('toast'); t.innerHTML = `<span>${esc(m)}</span>${acts.map((a, i) => `<button data-a="toast" data-i="${i}">${esc(a[0])}</button>`).join('')}`; t.hidden = false; tt = setTimeout(() => t.hidden = true, ms); }
const route = () => location.hash.slice(1) || 'today';
const go = r => { if (route() === r) render(); else location.hash = r; };
const NAV = [['today', 'Today'], ['pipeline', 'Deals'], ['business', 'Business']], PAGES = { pipeline: vPipe, business: () => E.vBusiness(), more: () => E.vMore(), templates: vTpls, import: vImport, today: vToday };
let shown = '';
const ID = /^[A-Za-z0-9]+$/;
function render() {
  if (!S.ready) return;
  const r = route(), m = r.match(/^(deal|deadlines)-(.+)$/), cur = m ? '' : PAGES[r] ? r : 'today', tabOn = cur;
const L = (k, l, ic) => `<a href="#${k}"${tabOn === k ? ' aria-current="page"' : ''}>${ic ? svg(IC[k]) : ''}${l}</a>`, nav = NAV.map(x => L(...x)).join('');
  if ($('nav').innerHTML !== nav) { $('nav').innerHTML = nav; $('tabs').innerHTML = NAV.map(x => L(...x, 1)).join(''); }
  $('add').hidden = r.startsWith('deadlines');
  const mo = cur === 'more'; $('menu').setAttribute('aria-expanded', mo); $('menu').setAttribute('aria-label', mo ? 'Close menu' : 'Menu'); $('menu').querySelector('path').setAttribute('d', mo ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16');
  const same = shown === r, act = document.activeElement, fid = main.contains(act) ? act.id : '', sel = fid && 'selectionStart' in act ? [act.selectionStart, act.selectionEnd] : null;
  const keep = {}, scr = {}; if (same) { for (const e of main.querySelectorAll('textarea,input[id^=log-],select#lt')) keep[e.id] = e.value; for (const i of ['board', 'chips', 'stg']) if ($(i)) scr[i] = $(i).scrollLeft; }
  const od = same ? [...main.querySelectorAll('details[open]:not([data-p])')].map(x => x.id) : [];
  main.innerHTML = m ? (m[1] === 'deal' ? vDeal(m[2]) : vReview(m[2])) : PAGES[cur]();
  for (const i of od) if ($(i)) $(i).open = true;
  for (const i in keep) if ($(i)) $(i).value = keep[i]; for (const i in scr) if ($(i)) $(i).scrollLeft = scr[i];
  if (fid && $(fid)) { $(fid).focus({ preventScroll: true }); if (sel?.[0] != null) try { $(fid).setSelectionRange(...sel); } catch {} }
  if (!same) { scrollTo(0, 0); shown = r; if (!m && r !== 'more') S.last = r; S.tl = false; }
}
addEventListener('hashchange', () => { if (dlg.open) shut(); render(); });

const A = {
  nav: e => { shut(); go(e.to); }, back: () => go(S.last.replace('#', '')), open: e => go('deal-' + e.id), filter: e => { S.filter = e.k; render(); }, day: e => { S.filter = S.filter === e.k ? 'all' : e.k; render(); }, tab: e => { S.tab = +e.i; S.view = 'board'; saveUI(); render(); }, stageSheet: e => open('stage', { id: e.id }), setSt: e => { const { id } = sheet.args; shut(); setStage(id, e.k); }, glance: e => { S.view = 'board'; S.tab = +e.i; S.q = ''; saveUI(); go('pipeline'); setTimeout(() => $('board') && A.col(e), 80); },
  newDeal: () => open('deal'), editDeal: e => open('deal', { id: e.id }), shut, del: delSheet,
  task: e => open('task', { id: e.id, t: e.t || '' }), move: e => open('move', { id: e.id, t: e.t || '' }), contact: e => open('contact', { id: e.id, t: e.t || '' }), note: e => open('note', { id: e.id, t: e.t }),
  done: e => complete(e.id, e.t), closeDeal: e => setStage(e.id, 'Closed'), quick: e => { const k = $('m-due') ? v('m-due') : undefined; doMove(e.v, k); },
  reopen: e => change(e.id, { tasks: { [e.t]: { done: false, doneAt: 0 } } }, 'Reopened: ' + S.deals[e.id].tasks[e.t].title, 'Reopened'), tl: () => { S.tl = true; render(); },
  view: e => { S.view = e.k; saveUI(); render(); }, sort: e => { S.dir = S.sort === e.k ? -S.dir : 1; S.sort = e.k; saveUI(); render(); },
  col: e => $('board').scrollTo({ left: $('col' + e.i).offsetLeft - $('board').offsetLeft, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }),
  setup: e => startReview(e.id),
  rv: e => { const x = S.review.rows[e.i]; if (e.k === 'ok' && (!okDate(x.due) || !x.title.trim())) { $('re').textContent = `Row ${+e.i + 1} needs a name and a date before you confirm it.`; $(`r${e.i}-${x.title.trim() ? 'due' : 'title'}`).focus(); return; } x.st = x.st === e.k ? '' : e.k; render(); },
  radd: () => { S.review.rows.push({ title: '', kind: 'deadline', due: '', anchor: '', offset: 0, st: '' }); render(); $(`r${S.review.rows.length - 1}-title`).focus(); }, rsave: saveReview,
  tedit: e => { const t = allTemplates().find(x => x.id === e.k); S.edit = JSON.parse(JSON.stringify(t)); render(); scrollTo(0, 0); }, tnew: () => { S.edit = { id: uid(), isNew: true, name: '', items: [{ title: '', kind: 'deadline', anchor: 'contract', offset: 3 }] }; render(); scrollTo(0, 0); }, tcancel: () => { S.edit = null; render(); },
  eadd: () => { S.edit.items.push({ title: '', kind: 'deadline', anchor: 'contract', offset: 0 }); render(); $(`e${S.edit.items.length - 1}-title`).focus(); }, erm: e => { S.edit.items.splice(e.i, 1); render(); },
  tsave: () => { const t = S.edit, items = t.items.filter(i => i.title.trim()).map(i => ({ title: i.title.trim(), kind: i.kind, anchor: i.anchor, offset: +i.offset || 0 })); if (!t.name.trim() || !items.length) { $('ee').textContent = 'Add a name and at least one milestone.'; return; } S.edit = null; write('templates', t.id, 'set', { name: t.name.trim(), items }).catch(() => {}); toast('Template saved'); },
  tdel: () => { const t = S.edit, prev = S.tpls[t.id] || { name: t.name, items: allTemplates().find(x => x.id === t.id).items }; S.edit = null; write('templates', t.id, 'set', { deleted: true, name: t.name }).catch(() => {}); toast('Template deleted', [['Undo', () => write('templates', t.id, 'set', prev).catch(() => {})]]); },
  paste: () => loadCSV($('paste').value, 'Pasted rows'), example: () => loadCSV(EXAMPLE(), 'Example file'), impCancel: () => { S.imp = null; render(); }, impBack: () => { S.imp.step = 2; render(); },
  impNext: () => { const m = S.imp.map; if (m.client < 0 && m.property < 0) { $('ie').textContent = 'Match a client or a property column first.'; return; } S.imp.step = 3; render(); scrollTo(0, 0); },
  dup: e => { S.imp.dup[e.i] = e.k; render(); }, dupAll: e => { for (const r of importRows(S.imp, S.deals)) if (r.match && !S.imp.off[r.i]) S.imp.dup[r.i] = e.k === 'update' && !r.match.id ? 'skip' : e.k; render(); }, impGo: () => { runImport(); },
  impDone: e => { S.imp = null; S.filter = 'all'; go(e.to); }, impUndo: async () => { const u = S.imp.undo; S.imp = null; await pool(u, { failed: 0, n: 0 }); go('pipeline'); toast('Import undone'); },
  ...E.A, menu: () => { if (route() === 'more') { const y = S.menuY || 0; go(S.menuFrom || 'today'); setTimeout(() => scrollTo(0, y), 60); } else { S.menuFrom = route(); S.menuY = scrollY; go('more'); } }, wrev: () => { S.op.wr = true; go('business'); }, export: exportCSV, sample, clearSample, toast: e => { const f = tacts[e.i]?.[1]; $('toast').hidden = true; f?.(); }
};
document.addEventListener('click', e => { const sm = e.target.closest('details[data-p] > summary'); if (sm) { S.op[sm.parentNode.id] = !sm.parentNode.open; saveUI(); return; } const b = e.target.closest('[data-a]'); if (b) { A[b.dataset.a]?.({ ...b.dataset }); return; } if (e.target === dlg) { const r = dlg.getBoundingClientRect(); if (e.clientY < r.top || e.clientY > r.bottom || e.clientX < r.left || e.clientX > r.right) shut(); } });
const C = {
  ...E.C, kind: e => { $('t-tl').hidden = e.value !== 'appt'; }, stage: (e, x) => setStage(x.id, e.value), fstage: e => { S.stage = e.value; render(); }, sort: e => { S.sort = e.value; S.dir = 1; saveUI(); render(); }, wait: e => { $('t-w').hidden = !e.checked; },
  rtpl: e => { S.review.tpl = e.value; fillReview(); render(); },
  rdate: (e, x) => { const r = S.review; for (const i of r.rows) i.was = calc(r, i); r[x.k] = e.value; for (const i of r.rows) { if (i.anchor === x.k && (i.due === i.was || !i.due)) { const n = calc(r, i); if (n !== i.due) { i.due = n; if (i.st === 'ok') i.st = ''; } } } patchReview(); },
  rrow: (e, x) => { const r = S.review.rows[x.i]; r[x.k] = e.value; if (x.k === 'due') { r.st = ''; patchReview(); } },
  ename: e => { S.edit.name = e.value; }, erow: (e, x) => { const i = S.edit.items[x.i]; if (x.k === 'days' || x.k === 'dir') { const n = Math.abs(parseInt($(`e${x.i}-days`).value) || 0); i.dir = +$(`e${x.i}-dir`).value; i.offset = n ? n * i.dir : 0; } else i[x.k] = e.value; },
  file: async e => { const f = e.files[0]; if (!f) return; if (/\.xls[xm]?$/i.test(f.name)) return toast('That is an Excel file. Save it as CSV first.'); if (f.size > 5e6) return toast('That file is over 5 MB. Split it into smaller files.'); loadCSV(await f.text(), f.name); },
  map: (e, x) => { S.imp.map[x.k] = +e.value; S.imp.dup = {}; render(); }, dmy: e => { S.imp.dmy = e.value === '1'; }, sv: (e, x) => { S.imp.stages[stageVals(S.imp)[x.i]] = e.value; }, on: (e, x) => { S.imp.off[x.i] = !e.checked; render(); }
};
document.addEventListener('change', e => { const k = e.target.dataset?.c; if (k) C[k]?.(e.target, { ...e.target.dataset }); });
document.addEventListener('input', e => { if (e.target.dataset?.i === 'q') { S.q = e.target.value; $('pb').innerHTML = pipeBody(); } else if (['ename', 'erow'].includes(e.target.dataset?.c)) C[e.target.dataset.c](e.target, { ...e.target.dataset }); snap(); });
document.addEventListener('submit', e => { e.preventDefault(); const f = e.target.dataset.f, id = e.target.dataset.id;
  if (f === 'sheet') return saveSheet();
  if (f === 'doc') { const b = $('log-doc-' + id), n = b.value.trim(); if (!n) return b.focus(); b.value = ''; return E.addDoc(id, n); }
  const box = $((f === 'note' ? 'note-' : 'log-') + id), x = box.value.trim(); if (!x) return box.focus(); const type = $('lt').value; box.value = '';
  if (f === 'note') change(id, { notes: { [uid()]: { text: x, at: Date.now() } } }, 'Added a note', 'Note saved'); else change(id, {}, `${type}: ${x}`, 'Activity logged', [], type); });
/* drag between columns on a computer; phones use the stage menu on each card */
let drag = '';
document.addEventListener('dragstart', e => { const c = e.target.closest?.('.card'); if (c) { drag = c.dataset.id; e.dataTransfer.setData('text/plain', drag); e.dataTransfer.effectAllowed = 'move'; } });
document.addEventListener('dragover', e => { const c = e.target.closest?.('.col,#drop'); document.querySelectorAll('.over').forEach(x => x !== c && x.classList.remove('over')); if (c) { e.preventDefault(); c.classList.add('over'); } });
document.addEventListener('dragend', () => { drag = ''; document.querySelectorAll('.over').forEach(x => x.classList.remove('over')); });
document.addEventListener('drop', e => { const c = e.target.closest?.('.col,#drop'); if (!c) return; e.preventDefault(); c.classList.remove('over'); if (c.id === 'drop') C.file({ files: e.dataTransfer.files }); else if (drag) setStage(drag, c.dataset.stage); });
/* a page left open overnight moves on to the new day */
let day = today(); const tickDay = () => { if (today() !== day) { day = today(); render(); } }; setInterval(tickDay, 60000); document.addEventListener('visibilitychange', () => document.hidden || tickDay());

/* keep unfinished typing through a page update */
const state = () => { const vals = {}; if (sheet) for (const e of dlg.querySelectorAll('input,select,textarea')) if (e.id) vals[e.id] = e.type === 'checkbox' ? e.checked : e.value; const draft = {}; for (const e of main.querySelectorAll('textarea,input[id^=log-]')) if (e.value) draft[e.id] = e.value; return { filter: S.filter, q: S.q, stage: S.stage, review: S.review, edit: S.edit, imp: S.imp?.saving ? null : S.imp, sheet: sheet && { ...sheet, vals }, draft }; };
const snap = () => window.claude?.hot?.snapshot?.(state); snap();
const start = async d => {
  d ||= {}; for (const k of ['filter', 'q', 'stage', 'review', 'edit', 'imp']) if (d[k]) S[k] = d[k];
  await connect();
  if (d.sheet || Object.keys(d.draft || {}).length) { for (let i = 0; i < 100 && !S.ready; i++) await wait(100); if (S.ready) { for (const k in d.draft) if ($(k)) $(k).value = d.draft[k]; if (d.sheet) open(d.sheet.name, d.sheet.args, d.sheet.vals); } }
};
if (window.claude?.hot?.ready) claude.hot.ready(start); else start(window.claude?.hot?.data);
window.claude?.use?.('downloads').then(x => dl = x).catch(() => {});
}
