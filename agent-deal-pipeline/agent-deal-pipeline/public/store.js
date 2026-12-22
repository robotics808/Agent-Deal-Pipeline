/* Saves deals to this site's own API (src/api.mjs).
   Each browser gets a private workspace key on first visit, so there is no sign-in.
   The key is sent in a header and kept after the # in shared links, so it stays out of server logs. */
window.DealStore = (() => {
  const KEY = 'adp-workspace', VALID = /^[A-Za-z0-9_-]{32,64}$/;
  let key = '', docs = {}, writes = 0, ready = false;
  const listeners = [];

  function workspace() {
    const m = location.hash.match(/^#w-([A-Za-z0-9_-]{32,64})$/);
    if (m) { localStorage.setItem(KEY, m[1]); history.replaceState(null, '', location.pathname); }
    const saved = localStorage.getItem(KEY);
    if (VALID.test(saved || '')) return saved;
    const k = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    localStorage.setItem(KEY, k); return k;
  }
  async function call(method, body) {
    let r;
    try { r = await fetch('/api/docs', { method, headers: { authorization: 'Bearer ' + key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); }
    catch { throw { code: 'unavailable', message: 'The server could not be reached.' }; }
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw { code: r.status === 429 || r.status >= 500 ? 'unavailable' : r.status === 507 ? 'quota_exceeded' : 'invalid_argument', message: out.error || 'Request failed.' };
    return out;
  }
  const tell = () => { for (const l of listeners) { const list = Object.entries(docs[l.c] || {}).map(([id, d]) => ({ id, exists: true, data: () => d })); l.next({ docs: list, size: list.length, empty: !list.length, metadata: { fromCache: false } }); } };
  async function load() {
    const before = writes, { docs: rows } = await call('GET');
    if (before !== writes) return; // a save happened while loading, so this copy may be old
    const next = {}; for (const r of rows) (next[r.collection] ??= {})[r.id] = r.data;
    if (ready && JSON.stringify(next) === JSON.stringify(docs)) return;
    docs = next; ready = true; tell();
  }
  async function save(op, path, data) {
    const [collection, id] = path.split('/'); writes++;
    try { const r = await call('POST', { op, collection, id, data }); if (op === 'delete') delete docs[collection]?.[id]; else (docs[collection] ??= {})[id] = r.data; }
    finally { writes++; }
  }
  const db = {
    doc: path => ({ set: d => save('set', path, d), update: d => save('update', path, d), delete: () => save('delete', path) }),
    collection: c => ({ onSnapshot(next) { listeners.push({ c, next }); if (ready) tell(); } })
  };
  async function open() {
    key = workspace(); await load();
    const refresh = () => { if (!document.hidden) load().catch(() => {}); };
    setInterval(refresh, 20000); document.addEventListener('visibilitychange', refresh);
    addEventListener('hashchange', () => { if (/^#w-/.test(location.hash)) location.reload(); });
    return db;
  }
  return { open, link: () => location.origin + location.pathname + '#w-' + key };
})();
