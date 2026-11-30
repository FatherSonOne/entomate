'use strict';

const mockSend = jest.fn(() => Promise.resolve({ ok: true }));
jest.mock('../services/emailService', () => ({ sendEmail: (...a) => mockSend(...a) }));
jest.mock('../utils/log', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../services/botOrchestrator', () => ({ getRecallBotState: jest.fn(() => Promise.reject(new Error('no key'))) }));

let mockRows = [];
const mockUpdates = [];
function mockQuery() {
  const q = { filters: [] };
  const chain = {
    select: () => chain,
    eq: (k, v) => { q.filters.push((r) => r[k] === v); return chain; },
    gte: () => chain,
    is: (k, v) => { const flag = k.split('->>')[1]; q.filters.push((r) => (r.live_state?.[flag] ?? null) === v); return chain; },
    update: (u) => { q.update = u; return chain; },
    maybeSingle: () => Promise.resolve({ data: mockRows.find((r) => q.filters.every((f) => f(r))) || null, error: null }),
    then: (res, rej) => {
      const hit = mockRows.filter((r) => q.filters.every((f) => f(r)));
      if (q.update) { hit.forEach((r) => Object.assign(r, q.update)); mockUpdates.push(q.update); }
      return Promise.resolve({ data: hit, error: null }).then(res, rej);
    },
  };
  return chain;
}
jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: () => mockQuery(),
    auth: { admin: { getUserById: () => Promise.resolve({ data: { user: { email: 'frankie@example.com' } } }) } },
  },
}));

const alerts = require('../services/botAlerts');
const NOW = new Date('2026-11-30T14:10:00Z');
const base = { id: 's-1', title: 'Partner sync', platform: 'meet', consent_acknowledged_by: 'u1', created_at: '2026-11-30T14:00:00Z', events: [] };

beforeEach(() => { mockSend.mockClear(); mockUpdates.length = 0; });

test('a bot in the lobby for 5+ minutes emails its sender once', async () => {
  mockRows = [{ ...base, status: 'joining', live_state: { lobbyAt: '2026-11-30T14:03:00Z' } }];
  expect(await alerts.sendLobbyAlerts(NOW)).toEqual({ sent: 1 });
  expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({
    to: 'frankie@example.com', subject: 'Your bot is waiting to be admitted to "Partner sync"',
  }));
  expect(mockSend.mock.calls[0][0].text).toMatch(/click Admit for "Meet Mate"/);
  expect(await alerts.sendLobbyAlerts(NOW)).toEqual({ sent: 0 });
});

test('a bot only 2 minutes into the lobby does not email yet', async () => {
  mockRows = [{ ...base, status: 'joining', live_state: { lobbyAt: '2026-11-30T14:08:00Z' } }];
  expect(await alerts.sendLobbyAlerts(NOW)).toEqual({ sent: 0 });
});

test('a failed bot emails its receipt once', async () => {
  mockRows = [{ ...base, status: 'failed', recall_bot_id: 'r-1', started_at: '2026-11-30T14:00:02Z', ended_at: '2026-11-30T14:40:00Z', live_state: {},
    events: [{ event: 'sent', receivedAt: '2026-11-30T14:00:00Z' }, { event: 'in_waiting_room', receivedAt: '2026-11-30T14:00:40Z' },
      { event: 'call_ended', subCode: 'timeout_exceeded_waiting_room', receivedAt: '2026-11-30T14:40:40Z' }] }];
  expect(await alerts.sendFailureAlert('s-1')).toBe(true);
  const mail = mockSend.mock.calls[0][0];
  expect(mail.subject).toBe('Your bot did not make it into "Partner sync"');
  expect(mail.html).toMatch(/waited 40 min, but nobody admitted it/);
  expect(mail.html).toMatch(/Why it left: Nobody admitted it from the lobby/);
  expect(await alerts.sendFailureAlert('s-1')).toBe(false);
  expect(mockSend).toHaveBeenCalledTimes(1);
});
