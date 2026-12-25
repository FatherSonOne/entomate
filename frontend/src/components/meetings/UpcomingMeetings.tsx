import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { SkeletonRows } from '../PageSkeleton'
import { Link, useLocation, useOutletContext, useSearchParams } from 'react-router-dom'
import { Drawer, Key, Signal, Switch, useMediaQuery, PHONE_QUERY, cx } from '../bench'
import type { CarryForwardData } from './CarryForward'
import BeforeCalls from './BeforeCalls'
import OtherBookings from './OtherBookings'
import UpcomingPrep, { BotKey, type Decide } from './UpcomingPrep'
import { calendarApi, meetingsApi } from '../../services/api'
import ConnectCalendarKeys from '../ConnectCalendarKeys'
import { useToast } from '../vc/ToastProvider'
import {
  FOLLOW_UP_WORD, MO, PLATFORM_LABEL, WD, addDays, botPlan, dayKey, dotsByDay, durationLabel, durationMin, fromDayKey, groupByDay,
  hostLetsIn, hostName, joinsCount, monthGrid, needsFollowUp, normalizeUpcoming, peopleLine, startDate, timeOf, weekBlocks, withOverride,
  type FollowUpPref, type UpcomingData, type UpcomingEvent,
} from '../../services/upcomingView'

/**
 * Meetings › Upcoming (Slate pick 2026-11-22): the next 60 days of calendar
 * meetings with what the bot will do for each and one key to change it.
 * Agenda by default; desktop also has a week grid. A month mini calendar sits
 * in the context column; on phone it is a strip of days above the list.
 * "Before these calls" (2026-12-25) lists what is left to do for the next two
 * weeks: hosts to tell about the bot, follow-up emails to choose.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = 60

type View = 'agenda' | 'week'
const VIEWS: { value: View; label: string }[] = [{ value: 'agenda', label: 'Agenda' }, { value: 'week', label: 'Week' }]

interface ToastApi { error: (title: string, message?: string) => void }

function Dots({ dots }: { dots?: boolean[] }): React.ReactElement {
  return (
    <span className="bs-up-dots" aria-hidden="true">
      {(dots || []).map((goes, i) => <i key={i} className={goes ? undefined : 'h'} />)}
    </span>
  )
}

interface RowProps {
  event: UpcomingEvent
  autoJoinOn: boolean
  selected: boolean
  busy: boolean
  carry?: string
  onOpen: (e: UpcomingEvent) => void
  onDecide: Decide
}

function Row({ event: e, autoJoinOn, selected, busy, carry, onOpen, onDecide }: RowProps): React.ReactElement {
  const plan = botPlan(e, autoJoinOn)
  return (
    <div
      className={cx('bs-up-row', selected && 'is-sel')}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(e)}
      onKeyDown={(k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); onOpen(e) } }}
      aria-label={`${e.title}, ${timeOf(e)}, ${plan.word}`}
    >
      <span className="bs-up-tm">{timeOf(e)}<span>{durationLabel(durationMin(e))}</span></span>
      <span className="bs-up-main">
        <span className="bs-up-tt">{e.title}</span>
        {e.sharedCalendar && <span className="bs-up-pp">{e.sharedCalendar}</span>}
        {(e.roomLinks?.length ?? 0) > 1 && !e.standaloneMeetingId && <span className="bs-up-pp">Choose bot room</span>}
        <span className="bs-up-pp">{peopleLine(e) || (e.allDay ? 'All day' : 'No guests')}</span>
        {carry && <span className="bs-up-cf"><i aria-hidden="true" />Open from last time: {carry}</span>}
        {hostLetsIn(e, autoJoinOn) && (e.hostToldAt
          ? <span className="bs-up-fu-row">Message for {hostName(e)} copied</span>
          : <span className="bs-up-fu-row is-ask">{hostName(e)} has to let the bot in. Not told yet.</span>)}
        {needsFollowUp(e, autoJoinOn)
          ? <span className="bs-up-fu-row">Follow-up email not set</span>
          : e.followUp && plan.goes && <span className="bs-up-fu-row">Follow-up · {FOLLOW_UP_WORD[e.followUp.mode]}</span>}
        <span className="bs-up-ph-sig"><Signal tone={plan.tone}>{plan.word}</Signal></span>
      </span>
      <span className="bs-up-plat">{e.platform ? PLATFORM_LABEL[e.platform] : '—'}</span>
      <span className="bs-up-sig"><Signal tone={plan.tone}>{plan.word}</Signal>{plan.why && <span className="bs-up-why">{plan.why}</span>}</span>
      <span className="bs-up-key"><BotKey event={e} autoJoinOn={autoJoinOn} busy={busy} onDecide={onDecide} /></span>
    </div>
  )
}

function MiniMonth({ cursor, selected, today, dots, onMonth, onPick, onToday }: {
  cursor: Date; selected: string; today: string; dots: Map<string, boolean[]>
  onMonth: (delta: number) => void; onPick: (key: string) => void; onToday: () => void
}): React.ReactElement {
  const cells = monthGrid(cursor.getFullYear(), cursor.getMonth())
  return (
    <div className="bs-up-mm">
      <div className="bs-up-mm-h">
        <b>{MONTHS[cursor.getMonth()]} {cursor.getFullYear()}</b>
        <span className="bs-up-mm-keys">
          <Key size="sm" onClick={() => onMonth(-1)} aria-label="Previous month">‹</Key>
          <Key size="sm" onClick={onToday}>Today</Key>
          <Key size="sm" onClick={() => onMonth(1)} aria-label="Next month">›</Key>
        </span>
      </div>
      <div className="bs-up-mm-g" role="grid" aria-label={`${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((w, i) => <span key={i} className="bs-up-wd" aria-hidden="true">{w}</span>)}
        {cells.map((c) => (
          <button
            key={c.key}
            type="button"
            className={cx('bs-up-dd', !c.inMonth && 'out', c.key < today && 'past', c.key === today && 'today', c.key === selected && 'on')}
            onClick={() => onPick(c.key)}
            aria-pressed={c.key === selected}
            aria-label={`${fromDayKey(c.key).toDateString()}${dots.get(c.key)?.length ? `, ${dots.get(c.key)?.length} meetings` : ''}`}
          >
            <span>{c.day}</span>
            <Dots dots={dots.get(c.key)} />
          </button>
        ))}
      </div>
      <div className="bs-up-leg"><span><i />Bot joins</span><span><i className="h" />No bot</span></div>
    </div>
  )
}

function WeekStrip({ from, selected, today, dots, onPick, onShift }: {
  from: string; selected: string; today: string; dots: Map<string, boolean[]>
  onPick: (key: string) => void; onShift: (days: number) => void
}): React.ReactElement {
  const start = fromDayKey(from)
  return (
    <div className="bs-up-wk">
      <Key size="sm" onClick={() => onShift(-7)} aria-label="Earlier days">‹</Key>
      {Array.from({ length: 7 }, (_, i) => {
        const d = addDays(start, i)
        const k = dayKey(d)
        return (
          <button key={k} type="button" className={cx('bs-up-dd', k === today && 'today', k === selected && 'on')} onClick={() => onPick(k)} aria-pressed={k === selected} aria-label={d.toDateString()}>
            <small>{WD[d.getDay()]?.[0]}</small>
            <span>{d.getDate()}</span>
            <Dots dots={dots.get(k)} />
          </button>
        )
      })}
      <Key size="sm" onClick={() => onShift(7)} aria-label="Later days">›</Key>
    </div>
  )
}

function WeekGrid({ events, monday, today, autoJoinOn, selectedId, onOpen }: {
  events: UpcomingEvent[]; monday: Date; today: string; autoJoinOn: boolean; selectedId: string | null; onOpen: (e: UpcomingEvent) => void
}): React.ReactElement {
  const { hours: [h0, h1], blocks, allDay } = weekBlocks(events, monday)
  const span = h1 - h0
  const now = new Date()
  const nowFrac = (now.getHours() + now.getMinutes() / 60 - h0) / span
  const todayIdx = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - monday.getTime()) / 86400000)
  return (
    <div className="bs-up-wg" style={{ ['--up-hours' as string]: span }}>
      <div className="bs-up-wg-hd" aria-hidden="true" />
      {Array.from({ length: 7 }, (_, i) => {
        const d = addDays(monday, i)
        return <div key={i} className={cx('bs-up-wg-hd', dayKey(d) === today && 'today')}><b>{d.getDate()}</b><span>{WD[d.getDay()]}</span></div>
      })}
      <div className="bs-up-wg-hrs" aria-hidden="true">
        {Array.from({ length: span }, (_, i) => (i ? <span key={i} style={{ top: `${(i / span) * 100}%` }}>{String(h0 + i).padStart(2, '0')}</span> : null))}
      </div>
      {Array.from({ length: 7 }, (_, day) => (
        <div key={day} className="bs-up-wg-col">
          {Array.from({ length: span }, (_, i) => <i key={i} className="bs-up-wg-ln" style={{ top: `${(i / span) * 100}%` }} />)}
          {day === todayIdx && nowFrac > 0 && nowFrac < 1 && <i className="bs-up-wg-now" style={{ top: `${nowFrac * 100}%` }} aria-hidden="true" />}
          {allDay.filter((a) => a.day === day).map(({ event }) => (
            <button key={event.id} type="button" className="bs-up-ev is-off is-allday" onClick={() => onOpen(event)}><b>{event.title}</b></button>
          ))}
          {blocks.filter((b) => b.day === day).map(({ event, top, height }) => {
            const plan = botPlan(event, autoJoinOn)
            return (
              <button
                key={event.id + event.start}
                type="button"
                className={cx('bs-up-ev', !plan.goes && 'is-off', selectedId === event.id && 'is-sel')}
                style={{ top: `${top * 100}%`, height: `${height * 100}%` }}
                onClick={() => onOpen(event)}
                aria-label={`${event.title}, ${timeOf(event)}, ${plan.word}`}
              >
                <b>{event.title}</b>
                <span className="bs-up-ev-m"><span className={cx('bs-led', plan.tone)} aria-hidden="true" />{timeOf(event)}</span>
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

export default function UpcomingMeetings(): React.ReactElement {
  const toast = useToast() as ToastApi
  const openAssistant = useOutletContext<{ openAssistant?: () => void } | null>()?.openAssistant
  const isPhone = useMediaQuery(PHONE_QUERY)
  const [params, setParams] = useSearchParams()
  const { key: locationKey } = useLocation()
  const view: View = !isPhone && params.get('view') === 'week' ? 'week' : 'agenda'
  const today = dayKey(new Date())
  const [data, setData] = useState<UpcomingData | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedDay, setSelectedDay] = useState(today)
  const [cursor, setCursor] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const [stripFrom, setStripFrom] = useState(today)
  const openId = params.get('event')
  const [followUpFor, setFollowUpFor] = useState<string | null>(null)
  const setOpenId = (id: string | null, followUp = false): void => {
    setFollowUpFor(followUp ? id : null)
    const next = new URLSearchParams(params)
    if (id) next.set('event', id); else next.delete('event')
    setParams(next, { replace: true })
  }
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [carry, setCarry] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    try {
      setLoading(true)
      setData(normalizeUpcoming(await calendarApi.getUpcomingMeetings(DAYS)))
    } catch {
      setData({ configured: true, connected: true, autoJoin: { enabled: false, scope: 'organized' }, events: [], error: 'Upcoming meetings could not be loaded.' })
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { void load() }, [load, locationKey])

  const events = useMemo(() => data?.events ?? [], [data])
  const autoJoinOn = Boolean(data?.autoJoin.enabled)
  const pendingBookings = events.some((e) => e.roomPending || (e.booking === 'schedule' && !e.botStatus) ||
    (e.booking === 'cancel' && ['pending', 'launching', 'joining'].includes(e.botStatus ?? '')))
  useEffect(() => {
    if (!pendingBookings) return undefined
    const timer = window.setInterval(load, 30_000)
    return () => window.clearInterval(timer)
  }, [load, pendingBookings])


  // "Open from last time" on the next week's meetings with guests (one request each, at most 8).
  useEffect(() => {
    let live = true
    const soon = events.filter((e) => !e.allDay && e.attendees.some((a) => !a.self) && startDate(e).getTime() < Date.now() + 7 * 86400000).slice(0, 8)
    Promise.all(soon.map((e) => meetingsApi.carryForwardPreview({
      title: e.title,
      attendees: e.attendees.filter((a) => !a.self).map((a) => ({ name: a.name, email: a.email })),
      startsAt: startDate(e).toISOString(),
    }).then((res: unknown) => [e.id, (res as CarryForwardData | null)?.open?.[0]?.text] as const).catch(() => [e.id, undefined] as const)))
      .then((pairs) => {
        if (!live) return
        const next: Record<string, string> = {}
        for (const [id, text] of pairs) if (text) next[id] = text
        setCarry(next)
      })
    return () => { live = false }
  }, [events])

  const dots = useMemo(() => dotsByDay(events, autoJoinOn), [events, autoJoinOn])
  const days = useMemo(() => groupByDay(events, selectedDay), [events, selectedDay])
  const open = events.find((e) => e.id === openId) ?? null
  const joins = joinsCount(events, autoJoinOn)

  // A series choice covers every occurrence without its own, so reload after the optimistic update.
  const followUpSaved = (e: UpcomingEvent, pref: FollowUpPref | null): void => {
    setData((d) => (d ? { ...d, events: d.events.map((x) => (x.id === e.id && x.start === e.start ? { ...x, followUp: pref } : x)) } : d))
    void load()
  }

  // Copying the message is what we can know; one answer covers a whole series.
  const hostTold = async (e: UpcomingEvent, told: boolean): Promise<void> => {
    if (!e.key) return
    const mark = (at: string | null) => (d: UpcomingData | null): UpcomingData | null => (d ? {
      ...d, events: d.events.map((x) => (x.id === e.id || (e.seriesId && x.seriesId === e.seriesId) ? { ...x, hostToldAt: at } : x)),
    } : d)
    setData(mark(told ? new Date().toISOString() : null))
    try {
      await calendarApi.setHostTold({ eventKey: e.key, copyKeys: e.copyKeys ?? [], seriesId: e.seriesId ?? null, told })
    } catch {
      setData(mark(e.hostToldAt ?? null))
      toast.error('Not saved', told ? 'The message was copied, but Entomate could not note that the host was told.' : 'That could not be saved. Try again.')
    }
  }

  const decide = async (e: UpcomingEvent, decision: 'skip' | 'join' | null): Promise<void> => {
    if (!e.key) return
    const before = data
    setBusyKey(e.key)
    setData((d) => (d ? { ...d, events: d.events.map((x) => (x.id === e.id && x.start === e.start ? withOverride(x, decision) : x)) } : d))
    try {
      await calendarApi.setAutoJoinOverride(e.key, decision, e.copyKeys)
      load()
    } catch {
      setData(before)
      toast.error('Not saved', 'That choice could not be saved. Try again.')
    } finally {
      setBusyKey(null)
    }
  }

  const pickDay = (k: string): void => {
    setSelectedDay(k)
    const d = fromDayKey(k)
    setCursor(new Date(d.getFullYear(), d.getMonth(), 1))
  }
  const goToday = (): void => { pickDay(today); setStripFrom(today) }
  const setView = (v: View): void => {
    const next = new URLSearchParams(params)
    if (v === 'week') next.set('view', 'week'); else next.delete('view')
    setParams(next, { replace: true })
  }

  if (loading && !data) {
    return <SkeletonRows label="Loading your calendar" shape="calendar" count={5} />
  }
  if (data && !data.connected) {
    return (<>
      <div className="bs-mtg-empty">
        <Signal tone="off">No calendar</Signal>
        <p className="bs-h3">Connect your calendar to see what’s coming up and choose which meetings get the bot.</p>
        {data.configured && (
          <ConnectCalendarKeys providers={data.providers} returnUrl="/meetings?tab=upcoming"
            onError={() => toast.error('Calendar', 'Calendar sign-in could not start. Try again.')} />
        )}
      </div>
      <OtherBookings events={events} version={locationKey} />
    </>)
  }

  // The week view is a rolling seven days from the picked day (today by default).
  const monday = fromDayKey(selectedDay)
  const weekEvents = events.filter((e) => { const t = startDate(e).getTime(); return t >= monday.getTime() && t < addDays(monday, 7).getTime() })

  const list = days.length === 0 ? (
    <div className="bs-mtg-empty"><Signal tone="off">Nothing scheduled</Signal><p className="bs-h3">No meetings on your calendar from this day on.</p></div>
  ) : days.map((g) => (
    <section key={g.key} className="bs-up-day" aria-label={g.date.toDateString()}>
      <div className={cx('bs-up-dayh', g.key === today && 'today')}>
        <span className="bs-up-dayd"><b>{g.date.getDate()}</b><span>{g.key === today ? 'TODAY' : WD[g.date.getDay()]}</span><span>{MO[g.date.getMonth()]}</span></span>
        <span className="bs-lbl">{g.events.length} · bot joins {g.events.filter((e) => botPlan(e, autoJoinOn).goes).length}</span>
      </div>
      {g.events.map((e) => (
        <Row key={e.id + e.start} event={e} autoJoinOn={autoJoinOn} selected={openId === e.id} busy={busyKey === e.key} carry={carry[e.id]} onOpen={(x) => setOpenId(x.id)} onDecide={decide} />
      ))}
    </section>
  ))

  const note = (
    <>
      {data?.error && <div className="bs-up-note"><Signal tone="brand">Calendar</Signal><span>{data.error}</span><Key size="sm" onClick={load}>Try again</Key></div>}
      {!autoJoinOn && (
        <div className="bs-up-note">
          <Signal tone="off">Auto-join off</Signal>
          <span>Open an upcoming meeting with a video link to schedule a bot just for that meeting.</span>
          <Link className="bs-key sm" to="/settings?section=recording">Turn on</Link>
        </div>
      )}
    </>
  )

  const prep = (
    <Drawer open={Boolean(open)} onClose={() => setOpenId(null)} label="Upcoming meeting">
      {open && <UpcomingPrep key={open.id} event={open} autoJoinOn={autoJoinOn} busy={busyKey === open.key} defaultLead={data?.autoJoin.leadMinutes ?? 0}
        openFollowUp={followUpFor === open.id} onDecide={decide} onBooked={load} onFollowUp={followUpSaved} onHostTold={(e, told) => { void hostTold(e, told) }}
        openAssistant={openAssistant ? () => {
          setOpenId(null)
          openAssistant()
        } : undefined}
      />}
    </Drawer>
  )

  const before = <BeforeCalls events={events} autoJoinOn={autoJoinOn} collapsed={isPhone} onHostTold={(e, told) => { void hostTold(e, told) }} onFollowUp={(e) => setOpenId(e.id, true)} onOpen={(e) => setOpenId(e.id)} />
  const others = <OtherBookings events={events} version={locationKey} />

  if (isPhone) {
    return (
      <div className="bs-up">
        {note}
        {before}
        <WeekStrip from={stripFrom} selected={selectedDay} today={today} dots={dots} onPick={setSelectedDay} onShift={(n) => { const k = dayKey(addDays(fromDayKey(stripFrom), n)); setStripFrom(k < today ? today : k); setSelectedDay(k < today ? today : k) }} />
        {list}
        {others}
        {prep}
      </div>
    )
  }

  return (
    <div className="bs-up">
      {note}
      <div className="bs-up-layout">
        <div className="bs-up-tools">
          <div className="bs-up-bar">
            <Switch label="Upcoming view" options={VIEWS} value={view} onChange={setView} />
            {view === 'week' && (
              <div className="bs-up-week-keys">
                <Key size="sm" onClick={() => pickDay(dayKey(addDays(monday, -7)))} aria-label="Previous seven days">‹</Key>
                <Key size="sm" onClick={goToday}>Today</Key>
                <Key size="sm" onClick={() => pickDay(dayKey(addDays(monday, 7)))} aria-label="Next seven days">›</Key>
              </div>
            )}
          </div>
          <div className="bs-lbl bs-up-range">
            {view === 'week'
              ? <>{monday.getDate()} {MO[monday.getMonth()]} – {addDays(monday, 6).getDate()} {MO[addDays(monday, 6).getMonth()]} · {weekEvents.length} meetings · bot joins {joinsCount(weekEvents, autoJoinOn)}</>
              : <>{selectedDay === today ? `Next ${DAYS} days` : `From ${fromDayKey(selectedDay).toDateString()}`} · {events.length} meetings · bot joins {joins}</>}
          </div>
        </div>
        <div className="bs-up-context">
          <MiniMonth
            cursor={cursor}
            selected={selectedDay}
            today={today}
            dots={dots}
            onMonth={(n) => setCursor((c) => new Date(c.getFullYear(), c.getMonth() + n, 1))}
            onPick={pickDay}
            onToday={goToday}
          />
          {before}
          <section className="bs-up-ctx">
            <div className="bs-up-ctx-h"><h3 className="bs-h3">Auto-join</h3><Link className="bs-key sm" to="/settings?section=recording">Change</Link></div>
            <div className="bs-up-ln"><span>Status</span><Signal tone={autoJoinOn ? 'mint' : 'off'}>{autoJoinOn ? 'On' : 'Off'}</Signal></div>
            <div className="bs-up-ln"><span>Joins</span><span>{data?.autoJoin.scope === 'all' ? 'Every meeting with a link' : 'Meetings you organize'}</span></div>
            <div className="bs-up-ln"><span>Next {DAYS} days</span><span className="bs-mono">{joins} of {events.length}</span></div>
          </section>
        </div>
        <div className="bs-up-events">
          {view === 'week'
            ? <WeekGrid events={events} monday={monday} today={today} autoJoinOn={autoJoinOn} selectedId={openId} onOpen={(e) => setOpenId(e.id)} />
            : list}
          {others}
        </div>
      </div>
      {prep}
    </div>
  )
}

