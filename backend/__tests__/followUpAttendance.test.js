const { attendance, splitByAttendance } = require('../services/followUpAttendance');
const { _internal: ingest } = require('../services/transcriptIngest');
const { _internal: orch } = require('../services/botOrchestrator');

describe('who was in the call', () => {
  const inCall = ['Megan Sanders', 'Delaine Wright', 'Frank Messana'];

  test('the 18 Dec case: Phyllis never joined; company inboxes are kept', () => {
    const invitees = [
      { name: null, email: 'info@m2-consulting.org', source: 'invite' },
      { name: null, email: 'delaine@foothillscarecenter.org', source: 'invite' },
      { name: null, email: 'golddiggerconsulting@gmail.com', source: 'invite' },
      { name: null, email: 'phyllis@foothillscarecenter.org', source: 'invite' },
    ];
    const { keep, leftOut } = splitByAttendance(invitees, inCall);
    expect(keep.map((r) => r.email)).toEqual(['info@m2-consulting.org', 'delaine@foothillscarecenter.org', 'golddiggerconsulting@gmail.com']);
    expect(leftOut).toEqual([{ name: null, email: 'phyllis@foothillscarecenter.org', reason: 'not_in_call' }]);
  });

  test('matching by calendar name, dotted and run-together emails', () => {
    expect(attendance({ name: 'Megan Sanders', email: 'info@m2-consulting.org' }, inCall)).toBe('joined');
    expect(attendance({ email: 'megan.sanders@x.org' }, inCall)).toBe('joined');
    expect(attendance({ email: 'msanders@x.org' }, inCall)).toBe('joined');
    expect(attendance({ email: 'j.smith@x.org' }, inCall)).toBe('absent');
    expect(attendance({ email: 'team@x.org' }, inCall)).toBe('unknown');
  });

  test('short names match, and an unreadable name in the call keeps everyone', () => {
    expect(attendance({ email: 'robert.jones@x.org' }, ['Bob J'])).toBe('joined');
    expect(attendance({ name: 'Иван Петров', email: 'ivan.petrov@x.org' }, ['Иван Петров'])).toBe('joined');
    const list = [{ name: null, email: 'wei.zhang@x.org' }];
    for (const name of ['张伟', '+1 864-555-0100', 'iPhone']) expect(splitByAttendance(list, ['Bo Lee', name]).leftOut).toEqual([]);
    expect(splitByAttendance(list, ['Bo Lee']).leftOut).toHaveLength(1);
  });

  test('no participant list leaves everyone in', () => {
    const list = [{ email: 'phyllis@x.org' }];
    expect(splitByAttendance(list, [])).toEqual({ keep: list, leftOut: [] });
    expect(splitByAttendance(list, undefined)).toEqual({ keep: list, leftOut: [] });
  });

  test('participant names drop bots and repeats', () => {
    expect(orch.participantNames([{ name: 'Meet Mate' }, { name: 'Megan' }, { name: 'megan' }, { name: '' }, { name: 'Ento' }], 'Ento')).toEqual(['Megan']);
  });
});

describe('callStart', () => {
  test('a bot booked the night before starts at its join time', () => {
    expect(ingest.callStart({ started_at: '2026-12-18T03:05:47Z', join_at: '2026-12-18T15:00:00Z', live_state: { heard: { firstAt: '2026-12-18T15:02:19Z' } } }))
      .toBe('2026-12-18T15:00:00.000Z');
  });
  test('an early host: words before join time win', () => {
    expect(ingest.callStart({ started_at: '2026-12-18T03:05:47Z', join_at: '2026-12-18T15:00:00Z', live_state: { heard: { firstAt: '2026-12-18T14:58:00Z' } } }))
      .toBe('2026-12-18T14:58:00.000Z');
  });
  test('a bot sent now keeps its start', () => {
    expect(ingest.callStart({ started_at: '2026-12-18T15:01:00Z', join_at: null })).toBe('2026-12-18T15:01:00.000Z');
    expect(ingest.callStart({})).toBeNull();
  });
});
