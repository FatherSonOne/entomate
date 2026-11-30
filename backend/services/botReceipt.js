/**
 * A bot's receipt: what happened to it, step by step, with times. Built for the
 * bot that never got admitted or missed a meeting, so the person can see how far
 * it got: sent, accepted by Recall, reached the platform, waited in the lobby,
 * admitted, recording, left, and why it left.
 *
 * Sources, merged: our own log (bot_sessions.events, written at launch and on each
 * webhook, with the time we received it) and Recall's status history for the bot
 * (status_changes, when Recall still has it). Pure function over those inputs.
 */

'use strict';

const PLATFORM = { meet: 'Google Meet', zoom: 'Zoom', teams: 'Microsoft Teams' };

/** Recall status code → the receipt step it proves. */
const STEP_OF = {
  joining_call: 'reached',
  in_waiting_room: 'lobby',
  in_call_not_recording: 'admitted',
  in_call_recording: 'recording',
  call_ended: 'left',
  recording_done: 'left',
  done: 'done',
  fatal: 'error',
};

/** Plain words for Recall's sub codes, for the "why it left" line. */
const SUB_CODE_TEXT = {
  timeout_exceeded_waiting_room: 'Nobody admitted it from the lobby before the wait ran out.',
  bot_kicked_from_waiting_room: 'The host removed it from the lobby.',
  bot_received_leave_call: 'It was told to leave (stopped from Entomate).',
  call_ended_by_host: 'The host ended the meeting.',
  call_ended_by_platform_idle: 'The platform ended the call for being idle.',
  call_ended_by_platform_max_length: 'The call reached the platform’s time limit.',
  timeout_exceeded_noone_joined: 'Nobody else joined the meeting.',
  timeout_exceeded_everyone_left: 'Everyone else had left.',
  timeout_exceeded_silence_detected: 'The call was silent for too long.',
  timeout_exceeded_only_bots_detected_using_participant_events: 'Only bots were left in the call.',
  meeting_not_found: 'The meeting link did not lead to a meeting.',
  meeting_not_started: 'The meeting had not started.',
  meeting_requires_sign_in: 'The meeting only lets signed-in people join.',
  google_meet_sign_in_required: 'The meeting only lets signed-in Google accounts join.',
  google_meet_login_required: 'The meeting only lets signed-in Google accounts join.',
  meeting_link_expired: 'The meeting link had expired.',
  meeting_full: 'The meeting was full.',
  meeting_password_incorrect: 'The meeting password was wrong.',
  zoom_meeting_not_accessible: 'Zoom did not let the bot into this meeting.',
};

function iso(t) {
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** First time each step happened, from both sources. Recall's own clock wins. */
function collect(session, recallBot) {
  const firsts = {};
  const subCodes = [];
  const note = (step, at, source) => {
    const t = iso(at);
    if (!step || !t) return;
    const cur = firsts[step];
    const better = !cur
      || (source === 'recall' && cur.source !== 'recall')
      || (source === cur.source && Date.parse(t) < Date.parse(cur.at));
    if (better) firsts[step] = { at: t, source };
  };
  const events = Array.isArray(session?.events) ? session.events : [];
  for (const e of events) {
    if (e?.event === 'sent') note('sent', e.receivedAt, 'entomate');
    else if (e?.event === 'accepted') note('accepted', e.receivedAt, 'entomate');
    else if (e?.event === 'launch_failed') note('launch_failed', e.receivedAt, 'entomate');
    else if (e?.event === 'stopped') note('stopped', e.receivedAt, 'entomate');
    else {
      note(STEP_OF[e?.event], e?.at || e?.receivedAt, 'webhook');
      if (e?.subCode) subCodes.push(e.subCode);
    }
  }
  const changes = Array.isArray(recallBot?.status_changes) ? recallBot.status_changes : [];
  for (const c of changes) {
    note(STEP_OF[c?.code], c?.created_at, 'recall');
    if (c?.code === 'ready') note('accepted', c?.created_at, 'recall');
    if (c?.sub_code) subCodes.push(c.sub_code);
  }
  // Rows from before the log existed still have their launch times.
  if (!firsts.sent && session?.created_at) note('sent', session.created_at, 'entomate');
  if (!firsts.accepted && session?.recall_bot_id && session?.started_at) note('accepted', session.started_at, 'entomate');
  const hasWebhooks = events.some((e) => e && !['sent', 'accepted', 'launch_failed', 'stopped'].includes(e.event));
  return { firsts, subCodes, hasWebhooks, recallSeen: changes.length > 0 };
}

const minutes = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 60_000);

/**
 * @param {object} p
 * @param {object} p.session  bot_sessions row (with events)
 * @param {object|null} p.recallBot  GET /bot/:id from Recall, or null
 * @param {string|null} [p.recallError]  why Recall could not be asked
 */
function buildBotReceipt({ session, recallBot = null, recallError = null }) {
  const { firsts, subCodes, hasWebhooks, recallSeen } = collect(session, recallBot);
  const where = PLATFORM[session?.platform] || 'the meeting';
  const admittedAt = firsts.admitted?.at || firsts.recording?.at || null;
  const leftAt = firsts.left?.at || firsts.done?.at || firsts.stopped?.at || null;
  const why = subCodes.map((c) => SUB_CODE_TEXT[c]).find(Boolean)
    || (session?.failure_reason && !/^recall_launch_failed/.test(session.failure_reason) ? session.failure_reason : null);

  const steps = [
    { key: 'sent', label: session?.calendar_event_key ? 'Sent by your calendar' : 'Sent from Entomate', at: firsts.sent?.at || null },
    firsts.launch_failed
      ? { key: 'accepted', label: 'Recall refused the bot', at: firsts.launch_failed.at, bad: true }
      : { key: 'accepted', label: 'Accepted by Recall (bot service)', at: firsts.accepted?.at || null },
    { key: 'reached', label: `Started joining ${where}`, at: firsts.reached?.at || firsts.lobby?.at || admittedAt },
    { key: 'lobby', label: `Waited in the ${where} lobby`, at: firsts.lobby?.at || null, optional: true },
    { key: 'admitted', label: 'Admitted to the meeting', at: admittedAt },
    { key: 'recording', label: 'Recording', at: firsts.recording?.at || null },
    { key: 'left', label: firsts.stopped && !firsts.left ? 'Stopped from Entomate' : 'Left the meeting', at: leftAt },
  ];

  let verdict;
  if (firsts.launch_failed) verdict = 'Recall refused the bot, so it never left for the meeting.';
  else if (!firsts.accepted) verdict = 'The bot was never handed to Recall.';
  else if (!steps[2].at) verdict = leftAt || session?.ended_at
    ? `The bot never reached ${where}.`
    : `Recall has the bot, but it has not reached ${where} yet.`;
  else if (!admittedAt && firsts.lobby) verdict = leftAt
    ? `The bot reached the ${where} lobby and waited ${minutes(firsts.lobby.at, leftAt)} min, but nobody admitted it.`
    : `The bot is in the ${where} lobby, waiting to be admitted.`;
  else if (!admittedAt) verdict = `The bot reached ${where} but never got into the meeting.`;
  else if (!firsts.recording) verdict = 'The bot got in but never recorded. The host may not have allowed recording.';
  else verdict = leftAt ? 'The bot got in, recorded, and left.' : 'The bot is in the meeting and recording.';

  const source = recallSeen ? 'Recall status history and our log'
    : hasWebhooks ? 'our log of Recall’s updates'
      : 'launch times only (no status updates from Recall were received)';
  const receipt = {
    sessionId: session?.id || null,
    platform: session?.platform || null,
    title: session?.title || null,
    verdict,
    why,
    steps: steps.filter((s) => !(s.optional && !s.at)),
    source,
    recallUnreachable: recallError ? true : false,
  };
  receipt.text = receiptText(receipt);
  return receipt;
}

/** The receipt as plain text, to paste into an email or a support ticket. */
function receiptText(r) {
  const fmt = (t) => (t ? new Date(t).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '—');
  return [
    `Entomate bot receipt${r.title ? `: ${r.title}` : ''}`,
    `Session ${r.sessionId}`,
    '',
    r.verdict,
    ...(r.why ? [`Why it left: ${r.why}`] : []),
    '',
    ...r.steps.map((s) => `${s.at ? '✓' : '✗'} ${s.label.padEnd(36)} ${fmt(s.at)}`),
    '',
    `Source: ${r.source}${r.recallUnreachable ? ' (Recall could not be reached for its own history)' : ''}.`,
  ].join('\n');
}

module.exports = { buildBotReceipt, receiptText, SUB_CODE_TEXT };
