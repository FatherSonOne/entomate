'use strict';

const { buildBotStats } = require('../services/botStats');

const ev = (...names) => names.map(([event, at]) => ({ event, receivedAt: at }));

test('counts runs, admissions, the median lobby wait and the top miss reasons', () => {
  const stats = buildBotStats([
    { status: 'completed', events: ev(['joining_call', '2026-12-01T10:00:00Z'], ['in_waiting_room', '2026-12-01T10:00:10Z'], ['in_call_recording', '2026-12-01T10:02:10Z']) },
    { status: 'completed', events: ev(['joining_call', '2026-12-02T10:00:00Z'], ['in_waiting_room', '2026-12-02T10:00:10Z'], ['in_call_recording', '2026-12-02T10:06:10Z']) },
    { status: 'in_call', events: ev(['in_call_recording', '2026-12-04T15:04:00Z']) },
    { status: 'failed', failure_reason: 'timeout_exceeded_waiting_room', events: ev(['in_waiting_room', '2026-11-30T14:00:00Z']) },
    { status: 'failed', failure_reason: 'timeout_exceeded_waiting_room', events: [] },
    { status: 'stopped', failure_reason: 'manual_stop', events: ev(['in_waiting_room', '2026-12-03T17:12:40Z']) },
    { status: 'stopped', failure_reason: 'calendar_changed', events: ev(['accepted', '2026-12-04T03:01:58Z']) },
    { status: 'launching', events: [] },
  ]);
  expect(stats.sent).toBe(6);
  expect(stats.gotIn).toBe(3);
  expect(stats.missed).toBe(3);
  expect(stats.rate).toBe(50);
  expect(stats.medianLobbyMs).toBe(2 * 60 * 1000);
  expect(stats.reasons[0]).toEqual({ reason: 'Nobody admitted the bot from the lobby within 40 minutes.', count: 2 });
  expect(stats.reasons[1]).toEqual({ reason: 'Stopped while waiting in the lobby.', count: 1 });
});

test('no runs: nothing to rate', () => {
  expect(buildBotStats([])).toMatchObject({ sent: 0, rate: null, medianLobbyMs: null, reasons: [] });
});
