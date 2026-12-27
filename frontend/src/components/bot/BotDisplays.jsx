/**
 * The bot's live display (in the call) and pipeline display (after it).
 * One Display per screen: a page shows one or the other, never both.
 */

import React, { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Display, Key, Led } from '../bench'
import { admitHelp, askHostMessage, botNameOf, LOBBY_LIMIT_MS, LOBBY_LONG_MS, PLATFORM_LABEL, elapsedMs, formatElapsed, quietWarning, runTitle } from '../../services/botView'

function useNow(active) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [active])
  return now
}

const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

export function countdown(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const days = Math.floor(seconds / 86400)
  if (!days) return formatElapsed(seconds * 1000)
  const hours = String(Math.floor(seconds / 3600) % 24).padStart(2, '0')
  return `${days}d ${hours}:${formatElapsed((seconds % 3600) * 1000)}`
}

/**
 * REC + timer and live captions while live; "Joining" or "Joins at 15:00"
 * before. Presentational: keys come in as `keys`, captions as `captions`.
 * `compact` is the pop-out window's layout. `showCaptions` false: the page lists
 * them below. `host` is who lets the bot in: a name, 'you', or null when unknown.
 * @param {{ view: import('../../services/botView').BotSessionView, canControl: boolean, onStop: () => void, stopping: boolean, onRecordHere?: (() => void) | null, keys?: React.ReactNode, captions?: object | null, paused?: boolean, compact?: boolean, footer?: React.ReactNode, showCaptions?: boolean, host?: string | null }} props
 */
export function BotLiveDisplay({ view, canControl, onStop, stopping, onRecordHere = null, keys = null, captions = null, paused = false, compact = false, footer = null, showCaptions = true, host = null }) {
  const live = view.phase === 'live'
  const inLobby = view.phase === 'joining' && Boolean(view.lobbySince)
  const joinAt = Date.parse(view.joinAt)
  // The server can report "joining" in the minute before the scheduled arrival.
  const timed = Number.isFinite(joinAt) && !inLobby && (view.phase === 'scheduled' || view.phase === 'joining')
  const now = useNow(live || timed || inLobby)
  const countingDown = timed && (view.phase === 'scheduled' || joinAt > now)
  // Paused by you, or in the call without recording (e.g. a Zoom host has not allowed it):
  // never REC unless Recall says it is recording.
  const byYou = Boolean(captions?.pausedByYou)
  const head = live
    ? paused
      ? <><Led tone="ai" /> {byYou ? 'Paused' : 'Not recording'}</>
      : <><Led tone="brand" className="bs-bot-rec" /> REC</>
    : view.phase === 'scheduled'
      ? <><Led tone="off" /> Scheduled for {new Date(view.joinAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' })}</>
      : inLobby
        ? <><Led tone="brand" /> Waiting to be admitted</>
        : <><Led tone="ai" /> Joining</>
  const timer = countingDown ? countdown(joinAt - now) : formatElapsed(live ? elapsedMs(view, now) : inLobby ? now - Date.parse(view.lobbySince) : 0)
  const timerLabel = countingDown ? `Time until scheduled join: ${timer}`
    : live ? `In the call for ${timer}` : inLobby ? `In the lobby for ${timer}` : 'Not recording yet'
  const quiet = live && captions
    ? quietWarning({ startedAt: view.recordingSince || view.inCallAt || view.startedAt, lastLineAt: captions.lastLineAt ?? null, watchingSince: captions.watchingSince ?? null, captionsOn: captions.captionsOn ?? view.captionsOn ?? null, paused }, now)
    : null
  // Recall sent live words and this server refused them: say so instead of "nothing heard".
  const refused = live && captions?.rejectedAt && !captions?.lastLineAt
    ? `Recall is sending live words, but Entomate refused them (last at ${clock(captions.rejectedAt)}), so captions cannot show. The recording itself is safe at Recall.`
    : null
  return (
    <Display className={`bs-bot-disp${compact ? ' is-compact' : ''}`}>
      <div className="bs-bot-disp-head">
        <span className={`bs-lbl bs-bot-disp-state${live && !paused ? ' is-rec' : paused ? ' is-ai' : ''}`}>{head}{!compact && <span className="bs-bot-disp-run"> · {runTitle(view)}</span>}</span>
        <span className="bs-lbl">{compact ? runTitle(view) : PLATFORM_LABEL[view.platform]}</span>
      </div>
      {countingDown && <div className="bs-lbl bs-bot-countdown-label">Time until scheduled join</div>}
      <div className={`bs-bot-clock${countingDown ? ' is-countdown' : live && !paused ? '' : inLobby ? ' is-waiting' : ' is-idle'}`} role="timer" aria-label={timerLabel}>
        {countingDown ? <span>{timer}</span> : timer}
      </div>
      {inLobby && <>
        <p className="bs-bot-disp-note bs-bot-lobby-note">in the lobby. It gives up after {LOBBY_LIMIT_MS / 60_000} minutes.</p>
        <progress className="bs-bot-lobby-bar" aria-hidden="true" max={LOBBY_LIMIT_MS} value={Math.min(LOBBY_LIMIT_MS, now - Date.parse(view.lobbySince))} />
        <p className="bs-bot-lobby-ask" role="alert">
          {host === 'you'
            ? `You host this call. ${admitHelp(view.platform, botNameOf(view))}`
            : `${host || 'The host'} has to let “${botNameOf(view)}” in. Copy a short message and send it to them.`}
        </p>
      </>}
      {live && !paused && (refused || quiet) && (
        <p className="bs-bot-disp-note bs-bot-err" role="alert">{refused || quiet}</p>
      )}
      {live && !compact && <CaptureProof view={view} captions={captions} now={now} />}
      {live && compact && <LastHeardLine view={view} captions={captions} now={now} />}
      {live && captions && !showCaptions ? null : live && captions ? (
        <CaptionList captions={captions} captionsOn={captions.captionsOn ?? view.captionsOn ?? null} paused={paused} byYou={byYou} compact={compact} />
      ) : !compact && (
        !inLobby && <p className="bs-bot-disp-note">
          {live
            ? paused && !byYou ? NOT_RECORDING : 'The bot is in the call and recording. Minutes write themselves when it leaves.'
            : view.phase === 'scheduled'
              ? 'The bot will join automatically at the scheduled time.'
              : `The bot is asking to join as “${botNameOf(view)}”. Let it in from the waiting room if your meeting has one.`}
        </p>
      )}
      {(canControl || inLobby) && (
        <div className="bs-bot-keys">
          {live && canControl && keys}
          {inLobby && host !== 'you' && <AskHostKey view={view} />}
          {inLobby && onRecordHere && now - Date.parse(view.lobbySince) >= LOBBY_LONG_MS && (
            <Key size="sm" onDisplay onClick={onRecordHere}>Record here instead</Key>
          )}
          {canControl && <Key size="sm" onDisplay onClick={onStop} disabled={stopping} className="bs-bot-stop">
            {stopping && <Loader2 className="animate-spin" aria-hidden="true" />}{view.phase === 'scheduled' ? 'Cancel bot' : 'Stop bot'}
          </Key>}
        </div>
      )}
      {footer}
    </Display>
  )
}

/** The newest caption lines, newest last; the region announces new lines politely. */
const NOT_RECORDING = 'The bot is in the call but not recording. On Zoom, the host may need to allow it to record.'

const ago = (ms) => {
  const mins = Math.floor(ms / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  return `${Math.floor(mins / 60)} h ${mins % 60} min ago`
}

/**
 * Proof the bot is doing its job, from what Recall and the live captions told us:
 * when it was admitted, when recording started, when someone was last heard and
 * whose voices it has picked up. Every value is a fact we received, never a guess.
 */
/**
 * One tap for a ready-made "please admit my notetaker" message: the phone's share
 * sheet where there is one (text, WhatsApp, Slack...), the clipboard otherwise.
 */
export function AskHostKey({ view }) {
  return <SendToHostKey variant="primary" text={askHostMessage(view)}>Ask the host to admit it</SendToHostKey>
}

/**
 * Shares or copies a ready-made message for the host. Entomate never sends it itself; `onSent` says it was copied or shared.
 * @param {{ text: string, children: React.ReactNode, onDisplay?: boolean, variant?: 'plain' | 'primary', onSent?: () => void }} props
 */
export function SendToHostKey({ text, children, onDisplay = false, variant, onSent }) {
  const [done, setDone] = useState(null)
  const ask = async () => {
    try {
      if (typeof navigator.share === 'function' && window.matchMedia?.('(pointer: coarse)').matches) {
        await navigator.share({ text })
        setDone('Shared')
        onSent?.()
        return
      }
      await navigator.clipboard.writeText(text)
      setDone('Copied. Paste it to the host in a text or the meeting chat.')
      onSent?.()
    } catch (err) {
      if (err?.name === 'AbortError') return
      setDone(`Copy this to the host: ${text}`)
    }
  }
  return (
    <div className="bs-bot-askhost">
      <Key size="sm" variant={variant} onDisplay={onDisplay} onClick={ask}>{children}</Key>
      {done && <p className={onDisplay ? 'bs-bot-disp-note' : 'bs-sub'} role="status">{done}</p>}
    </div>
  )
}

function CaptureProof({ view, captions, now }) {
  const heard = captions?.heard || view.heard || null
  const lastAt = captions?.lastLineAt || heard?.lastAt || null
  const lastMs = lastAt ? Date.parse(lastAt) : NaN
  const fresh = Number.isFinite(lastMs) && now - lastMs < 2 * 60 * 1000
  const voices = heard?.speakers?.length ? heard.speakers : [...new Set((captions?.lines || []).filter((l) => !l.hidden && l.speaker).map((l) => l.speaker))]
  const captionsOn = captions?.captionsOn ?? view.captionsOn ?? null
  return (
    <dl className="bs-bot-proof" aria-label="What the bot has done so far">
      <div>
        <dt className="bs-lbl">In the call</dt>
        <dd>{view.inCallAt ? `since ${clock(view.inCallAt)}` : 'Not yet'}</dd>
      </div>
      <div>
        <dt className="bs-lbl">Recording</dt>
        <dd>{view.recording === false ? 'Not recording' : view.recordingSince ? `since ${clock(view.recordingSince)}` : view.recording ? 'Yes' : 'Waiting for Recall'}</dd>
      </div>
      <div>
        <dt className="bs-lbl">Last heard</dt>
        <dd className={fresh ? 'is-fresh' : undefined}>
          {Number.isFinite(lastMs) ? <>{fresh && <Led tone="live" />} {clock(lastAt)} · {ago(now - lastMs)}</> : captionsOn === false ? 'Captions off' : 'No words yet'}
        </dd>
      </div>
      <div>
        <dt className="bs-lbl">Voices heard</dt>
        <dd>{voices.length ? voices.slice(0, 4).join(', ') + (voices.length > 4 ? ` +${voices.length - 4}` : '') : '—'}</dd>
      </div>
    </dl>
  )
}

/** The pop-out's one line of proof: when someone was last heard, and who. */
function LastHeardLine({ view, captions, now }) {
  const heard = captions?.heard || view.heard || null
  const lastAt = captions?.lastLineAt || heard?.lastAt || null
  const lastMs = lastAt ? Date.parse(lastAt) : NaN
  const lastLine = captions?.lines?.length ? captions.lines[captions.lines.length - 1] : null
  const who = lastLine && !lastLine.hidden ? lastLine.speaker : null
  const fresh = Number.isFinite(lastMs) && now - lastMs < 2 * 60 * 1000
  return (
    <p className={`bs-lbl bs-bot-pop-heard${fresh ? ' is-fresh' : ''}`}>
      {Number.isFinite(lastMs)
        ? <>{fresh && <Led tone="live" />} Last heard {clock(lastAt)}{who ? ` · ${who}` : ''} · {ago(now - lastMs)}</>
        : 'No words heard yet'}
    </p>
  )
}

/** The last few lines of the call; `plain` is the same list on the page instead of the display. */
export function CaptionList({ captions, captionsOn = null, paused, byYou = true, compact = false, plain = false }) {
  const lines = captions.lines.slice(compact ? -4 : -6)
  const boxRef = useRef(null)
  const lastSeq = lines.length ? lines[lines.length - 1].seq : 0
  // Keep the newest line in view inside the box (never scroll the page).
  useEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight }, [lastSeq])
  return (
    <div className={`bs-bot-caps${plain ? ' is-plain' : ''}`} ref={boxRef} aria-live="polite" aria-label="Live captions">
      {lines.length === 0 ? (
        <p className="bs-bot-cap-empty">
          {paused ? (byYou ? 'Recording is paused. Nothing is recorded or captioned until you resume.' : NOT_RECORDING)
            : captions.available || captionsOn === true ? 'Listening. Captions appear here a second or two after someone speaks.'
              : captionsOn === false ? 'Live captions are off for this bot. Recall still records, and the full transcript arrives after the call.'
                : 'Live captions start with the next bot you send.'}
        </p>
      ) : lines.map((l) => (
        <p key={l.key || l.seq} className={`bs-bot-cap${l.hidden ? ' is-hidden' : ''}`}>
          <span className="bs-bot-cap-t">{l.atMs != null ? formatElapsed(l.atMs) : ''}</span>
          <span>{l.speaker && <b>{l.speaker}</b>} {l.text}</span>
        </p>
      ))}
      {paused && lines.length > 0 && <p className="bs-bot-cap-empty">{byYou ? 'Paused. Nothing is recorded until you resume.' : NOT_RECORDING}</p>}
    </div>
  )
}

const STEP_TONE = { done: 'live', working: 'ai', waiting: 'off' }

/** "The bot left": the pipeline (left the call, transcript, summary, actions, audio). */
export function BotPipelineDisplay({ view, onDismiss, plain = false }) {
  const steps = view.debrief?.steps || []
  const ready = view.phase === 'ready'
  // On the meeting page the tape is the screen's one display, so the debrief is a plain ruled strip.
  const Box = plain ? 'div' : Display
  return (
    <Box className={plain ? 'bs-bot-pipe-plain' : 'bs-bot-disp bs-bot-pipe-disp'}>
      <div className="bs-bot-disp-head">
        <span className={`bs-lbl bs-bot-disp-state ${ready ? 'is-live' : 'is-ai'}`}>
          <Led tone={ready ? 'live' : 'ai'} />{' '}
          {ready ? 'The bot left · everything it caught is on this page' : 'The bot left · writing the minutes'}
        </span>
        {onDismiss && <Key size="sm" onDisplay={!plain} onClick={onDismiss}>Dismiss</Key>}
      </div>
      <ol className="bs-bot-pipe">
        {steps.map((s) => (
          <li key={s.key} className={`bs-bot-step is-${s.state}`}>
            <span className="bs-lbl"><Led tone={STEP_TONE[s.state]} /> {s.label}</span>
            <b>{s.key === 'left' && s.state === 'done' && view.debrief?.durationMs ? formatElapsed(view.debrief.durationMs) : s.value}</b>
          </li>
        ))}
      </ol>
    </Box>
  )
}
