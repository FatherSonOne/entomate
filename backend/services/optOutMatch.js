/**
 * Which people in a call are the invitees who opted out.
 *
 * Opt-outs are saved by email, but Recall usually sends display names only. So:
 *   1. an email Recall did send wins;
 *   2. otherwise the organizer's answer, when they were asked;
 *   3. otherwise a clear match between the email and one name in the call
 *      (jane.doe@… or jdoe@… and "Jane Doe"; jane@… when only one Jane is there).
 * Anything less certain is returned as unmatched. Callers must then hold the
 * transcript and ask: guessing would keep the words of someone who said no, or
 * delete the words of someone who did not.
 */

'use strict';

const lower = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');
const nameWords = (s) => lower(s).normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}]+/u).filter(Boolean);

/** Role inboxes say nothing about who is speaking. */
const ROLE_INBOX = /^(info|admin|hello|hi|team|office|contact|support|sales|help|mail|noreply|billing|accounts|hr|jobs|careers|marketing|events|meetings?|calendar|bookings?|reception|frontdesk|ops)$/;

/** 'strong' (the whole name), 'weak' (one shared name) or null. */
function nameMatch(email, name) {
  const words = nameWords(name);
  if (!words.length) return null;
  const local = lower(email).split('@')[0];
  const parts = local.split(/[^\p{L}]+/u).filter(Boolean);
  if (!parts.length || parts.some((p) => ROLE_INBOX.test(p))) return null;
  if (parts.length >= 2) {
    const all = parts.every((p) => words.some((w) => (p.length === 1 ? w[0] === p : w === p)));
    if (all && parts.some((p) => p.length >= 3)) return 'strong';
    return parts.some((p) => p.length >= 3 && words.includes(p)) ? 'weak' : null;
  }
  const [run] = parts;
  if (words.length >= 2) {
    const first = words[0];
    const last = words[words.length - 1];
    if ([first + last, last + first, first[0] + last, first + last[0], last + first[0]].includes(run)) return 'strong';
  }
  return run.length >= 3 && words.includes(run) ? 'single' : null;
}

/**
 * @param {Iterable<string>} emails  invitees who opted out
 * @param {{ id?: unknown, name?: string|null, email?: string|null }[]} participants  people in the call
 * @param {Record<string, string[]>} [choices]  the organizer's answers: email -> names in the call ([] = not there)
 * @returns {{ isOptedOut: (p: object) => boolean, matched: string[], unmatched: string[] }}
 */
function matchOptOuts(emails, participants, choices = {}) {
  const people = (participants || []).filter(Boolean);
  const out = new Set([...emails].map(lower).filter(Boolean));
  const ids = new Set();
  const names = new Set();
  const matched = [];
  const unmatched = [];
  const take = (p) => {
    if (p.id !== undefined && p.id !== null) ids.add(p.id);
    else names.add(lower(p.name));
  };
  const everyoneHasEmail = people.length > 0 && people.every((p) => lower(p.email));
  for (const email of out) {
    const byEmail = people.filter((p) => lower(p.email) === email);
    if (byEmail.length) { byEmail.forEach(take); matched.push(email); continue; }
    if (Array.isArray(choices?.[email])) {
      const chosen = new Set(choices[email].map(lower));
      people.filter((p) => chosen.has(lower(p.name))).forEach(take);
      matched.push(email);
      continue;
    }
    if (everyoneHasEmail || !people.length) { matched.push(email); continue; } // certainly not in the call
    const scored = people.filter((p) => !lower(p.email)).map((p) => ({ p, how: nameMatch(email, p.name) }));
    // One person can appear twice (rejoined with a new id): same name counts once.
    const distinct = (how) => new Set(scored.filter((s) => s.how === how).map((s) => lower(s.p.name)));
    const strong = distinct('strong');
    const single = distinct('single');
    const pick = strong.size === 1 ? strong : strong.size === 0 && single.size === 1 ? single : null;
    if (!pick) { unmatched.push(email); continue; }
    scored.filter((s) => pick.has(lower(s.p.name))).forEach((s) => take(s.p));
    matched.push(email);
  }
  const isOptedOut = (p) => Boolean(p) && (out.has(lower(p.email))
    || (p.id !== undefined && p.id !== null ? ids.has(p.id) : names.has(lower(p.name))));
  return { isOptedOut, matched, unmatched };
}

module.exports = { matchOptOuts, nameMatch };
