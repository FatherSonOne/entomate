const prefs = require('../services/followUpPrefs');

const now = new Date('2026-12-18T18:00:00Z');
const key = '96imi_20261225T150000Z@2026-12-25T15:00:00.000Z';
const people = [{ name: 'Delaine', email: 'delaine@example.org' }, { name: null, email: 'info@example.org' }];

describe('followUpPrefs', () => {
  test('a meeting choice wins over its series choice', () => {
    let p = prefs.applyPref({}, { eventKey: key, seriesId: '96imi', applyToSeries: true, mode: 'auto', recipients: people }, now);
    expect(prefs.prefFor(p, { keys: [key], seriesId: '96imi' })).toMatchObject({ mode: 'auto', series: true });
    p = prefs.applyPref(p, { eventKey: key, seriesId: '96imi', applyToSeries: false, mode: 'off' }, now);
    expect(prefs.prefFor(p, { keys: [key], seriesId: '96imi' })).toMatchObject({ mode: 'off', series: false });
    // Another week of the series still follows the series choice.
    expect(prefs.prefFor(p, { keys: ['96imi_20270101T150000Z@2027-01-01T15:00:00.000Z'], seriesId: '96imi' })).toMatchObject({ mode: 'auto', series: true });
  });

  test('saving for the series clears the meeting’s own choice', () => {
    let p = prefs.applyPref({}, { eventKey: key, mode: 'off' }, now);
    p = prefs.applyPref(p, { eventKey: key, seriesId: '96imi', applyToSeries: true, mode: 'review', recipients: people }, now);
    expect(p[key]).toBeUndefined();
    expect(prefs.prefFor(p, { keys: [key], seriesId: '96imi' })).toMatchObject({ mode: 'review', series: true });
  });

  test('mode null clears; bad input is dropped', () => {
    let p = prefs.applyPref({}, { eventKey: key, mode: 'auto', recipients: people }, now);
    p = prefs.applyPref(p, { eventKey: key, mode: null }, now);
    expect(p).toEqual({});
    expect(prefs.normalizePrefs({ __proto__: { mode: 'auto' }, x: { mode: 'nope' }, [key]: { mode: 'review', recipients: [{ email: 'bad' }, { email: 'a@b.co' }, { email: 'A@b.co' }] } }, now))
      .toEqual({ [key]: { mode: 'review', recipients: [{ name: null, email: 'a@b.co' }], savedAt: null } });
  });

  test('one-off choices two weeks past are pruned; series stay', () => {
    const old = 'x@2026-11-01T15:00:00.000Z';
    const p = prefs.normalizePrefs({ [old]: { mode: 'auto' }, 'series:abc': { mode: 'off' } }, now);
    expect(Object.keys(p)).toEqual(['series:abc']);
  });

  test('start status: a calendar meeting with no choice never sends itself', () => {
    expect(prefs.startStatus({ pref: null, fromCalendar: true, autoSendOk: true })).toBe('draft');
    expect(prefs.startStatus({ pref: null, fromCalendar: false, autoSendOk: true })).toBe('scheduled');
    expect(prefs.startStatus({ pref: { mode: 'auto' }, fromCalendar: true, autoSendOk: true })).toBe('scheduled');
    expect(prefs.startStatus({ pref: { mode: 'auto' }, fromCalendar: true, autoSendOk: false })).toBe('draft');
    expect(prefs.startStatus({ pref: { mode: 'review' }, fromCalendar: true, autoSendOk: true })).toBe('draft');
    expect(prefs.startStatus({ pref: { mode: 'off' }, fromCalendar: true, autoSendOk: true })).toBe('stopped');
  });

  test('a chosen list is exactly who gets it', () => {
    const invitees = [{ name: null, email: 'phyllis@example.org', source: 'invite' }];
    expect(prefs.recipientsFor(null, invitees)).toBe(invitees);
    expect(prefs.recipientsFor({ mode: 'auto', recipients: people }, invitees).map((r) => r.email)).toEqual(['delaine@example.org', 'info@example.org']);
  });
});

describe('isMeeting (Upcoming hides personal entries)', () => {
  test('keeps guests, video links and booked bots; drops solo entries', () => {
    expect(prefs.isMeeting({ attendees: [] })).toBe(false);
    expect(prefs.isMeeting({ allDay: true, attendees: [] })).toBe(false);
    expect(prefs.isMeeting({ attendees: [{ self: true, email: 'me@x.co' }] })).toBe(false);
    expect(prefs.isMeeting({ attendees: [{ self: true }, { self: false, email: 'a@x.co' }] })).toBe(true);
    expect(prefs.isMeeting({ attendees: [], roomLinks: ['https://zoom.us/j/1'] })).toBe(true);
    expect(prefs.isMeeting({ attendees: [], platform: 'meet' })).toBe(true);
    expect(prefs.isMeeting({ attendees: [], standaloneMeetingId: 'm1' })).toBe(true);
  });
});
