/**
 * Meetings › Upcoming (Slate pick 2026-11-22: A agenda, B week grid as a
 * second desktop view). Pure view logic: the server's reply read defensively,
 * the bot's plan per meeting as LED + word + reason + one key, day groups,
 * the month mini calendar and the week grid. Data: GET /api/calendar/upcoming-meetings.
 */
import type { CalendarProviders } from './calendarProvider'
import type { SignalTone } from '../components/bench'

export type BotReason =
  | 'skipped' | 'not_organizer' | 'no_invitees' | 'no_link' | 'declined' | 'not_invited' | 'zoom_required'
  | 'all_day' | 'started' | 'cancelled' | 'later' | string

export interface UpcomingAttendee { name: string | null; email: string | null; self: boolean; response?: string | null }

export type FollowUpMode = 'auto' | 'review' | 'off'

/** The follow-up email settings chosen for a calendar meeting (its own, or its series'). */
export interface FollowUpPref {
  mode: FollowUpMode
  /** null: everyone on the invite. */
  recipients: { name: string | null; email: string }[] | null
  series: boolean
}

export interface UpcomingEvent {
  id: string
  /** Event id + start; the override key. Null for all-day events. */
  key: string | null
  title: string
  /** ISO date-time, or YYYY-MM-DD for all-day events. */
  start: string
  end: string | null
  allDay: boolean
  platform: 'meet' | 'zoom' | 'teams' | null
  join: boolean
  reason: BotReason | null
  override: 'skip' | 'join' | null
  canJoin: boolean
  /** 'you', a display name or email, or null. */
  organizer: string | null
  attendees: UpcomingAttendee[]
  botStatus: string | null
  htmlLink: string | null
  meetingLink?: string | null
  roomLinks?: string[]
  seriesRoom?: string | null
  sharedCalendar?: string | null
  sharedZoom?: boolean
  copyKeys?: string[]
  roomPending?: boolean
  roomMissing?: boolean
  bookedPlatform?: string | null
  standaloneMeetingId?: string | null
  sessionId?: string | null
  /** The bot run for this meeting, and the meeting it writes (live room, minutes). */
  botSessionId?: string | null
  botMeetingId?: string | null
  manualTitle?: string | null
  joinAt?: string | null
  booking?: 'schedule' | 'cancel' | null
  canSchedule?: boolean
  /** The recurring series this occurrence belongs to. */
  seriesId?: string | null
  followUp?: FollowUpPref | null
  /** When the person copied the "let my bot in" message for this meeting's host. */
  hostToldAt?: string | null
}

export interface UpcomingData {
  configured: boolean
  connected: boolean
  providers?: CalendarProviders | null
  autoJoin: { enabled: boolean; scope: 'organized' | 'all'; leadMinutes?: number }
  events: UpcomingEvent[]
  error: string | null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const PLATFORMS = ['meet', 'zoom', 'teams'] as const

function readEvent(raw: unknown): UpcomingEvent | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = str(r.id)
  const start = str(r.start)
  if (!id || !start) return null
  const platform = PLATFORMS.find((p) => p === r.platform) ?? null
  const override = r.override === 'skip' || r.override === 'join' ? r.override : null
  const attendees = Array.isArray(r.attendees)
    ? r.attendees.filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
      .map((a) => ({ name: str(a.name), email: str(a.email), self: a.self === true, response: str(a.response) }))
    : []
  return {
    id,
    key: str(r.key),
    title: str(r.title) ?? 'Untitled event',
    start,
    end: str(r.end),
    allDay: r.allDay === true,
    platform,
    join: r.join === true,
    reason: str(r.reason),
    override,
    canJoin: r.canJoin === true,
    organizer: str(r.organizer),
    attendees,
    botStatus: str(r.botStatus),
    htmlLink: str(r.htmlLink),
    meetingLink: platform && typeof r.meetingLink === 'string' && r.meetingLink.startsWith('https://') ? r.meetingLink : null,
    joinAt: str(r.joinAt),
    roomPending: r.roomPending === true,
    roomMissing: r.roomMissing === true,
    seriesRoom: str(r.seriesRoom),
    sharedCalendar: str(r.sharedCalendar),
    sharedZoom: r.sharedZoom === true,
    copyKeys: Array.isArray(r.copyKeys) ? r.copyKeys.filter((key): key is string => typeof key === 'string') : [],
    bookedPlatform: str(r.bookedPlatform),
    standaloneMeetingId: str(r.standaloneMeetingId),
    sessionId: str(r.sessionId),
    botSessionId: str(r.botSessionId),
    botMeetingId: str(r.botMeetingId),
    manualTitle: str(r.manualTitle),
    roomLinks: Array.isArray(r.roomLinks) ? r.roomLinks.filter((link): link is string => typeof link === 'string') : [],
    booking: r.booking === 'schedule' || r.booking === 'cancel' ? r.booking : null,
    canSchedule: r.canSchedule === true,
    seriesId: str(r.seriesId),
    followUp: readFollowUp(r.followUp),
    hostToldAt: str(r.hostToldAt),
  }
}

const MODES: FollowUpMode[] = ['auto', 'review', 'off']

export function readFollowUp(raw: unknown): FollowUpPref | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const mode = MODES.find((m) => m === r.mode)
  if (!mode) return null
  const recipients = Array.isArray(r.recipients)
    ? r.recipients
      .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
      .map((x) => ({ name: str(x.name), email: str(x.email) ?? '' }))
      .filter((x) => x.email)
    : null
  return { mode, recipients, series: r.series === true }
}

/** People a follow-up could go to: guests with an email, not you. */
export function followUpGuests(e: UpcomingEvent): { name: string | null; email: string; declined: boolean }[] {
  return e.attendees
    .filter((a): a is UpcomingAttendee & { email: string } => !a.self && Boolean(a.email))
    .map((a) => ({ name: a.name, email: a.email, declined: a.response === 'declined' }))
}

/**
 * A future calendar meeting the bot will record, with guests, and no
 * follow-up settings yet: Upcoming asks for them.
 */
export function needsFollowUp(e: UpcomingEvent, autoJoinOn: boolean, now = Date.now()): boolean {
  if (e.followUp || !e.key || e.allDay) return false
  if (startDate(e).getTime() <= now) return false
  if (!followUpGuests(e).some((g) => !g.declined)) return false
  return botPlan(e, autoJoinOn).goes
}

const OUT_NOW = ['in_call', 'joining', 'recording', 'in_waiting_room']

/** Someone else has to let the bot into this future meeting. */
export function hostLetsIn(e: UpcomingEvent, autoJoinOn: boolean, now = Date.now()): boolean {
  if (!e.key || e.organizer === 'you' || startDate(e).getTime() <= now) return false
  return !OUT_NOW.includes(e.botStatus ?? '') && botPlan(e, autoJoinOn).goes
}

/** The host's name for a sentence. An address stays an address; a missing one is "The host". */
export const hostName = (e: Pick<UpcomingEvent, 'organizer'>): string => (e.organizer && e.organizer !== 'you' ? e.organizer : 'The host')

export interface BeforeCall { event: UpcomingEvent; tellHost: boolean; followUp: boolean }

/** How far ahead "Before these calls" looks: later meetings can wait. */
export const BEFORE_CALLS_DAYS = 14

/**
 * What is left to do before the next two weeks' calls: hosts who have not been
 * told about the bot, and follow-up emails nobody chose settings for. A series
 * shows once, at its next meeting, since both answers cover the series.
 */
export function beforeCalls(events: UpcomingEvent[], autoJoinOn: boolean, now = Date.now()): BeforeCall[] {
  const until = now + BEFORE_CALLS_DAYS * 86_400_000
  const seen = new Set<string>()
  const out: BeforeCall[] = []
  for (const event of events) {
    if (startDate(event).getTime() > until) continue
    const tellHost = !event.hostToldAt && hostLetsIn(event, autoJoinOn, now)
    const followUp = needsFollowUp(event, autoJoinOn, now)
    if (!tellHost && !followUp) continue
    if (event.seriesId) {
      if (seen.has(event.seriesId)) continue
      seen.add(event.seriesId)
    }
    out.push({ event, tellHost, followUp })
  }
  return out
}

/** A workspace bot booking, from GET /api/admin/bots/scheduled. */
export interface BotBooking {
  id: string
  title: string | null
  meeting_id: string
  meeting_url: string | null
  platform: 'meet' | 'zoom' | 'teams'
  join_at: string
  status: string
  calendar_event_key: string | null
  mine: boolean
}

/** Bookings that no meeting in this person's calendar shows: sent by hand, or by someone else on the team. */
export function otherBookings(bookings: BotBooking[], events: UpcomingEvent[]): BotBooking[] {
  const shown = new Set(events.flatMap((e) => [e.sessionId, e.botSessionId]).filter(Boolean))
  const keys = new Set(events.flatMap((e) => [e.key, ...(e.copyKeys ?? [])]).filter(Boolean))
  return bookings.filter((b) => !shown.has(b.id) && !(b.mine && b.calendar_event_key && keys.has(b.calendar_event_key)))
}

export interface NextBot {
  title: string
  at: string
  platform: 'meet' | 'zoom' | 'teams' | null
  /** 'you', the host's name, or null when it is not on this person's calendar. */
  host: string | null
  told: boolean
  /** Where to manage it. */
  path: string
}

/** The next bot to leave: from this person's calendar, or booked by hand or by the team. */
export function nextBot(data: UpcomingData | null, bookings: BotBooking[], now = Date.now()): NextBot | null {
  const autoJoinOn = Boolean(data?.autoJoin.enabled)
  const events = data?.events ?? []
  const planned: NextBot[] = events
    .filter((e) => e.joinAt && Date.parse(e.joinAt) > now && !OUT_NOW.includes(e.botStatus ?? '') && botPlan(e, autoJoinOn).goes)
    .map((e) => ({ title: e.title, at: e.joinAt as string, platform: e.platform, host: e.organizer, told: Boolean(e.hostToldAt), path: `/meetings/upcoming?event=${encodeURIComponent(e.id)}` }))
  const booked: NextBot[] = otherBookings(bookings, events)
    .filter((b) => Date.parse(b.join_at) > now)
    .map((b) => ({ title: b.title || `${PLATFORM_LABEL[b.platform]} meeting`, at: b.join_at, platform: b.platform, host: null, told: false, path: `/meetings/${b.meeting_id}` }))
  return [...planned, ...booked].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0] ?? null
}

/** The next meeting with the same title that a bot will join, for "next time" on a missed run. */
export function nextLike(title: string | null, data: UpcomingData | null, now = Date.now()): UpcomingEvent | null {
  const same = title?.trim().toLowerCase()
  if (!same || !data) return null
  return data.events.find((e) => e.title.trim().toLowerCase() === same && startDate(e).getTime() > now && botPlan(e, data.autoJoin.enabled).goes) ?? null
}

export const FOLLOW_UP_WORD: Record<FollowUpMode, string> = {
  auto: 'Sends on its own',
  review: 'You review first',
  off: 'No follow-up',
}

/** The server's reply; a missing field never breaks the page. */
export function normalizeUpcoming(raw: unknown): UpcomingData {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const aj = (r.autoJoin && typeof r.autoJoin === 'object' ? r.autoJoin : {}) as Record<string, unknown>
  const events = Array.isArray(r.events) ? r.events.map(readEvent).filter((e): e is UpcomingEvent => e !== null) : []
  events.sort((a, b) => startMs(a) - startMs(b))
  return {
    configured: r.configured !== false,
    connected: r.connected === true,
    providers: r.providers && typeof r.providers === 'object' ? r.providers as CalendarProviders : null,
    autoJoin: {
      enabled: aj.enabled === true, scope: aj.scope === 'all' ? 'all' : 'organized',
      leadMinutes: typeof aj.leadMinutes === 'number' && Number.isInteger(aj.leadMinutes) && aj.leadMinutes >= 0 && aj.leadMinutes <= 5 ? aj.leadMinutes : 0,
    },
    events,
    error: str(r.error),
  }
}

/** Local midnight for all-day dates, so 2026-11-26 stays on the 26th. */
export function startDate(e: Pick<UpcomingEvent, 'start' | 'allDay'>): Date {
  return new Date(e.allDay && e.start.length === 10 ? `${e.start}T00:00:00` : e.start)
}
const startMs = (e: UpcomingEvent): number => startDate(e).getTime()

/** YYYY-MM-DD in local time. */
export function dayKey(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function fromDayKey(key: string): Date {
  return new Date(`${key}T00:00:00`)
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

/** Minutes between start and end, or null. */
export function durationMin(e: UpcomingEvent): number | null {
  if (e.allDay || !e.end) return null
  const m = Math.round((new Date(e.end).getTime() - startMs(e)) / 60000)
  return m > 0 ? m : null
}

export function durationLabel(min: number | null): string {
  if (!min) return ''
  const h = Math.floor(min / 60)
  const m = min % 60
  return h ? `${h}h${m ? ` ${String(m).padStart(2, '0')}m` : ''}` : `${m}m`
}

export const PLATFORM_LABEL: Record<'meet' | 'zoom' | 'teams', string> = { meet: 'Meet', zoom: 'Zoom', teams: 'Teams' }

export interface BotPlan {
  tone: SignalTone
  word: string
  why: string
  /** The row key, and the override it saves. */
  key: { label: 'Skip' | 'Join'; decision: 'skip' | 'join' | null } | null
  /** Filled dot (bot goes) or hollow (no bot) in the calendars. */
  goes: boolean
}

const LIVE = ['in_call', 'joining', 'recording', 'in_waiting_room']
const BOOKED = ['pending', 'launching']

/** What the bot will do for this meeting, and the one key that changes it. */
export function botPlan(e: UpcomingEvent, autoJoinOn: boolean): BotPlan {
  // What the bot is doing now wins over what was planned: a bot in the call is never "started without a bot".
  if (e.botStatus === 'in_call') return { tone: 'live', word: 'Bot in call', why: 'Recording now', key: null, goes: true }
  if (e.botStatus === 'completed') return { tone: 'mint', word: 'Recorded', why: 'The bot finished this meeting', key: null, goes: false }
  if ((e.botStatus === 'failed' || e.botStatus === 'timeout') && !e.booking) {
    return { tone: 'brand', word: 'Bot failed', why: 'See why under Bot › Past bots', key: null, goes: false }
  }
  if (e.standaloneMeetingId) return { tone: 'mint', word: 'Bot booked', why: 'Booked by hand', key: null, goes: true }
  if (e.roomMissing) return { tone: 'brand', word: 'Choose room', why: 'Your selected room was removed from the invitation', key: null, goes: false }
  if (e.roomPending) return { tone: 'brand', word: 'Room change pending', why: 'The new room is not confirmed yet', key: null, goes: true }
  if (e.booking === 'cancel' && e.botStatus === 'joining') {
    return { tone: 'brand', word: 'Cancelling bot', why: 'This meeting only, not the series', key: null, goes: false }
  }
  if (e.botStatus === 'joining') return { tone: 'ai', word: 'Bot joining', why: 'On its way in. If it waits in the lobby, ask the host to admit it', key: null, goes: true }
  if (e.botStatus && LIVE.includes(e.botStatus)) return { tone: 'live', word: 'Bot in call', why: 'Recording now', key: null, goes: true }
  if (e.allDay) return { tone: 'off', word: 'No bot', why: 'All-day event', key: null, goes: false }
  if (e.booking && e.botStatus === 'completed') {
    return { tone: 'mint', word: 'Recorded', why: 'The bot finished this meeting', key: null, goes: false }
  }
  if (e.booking === 'cancel') {
    const withdrawing = Boolean(e.botStatus && BOOKED.includes(e.botStatus))
    return { tone: withdrawing ? 'brand' : 'off', word: withdrawing ? 'Cancelling bot' : 'Bot cancelled', why: 'This meeting only, not the series', key: null, goes: false }
  }
  if (e.booking === 'schedule') {
    if (e.reason === 'declined') {
      return { tone: 'off', word: 'Declined', why: 'You declined this invitation', key: null, goes: false }
    }
    if (!e.meetingLink) return { tone: 'off', word: 'Needs video link', why: 'Add a Meet, Zoom or Teams link in your calendar', key: null, goes: false }
    if (e.botStatus === 'failed' || e.botStatus === 'timeout') {
      return { tone: 'brand', word: 'Bot failed', why: 'See why under Bot › Past bots', key: null, goes: false }
    }
    const booked = Boolean(e.botStatus && BOOKED.includes(e.botStatus))
    return { tone: 'brand', word: booked ? 'Bot booked' : 'Booking queued', why: booked ? 'This meeting only, not the series' : 'Entomate books the bot closer to the time', key: null, goes: true }
  }
  if (e.canSchedule === false && !e.meetingLink && e.reason !== 'declined') {
    return { tone: 'off', word: 'Needs video link', why: 'Add a Meet, Zoom or Teams link in your calendar', key: null, goes: false }
  }
  if (!autoJoinOn) {
    return { tone: 'off', word: 'Auto-join off', why: e.platform ? 'Send a bot by hand, or turn auto-join on' : 'No video link', key: null, goes: false }
  }
  if (e.join) {
    const booked = Boolean(e.botStatus && BOOKED.includes(e.botStatus))
    const why = e.override === 'join' ? 'You asked for it' : e.organizer === 'you' ? 'You organize it' : 'Auto-join takes all meetings'
    return {
      tone: 'brand',
      word: booked ? 'Bot booked' : 'Bot joins',
      why,
      key: { label: 'Skip', decision: e.override === 'join' ? null : 'skip' },
      goes: true,
    }
  }
  const join = e.canJoin ? { label: 'Join' as const, decision: e.reason === 'skipped' ? null : 'join' as const } : null
  switch (e.reason) {
    case 'skipped': return { tone: 'off', word: 'Skipped', why: 'You skipped this one', key: join, goes: false }
    case 'not_organizer': return { tone: 'off', word: 'Not yours', why: `${e.organizer || 'Someone else'} organizes it`, key: join, goes: false }
    case 'no_invitees': return { tone: 'off', word: 'Just you', why: 'Nobody else is invited', key: join, goes: false }
    case 'no_link': return { tone: 'off', word: 'No video link', why: 'Add a Meet, Zoom or Teams link', key: null, goes: false }
    case 'declined': return { tone: 'off', word: 'Declined', why: 'You declined it', key: null, goes: false }
    case 'not_invited': return { tone: 'off', word: 'No bot', why: 'No invitation found for your Google account', key: null, goes: false }
    case 'zoom_required': return { tone: 'off', word: 'No bot', why: 'This calendar requires a Zoom room', key: null, goes: false }
    case 'started': return { tone: 'off', word: 'Started', why: 'It began without a bot', key: null, goes: false }
    default: return { tone: 'off', word: 'No bot', why: '', key: join, goes: false }
  }
}

/** Apply a saved override locally, the way the server will decide it. */
export function withOverride(e: UpcomingEvent, decision: 'skip' | 'join' | null): UpcomingEvent {
  if (decision === 'skip') return { ...e, override: 'skip', join: false, reason: 'skipped' }
  if (decision === 'join') return { ...e, override: 'join', join: true, reason: null }
  // Clearing: back to what auto-join decides on its own.
  if (e.override === 'skip') return { ...e, override: null, join: true, reason: null }
  if (e.override === 'join') return { ...e, override: null, join: false, reason: e.organizer === 'you' ? 'no_invitees' : 'not_organizer' }
  return e
}

export interface DayGroup { key: string; date: Date; events: UpcomingEvent[] }

/** Events from `fromKey` on, grouped by local day. */
export function groupByDay(events: UpcomingEvent[], fromKey?: string): DayGroup[] {
  const out: DayGroup[] = []
  for (const e of events) {
    const k = dayKey(startDate(e))
    if (fromKey && k < fromKey) continue
    const last = out[out.length - 1]
    if (last && last.key === k) last.events.push(e)
    else out.push({ key: k, date: fromDayKey(k), events: [e] })
  }
  return out
}

/** Dots per day for the calendars: true = the bot goes. At most three. */
export function dotsByDay(events: UpcomingEvent[], autoJoinOn: boolean): Map<string, boolean[]> {
  const m = new Map<string, boolean[]>()
  for (const e of events) {
    const k = dayKey(startDate(e))
    const dots = m.get(k) ?? []
    if (dots.length < 3) dots.push(botPlan(e, autoJoinOn).goes)
    m.set(k, dots)
  }
  return m
}

export interface MonthCell { key: string; day: number; inMonth: boolean }

/** Six Monday-first weeks covering the month. */
export function monthGrid(year: number, month: number): MonthCell[] {
  const first = new Date(year, month, 1)
  const offset = (first.getDay() + 6) % 7
  const start = addDays(first, -offset)
  return Array.from({ length: 42 }, (_, i) => {
    const d = addDays(start, i)
    return { key: dayKey(d), day: d.getDate(), inMonth: d.getMonth() === month }
  })
}

/** Monday of the week holding `d`. */
export function weekStart(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  return addDays(x, -((x.getDay() + 6) % 7))
}

export interface WeekBlock { event: UpcomingEvent; day: number; top: number; height: number }

/**
 * Timed events of the week from `monday`, placed on an hour grid. Hours
 * default to 08–18 and widen to fit. top/height are fractions of the grid.
 */
export function weekBlocks(events: UpcomingEvent[], monday: Date): { hours: [number, number]; blocks: WeekBlock[]; allDay: { event: UpcomingEvent; day: number }[] } {
  const end = addDays(monday, 7).getTime()
  const inWeek = events.filter((e) => { const t = startMs(e); return t >= monday.getTime() && t < end })
  const timed = inWeek.filter((e) => !e.allDay)
  let h0 = 8
  let h1 = 18
  for (const e of timed) {
    const s = startDate(e)
    const endH = s.getHours() + (s.getMinutes() + (durationMin(e) ?? 30)) / 60
    h0 = Math.min(h0, s.getHours())
    h1 = Math.max(h1, Math.min(24, Math.ceil(endH)))
  }
  const span = h1 - h0
  const blocks = timed.map((e) => {
    const s = startDate(e)
    const day = Math.floor((new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime() - monday.getTime()) / 86400000)
    const top = (s.getHours() + s.getMinutes() / 60 - h0) / span
    const height = Math.max((durationMin(e) ?? 30) / 60 / span, 0.04)
    return { event: e, day, top, height }
  })
  const allDay = inWeek.filter((e) => e.allDay).map((e) => {
    const s = startDate(e)
    return { event: e, day: Math.floor((new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime() - monday.getTime()) / 86400000) }
  })
  return { hours: [h0, h1], blocks, allDay }
}

/** People line for a row: names (or emails), you first as "You". */
export function peopleLine(e: UpcomingEvent, max = 3): string {
  const names = e.attendees.map((a) => (a.self ? 'You' : a.name || a.email || '')).filter(Boolean)
  names.sort((a, b) => (a === 'You' ? -1 : b === 'You' ? 1 : 0))
  if (names.length <= max) return names.join(', ')
  return `${names.slice(0, max).join(', ')} +${names.length - max}`
}

export function joinsCount(events: UpcomingEvent[], autoJoinOn: boolean): number {
  return events.filter((e) => botPlan(e, autoJoinOn).goes).length
}

export const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
export const MO = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const hourFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric' })
/** A line on the week grid: "9 AM". */
export const hourLabel = (hour: number): string => hourFmt.format(new Date(2026, 0, 1, hour))
export const timeOf = (e: UpcomingEvent): string => (e.allDay ? 'All day' : timeFmt.format(startDate(e)))
