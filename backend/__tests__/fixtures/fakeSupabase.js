/** A small in-memory stand-in for the supabase-js query builder, for service tests. */
function fakeSupabase(tables, { unique = {}, defaults = {} } = {}) {
  let nextId = 1;
  const uuid = () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;
  return {
    tables,
    from(name) {
      const rows = (tables[name] ||= []);
      const filters = [];
      let action = 'select';
      let payload = null;
      let single = null;
      const run = () => {
        const hits = rows.filter((row) => filters.every((f) => f(row)));
        let data = hits;
        if (action === 'update') hits.forEach((row) => Object.assign(row, payload));
        if (action === 'insert') {
          const row = { id: uuid(), created_at: new Date().toISOString(), ...(defaults[name] || {}), ...payload };
          if (unique[name]?.(rows, row)) return { data: null, error: { code: '23505', message: 'duplicate' } };
          rows.push(row);
          data = [row];
        }
        if (!single) return { data, error: null };
        if (single === 'one' && data.length !== 1) return { data: null, error: { message: 'not one row' } };
        return { data: data[0] ? { ...data[0] } : null, error: null };
      };
      const q = {
        select: () => q,
        insert: (value) => { action = 'insert'; payload = value; return q; },
        update: (value) => { action = 'update'; payload = value; return q; },
        eq: (c, v) => { filters.push((r) => r[c] === v); return q; },
        is: (c, v) => { filters.push((r) => (r[c] ?? null) === v); return q; },
        in: (c, v) => { filters.push((r) => v.includes(r[c])); return q; },
        not: (c, _op, v) => { filters.push((r) => (r[c] ?? null) !== v); return q; },
        order: () => q,
        limit: () => q,
        single: () => { single = 'one'; return q; },
        maybeSingle: () => { single = 'maybe'; return q; },
        then: (ok, bad) => Promise.resolve().then(run).then(ok, bad),
      };
      return q;
    },
  };
}

module.exports = { fakeSupabase };
