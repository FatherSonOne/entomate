'use strict';

const mockSent = [];
jest.mock('web-push', () => ({
  sendNotification: jest.fn(async (sub, body) => {
    if (sub.endpoint.includes('gone')) { const e = new Error('gone'); e.statusCode = 410; throw e; }
    mockSent.push({ endpoint: sub.endpoint, body: JSON.parse(body) });
  })
}));

const mockTables = {};
function mockQ(table) {
  const state = { table, filters: {}, op: 'select', patch: null };
  const chain = {
    select: () => chain,
    eq: (k, v) => { state.filters[k] = v; return chain; },
    update: (patch) => { state.op = 'update'; state.patch = patch; return chain; },
    delete: () => { state.op = 'delete'; return chain; },
    upsert: async (row) => { (mockTables[table] = mockTables[table] || []).push(row); return { error: null }; },
    maybeSingle: async () => ({ data: rows()[0] || null, error: null }),
    then: (res, rej) => Promise.resolve(run()).then(res, rej)
  };
  const rows = () => (mockTables[table] || []).filter((r) => Object.entries(state.filters).every(([k, v]) => r[k] === v));
  function run() {
    if (state.op === 'update') { rows().forEach((r) => Object.assign(r, state.patch)); return { error: null }; }
    if (state.op === 'delete') { const keep = (mockTables[table] || []).filter((r) => !rows().includes(r)); mockTables[table] = keep; return { error: null }; }
    return { data: rows(), error: null };
  }
  return chain;
}
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: (t) => mockQ(t),
    rpc: async () => ({ data: [{ public_key: 'BPUB', private_key: 'PRIV', subject: 'https://x.test' }], error: null })
  }
}));

const push = require('../services/botPush');

beforeEach(() => {
  mockSent.length = 0;
  mockTables.bot_sessions = [{ id: 's1', title: 'Delaine sync', platform: 'zoom', meeting_id: 'm1', live_state: { botName: 'Meet Mate' }, consent_acknowledged_by: 'u1' }];
  mockTables.push_subscriptions = [
    { id: 'p1', user_id: 'u1', endpoint: 'https://push.test/phone', p256dh: 'k', auth: 'a' },
    { id: 'p2', user_id: 'u1', endpoint: 'https://push.test/gone', p256dh: 'k', auth: 'a' },
    { id: 'p3', user_id: 'u2', endpoint: 'https://push.test/other', p256dh: 'k', auth: 'a' }
  ];
});

test('sends each kind once to the sender, and drops dead subscriptions', async () => {
  expect(await push.notifyBot('s1', 'recording')).toEqual({ sent: 1 });
  expect(mockSent).toHaveLength(1);
  expect(mockSent[0].body).toMatchObject({ title: 'Bot is recording', url: '/bot/live/s1', tag: 'bot-s1' });
  expect(mockTables.push_subscriptions.map((s) => s.id)).toEqual(['p1', 'p3']);
  expect(await push.notifyBot('s1', 'recording')).toMatchObject({ skipped: 'already_sent' });
  expect(mockSent).toHaveLength(1);
});

test('minutes outcomes link to the meeting', () => {
  const s = mockTables.bot_sessions[0];
  expect(push.messageFor('nothing_heard', s).url).toBe('/meetings/m1');
  expect(push.messageFor('minutes_ready', s).url).toBe('/meetings/m1?debrief=1');
  expect(push.messageFor('nope', s)).toBeNull();
});

test('rejects a subscription without keys or https', async () => {
  await expect(push.saveSubscription('u1', { endpoint: 'http://x' }, 'ua')).rejects.toMatchObject({ status: 400 });
});
