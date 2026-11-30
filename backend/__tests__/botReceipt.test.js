'use strict';

const { buildBotReceipt } = require('../services/botReceipt');

const base = {
  id: 's-1', platform: 'meet', title: 'Partner sync', calendar_event_key: null,
  created_at: '2026-11-30T14:00:14Z', started_at: '2026-11-30T14:00:16Z', recall_bot_id: 'r-1',
  failure_reason: null, ended_at: null, events: []
};
const step = (r, key) => r.steps.find((s) => s.key === key);

describe('buildBotReceipt', () => {
  test('a bot nobody admitted: reached the lobby, waited, left, and why', () => {
    const r = buildBotReceipt({
      session: { ...base, ended_at: '2026-11-30T14:40:50Z' },
      recallBot: { status_changes: [
        { code: 'ready', created_at: '2026-11-30T14:00:15Z' },
        { code: 'joining_call', created_at: '2026-11-30T14:00:30Z' },
        { code: 'in_waiting_room', created_at: '2026-11-30T14:00:45Z' },
        { code: 'call_ended', sub_code: 'timeout_exceeded_waiting_room', created_at: '2026-11-30T14:40:45Z' },
        { code: 'done', created_at: '2026-11-30T14:40:50Z' }
      ] }
    });
    expect(r.verdict).toBe('The bot reached the Google Meet lobby and waited 40 min, but nobody admitted it.');
    expect(r.why).toBe('Nobody admitted it from the lobby before the wait ran out.');
    expect(step(r, 'accepted').at).toBe('2026-11-30T14:00:15.000Z');
    expect(step(r, 'lobby').at).toBe('2026-11-30T14:00:45.000Z');
    expect(step(r, 'admitted').at).toBeNull();
    expect(r.source).toBe('Recall status history and our log');
    expect(r.text).toMatch(/✗ Admitted to the meeting/);
  });

  test('our own webhook log is enough when Recall cannot be reached', () => {
    const r = buildBotReceipt({
      session: { ...base, events: [
        { event: 'sent', receivedAt: '2026-11-30T14:00:14Z', by: 'manual' },
        { event: 'accepted', receivedAt: '2026-11-30T14:00:16Z' },
        { event: 'joining_call', at: '2026-11-30T14:00:30Z', receivedAt: '2026-11-30T14:00:31Z' },
        { event: 'in_waiting_room', receivedAt: '2026-11-30T14:00:46Z' }
      ] },
      recallError: 'Recall API 500'
    });
    expect(r.verdict).toBe('The bot is in the Google Meet lobby, waiting to be admitted.');
    expect(step(r, 'reached').at).toBe('2026-11-30T14:00:30.000Z');
    expect(r.recallUnreachable).toBe(true);
    expect(r.source).toBe('our log of Recall’s updates');
  });

  test('Recall refused the launch', () => {
    const r = buildBotReceipt({
      session: { ...base, recall_bot_id: null, started_at: null, events: [
        { event: 'sent', receivedAt: '2026-11-30T14:00:14Z' },
        { event: 'launch_failed', receivedAt: '2026-11-30T14:00:15Z', message: 'Recall API 400' }
      ] }
    });
    expect(r.verdict).toBe('Recall refused the bot, so it never left for the meeting.');
    expect(step(r, 'accepted')).toMatchObject({ label: 'Recall refused the bot', bad: true });
  });

  test('a sign-in-only meeting never reaches the lobby', () => {
    const r = buildBotReceipt({
      session: { ...base, ended_at: '2026-11-30T14:01:00Z' },
      recallBot: { status_changes: [
        { code: 'joining_call', created_at: '2026-11-30T14:00:30Z' },
        { code: 'fatal', sub_code: 'google_meet_sign_in_required', created_at: '2026-11-30T14:00:50Z' }
      ] }
    });
    expect(r.verdict).toBe('The bot reached Google Meet but never got into the meeting.');
    expect(r.why).toBe('The meeting only lets signed-in Google accounts join.');
    expect(r.steps.some((s) => s.key === 'lobby')).toBe(false);
  });

  test('a good run', () => {
    const r = buildBotReceipt({
      session: base,
      recallBot: { status_changes: [
        { code: 'joining_call', created_at: '2026-11-30T14:00:30Z' },
        { code: 'in_call_recording', created_at: '2026-11-30T14:01:00Z' },
        { code: 'call_ended', sub_code: 'call_ended_by_host', created_at: '2026-11-30T15:00:00Z' }
      ] }
    });
    expect(r.verdict).toBe('The bot got in, recorded, and left.');
    expect(step(r, 'admitted').at).toBe('2026-11-30T14:01:00.000Z');
  });
});
