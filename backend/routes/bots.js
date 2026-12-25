/**
 * Bot admin routes — mounted at /api/admin/bots.
 *
 * Recall.ai-backed (after pivoting from in-house Fly bots, see
 * botOrchestrator.js header). Admin endpoints unchanged externally;
 * the callback endpoint is replaced by a Recall webhook receiver
 * authenticated by a shared token in the URL query string.
 *
 * Authorization: requester must be `owner` or `admin` of the workspace
 * (org) the bot belongs to. Source of truth is `org_members`, resolved
 * via `authorizeOrgRole`. The legacy `authorize(['admin'])` was a no-op
 * for real users since `user_metadata.role` is never populated.
 */

const express = require('express');
const { z } = require('zod');
const { authenticate, authorizeOrgRole } = require('../middleware/auth');
const { supabaseAdmin } = require('../config/supabase');
const orchestrator = require('../services/botOrchestrator');
const { buildBotView } = require('../services/botView');
const { buildBotReceipt } = require('../services/botReceipt');
const { buildBotStats, missedReason } = require('../services/botStats');
const captions = require('../services/botCaptions');
const { calendarEventId, getCalendarProfile, validateProfileChoice } = require('../services/meetingIntelligenceProfile');
const log = require('../utils/log');

const router = express.Router();

const optOutChoicesSchema = z.object({
  choices: z.array(z.object({
    email: z.string().trim().email().max(320),
    speakers: z.array(z.string().trim().min(1).max(160)).max(20),
  })).min(1).max(50),
});

const ADMIN_ROLES = ['owner', 'admin'];
// Anyone in the workspace may read how a bot meeting went; only owners and admins send or stop bots.
const MEMBER_ROLES = ['owner', 'admin', 'manager', 'member', 'viewer'];

const orgFromBody = (req) => req.body?.workspaceId || null;
const orgFromQuery = (req) => req.query?.workspaceId || null;

const orgFromSession = async (req) => {
  const sessionId = req.params?.sessionId;
  if (!sessionId || !supabaseAdmin) return null;
  const { data, error } = await supabaseAdmin
    .from('bot_sessions')
    .select('org_id')
    .eq('id', sessionId)
    .maybeSingle();
  if (error) {
    log.warn('orgFromSession lookup failed', { sessionId, error: error.message });
    return null;
  }
  return data?.org_id || null;
};

const orgFromMeeting = async (req) => {
  const meetingId = req.params?.meetingId;
  if (!meetingId || !supabaseAdmin) return null;
  const { data } = await supabaseAdmin
    .from('bot_sessions')
    .select('org_id')
    .eq('meeting_id', meetingId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.org_id || null;
};

const MEETING_FIELDS = 'id, org_id, title, summary, summary_template, decisions, attendees, transcript_segments, duration_minutes, recording_job';

/** Join a session with its meeting, action items and invitees, and build the view. */
async function viewsFor(sessions, meetingFields = MEETING_FIELDS) {
  if (!sessions.length) return [];
  const meetingIds = sessions.map((s) => s.meeting_id).filter(Boolean);
  const sessionIds = sessions.map((s) => s.id);
  const [meetings, items, attendees] = await Promise.all([
    supabaseAdmin.from('meetings').select(meetingFields).in('id', meetingIds),
    supabaseAdmin.from('action_items').select('id, meeting_id').in('meeting_id', meetingIds),
    supabaseAdmin.from('bot_session_attendees').select('session_id, email_status, opted_out_at').in('session_id', sessionIds)
  ]);
  for (const r of [meetings, items, attendees]) if (r.error) throw r.error;
  return sessions.map((session) => {
    // A meeting from another org with the same id is never shown (ingest refuses it too).
    const meeting = (meetings.data || []).find((m) => m.id === session.meeting_id && m.org_id === session.org_id) || null;
    return {
      ...buildBotView({
        session,
        meeting,
        actionItems: meeting ? (items.data || []).filter((a) => a.meeting_id === meeting.id) : [],
        attendees: (attendees.data || []).filter((a) => a.session_id === session.id)
      }),
      // Why a bot that never got into its call missed it, by the same rule as the track record.
      missed: missedReason(session)
    };
  });
}

/**
 * GET /api/admin/bots/name?workspaceId= — the name the bot uses in meetings.
 * PUT /api/admin/bots/name { workspaceId, name } — set it; blank goes back to Meet Mate.
 */
router.get('/name', authenticate, authorizeOrgRole(MEMBER_ROLES, orgFromQuery), async (req, res) => {
  try {
    const name = await orchestrator.resolveBotName(req.orgId || req.query.workspaceId);
    res.json({ success: true, name, defaultName: orchestrator.DEFAULT_BOT_NAME });
  } catch (err) {
    log.error('Bot name read failed', { error: err.message });
    res.status(500).json({ error: 'bot_name_failed', message: 'The bot name could not be loaded.' });
  }
});

router.put('/name', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromBody), async (req, res) => {
  const raw = req.body?.name;
  if (raw != null && typeof raw !== 'string') return res.status(400).json({ error: 'invalid_name', message: 'The name must be text.' });
  if (typeof raw === 'string' && raw.trim().length > 40) return res.status(400).json({ error: 'invalid_name', message: 'Keep the name to 40 characters or fewer.' });
  try {
    const name = await orchestrator.setBotName(req.orgId || req.body.workspaceId, raw);
    res.json({ success: true, name, defaultName: orchestrator.DEFAULT_BOT_NAME });
  } catch (err) {
    log.error('Bot name save failed', { error: err.message });
    res.status(500).json({ error: 'bot_name_failed', message: 'The bot name could not be saved.' });
  }
});

/**
 * GET /api/admin/bots/stats?workspaceId=&days=30 — the bot track record: sent, got in,
 * typical lobby wait, top reasons for misses (services/botStats.js).
 */
router.get('/stats', authenticate, authorizeOrgRole(MEMBER_ROLES, orgFromQuery), async (req, res) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabaseAdmin
      .from('bot_sessions')
      .select('status, events, failure_reason, transcript_url, started_at, live_state, created_at')
      .eq('org_id', req.orgId || req.query.workspaceId)
      .gte('created_at', since)
      .limit(2000);
    if (error) throw error;
    res.json({ success: true, days, stats: buildBotStats(data || []) });
  } catch (err) {
    log.error('Bot stats failed', { error: err.message });
    res.status(500).json({ error: 'bot_stats_failed', message: 'The bot track record could not be loaded.' });
  }
});

/**
 * GET /api/admin/bots/recent?workspaceId=<id> — the workspace's last bot runs
 * (live, scheduled and finished), newest first, for the Bot page and the
 * watcher that moves the app to a debrief when a call ends.
 */
router.get('/recent', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromQuery), async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 8, 1), 25);
    let query = supabaseAdmin
      .from('bot_sessions')
      .select('*')
      .eq('org_id', req.orgId);
    if (req.query.hideArchived === 'true') query = query.is('archived_at', null);
    const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    res.json({ sessions: await viewsFor(data || []) });
  } catch (err) {
    log.error('Bot recent list failed', { error: err.message });
    res.status(500).json({ error: 'Bot list failed', message: err.message });
  }
});

const FINISHED = ['completed', 'stopped', 'failed', 'timeout'];

router.get('/live', authenticate, authorizeOrgRole(MEMBER_ROLES, orgFromQuery), async (req, res) => {
  try {
    const due = new Date(Date.now() + 60_000).toISOString();
    const { data, error } = await supabaseAdmin.from('bot_sessions')
      .select('id, meeting_id, title, platform, status, join_at, started_at, live_state, calendar_event_key, events')
      .eq('org_id', req.orgId).in('status', ['pending', 'launching', 'joining', 'in_call'])
      .or(`status.eq.in_call,join_at.is.null,join_at.lte.${due}`)
      .order('created_at', { ascending: false });
    if (error) throw error;
    res.set('Cache-Control', 'no-store');
    res.json({ sessions: (data || []).map(session => buildBotView({ session }))
      .filter(s => s.phase === 'live' || s.phase === 'joining') });
  } catch (err) {
    log.warn('Live bots could not be listed', { error: err.message });
    res.status(503).json({ message: 'Could not load live bots.' });
  }
});

async function roomProfile(session, userId) {
  try {
    const eventId = calendarEventId(session.calendar_event_key);
    const profileId = eventId ? await getCalendarProfile(session.org_id, eventId) : session.intelligence_profile_id;
    if (!profileId) return { name: 'General', focusAreas: [] };
    const { data, error } = await supabaseAdmin.from('intelligence_profiles')
      .select('name, focus_areas, is_active, is_builtin, created_by').eq('id', profileId).maybeSingle();
    if (error || !data?.is_active) return { name: 'Profile unavailable', focusAreas: [] };
    // Respect profile ownership when reading with the service client.
    if (!data.is_builtin && data.created_by !== userId) return { name: 'Custom profile', focusAreas: [] };
    const focusAreas = Array.isArray(data.focus_areas)
      ? data.focus_areas.map(area => area?.label).filter(label => typeof label === 'string')
      : [];
    return { name: data.name, focusAreas };
  } catch {
    return { name: 'Profile unavailable', focusAreas: [] };
  }
}

router.get('/:sessionId/room', authenticate, authorizeOrgRole(MEMBER_ROLES, orgFromSession), async (req, res) => {
  if (req.query.workspaceId !== req.orgId) return res.status(404).json({ message: 'Bot room not found in this workspace.' });
  try {
    const { data: session, error } = await supabaseAdmin.from('bot_sessions')
      .select('id, meeting_id, org_id, title, platform, status, join_at, started_at, ended_at, live_state, calendar_event_key, consent_acknowledged_by, intelligence_profile_id, failure_reason, events, marks')
      .eq('id', req.params.sessionId).eq('org_id', req.orgId).maybeSingle();
    if (error) throw error;
    if (!session) return res.status(404).json({ message: 'Bot room not found.' });
    const [views, profile] = await Promise.all([viewsFor([session]), roomProfile(session, req.user.id)]);
    const sent = (Array.isArray(session.events) ? session.events : []).find(e => e?.event === 'sent');
    res.set('Cache-Control', 'no-store');
    res.json({
      session: views[0], profile, botName: views[0].botName,
      sentAt: sent?.receivedAt || null, canControl: ADMIN_ROLES.includes(req.orgRole),
    });
  } catch (err) {
    log.warn('Bot room could not be read', { error: err.message });
    res.status(503).json({ message: 'Could not load the bot room.' });
  }
});

router.put('/archive', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromBody), async (req, res) => {
  const ids = req.body?.sessionIds;
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  if (!Array.isArray(ids) || !ids.length || ids.length > 25 ||
      ids.some(id => typeof id !== 'string' || !uuid.test(id))) return res.sendStatus(400);
  try {
    const { data, error } = await supabaseAdmin.from('bot_sessions')
      .update({ archived_at: new Date().toISOString() })
      .eq('org_id', req.orgId).in('id', [...new Set(ids)]).in('status', FINISHED)
      .is('archived_at', null).select('id');
    if (error) throw error;
    res.json({ archivedIds: data.map(row => row.id) });
  } catch {
    res.status(503).json({ message: 'Could not update the run archive.' });
  }
});

const PAST_PAGE = 25;
const PAST_FIELDS = 'id, meeting_id, org_id, title, platform, status, join_at, created_at, started_at, ended_at, archived_at, live_state, calendar_event_key, consent_acknowledged_by, failure_reason, transcript_url, events, marks';
// A page of runs needs no transcripts: the meeting's saved length is enough.
const PAST_MEETING_FIELDS = 'id, org_id, title, summary, decisions, duration_minutes, recording_job';
/** "Didn't get in" is read from each run's events, so the newest runs are checked here, not in SQL. */
const MISSED_SCAN = 500;

/**
 * GET /api/admin/bots/archive?workspaceId=&page=&show=current|missed|archived
 * Finished bots, newest first: the ones not archived, only those that never got
 * into their call, or the archived ones.
 */
router.get('/archive', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromQuery), async (req, res) => {
  const page = Number(req.query.page ?? 0);
  const show = req.query.show ?? 'archived';
  if (!Number.isSafeInteger(page * PAST_PAGE) || !Number.isInteger(page) || page < 0
    || !['current', 'missed', 'archived'].includes(show)) return res.sendStatus(400);
  try {
    const from = page * PAST_PAGE;
    let query = supabaseAdmin.from('bot_sessions').select(PAST_FIELDS)
      .eq('org_id', req.orgId).in('status', FINISHED);
    query = show === 'archived' ? query.not('archived_at', 'is', null) : query.is('archived_at', null);
    const { data, error } = await query.order('created_at', { ascending: false }).order('id', { ascending: false })
      .range(show === 'missed' ? 0 : from, show === 'missed' ? MISSED_SCAN - 1 : from + PAST_PAGE);
    if (error) throw error;
    const found = show === 'missed' ? data.filter(missedReason).slice(from, from + PAST_PAGE + 1) : data;
    const rows = found.slice(0, PAST_PAGE);
    const views = await viewsFor(rows, PAST_MEETING_FIELDS);
    res.set('Cache-Control', 'no-store');
    res.json({
      more: found.length > PAST_PAGE,
      sessions: views.map((view, i) => ({ ...view, createdAt: rows[i].created_at, archivedAt: rows[i].archived_at })),
    });
  } catch (err) {
    log.warn('Past bots could not be read', { error: err.message });
    res.status(503).json({ message: 'Could not read past bots.' });
  }
});

router.put('/:sessionId/archive', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromSession), async (req, res) => {
  const archived = req.body?.archived;
  if (typeof archived !== 'boolean') return res.sendStatus(400);
  try {
    const { data, error } = await supabaseAdmin.from('bot_sessions')
      .update({ archived_at: archived ? new Date().toISOString() : null })
      .eq('org_id', req.orgId).eq('id', req.params.sessionId).in('status', FINISHED)
      .select('id').maybeSingle();
    if (error) throw error;
    if (!data) return res.status(409).json({ message: 'Only finished bot runs can be archived or restored.' });
    res.json({ archived });
  } catch {
    res.status(503).json({ message: 'Could not update the run archive.' });
  }
});

/** GET /api/admin/bots/meeting/:meetingId — the bot run behind a meeting (live view or debrief). */
router.get('/meeting/:meetingId', authenticate, authorizeOrgRole(MEMBER_ROLES, orgFromMeeting), async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('bot_sessions')
      .select('*')
      .eq('org_id', req.orgId)
      .eq('meeting_id', req.params.meetingId)
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) throw error;
    const [view] = await viewsFor(data || []);
    if (!view) return res.status(404).json({ error: 'No bot session for this meeting' });
    res.json({ session: view, canControl: ADMIN_ROLES.includes(req.orgRole) });
  } catch (err) {
    log.error('Bot meeting view failed', { meetingId: req.params.meetingId, error: err.message });
    res.status(500).json({ error: 'Bot view failed', message: err.message });
  }
});

/** Lower-case emails of invitees who opted out, cached for a minute per session. */
const optOutCache = new Map();
async function optedOutFor(sessionId) {
  const hit = optOutCache.get(sessionId);
  if (hit && Date.now() - hit.at < 60 * 1000) return hit.emails;
  const { data, error } = await supabaseAdmin
    .from('bot_session_attendees')
    .select('email, opted_out_at')
    .eq('session_id', sessionId);
  // Unknown opt-outs: drop the caption rather than risk showing someone who opted out.
  if (error) throw error;
  const emails = new Set((data || []).filter((r) => r.opted_out_at && r.email).map((r) => String(r.email).trim().toLowerCase()));
  optOutCache.set(sessionId, { at: Date.now(), emails });
  if (optOutCache.size > 500) optOutCache.delete(optOutCache.keys().next().value);
  return emails;
}

/**
 * Keep the latest "heard" summary on the session row (at most every 20 s per
 * call), so the live view can prove the bot hears people even after a
 * restart, and a person (or a support thread) can check it in the database.
 */
const HEARD_SAVE_MS = 20 * 1000;
const heardSavedAt = new Map();
function persistHeard(sessionId) {
  const last = heardSavedAt.get(sessionId) || 0;
  if (Date.now() - last < HEARD_SAVE_MS) return;
  heardSavedAt.set(sessionId, Date.now());
  if (heardSavedAt.size > 500) heardSavedAt.delete(heardSavedAt.keys().next().value);
  const now = captions.heardSummary(sessionId);
  if (!now) return;
  savedHeard(sessionId)
    .then((before) => orchestrator.saveLiveState(sessionId, { heard: mergeHeard(before, now) }))
    .catch((err) => log.warn('Could not save heard summary', { sessionId, error: err.message }));
}

/**
 * What an earlier server process saved for this call, read once per process:
 * a restart starts counting from zero, and the saved first-heard time, line
 * count and voices must survive it.
 */
const heardBefore = new Map();
async function savedHeard(sessionId) {
  if (heardBefore.has(sessionId)) return heardBefore.get(sessionId);
  const { data } = await supabaseAdmin.from('bot_sessions').select('live_state').eq('id', sessionId).maybeSingle();
  const h = data?.live_state?.heard;
  const before = h && typeof h === 'object' && h.lastAt ? h : null;
  heardBefore.set(sessionId, before);
  if (heardBefore.size > 500) heardBefore.delete(heardBefore.keys().next().value);
  return before;
}

function mergeHeard(before, now) {
  if (!before) return now;
  return {
    firstAt: [before.firstAt, now.firstAt].filter(Boolean).sort()[0],
    lastAt: [before.lastAt, now.lastAt].filter(Boolean).sort().pop(),
    lines: (Number(before.lines) || 0) + (Number(now.lines) || 0),
    speakers: [...new Set([...(before.speakers || []), ...(now.speakers || [])])].slice(0, 12)
  };
}

/** Recall posted live words with a token we refused: saved (once a minute) so the panel can say so. */
const rejectSavedAt = new Map();
function noteRejected(sessionId) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) return;
  if (Date.now() - (rejectSavedAt.get(sessionId) || 0) < 60 * 1000) return;
  rejectSavedAt.set(sessionId, Date.now());
  if (rejectSavedAt.size > 500) rejectSavedAt.delete(rejectSavedAt.keys().next().value);
  orchestrator.saveLiveState(sessionId, { captionRejectedAt: new Date().toISOString() })
    .catch(() => {});
}

/**
 * POST /api/admin/bots/realtime/:sessionId?token=<t> — Recall's real-time
 * transcript events (transcript.data) for live captions. Accepted with the
 * per-session token from the launch URL, or with Recall's workspace-secret
 * signature when RECALL_WORKSPACE_SECRET is set.
 */
router.post('/realtime/:sessionId', async (req, res) => {
  const { sessionId } = req.params;
  const ok = captions.verifyToken(sessionId, req.query?.token)
    || captions.verifyWorkspaceSignature(req.headers, req.rawBody);
  if (!ok) {
    log.warn('Realtime caption post refused (token)', { sessionId });
    noteRejected(sessionId);
    return res.status(401).json({ error: 'Invalid realtime token' });
  }
  try {
    if (req.body?.event === 'transcript.data') {
      const line = captions.addTranscriptEvent(sessionId, req.body, await optedOutFor(sessionId));
      if (line) persistHeard(sessionId);
    }
    res.json({ ok: true });
  } catch (err) {
    log.warn('Realtime caption event failed', { sessionId, error: err.message });
    res.json({ ok: false });
  }
});

/** GET /api/admin/bots/:sessionId/captions?after=<seq> — live caption lines since `after`. */
router.get('/:sessionId/captions', authenticate, authorizeOrgRole(MEMBER_ROLES, orgFromSession), async (req, res) => {
  try {
    const after = Math.max(0, Number(req.query.after) || 0);
    const optedOut = await optedOutFor(req.params.sessionId);
    const out = captions.linesAfter(req.params.sessionId, after, {
      optOutsHidden: optedOut.size > 0 && captions.optOutsNotPlaced(req.params.sessionId, optedOut) === 0,
      history: req.query.history === 'true',
    });
    out.optOutsNotPlaced = captions.optOutsNotPlaced(req.params.sessionId, optedOut);
    // Recording state survives a restart on the session row (bots.live_state); captions do not.
    const { data: session } = supabaseAdmin
      ? await supabaseAdmin.from('bot_sessions').select('live_state').eq('id', req.params.sessionId).maybeSingle()
      : { data: null };
    const ls = session?.live_state || {};
    // Lines from before a restart are gone; the saved summary still says when someone was last heard.
    const heard = ls.heard && typeof ls.heard === 'object' ? ls.heard : null;
    const lastLineAt = [out.lastLineAt, heard?.lastAt].filter(Boolean).sort().pop() || null;
    res.set('Cache-Control', 'no-store');
    res.json({
      ...out,
      lastLineAt,
      heard: heard && captions.heardSummary(req.params.sessionId)
        ? mergeHeard(heardBefore.get(req.params.sessionId) || null, captions.heardSummary(req.params.sessionId))
        : captions.heardSummary(req.params.sessionId) || heard,
      rejectedAt: typeof ls.captionRejectedAt === 'string' ? ls.captionRejectedAt : null,
      paused: out.paused || ls.recording === false,
      pausedByYou: Boolean(ls.pausedByYou) && ls.recording === false,
      captionsOn: typeof ls.captions === 'boolean' ? ls.captions : null
    });
  } catch (err) {
    log.error('Captions read failed', { error: err.message });
    res.status(500).json({ error: 'Captions failed' });
  }
});

/** POST /api/admin/bots/:sessionId/pause and /resume — pause or resume the recording. */
for (const action of ['pause', 'resume']) {
  router.post(`/:sessionId/${action}`, authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromSession), async (req, res) => {
    try {
      res.json(await orchestrator.setRecordingPaused(req.params.sessionId, action === 'pause'));
    } catch (err) {
      log.warn(`Bot ${action} failed`, { sessionId: req.params.sessionId, error: err.message });
      res.status(400).json({ error: `Bot ${action} failed`, message: err.message });
    }
  });
}

/** POST /api/admin/bots/:sessionId/marks — mark the current moment. Body: { note? }. */
router.post('/:sessionId/marks', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromSession), async (req, res) => {
  try {
    const mark = await orchestrator.addMark(req.params.sessionId, { note: req.body?.note, byUserId: req.user.id });
    res.status(201).json({ mark });
  } catch (err) {
    const unavailable = err.message === 'marks_unavailable';
    log.warn('Bot mark failed', { sessionId: req.params.sessionId, error: err.message });
    res.status(unavailable ? 503 : 400).json({ error: unavailable ? 'marks_unavailable' : 'Mark failed', message: err.message });
  }
});

/**
 * POST /api/admin/bots/launch — launch a new bot session.
 *
 * Body MUST include `consentAcknowledged: true` (strict boolean). This is
 * the P1.7 organizer-side consent gate: the launching user affirms they
 * have consent from all meeting participants before the bot is fired.
 * The acknowledgment (user_id + timestamp) is recorded on the
 * bot_sessions row for audit. See [docs/runbooks/BOT_OPS.md] for context.
 */
router.post(['/launch', '/schedule'], authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromBody), async (req, res) => {
  try {
    const {
      workspaceId, meetingId, meetingUrl, platform, botName,
      consentAcknowledged, participantEmails, intelligenceProfileId, joinAt
    } = req.body || {};
    const scheduled = /^\/schedule\/?$/i.test(req.path) || joinAt !== undefined;
    if (scheduled) {
      const arrival = typeof joinAt === 'string' ? Date.parse(joinAt) : NaN;
      if (!(arrival > Date.now() + 10 * 60_000) || new Date(arrival).toISOString() !== joinAt) {
        return res.status(400).json({ error: 'invalid_join_time', message: 'Choose a bot arrival more than 10 minutes from now.' });
      }
    }
    if (consentAcknowledged !== true) {
      return res.status(400).json({
        error: 'consent_required',
        message: 'consentAcknowledged: true is required. The organizer must affirm participant consent before bot launch. See https://entomate.onrender.com/privacy for the recording disclosure.'
      });
    }
    if (intelligenceProfileId != null && !await validateProfileChoice(intelligenceProfileId, req.user.id)) {
      return res.status(400).json({ error: 'invalid_intelligence_profile', message: 'Choose an available intelligence profile.' });
    }
    if (scheduled && await require('../services/calendarAutoJoin').calendarRoomConflict(req.user.id, meetingUrl, joinAt)) {
      return res.status(409).json({ error: 'calendar_room', message: 'Your calendar already sends a bot to this meeting, so you do not need another. Manage it in Meetings → Upcoming.' });
    }
    const organizerName = req.user.firstName
      || (req.user.email ? req.user.email.split('@')[0] : null);
    const result = await orchestrator.launchBotSession({
      workspaceId, meetingId, meetingUrl, platform, botName,
      consentAcknowledgedBy: req.user.id,
      ...(typeof req.body.title === 'string' ? { title: req.body.title.trim().slice(0, 200) } : {}),
      ...(scheduled ? { joinAt, requireScheduled: true } : {}),
      consentAcknowledgedByName: organizerName,
      consentAcknowledgedByEmail: req.user.email || null,
      participantEmails: Array.isArray(participantEmails) ? participantEmails : [],
      ...(intelligenceProfileId ? { intelligenceProfileId } : {})
    });
    res.status(201).json(result);
  } catch (err) {
    if (err.code === 'bot_already_sent') {
      return res.status(409).json({ error: 'bot_already_sent', message: err.message, sessionId: err.sessionId });
    }
    if (err.code === 'bot_hours_exhausted') {
      return res.status(402).json({ error: 'bot_hours_exhausted', message: err.message, hours: err.botHours });
    }
    log.error('Bot launch failed', { error: err.message });
    res.status(400).json({ error: 'Bot launch failed', message: err.message });
  }
});

router.get('/scheduled', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromQuery), async (req, res) => {
  try {
    const sessions = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await supabaseAdmin.from('bot_sessions')
        .select('id, title, meeting_id, meeting_url, platform, join_at, status, calendar_event_key, consent_acknowledged_by')
        .eq('org_id', req.orgId).in('status', ['pending', 'launching', 'joining'])
        .not('join_at', 'is', null).order('join_at').order('id').range(offset, offset + 499);
      if (error) throw error;
      sessions.push(...data.map(({ consent_acknowledged_by, ...s }) => ({
        ...s, mine: consent_acknowledged_by === req.user.id,
      })));
      if (data.length < 500) break;
    }
    res.set('Cache-Control', 'no-store');
    res.json({ sessions });
  } catch {
    res.status(503).json({ message: 'Could not load scheduled bots.' });
  }
});

/** GET /api/admin/bots?workspaceId=<id> — list active sessions for an org. */
router.get('/', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromQuery), async (req, res) => {
  try {
    const sessions = await orchestrator.listActiveSessions(req.orgId);
    res.json({ sessions });
  } catch (err) {
    log.error('Bot list failed', { error: err.message });
    res.status(500).json({ error: 'Bot list failed', message: err.message });
  }
});

// Amend the existing Recall reservation. Never cancel and launch a replacement.
router.put('/:sessionId/schedule', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromSession), async (req, res) => {
  const { meetingUrl, joinAt, title, consentAcknowledged } = req.body || {};
  const aj = require('../services/calendarAutoJoin');
  const link = typeof meetingUrl === 'string' && meetingUrl.length <= 4096 && aj.findLink(meetingUrl);
  const at = typeof joinAt === 'string' ? Date.parse(joinAt) : NaN;
  if (!link || !meetingUrl.startsWith(link.url) || /\s/.test(meetingUrl) ||
      !(at > Date.now() + 600000) || new Date(at).toISOString() !== joinAt ||
      typeof title !== 'string' || title.length > 200 || consentAcknowledged !== true) {
    return res.status(400).json({ message: 'Check the meeting link, consent and arrival time. Allow more than 10 minutes.' });
  }
  try {
    const sessions = await orchestrator.listActiveSessions(req.orgId);
    const session = sessions.find(s => s.id === req.params.sessionId);
    if (!session || session.calendar_event_key || !session.recall_bot_id ||
        !['pending', 'launching'].includes(session.status) || !(Date.parse(session.join_at) > Date.now() + 600000)) {
      return res.status(409).json({ message: 'Only manual reservations more than 10 minutes away can be edited.' });
    }
    if (session.consent_acknowledged_by !== req.user.id) return res.status(403).json({ message: 'Only the person who booked this bot can edit it.' });
    if (sessions.some(s => s.id !== session.id && aj.sameRoom(s.meeting_url, meetingUrl) &&
        Math.abs(Date.parse(s.join_at) - at) <= 900000) ||
        await aj.calendarRoomConflict(req.user.id, meetingUrl, joinAt, session)) {
      return res.status(409).json({ message: 'Another booking or calendar meeting uses this room and time. Review Upcoming first.' });
    }
    await orchestrator.rescheduleBotSession(session, joinAt, { meetingUrl, platform: link.platform, title: title.trim() || null });
    res.json({ updated: true });
  } catch {
    res.status(502).json({ message: 'Could not confirm the change. Refresh and verify the booking before retrying.' });
  }
});

/** DELETE /api/admin/bots/:sessionId — stop. */
router.delete('/:sessionId', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromSession), async (req, res) => {
  try {
    const reason = req.body?.reason || 'manual_stop';
    const result = await orchestrator.stopBotSession(req.params.sessionId, reason);
    res.json(result);
  } catch (err) {
    log.error('Bot stop failed', { error: err.message });
    res.status(400).json({ error: 'Bot stop failed', message: err.message });
  }
});

/** GET /api/admin/bots/:sessionId/state — fetch full Recall bot state. */
router.get('/:sessionId/state', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromSession), async (req, res) => {
  try {
    const state = await orchestrator.getRecallBotState(req.params.sessionId);
    res.set('Cache-Control', 'no-store');
    res.json(state);
  } catch (err) {
    log.error('Bot state failed', { error: err.message });
    res.status(400).json({ error: 'Bot state failed', message: err.message });
  }
});

/**
 * GET /api/admin/bots/:sessionId/receipt — what happened to this bot, step by step:
 * sent, accepted by Recall, reached the platform, lobby, admitted, recording, left.
 * Recall's own history is added when it answers; our log is enough when it does not.
 */
router.get('/:sessionId/receipt', authenticate, authorizeOrgRole(MEMBER_ROLES, orgFromSession), async (req, res) => {
  try {
    const { data: session, error } = await supabaseAdmin
      .from('bot_sessions')
      .select('id, platform, title, status, events, calendar_event_key, created_at, started_at, ended_at, recall_bot_id, failure_reason')
      .eq('id', req.params.sessionId)
      .maybeSingle();
    if (error) throw error;
    if (!session) return res.status(404).json({ error: 'not_found', message: 'That bot run was not found.' });
    let recallBot = null;
    let recallError = null;
    if (session.recall_bot_id) {
      try {
        recallBot = await orchestrator.getRecallBotState(session.id);
      } catch (err) {
        recallError = err.message;
      }
    }
    res.json({ success: true, receipt: buildBotReceipt({ session, recallBot, recallError }) });
  } catch (err) {
    log.error('Bot receipt failed', { error: err.message });
    res.status(500).json({ error: 'receipt_failed', message: 'The receipt could not be built.' });
  }
});

/**
 * POST /api/admin/bots/:sessionId/ingest — turn a finished session's transcript into a
 * meeting. Normally bot.done does this on its own; this is the retry for a missed or
 * failed ingest. Idempotent: a session already ingested answers `already_ingested`.
 */
router.post('/:sessionId/ingest', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromSession), async (req, res) => {
  try {
    const result = await orchestrator.ingestSessionTranscript(req.params.sessionId);
    const status = result.status === 'not_found' ? 404 : 200;
    res.status(status).json(result);
  } catch (err) {
    log.error('Bot transcript ingest failed', { sessionId: req.params.sessionId, error: err.message });
    res.status(502).json({ error: 'Transcript ingest failed', message: err.message });
  }
});

/**
 * POST /api/admin/bots/:sessionId/opt-outs  { choices: [{ email, speakers: string[] }] }
 * The organizer says who an opted-out invitee was in the call (speakers: [] = they were
 * not there). Those words are removed, then the minutes are written.
 */
router.post('/:sessionId/opt-outs', authenticate, authorizeOrgRole(ADMIN_ROLES, orgFromSession), async (req, res) => {
  const parsed = optOutChoicesSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose who opted out.' });
  try {
    const choices = Object.fromEntries(parsed.data.choices.map((c) => [c.email.trim().toLowerCase(), c.speakers]));
    res.json(await orchestrator.answerOptOuts(req.params.sessionId, choices));
  } catch (err) {
    log.error('Opt-out answer failed', { sessionId: req.params.sessionId, error: err.message });
    res.status(502).json({ error: 'The minutes could not be written. Try again in a few minutes.' });
  }
});

/**
 * POST /api/admin/bots/recall-webhook
 *
 * Recall posts status events here. The endpoint is workspace-wide — Recall
 * doesn't support per-bot webhook URLs (no `webhook_url` field on the bot
 * create endpoint). Configure the URL once in the Recall dashboard, paste
 * the Svix `whsec_…` secret it gives you into RECALL_WEBHOOK_SIGNING_SECRET
 * on this backend, and every bot in the workspace fires events here.
 *
 * Authentication is HMAC-SHA256 via Svix headers (svix-id, svix-timestamp,
 * svix-signature). The session is resolved from the payload itself, not
 * from URL query params.
 */
router.post('/recall-webhook', async (req, res) => {
  const secret = process.env.RECALL_WEBHOOK_SIGNING_SECRET || '';
  if (!secret) {
    log.error('Recall webhook rejected: RECALL_WEBHOOK_SIGNING_SECRET unset');
    return res.status(500).json({ error: 'Webhook signing secret not configured' });
  }

  // svix is loaded lazily so a missing dep doesn't crash the whole router on
  // boot — only this endpoint will 500 with a clear error.
  let Webhook;
  try {
    ({ Webhook } = require('svix'));
  } catch (err) {
    log.error('svix package missing — run `npm install svix`', { error: err.message });
    return res.status(500).json({ error: 'svix package not installed' });
  }

  // Signature is computed over the EXACT bytes Recall signed. server.js
  // stashes the buffer on req.rawBody via the express.json verify callback.
  const rawBody = req.rawBody;
  if (!rawBody) {
    log.error('Recall webhook rejected: req.rawBody missing — verify express.json setup');
    return res.status(500).json({ error: 'Raw body not captured' });
  }

  try {
    const wh = new Webhook(secret);
    // svix.verify throws on bad signature, missing headers, or stale timestamp.
    wh.verify(rawBody, req.headers);
  } catch (err) {
    log.warn('Recall webhook rejected: signature verification failed', { error: err.message });
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }

  try {
    const result = await orchestrator.handleRecallWebhook(req.body || {});
    res.json(result);
  } catch (err) {
    log.warn('Recall webhook handler failed', { error: err.message });
    res.status(400).json({ error: 'Webhook handler failed', message: err.message });
  }
});

module.exports = router;
