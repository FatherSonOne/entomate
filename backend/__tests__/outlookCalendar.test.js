/** Outlook calendar against a mock Microsoft: sign-in, token rotation, event shape, and auto-join's own rules. */
jest.mock('../config/supabase', () => ({ supabase: null, supabaseAdmin: null }));

process.env.MICROSOFT_CLIENT_ID = 'ms-client';
process.env.MICROSOFT_CLIENT_SECRET = 'ms-secret';
process.env.RENDER_EXTERNAL_URL = 'https://api.example.test/';

const calendar = require('../services/calendarService');
const outlook = require('../services/outlookCalendar');
const aj = require('../services/calendarAutoJoin');
const { createState, verifyState } = require('../utils/oauthState');

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const tokens = (extra = {}) => ({
  provider: 'microsoft', access_token: 'a1', refresh_token: 'r1', expiry_date: Date.now() + 3_600_000,
  email: 'me@acme.com', aliases: ['me@acme.onmicrosoft.com'], ...extra,
});
const at = (iso) => ({ dateTime: iso, timeZone: 'UTC' });
const guest = (address, response = 'none', type = 'required') => ({ type, emailAddress: { name: address.split('@')[0], address }, status: { response } });
const TEAMS = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=%7b%22Tid%22%3a%221%22%7d';
const graphEvent = (extra = {}) => ({
  '@odata.etag': 'W/"1"', id: 'AAMkAG_x-Y1=', iCalUId: 'uid-1', subject: 'Weekly review', isAllDay: false, isCancelled: false,
  isOrganizer: true, type: 'occurrence', seriesMasterId: 'AAMkSeries==', originalStart: '2026-12-28T15:00:00Z',
  start: at('2026-12-28T15:00:00.0000000'), end: at('2026-12-28T15:30:00.0000000'),
  organizer: { emailAddress: { name: 'Me', address: 'me@acme.com' } }, responseStatus: { response: 'organizer' },
  attendees: [guest('lee@client.com', 'accepted'), guest('room1@acme.com', 'accepted', 'resource')],
  onlineMeeting: { joinUrl: TEAMS }, location: { displayName: 'Microsoft Teams Meeting' },
  body: { contentType: 'text', content: 'Agenda' }, webLink: 'https://outlook.office365.com/x', ...extra,
});
const now = new Date('2026-12-28T10:00:00Z');
const range = { timeMin: '2026-12-28T00:00:00Z', timeMax: '2026-12-29T00:00:00Z' };

beforeEach(() => { global.fetch = jest.fn(); });

test('sign-in goes to Microsoft with offline access, and the signed state remembers the provider', () => {
  const state = createState({ userId: 'u1', returnUrl: '/settings', provider: 'microsoft' });
  const url = new URL(calendar.getAuthUrl(state, 'microsoft'));
  expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
  expect(url.searchParams.get('redirect_uri')).toBe('https://api.example.test/api/calendar/callback');
  expect(url.searchParams.get('scope').split(' ')).toEqual(['offline_access', 'User.Read', 'Calendars.ReadWrite', 'Calendars.Read.Shared']);
  expect(url.toString()).not.toContain('ms-secret');
  expect(verifyState(state).provider).toBe('microsoft');
  expect(calendar.isConfigured('google')).toBe(false);
  expect(calendar.isConfigured()).toBe(true);
});

test('trading the code reads the account address and its aliases', async () => {
  fetch.mockImplementation(async (url) => {
    if (url.endsWith('/token')) return json(200, { access_token: 'a1', refresh_token: 'r1', expires_in: 3600 });
    if (url.includes('/me/calendar?')) return json(200, { id: 'c', owner: { address: 'me@acme.com' } });
    if (url.includes('proxyAddresses')) return json(200, { proxyAddresses: ['SMTP:me@acme.com', 'smtp:frank@acme.com', 'sip:x@acme.com'] });
    return json(200, { mail: 'Me@Acme.com', userPrincipalName: 'me@acme.onmicrosoft.com' });
  });
  expect(await calendar.getTokensFromCode('code', 'microsoft')).toMatchObject({
    provider: 'microsoft', refresh_token: 'r1', email: 'me@acme.com', aliases: ['me@acme.onmicrosoft.com', 'frank@acme.com'],
  });
});

test('an account without a mailbox is refused with the reason', async () => {
  fetch.mockImplementation(async (url) => (url.endsWith('/token')
    ? json(200, { access_token: 'a1', refresh_token: 'r1', expires_in: 3600 })
    : url.includes('/me/calendar') ? json(404, { error: { code: 'MailboxNotEnabledForRESTAPI', message: 'no mailbox' } }) : json(200, {})));
  await expect(calendar.getTokensFromCode('code', 'microsoft')).rejects.toMatchObject({ graphCode: 'MailboxNotEnabledForRESTAPI' });
});

test('an expired token is refreshed first and the replacement refresh token is handed back to be saved', async () => {
  const saved = jest.fn();
  fetch.mockImplementation(async (url) => (url.endsWith('/token')
    ? json(200, { access_token: 'a2', refresh_token: 'r2', expires_in: 3600 }) : json(200, { value: [] })));
  await calendar.getEvents({ ...tokens({ expiry_date: Date.now() - 1 }), _onRefresh: saved }, range);
  expect(saved.mock.calls[0][0]).toMatchObject({ provider: 'microsoft', email: 'me@acme.com', access_token: 'a2', refresh_token: 'r2' });
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer a2');
});

test('events come back in the shape auto-join, Upcoming and follow-ups already read', async () => {
  fetch.mockResolvedValue(json(200, { value: [graphEvent()] }));
  const [e] = await calendar.getEvents(tokens(), range);
  expect(e).toMatchObject({
    id: 'AAMkAG_x-Y1', recurringEventId: 'AAMkSeries', status: 'confirmed', summary: 'Weekly review',
    start: { dateTime: '2026-12-28T15:00:00.000Z' }, organizer: { self: true }, htmlLink: 'https://outlook.office365.com/x',
  });
  expect(aj.eventKey(e)).toBe('AAMkAG_x-Y1@2026-12-28T15:00:00.000Z');
  expect(aj.otherInvitees(e).map((a) => a.email)).toEqual(['lee@client.com']);
  expect(aj.decide(e, { now })).toMatchObject({ join: true, link: { platform: 'teams', url: TEAMS } });
});

test('a one-to-one someone else organizes still counts them as a guest; a declined or solo event never gets a bot', () => {
  const lee = { emailAddress: { name: 'Lee', address: 'lee@client.com' } };
  const invited = { isOrganizer: false, organizer: lee, attendees: [guest('me@acme.onmicrosoft.com')], responseStatus: { response: 'accepted' } };
  const theirs = outlook.toGoogleEvent(graphEvent(invited), tokens());
  expect(aj.decide(theirs, { now, scope: 'all' }).join).toBe(true);
  expect(aj.decide(theirs, { now }).reason).toBe('not_organizer');
  // The invite names a distribution list, so only "my response" says it was declined.
  const viaList = outlook.toGoogleEvent(graphEvent({ ...invited, attendees: [guest('team@acme.com')], responseStatus: { response: 'declined' } }), tokens());
  expect(aj.decide(viaList, { now, scope: 'all' }).reason).toBe('declined');
  expect(aj.decide(outlook.toGoogleEvent(graphEvent({ attendees: [] }), tokens()), { now }).reason).toBe('no_invitees');
  expect(aj.decide(outlook.toGoogleEvent(graphEvent({ isCancelled: true }), tokens()), { now }).reason).toBe('cancelled');
  expect(outlook.toGoogleEvent(graphEvent({ isAllDay: true, start: at('2026-12-28T00:00:00.0000000') }), tokens()).start).toEqual({ date: '2026-12-28' });
});

test('finds rooms behind Defender safe links, and a typed Zoom room beats an automatic Teams one', () => {
  const zoom = 'https://acme.zoom.us/j/123?pwd=abc';
  const safe = `https://nam02.safelinks.protection.outlook.com/?url=${encodeURIComponent(zoom)}&data=05%7C&reserved=0`;
  const inBody = outlook.toGoogleEvent(graphEvent({ onlineMeeting: null, body: { content: `Join<${safe}>` } }), tokens());
  expect(aj.meetingLink(inBody)).toEqual({ platform: 'zoom', url: zoom });
  expect(aj.meetingLink(outlook.toGoogleEvent(graphEvent({ location: { displayName: zoom } }), tokens()))).toEqual({ platform: 'zoom', url: zoom });
});

test('reads every page, refuses a next page on another host, and searches by word', async () => {
  const next = 'https://graph.microsoft.com/v1.0/me/calendar/calendarView?$skip=250';
  fetch.mockImplementation(async (url) => json(200, url === next
    ? { value: [graphEvent({ id: 'two', subject: 'Budget' })] } : { value: [graphEvent()], '@odata.nextLink': next }));
  expect(await calendar.getEvents(tokens(), { ...range, allPages: true })).toHaveLength(2);
  expect((await calendar.getEvents(tokens(), { ...range, query: 'budget lee' })).map((e) => e.id)).toEqual(['two']);
  fetch.mockResolvedValue(json(200, { value: [], '@odata.nextLink': 'https://evil.test/x' }));
  await expect(calendar.getEvents(tokens(), { ...range, allPages: true })).rejects.toThrow('Unexpected Outlook page');
});

test('only a deleted event reads as 404; a lost mailbox does not withdraw bots', async () => {
  fetch.mockResolvedValue(json(404, { error: { code: 'ErrorItemNotFound', message: 'gone' } }));
  await expect(calendar.getEvent(tokens(), 'AAMkAG_x-Y1')).rejects.toMatchObject({ response: { status: 404 } });
  expect(fetch.mock.calls[0][0]).toContain('/me/events/AAMkAG_x-Y1%3D?');
  fetch.mockResolvedValue(json(404, { error: { code: 'MailboxNotEnabledForRESTAPI' } }));
  await expect(calendar.getEvent(tokens(), 'AAMkAG_x-Y1')).rejects.toMatchObject({ response: { status: 502 } });
});

test('adds a recap to Outlook, and never emails guests without being told to', async () => {
  fetch.mockResolvedValue(json(201, graphEvent()));
  await calendar.createEvent(tokens(), { title: 'Recap', startDate: '2026-12-28T15:00:00Z', endDate: '2026-12-28T16:00:00Z' });
  const [url, init] = fetch.mock.calls[0];
  expect(url).toBe('https://graph.microsoft.com/v1.0/me/calendar/events');
  expect(JSON.parse(init.body)).toMatchObject({ subject: 'Recap', isAllDay: false, end: { dateTime: '2026-12-28T16:00:00', timeZone: 'UTC' } });
  await calendar.createEvent(tokens(), { title: 'Task', startDate: '2026-12-28', endDate: '2026-12-28', allDay: true });
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ isAllDay: true, start: { dateTime: '2026-12-28T00:00:00' }, end: { dateTime: '2026-12-29T00:00:00' } });
  await expect(calendar.createEvent(tokens(), { title: 'x', startDate: '2026-12-28T15:00:00Z', attendees: ['lee@client.com'] })).rejects.toThrow('emails invitations');
  expect(fetch).toHaveBeenCalledTimes(2);
});
