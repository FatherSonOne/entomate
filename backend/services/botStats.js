/**
 * A workspace's bot track record over the last N days: how many bots were sent,
 * how many got into the meeting, the typical lobby wait, and the most common
 * reasons the rest missed. Pure function over bot_sessions rows.
 */

'use strict';

const { friendlyFailure } = require('./botView');

const IN_CALL = new Set(['in_call_not_recording', 'in_call_recording']);

function firstAt(events, names) {
  const hit = (Array.isArray(events) ? events : []).find((e) => names.has(e?.event));
  const t = Date.parse(hit?.at || hit?.receivedAt);
  return Number.isFinite(t) ? t : null;
}

/** Did this bot get into the call? Events when present, status and transcript otherwise. */
function gotIn(s) {
  if (firstAt(s.events, IN_CALL) != null) return true;
  if (s.status === 'in_call') return true;
  return s.status === 'completed' && Boolean(s.transcript_url || s.started_at && s.live_state?.recording);
}

/** Why a bot that did not get in missed, in plain words; null if it is not a miss. */
function missReason(s) {
  if (s.status === 'failed' || s.status === 'timeout') return friendlyFailure(s.failure_reason);
  const ev = Array.isArray(s.events) ? s.events : [];
  if (s.status === 'stopped' && ev.some((e) => e?.event === 'in_waiting_room')) return 'Stopped while waiting in the lobby.';
  if (s.status === 'completed' && ev.some((e) => e?.event === 'in_waiting_room')) return 'Nobody let the bot in from the waiting room.';
  return null;
}

/**
 * @param {Array<object>} sessions  bot_sessions rows (status, events, failure_reason, ...)
 * @returns {{ sent: number, gotIn: number, missed: number, rate: number|null,
 *   medianLobbyMs: number|null, lobbyWaits: number, reasons: Array<{reason: string, count: number}> }}
 */
function buildBotStats(sessions) {
  // Bots that never left (withdrawn before their time, still scheduled) are not runs.
  const DEPARTED = new Set(['joining_call', 'in_waiting_room', ...IN_CALL]);
  const runs = (sessions || []).filter((s) => {
    if (['pending', 'launching'].includes(s.status)) return false;
    // Stopped or withdrawn before it left for the meeting: not a run.
    if (s.status === 'stopped') return (Array.isArray(s.events) ? s.events : []).some((e) => DEPARTED.has(e?.event));
    return true;
  });
  let inCount = 0;
  const waits = [];
  const reasons = new Map();
  for (const s of runs) {
    const inside = gotIn(s);
    if (inside) inCount += 1;
    const lobby = firstAt(s.events, new Set(['in_waiting_room']));
    const admitted = firstAt(s.events, IN_CALL);
    if (lobby != null && admitted != null && admitted >= lobby) waits.push(admitted - lobby);
    if (!inside) {
      const why = missReason(s);
      if (why) reasons.set(why, (reasons.get(why) || 0) + 1);
    }
  }
  waits.sort((a, b) => a - b);
  const median = waits.length ? waits[Math.floor((waits.length - 1) / 2)] : null;
  const finished = runs.filter((s) => s.status !== 'joining').length;
  const missed = runs.filter((s) => !gotIn(s) && s.status !== 'joining').length;
  return {
    sent: runs.length,
    gotIn: inCount,
    missed,
    rate: finished ? Math.round(((finished - missed) / finished) * 100) : null,
    medianLobbyMs: median,
    lobbyWaits: waits.length,
    reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count).slice(0, 3),
  };
}

/** Why this bot never got into its call, or null when it did (or it is still out). */
const missedReason = (s) => (gotIn(s) ? null : missReason(s));

module.exports = { buildBotStats, gotIn, missReason, missedReason };
