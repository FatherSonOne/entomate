/** The Google Meet panel's routes: sign-in code, this call's bot, and what to bring into the call. */

'use strict';

const mockTables = {};
const mockGenerateLink = jest.fn();

jest.mock('../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = { id: 'u1', email: 'ann@example.com', firstName: 'Ann', lastName: 'Lee' }; next(); },
  authorizeOrgRole: () => (req, _res, next) => { req.orgId = 'org1'; req.orgRole = 'member'; next(); },
}));
jest.mock('../utils/log', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }));
jest.mock('../config/supabase', () => {
  // Honours the filters that keep one workspace's rows apart.
  const from = (table) => {
    let rows = [...(mockTables[table] || [])];
    const q = {
      select: () => q,
      order: () => q,
      limit: (n) => { rows = rows.slice(0, n); return q; },
      eq: (key, value) => { rows = rows.filter((r) => r[key] === value); return q; },
      in: (key, values) => { rows = rows.filter((r) => values.includes(r[key])); return q; },
      ilike: (key, like) => { rows = rows.filter((r) => String(r[key]).toLowerCase().includes(like.replace(/%/g, ''))); return q; },
      maybeSingle: () => Promise.resolve({ data: rows[0] || null, error: null }),
      then: (ok, bad) => Promise.resolve({ data: rows, error: null }).then(ok, bad),
    };
    return q;
  };
  return { supabaseAdmin: { from, auth: { admin: { generateLink: (...args) => mockGenerateLink(...args) } } }, supabase: { from } };
});
jest.mock('../services/calendarSettings', () => ({ readCalendarSettings: jest.fn() }));
jest.mock('../services/calendarService', () => ({ isConfigured: () => true }));
jest.mock('../services/calendarAutoJoin', () => ({ upcoming: jest.fn(), normalizeSettings: (s) => s, persistTokens: jest.fn() }));
jest.mock('../services/carryForward', () => ({ load: jest.fn() }));

const express = require('express');
const request = require('supertest');
const { readCalendarSettings } = require('../services/calendarSettings');
const autoJoin = require('../services/calendarAutoJoin');
const carryForward = require('../services/carryForward');
const { meetingCode, currentSession } = require('../services/meetPanel');

const CODE = 'abc-defg-hij';
const URL = `https://meet.google.com/${CODE}`;
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const bot = (over) => ({ id: 's1', org_id: 'org1', meeting_id: 'm1', status: 'joining', platform: 'meet', meeting_url: URL, created_at: ago(2), join_at: null, ended_at: null, events: [], marks: [], live_state: {}, ...over });
const app = express().use(express.json()).use('/api/meet-panel', require('../routes/meetPanel'));
const get = (path, code = CODE) => request(app).get(`/api/meet-panel/${path}`).query({ workspaceId: 'org1', code });

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(mockTables, { bot_sessions: [], meetings: [], action_items: [] });
  readCalendarSettings.mockResolvedValue(null);
  carryForward.load.mockResolvedValue({ lastMeeting: null, open: [], openCount: 0 });
});

test('accepts only Meet codes', () => {
  expect(meetingCode(' ABC-defg-HIJ ')).toBe(CODE);
  for (const bad of ['', null, 'abc', '%', 'abc-defg-hij/x', 'abc_defg_hij']) expect(meetingCode(bad)).toBeNull();
});

test('a wrong code is refused before anything is read', async () => {
  expect((await get('bot', '%')).status).toBe(400);
  expect((await get('context', 'lookup')).status).toBe(400);
});

test('sign-in returns a one-time code for the caller only', async () => {
  mockGenerateLink.mockResolvedValue({ data: { properties: { hashed_token: 'hash' } }, error: null });
  const res = await request(app).post('/api/meet-panel/session').send({ email: 'someone@else.com' });
  expect(res.body).toEqual({ success: true, data: { tokenHash: 'hash' } });
  expect(res.headers['cache-control']).toBe('no-store');
  expect(mockGenerateLink).toHaveBeenCalledWith({ type: 'magiclink', email: 'ann@example.com' });
});

describe('this call’s bot', () => {
  test('none was sent', async () => {
    expect((await get('bot')).body).toEqual({ success: true, data: null });
  });

  test('finds the bot in this room, not another room or workspace', async () => {
    mockTables.bot_sessions = [
      bot({ id: 'other-org', org_id: 'org2' }),
      bot({ id: 'other-room', meeting_url: `${URL}k` }),
      bot({ id: 'mine', meeting_url: `${URL}?authuser=1` }),
    ];
    expect((await get('bot')).body.data).toMatchObject({ sessionId: 'mine', phase: 'joining' });
  });

  test('ignores yesterday’s run and one booked for later today', () => {
    expect(currentSession([
      bot({ id: 'old', status: 'completed', created_at: ago(1500), ended_at: ago(1450) }),
      bot({ id: 'later', status: 'scheduled', created_at: ago(5), join_at: ago(-120) }),
    ])).toBeNull();
  });

  test('a bot still out wins over a newer one that failed', () => {
    expect(currentSession([
      bot({ id: 'failed', status: 'failed', created_at: ago(1) }),
      bot({ id: 'out', created_at: ago(10) }),
    ]).id).toBe('out');
  });
});

describe('what to bring into the call', () => {
  test('uses the calendar event and leaves the person out of the match', async () => {
    readCalendarSettings.mockResolvedValue({ calendar_json: { tokens: { access_token: 't' } } });
    autoJoin.upcoming.mockResolvedValue([
      { title: 'Other', start: ago(0), meetingLink: 'https://meet.google.com/zzz-zzzz-zzz', attendees: [] },
      { title: 'Budget review', start: ago(5), organizer: 'you', meetingLink: URL, attendees: [{ email: 'ann@example.com', self: true }, { email: 'bo@example.com' }] },
    ]);
    carryForward.load.mockResolvedValue({
      lastMeeting: { id: 'm0', title: 'Budget', date: ago(9000) }, openCount: 1,
      open: [{ id: 'a1', text: 'Send the form', owner: 'Bo', dueDate: null, overdue: false, meeting: { id: 'm0' } }],
    });
    mockTables.meetings = [{ id: 'm0', org_id: 'org1', decisions: ['Go', { text: 'Wait' }, '', null] }];

    const { data } = (await get('context')).body;
    expect(data.event).toEqual({ title: 'Budget review', host: 'you' });
    expect(data.last).toMatchObject({ id: 'm0', decisions: ['Go', 'Wait'] });
    expect(data.open).toEqual([expect.objectContaining({ id: 'a1', meetingId: 'm0' })]);
    const [meeting, orgs] = carryForward.load.mock.calls[0];
    expect(meeting.attendees).toEqual([{ email: 'bo@example.com' }]);
    expect(orgs).toEqual(['org1']);
  });

  test('without a readable calendar it falls back to the last meeting in the room', async () => {
    readCalendarSettings.mockRejectedValue(new Error('expired'));
    mockTables.bot_sessions = [bot(), bot({ id: 's0', meeting_id: 'm0', status: 'completed', created_at: ago(9000), ended_at: ago(8950) })];
    mockTables.meetings = [{ id: 'm0', org_id: 'org1', title: 'Weekly', attendees: ['Ann Lee', 'Bo'], decisions: ['Ship it'], created_at: ago(9000) }];

    const res = await get('context');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ event: null, last: { id: 'm0', title: 'Weekly', decisions: ['Ship it'] } });
    expect(carryForward.load.mock.calls[0][0]).toMatchObject({ id: 'm1', title: 'Weekly', attendees: ['Bo'] });
  });
});
