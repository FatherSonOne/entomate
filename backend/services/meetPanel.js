/**
 * The Entomate panel inside Google Meet (frontend/src/pages/MeetPanel.tsx).
 * Meet tells the panel only the meeting's code, so everything here starts from it.
 */

'use strict';

const { supabaseAdmin } = require('../config/supabase');
const calendarService = require('./calendarService');
const autoJoin = require('./calendarAutoJoin');
const carryForward = require('./carryForward');
const { readCalendarSettings } = require('./calendarSettings');
const { buildBotView, sessionPhase } = require('./botView');
const log = require('../utils/log');

const CODE = /^[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}$/;
const MINUTE = 60_000;
// A bot booked for later today is this call's bot only close to its time (as findActiveBotForUrl).
const EARLY_MS = 15 * MINUTE;
const RUN_LOOKBACK_MS = 3 * 60 * MINUTE;
const SESSION_FIELDS = 'id, org_id, meeting_id, title, platform, status, meeting_url, join_at, started_at, ended_at, live_state, calendar_event_key, consent_acknowledged_by, failure_reason, events, marks, created_at';

/** @returns {string|null} the code in the form Meet writes it, or null when it is not one */
function meetingCode(raw) {
  const code = String(raw || '').trim().toLowerCase();
  return CODE.test(code) ? code : null;
}

const hasCode = (url, code) => typeof url === 'string'
  && url.toLowerCase().split(/[?#]/)[0].endsWith(`meet.google.com/${code}`);

const timeOf = (session) => new Date(session.join_at || session.created_at).getTime();

async function sessionsFor(orgId, code) {
  const { data, error } = await supabaseAdmin.from('bot_sessions')
    .select(SESSION_FIELDS)
    .eq('org_id', orgId)
    .ilike('meeting_url', `%meet.google.com/${code}%`)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return (data || []).filter((s) => hasCode(s.meeting_url, code));
}

/** This call's bot: the one that is out, else the one that left most recently. */
function currentSession(sessions, now = Date.now()) {
  const near = sessions
    .filter((s) => timeOf(s) <= now + EARLY_MS
      && Math.max(timeOf(s), Date.parse(s.ended_at) || 0) >= now - RUN_LOOKBACK_MS)
    .sort((a, b) => timeOf(b) - timeOf(a));
  const out = near.find((s) => ['live', 'joining', 'scheduled'].includes(sessionPhase(s, null, now)));
  return out || near[0] || null;
}

/** @returns {Promise<object|null>} the bot view (services/botView.js) of this call's bot */
async function currentBot(orgId, code) {
  const session = currentSession(await sessionsFor(orgId, code));
  if (!session) return null;
  const [meeting, items] = await Promise.all([
    supabaseAdmin.from('meetings')
      .select('id, title, summary, summary_template, decisions, attendees, transcript_segments, duration_minutes, recording_job')
      .eq('id', session.meeting_id).eq('org_id', orgId).maybeSingle(),
    supabaseAdmin.from('action_items').select('id').eq('meeting_id', session.meeting_id).eq('org_id', orgId),
  ]);
  if (meeting.error) throw meeting.error;
  if (items.error) throw items.error;
  return buildBotView({ session, meeting: meeting.data, actionItems: meeting.data ? items.data || [] : [] });
}

/** The person's calendar event for this room, nearest to now. Null without a calendar or a match. */
async function calendarEvent(userId, code, now = Date.now()) {
  try {
    const calendarJson = (await readCalendarSettings(userId, supabaseAdmin))?.calendar_json || {};
    const { tokens } = calendarJson;
    if (!tokens || !calendarService.isConfigured()) return null;
    const live = { ...tokens, _onRefresh: (next) => autoJoin.persistTokens(userId, next, tokens) };
    const events = await autoJoin.upcoming(userId, live, autoJoin.normalizeSettings(calendarJson.auto_join), { days: 1 });
    return events
      .filter((e) => !e.allDay && [e.meetingLink, ...(e.roomLinks || [])].some((url) => hasCode(url, code)))
      .sort((a, b) => Math.abs(Date.parse(a.start) - now) - Math.abs(Date.parse(b.start) - now))[0] || null;
  } catch (error) {
    // The panel still works from earlier meetings in the same room.
    log.warn('[MeetPanel] calendar could not be read', { error: error.message });
    return null;
  }
}

const isPerson = (user, person) => {
  const text = [person?.email, person?.name, typeof person === 'string' ? person : null]
    .filter(Boolean).map((x) => String(x).trim().toLowerCase());
  const own = [user.email, [user.firstName, user.lastName].filter(Boolean).join(' ')]
    .filter(Boolean).map((x) => x.toLowerCase());
  return text.some((x) => own.includes(x));
};

/**
 * What to bring into this call: its calendar title and host, the last meeting with these
 * people (or in this room), what it decided, and what is still open.
 */
async function callContext(user, orgId, code) {
  const [event, sessions] = await Promise.all([calendarEvent(user.id, code), sessionsFor(orgId, code)]);
  const now = Date.now();
  const currentId = currentSession(sessions, now)?.meeting_id || null;
  const roomIds = [...new Set(sessions.map((s) => s.meeting_id))].filter((id) => id && id !== currentId);

  let inRoom = null;
  if (roomIds.length) {
    const { data, error } = await supabaseAdmin.from('meetings')
      .select('id, title, attendees, created_at').eq('org_id', orgId).in('id', roomIds)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    inRoom = data;
  }

  const attendees = event
    ? event.attendees.filter((a) => !a.self)
    : (Array.isArray(inRoom?.attendees) ? inRoom.attendees : []).filter((a) => !isPerson(user, a));
  const carry = await carryForward.load({
    id: currentId || undefined,
    title: event?.title || inRoom?.title || '',
    attendees,
    at: new Date(now).toISOString(),
  }, [orgId]);

  const last = carry.lastMeeting
    || (inRoom ? { id: inRoom.id, title: inRoom.title || 'Untitled meeting', date: inRoom.created_at } : null);
  let decisions = [];
  if (last) {
    const { data, error } = await supabaseAdmin.from('meetings')
      .select('decisions').eq('id', last.id).eq('org_id', orgId).maybeSingle();
    if (error) throw error;
    decisions = (Array.isArray(data?.decisions) ? data.decisions : [])
      .map((d) => (typeof d === 'string' ? d : d?.text || d?.decision || d?.title))
      .filter((d) => typeof d === 'string' && d.trim());
  }
  return {
    event: event ? { title: event.title, host: event.organizer } : null,
    last: last ? { id: last.id, title: last.title, date: last.date, decisions } : null,
    open: carry.open.map(({ id, text, owner, dueDate, overdue, meeting }) => ({ id, text, owner, dueDate, overdue, meetingId: meeting.id })),
    openCount: carry.openCount,
  };
}

/**
 * A one-time code that signs the panel in as `email`. The panel gets its own session: two
 * places sharing one refresh token would sign each other out when either renews it.
 */
async function signInCode(email) {
  const { data, error } = await supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email });
  if (error) throw error;
  const tokenHash = data?.properties?.hashed_token;
  if (!tokenHash) throw new Error('No sign-in code was returned');
  return tokenHash;
}

module.exports = { meetingCode, currentSession, currentBot, callContext, signInCode };
