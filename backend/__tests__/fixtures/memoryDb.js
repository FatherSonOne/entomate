/**
 * A small in-memory stand-in for the Supabase client, for tests that follow a
 * row through several steps. `tables` holds the rows; `failWrite` can refuse one.
 */
'use strict';

const { randomUUID } = require('crypto');

function memoryDb() {
  const tables = {};
  const state = { failWrite: null };
  const read = (row, path) => path.split(/->>?/).reduce((v, k) => (v === null || v === undefined ? undefined : v[k]), row) ?? null;

  function from(name) {
    if (!tables[name]) tables[name] = [];
    const filters = [];
    let op = 'select';
    let payload = null;
    let single = null;
    let max = Infinity;
    const run = () => {
      if (op !== 'select' && state.failWrite?.(name, op, payload)) return { data: null, error: { message: 'write refused' } };
      let rows = tables[name].filter((r) => filters.every((f) => f(r)));
      if (op === 'insert') {
        rows = payload.map((p) => ({ id: randomUUID(), created_at: new Date().toISOString(), ...p }));
        tables[name].push(...rows);
      }
      if (op === 'update') rows.forEach((r) => Object.assign(r, structuredClone(payload)));
      rows = structuredClone(rows.slice(0, max));
      if (single) return { data: rows[0] || null, error: single === 'one' && !rows[0] ? { message: 'no rows' } : null };
      return { data: rows, error: null, count: rows.length };
    };
    const where = (test) => (path, value) => { filters.push((r) => test(read(r, path), value)); return query; };
    const query = {
      select: () => query,
      insert: (p) => { op = 'insert'; payload = [].concat(p); return query; },
      update: (p) => { op = 'update'; payload = p; return query; },
      eq: where((a, b) => a === b),
      in: where((a, b) => b.includes(a)),
      is: where((a, b) => a === b),
      gte: where((a, b) => a !== null && Date.parse(a) >= Date.parse(b)),
      lte: where((a, b) => a !== null && Date.parse(a) <= Date.parse(b)),
      not: (path, _op, value) => { filters.push((r) => read(r, path) !== value); return query; },
      order: () => query,
      limit: (n) => { max = n; return query; },
      single: () => { single = 'one'; return query; },
      maybeSingle: () => { single = 'maybe'; return query; },
      then: (ok, bad) => Promise.resolve().then(run).then(ok, bad),
    };
    return query;
  }

  const client = {
    from,
    rpc: () => Promise.resolve({ data: null, error: null }),
    auth: { admin: { getUserById: (id) => Promise.resolve({ data: { user: { id, email: 'owner@corp.test', user_metadata: { full_name: 'Olive Owner' } } } }) } },
  };
  return { tables, state, client };
}

module.exports = { memoryDb };
