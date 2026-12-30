/**
 * Follow-up email after a meeting (surface audit gap 4; Slate pick C "Letter",
 * 2026-11-23).
 *
 * When a meeting's minutes land, Entomate drafts one email to the people who
 * were in it: an opening line, what was decided, who is on what (open action
 * items with owner and due date) and the next meeting with the same people.
 * The draft is sent on its own 2 hours after the meeting ends unless someone
 * edits it (it then waits for Send now), stops it, or its owner has turned
 * auto-send off. Replies go to the owner (Reply-To); private notes are never
 * included.
 *
 * Recipients: the calendar event behind the meeting (the owner's
 * calendar), the invitees of a bot run, and the email on each action item.
 * Anyone who opted out of a bot recording is left out, and so is an invitee
 * the bot's participant list shows never joined (follow_ups.left_out, shown
 * on the Follow-up tab with Add back; services/followUpAttendance.js).
 *
 * Calendar meetings carry their own follow-up settings, chosen in Meetings ›
 * Upcoming before the meeting (services/followUpPrefs.js): send on its own,
 * review, or don't send, and exactly who gets it. A calendar meeting with no
 * settings waits for review instead of sending itself.
 *
 * Table: public.follow_ups (migration 20261123000001). Writes use the service
 * role; callers check org access first.
 */

'use strict';

const { randomUUID } = require('crypto');
const mailer = require('./mailer');
const prefs = require('./followUpPrefs');
const { splitByAttendance } = require('./followUpAttendance');
const log = require('../utils/log');

// 2 hours (was 20 min until 2026-12-04: a follow-up went out before Frankie could read it).
const HOLD_MS = 2 * 60 * 60 * 1000; // after the meeting ends
const MIN_REVIEW_MS = 15 * 60 * 1000; // always at least this long to stop it
const FRESH_MS = 6 * 60 * 60 * 1000; // only meetings this recent are drafted by the job
const MISSED_REVIEW_MS = 60 * 1000; // this much unheard audio makes the letter wait for review
const MAX_RECIPIENTS = 20;
const MAX_SEND_ATTEMPTS = 3; // the job's tries before it gives up and tells the owner
const RETRY_MS = 10 * 60 * 1000;
const STUCK_SENDING_MS = 10 * 60 * 1000; // a send takes seconds; longer means the server stopped midway
const EARLY_START_MS = 10 * 60 * 1000; // recordings may begin this long before the event
const NO_END_MS = 45 * 60 * 1000;
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const DONE = new Set(['done', 'completed', 'complete', 'cancelled', 'canceled']);
const DEFAULT_INCLUDE = Object.freeze({ decisions: true, items: true, next: true, summary: false, copy: true });
// 'sent' is editable too: the edit becomes a corrected version, and the sent one moves to history.
const EDITABLE = new Set(['draft', 'scheduled', 'stopped', 'failed', 'sent']);
const MAX_DECISIONS = 20;
const MAX_ITEMS = 30;
const CORRECTED = 'Corrected: ';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function db() {
  return require('../config/supabase').supabaseAdmin;
}

// ── Pure helpers ──

const asList = (v) => (Array.isArray(v) ? v : []);
const decisionText = (d) => String(typeof d === 'string' ? d : (d && (d.text || d.decision || d.title)) || '').trim();
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || '';

/** Valid, de-duplicated (by lower-case email), at most 20, without `exclude`. */
function cleanRecipients(list, exclude = []) {
  const skip = new Set(asList(exclude).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const r of asList(list)) {
    const email = String(r?.email || '').trim();
    const key = email.toLowerCase();
    if (!EMAIL_RE.test(email) || skip.has(key) || seen.has(key)) continue;
    seen.add(key);
    const name = String(r?.name || '').trim().slice(0, 120) || null;
    out.push({ name, email, source: ['invite', 'owner', 'added'].includes(r?.source) ? r.source : 'added' });
    if (out.length >= MAX_RECIPIENTS) break;
  }
  return out;
}

/** When the meeting ended: end_time, else start + duration, else created_at + duration. */
function meetingEnd(meeting) {
  if (meeting?.end_time) return new Date(meeting.end_time);
  const start = new Date(meeting?.start_time || meeting?.created_at || Date.now());
  const mins = Number(meeting?.duration_minutes) || 0;
  return new Date(start.getTime() + mins * 60 * 1000);
}

/** 2 hours after the meeting ends, and never sooner than 15 minutes from now. */
function sendAtFor(meeting, now = new Date()) {
  return new Date(Math.max(meetingEnd(meeting).getTime() + HOLD_MS, now.getTime() + MIN_REVIEW_MS));
}

/**
 * "Tue 24 Nov, 15:00" from an ISO date-time, read in the offset it was written
 * with (Google returns the calendar's own offset), so the server's UTC clock
 * does not shift it.
 */
function whenLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(String(iso || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const day = `${DAYS[d.getUTCDay()]} ${+m[3]} ${MONTHS[+m[2] - 1]}`;
  return m[4] ? `${day}, ${m[4]}:${m[5]}` : day;
}

/** A stored UTC time as the organizer's calendar day: an evening call is not tomorrow's. */
function localDay(iso) {
  const at = new Date(iso || NaN);
  if (Number.isNaN(at.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.TIMEZONE || 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(at);
}

function defaultSubject(meeting, startIso) {
  const date = whenLabel(startIso || localDay(meeting?.start_time || meeting?.created_at)).replace(/^\w+ /, '').replace(/,.*$/, '');
  const title = String(meeting?.title || 'our meeting').trim();
  return `Follow-up: ${title}${date ? ` (${date})` : ''}`;
}

function nameList(recipients) {
  const names = asList(recipients).map((r) => firstName(r.name) || r.email.split('@')[0]);
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length > 4) return 'all';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function defaultOpening(recipients) {
  const who = nameList(recipients);
  return `Hi ${who || 'all'}, thanks for the time today. Here is what we agreed and who is on what.`;
}

/** What goes in the email, from the minutes. Pure. */
function parts(meeting, actionItems) {
  return {
    summary: String(meeting?.summary || '').trim(),
    decisions: asList(meeting?.decisions).map(decisionText).filter(Boolean).slice(0, 12),
    items: asList(actionItems)
      .filter((i) => !DONE.has(String(i.status || '').toLowerCase()))
      .map((i) => ({
        title: String(i.task_description || i.title || '').trim(),
        owner: i.assigned_to_name || null,
        due: i.due_date ? whenLabel(String(i.due_date).slice(0, 10)) : null,
      }))
      .filter((i) => i.title)
      .slice(0, 20),
  };
}

const clip = (v, n) => String(v ?? '').trim().slice(0, n);

/** An edited letter body, cleaned. Returns null for anything that is not an object. */
function cleanBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  return {
    summary: clip(body.summary, 4000),
    decisions: asList(body.decisions).map((d) => clip(d, 600)).filter(Boolean).slice(0, MAX_DECISIONS),
    items: asList(body.items)
      .map((i) => ({ title: clip(i?.title, 400), owner: clip(i?.owner, 120) || null, due: clip(i?.due, 40) || null }))
      .filter((i) => i.title)
      .slice(0, MAX_ITEMS),
  };
}

/** The next meeting line as typed: null clears it. */
function cleanNext(next, previous) {
  if (!next || typeof next !== 'object') return null;
  const title = clip(next.title, 200);
  if (!title) return null;
  const when = clip(next.when, 80) || null;
  // Keep the calendar start only while the typed time still matches it.
  const start = previous && previous.when === when ? previous.start || null : null;
  return { title, start, when };
}

/** What the letter says: the edited body when there is one, else the minutes. Pure. */
function content(row, p) {
  const b = cleanBody(row?.body);
  return b ? { ...p, ...b } : p;
}

/** The sent version, as it went out, for history. */
function snapshot(row, p) {
  return {
    sent_at: row.sent_at || null,
    sent_to: row.sent_to || row.recipients || [],
    subject: row.subject || null,
    opening: row.opening || null,
    signoff: row.signoff || null,
    include: row.include || null,
    next_meeting: row.next_meeting || null,
    body: cleanBody(row.body) || cleanBody(p) || null,
    provider_id: row.provider_id || null,
  };
}

/**
 * The email itself. Every value is escaped; the text part mirrors the HTML.
 * @returns {{ subject: string, html: string, text: string }}
 */
function render(row, minutes, ownerName) {
  const e = mailer.escapeHtml;
  const p = content(row, minutes);
  const inc = { ...DEFAULT_INCLUDE, ...(row.include || {}) };
  const opening = String(row.opening || '').trim();
  const signoff = String(row.signoff || '').trim() || `Thanks,\n${firstName(ownerName) || ''}`.trim();
  const next = row.next_meeting && row.next_meeting.title ? row.next_meeting : null;
  const H = 'font:600 11px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#7D7D77;margin:22px 0 6px;padding-bottom:6px;border-bottom:1px solid #E2E1DB';
  const html = [];
  const text = [];
  html.push(`<div style="font:15px/1.6 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#161615;max-width:600px">`);
  if (opening) { html.push(`<p style="margin:0 0 12px">${e(opening).replace(/\n/g, '<br>')}</p>`); text.push(opening, ''); }
  if (inc.summary && p.summary) {
    html.push(`<div style="${H}">Summary</div><p style="margin:0">${e(p.summary)}</p>`);
    text.push('SUMMARY', p.summary, '');
  }
  if (inc.decisions && p.decisions.length) {
    html.push(`<div style="${H}">Decided</div>`);
    html.push(p.decisions.map((d) => `<div style="padding:6px 0 6px 12px;border-left:3px solid #E0004D;margin:6px 0">${e(d)}</div>`).join(''));
    text.push('DECIDED', ...p.decisions.map((d) => `- ${d}`), '');
  }
  if (inc.items && p.items.length) {
    html.push(`<div style="${H}">Who is on what</div><table role="presentation" style="border-collapse:collapse;width:100%">`);
    html.push(p.items.map((i) => `<tr><td style="padding:6px 12px 6px 0;border-bottom:1px solid #EEEDE8">${e(i.title)}</td><td style="padding:6px 12px 6px 0;border-bottom:1px solid #EEEDE8;color:#4A4A46;white-space:nowrap">${e(i.owner || '')}</td><td style="padding:6px 0;border-bottom:1px solid #EEEDE8;text-align:right;white-space:nowrap;font-family:Menlo,Consolas,monospace;font-size:13px">${e(i.due || '')}</td></tr>`).join(''));
    html.push('</table>');
    text.push('WHO IS ON WHAT', ...p.items.map((i) => `- ${i.title}${i.owner ? ` (${i.owner}` : ''}${i.owner && i.due ? `, ${i.due})` : i.owner ? ')' : i.due ? ` (${i.due})` : ''}`), '');
  }
  if (inc.next && next) {
    const line = `${next.title}${next.when ? ` · ${next.when}` : ''}`;
    html.push(`<div style="${H}">Next</div><p style="margin:0">${e(line)}</p>`);
    text.push('NEXT', line, '');
  }
  html.push(`<p style="margin:22px 0 0">${e(signoff).replace(/\n/g, '<br>')}</p>`);
  html.push(`<p style="margin:28px 0 0;font-size:12px;color:#A9A9A2">Sent with Entomate. Reply to this email to reach ${e(ownerName || 'the sender')}.</p></div>`);
  text.push(signoff, '', `Sent with Entomate. Reply to this email to reach ${ownerName || 'the sender'}.`);
  return { subject: String(row.subject || '').trim() || 'Follow-up', html: html.join(''), text: text.join('\n') };
}

/**
 * The calendar event behind a meeting: the event id in `key`, else the one the
 * recording began during (from 10 minutes early to its end), closest start
 * first. Never a merely nearby event: its guests would get someone else's minutes.
 */
function pickEvent(events, meeting, key) {
  const list = asList(events).filter((ev) => ev?.start?.dateTime && ev.status !== 'cancelled');
  const id = key ? String(key).split('@')[0] : null;
  if (id) {
    const hit = list.find((ev) => ev.id === id);
    if (hit) return hit;
  }
  const at = new Date(meeting?.start_time || meeting?.created_at || 0).getTime();
  let best = null;
  let bestGap = Infinity;
  for (const ev of list) {
    const start = new Date(ev.start.dateTime).getTime();
    const end = ev.end?.dateTime ? new Date(ev.end.dateTime).getTime() : start + NO_END_MS;
    if (at < start - EARLY_START_MS || at >= end) continue;
    const gap = Math.abs(start - at);
    if (gap < bestGap) { best = ev; bestGap = gap; }
  }
  return best;
}

/** The next event after `after` that shares an invitee email or the same title. */
function pickNext(events, emails, title, after) {
  const want = new Set(asList(emails).map((x) => String(x).toLowerCase()));
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const t = norm(title);
  return asList(events)
    .filter((ev) => ev?.start?.dateTime && ev.status !== 'cancelled' && new Date(ev.start.dateTime) > after)
    .sort((a, b) => new Date(a.start.dateTime) - new Date(b.start.dateTime))
    .find((ev) => (t && norm(ev.summary) === t) || asList(ev.attendees).some((a) => !a.self && want.has(String(a.email || '').toLowerCase()))) || null;
}

/** Should the job send this one on its own? Pure. */
function shouldAutoSend({ autoSend, recipients, p, meeting, now = new Date() }) {
  if (!autoSend || !asList(recipients).length) return false;
  if (!p.decisions.length && !p.items.length) return false;
  // Part of the call was never heard: a person reads the letter before anyone else does.
  if (asList(meeting?.recording_job?.missedAudio).reduce((sum, part) => sum + (Number(part?.lostMs) || 0), 0) >= MISSED_REVIEW_MS) return false;
  return now.getTime() - meetingEnd(meeting).getTime() < FRESH_MS;
}

// ── Data ──

async function identity(userId) {
  if (!userId) return { email: null, name: null };
  try {
    const { data } = await db().auth.admin.getUserById(userId);
    const u = data?.user;
    const meta = u?.user_metadata || {};
    const name = meta.full_name || meta.name || [meta.first_name, meta.last_name].filter(Boolean).join(' ') || (u?.email ? u.email.split('@')[0] : null);
    return { email: u?.email || null, name: name || null };
  } catch {
    return { email: null, name: null };
  }
}

async function ownerSettings(userId) {
  if (!userId) return { autoSend: false, calendar: null };
  const { data } = await db().from('user_settings').select('calendar_json, follow_up_auto_send').eq('user_id', userId).maybeSingle();
  return { autoSend: data ? data.follow_up_auto_send !== false : true, calendar: data?.calendar_json || null };
}

/** Invitees and the next meeting from the owner's calendar. Never throws. */
async function fromCalendar(meeting, ownerId, calendarJson, botKey) {
  const tokens = calendarJson?.tokens;
  const none = { invitees: [], next: null, startIso: null, seriesId: null, eventKey: null };
  if (!tokens) return none;
  try {
    const service = require('./calendarService');
    service.initialize();
    if (!service.isConfigured()) return none;
    const autoJoin = require('./calendarAutoJoin');
    const live = { ...tokens, _onRefresh: (t) => autoJoin.persistTokens(ownerId, t, tokens) };
    const at = new Date(meeting.start_time || meeting.created_at);
    const around = await service.getEvents(live, {
      timeMin: new Date(at.getTime() - 3 * 60 * 60 * 1000).toISOString(),
      timeMax: new Date(at.getTime() + 3 * 60 * 60 * 1000).toISOString(),
      maxResults: 50,
    });
    const ev = pickEvent(around, meeting, botKey);
    const invitees = asList(ev?.attendees)
      .filter((a) => !a.self && !a.resource && a.email && a.responseStatus !== 'declined')
      .map((a) => ({ name: a.displayName || null, email: a.email, source: 'invite' }));
    const ahead = await service.getEvents(live, {
      timeMin: new Date(Math.max(Date.now(), meetingEnd(meeting).getTime())).toISOString(),
      timeMax: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      maxResults: 100,
    });
    const nx = pickNext(ahead, invitees.map((i) => i.email), ev?.summary || meeting.title, meetingEnd(meeting));
    const next = nx ? { title: nx.summary || 'Next meeting', start: nx.start.dateTime, when: whenLabel(nx.start.dateTime) } : null;
    return {
      invitees,
      next,
      startIso: ev?.start?.dateTime || null,
      seriesId: ev?.recurringEventId || null,
      eventKey: ev ? `${ev.id}@${new Date(ev.start.dateTime).toISOString()}` : null,
    };
  } catch (err) {
    log.warn('[FollowUp] calendar lookup failed', { meetingId: meeting.id, error: err.message });
    return none;
  }
}

async function loadMeeting(meetingId) {
  const { data: meeting, error } = await db()
    .from('meetings')
    .select('id, org_id, title, summary, decisions, meeting_held, attendees, start_time, end_time, duration_minutes, created_at, created_by, recording_job')
    .eq('id', meetingId)
    .maybeSingle();
  if (error) throw error;
  if (!meeting) return null;
  const { data: items } = await db()
    .from('action_items')
    .select('id, task_description, assigned_to_name, assigned_to_email, due_date, status')
    .eq('meeting_id', meetingId)
    .eq('org_id', meeting.org_id);
  return { meeting, items: items || [] };
}

function ownerOf(meeting, fallbackUserId) {
  const id = meeting.user_id || meeting.created_by || fallbackUserId || null;
  return id && /^[0-9a-f-]{36}$/i.test(String(id)) ? String(id) : (fallbackUserId || null);
}

/** One or two plain sentences from the summary; the template line when AI is off or slow. */
async function writeOpening(meeting, recipients, p) {
  const fallback = defaultOpening(recipients);
  try {
    const gemini = require('../config/gemini');
    if (!gemini.isConfigured() || !p.summary) return fallback;
    const prompt = [
      'Write the opening of a follow-up email sent right after a meeting.',
      `Greet: ${nameList(recipients) || 'all'}. Then one sentence on what the meeting settled.`,
      'Rules: at most 2 sentences and 45 words. Plain, warm, no exclamation marks, no promises, no subject line, no sign-off.',
      'Do not list the decisions or tasks; they follow below the opening.',
      `Meeting: ${meeting.title || 'Untitled'}`,
      `Summary: ${p.summary.slice(0, 1500)}`,
    ].join('\n');
    const out = await Promise.race([
      gemini.chat(prompt, { temperature: 0.4 }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
    ]);
    const line = String(out || '').replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
    return line && line.length <= 400 ? line : fallback;
  } catch (err) {
    log.info('[FollowUp] opening fell back to the template', { meetingId: meeting.id, error: err.message });
    return fallback;
  }
}

/** Bot-run invitees and opt-outs for this meeting. */
async function fromBot(meetingId) {
  const { data: sessions } = await db().from('bot_sessions').select('id, calendar_event_key, live_state').eq('meeting_id', meetingId);
  const ids = asList(sessions).map((s) => s.id);
  if (!ids.length) return { invitees: [], optedOut: [], key: null, participants: [] };
  // Names Recall saw in the call (any run of this meeting); empty when unknown.
  const participants = [...new Set(asList(sessions).flatMap((s) => asList(s.live_state?.participants)).filter((n) => typeof n === 'string'))];
  const { data: rows } = await db().from('bot_session_attendees').select('email, opted_out_at').in('session_id', ids);
  const list = asList(rows);
  return {
    invitees: list.filter((r) => !r.opted_out_at).map((r) => ({ name: null, email: r.email, source: 'invite' })),
    optedOut: list.filter((r) => r.opted_out_at).map((r) => r.email),
    key: asList(sessions).find((s) => s.calendar_event_key)?.calendar_event_key || null,
    participants,
  };
}

/**
 * Is anyone on the list there only because a task was assigned to their email?
 * The AI can mishear or guess that address, so unless it belongs to the
 * workspace a person must read the draft before it goes out.
 */
async function hasUnconfirmedAddress(orgId, recipients) {
  const guessed = recipients.filter((r) => r.source === 'owner').map((r) => r.email.toLowerCase());
  if (!guessed.length) return false;
  const { data, error } = await db().from('org_members').select('user_email').eq('org_id', orgId);
  if (error) return true;
  const members = new Set(asList(data).map((m) => String(m.user_email || '').toLowerCase()).filter(Boolean));
  return guessed.some((e) => !members.has(e));
}

/**
 * The follow-up for a meeting, drafted on first ask.
 * @param {string} meetingId
 * @param {{ userId?: string|null, now?: Date }} [opts] userId: the person asking (owner when the meeting has none)
 */
async function getOrCreate(meetingId, { userId = null, now = new Date() } = {}) {
  const loaded = await loadMeeting(meetingId);
  if (!loaded) return null;
  const { meeting, items } = loaded;
  const { data: existing } = await db().from('follow_ups').select('*').eq('meeting_id', meetingId).maybeSingle();
  const p = parts(meeting, items);
  if (existing) return { row: existing, meeting, parts: p };
  // Nothing to say until the minutes land; drafting now would freeze an empty letter.
  if (!p.summary && !p.decisions.length && !p.items.length) return { row: null, meeting, parts: p };
  // Only background talk was recorded: there is nothing to follow up on (services/meetingHeld.js).
  if (meeting.meeting_held === false) return { row: null, meeting, parts: p };

  const ownerId = ownerOf(meeting, userId);
  const [me, settings, bot] = await Promise.all([identity(ownerId), ownerSettings(ownerId), fromBot(meetingId)]);
  const cal = await fromCalendar(meeting, ownerId, settings.calendar, bot.key);
  const pref = prefs.prefFor(prefs.normalizePrefs(settings.calendar?.follow_up_prefs, now), {
    keys: [bot.key, cal.eventKey],
    seriesId: cal.seriesId,
  });
  const owners = items.filter((i) => i.assigned_to_email).map((i) => ({ name: i.assigned_to_name, email: i.assigned_to_email, source: 'owner' }));
  // A chosen list is exactly who gets it; otherwise the invite, the bot run and task owners.
  const pool = pref && Array.isArray(pref.recipients)
    ? prefs.recipientsFor(pref, [])
    : [...cal.invitees, ...bot.invitees, ...owners];
  // Invitees we can recognise who never joined the call are left out (shown so they can be added back).
  const { keep, leftOut } = splitByAttendance(cleanRecipients(pool, [me.email, ...bot.optedOut]), bot.participants);
  const recipients = keep;
  const autoSendOk = shouldAutoSend({ autoSend: pref ? pref.mode === 'auto' : settings.autoSend, recipients, p, meeting, now })
    && !(await hasUnconfirmedAddress(meeting.org_id, recipients));
  const status = prefs.startStatus({ pref, fromCalendar: Boolean(bot.key || cal.eventKey), autoSendOk });
  const row = {
    org_id: meeting.org_id,
    meeting_id: meeting.id,
    owner_id: ownerId,
    status,
    recipients,
    left_out: leftOut,
    subject: defaultSubject(meeting, cal.startIso),
    opening: await writeOpening(meeting, recipients, p),
    signoff: `Thanks,\n${firstName(me.name) || ''}`.trim(),
    include: { ...DEFAULT_INCLUDE, next: Boolean(cal.next) },
    next_meeting: cal.next,
    send_at: status === 'scheduled' ? sendAtFor(meeting, now).toISOString() : null,
  };
  const { data: created, error } = await db().from('follow_ups').insert(row).select('*').single();
  if (error) {
    // Two callers raced: the other insert won, so read it.
    if (/duplicate key|follow_ups_meeting_id_key/i.test(error.message)) {
      const { data: again } = await db().from('follow_ups').select('*').eq('meeting_id', meetingId).single();
      return { row: again, meeting, parts: p };
    }
    throw error;
  }
  log.info('[FollowUp] drafted', { meetingId, status: created.status, recipients: recipients.length });
  return { row: created, meeting, parts: p };
}

/**
 * Save edits. Editing a scheduled follow-up holds it for Send now (the job
 * only sends rows still 'scheduled'). Editing a sent one starts a corrected
 * version: the sent version moves to history, untouched, and the new one waits
 * for Send corrected version.
 * @param {object} patch recipients, subject, opening, signoff, include, body, nextMeeting
 * @param {{ now?: Date, minutes?: object }} [opts] minutes: parts() of the meeting, to freeze history
 */
async function update(meetingId, patch, { now = new Date(), minutes = null } = {}) {
  const { data: row } = await db().from('follow_ups').select('*').eq('meeting_id', meetingId).maybeSingle();
  if (!row) return { error: 'not_found' };
  if (!EDITABLE.has(row.status)) return { error: 'locked', status: row.status };
  // A changed letter is a new email: it must not reuse the last send's key.
  const next = { edited_at: now.toISOString(), send_key: null, send_attempts: 0 };
  if (patch.recipients !== undefined) {
    next.recipients = cleanRecipients(patch.recipients.map((r) => ({ ...r, source: r.source || 'added' })));
    // Someone added back is no longer "left out".
    const added = new Set(next.recipients.map((r) => r.email.toLowerCase()));
    next.left_out = asList(row.left_out).filter((r) => !added.has(String(r?.email || '').toLowerCase()));
  }
  if (typeof patch.subject === 'string') next.subject = patch.subject.trim().slice(0, 200);
  if (typeof patch.opening === 'string') next.opening = patch.opening.trim().slice(0, 2000);
  if (typeof patch.signoff === 'string') next.signoff = patch.signoff.trim().slice(0, 300);
  if (patch.include && typeof patch.include === 'object') {
    next.include = { ...DEFAULT_INCLUDE, ...(row.include || {}) };
    for (const k of Object.keys(DEFAULT_INCLUDE)) if (typeof patch.include[k] === 'boolean') next.include[k] = patch.include[k];
  }
  if (patch.body !== undefined) next.body = patch.body === null ? null : cleanBody(patch.body);
  if (patch.nextMeeting !== undefined) next.next_meeting = cleanNext(patch.nextMeeting, row.next_meeting);
  if (row.status === 'scheduled') { next.status = 'draft'; next.send_at = null; }
  if (row.status === 'sent') {
    // A correction: keep what went out, word for word, and start a new draft from it.
    next.history = [...asList(row.history), snapshot(row, minutes || {})];
    next.status = 'draft';
    next.send_at = null;
    if (next.body === undefined && !row.body && minutes) next.body = cleanBody(minutes);
    const subject = next.subject ?? row.subject ?? '';
    if (!subject.startsWith(CORRECTED)) next.subject = `${CORRECTED}${subject}`.slice(0, 200);
  }
  // Only write over the row we read, so a send that started meanwhile wins.
  const { data, error } = await db().from('follow_ups').update(next).eq('id', row.id).eq('status', row.status).select('*').maybeSingle();
  if (error) throw error;
  if (!data) return { error: 'locked', status: 'sending' };
  return { row: data };
}

/** Throw away an unsent correction: the last sent version comes back as it was. */
async function discardCorrection(meetingId) {
  const { data: row } = await db().from('follow_ups').select('*').eq('meeting_id', meetingId).maybeSingle();
  if (!row) return { error: 'not_found' };
  const history = asList(row.history);
  if (!history.length || !['draft', 'stopped', 'failed'].includes(row.status)) return { error: 'nothing' };
  const last = history[history.length - 1];
  const back = {
    status: 'sent',
    sent_at: last.sent_at,
    sent_to: last.sent_to,
    recipients: last.sent_to || row.recipients,
    subject: last.subject,
    opening: last.opening,
    signoff: last.signoff,
    include: last.include || row.include,
    next_meeting: last.next_meeting,
    body: last.body,
    provider_id: last.provider_id,
    history: history.slice(0, -1),
    send_at: null,
    error: null,
  };
  const { data, error } = await db().from('follow_ups').update(back).eq('id', row.id).eq('status', row.status).select('*').maybeSingle();
  if (error) throw error;
  if (!data) return { error: 'nothing' };
  return { row: data };
}

async function stop(meetingId) {
  const { data, error } = await db()
    .from('follow_ups')
    .update({ status: 'stopped', send_at: null })
    .eq('meeting_id', meetingId)
    .in('status', ['scheduled', 'draft', 'failed'])
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Send it now. Claims the row first (status -> sending) so the job and a
 * person pressing Send cannot both send it.
 * @returns {Promise<{ row?: object, error?: string, status?: number }>}
 */
async function send(meetingId, { now = new Date(), dueOnly = false } = {}) {
  // The job claims only a row that is still scheduled and due: an edit made
  // after the job read the queue holds it (status -> draft) and wins.
  let claim = db()
    .from('follow_ups')
    .update({ status: 'sending', error: null, sending_at: now.toISOString() })
    .eq('meeting_id', meetingId);
  claim = dueOnly
    ? claim.eq('status', 'scheduled').lte('send_at', now.toISOString())
    : claim.in('status', ['draft', 'scheduled', 'stopped', 'failed']);
  const { data: claimed, error: claimError } = await claim.select('*').maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) return { error: dueOnly ? 'Held or already sent.' : 'Already sent or being sent.', status: 409 };

  // One key per letter, reused by every retry, so a try that did go out is never sent twice.
  const sendKey = claimed.send_key || randomUUID();
  const attempts = (Number(claimed.send_attempts) || 0) + 1;
  const { error: keyError } = await db().from('follow_ups').update({ send_key: sendKey, send_attempts: attempts }).eq('id', claimed.id);

  const fail = async (message, status = 502) => {
    // The job tries a temporary failure again; a person pressing Send sees it at once.
    if (dueOnly && status >= 500 && attempts < MAX_SEND_ATTEMPTS) {
      await db().from('follow_ups')
        .update({ status: 'scheduled', send_at: new Date(now.getTime() + RETRY_MS).toISOString(), error: null })
        .eq('id', claimed.id);
      return { error: message, status, retrying: true };
    }
    await db().from('follow_ups').update({ status: 'failed', error: message.slice(0, 500), send_attempts: 0 }).eq('id', claimed.id);
    if (dueOnly) tellOwner(claimed);
    return { error: message, status };
  };

  if (keyError) return fail('The email could not be sent. Try again in a minute.');
  // Someone may have opted out after this was drafted. A person typed in by hand stays.
  const optedOut = new Set((await fromBot(meetingId)).optedOut.map((e) => String(e).toLowerCase()));
  const recipients = cleanRecipients(claimed.recipients)
    .filter((r) => r.source === 'added' || !optedOut.has(r.email.toLowerCase()));
  if (!recipients.length) return fail('Add at least one person to send it to.', 422);
  if (!mailer.isConfigured()) return fail('Email is not set up on the server.', 422);
  const loaded = await loadMeeting(meetingId);
  if (!loaded) return fail('The meeting is gone.', 404);
  // The minutes were rewritten after this was scheduled and no meeting took place: a person decides.
  if (dueOnly && loaded.meeting.meeting_held === false) {
    await db().from('follow_ups').update({ status: 'draft', send_at: null }).eq('id', claimed.id);
    return { error: 'No meeting took place.', status: 409 };
  }
  const me = await identity(claimed.owner_id);
  const minutes = parts(loaded.meeting, loaded.items);
  const msg = render(claimed, minutes, me.name);
  let res;
  try {
    res = await mailer.send({ to: recipients.map((r) => r.email), replyTo: me.email, idempotencyKey: sendKey, ...msg });
  } catch (err) {
    log.warn('[FollowUp] send failed', { meetingId, error: err.message });
    const sandbox = /resend\.dev|only send testing emails|verify a domain/i.test(err.message);
    // 422 for the sandbox: a retry cannot fix it, so the browser should not retry.
    return sandbox
      ? fail('Email can only reach your own address until a sending domain is verified in Resend.', 422)
      : fail('The email could not be sent. Try again in a minute.');
  }
  if (res.skipped) return fail('Email is not set up on the server.', 422);
  if (claimed.include?.copy !== false && me.email) {
    await mailer.send({ to: me.email, idempotencyKey: `${sendKey}:copy`, ...msg, subject: `Copy: ${msg.subject}` })
      .catch((err) => log.warn('[FollowUp] copy failed', { meetingId, error: err.message }));
  }
  log.info('[FollowUp] sent', { meetingId, to: recipients.length });
  const sent = {
    status: 'sent', sent_at: now.toISOString(), sent_to: recipients, provider_id: res.id || null, error: null, send_at: null,
    send_key: null, send_attempts: 0,
    // body is frozen to what went out, so later edits to the minutes do not rewrite it.
    body: content(claimed, minutes),
  };
  for (let i = 0; i < 3; i += 1) {
    const { data, error } = await db().from('follow_ups').update(sent).eq('id', claimed.id).select('*').single();
    if (!error) return { row: data };
    log.warn('[FollowUp] sent, but not saved as sent', { meetingId, error: error.message });
  }
  // It went out. rescueStuckSends finishes the record; the same key stops a second email.
  return { row: { ...claimed, ...sent } };
}

/** The job gave up on a follow-up: say so on the owner's devices. Never throws. */
function tellOwner(row) {
  if (!row.owner_id) return;
  Promise.resolve(require('./botPush').notifyUser(row.owner_id, {
    title: 'Follow-up not sent',
    body: `"${row.subject || 'Your follow-up'}" could not be sent. Open it to try again.`,
    url: `/meetings/${row.meeting_id}?tab=followup`,
  })).catch((err) => log.warn('[FollowUp] owner not told', { error: err.message }));
}

/**
 * Rows left on 'sending' because the server stopped midway go back in the queue.
 * Only Resend can promise the same letter is not sent twice, so without it the
 * row is marked failed for a person to check.
 */
async function rescueStuckSends(now) {
  const { data, error } = await db().from('follow_ups')
    .select('id, meeting_id, owner_id, subject, send_key')
    .eq('status', 'sending')
    .lte('sending_at', new Date(now.getTime() - STUCK_SENDING_MS).toISOString())
    .limit(20);
  if (error) throw error;
  for (const row of asList(data)) {
    const safe = Boolean(process.env.RESEND_API_KEY) || !row.send_key;
    await db().from('follow_ups')
      .update(safe
        ? { status: 'scheduled', send_at: now.toISOString() }
        : { status: 'failed', error: 'Sending was interrupted. Check whether it arrived before you send it again.' })
      .eq('id', row.id).eq('status', 'sending');
    if (!safe) tellOwner(row);
  }
}

async function setAutoSend(userId, enabled) {
  const { error } = await db()
    .from('user_settings')
    .upsert({ user_id: userId, follow_up_auto_send: Boolean(enabled) }, { onConflict: 'user_id' });
  if (error) throw error;
  return Boolean(enabled);
}

/** The person it is sent for, or a workspace owner/admin, may send or stop it. */
async function canSend(userId, row, orgId) {
  if (!userId || !row) return false;
  if (row?.owner_id && row.owner_id === userId) return true;
  const { data } = await db().from('org_members').select('role').eq('org_id', orgId).eq('user_id', userId).maybeSingle();
  return ['owner', 'admin'].includes(data?.role);
}

async function autoSendFor(userId) {
  return (await ownerSettings(userId)).autoSend;
}

/**
 * The job: draft follow-ups for meetings whose minutes landed in the last six
 * hours, then send the ones that are due. Idempotent.
 */
async function runFollowUps(now = new Date()) {
  if (!db()) return { skipped: 'no_database' };
  const out = { drafted: 0, sent: 0, failed: 0 };
  const since = new Date(now.getTime() - FRESH_MS).toISOString();
  const { data: recent, error } = await db()
    .from('meetings')
    .select('id, summary, meeting_held')
    .gte('created_at', since)
    .not('summary', 'is', null)
    .limit(50);
  if (error) throw error;
  const ids = asList(recent).filter((m) => String(m.summary || '').trim() && m.meeting_held !== false).map((m) => m.id);
  if (ids.length) {
    const { data: have } = await db().from('follow_ups').select('meeting_id').in('meeting_id', ids);
    const done = new Set(asList(have).map((r) => r.meeting_id));
    for (const id of ids.filter((x) => !done.has(x))) {
      try { if (await getOrCreate(id, { now })) out.drafted += 1; } catch (err) { log.warn('[FollowUp] draft failed', { meetingId: id, error: err.message }); }
    }
  }
  await rescueStuckSends(now).catch((err) => log.warn('[FollowUp] stuck sends not checked', { error: err.message }));
  const { data: due } = await db()
    .from('follow_ups')
    .select('meeting_id')
    .eq('status', 'scheduled')
    .lte('send_at', now.toISOString())
    .limit(20);
  for (const r of asList(due)) {
    const res = await send(r.meeting_id, { now, dueOnly: true }).catch((err) => ({ error: err.message }));
    if (res.row) out.sent += 1; else if (res.status !== 409) out.failed += 1;
  }
  return out;
}

let timer = null;
let running = false;
function initialize(intervalMs = 5 * 60 * 1000) {
  if (timer || process.env.NODE_ENV === 'test') return;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    runFollowUps().catch((err) => log.warn('[FollowUp] run failed', { error: err.message })).finally(() => { running = false; });
  }, intervalMs);
  if (timer.unref) timer.unref();
}

module.exports = {
  HOLD_MS,
  DEFAULT_INCLUDE,
  cleanRecipients,
  meetingEnd,
  sendAtFor,
  whenLabel,
  defaultSubject,
  defaultOpening,
  parts,
  cleanBody,
  cleanNext,
  content,
  render,
  pickEvent,
  pickNext,
  shouldAutoSend,
  getOrCreate,
  update,
  discardCorrection,
  stop,
  send,
  setAutoSend,
  autoSendFor,
  canSend,
  runFollowUps,
  initialize,
};
