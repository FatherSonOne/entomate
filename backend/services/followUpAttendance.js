/**
 * Who on the invite was actually in the call (2026-12-18).
 *
 * The bot's participant list (bot_sessions.live_state.participants, from
 * Recall at bot.done) has display names only. An invitee is matched by their
 * calendar name, or by a name-like email (phyllis@…, j.smith@…). Someone we
 * can recognise but who is not in the list is left out of the follow-up and
 * shown under "Left out" so the user can add them back. Someone we cannot
 * recognise (info@…, a company inbox) is kept: never guess them away. Short
 * forms count as the same name (Bob is robert@…), and nobody is left out while
 * a name in the call cannot be read (another alphabet, a phone number).
 */

'use strict';

const GENERIC = new Set([
  'info', 'admin', 'hello', 'hi', 'team', 'office', 'contact', 'support', 'sales', 'help', 'mail',
  'noreply', 'no', 'reply', 'billing', 'accounts', 'hr', 'jobs', 'careers', 'marketing', 'events',
  'meet', 'meeting', 'meetings', 'calendar', 'booking', 'bookings', 'reception', 'frontdesk', 'ops',
]);

const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .split(/[^\p{L}]+/u).filter((w) => w.length >= 2);

/** Common English short forms. Each group is one name. */
const NICKNAMES = [
  'robert rob bob bobby robbie', 'william will bill billy liam', 'richard rich rick dick ricky', 'james jim jimmy jamie',
  'john jack johnny jon', 'jonathan jon jonny', 'michael mike mick mickey', 'joseph joe joey', 'thomas tom tommy',
  'charles charlie chuck chas', 'edward ed eddie ted ned', 'theodore theo ted teddy', 'daniel dan danny', 'david dave davey',
  'matthew matt', 'andrew andy drew', 'anthony tony', 'christopher chris topher', 'christina chris tina christine chrissy',
  'steven steve stephen', 'nicholas nick nicky', 'alexander alex xander sasha', 'alexandra alex sandra sasha lexi',
  'benjamin ben benny', 'samuel sam sammy', 'samantha sam sammy', 'gregory greg', 'jeffrey jeff geoffrey geoff', 'kenneth ken kenny',
  'ronald ron ronnie', 'donald don donnie', 'timothy tim', 'patrick pat paddy', 'patricia pat patty trish tricia', 'peter pete',
  'philip phil phillip', 'lawrence larry laurence', 'leonard len lenny leo', 'frank francis frankie franklin', 'frederick fred freddie',
  'gerald gerry jerry', 'raymond ray', 'walter walt', 'zachary zach zack', 'nathan nate nathaniel', 'joshua josh', 'jacob jake',
  'elizabeth liz beth eliza lizzie betsy betty libby', 'katherine kate katie kathy cathy catherine kathryn kat', 'margaret maggie meg peggy marge',
  'jennifer jen jenny', 'jessica jess jessie', 'rebecca becky becca', 'deborah deb debbie debra', 'susan sue suzie susie', 'barbara barb',
  'victoria vicky tori vicki', 'kimberly kim', 'pamela pam', 'cynthia cindy', 'judith judy', 'dorothy dot dottie', 'abigail abby', 'amanda mandy',
  'natalie nat', 'theresa terry tess teresa', 'virginia ginny', 'melissa mel', 'melanie mel', 'valerie val', 'allison ali allie alison',
].map((g) => new Set(g.split(' ')));
const sameName = (a, b) => a === b || NICKNAMES.some((g) => g.has(a) && g.has(b));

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
  if (tokens.some((t) => [...inCall].some((w) => sameName(t, w)))) return 'joined';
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
  // Someone shown as 李伟, a phone number or "iPhone" cannot be compared with liwei@…: anyone who
  // looks absent might be them, so keep everyone unless an invitee's own name explains it.
  const invited = new Set(list.flatMap((r) => words(r?.name)));
  const unreadable = participantNames.some((n) => (/[^\p{Script=Latin}\p{N}\p{P}\p{S}\p{Z}\p{M}]/u.test(String(n || ''))
      || !/\p{L}{2}/u.test(String(n || '')) || /^\s*(guest|unknown|user|zoom user|iphone|ipad|android|galaxy|pixel|phone)\b/i.test(String(n || '')))
    && !words(n).some((w) => invited.has(w)));
  if (unreadable) return { keep: list, leftOut: [] };
  const keep = [];
  const leftOut = [];
  for (const r of list) {
    if (attendance(r, participantNames) === 'absent') leftOut.push({ name: r.name || null, email: r.email, reason: 'not_in_call' });
    else keep.push(r);
  }
  return { keep, leftOut };
}

module.exports = { identify, attendance, splitByAttendance };
