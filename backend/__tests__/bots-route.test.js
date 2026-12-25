/**
 * Bot routes regression tests (issue #8 tier 3).
 *
 * Covers:
 *   - POST /api/admin/bots/launch — consent gate enforcement (P1.7 Slice 1)
 *   - POST /api/admin/bots/recall-webhook — signature verification variants
 *
 * Auth + supabase + the Recall API client are all mocked via jest.mock
 * before the bots router is imported. Each test mounts the router on a
 * minimal Express app via supertest.
 */

'use strict';

// ── Mock the auth middleware to inject a fake admin user ────────────────
//
// authenticate sets req.user; authorizeOrgRole confirms the user has the
// requested org role. For tier 3 launch tests we want both to pass so we
// can exercise the consent gate logic specifically.
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => {
    req.user = {
      id: 'test-user-id',
      email: 'admin@example.com',
      firstName: 'Admin',
      lastName: 'Person',
      role: 'admin',
      teamId: 'default'
    };
    next();
  };
  const authorizeOrgRole = () => (req, res, next) => {
    req.orgId = req.body?.workspaceId || req.query?.workspaceId || 'test-workspace-id';
    req.orgRole = 'admin';
    next();
  };
  const optionalAuth = (req, res, next) => next();
  return { authenticate, authorizeOrgRole, optionalAuth };
});

jest.mock('../config/supabase', () => ({
  supabaseAdmin: {
    from: jest.fn(() => ({ select: jest.fn(), insert: jest.fn(), update: jest.fn(), eq: jest.fn(), maybeSingle: jest.fn() }))
  },
  supabase: {}
}));

jest.mock('../utils/log', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn()
}));

// Stub the orchestrator entirely — route tests aren't testing orchestrator
// internals, just that the route layer hands off correctly.
jest.mock('../services/botOrchestrator', () => ({
  launchBotSession: jest.fn(() => Promise.resolve({
    sessionId: 'fake-session',
    recallBotId: 'fake-recall-bot',
    attendees: []
  })),
  stopBotSession: jest.fn(),
  rescheduleBotSession: jest.fn(),
  listActiveSessions: jest.fn(),
  getRecallBotState: jest.fn(),
  handleRecallWebhook: jest.fn(() => Promise.resolve({ ok: true }))
}));

const express = require('express');
const request = require('supertest');

test('live directory is workspace-scoped and excludes future reservations', async () => {
  const db = require('../config/supabase').supabaseAdmin;
  const q = {};
  for (const method of ['select', 'eq', 'in', 'or']) q[method] = jest.fn(() => q);
  q.order = jest.fn().mockResolvedValue({ data: [
    { id: 'live', status: 'in_call', platform: 'zoom' },
    { id: 'lobby', status: 'joining', platform: 'meet', live_state: { lobbyAt: '2026-12-04T13:59:00Z' } },
    { id: 'later', status: 'launching', platform: 'zoom', join_at: new Date(Date.now() + 3600000).toISOString() },
  ] });
  db.from.mockReturnValueOnce(q);
  const res = await request(makeApp()).get('/api/admin/bots/live?workspaceId=org');
  expect(res.status).toBe(200);
  expect(res.body.sessions.map(s => s.sessionId)).toEqual(['live', 'lobby']);
  expect(q.eq).toHaveBeenCalledWith('org_id', 'org');
  expect(q.in).toHaveBeenCalledWith('status', ['pending', 'launching', 'joining', 'in_call']);
});

test('room reads the selected workspace and hides another creator’s custom profile', async () => {
  const db = require('../config/supabase').supabaseAdmin;
  const session = { id: 'room', org_id: 'org', meeting_id: 'meeting', platform: 'zoom', status: 'in_call',
    intelligence_profile_id: 'private', live_state: { botName: 'Meet Mate Demo' } };
  const q = {};
  for (const method of ['select', 'eq']) q[method] = jest.fn(() => q);
  q.maybeSingle = jest.fn().mockResolvedValue({ data: session });
  const profile = { select: () => profile, eq: () => profile, maybeSingle: async () => ({
    data: { name: 'Confidential client profile', is_active: true, is_builtin: false, created_by: 'other',
      focus_areas: [{ label: 'Private' }] },
  }) };
  const related = { select: () => related, in: async () => ({ data: [] }) };
  db.from.mockReturnValueOnce(q).mockReturnValueOnce(related).mockReturnValueOnce(related)
    .mockReturnValueOnce(related).mockReturnValueOnce(profile);
  const res = await request(makeApp()).get('/api/admin/bots/room/room?workspaceId=org');
  expect(res.status).toBe(200);
  expect(q.eq).toHaveBeenCalledWith('org_id', 'org');
  expect(res.body).toMatchObject({ botName: 'Meet Mate Demo', profile: { name: 'Custom profile', focusAreas: [] } });
  expect(JSON.stringify(res.body)).not.toContain('Confidential client');
});

test('bulk archive is scoped to selected, unarchived, finished workspace runs', async () => {
  const db = require('../config/supabase').supabaseAdmin;
  const app = makeApp();
  const q = {};
  for (const method of ['update', 'eq', 'in', 'is']) q[method] = jest.fn(() => q);
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const other = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee';
  q.select = jest.fn().mockResolvedValue({ data: [{ id }] });
  const send = sessionIds => request(app).put('/api/admin/bots/archive').send({ sessionIds, workspaceId: 'org' });
  for (const invalid of [[], ['invalid'], Array(26).fill(id)]) expect((await send(invalid)).status).toBe(400);
  db.from.mockReturnValueOnce(q);
  expect((await send([id, other, id])).body.archivedIds).toEqual([id]);
  expect(q.eq).toHaveBeenCalledWith('org_id', 'org');
  expect(q.in).toHaveBeenCalledWith('id', [id, other]);
  expect(q.in).toHaveBeenCalledWith('status', ['completed', 'stopped', 'failed', 'timeout']);
  expect(q.is).toHaveBeenCalledWith('archived_at', null);
  expect(q.update).toHaveBeenCalledTimes(1);
});

test('past bots can be narrowed to the ones that never got in, with the reason and no provider fields', async () => {
  const db = require('../config/supabase').supabaseAdmin;
  const app = makeApp();
  const lobby = { event: 'in_waiting_room', at: '2026-12-20T15:00:00Z' };
  const rows = [
    { id: 'in', org_id: 'org', status: 'completed', created_at: '2026-12-21T15:00:00Z', transcript_url: 'https://secret.example/t', events: [lobby, { event: 'in_call_recording', at: '2026-12-21T15:01:00Z' }] },
    { id: 'out', org_id: 'org', status: 'timeout', created_at: '2026-12-20T15:00:00Z', failure_reason: 'timeout_exceeded_waiting_room', events: [lobby] },
  ];
  const chain = (data) => {
    const q = {};
    for (const method of ['select', 'eq', 'in', 'is', 'not', 'order', 'range']) q[method] = jest.fn(() => q);
    q.then = (ok) => ok({ data, error: null });
    return q;
  };
  const sessions = chain(rows);
  db.from.mockReturnValueOnce(sessions).mockReturnValueOnce(chain([])).mockReturnValueOnce(chain([])).mockReturnValueOnce(chain([]));
  const res = await request(app).get('/api/admin/bots/archive?workspaceId=org&show=missed');
  expect(res.status).toBe(200);
  expect(sessions.is).toHaveBeenCalledWith('archived_at', null);
  expect(res.body.more).toBe(false);
  expect(res.body.sessions).toEqual([expect.objectContaining({ sessionId: 'out', missed: 'Nobody admitted the bot from the lobby within 40 minutes.', createdAt: rows[1].created_at })]);
  expect(JSON.stringify(res.body)).not.toContain('secret.example');
  expect((await request(app).get('/api/admin/bots/archive?workspaceId=org&show=everything')).status).toBe(400);
});
test('archive and restore only change the workspace run timestamp and require terminal status', async () => {
  const db = require('../config/supabase').supabaseAdmin;
  const app = makeApp();
  const q = {};
  for (const method of ['update', 'eq', 'in', 'select']) q[method] = jest.fn(() => q);
  q.maybeSingle = jest.fn().mockResolvedValueOnce({ data: null }).mockResolvedValue({ data: { id: 'run' } });
  const change = archived => request(app).put('/api/admin/bots/run/archive').send({ archived });
  expect((await change('true')).status).toBe(400);
  db.from.mockReturnValueOnce(q).mockReturnValueOnce(q).mockReturnValueOnce(q);
  expect((await change(true)).status).toBe(409);
  expect((await change(true)).status).toBe(200);
  expect(q.eq).toHaveBeenCalledWith('org_id', 'test-workspace-id');
  expect(q.eq).toHaveBeenCalledWith('id', 'run');
  expect(q.in).toHaveBeenCalledWith('status', ['completed', 'stopped', 'failed', 'timeout']);
  expect(q.update).toHaveBeenLastCalledWith({ archived_at: expect.any(String) });
  expect((await change(false)).status).toBe(200);
  expect(q.update).toHaveBeenLastCalledWith({ archived_at: null });
});

test('edits only an owned manual reservation and rejects duplicate destinations', async () => {
  const app = makeApp();
  const bots = require('../services/botOrchestrator');
  const conflict = jest.spyOn(require('../services/calendarAutoJoin'), 'calendarRoomConflict').mockResolvedValue(false);
  const joinAt = new Date(Date.now() + 3600000).toISOString();
  const meetingUrl = 'https://zoom.us/j/123456789?pwd=example';
  const session = { id: 'existing', status: 'launching', recall_bot_id: 'reserved',
    consent_acknowledged_by: 'test-user-id', join_at: joinAt };
  const edit = () => request(app).put('/api/admin/bots/existing/schedule')
    .send({ title: 'M2', consentAcknowledged: true, meetingUrl, joinAt });
  bots.listActiveSessions.mockResolvedValueOnce([{ ...session, consent_acknowledged_by: 'other' }]);
  expect((await edit()).status).toBe(403);
  bots.listActiveSessions.mockResolvedValueOnce([{ ...session, calendar_event_key: 'event' }]);
  expect((await edit()).status).toBe(409);
  bots.listActiveSessions.mockResolvedValueOnce([session, { ...session, id: 'other', meeting_url: 'https://us06web.zoom.us/j/123456789' }]);
  expect((await edit()).status).toBe(409);
  bots.listActiveSessions.mockResolvedValueOnce([session]);
  expect((await edit()).status).toBe(200);
  expect(bots.rescheduleBotSession).toHaveBeenCalledTimes(1);
  expect(bots.rescheduleBotSession).toHaveBeenCalledWith(session, joinAt, { title: 'M2', platform: 'zoom', meetingUrl });
  conflict.mockRestore();
});

function makeApp() {
  const app = express();
  // Match server.js — verify callback stashes raw body for HMAC.
  app.use(express.json({
    limit: '1mb',
    verify: (req, _res, buf) => { req.rawBody = buf; }
  }));
  app.use('/api/admin/bots', require('../routes/bots'));
  return app;
}

// ─────────────────────────────────────────────────────────────────────────
// /launch — consent gate variants
// ─────────────────────────────────────────────────────────────────────────

describe('POST /api/admin/bots/launch — consent gate', () => {
  let app;
  beforeAll(() => { app = makeApp(); });

  const VALID_BODY = {
    workspaceId: 'test-workspace-id',
    meetingId: '00000000-0000-0000-0000-000000000001',
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
    platform: 'meet'
  };

  test('missing consentAcknowledged → 400 consent_required', async () => {
    const res = await request(app)
      .post('/api/admin/bots/launch')
      .send(VALID_BODY);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('consent_required');
    expect(res.body.message).toMatch(/consentAcknowledged: true is required/);
  });

  test('consentAcknowledged: false → 400 consent_required', async () => {
    const res = await request(app)
      .post('/api/admin/bots/launch')
      .send({ ...VALID_BODY, consentAcknowledged: false });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('consent_required');
  });

  test('consentAcknowledged: "true" string → 400 (strict equality, not truthy)', async () => {
    // Defensive contract: only the boolean true passes, not truthy strings.
    // This matters because curl users routinely pass strings instead of
    // bools and we want the launch to fail visibly rather than silently
    // accept "true" / "yes" / "1".
    const res = await request(app)
      .post('/api/admin/bots/launch')
      .send({ ...VALID_BODY, consentAcknowledged: 'true' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('consent_required');
  });

  test('consentAcknowledged: 1 → 400 (strict equality)', async () => {
    const res = await request(app)
      .post('/api/admin/bots/launch')
      .send({ ...VALID_BODY, consentAcknowledged: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('consent_required');
  });

  test('consentAcknowledged: true → 201 + result body', async () => {
    const res = await request(app)
      .post('/api/admin/bots/launch')
      .send({ ...VALID_BODY, consentAcknowledged: true });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      sessionId: 'fake-session',
      recallBotId: 'fake-recall-bot'
    });
  });

  test('orchestrator receives consentAcknowledgedBy + ByEmail from authenticate', async () => {
    const orchestrator = require('../services/botOrchestrator');
    orchestrator.launchBotSession.mockClear();

    await request(app)
      .post('/api/admin/bots/launch')
      .send({ ...VALID_BODY, consentAcknowledged: true });

    const callArgs = orchestrator.launchBotSession.mock.calls[0][0];
    expect(callArgs).toMatchObject({
      consentAcknowledgedBy: 'test-user-id',
      consentAcknowledgedByName: 'Admin',
      consentAcknowledgedByEmail: 'admin@example.com'
    });
  });

  test('schedule requires a valid reservation and never falls back to immediate launch', async () => {
    const { launchBotSession } = require('../services/botOrchestrator');
    launchBotSession.mockClear();
    const schedule = joinAt => request(app).post('/api/admin/bots/schedule')
      .send({ ...VALID_BODY, consentAcknowledged: true, joinAt });
    for (const invalid of [undefined, null, 'invalid', new Date(Date.now() + 60_000).toISOString()]) {
      expect((await schedule(invalid)).status).toBe(400);
    }
    expect(launchBotSession).not.toHaveBeenCalled();
    const joinAt = new Date(Date.now() + 3600_000).toISOString();
    expect((await schedule(joinAt)).status).toBe(201);
    expect(launchBotSession).toHaveBeenCalledWith(expect.objectContaining({ joinAt, requireScheduled: true }));
  });

  test('participantEmails array threads through to orchestrator', async () => {
    const orchestrator = require('../services/botOrchestrator');
    orchestrator.launchBotSession.mockClear();

    await request(app)
      .post('/api/admin/bots/launch')
      .send({
        ...VALID_BODY,
        consentAcknowledged: true,
        participantEmails: ['alice@x.com', 'bob@y.com']
      });

    const callArgs = orchestrator.launchBotSession.mock.calls[0][0];
    expect(callArgs.participantEmails).toEqual(['alice@x.com', 'bob@y.com']);
  });

  test('non-array participantEmails defaulted to empty array', async () => {
    const orchestrator = require('../services/botOrchestrator');
    orchestrator.launchBotSession.mockClear();

    await request(app)
      .post('/api/admin/bots/launch')
      .send({
        ...VALID_BODY,
        consentAcknowledged: true,
        participantEmails: 'not-an-array'
      });

    const callArgs = orchestrator.launchBotSession.mock.calls[0][0];
    expect(callArgs.participantEmails).toEqual([]);
  });

  test('no bot hours left -> 402 with the orchestrator message', async () => {
    const orchestrator = require('../services/botOrchestrator');
    const err = Object.assign(new Error('No bot hours left. Your Solo plan includes 15 bot hours a month.'), {
      code: 'bot_hours_exhausted',
      botHours: { plan: 'solo', remaining_hours: 0 }
    });
    orchestrator.launchBotSession.mockRejectedValueOnce(err);

    const res = await request(app)
      .post('/api/admin/bots/launch')
      .send({ ...VALID_BODY, consentAcknowledged: true });

    expect(res.status).toBe(402);
    expect(res.body).toEqual({
      error: 'bot_hours_exhausted',
      message: 'No bot hours left. Your Solo plan includes 15 bot hours a month.',
      hours: { plan: 'solo', remaining_hours: 0 }
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────
// /recall-webhook — signature verification variants
// ─────────────────────────────────────────────────────────────────────────

describe('POST /api/admin/bots/recall-webhook — signature gate', () => {
  let app;
  // The route loads svix lazily. Load it here first, so a cold load under a busy
  // full run is not charged to the 5 s timeout of the first signature test.
  beforeAll(() => { app = makeApp(); require('svix'); }, 30000);

  const ORIGINAL_SECRET = process.env.RECALL_WEBHOOK_SIGNING_SECRET;
  afterEach(() => {
    if (ORIGINAL_SECRET === undefined) {
      delete process.env.RECALL_WEBHOOK_SIGNING_SECRET;
    } else {
      process.env.RECALL_WEBHOOK_SIGNING_SECRET = ORIGINAL_SECRET;
    }
  });

  test('signing secret unset → 500', async () => {
    delete process.env.RECALL_WEBHOOK_SIGNING_SECRET;
    const res = await request(app)
      .post('/api/admin/bots/recall-webhook')
      .send({ event: 'bot.in_call_recording', data: {} });
    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/signing secret not configured/i);
  });

  test('valid secret + bad signature → 401', async () => {
    // Use a plausible whsec_ format so the Svix Webhook ctor accepts the
    // secret on construction; signature verification should still fail
    // because we sent garbage headers.
    process.env.RECALL_WEBHOOK_SIGNING_SECRET = 'whsec_dGVzdF9zZWNyZXRfZm9yX2plc3RfdGVzdHNfb25seQ==';
    const res = await request(app)
      .post('/api/admin/bots/recall-webhook')
      .set('svix-id', 'msg_test')
      .set('svix-timestamp', String(Math.floor(Date.now() / 1000)))
      .set('svix-signature', 'v1,not-a-real-signature')
      .send({ event: 'bot.in_call_recording', data: {} });
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/Invalid webhook signature/i);
  });

  test('valid secret + missing svix headers → 401 (svix verify rejects)', async () => {
    process.env.RECALL_WEBHOOK_SIGNING_SECRET = 'whsec_dGVzdF9zZWNyZXRfZm9yX2plc3RfdGVzdHNfb25seQ==';
    const res = await request(app)
      .post('/api/admin/bots/recall-webhook')
      .send({ event: 'bot.in_call_recording', data: {} });
    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// /realtime/:sessionId — live captions from Recall
// ─────────────────────────────────────────────────────────────────────────

describe('POST /api/admin/bots/realtime/:sessionId', () => {
  const captions = require('../services/botCaptions');
  let app;
  beforeAll(() => { app = makeApp(); });
  beforeEach(() => {
    captions._internal.calls.clear();
    // No invitees opted out. (If opt-outs can't be read, the caption is dropped rather than shown.)
    require('../config/supabase').supabaseAdmin.from.mockImplementation(() => ({
      select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) })
    }));
  });

  const body = {
    event: 'transcript.data',
    data: { data: { words: [{ text: 'Hello', start_timestamp: { relative: 1 } }], participant: { id: 1, name: 'Dana' } } }
  };

  test('rejects a post without the session token', async () => {
    const res = await request(app).post('/api/admin/bots/realtime/s1').send(body);
    expect(res.status).toBe(401);
    expect(captions.linesAfter('s1', 0).lines).toEqual([]);
  });

  test('rejects another session\'s token', async () => {
    const res = await request(app).post(`/api/admin/bots/realtime/s1?token=${captions.captionToken('s2')}`).send(body);
    expect(res.status).toBe(401);
  });

  test('stores the caption with the right token', async () => {
    const res = await request(app).post(`/api/admin/bots/realtime/s1?token=${encodeURIComponent(captions.captionToken('s1'))}`).send(body);
    expect(res.status).toBe(200);
    expect(captions.linesAfter('s1', 0).lines.map((l) => l.text)).toEqual(['Hello']);
  });
});
