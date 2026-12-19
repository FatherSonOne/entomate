/**
 * Who on the invite was actually in the call (2026-12-18).
 *
 * The bot's participant list (bot_sessions.live_state.participants, from
 * Recall at bot.done) has display names only. An invitee is matched by their
 * calendar name, or by a name-like email (phyllis@…, j.smith@…). Someone we
 * can recognise but who is not in the list is left out of the follow-up and
 * shown under "Left out" so the user can add them back. Someone we cannot
 * recognise (info@…, a company inbox) is kept: never guess them away.
 */

'use strict';

const GENERIC = new Set([
  'info', 'admin', 'hello', 'hi', 'team', 'office', 'contact', 'support', 'sales', 'help', 'mail',
  'noreply', 'no', 'reply', 'billing', 'accounts', 'hr', 'jobs', 'careers', 'marketing', 'events',
  'meet', 'meeting', 'meetings', 'calendar', 'booking', 'bookings', 'reception', 'frontdesk', 'ops',
]);

const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .split(/[^a-z]+/).filter((w) => w.length >= 2);

/**
 * How to recognise an invitee: name words, and the email's local part when it
 * is one run of letters (jsmith) for a contains-match.
 * @returns {{ tokens: string[], compact: string|null }}
 */
function identify(invitee) {
  const fromName = words(invitee?.name).filter((w) => w.length >= 3);
  const local = String(invitee?.email || '').split('@')[0].toLowerCase();
  const parts = local.split(/[^a-z]+/).filter(Boolean);
  if (parts.some((p) => GENERIC.has(p))) return { tokens: fromName, compact: null };
  const fromEmail = parts.filter((p) => p.length >= 3 && p.length <= 12);
  const compact = /^[a-z]{4,20}$/.test(local) ? local : null;
  // One long run with no name-like part (golddiggerconsulting) can't be recognised.
  const tokens = [...new Set([...fromName, ...fromEmail])];
  return { tokens, compact: tokens.length ? compact : null };
}

/** 'joined' | 'absent' | 'unknown' for one invitee against the names in the call. */
function attendance(invitee, participantNames) {
  const { tokens, compact } = identify(invitee);
  if (!tokens.length) return 'unknown';
  const inCall = new Set();
  for (const n of participantNames || []) for (const w of words(n)) inCall.add(w);
  if (tokens.some((t) => inCall.has(t))) return 'joined';
  if (compact && [...inCall].some((w) => w.length >= 4 && compact.includes(w))) return 'joined';
  return 'absent';
}

/**
 * Split recipients into who gets it and who is left out for not joining.
 * With no participant list, nobody is left out.
 * @returns {{ keep: object[], leftOut: object[] }}
 */
function splitByAttendance(recipients, participantNames) {
  const list = Array.isArray(recipients) ? recipients : [];
  if (!Array.isArray(participantNames) || participantNames.length === 0) return { keep: list, leftOut: [] };
  const keep = [];
  const leftOut = [];
  for (const r of list) {
    if (attendance(r, participantNames) === 'absent') leftOut.push({ name: r.name || null, email: r.email, reason: 'not_in_call' });
    else keep.push(r);
  }
  return { keep, leftOut };
}

module.exports = { identify, attendance, splitByAttendance };
