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
  /** saved | copying | pending (retrying) | recall_only | removed; null when not a bot recording. */
  audioState?: 'saved' | 'copying' | 'pending' | 'recall_only' | 'removed' | null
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
  /** When the bot was admitted to the call (not when it was sent); null before. */
  inCallAt?: string | null
  /** When Recall first said the bot is recording. */
  recordingSince?: string | null
  /** Saved proof the bot hears people (from live captions); null until the first words. */
  heard?: BotHeard | null
  /** What happened so far in words (Sent, In the lobby, Admitted, Recording), oldest first. */
  timeline?: BotTimelineStep[]
  endedAt: string | null
  launchedBy: string | null
  autoJoin: boolean
  /** Recall says the bot is recording (true) or in the call without recording (false); null until it says. */
  recording?: boolean | null
  /** Live captions were set up for this bot at launch; null for bots sent before this was saved. */
  captionsOn?: boolean | null
  /** When Recall said the bot reached the lobby and is waiting to be admitted; null otherwise. */
  lobbySince?: string | null
  /** The name the bot uses in the meeting (the workspace's choice, or Meet Mate). */
  botName?: string
  failure: string | null
  /** Why a bot that never got into its call missed it; null when it got in or is still out. */
  missed?: string | null
  /** Past bots only: when it was sent, and when it was archived. */
  createdAt?: string | null
  archivedAt?: string | null
  /** Why a recorded call has no meeting: nobody spoke, the minutes failed (Try again), or a retry is running. */
  minutesOutcome?: 'nothing_heard' | 'needs_opt_out' | 'failed' | 'retrying' | null
  /** Who opted out but could not be matched to a voice, and the names to choose from. */
  optOutQuestion?: { emails: string[]; speakers: string[] } | null
  meetingReady: boolean
  marks: BotMark[]
  debrief: BotDebrief | null
}

export interface BotHeard {
  firstAt: string
  lastAt: string
  lines: number
  speakers: string[]
}

export interface BotTimelineStep {
  key: string
  label: string
  at: string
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

/** LED tone + word for one run, saying why a recorded call has no minutes. */
export function runSignal(view: Pick<BotSessionView, 'phase' | 'lobbySince' | 'minutesOutcome'>): { tone: SignalTone; word: string } {
  if (view.minutesOutcome === 'nothing_heard') return { tone: 'off', word: 'Nobody spoke' }
  if (view.minutesOutcome === 'needs_opt_out') return { tone: 'brand', word: 'Needs you' }
  if (view.minutesOutcome === 'failed') return { tone: 'brand', word: 'Minutes failed' }
  if (view.minutesOutcome === 'retrying') return { tone: 'ai', word: 'Retrying minutes' }
  return phaseSignal(view.phase, Boolean(view.lobbySince))
}

/** The default name the bot uses in the meeting, so the host knows whom to admit. */
export const BOT_DISPLAY_NAME = 'Meet Mate'

/** This bot's name in its meeting. */
export const botNameOf = (view: Pick<BotSessionView, 'botName'>): string => view.botName || BOT_DISPLAY_NAME

/** A recording bot with no words reaching Entomate for this long gets a "hears nothing" update. */
export const SILENT_NOTICE_MS = 10 * 60 * 1000

/** Minutes since the last proof the bot hears the call, when it is recording with captions on. */
export function silentForMs(view: BotSessionView, now = Date.now()): number | null {
  if (view.phase !== 'live' || view.recording !== true || view.captionsOn !== true) return null
  const times = [view.heard?.lastAt, view.recordingSince].map((t) => (t ? Date.parse(t) : NaN)).filter(Number.isFinite)
  if (!times.length) return null
  return now - Math.max(...times)
}

/** A ready-to-send message asking the host to let the bot in. */
export function askHostMessage(view: BotSessionView): string {
  return `Hi! My notetaker "${botNameOf(view)}" is waiting in the lobby${view.title ? ` of ${view.title}` : ''}. Could you click Admit? It takes notes for me. Thanks!`
}

/** A message to send before the meeting, so the host expects the bot and lets it in. */
export function hostHeadsUp(title: string, botName?: string | null): string {
  return `Hi! My notetaker "${botName || BOT_DISPLAY_NAME}" will join ${title ? `"${title}"` : 'our meeting'} to take notes for me. If it lands in the waiting room, could you click Admit? If you would rather not have it there, just tell me. Thanks!`
}

/** After this long in the lobby the host has probably not noticed: offer to record here instead. */
export const LOBBY_LONG_MS = 2 * 60 * 1000

/** How long the bot waits in a lobby before it gives up (Recall's waiting_room_timeout). */
export const LOBBY_LIMIT_MS = 40 * 60 * 1000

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

/**
 * Time in the call so far (live) or the call's length (after), counted from
 * when the bot was admitted: a bot scheduled the night before must not count the night.
 */
export function elapsedMs(view: Pick<BotSessionView, 'startedAt' | 'endedAt'> & { inCallAt?: string | null }, now = Date.now()): number {
  const from = view.inCallAt || view.startedAt
  if (!from) return 0
  const start = Date.parse(from)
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
export const QUIET_WARN_MS = 10 * 60 * 1000 // same as the "hears nothing" alert: early arrivals and late joiners mean quiet starts

export interface QuietInput {
  /** When listening began: the bot's recording start (or admission), never the send time. */
  startedAt: string | null
  lastLineAt: string | null
  /** When this server started collecting captions (lines from before a restart are gone). */
  watchingSince: string | null
  captionsOn: boolean | null
  paused: boolean
}

const hhmm = (ms: number): string => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

/**
 * "The bot hears nothing": live, recording, captions on, and no caption line for two
 * minutes. Without captions there is no way to tell, so no warning (never a false alarm).
 * Says plainly whether words were never heard or stopped arriving, with clock times.
 */
export function quietWarning(input: QuietInput, now = Date.now()): string | null {
  if (input.paused) return null
  if (input.captionsOn !== true && !input.lastLineAt) return null
  const parse = (t: string | null) => (t ? Date.parse(t) : NaN)
  const last = parse(input.lastLineAt)
  const listening = parse(input.startedAt)
  const watching = parse(input.watchingSince)
  if (Number.isFinite(last) && (!Number.isFinite(listening) || last >= listening)) {
    const quietMs = now - last
    if (quietMs < QUIET_WARN_MS) return null
    const mins = Math.floor(quietMs / 60000)
    return `Nothing heard since ${hhmm(last)} (${mins} minute${mins === 1 ? '' : 's'}). If people are still talking, check that the bot is still in the meeting.`
  }
  // No words yet: count from when it started recording (or this server started listening, if later).
  const from = Math.max(...[listening, watching].filter(Number.isFinite))
  if (!Number.isFinite(from)) return null
  const quietMs = now - from
  if (quietMs < QUIET_WARN_MS) return null
  const mins = Math.floor(quietMs / 60000)
  return `No words have reached Entomate since ${hhmm(from)} (${mins} minute${mins === 1 ? '' : 's'}). If people are talking, the bot may not be hearing the call. Recall keeps recording either way, and the full transcript arrives after the call.`
}

export type BotNoticeKey = 'joining' | 'lobby' | 'in_call' | 'recording' | 'silent' | 'not_recording' | 'left' | 'failed'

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
export function botStatusNotice(view: BotSessionView, now = Date.now()): BotNotice | null {
  const name = runTitle(view)
  const BOT_DISPLAY_NAME = botNameOf(view)
  switch (view.phase) {
    case 'joining':
      return view.lobbySince
        ? { key: 'lobby', title: 'Bot waiting to be admitted', message: `${name}: ask the host to admit “${BOT_DISPLAY_NAME}”.`, color: 'amber' }
        : { key: 'joining', title: 'Bot on its way', message: `${BOT_DISPLAY_NAME} is joining ${name}.`, color: 'phosphor' }
    case 'live':
      if (view.recording === true && (silentForMs(view, now) ?? 0) >= SILENT_NOTICE_MS) {
        const mins = Math.floor((silentForMs(view, now) as number) / 60000)
        return { key: 'silent', title: 'Bot hears nothing', message: `${name}: no words have reached Entomate for ${mins} minutes. If people are talking, check that “${BOT_DISPLAY_NAME}” is still in the meeting.`, color: 'amber' }
      }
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

function sentAnotherSince(failed: BotSessionView, sessions: ReadonlyArray<BotSessionView>): boolean {
  const failedAt = Date.parse(failed.endedAt ?? '')
  return sessions.some((s) => s.sessionId !== failed.sessionId && s.launchedBy === failed.launchedBy
    && Date.parse(s.startedAt ?? '') > failedAt)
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
    // Old news: the person already sent another bot after this one failed.
    if (notice.key === 'failed' && sentAnotherSince(s, sessions)) continue
    if (last.get(s.sessionId) !== notice.key) notices.push({ sessionId: s.sessionId, meetingId: s.meetingId, notice })
  }
  return { notices, next }
}

// ── "Your bot now" (Today, Meetings) ─────────────────────────────────

/** Finished runs stay on the strip this long, so "nobody spoke" or "minutes ready" is seen. */
export const BOT_NOW_RECENT_MS = 3 * 60 * 60 * 1000
/** A scheduled bot shows on the strip from this long before it joins. */
export const BOT_NOW_SOON_MS = 60 * 60 * 1000

export interface BotNowRun {
  view: BotSessionView
  tone: SignalTone
  word: string
  /** One line in words: when it joined, what it heard, what happened. */
  detail: string
  /** Still changing (scheduled soon, joining, live, writing): poll faster. */
  moving: boolean
}

const clockOf = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/**
 * The bot runs worth showing on Today and Meetings right now: on its way, in the
 * call, writing minutes, or finished in the last 3 hours with the result. Newest first.
 */
export function botNowRuns(sessions: ReadonlyArray<BotSessionView>, now = Date.now()): BotNowRun[] {
  const out: BotNowRun[] = []
  for (const v of sessions) {
    const sig = runSignal(v)
    if (v.phase === 'scheduled') {
      const until = v.joinAt ? Date.parse(v.joinAt) - now : Infinity
      if (until > BOT_NOW_SOON_MS) continue
      out.push({ view: v, ...sig, detail: v.joinAt ? `Joins at ${clockOf(v.joinAt)}` : 'Booked', moving: true })
      continue
    }
    if (v.phase === 'joining') {
      out.push({
        view: v, ...sig, moving: true,
        detail: v.lobbySince ? `In the lobby since ${clockOf(v.lobbySince)}. Ask the host to admit ${botNameOf(v)}.` : 'On its way into the call',
      })
      continue
    }
    if (v.phase === 'live') {
      const since = v.recordingSince || v.inCallAt
      const heard = v.heard?.lines ? `heard ${v.heard.lines} ${v.heard.lines === 1 ? 'line' : 'lines'}, last at ${clockOf(v.heard.lastAt)}` : 'nothing heard yet'
      const what = v.recording === false ? 'In the call, not recording' : since ? `Recording since ${clockOf(since)}` : 'In the call'
      out.push({ view: v, ...sig, moving: true, detail: `${what} · ${heard}` })
      continue
    }
    const ended = v.endedAt ? Date.parse(v.endedAt) : NaN
    if (!Number.isFinite(ended) || now - ended > BOT_NOW_RECENT_MS) continue
    if (v.phase === 'stopped' && !v.minutesOutcome && !v.inCallAt) continue // withdrawn before it joined
    const left = `Left at ${clockOf(v.endedAt as string)}`
    if (v.phase === 'processing') {
      out.push({ view: v, ...sig, moving: true, detail: v.minutesOutcome === 'retrying' ? `${left} · trying again to write the minutes` : `${left} · writing the minutes` })
    } else if (v.phase === 'ready') {
      out.push({ view: v, tone: 'mint', word: 'Minutes ready', moving: false, detail: left })
    } else if (v.minutesOutcome === 'nothing_heard') {
      out.push({ view: v, ...sig, moving: false, detail: `${left} · it recorded, but nobody spoke` })
    } else if (v.phase === 'failed') {
      out.push({ view: v, ...sig, moving: false, detail: v.failure || 'The bot could not finish this meeting.' })
    } else {
      out.push({ view: v, ...sig, moving: false, detail: left })
    }
  }
  return out
}

// ── The Bot page: bots out now, and past bots ────────────────────────

const activeRank = (v: BotSessionView): number => (v.lobbySince ? 0 : v.phase === 'joining' ? 1 : 2)

/** Bots out now, the one that needs a person first: waiting in a lobby, then joining, then recording. */
export function orderActive(sessions: ReadonlyArray<BotSessionView>): BotSessionView[] {
  const since = (v: BotSessionView): number => Date.parse(v.lobbySince || v.inCallAt || v.startedAt || '') || 0
  return sessions.filter((v) => isActive(v.phase)).sort((a, b) => activeRank(a) - activeRank(b) || since(a) - since(b))
}

/** LED + word for a bot that is out now, short enough for a tab. */
export function activeSignal(v: Pick<BotSessionView, 'phase' | 'lobbySince' | 'recording'>): { tone: SignalTone; word: string } {
  if (v.phase === 'live') return v.recording === false ? { tone: 'ai', word: 'Not recording' } : { tone: 'live', word: v.recording ? 'Recording' : 'In call' }
  return v.lobbySince ? { tone: 'brand', word: 'Waiting' } : { tone: 'ai', word: 'Joining' }
}

/** The clock for a bot that is out: its wait in the lobby, or its time in the call. Null while it is on its way. */
export function activeMs(v: BotSessionView, now = Date.now()): number | null {
  if (v.phase === 'live') return elapsedMs(v, now)
  return v.lobbySince ? Math.max(0, now - Date.parse(v.lobbySince)) : null
}

/** "2 bots out · 1 is waiting". */
export function botsOutLine(active: ReadonlyArray<BotSessionView>): string {
  if (active.length === 0) return 'No bot out'
  const waiting = active.filter((v) => v.lobbySince).length
  return `${active.length} ${active.length === 1 ? 'bot' : 'bots'} out${waiting ? ` · ${waiting} ${waiting === 1 ? 'is' : 'are'} waiting` : ''}`
}

/** Where a host or co-host clicks to let the bot in (each app's help pages, December 2026). */
export function admitHelp(platform: BotSessionView['platform'], botName: string): string {
  switch (platform) {
    case 'zoom': return `In Zoom, open Participants, find “${botName}” in the waiting room and click Admit.`
    case 'teams': return `In Teams, open People and find “${botName}” under Waiting in the lobby. Click the check mark next to it.`
    case 'meet': return `In Google Meet, click People and find “${botName}”. Click Admit, or Bring in if the call uses a waiting room.`
  }
}

export interface SoFarStep { key: string; label: string; at: string | null; state: 'done' | 'now' | 'next' }

/** What a bot that is out (or just left) has done, and what is still to come. */
export function soFar(v: BotSessionView, sentAt: string | null): SoFarStep[] {
  const inCall = v.inCallAt || null
  const lobbyAt = v.lobbySince || v.timeline?.find((t) => t.key === 'in_waiting_room')?.at || null
  const reached = v.timeline?.find((t) => t.key === 'joining_call')?.at || null
  const joining = v.phase === 'joining'
  const step = (key: string, label: string, at: string | null, now = false): SoFarStep => ({ key, label, at, state: now ? 'now' : at ? 'done' : 'next' })
  return [
    step('sent', v.autoJoin ? 'Sent by your calendar' : 'Sent by hand', sentAt || v.startedAt),
    ...(reached || joining ? [step('reached', `Reached ${PLATFORM_LABEL[v.platform]}`, reached || lobbyAt, joining && !lobbyAt)] : []),
    ...(lobbyAt || joining ? [step('lobby', 'In the lobby', lobbyAt, Boolean(v.lobbySince))] : []),
    ...(v.phase === 'live' || joining || v.recordingSince ? [
      step('in', 'Let in', inCall),
      step('recording', 'Recording', v.recordingSince || null, v.phase === 'live' && v.recording === true),
    ] : []),
    ...(v.endedAt ? [step('left', 'Left', v.endedAt)] : []),
  ]
}

export interface PastOutcome {
  tone: SignalTone
  word: string
  /** One line: length and what came out of it, or why nothing did. */
  line: string
  /** The row's one key: read the minutes, act on the meeting page, or see what happened. */
  key: { label: string; opens: 'meeting' | 'receipt' }
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** How a finished bot ended, in a word and a line, with the one thing to do about it. */
export function pastOutcome(v: BotSessionView): PastOutcome {
  const mins = v.debrief?.durationMs ? `${Math.max(1, Math.round(v.debrief.durationMs / 60_000))} min` : ''
  const receipt = { label: 'Receipt', opens: 'receipt' } as const
  if (v.missed) return { tone: 'brand', word: 'Didn’t get in', line: v.missed, key: { label: 'Why?', opens: 'receipt' } }
  if (v.phase === 'ready') {
    const { decisions = 0, actionItems = 0 } = v.debrief ?? {}
    const made = [
      ...(decisions ? [plural(decisions, 'decision', 'decisions')] : []),
      ...(actionItems ? [plural(actionItems, 'action item', 'action items')] : []),
    ].join(', ') || (v.debrief ? 'Nothing to follow up' : '')
    return { tone: 'mint', word: 'Minutes ready', line: [mins, made].filter(Boolean).join(' · '), key: { label: 'Minutes', opens: 'meeting' } }
  }
  if (v.minutesOutcome === 'nothing_heard') return { ...runSignal(v), line: [mins, 'no minutes to write'].filter(Boolean).join(', '), key: receipt }
  if (v.minutesOutcome === 'needs_opt_out' || v.minutesOutcome === 'failed') {
    return { ...runSignal(v), line: v.failure || '', key: { label: v.minutesOutcome === 'failed' ? 'Try again' : 'Answer', opens: 'meeting' } }
  }
  if (v.phase === 'processing') return { ...runSignal(v), line: isDebriefDelayed(v) ? 'Taking longer than usual' : [mins, 'the bot just left'].filter(Boolean).join(' · '), key: { label: 'Open', opens: 'meeting' } }
  if (v.phase === 'failed') return { tone: 'brand', word: 'Failed', line: v.failure || '', key: { label: 'Why?', opens: 'receipt' } }
  if (v.status === 'stopped') return { tone: 'off', word: 'Stopped', line: v.recordingSince ? [mins, 'stopped by hand'].filter(Boolean).join(', ') : 'Stopped before it recorded', key: receipt }
  return { tone: 'off', word: 'No minutes', line: 'It left without anything to write up', key: receipt }
}
