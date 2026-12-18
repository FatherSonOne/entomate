/**
 * Follow-up settings chosen before a calendar meeting (2026-12-18).
 *
 * A follow-up went to everyone on a calendar invite, including someone who
 * accepted but never joined, because the only control was one account-wide
 * auto-send switch. Now each calendar meeting the bot joins asks for its
 * follow-up settings in Meetings › Upcoming: send on its own, let me review,
 * or don't send, and who gets it. A choice can cover one meeting or the whole
 * recurring series. A calendar meeting with no choice waits for review: it is
 * never sent on its own.
 *
 * Stored in user_settings.calendar_json.follow_up_prefs:
 *   { [prefKey]: { mode, recipients, savedAt } }
 * prefKey is `series:<recurringEventId>` for a series, else the event key
 * (`<eventId>@<startIso>`, the same key bot_sessions.calendar_event_key holds).
 * recipients: null means "everyone on the invite"; a list means exactly those.
 */

'use strict';

const MODES = ['auto', 'review', 'off'];
const MAX_PREFS = 200;
const MAX_RECIPIENTS = 20;
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const SERIES = 'series:';
const KEEP_PAST_MS = 14 * 24 * 60 * 60 * 1000;

const safeKey = (k) => typeof k === 'string' && k.length >= 3 && k.length <= 1100 &&
  !['__proto__', 'constructor', 'prototype'].includes(k);

function cleanRecipients(list) {
  if (list === null || list === undefined) return null;
  if (!Array.isArray(list)) return null;
  const seen = new Set();
  const out = [];
  for (const r of list) {
    const email = String(r?.email || '').trim();
    const key = email.toLowerCase();
    if (!EMAIL_RE.test(email) || seen.has(key)) continue;
    seen.add(key);
    out.push({ name: String(r?.name || '').trim().slice(0, 120) || null, email });
    if (out.length >= MAX_RECIPIENTS) break;
  }
  return out;
}

function cleanPref(raw) {
  if (!raw || typeof raw !== 'object' || !MODES.includes(raw.mode)) return null;
  return {
    mode: raw.mode,
    recipients: cleanRecipients(raw.recipients),
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : null,
  };
}

/** Start time inside a single-event key, or null for a series key. */
function keyStart(key) {
  if (key.startsWith(SERIES)) return null;
  const t = Date.parse(key.slice(key.lastIndexOf('@') + 1));
  return Number.isFinite(t) ? t : null;
}

/** Valid prefs only; one-off meetings more than two weeks past are dropped. */
function normalizePrefs(raw, now = new Date()) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw)
    .filter(([k]) => safeKey(k))
    .filter(([k]) => { const t = keyStart(k); return t === null || t > now.getTime() - KEEP_PAST_MS; })
    .map(([k, v]) => [k, cleanPref(v)])
    .filter(([, v]) => v)
    .sort((a, b) => String(b[1].savedAt || '').localeCompare(String(a[1].savedAt || '')))
    .slice(0, MAX_PREFS);
  for (const [k, v] of entries) out[k] = v;
  return out;
}

const seriesKey = (seriesId) => (seriesId ? `${SERIES}${seriesId}` : null);

/**
 * The setting for one meeting: its own choice wins over the series choice.
 * @param {object} prefs normalized prefs
 * @param {{ keys?: string[], seriesId?: string|null }} where event keys (own key and shared-copy keys) and the series id
 * @returns {{ mode: string, recipients: object[]|null, series: boolean }|null}
 */
function prefFor(prefs, { keys = [], seriesId = null } = {}) {
  for (const k of keys) {
    if (k && Object.hasOwn(prefs, k)) return { ...prefs[k], series: false };
  }
  const s = seriesKey(seriesId);
  if (s && Object.hasOwn(prefs, s)) return { ...prefs[s], series: true };
  return null;
}

/**
 * Save or clear a choice. Saving for the series clears this meeting's own
 * choice so the series one applies; saving for one meeting leaves the series.
 * @returns {object} the next prefs
 */
function applyPref(prefs, { eventKey, copyKeys = [], seriesId = null, applyToSeries = false, mode, recipients }, now = new Date()) {
  const next = { ...normalizePrefs(prefs, now) };
  const own = [eventKey, ...copyKeys].filter(safeKey);
  const pref = mode ? { mode, recipients: cleanRecipients(recipients), savedAt: now.toISOString() } : null;
  if (applyToSeries && seriesId) {
    for (const k of own) delete next[k];
    if (pref) next[seriesKey(seriesId)] = pref; else delete next[seriesKey(seriesId)];
  } else {
    for (const k of own) { if (pref) next[k] = pref; else delete next[k]; }
  }
  return normalizePrefs(next, now);
}

/**
 * Who gets it: the chosen list when there is one, else the invitees.
 * Opted-out people are removed either way.
 */
function recipientsFor(pref, invitees) {
  if (!pref || !Array.isArray(pref.recipients)) return invitees;
  return pref.recipients.map((r) => ({ name: r.name || null, email: r.email, source: 'invite' }));
}

/**
 * How the drafted follow-up starts.
 * - a choice: auto -> scheduled (when there is something to send), review -> draft, off -> stopped
 * - a calendar meeting with no choice -> draft (it waits; it was never asked)
 * - anything else -> the account switch, as before
 * @returns {'scheduled'|'draft'|'stopped'}
 */
function startStatus({ pref, fromCalendar, autoSendOk }) {
  if (pref) {
    if (pref.mode === 'off') return 'stopped';
    if (pref.mode === 'review') return 'draft';
    return autoSendOk ? 'scheduled' : 'draft';
  }
  if (fromCalendar) return 'draft';
  return autoSendOk ? 'scheduled' : 'draft';
}

/**
 * Is this calendar entry a meeting? Upcoming shows only events with another
 * person on the invite, a video link, or a bot already booked; personal
 * entries (school pickups, bill reminders, solo blocks) stay in Google
 * Calendar only (Frankie, 2026-12-18).
 */
function isMeeting(e) {
  if (!e) return false;
  if (e.botStatus || e.standaloneMeetingId || e.booking) return true;
  if (e.platform || e.meetingLink || (Array.isArray(e.roomLinks) && e.roomLinks.length)) return true;
  return Array.isArray(e.attendees) && e.attendees.some((a) => a && !a.self);
}

module.exports = { isMeeting, MODES, normalizePrefs, prefFor, applyPref, recipientsFor, startStatus, seriesKey, cleanRecipients };
