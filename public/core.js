/* Deal rules with no page or network code, so they can be tested on their own.
   The browser loads this as window.DealCore; Node tests load it with require(). */
(root => {
const clock = { now: () => new Date() }; // tests replace this to fix "today"
const today = () => iso(clock.now());

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const STAGES = ['New Lead', 'Active', 'Offer', 'Under Contract', 'Closing', 'Closed'];
const SRC = ['Referral', 'Past client', 'Open house', 'Online', 'Yard sign', 'Other'];
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const D = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addD = (s, n) => { const d = D(s); d.setDate(d.getDate() + n); return iso(d); };
const diff = s => Math.round((D(s) - D(today())) / 864e5);
const okDate = s => /^\d{4}-\d\d-\d\d$/.test(s || '') && iso(D(s)) === s;
const list = o => Object.entries(o || {}).filter(e => isObj(e[1])).map(([id, v]) => ({ id, ...v }));

/* ---------- saving: patches merge, null removes, and every change can be undone ---------- */
const merge = (a, p) => { const o = { ...(isObj(a) ? a : {}) }; for (const k in p) o[k] = isObj(p[k]) ? merge(o[k], p[k]) : p[k]; return o; };
const inverse = (prev, p) => { const o = {}; for (const k in p) o[k] = isObj(p[k]) && isObj(prev?.[k]) ? inverse(prev[k], p[k]) : prev?.[k] ?? null; return o; };
function newDeal(o) { return { client: '', property: '', stage: 'New Lead', side: '', price: null, closing: '', contract: '', source: '', rate: null, split: null, contacts: {}, notes: {}, tasks: {}, docs: {}, homes: {}, log: {}, created: Date.now(), updated: Date.now(), ...o }; }
const mkTask = o => ({ title: '', kind: 'task', due: '', who: '', followUp: '', done: false, doneAt: 0, anchor: '', offset: 0, time: '', at: Date.now(), ...o });

/* ---------- what needs attention ---------- */
const openTasks = d => list(d.tasks).filter(t => !t.done);
const attn = t => { const a = [t.who ? t.followUp : '', t.due].filter(okDate).sort(); return a[0] || ''; };
const action = t => t.who ? `Follow up with ${t.who}: ${t.title}` : t.title;
const rank = (a, b) => (b.deadline - a.deadline) || a.date.localeCompare(b.date);
const sortT = (a, b) => a.date.localeCompare(b.date) || b.deadline - a.deadline || (a.t?.time || '99').localeCompare(b.t?.time || '99');
const isClosing = t => (t.anchor === 'closing' && +t.offset === 0) || /^closing( day)?$/i.test(t.title);
function nextOf(d) {
  const o = openTasks(d), dated = o.filter(attn).map(t => ({ t, date: attn(t), deadline: +(t.kind === 'deadline') })).sort((a, b) => a.date.localeCompare(b.date) || b.deadline - a.deadline);
  return dated[0] || (o[0] ? { t: o[0], date: '' } : null);
}
function buildToday(deals) {
  const g = { overdue: [], today: [], week: [], waiting: [], none: [] }; let track = 0; const allWait = [];
  for (const [id, d] of Object.entries(deals)) {
    let hit = 0; const o = openTasks(d);
    for (const t of o) {
      const date = attn(t); if (!date) continue;
      const it = { id, d, t, date, deadline: +(t.kind === 'deadline') }, n = diff(date); let k = '';
      if (n < 0) k = 'overdue'; else if (n === 0) k = 'today';
      else if (!t.who) k = n <= 7 ? 'week' : '';
      else if (okDate(t.due) && diff(t.due) <= 7) { k = 'week'; it.date = t.due; } else k = 'waiting';
      if (k) { g[k].push(it); hit = 1; } if (t.who) allWait.push(it);
    }
    if (d.stage === 'Closed') continue;
    if (okDate(d.closing) && diff(d.closing) <= 7 && !o.some(isClosing)) { const n = diff(d.closing); g[n < 0 ? 'overdue' : n ? 'week' : 'today'].push({ id, d, t: null, date: d.closing, deadline: 1 }); hit = 1; }
    if (!o.some(attn)) { g.none.push({ id, d, t: o[0] || null, none: 1, date: '' }); hit = 1; }
    if (!hit) track++;
  }
  g.overdue.sort(rank); g.today.sort((a, b) => (b.t?.kind === 'appt') - (a.t?.kind === 'appt') && !a.deadline && !b.deadline ? (b.t?.kind === 'appt') - (a.t?.kind === 'appt') : sortT(a, b)); g.week.sort(sortT); g.waiting.sort((a, b) => a.date.localeCompare(b.date)); allWait.sort((a, b) => a.date.localeCompare(b.date));
  g.none.sort((a, b) => STAGES.indexOf(b.d.stage) - STAGES.indexOf(a.d.stage));
  return { ...g, allWait, track };
}

/* ---------- deadline templates ---------- */
const DEFAULTS = {
  buyer: { name: 'Buyer under contract', items: [['Deliver earnest money', 'deadline', 'contract', 3], ['Schedule home inspection', 'task', 'contract', 2], ['Submit loan application', 'deadline', 'contract', 5], ['Inspection period ends', 'deadline', 'contract', 10], ['Confirm appraisal is ordered', 'task', 'contract', 12], ['Financing contingency ends', 'deadline', 'contract', 21], ['Confirm clear to close', 'task', 'closing', -5], ['Review closing disclosure', 'deadline', 'closing', -3], ['Final walkthrough', 'task', 'closing', -1], ['Closing day', 'deadline', 'closing', 0]] },
  seller: { name: 'Listing under contract', items: [['Confirm earnest money received', 'deadline', 'contract', 3], ['Send seller disclosures', 'deadline', 'contract', 3], ['Respond to repair requests', 'deadline', 'contract', 12], ['Confirm appraisal result', 'task', 'contract', 20], ['Buyer financing contingency ends', 'deadline', 'contract', 21], ['Collect repair receipts', 'task', 'closing', -7], ['Schedule utility transfer', 'task', 'closing', -5], ['Closing day', 'deadline', 'closing', 0]] },
  listing: { name: 'New listing launch', items: [['Sign listing agreement', 'deadline', 'today', 1], ['Book photographer', 'task', 'today', 2], ['Collect seller disclosures', 'task', 'today', 5], ['Install sign and lockbox', 'task', 'today', 6], ['Publish listing', 'deadline', 'today', 7]] }
};
const ANCH = [['contract', 'contract date'], ['closing', 'closing date'], ['today', 'the day I add it']];
const toItem = ([title, kind, anchor, offset]) => ({ title, kind, anchor, offset });
const templates = (saved = {}) => { const o = {}; for (const k in DEFAULTS) o[k] = { name: DEFAULTS[k].name, items: DEFAULTS[k].items.map(toItem) }; for (const k in saved) o[k] = saved[k]; return Object.entries(o).filter(e => !e[1].deleted).map(([id, t]) => ({ id, name: t.name, items: t.items || [] })); };
const calc = (r, it) => { const b = it.anchor === 'today' ? today() : r[it.anchor]; return okDate(b) ? addD(b, +it.offset || 0) : ''; };

/* ---------- spreadsheet import ---------- */
const parsePrice = s => { const m = String(s || '').replace(/[$,\s]/g, '').match(/^(\d+(?:\.\d+)?)([km])?/i); return m ? Math.round(m[1] * ({ k: 1e3, m: 1e6 }[(m[2] || '').toLowerCase()] || 1)) : null; };
const FIELDS = [['client', 'Client name', /^(client|customer|name|full ?name|contact|contact ?name|client ?name|buyer|seller|first ?name)s?$/i], ['last', 'Client last name (if separate)', /^(last ?name|surname)$/i], ['property', 'Property address', /address|property|listing|home/i], ['stage', 'Stage', /stage|status|phase/i], ['next', 'Next step', /next|to-?do|task|action/i], ['due', 'Next step due date', /due|follow.?up|deadline/i], ['who', 'Waiting on', /waiting|blocked|owes/i], ['closing', 'Closing date', /clos|coe|settle/i], ['contract', 'Contract date', /contract|accepted|effective|executed/i], ['price', 'Price', /price|amount|value|budget/i], ['side', 'Buyer or seller', /side|represent|type/i], ['phone', 'Client phone', /phone|mobile|cell/i], ['email', 'Client email', /e-?mail/i], ['source', 'Lead source', /source|referr|came from/i], ['notes', 'Notes', /note|comment|remark/i]];
function parseCSV(s) {
  s = s.replace(/^\uFEFF/, ''); const head = s.split(/\r?\n/).find(l => l.trim()) || ''; const sep = [',', '\t', ';'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const out = []; let row = [], c = '', q = false;
  for (let i = 0; i < s.length; i++) { const ch = s[i]; if (q) { if (ch === '"') { if (s[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; } else if (ch === '"' && !c.trim()) { q = true; c = ''; } else if (ch === sep) { row.push(c.trim()); c = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(c.trim()); out.push(row); row = []; c = ''; } else c += ch; }
  if (c || row.length) { row.push(c.trim()); out.push(row); }
  return out.filter(r => r.some(x => x));
}
const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function parseDate(s, dmy) {
  s = String(s || '').trim(); if (!s) return ''; let y, m, d, x;
  if (x = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[T ].*)?$/)) [, y, m, d] = x;
  else if (x = s.match(/^(\d{1,2})[-\/.](\d{1,2})(?:[-\/.](\d{2}|\d{4}))?(?: .*)?$/)) { [m, d] = dmy ? [x[2], x[1]] : [x[1], x[2]]; y = x[3]; }
  else if (/^[345]\d{4}$/.test(s)) { const e = new Date(1899, 11, 30); e.setDate(e.getDate() + +s); return iso(e); }
  else { const p = s.replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i, ''); if (x = p.match(/^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{2,4}))?$/i)) { m = MON.indexOf(x[1].slice(0, 3).toLowerCase()) + 1; d = x[2]; y = x[3]; } else if (x = p.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?(?:,?[\s-]+(\d{2,4}))?$/i)) { m = MON.indexOf(x[2].slice(0, 3).toLowerCase()) + 1; d = x[1]; y = x[3]; } else return null; }
  if (y && String(y).length === 2) y = '20' + y;
  if (!y) { const n = clock.now().getFullYear(); const c = [n - 1, n, n + 1].map(k => `${k}-${pad(+m)}-${pad(+d)}`).filter(okDate); if (!c.length) return null; return c.sort((a, b) => Math.abs(diff(a)) - Math.abs(diff(b)))[0]; }
  const r = `${y}-${pad(+m)}-${pad(+d)}`; return okDate(r) ? r : null;
}
const guessStage = s => { const e = STAGES.find(x => x.toLowerCase() === s.toLowerCase()); if (e) return e; return /lost|dead|cancel|withdraw|expired|terminated/i.test(s) ? 'skip' : /closed|sold|settled|won|complete/i.test(s) ? 'Closed' : /contract|pending|escrow|accept|option/i.test(s) ? 'Under Contract' : /clos|clear/i.test(s) ? 'Closing' : /offer|negotiat/i.test(s) ? 'Offer' : /active|list|show|search|tour/i.test(s) ? 'Active' : 'New Lead'; };
const AB = { street: 'st', avenue: 'ave', road: 'rd', drive: 'dr', lane: 'ln', court: 'ct', boulevard: 'blvd', place: 'pl', circle: 'cir', terrace: 'ter', trail: 'trl', parkway: 'pkwy', highway: 'hwy', north: 'n', south: 's', east: 'e', west: 'w', apartment: '', apt: '', unit: '', suite: '', ste: '', '#': '' };
const nAddr = s => { const p = String(s || '').toLowerCase().split(','); return (p[0] + ' ' + (p[1] && /apt|unit|ste|suite|#/.test(p[1]) ? p[1] : '')).replace(/#/g, ' ').replace(/[^a-z0-9 ]/g, '').split(/\s+/).map(w => AB[w] ?? w).filter(Boolean).join(' '); };
const nName = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w && w !== 'and').sort().join(' ');
const nTel = s => String(s || '').replace(/\D/g, '').slice(-10);
const stageVals = I => I.map.stage < 0 ? [] : [...new Set(I.rows.map(r => r[I.map.stage] || ''))];
function guessColumns(header) {
  const head = header.map((h, i) => h || 'Column ' + (i + 1)), map = {}, used = new Set();
  for (const [k, , re] of FIELDS) { const pick = head.findIndex((h, i) => !used.has(i) && re.test(h) && !(k === 'due' && /clos/i.test(h)) && !(k === 'next' && /date|due/i.test(h)) && !(k === 'property' && /type|e-?mail|phone/i.test(h)) && !(k === 'contract' && /price/i.test(h)) && !(k === 'side' && /property/i.test(h)) && !(k === 'closing' && /price|cost/i.test(h))); map[k] = pick; if (pick >= 0) used.add(pick); }
  return { head, map };
}
function importRows(I, deals) {
  const g = (r, k) => I.map[k] >= 0 ? (r[I.map[k]] || '').trim() : '';
  const ex = Object.entries(deals).map(([id, d]) => ({ id, client: d.client, property: d.property, a: nAddr(d.property), n: nName(d.client), tel: list(d.contacts).map(c => nTel(c.phone)).filter(x => x.length > 6), em: list(d.contacts).map(c => (c.email || '').toLowerCase()).filter(Boolean), stage: d.stage, closing: d.closing, next: nextOf(d)?.t.title || '' }));
  const seen = [];
  return I.rows.map((r, i) => {
    const o = { i, client: [g(r, 'client'), g(r, 'last')].filter(Boolean).join(' '), property: g(r, 'property'), next: g(r, 'next'), who: g(r, 'who'), phone: g(r, 'phone'), email: g(r, 'email'), notes: g(r, 'notes'), source: (x => !x ? '' : SRC.find(k => k.toLowerCase() === x.toLowerCase()) || (/refer/i.test(x) ? 'Referral' : /past|repeat/i.test(x) ? 'Past client' : /open/i.test(x) ? 'Open house' : /sign/i.test(x) ? 'Yard sign' : /web|online|zillow|realtor|internet|social|facebook|instagram/i.test(x) ? 'Online' : 'Other'))(g(r, 'source')), price: parsePrice(g(r, 'price')), side: /both|dual/i.test(g(r, 'side')) ? 'Both' : /buy|purchas/i.test(g(r, 'side')) ? 'Buyer' : /sell|list/i.test(g(r, 'side')) ? 'Seller' : '', iss: [], raw: [] };
    const sv = g(r, 'stage'); o.hasStage = !!sv; o.stage = I.stages[sv] || (sv ? guessStage(sv) : 'New Lead');
    for (const [k, l] of [['due', 'next step date'], ['closing', 'closing date'], ['contract', 'contract date']]) { const s = g(r, k), p = parseDate(s, I.dmy); o[k] = p || ''; if (p === null) { o.iss.push(`Can't read the ${l} “${s}”`); o.raw.push(`${l}: ${s}`); } }
    if (g(r, 'price') && o.price === null) { o.iss.push(`Can't read the price “${g(r, 'price')}”`); o.raw.push('price: ' + g(r, 'price')); }
    if (o.due && !o.next) o.next = 'Follow up'; if (o.who && !o.next) o.next = 'Response needed';
    if (!o.client && !o.property) { o.block = 1; o.iss.push('No client or property'); }
    if (o.stage === 'skip') { o.block = 1; o.iss.push('Stage set to not import'); }
    if (!o.block) {
      const a = nAddr(o.property), n = nName(o.client), tel = nTel(o.phone), em = o.email.toLowerCase(); let best = null;
      for (const e of [...ex, ...seen]) { const A = a && a === e.a, N = n && n === e.n, T = (tel.length > 6 && e.tel.includes(tel)) || (em && e.em.includes(em)); const sc = (A ? 3 : 0) + (N ? 2 : 0) + (T ? 2 : 0); if (sc && sc > (best?.sc || 0)) best = { sc, id: e.id, row: e.row, client: e.client, property: e.property, stage: e.stage, closing: e.closing, next: e.next, why: A && (N || T) ? 'Same client and property' : A ? 'Same property' : N ? 'Same client name' : 'Same phone or email' }; }
      o.match = best; seen.push({ row: i, client: o.client, property: o.property, a, n, tel: [tel].filter(x => x.length > 6), em: [em].filter(Boolean), stage: o.stage, closing: o.closing, next: o.next });
    }
    return o;
  });
}

/* ---------- quick add ---------- */
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], MO = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function parseQuick(text, deals) {
  let s = ' ' + text.trim() + ' ', date = '', time = '', m; const cut = x => { s = s.replace(x, ' '); };
  if (m = s.match(/\s(?:at\s+)?(\d{1,2})(?::(\d\d))?\s*(am|pm|a\.m\.|p\.m\.)(?=[\s,.])/i) || s.match(/\sat\s+(\d{1,2})(?::(\d\d))?(?=[\s,.])/i)) { let h = +m[1]; const ap = (m[3] || '').toLowerCase()[0]; if (h <= 23 && +(m[2] || 0) < 60) { if (ap === 'p' && h < 12) h += 12; if (ap === 'a' && h === 12) h = 0; if (!ap && h > 0 && h < 8) h += 12; time = pad(h) + ':' + (m[2] || '00'); cut(m[0]); } }
  if (m = s.match(/\s(?:by |on |for )?(today|tonight|tomorrow)(?=[\s,.])/i)) { date = addD(today(), /tomorrow/i.test(m[1]) ? 1 : 0); cut(m[0]); }
  else if (m = s.match(/\s(?:in )(\d{1,2}|a) (day|week)s?(?=[\s,.])/i)) { date = addD(today(), (m[1] === 'a' ? 1 : +m[1]) * (/week/i.test(m[2]) ? 7 : 1)); cut(m[0]); }
  else if (m = s.match(/\snext week(?=[\s,.])/i)) { date = addD(today(), 7); cut(m[0]); }
  else if (m = s.match(/\s(?:by |on |to |this |next )*(sun|mon|tues|wednes|thurs|fri|satur)day(?=[\s,.])/i) || s.match(/\s(?:by |on |to |this |next )*(sun|mon|tue|wed|thu|fri|sat)(?=[\s,.])/i)) { const i = DAYS.findIndex(d => d.startsWith(m[1].toLowerCase())); date = addD(today(), (i - clock.now().getDay() + 7) % 7 || 7); cut(m[0]); }
  else if (m = s.match(/\s(?:by |on )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?=[\s,.])/i) || s.match(/\s(?:by |on )?(\d{1,2})\/(\d{1,2})(?=[\s,.])/)) { const mo = isNaN(m[1]) ? MO.indexOf(m[1].toLowerCase()) + 1 : +m[1], y = clock.now().getFullYear(); for (const k of [y, y + 1]) { const x = `${k}-${pad(mo)}-${pad(+m[2])}`; if (okDate(x) && diff(x) >= 0) { date = x; break; } } if (date) cut(m[0]); }
  if (time && !date) date = today();
  const words = new Set(text.toLowerCase().replace(/'s\b/g, '').match(/[\p{L}\d]+/gu) || []), skip = new Set(['and', 'the', 'family', 'unit', 'lane', 'court', 'road', 'drive', 'street', 'way', 'place', 'old', 'new', 'view', 'run', 'hill']);
  const score = d => { let n = 0; for (const [x, w] of [[d.client, 3], [d.property, 2], [list(d.contacts).map(c => c.name).join(' '), 1]]) for (const k of new Set(String(x || '').toLowerCase().match(/[\p{L}\d]+/gu) || [])) if (k.length > 1 && !skip.has(k) && words.has(k)) n += w; return n; };
  const r = Object.entries(deals).map(([id, d]) => [id, score(d) - (d.stage === 'Closed' ? .5 : 0)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
  const deal = r.length && (r.length === 1 || r[0][1] > r[1][1]) ? r[0][0] : '';
  s = s.replace(/\s+/g, ' ').replace(/\s+([,.])/g, '$1').trim().replace(/[,.]+$/, '');
  let who = ''; if (m = s.match(/^(?:i'm |i am |still )?waiting (?:on|for) (.+?)(?: (?:for|about|to send|to) (.+))?$/i)) { who = m[1]; s = (m[2] || 'Response').replace(/^(the|a|an) /i, ''); }
  const isNote = /^note\b/i.test(s) || (!date && !who && !/^(call|text|email|send|book|schedule|order|ask|check|confirm|review|submit|collect|prepare|follow|meet|get|remind|set|sign|pay|deliver|show|tour)\b/i.test(s));
  s = s.replace(/^(note:?|remind me to|remember to)\s+/i, ''); s = s && s[0].toUpperCase() + s.slice(1);
  return { title: s, date, time, deal, who, kind: isNote ? 'note' : time ? 'appt' : 'task' };
}

/* ---------- money and relationships ---------- */
const commission = (d, cfg = {}) => { const r = d.rate ?? cfg.rate, s = d.split ?? cfg.split ?? 100; return d.price && r ? d.price * r / 100 * s / 100 : null; };
const lastTouch = d => Math.max(0, ...list(d.log).map(x => x.at || 0)) || d.created || 0;
const quiet = deals => Object.entries(deals).filter(([, d]) => d.stage !== 'Closed').map(([id, d]) => ({ id, d, n: Math.floor((clock.now() - lastTouch(d)) / 864e5) })).filter(x => x.n >= 14).sort((a, b) => b.n - a.n);
function touches(deals) {
  const out = [];
  for (const [id, d] of Object.entries(deals)) { if (d.stage !== 'Closed' || !okDate(d.closing)) continue;
    const c = [[addD(d.closing, 30), '30-day check-in'], [addD(d.closing, 182), '6-month check-in']], [y, r] = [+d.closing.slice(0, 4), d.closing.slice(4)];
    for (let k = Math.max(1, clock.now().getFullYear() - y); k <= clock.now().getFullYear() - y + 1; k++) { const x = okDate(y + k + r) ? y + k + r : y + k + '-02-28'; c.push([x, d.side === 'Seller' ? `${(k + (k === 1 ? ' year' : ' years'))} since closing` : `${k}-year home anniversary`]); }
    for (const [date, label] of c) { const n = diff(date); if (n >= 0 && n <= 45 && !list(d.tasks).some(t => t.touch === date)) out.push({ id, d, date, label }); } }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

const DealCore = { clock, today, isObj, STAGES, SRC, pad, iso, D, addD, diff, okDate, list, merge, inverse, newDeal, mkTask, openTasks, attn, action, rank, sortT, isClosing, nextOf, buildToday, ANCH, templates, calc, parsePrice, FIELDS, parseCSV, parseDate, guessStage, nAddr, nName, nTel, stageVals, guessColumns, importRows, parseQuick, commission, lastTouch, quiet, touches };
if (typeof module !== 'undefined' && module.exports) module.exports = DealCore; else root.DealCore = DealCore;
})(globalThis);
