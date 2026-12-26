/**
 * What the person sees about a bot session: its phase (scheduled, live,
 * processing, ready...) and, once the call ends, the debrief: how far the
 * pipeline got (transcript, summary, action items, audio) and where each
 * piece went. Pure functions over rows from bot_sessions, meetings,
 * action_items and bot_session_attendees, so the Bot page, the meeting page
 * and the "debrief takes focus" watcher all read the same answer.
 *
 * Debug fields (Recall bot id, callback hashes, URLs) never leave here.
 */

'use strict';

const LIVE = new Set(['in_call']);
const JOINING = new Set(['pending', 'launching', 'joining']);

/**
 * @param {object} session  bot_sessions row
 * @param {object|null} meeting  meetings row, null until the transcript is ingested
 * @param {number} [now]
 * @returns {'scheduled'|'joining'|'live'|'processing'|'ready'|'failed'|'stopped'}
 */
function sessionPhase(session, meeting, now = Date.now()) {
  const status = session?.status;
  if (status === 'failed' || status === 'timeout') return 'failed';
  if (LIVE.has(status)) return 'live';
  if (JOINING.has(status)) {
    const joinAt = session.join_at ? new Date(session.join_at).getTime() : 0;
    return joinAt > now + 60 * 1000 ? 'scheduled' : 'joining';
  }
  // completed, or stopped by hand after the bot was in the call
  if (meeting && meeting.summary) return 'ready';
  if (status === 'stopped' && !session.started_at) return 'stopped';
  if (!meeting) {
    const minutes = minutesOf(session);
    if (minutes?.state === 'nothing_heard') return 'stopped';
    if (['failed', 'needs_opt_out'].includes(minutes?.state)) return 'failed';
    if (minutes?.state === 'retrying') return 'processing';
    // Ingest makes the meeting within a minute or two. A bot that never got into the
    // call has nothing to write up. One that recorded is "processing" until the
    // watchdog (rescueStuckMinutes) saves an outcome; past an hour it reads as failed.
    const ended = session.ended_at ? new Date(session.ended_at).getTime() : now;
    if (!wasInCall(session)) return now - ended > 20 * 60 * 1000 ? 'stopped' : 'processing';
    return now - ended > 60 * 60 * 1000 ? 'failed' : 'processing';
  }
  return 'processing';
}

/** live_state.minutes: why a finished run has no meeting (see botOrchestrator.recordMinutesOutcome). */
function minutesOf(session) {
  const m = session?.live_state?.minutes;
  return m && typeof m === 'object' && typeof m.state === 'string' ? m : null;
}

function wasInCall(session) {
  return Boolean(firstEventAt(session, IN_CALL_EVENTS) || session?.live_state?.recordingAt);
}

/**
 * What became of the minutes when there is no meeting: nothing_heard (the bot recorded
 * but nobody spoke), needs_opt_out (held until the organizer says who opted out),
 * failed (they could not be written; Try again), retrying, or null.
 */
function minutesOutcome(session, meeting, phase) {
  if (meeting) return null;
  const m = minutesOf(session);
  if (m?.state === 'nothing_heard') return 'nothing_heard';
  if (m?.state === 'needs_opt_out') return 'needs_opt_out';
  if (m?.state === 'retrying') return 'retrying';
  if (phase === 'failed' && wasInCall(session) && !['failed', 'timeout'].includes(session?.status)) return 'failed';
  return null;
}

const IN_CALL_EVENTS = new Set(['in_call_not_recording', 'in_call_recording']);

/** Earliest time of a logged Recall event matching `names` (its own `at`, else when we got it). */
function firstEventAt(session, names) {
  const events = Array.isArray(session?.events) ? session.events : [];
  const times = events
    .filter((e) => e && names.has(e.event))
    .map((e) => Date.parse(e.at || e.receivedAt))
    .filter(Number.isFinite);
  return times.length ? new Date(Math.min(...times)).toISOString() : null;
}

/**
 * When the bot got into the call (admitted from the lobby), not when it was
 * sent: a bot scheduled the night before would otherwise count the whole night.
 * Falls back to the first recording time, then to the launch time for old rows.
 */
function inCallAt(session) {
  return firstEventAt(session, IN_CALL_EVENTS)
    || session?.live_state?.recordingAt
    || session?.started_at
    || null;
}

/** What has happened so far, oldest first, in words: sent, lobby, admitted, recording. */
const STEP_WORDS = {
  sent: 'Sent',
  joining_call: 'Joining',
  in_waiting_room: 'In the lobby',
  in_call_not_recording: 'Admitted',
  in_call_recording: 'Recording',
  recovered: 'Checked with Recall',
  recording_permission_denied: 'Host refused recording',
  call_ended: 'Left the call',
  minutes_nothing_heard: 'Nobody spoke',
  minutes_retry: 'Retrying the minutes',
  minutes_failed: 'Minutes failed',
  minutes_needs_opt_out: 'Waiting for you: opt-out',
  stopped: 'Stopped'
};
function timeline(session) {
  const events = Array.isArray(session?.events) ? session.events : [];
  const out = [];
  for (const e of events) {
    const label = STEP_WORDS[e?.event];
    const at = e?.event === 'sent' ? (e.receivedAt || null) : (e?.at || e?.receivedAt || null);
    if (!label || !at) continue;
    if (out.length && out[out.length - 1].label === label) continue;
    out.push({ key: e.event, label, at });
  }
  return out.slice(-8);
}

function heardOf(session) {
  const h = session?.live_state?.heard;
  if (!h || typeof h !== 'object' || !h.lastAt) return null;
  return {
    firstAt: h.firstAt || h.lastAt,
    lastAt: h.lastAt,
    lines: Number(h.lines) || 0,
    speakers: Array.isArray(h.speakers) ? h.speakers.filter((x) => typeof x === 'string').slice(0, 12) : []
  };
}

function durationMs(session, meeting) {
  const segs = Array.isArray(meeting?.transcript_segments) ? meeting.transcript_segments : [];
  const lastEnd = segs.reduce((m, s) => Math.max(m, Number(s?.endMs ?? s?.atMs ?? 0) || 0), 0);
  if (lastEnd > 0) return lastEnd;
  if (meeting?.duration_minutes) return meeting.duration_minutes * 60 * 1000;
  const startIso = inCallAt(session);
  const start = startIso ? new Date(startIso).getTime() : 0;
  const end = session?.ended_at ? new Date(session.ended_at).getTime() : 0;
  return start && end > start ? end - start : 0;
}

/** Pipeline steps for the debrief display, in the order they happen. */
function pipeline(session, meeting, actionItems) {
  const ended = ['completed', 'stopped'].includes(session?.status);
  const segs = Array.isArray(meeting?.transcript_segments) ? meeting.transcript_segments : null;
  const job = meeting?.recording_job || {};
  const audio = job.playbackFile
    ? { state: 'done', value: job.bytes ? `${(job.bytes / (1024 * 1024)).toFixed(1)} MB` : 'Saved' }
    : job.audioRemovedAt
      ? { state: 'done', value: 'Removed' }
      : job.source === 'bot'
        ? job.audioCopy?.state === 'copying'
          ? { state: 'working', value: 'Saving' }
          : (Number(job.audioCopy?.attempts) || 0) >= 4
            ? { state: 'done', value: 'At Recall only' }
            : { state: 'working', value: 'Not saved yet' }
        : { state: meeting ? 'working' : 'waiting', value: meeting ? 'Saving' : 'Waiting' };
  return [
    { key: 'left', label: 'Left the call', state: ended ? 'done' : 'waiting', value: ended ? 'Done' : 'In call' },
    {
      key: 'transcript', label: 'Transcript',
      state: segs ? 'done' : ended ? 'working' : 'waiting',
      value: segs ? `${segs.length} lines` : ended ? 'Writing' : 'Waiting'
    },
    {
      key: 'summary', label: 'Summary',
      state: meeting?.summary ? 'done' : segs ? 'working' : 'waiting',
      value: meeting?.summary ? (meeting.summary_template ? titleCase(meeting.summary_template) : 'Done') : segs ? 'Writing' : 'Waiting'
    },
    {
      key: 'actions', label: 'Action items',
      state: meeting?.summary ? 'done' : 'waiting',
      value: meeting?.summary ? String(actionItems.length) : 'Waiting'
    },
    { key: 'audio', label: 'Audio', ...audio }
  ];
}

function titleCase(s) {
  return String(s).replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function speakersOf(meeting) {
  const segs = Array.isArray(meeting?.transcript_segments) ? meeting.transcript_segments : [];
  const names = new Set(segs.map((s) => s?.speaker).filter(Boolean));
  if (names.size) return names.size;
  return Array.isArray(meeting?.attendees) ? meeting.attendees.length : 0;
}

/**
 * The view the app reads for one session.
 * @returns {object}
 */
function buildBotView({ session, meeting = null, actionItems = [], attendees = [], now = Date.now() }) {
  const phase = sessionPhase(session, meeting, now);
  const outcome = minutesOutcome(session, meeting, phase);
  const told = attendees.filter((a) => ['sent', 'skipped'].includes(a.email_status)).length;
  const optedOut = attendees.filter((a) => a.opted_out_at).length;
  const decisions = Array.isArray(meeting?.decisions) ? meeting.decisions.length : 0;
  return {
    sessionId: session.id,
    meetingId: session.meeting_id,
    title: meeting?.title || session.title || null,
    platform: session.platform,
    status: session.status,
    phase,
    joinAt: session.join_at || null,
    startedAt: session.started_at || null,
    // When the bot was admitted to the call; the live timer counts from here.
    inCallAt: phase === 'joining' || phase === 'scheduled' ? null : inCallAt(session),
    recordingSince: firstEventAt(session, new Set(['in_call_recording'])) || session.live_state?.recordingAt || null,
    // Saved proof the bot hears people (from live captions); null until the first words.
    heard: heardOf(session),
    timeline: timeline(session),
    endedAt: session.ended_at || null,
    launchedBy: session.consent_acknowledged_by || null,
    autoJoin: Boolean(session.calendar_event_key),
    // From Recall's in_call_recording / in_call_not_recording; null until Recall says.
    recording: typeof session.live_state?.recording === 'boolean' ? session.live_state.recording : null,
    captionsOn: typeof session.live_state?.captions === 'boolean' ? session.live_state.captions : null,
    // Recall said the bot is in the meeting's lobby and nobody has admitted it yet.
    botName: session.live_state?.botName || 'Meet Mate',
    lobbySince: phase === 'joining' && session.live_state?.lobbyAt ? session.live_state.lobbyAt : null,
    // Why there is no meeting after a recorded call: nothing_heard, needs_opt_out, failed (Try again), retrying.
    minutesOutcome: outcome,
    // { emails, speakers }: who opted out, and the names in the call to choose from.
    optOutQuestion: outcome === 'needs_opt_out' ? minutesOf(session).optOut || null : null,
    failure: phase === 'failed'
      ? (outcome === 'failed' ? 'The bot recorded the call, but Entomate could not write the minutes.'
        : outcome === 'needs_opt_out' ? 'Someone opted out. Say who they were, and the minutes are written without them.'
          : friendlyFailure(session.failure_reason))
      : null,
    meetingReady: Boolean(meeting),
    marks: (Array.isArray(session.marks) ? session.marks : []).map((m) => ({
      id: m.id, atMs: typeof m.atMs === 'number' ? m.atMs : null, quote: m.quote || null, speaker: m.speaker || null, note: m.note || null
    })),
    debrief: phase === 'live' || phase === 'joining' || phase === 'scheduled' ? null : {
      steps: pipeline(session, meeting, actionItems),
      durationMs: durationMs(session, meeting),
      speakers: speakersOf(meeting),
      decisions,
      actionItems: actionItems.length,
      invitees: { total: attendees.length, told, optedOut },
      audioSaved: Boolean(meeting?.recording_job?.playbackFile),
      // Saved, copying, waiting for a retry, or given up (playback then streams Recall's own file).
      audioState: meeting?.recording_job?.playbackFile ? 'saved'
        : meeting?.recording_job?.audioRemovedAt ? 'removed'
          : meeting?.recording_job?.audioCopy?.state === 'copying' ? 'copying'
            : (Number(meeting?.recording_job?.audioCopy?.attempts) || 0) >= 4 ? 'recall_only'
              : meeting?.recording_job?.source === 'bot' ? 'pending' : null
    }
  };
}

/** Recall's raw failure text, turned into something a person can act on. */
function friendlyFailure(reason) {
  const r = String(reason || '').toLowerCase();
  if (!r) return 'The bot could not finish this meeting.';
  if (r.includes('kicked') && r.includes('waiting_room')) return 'The host removed the bot from the lobby.';
  if (r.includes('waiting_room') || r.includes('waiting room')) return 'Nobody admitted the bot from the lobby within 40 minutes.';
  if (r.includes('denied') || r.includes('rejected')) return 'The host did not let the bot in.';
  if ((r.includes('invalid') && r.includes('url')) || r.includes('meeting_url')) return 'The meeting link did not work. Copy the video link from the invite and send the bot again.';
  if (r.includes('meeting_not_found') || r.includes('not found') || r.includes('ended')) return 'The meeting had ended or the link expired.';
  if (r.includes('timeout')) return 'The bot waited too long to be let in.';
  if (r.includes('launch_interrupted')) return 'The server restarted while sending the bot. Send it again.';
  if (r.includes('recall_launch_failed')) return 'The bot could not be started. Try again in a minute.';
  return 'The bot could not finish this meeting.';
}

module.exports = { buildBotView, sessionPhase, minutesOutcome, pipeline, durationMs, friendlyFailure, inCallAt, timeline };
