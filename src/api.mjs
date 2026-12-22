/* API for the deal store. Static files in /public are served by the platform.
   Data is one JSON document per deal, template or setting, grouped by workspace. */
const COLLECTIONS = new Set(['deals', 'templates', 'settings']);
const ID = /^[A-Za-z0-9_-]{1,64}$/, KEY = /^Bearer ([A-Za-z0-9_-]{32,64})$/;
export const MAX_DOC = 256 * 1024, MAX_DOCS = 5000;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/* The table is created on first use, so a new deployment needs no setup step and an existing one is left alone. */
const SCHEMA = `CREATE TABLE IF NOT EXISTS docs (
  workspace TEXT NOT NULL, collection TEXT NOT NULL, id TEXT NOT NULL,
  data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace, collection, id))`;
const readyDbs = new WeakSet();
async function ready(db) { if (!readyDbs.has(db)) { await db.prepare(SCHEMA).run(); readyDbs.add(db); } }

/* Same rule as merge() in public/core.js. test/api.test.mjs checks that they agree. */
export const merge = (a, p) => { const o = { ...(isObj(a) ? a : {}) }; for (const k of Object.keys(p)) if (k !== '__proto__') o[k] = isObj(p[k]) ? merge(o[k], p[k]) : p[k]; return o; };

/* Only a hash of the key is stored, so a leaked database does not open anyone's workspace. */
async function workspaceOf(request) {
  const m = KEY.exec(request.headers.get('authorization') || ''); if (!m) return null;
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(m[1]));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function write(db, ws, body) {
  const { op, collection, id, data } = body || {};
  if (!COLLECTIONS.has(collection) || !ID.test(id || '')) return json({ error: 'Unknown collection or bad id.' }, 400);
  const where = [ws, collection, id];
  if (op === 'delete') { await db.prepare('DELETE FROM docs WHERE workspace=? AND collection=? AND id=?').bind(...where).run(); return json({ ok: true }); }
  if (!['set', 'update'].includes(op) || !isObj(data)) return json({ error: 'Send op set, update or delete, with an object as data.' }, 400);

  for (let attempt = 0; attempt < 6; attempt++) {
    const row = await db.prepare('SELECT data, version FROM docs WHERE workspace=? AND collection=? AND id=?').bind(...where).first();
    if (op === 'update' && !row) return json({ error: 'That record no longer exists.' }, 404);
    const next = op === 'set' ? data : merge(JSON.parse(row.data), data), text = JSON.stringify(next);
    if (new TextEncoder().encode(text).length > MAX_DOC) return json({ error: 'That record is too large.' }, 413);
    let r;
    if (row) r = await db.prepare('UPDATE docs SET data=?, version=version+1, updated_at=? WHERE workspace=? AND collection=? AND id=? AND version=?').bind(text, Date.now(), ...where, row.version).run();
    else {
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM docs WHERE workspace=?').bind(ws).first();
      if (n >= MAX_DOCS) return json({ error: 'This workspace is full.' }, 507);
      r = await db.prepare('INSERT INTO docs (workspace, collection, id, data, version, updated_at) VALUES (?,?,?,?,1,?) ON CONFLICT DO NOTHING').bind(...where, text, Date.now()).run();
    }
    if (r.meta.changes) return json({ data: next }); // no change means someone else saved first: read again and retry
  }
  return json({ error: 'Too many people are saving this record. Try again.' }, 503);
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/health') return json({ ok: true });
    if (pathname !== '/api/docs') return pathname.startsWith('/api/') ? json({ error: 'Not found.' }, 404) : env.ASSETS.fetch(request);
    const ws = await workspaceOf(request);
    if (!ws) return json({ error: 'Missing or invalid workspace key.' }, 401);
    try {
      await ready(env.DB);
      if (request.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT collection, id, data FROM docs WHERE workspace=?').bind(ws).all();
        return json({ docs: results.map(r => ({ ...r, data: JSON.parse(r.data) })) });
      }
      if (request.method === 'POST') {
        let body; try { body = await request.json(); } catch { return json({ error: 'Send JSON.' }, 400); }
        return await write(env.DB, ws, body);
      }
      return json({ error: 'Method not allowed.' }, 405);
    } catch (e) { console.error(e); return json({ error: 'The database could not be reached.' }, 500); }
  }
};
