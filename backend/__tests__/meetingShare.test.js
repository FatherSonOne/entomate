const mockDb = { current: null };
jest.mock('../config/supabase', () => ({ supabase: { from: (table) => mockDb.current.from(table) } }));

const { fakeSupabase } = require('./fixtures/fakeSupabase');

process.env.FRONTEND_URL = 'https://app.example.com';
const ORG = '11111111-1111-4111-8111-111111111111';
const MEETING = '22222222-2222-4222-8222-222222222222';
const MEMBER = '33333333-3333-4333-8333-333333333333';
const VIEWER = '44444444-4444-4444-8444-444444444444';
const OUTSIDER = '55555555-5555-4555-8555-555555555555';

let db;
let share;
beforeEach(() => {
  db = mockDb.current = fakeSupabase({
    meetings: [{
      id: MEETING, org_id: ORG, title: 'Partner sync', start_time: '2026-12-01T15:00:00Z', summary: 'We agreed.',
      decisions: ['Ship it'], key_points: ['One'], attendees: ['Dana', { name: 'Lee', email: 'lee@x.co' }, { email: 'secret@x.co' }],
      transcript_segments: [{ atMs: 0, speaker: 'Dana', text: 'Hello' }, { atMs: 5, speaker: 'secret@x.co', text: 'Hi' }],
      audio_file_url: 'https://audio', created_by: MEMBER,
    }],
    action_items: [{ meeting_id: MEETING, org_id: ORG, task_description: 'Send deck', assigned_to_name: 'secret@x.co', due_date: '2026-12-05T00:00:00Z', status: 'completed' }],
    org_members: [{ org_id: ORG, user_id: MEMBER, role: 'member' }, { org_id: ORG, user_id: VIEWER, role: 'viewer' }],
  }, {
    unique: { meeting_share_links: (rows, row) => rows.some((r) => r.meeting_id === row.meeting_id && !r.revoked_at) },
  });
  share = require('../services/meetingShare');
});

const tokenOf = (link) => link.url.split('/').pop();

test('a link opens the minutes only, with no email addresses, ids, audio or transcript', async () => {
  const link = await share.saveLink(MEMBER, MEETING);
  expect(link.url).toMatch(/^https:\/\/app\.example\.com\/shared\/[A-Za-z0-9_-]{43}$/);
  const minutes = await share.readShared(tokenOf(link));
  expect(minutes).toMatchObject({
    title: 'Partner sync', people: ['Dana', 'Lee'], summary: 'We agreed.', decisions: ['Ship it'], transcript: null,
    actionItems: [{ task: 'Send deck', owner: null, dueDate: '2026-12-05', done: true }],
  });
  expect(JSON.stringify(minutes)).not.toMatch(/@|audio|1111-/);
});

test('the transcript shows only when chosen, and changing that keeps the same address', async () => {
  const first = await share.saveLink(MEMBER, MEETING);
  const second = await share.saveLink(MEMBER, MEETING, { includeTranscript: true });
  expect(second.url).toBe(first.url);
  expect((await share.readShared(tokenOf(first))).transcript).toEqual([
    { atMs: 0, speaker: 'Dana', text: 'Hello' }, { atMs: 5, speaker: 'Speaker', text: 'Hi' },
  ]);
});

test('turning a link off kills it for good; the next one has a new address', async () => {
  const old = await share.saveLink(MEMBER, MEETING);
  await share.revokeLink(MEMBER, MEETING);
  expect(await share.readShared(tokenOf(old))).toBeNull();
  expect(await share.getLink(MEMBER, MEETING)).toBeNull();
  const next = await share.saveLink(MEMBER, MEETING);
  expect(next.url).not.toBe(old.url);
  expect(await share.readShared(tokenOf(old))).toBeNull();
});

test('outsiders cannot make, see or turn off a link, and viewers cannot make one', async () => {
  await expect(share.saveLink(OUTSIDER, MEETING)).rejects.toMatchObject({ status: 404 });
  await expect(share.getLink(OUTSIDER, MEETING)).rejects.toMatchObject({ status: 404 });
  await expect(share.revokeLink(OUTSIDER, MEETING)).rejects.toMatchObject({ status: 404 });
  await expect(share.saveLink(VIEWER, MEETING)).rejects.toMatchObject({ status: 403 });
});

test('malformed tokens never reach the database', async () => {
  await share.saveLink(MEMBER, MEETING);
  for (const bad of ['', 'x', null, `${'a'.repeat(42)}%`]) expect(await share.readShared(bad)).toBeNull();
});
