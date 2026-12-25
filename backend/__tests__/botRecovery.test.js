/** Bots: minutes that stopped partway are written again, and one meeting gets one bot. */
'use strict';

const mockMemory = require('./fixtures/memoryDb').memoryDb();
jest.mock('../config/supabase', () => ({ supabaseAdmin: mockMemory.client, supabase: mockMemory.client }));
jest.mock('../utils/log', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../services/botPush', () => ({ notifyBot: jest.fn(() => Promise.resolve({ sent: 0 })) }));

process.env.RECALL_API_KEY = 'test';
const orchestrator = require('../services/botOrchestrator');

const { tables } = mockMemory;
const now = new Date('2026-12-20T15:00:00Z');
const ago = (min) => new Date(now.getTime() - min * 60_000).toISOString();
const session = (extra = {}) => ({
  id: 's1', org_id: 'o', meeting_id: 'm1', status: 'completed', recall_bot_id: 'rb1', created_at: ago(200), started_at: ago(200), ended_at: ago(60),
  events: [{ event: 'in_call_recording' }], live_state: {}, consent_acknowledged_by: 'u1', ...extra,
});
let recall;

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  recall = jest.fn(() => Promise.resolve(new Response('busy', { status: 503 })));
  global.fetch = recall;
});

test.each([
  ['failed', { status: 'failed', updatedAt: ago(30) }, 1],
  ['stopped partway', { status: 'transcribing', updatedAt: ago(30) }, 1],
  ['still being written', { status: 'transcribing', updatedAt: ago(2) }, 0],
  ['finished', { status: 'done', updatedAt: ago(30) }, 0],
  ['made by the browser recorder', { status: 'failed', source: 'browser', updatedAt: ago(30) }, 0],
])('minutes that are %s', async (_name, job, checked) => {
  tables.bot_sessions = [session()];
  tables.meetings = [{ id: 'm1', org_id: 'o', recording_job: { source: 'bot', botSessionId: 's1', ...job } }];
  expect((await orchestrator.rescueStuckMinutes(now)).checked).toBe(checked);
});

test('after three tries it gives up, and the meeting page can offer Try again', async () => {
  tables.bot_sessions = [session()];
  tables.meetings = [{ id: 'm1', org_id: 'o', recording_job: { source: 'bot', botSessionId: 's1', status: 'transcribing', updatedAt: ago(30) } }];
  for (let i = 0; i < 2; i += 1) {
    await orchestrator.rescueStuckMinutes(now);
    expect(tables.bot_sessions[0].live_state.minutes.state).toBe('retrying');
  }
  await orchestrator.rescueStuckMinutes(now);
  expect(tables.bot_sessions[0].live_state.minutes.state).toBe('failed');
  expect(tables.meetings[0].recording_job.status).toBe('failed');
});

test('minutes held for an opt-out answer are not retried', async () => {
  tables.bot_sessions = [session({ live_state: { minutes: { state: 'needs_opt_out' } } })];
  expect((await orchestrator.rescueStuckMinutes(now)).retried).toBe(0);
});

test('two sends for one meeting at the same moment make one bot', async () => {
  recall.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ id: 'rb' }), { status: 201 })));
  const launch = (meetingId, meetingUrl) => orchestrator.launchBotSession({ workspaceId: 'o', meetingId, meetingUrl, platform: 'zoom', consentAcknowledgedBy: 'u1' })
    .then(() => 'launched', (e) => e.code || e.message);
  const out = await Promise.all([launch('a', 'https://us02web.zoom.us/j/12345?pwd=x'), launch('b', 'https://zoom.us/j/12345')]);
  expect(out).toEqual(['launched', 'bot_already_sent']);
  expect(tables.bot_sessions).toHaveLength(1);
});

test('a bot whose launch was cut off is closed, not left waiting', async () => {
  tables.bot_sessions = [session({ status: 'pending', recall_bot_id: null, created_at: new Date(Date.now() - 60_000).toISOString() })];
  await expect(orchestrator.stopBotSession('s1')).rejects.toThrow(/still being sent/);
  tables.bot_sessions[0].created_at = ago(60);
  await orchestrator.closeForgottenRuns(now);
  expect(tables.bot_sessions[0]).toMatchObject({ status: 'failed', failure_reason: 'launch_interrupted' });
});
