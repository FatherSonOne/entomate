/**
 * Outlook / Microsoft 365 calendar over Microsoft Graph.
 *
 * Every calendar feature (Upcoming, auto-join, follow-ups, briefs) reads the
 * Google event shape, so this adapter returns Graph events in that shape and
 * calendarService picks it whenever the stored tokens say provider 'microsoft'.
 *
 * Works for work, school and personal Microsoft accounts. Needs
 * MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET (docs/setup/OUTLOOK_CALENDAR.md).
 */

'use strict';

const LOGIN = 'https://login.microsoftonline.com';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const TIMEOUT_MS = 15_000;
const EXPIRY_MARGIN_MS = 60_000;
const PAGE_SIZE = 250;
const MAX_PAGES = 20;
const CALENDAR_SCOPES = ['User.Read', 'Calendars.ReadWrite', 'Calendars.Read.Shared'];
const EVENT_FIELDS = ['id', 'iCalUId', 'subject', 'body', 'location', 'start', 'end', 'isAllDay', 'isCancelled',
  'isOrganizer', 'organizer', 'attendees', 'responseStatus', 'onlineMeeting', 'onlineMeetingUrl', 'webLink',
  'seriesMasterId', 'type', 'originalStart'].join(',');
const EMAIL = /^[^\s@#]+@[^\s@#]+$/;

class OutlookError extends Error {
  /** `status` is where googleapis puts it too, so callers check one place. */
  constructor(message, status, graphCode) {
    super(message);
    this.name = 'OutlookError';
    this.response = { status };
    this.graphCode = graphCode || null;
  }
}

// ── Configuration and sign-in ──

const credentials = () => ({
  id: (process.env.MICROSOFT_CLIENT_ID || '').trim(),
  secret: (process.env.MICROSOFT_CLIENT_SECRET || '').trim(),
});

function isConfigured() {
  const { id, secret } = credentials();
  return Boolean(id && secret);
}

/** Must match a Web redirect URI on the app registration. */
function redirectUri() {
  const explicit = (process.env.MICROSOFT_REDIRECT_URI || '').trim();
  if (explicit) return explicit;
  const base = (process.env.RENDER_EXTERNAL_URL || process.env.BACKEND_URL || '').trim().replace(/\/+$/, '');
  return `${base || 'http://localhost:3000'}/api/calendar/callback`;
}

function getAuthUrl(state) {
  return `${LOGIN}/common/oauth2/v2.0/authorize?${new URLSearchParams({
    client_id: credentials().id,
    response_type: 'code',
    response_mode: 'query',
    redirect_uri: redirectUri(),
    scope: ['offline_access', ...CALENDAR_SCOPES].join(' '),
    state,
    prompt: 'select_account',
  })}`;
}

/** Many organizations only let an admin approve calendar apps; they open this link once. */
function adminConsentUrl() {
  return `${LOGIN}/organizations/v2.0/adminconsent?${new URLSearchParams({
    client_id: credentials().id,
    redirect_uri: redirectUri(),
    scope: CALENDAR_SCOPES.map((s) => `https://graph.microsoft.com/${s}`).join(' '),
  })}`;
}

async function requestTokens(params) {
  if (!isConfigured()) throw new Error('Outlook calendar is not configured');
  const { id, secret } = credentials();
  const res = await fetch(`${LOGIN}/common/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    // error_description starts with the AADSTS code and carries no token.
    const why = String(data.error_description || data.error || res.status).split(/[\r\n]/)[0].slice(0, 300);
    throw new OutlookError(`Microsoft sign-in failed: ${why}`, 401, data.error);
  }
  return {
    access_token: data.access_token,
    ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
    expiry_date: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };
}

/** Microsoft replaces the refresh token on each use; _onRefresh saves the new one. */
async function refresh(tokens) {
  Object.assign(tokens, await requestTokens({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token || '' }));
  if (typeof tokens._onRefresh === 'function') await tokens._onRefresh(tokens);
}

/** Trade the sign-in code for tokens, and check that the account has a calendar we can read. */
async function getTokensFromCode(code) {
  const tokens = {
    provider: 'microsoft',
    ...await requestTokens({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() }),
  };
  const [me, calendar] = await Promise.all([
    graph(tokens, '/me?$select=mail,userPrincipalName'),
    graph(tokens, '/me/calendar?$select=id,owner'),
  ]);
  // Invites may go to an alias; work accounts list theirs, personal ones do not.
  const { proxyAddresses } = await graph(tokens, '/me?$select=proxyAddresses').catch(() => ({}));
  const known = [me.mail, calendar.owner?.address, me.userPrincipalName,
    ...(proxyAddresses || []).filter((a) => /^smtp:/i.test(a)).map((a) => a.slice(5))]
    .filter((a) => typeof a === 'string' && EMAIL.test(a)).map((a) => a.toLowerCase());
  const [email = null, ...aliases] = [...new Set(known)];
  return { ...tokens, email, aliases: aliases.slice(0, 20) };
}

// ── Graph ──

async function graph(tokens, path, { method = 'GET', body } = {}) {
  if (tokens.refresh_token && !(tokens.expiry_date > Date.now() + EXPIRY_MARGIN_MS)) await refresh(tokens);
  const send = () => fetch(path.startsWith('https:') ? path : GRAPH + path, {
    method,
    headers: {
      Authorization: `Bearer ${tokens.access_token}`,
      Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text"',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let res = await send();
  if (res.status === 401 && tokens.refresh_token) {
    await refresh(tokens);
    res = await send();
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const code = data.error?.code;
  // Callers read 404 as "this event was deleted" and withdraw its bot. Only say so
  // when Outlook means the event, not a missing mailbox or licence.
  const gone = ['ErrorItemNotFound', 'ErrorInvalidIdMalformed'].includes(code);
  const status = gone ? 404 : res.status === 404 ? 502 : res.status;
  throw new OutlookError(`Outlook calendar error: ${data.error?.message || res.status}`, status, code);
}

/** Graph ids are base64url with '=' padding; the rest of the app allows [A-Za-z0-9_-]. */
const toId = (id) => (id ? String(id).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_') : undefined);
const toGraphId = (id) => encodeURIComponent(id + '='.repeat((4 - (id.length % 4)) % 4));

// ── Graph event -> Google event ──

const SAFE_LINK = /https:\/\/[\w.-]+\.safelinks\.protection\.outlook\.com\/[^\s"'<>]*?[?&]url=([^&\s"'<>]+)[^\s"'<>]*/gi;

/** Microsoft Defender rewrites links in invites; put the real address back. */
function unwrapSafeLinks(text) {
  return String(text || '').replace(SAFE_LINK, (whole, url) => {
    try { return decodeURIComponent(url); } catch { return whole; }
  });
}

const RESPONSE = { organizer: 'accepted', accepted: 'accepted', tentativelyAccepted: 'tentative', declined: 'declined' };
const response = (status) => RESPONSE[status?.response] || 'needsAction';

function when(value, allDay) {
  if (!value?.dateTime) return undefined;
  // Asked for in UTC, sent as 2026-12-25T16:00:00.0000000 with no offset.
  return allDay ? { date: value.dateTime.slice(0, 10) }
    : { dateTime: new Date(`${value.dateTime.slice(0, 19)}Z`).toISOString(), timeZone: 'UTC' };
}

/** `own`: read from the person's own calendar, where Graph's "my response" fields are theirs. */
function toGoogleEvent(e, tokens, own = true) {
  const mine = new Set([tokens.email, ...(tokens.aliases || [])].filter(Boolean));
  const isMe = (address) => mine.has(String(address || '').toLowerCase());
  const person = (p) => ({ email: p?.address || undefined, displayName: p?.name || undefined, self: isMe(p?.address) });

  const attendees = (e.attendees || []).map((a) => ({
    ...person(a.emailAddress),
    ...(a.type === 'resource' ? { resource: true } : {}),
    responseStatus: response(a.status),
  }));
  const organizer = e.organizer?.emailAddress ? person(e.organizer.emailAddress) : undefined;
  if (organizer && own && e.isOrganizer) organizer.self = true;
  // Google lists the organizer and the person among the guests; Outlook often lists neither.
  // Only for a real invitation, so a solo block stays without guests.
  if (organizer && !organizer.self && (own || attendees.length) && !attendees.some((a) => a.email?.toLowerCase() === organizer.email?.toLowerCase())) {
    attendees.push({ ...organizer, organizer: true, responseStatus: 'accepted' });
  }
  if (own && attendees.length) {
    const me = attendees.find((a) => a.self);
    if (me) me.responseStatus = response(e.responseStatus);
    else attendees.push({ email: tokens.email || undefined, self: true, responseStatus: response(e.responseStatus) });
  }

  const location = unwrapSafeLinks(e.location?.displayName);
  // Outlook can add Teams to every invite. A room the host typed as the location wins.
  const typedRoom = /https:\/\/(?:meet\.google\.com|(?:[\w-]+\.)?zoom\.us)\//i.test(location);
  return {
    id: toId(e.id),
    iCalUID: e.iCalUId || undefined,
    etag: e['@odata.etag'],
    status: e.isCancelled ? 'cancelled' : 'confirmed',
    summary: e.subject || undefined,
    description: unwrapSafeLinks(e.body?.content) || undefined,
    location: location || undefined,
    hangoutLink: typedRoom ? undefined : e.onlineMeeting?.joinUrl || e.onlineMeetingUrl || undefined,
    htmlLink: e.webLink || undefined,
    start: when(e.start, e.isAllDay),
    end: when(e.end, e.isAllDay),
    organizer,
    attendees,
    recurringEventId: toId(e.seriesMasterId),
    originalStartTime: e.originalStart ? { dateTime: e.originalStart } : undefined,
    ...(e.type === 'seriesMaster' ? { recurrence: ['series'] } : {}),
  };
}

// ── Reading ──

const isPrimary = (tokens, id) => !id || id === 'primary' || id === tokens.email;
const calendarPath = (tokens, id) => (isPrimary(tokens, id) ? '/me/calendar' : `/me/calendars/${toGraphId(id)}`);

async function pages(tokens, first, wantMore) {
  const items = [];
  let next = first;
  for (let n = 0; next; n += 1) {
    // Stopping quietly would make the missing events look deleted.
    if (n >= MAX_PAGES) throw new OutlookError('Outlook returned too many calendar pages', 502);
    const data = await graph(tokens, next);
    items.push(...(data.value || []));
    next = data['@odata.nextLink'];
    if (next && !next.startsWith(`${GRAPH}/`)) throw new OutlookError('Unexpected Outlook page address', 502);
    if (!wantMore(items.length)) break;
  }
  return items;
}

async function listCalendars(tokens) {
  const items = await pages(tokens, `/me/calendars?$top=100`, () => true);
  return items.map((c) => ({
    // As with Google, the main calendar goes by the account's address.
    id: c.isDefaultCalendar && tokens.email ? tokens.email : toId(c.id),
    summary: c.name,
    primary: c.isDefaultCalendar === true,
    backgroundColor: c.hexColor || undefined,
    accessRole: c.canEdit ? 'writer' : 'reader',
  }));
}

async function getEvents(tokens, { calendarId, timeMin, timeMax, maxResults, query, allPages }) {
  const params = new URLSearchParams({
    startDateTime: timeMin, endDateTime: timeMax, $select: EVENT_FIELDS,
    $orderby: 'start/dateTime', $top: String(query ? PAGE_SIZE : Math.min(maxResults, PAGE_SIZE)),
  });
  const items = await pages(tokens, `${calendarPath(tokens, calendarId)}/calendarView?${params}`,
    (count) => Boolean(allPages || query || count < maxResults));
  const own = isPrimary(tokens, calendarId);
  const events = items.map((e) => toGoogleEvent(e, tokens, own));
  if (!query) return allPages ? events : events.slice(0, maxResults);
  // calendarView has no text search, so match every word here, as Google does.
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = events.filter((e) => {
    const text = [e.summary, e.location, e.description, ...e.attendees.flatMap((a) => [a.displayName, a.email])].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
  return allPages ? matches : matches.slice(0, maxResults);
}

async function getEvent(tokens, eventId) {
  return toGoogleEvent(await graph(tokens, `/me/events/${toGraphId(eventId)}?$select=${EVENT_FIELDS}`), tokens);
}

// ── Writing (takes the Google event body calendarService builds) ──

const DAY_MS = 86_400_000;
const graphTime = (t) => (t.date ? { dateTime: `${t.date}T00:00:00`, timeZone: 'UTC' }
  : { dateTime: new Date(t.dateTime).toISOString().slice(0, 19), timeZone: 'UTC' });

function toGraphEvent(event) {
  const out = {};
  if (event.summary !== undefined) out.subject = event.summary;
  if (event.description !== undefined) out.body = { contentType: 'text', content: event.description };
  if (event.location !== undefined) out.location = { displayName: event.location };
  if (event.start) { out.start = graphTime(event.start); out.isAllDay = Boolean(event.start.date); }
  if (event.end) out.end = graphTime(event.end);
  // Outlook's all-day end is the next midnight, never the same one.
  if (event.start?.date && !(event.end?.date > event.start.date)) {
    out.end = graphTime({ date: new Date(Date.parse(event.start.date) + DAY_MS).toISOString().slice(0, 10) });
  }
  const reminder = event.reminders?.overrides?.[0]?.minutes;
  if (reminder !== undefined) { out.isReminderOn = true; out.reminderMinutesBeforeStart = reminder; }
  return out;
}

async function createEvent(tokens, event, calendarId, { sendUpdates = false } = {}) {
  if (event.recurrence?.length) throw new OutlookError('Create repeating meetings in Outlook.', 400);
  // Graph emails every guest as soon as the event exists; it has no quiet option.
  if (event.attendees?.length && !sendUpdates) {
    throw new OutlookError('Outlook emails invitations to every guest. Create the event without guests, or allow notifications.', 400);
  }
  const body = toGraphEvent(event);
  if (event.attendees?.length) {
    body.attendees = event.attendees.map((a) => ({ emailAddress: { address: a.email }, type: 'required' }));
  }
  return toGoogleEvent(await graph(tokens, `${calendarPath(tokens, calendarId)}/events`, { method: 'POST', body }), tokens);
}

async function updateEvent(tokens, eventId, event) {
  return toGoogleEvent(await graph(tokens, `/me/events/${toGraphId(eventId)}`, { method: 'PATCH', body: toGraphEvent(event) }), tokens);
}

async function deleteEvent(tokens, eventId) {
  await graph(tokens, `/me/events/${toGraphId(eventId)}`, { method: 'DELETE' });
}

module.exports = {
  isConfigured, redirectUri, getAuthUrl, adminConsentUrl, getTokensFromCode,
  listCalendars, getEvents, getEvent, createEvent, updateEvent, deleteEvent, toGoogleEvent,
};
