/**
 * View logic for the bot flow (Bot page, meeting-page live view and debrief,
 * and the watcher that moves the app to a debrief when a call ends). Pure
 * functions over the backend's bot view (backend/services/botView.js).
 */

import type { SignalTone } from '../components/bench'

export type BotPhase = 'scheduled' | 'joining' | 'live' | 'processing' | 'ready' | 'failed' | 'stopped'
export type StepState = 'done' | 'working' | 'waiting'

export interface BotStep {
  key: 'left' | 'transcript' | 'summary' | 'actions' | 'audio'
  label: string
  state: StepState
  value: string
}

export interface BotDebrief {
  steps: BotStep[]
  durationMs: number
  speakers: number
  decisions: number
  actionItems: number
  invitees: { total: number; told: number; optedOut: number }
  audioSaved: boolean
}

export interface BotSessionView {
  sessionId: string
  meetingId: string
  title: string | null
  platform: 'meet' | 'zoom' | 'teams'
  status: string
  phase: BotPhase
  joinAt: string | null
  startedAt: string | null
  endedAt: string | null
  launchedBy: string | null
  autoJoin: boolean
  /** Recall says the bot is recording (true) or in the call without recording (false); null until it says. */
  recording?: boolean | null
  /** Live captions were set up for this bot at launch; null for bots sent before this was saved. */
  captionsOn?: boolean | null
  /** When Recall said the bot reached the lobby and is waiting to be admitted; null otherwise. */
  lobbySince?: string | null
  failure: string | null
  meetingReady: boolean
  marks: BotMark[]
  debrief: BotDebrief | null
}

export interface BotMark {
  id: string
  atMs: number | null
  quote: string | null
  speaker: string | null
  note: string | null
}

export interface CaptionLine {
  seq: number
  atMs: number | null
  endMs: number | null
  speaker: string | null
  text: string
  hidden: boolean
}

export const PLATFORM_LABEL: Record<BotSessionView['platform'], string> = {
  meet: 'Google Meet',
  zoom: 'Zoom',
  teams: 'Microsoft Teams',
}

/** LED tone + word for a phase (live = phosphor, scheduled = off, done = mint). */
export function phaseSignal(phase: BotPhase, inLobby = false): { tone: SignalTone; word: string } {
  switch (phase) {
    case 'live': return { tone: 'live', word: 'Recording' }
    case 'joining': return inLobby ? { tone: 'brand', word: 'Waiting to be admitted' } : { tone: 'ai', word: 'Joining' }
    case 'scheduled': return { tone: 'off', word: 'Scheduled' }
    case 'processing': return { tone: 'ai', word: 'Writing minutes' }
    case 'ready': return { tone: 'mint', word: 'Debrief ready' }
    case 'failed': return { tone: 'brand', word: 'Failed' }
    case 'stopped': return { tone: 'off', word: 'Stopped' }
  }
}

/** The name the bot uses in the meeting, so the host knows whom to admit. */
export const BOT_DISPLAY_NAME = 'Meet Mate'

export const isActive = (phase: BotPhase): boolean => phase === 'live' || phase === 'joining'

/** "23:41", or "1:02:05" past an hour. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/** Time in the call so far (live) or the call's length (after). */
export function elapsedMs(view: Pick<BotSessionView, 'startedAt' | 'endedAt'>, now = Date.now()): number {
  if (!view.startedAt) return 0
  const start = Date.parse(view.startedAt)
  const end = view.endedAt ? Date.parse(view.endedAt) : now
  return Number.isFinite(start) && end > start ? end - start : 0
}

/** Title for a bot run: its own name, else "<Platform> meeting". */
export function runTitle(view: Pick<BotSessionView, 'title' | 'platform'>): string {
  return view.title || `${PLATFORM_LABEL[view.platform] || 'Online'} meeting`
}

/** Fired on window after a launch, so the watcher starts polling at once. */
export const BOT_LAUNCHED_EVENT = 'entomate:bot-launched'

export const meetingPath = (meetingId: string): string => `/meetings/${meetingId}?debrief=1`

// ── Debrief notifications ───────────────────────────────────────────

export const SEEN_KEY = 'entomate.bot.debriefSeen'
const NOTICE_WINDOW_MS = 12 * 60 * 60 * 1000

export function readSeen(storage: Pick<Storage, 'getItem'> | null): string[] {
  try {
    const raw = storage?.getItem(SEEN_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function markSeen(storage: Pick<Storage, 'getItem' | 'setItem'> | null, sessionId: string): void {
  try {
    const next = [sessionId, ...readSeen(storage).filter((s) => s !== sessionId)].slice(0, 50)
    storage?.setItem(SEEN_KEY, JSON.stringify(next))
  } catch {
    /* Private browsers may not retain the notification across sessions. */
  }
}

/**
 * The newest unseen, saved debrief from the user's bot runs in the last 12 hours.
 */
export function debriefToNotify(
  sessions: ReadonlyArray<BotSessionView>,
  opts: { userId: string | null; seen: ReadonlyArray<string>; now?: number },
): BotSessionView | null {
  const now = opts.now ?? Date.now()
  return sessions.find((s) =>
    s.phase === 'ready' && s.meetingReady
    && (!opts.userId || !s.launchedBy || s.launchedBy === opts.userId)
    && !opts.seen.includes(s.sessionId)
    && s.endedAt != null
    && now - Date.parse(s.endedAt) < NOTICE_WINDOW_MS,
  ) || null
}

/** Very long calls have a longer read-back before they count as delayed. */
export function isDebriefDelayed(view: BotSessionView, now = Date.now()): boolean {
  if (view.phase !== 'processing' || !view.endedAt) return false
  const limit = Math.max(10 * 60_000, elapsedMs(view, now) * 0.03 + 2 * 60_000)
  return now - Date.parse(view.endedAt) >= limit
}

/** No captions for this long, while the bot should be hearing people, earns a warning. */
export const QUIET_WARN_MS = 2 * 60 * 1000

export interface QuietInput {
  startedAt: string | null
  lastLineAt: string | null
  /** When this server started collecting captions (lines from before a restart are gone). */
  watchingSince: string | null
  captionsOn: boolean | null
  paused: boolean
}

/**
 * "The bot hears nothing": live, recording, captions on, and no caption line for two
 * minutes. Without captions there is no way to tell, so no warning (never a false alarm).
 */
export function quietWarning(input: QuietInput, now = Date.now()): string | null {
  if (input.paused) return null
  if (input.captionsOn !== true && !input.lastLineAt) return null
  const times = [input.startedAt, input.lastLineAt, input.watchingSince]
    .map((t) => (t ? Date.parse(t) : NaN))
    .filter((t) => Number.isFinite(t))
  if (!times.length) return null
  const quietMs = now - Math.max(...times)
  if (quietMs < QUIET_WARN_MS) return null
  const mins = Math.floor(quietMs / 60000)
  return `Nothing heard for ${mins} minute${mins === 1 ? '' : 's'}. If people are talking, the bot may not be hearing the call. Check that it is still in the meeting.`
}

export type BotNoticeKey = 'joining' | 'lobby' | 'in_call' | 'recording' | 'not_recording' | 'left' | 'failed'

export interface BotNotice {
  key: BotNoticeKey
  title: string
  message: string
  color: 'phosphor' | 'amber' | 'mint' | 'crimson'
}

/**
 * Where the bot is right now, as a short update for the person who sent it:
 * on its way, waiting in the lobby, in the meeting, recording, left, failed.
 * Null for states that need no update (scheduled, stopped; "debrief ready" has its own).
 */
export function botStatusNotice(view: BotSessionView): BotNotice | null {
  const name = runTitle(view)
  switch (view.phase) {
    case 'joining':
      return view.lobbySince
        ? { key: 'lobby', title: 'Bot waiting to be admitted', message: `${name}: ask the host to admit “${BOT_DISPLAY_NAME}”.`, color: 'amber' }
        : { key: 'joining', title: 'Bot on its way', message: `${BOT_DISPLAY_NAME} is joining ${name}.`, color: 'phosphor' }
    case 'live':
      if (view.recording === true) return { key: 'recording', title: 'Bot recording', message: `${BOT_DISPLAY_NAME} is in ${name} and recording.`, color: 'mint' }
      if (view.recording === false) return { key: 'not_recording', title: 'Bot in the meeting, not recording', message: `${name}: recording is paused, or the host has not allowed it yet.`, color: 'amber' }
      return { key: 'in_call', title: 'Bot in the meeting', message: `${BOT_DISPLAY_NAME} joined ${name}.`, color: 'phosphor' }
    case 'processing':
      return { key: 'left', title: 'Bot left the meeting', message: `${name}: writing the minutes now.`, color: 'phosphor' }
    case 'failed':
      return { key: 'failed', title: 'Bot did not make it', message: view.failure || `${BOT_DISPLAY_NAME} could not finish ${name}.`, color: 'crimson' }
    default:
      return null
  }
}

/**
 * Updates to show since the last check: a session whose state changed, or a new
 * session. The first check only records where things stand, so opening the app
 * does not replay old news. Only the person's own bots (or bots with no sender).
 */
export function botNoticesToShow(
  sessions: ReadonlyArray<BotSessionView>,
  last: Map<string, BotNoticeKey | null> | null,
  userId: string | null,
): { notices: Array<{ sessionId: string; meetingId: string; notice: BotNotice }>; next: Map<string, BotNoticeKey | null> } {
  const next = new Map<string, BotNoticeKey | null>()
  const notices: Array<{ sessionId: string; meetingId: string; notice: BotNotice }> = []
  for (const s of sessions) {
    const notice = botStatusNotice(s)
    next.set(s.sessionId, notice?.key ?? null)
    if (!last || !notice) continue
    if (userId && s.launchedBy && s.launchedBy !== userId) continue
    if (last.get(s.sessionId) !== notice.key) notices.push({ sessionId: s.sessionId, meetingId: s.meetingId, notice })
  }
  return { notices, next }
}
