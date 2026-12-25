/** Follow-ups: who they may go to on their own, retries, and never twice. */
'use strict';

const mockMemory = require('./fixtures/memoryDb').memoryDb();
jest.mock('../config/supabase', () => ({ supabaseAdmin: mockMemory.client, supabase: mockMemory.client }));
jest.mock('../utils/log', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../config/gemini', () => ({ isConfigured: () => false }));
const mockPush = jest.fn(() => Promise.resolve(1));
jest.mock('../services/botPush', () => ({ notifyUser: (...a) => mockPush(...a) }));
const mockSend = jest.fn();
jest.mock('../services/mailer', () => ({ ...jest.requireActual('../services/mailer'), isConfigured: () => true, send: (...a) => mockSend(...a) }));

const fu = require('../services/followUp');

const OWNER = '11111111-1111-4111-8111-111111111111';
const now = new Date('2026-12-20T15:00:00Z');
const later = (min) => new Date(now.getTime() + min * 60_000);
const { tables, state } = mockMemory;
const pat = { name: 'Pat', email: 'pat@corp.test', source: 'invite' };
const row = (extra = {}) => ({
  id: 'f', meeting_id: 'm', org_id: 'o', owner_id: OWNER, status: 'scheduled', send_at: now.toISOString(),
  recipients: [pat], subject: 'Hi', opening: 'Hi', include: { copy: false }, send_attempts: 0, send_key: null, ...extra,
});
const item = (email) => ({ org_id: 'o', meeting_id: 'm', task_description: 'Send deck', assigned_to_name: 'Sam', assigned_to_email: email, status: 'pending' });

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  state.failWrite = null;
  mockPush.mockClear();
  mockSend.mockReset().mockResolvedValue({ id: 'e1', transport: 'resend' });
  process.env.RESEND_API_KEY = 'x';
  tables.meetings = [{ id: 'm', org_id: 'o', title: 'Budget', summary: 'S', decisions: ['Do it'], created_by: OWNER, created_at: '2026-12-20T14:00:00Z', start_time: '2026-12-20T14:00:00Z', duration_minutes: 30 }];
  tables.user_settings = [{ user_id: OWNER }];
  tables.org_members = [{ org_id: 'o', user_email: 'sam@corp.test' }];
});

test('an address known only from a task waits for a person; a workspace member does not', async () => {
  tables.action_items = [item('sam@misheard.test')];
  await fu.runFollowUps(now);
  expect(tables.follow_ups[0].status).toBe('draft');

  tables.follow_ups = [];
  tables.action_items = [item('sam@corp.test')];
  await fu.runFollowUps(now);
  expect(tables.follow_ups[0].status).toBe('scheduled');
});

test('a temporary mail failure is tried again with the same key, then sent once', async () => {
  tables.follow_ups = [row()];
  mockSend.mockRejectedValueOnce(new Error('Resend 500'));
  await fu.runFollowUps(now);
  expect(tables.follow_ups[0]).toMatchObject({ status: 'scheduled', send_attempts: 1, send_at: later(10).toISOString() });
  await fu.runFollowUps(later(11));
  expect(tables.follow_ups[0]).toMatchObject({ status: 'sent', send_key: null, send_attempts: 0 });
  const keys = mockSend.mock.calls.map(([m]) => m.idempotencyKey);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});

test('after three failures it stops and tells the owner', async () => {
  tables.follow_ups = [row()];
  mockSend.mockRejectedValue(new Error('Resend 500'));
  for (const min of [0, 11, 22, 33]) await fu.runFollowUps(later(min));
  expect(mockSend).toHaveBeenCalledTimes(3);
  expect(tables.follow_ups[0].status).toBe('failed');
  expect(mockPush).toHaveBeenCalledTimes(1);
});

test('a send cut off by a restart is picked up again', async () => {
  tables.follow_ups = [row({ status: 'sending', sending_at: later(-20).toISOString(), send_key: 'k1' })];
  await fu.runFollowUps(now);
  expect(tables.follow_ups[0].status).toBe('sent');
  expect(mockSend.mock.calls[0][0].idempotencyKey).toBe('k1');
});

test('without Resend an interrupted send is left for a person, never repeated', async () => {
  delete process.env.RESEND_API_KEY;
  tables.follow_ups = [row({ status: 'sending', sending_at: later(-20).toISOString(), send_key: 'k1' })];
  await fu.runFollowUps(now);
  expect(tables.follow_ups[0].status).toBe('failed');
  expect(mockSend).not.toHaveBeenCalled();
});

test('delivered but not saved: reported as sent, and the job finishes the record', async () => {
  tables.follow_ups = [row({ status: 'draft' })];
  state.failWrite = (_t, op, p) => op === 'update' && p.status === 'sent';
  expect((await fu.send('m', { now })).row.status).toBe('sent');
  expect(tables.follow_ups[0].status).toBe('sending');
  state.failWrite = null;
  await fu.runFollowUps(later(11));
  expect(tables.follow_ups[0].status).toBe('sent');
  expect(new Set(mockSend.mock.calls.map(([m]) => m.idempotencyKey)).size).toBe(1);
});

test('someone who opted out after the draft is dropped; someone added by hand stays', async () => {
  tables.bot_sessions = [{ id: 's', meeting_id: 'm' }];
  tables.bot_session_attendees = [{ session_id: 's', email: 'pat@corp.test', opted_out_at: now.toISOString() }];
  tables.follow_ups = [row({ status: 'draft', recipients: [pat, { name: 'Bo', email: 'bo@corp.test', source: 'invite' }] })];
  await fu.send('m', { now });
  expect(mockSend.mock.calls[0][0].to).toEqual(['bo@corp.test']);

  tables.follow_ups = [row({ status: 'draft', recipients: [{ ...pat, source: 'added' }] })];
  await fu.send('m', { now });
  expect(mockSend.mock.calls[1][0].to).toEqual(['pat@corp.test']);
});

test('an event that merely sits nearby is not the meeting', () => {
  const ev = (start, end) => ({ id: start, start: { dateTime: start }, end: end ? { dateTime: end } : undefined });
  const at = (start_time) => ({ start_time });
  const board = ev('2026-12-20T11:20:00Z', '2026-12-20T12:00:00Z');
  expect(fu.pickEvent([board], at('2026-12-20T10:40:00Z'), null)).toBeNull();
  expect(fu.pickEvent([board], at('2026-12-20T11:12:00Z'), null)).toBe(board);
  expect(fu.pickEvent([board], at('2026-12-20T11:50:00Z'), null)).toBe(board);
  expect(fu.pickEvent([board], at('2026-12-20T12:05:00Z'), null)).toBeNull();
});

test('an evening meeting keeps its own date in the subject', () => {
  expect(fu.defaultSubject({ title: 'Budget', start_time: '2026-12-25T02:30:00+00:00' })).toBe('Follow-up: Budget (24 Dec)');
});
