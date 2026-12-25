/**
 * Meeting-page parts for bot meetings.
 *
 * BotDebrief: the band at the top of a bot meeting after the call: the
 * pipeline display, the figures, and where each piece went. It shows when
 * opened from a debrief link (?debrief=1) or for a day after the call
 * until dismissed.
 *
 * BotMeetingPending: the meeting page before the meeting exists (the bot is
 * still in the call, or the minutes are being written). It polls and hands
 * over to the real meeting the moment it's saved.
 */

import React, { useCallback, useEffect, useState } from 'react'
import PageSkeleton from '../PageSkeleton'
import { Link, useNavigate } from 'react-router-dom'
import { botsApi } from '../../services/api'
import { Breadcrumbs, Key, Select, Signal, TitleRule } from '../bench'
import { BotPipelineDisplay } from './BotDisplays'
import TimecodeButton from '../meetings/TimecodeButton'
import BotLive from './BotLive'
import DebriefLoader from './DebriefLoader'
import { formatElapsed, isActive, isDebriefDelayed, markSeen, runSignal, runTitle } from '../../services/botView'

const DAY_MS = 24 * 60 * 60 * 1000
const dismissKey = (meetingId) => `entomate.bot.debriefDismissed.${meetingId}`

/** How long the bot was in the call, as words, or null when unknown. */
function recordedFor(view) {
  const ms = view.debrief?.durationMs
  if (!(ms > 0)) return null
  const min = Math.max(1, Math.round(ms / 60000))
  return min < 60 ? `${min} min` : formatElapsed(ms)
}

function storage() {
  try { return window.localStorage } catch { return null }
}

const NOT_THERE = '__not_there__'

/** Who each opted-out invitee was in the call. The minutes wait for this answer. */
function OptOutQuestion({ question, canAnswer, busy, onAnswer }) {
  const [picks, setPicks] = useState({})
  const { emails, speakers } = question
  const options = [
    ...speakers.map((name) => ({ value: name, label: name })),
    { value: NOT_THERE, label: 'They were not in the call' },
  ]
  if (!canAnswer) {
    return <p>Someone opted out of this recording. The minutes are waiting for a workspace admin to say who they were in the call.</p>
  }
  return (
    <div className="bs-optout-question">
      <p>Someone opted out, and we can’t tell which voice is theirs. Choose their name and their words are left out. Nothing is written until you answer.</p>
      {emails.map((email) => (
        <Select key={email} label={`Who was ${email}?`} placeholder={`Who was ${email}?`} options={options}
          value={picks[email] ?? null} onChange={(v) => setPicks((p) => ({ ...p, [email]: v }))} />
      ))}
      <Key variant="primary" disabled={busy || emails.some((e) => !picks[e])}
        onClick={() => onAnswer(emails.map((email) => ({ email, speakers: picks[email] === NOT_THERE ? [] : [picks[email]] })))}>
        {busy ? 'Writing the minutes…' : 'Write the minutes without them'}
      </Key>
    </div>
  )
}

/** The session behind a meeting, re-read every `everyMs` while `poll` says so. */
export function useBotSession(meetingId, { poll } = {}) {
  const [state, setState] = useState({ view: null, canControl: false, loaded: false })
  const load = useCallback(async () => {
    try {
      const res = await botsApi.forMeeting(meetingId)
      setState({ view: res?.session || null, canControl: Boolean(res?.canControl), loaded: true })
    } catch {
      setState((s) => ({ ...s, loaded: true }))
    }
  }, [meetingId])
  useEffect(() => { load() }, [load])
  const everyMs = poll ? poll(state.view) : 0
  useEffect(() => {
    if (!everyMs) return undefined
    const t = window.setInterval(load, everyMs)
    return () => window.clearInterval(t)
  }, [everyMs, load])
  return { ...state, reload: load }
}

export function BotDebrief({ meetingId, forced, onOpenTab, onMinutesReady, onJump, plays = false }) {
  const { view } = useBotSession(meetingId, {
    poll: (v) => (v && v.phase === 'processing' ? 5000 : 0),
  })
  const [dismissed, setDismissed] = useState(() => storage()?.getItem(dismissKey(meetingId)) === '1')

  useEffect(() => {
    if (view?.sessionId && view.phase === 'ready' && view.meetingReady) markSeen(storage(), view.sessionId)
  }, [view?.sessionId, view?.phase, view?.meetingReady])

  // The page loaded while the summary was still writing: re-read it once it lands.
  const [sawProcessing, setSawProcessing] = useState(false)
  useEffect(() => {
    if (view?.phase === 'processing') setSawProcessing(true)
    else if (view?.phase === 'ready' && sawProcessing) { setSawProcessing(false); onMinutesReady?.() }
  }, [view?.phase, sawProcessing, onMinutesReady])

  if (!view?.debrief || dismissed) return null
  const recent = view.endedAt && Date.now() - Date.parse(view.endedAt) < DAY_MS
  if (!forced && !recent) return null

  const d = view.debrief
  const dismiss = () => {
    try { storage()?.setItem(dismissKey(meetingId), '1') } catch { /* fine */ }
    setDismissed(true)
  }
  const audio = d.steps.find((s) => s.key === 'audio')
  return (
    <section className="bs-bot-debrief" aria-label="Bot debrief">
      {view.phase === 'processing'
        ? <DebriefLoader view={view} plain />
        : <BotPipelineDisplay view={view} onDismiss={dismiss} plain />}
      <dl className="bs-bot-figs">
        <div><dt className="bs-lbl">Duration</dt><dd>{formatElapsed(d.durationMs)}</dd></div>
        <div><dt className="bs-lbl">Speakers</dt><dd>{d.speakers}</dd></div>
        <div><dt className="bs-lbl">Decisions</dt><dd>{d.decisions}</dd></div>
        <div><dt className="bs-lbl">Action items</dt><dd>{d.actionItems}</dd></div>
        {d.invitees.total > 0 && <div><dt className="bs-lbl">Invitees told</dt><dd>{d.invitees.told}/{d.invitees.total}</dd></div>}
      </dl>
      <ul className="bs-bot-went" aria-label="Where it went">
        <li><span className="bs-lbl">Meeting</span><span>Saved here, in <Link to="/meetings">Meetings</Link></span></li>
        <li>
          <span className="bs-lbl">Audio</span>
          <span>{d.audioSaved ? `${formatElapsed(d.durationMs)} · plays on the tape`
            : d.audioState === 'copying' ? 'Saving a copy from Recall now'
              : d.audioState === 'pending' ? 'Not saved yet. Entomate retries every 10 minutes.'
                : d.audioState === 'recall_only' ? 'Could not be copied. Plays from Recall for about a week.'
                  : d.audioState === 'removed' ? 'Removed' : audio?.state === 'done' ? 'Plays on the tape' : 'Saving'}</span>
        </li>
        <li>
          <span className="bs-lbl">Tasks</span>
          <span>
            {d.actionItems > 0
              ? <><button type="button" className="bs-linkbtn" onClick={() => onOpenTab?.('actions')}>{d.actionItems} action {d.actionItems === 1 ? 'item' : 'items'}</button> in the minutes and in <Link to="/tasks">Tasks</Link></>
              : 'No action items in this call'}
          </span>
        </li>
        {d.invitees.total > 0 && (
          <li>
            <span className="bs-lbl">Invitees</span>
            <span>{d.invitees.told} of {d.invitees.total} told{d.invitees.optedOut > 0 && ` · ${d.invitees.optedOut} opted out, left out of the transcript`}</span>
          </li>
        )}
      </ul>
      {view.marks?.length > 0 && (
        <div className="bs-bot-marks">
          <span className="bs-lbl">Marked in the call · {view.marks.length}</span>
          <ul>
            {view.marks.map((m) => (
              <li key={m.id}>
                <span className="bs-bot-mark-main">
                  {m.quote ? <>“{m.quote}”</> : m.note || 'Marked moment'}
                  {m.speaker && <span className="bs-bot-mark-who">{m.speaker}</span>}
                </span>
                {onJump && m.atMs != null && <TimecodeButton atMs={m.atMs} onJump={onJump} plays={plays} label={`Play the marked moment`} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** The meeting page while there is no meeting yet: live, writing, or what went wrong. */
export function BotMeetingPending({ meetingId, onReady, notFound }) {
  const navigate = useNavigate()
  const { view, canControl, loaded, reload } = useBotSession(meetingId, {
    poll: (v) => (!v ? 0 : isActive(v.phase) ? 4000 : (v.phase === 'scheduled' || (v.phase === 'processing' && !isDebriefDelayed(v))) ? 5000 : 0),
  })
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState(null)
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    if (view?.meetingReady) onReady()
  }, [view?.meetingReady, onReady])

  if (!loaded) {
    return <PageSkeleton page="meeting-detail" />
  }
  if (!view) return notFound
  const delayed = isDebriefDelayed(view)
  const missing = view.phase === 'ready'
  if (delayed || missing) {
    return (
      <div className="bs-mtg bs-mtg-detail">
        <TitleRule title={runTitle(view)} crumbs={<Breadcrumbs current={runTitle(view)} />} />
        <div className="bs-mtg-empty">
          <p className="bs-h3">{delayed ? 'The minutes are taking longer than expected.' : 'The meeting record is unavailable.'}</p>
          <p className="bs-bot-note">
            {delayed
              ? 'Entomate checks again every 10 minutes and tries up to three times. If it still cannot write them, this page says so and offers Try again.'
              : 'Check again for the minutes, or return to your meeting list.'}
          </p>
          <div className="flex flex-wrap gap-3">
            <Key onClick={() => { void reload(); void onReady() }}>Check again</Key>
            <Link to="/meetings" className="bs-key">Back to meetings</Link>
          </div>
        </div>
      </div>
    )
  }

  const stop = async () => {
    setStopping(true)
    setStopError(null)
    try {
      await botsApi.stop(view.sessionId, 'manual_stop_from_meeting_page')
      await reload()
    } catch {
      setStopError('The bot could not be stopped. Try again, or remove it from the call.')
    } finally {
      setStopping(false)
    }
  }

  const retryMinutes = async () => {
    setRetrying(true)
    setStopError(null)
    try {
      await botsApi.retryMinutes(view.sessionId)
    } catch {
      setStopError('The minutes could not be written. Try again in a few minutes, or see what happened under Bot › Past bots.')
    } finally {
      setRetrying(false)
      await reload()
      void onReady()
    }
  }

  const answerOptOuts = async (choices) => {
    setRetrying(true)
    setStopError(null)
    try {
      await botsApi.answerOptOuts(view.sessionId, choices)
    } catch {
      setStopError('The minutes could not be written. Your answer is saved; try again in a few minutes.')
    } finally {
      setRetrying(false)
      await reload()
      void onReady()
    }
  }

  const sig = runSignal(view)
  const meta = (
    <>
      <Signal tone={sig.tone}>{sig.word}</Signal>
    </>
  )
  return (
    <div className="bs-mtg bs-mtg-detail">
      <TitleRule title={runTitle(view)} crumbs={<Breadcrumbs current={runTitle(view)} />} meta={meta} />
      <div className="bs-cell">
        {isActive(view.phase) || view.phase === 'scheduled'
          ? <><BotLive view={view} canControl={canControl} onStop={stop} stopping={stopping} />
            {isActive(view.phase) && <p><Key onClick={() => navigate(`/bot/live/${view.sessionId}`)}>Open on the Bot page</Key></p>}</>
          : view.phase === 'processing'
            ? <DebriefLoader view={view} />
            : (
              view.minutesOutcome === 'needs_opt_out' && view.optOutQuestion ? (
                <OptOutQuestion question={view.optOutQuestion} canAnswer={canControl} busy={retrying} onAnswer={answerOptOuts} />
              ) : view.minutesOutcome === 'failed' ? (
                <div className="bs-bot-ended">
                  <p className="bs-h3">{view.failure}</p>
                  <p className="bs-bot-note">
                    The recording is still with Recall. Try again to write the minutes from it.
                    {recordedFor(view) && ` The bot was in the call for ${recordedFor(view)}.`}
                  </p>
                  {canControl && <Key variant="primary" onClick={retryMinutes} disabled={retrying}>{retrying ? 'Writing the minutes…' : 'Try again'}</Key>}
                </div>
              ) : (
                <div className="bs-bot-ended">
                  <p className="bs-h3">
                    {view.minutesOutcome === 'nothing_heard' ? 'Nobody spoke, so there are no minutes.'
                      : view.phase === 'failed' ? view.failure : 'The bot left without anything to write up.'}
                  </p>
                  <p className="bs-bot-note">
                    {view.minutesOutcome === 'nothing_heard'
                      ? `The bot was in the call${recordedFor(view) ? ` for ${recordedFor(view)}` : ''} and recorded, but heard no speech. If people did talk, check that the meeting's audio reached the bot.`
                      : view.phase === 'failed'
                        ? 'Nothing was recorded. Send the bot again once the meeting is open.'
                        : 'Nobody spoke while it was in the call, or it was stopped before the meeting began.'}
                  </p>
                  {canControl && <Key variant="primary" onClick={() => navigate('/bot?send=now')}>Send the bot again</Key>}
                </div>
              )
            )}
        {stopError && <p className="bs-bot-note bs-bot-err" role="alert">{stopError}</p>}
      </div>
      {isActive(view.phase) && (
        <div className="bs-cell bs-bot-pending">
          <p className="bs-h3">Minutes write themselves when the call ends.</p>
          <p className="bs-bot-note">The transcript, summary, decisions and action items arrive about a minute after the bot leaves. This page turns into the meeting on its own.</p>
        </div>
      )}
    </div>
  )
}
