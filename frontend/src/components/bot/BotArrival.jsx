import React, { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { Key, Select } from '../bench'
import { calendarApi } from '../../services/api'
import { addDays, botPlan, dayKey, fromDayKey, monthGrid, normalizeUpcoming } from '../../services/upcomingView'

const pad = n => String(n).padStart(2, '0')
const options = values => values.map(value => ({ value, label: value }))
const hours = options(Array.from({ length: 12 }, (_, i) => String(i + 1)))
const minutes = options(Array.from({ length: 60 }, (_, i) => pad(i)))
const periods = options(['AM', 'PM'])
const fullDate = date => date.toLocaleDateString(undefined, { dateStyle: 'full' })
const displayTime = date => date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' })

// Ignore passcodes and tracking parameters for matching only. Launch always uses the pasted URL.
function roomKey(link) {
  if (!link) return ''
  try {
    const { protocol, hostname, pathname } = new URL(link)
    if (protocol !== 'https:') return ''
    const path = pathname.replace(/\/$/, '').toLowerCase()
    if (hostname === 'meet.google.com' && /^\/[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}$/.test(path)) return 'meet' + path
    if (/(^|\.)zoom\.us$/.test(hostname) && /^\/(j|w|my)\/[\w.-]+$/.test(path)) return 'zoom' + path
  } catch { /* The user may still be typing. */ }
  return ''
}

function parts(date) {
  return {
    day: dayKey(date), hour: String(date.getHours() % 12 || 12),
    minute: pad(date.getMinutes()), period: date.getHours() < 12 ? 'AM' : 'PM',
  }
}

export function useBotArrival(link, enabled, initialTime) {
  const room = roomKey(link)
  const [calendar, setCalendar] = useState(null)
  const [manual, setManual] = useState(() => initialTime ? parts(new Date(initialTime)) : null)
  const [choice, setChoice] = useState(null)
  const lookup = enabled && Boolean(room)
  useEffect(() => {
    if (!lookup || calendar) return
    let active = true
    const load = async () => {
      try {
        const result = normalizeUpcoming(await calendarApi.getUpcomingMeetings(60))
        if (active) setCalendar(result)
      } catch {
        if (active) setCalendar({ events: [], error: true })
      }
    }
    load()
    return () => { active = false }
  }, [lookup, calendar])

  const matches = !lookup ? [] : (calendar?.events || []).filter(event =>
    !event.allDay && !['cancelled', 'declined'].includes(event.reason)
    && Date.parse(event.start) > Date.now()
    && [event.meetingLink, ...event.roomLinks].some(url => roomKey(url) === room))
  const selected = choice?.room === room ? choice.event : null
  const match = manual ? null : selected || (matches.length === 1 ? matches[0] : null)
  const fields = manual || (match ? parts(new Date(match.start)) : { day: '', hour: '', minute: '00', period: '' })
  const { day, hour, minute, period } = fields
  const hour24 = Number(hour) % 12 + (period === 'PM' ? 12 : 0)
  // Keep the exact calendar instant, including during a repeated daylight-saving hour.
  const unchanged = initialTime && JSON.stringify(fields) === JSON.stringify(parts(new Date(initialTime)))
  const date = unchanged ? new Date(initialTime) : match ? new Date(match.start) : new Date(`${day}T${pad(hour24)}:${minute}`)
  const valid = Boolean(day && hour && period && date.getTime() > Date.now() + 10 * 60_000
    && dayKey(date) === day && date.getHours() === hour24 && date.getMinutes() === Number(minute))
  const calendarRoom = matches.find(event => (event.roomLinks.length > 1 || event.seriesRoom || event.sharedZoom) &&
    (event === match || (valid && Math.abs(Date.parse(event.start) - date.getTime()) <= 15 * 60_000)))
  return {
    fields, match, matches, date, valid, lookup, calendar, calendarRoom,
    edit: (key, value) => setManual({ ...fields, [key]: value }),
    choose: index => { setChoice({ room, event: matches[Number(index)] }); setManual(null) },
    reset: () => { setManual(null); setChoice(null); setCalendar(null) },
  }
}

function DayPicker({ day, onChange, disabled }) {
  const today = dayKey(new Date())
  const [cursor, setCursor] = useState(null)
  const trigger = useRef(null)
  const focusedDay = useRef(null)
  useEffect(() => { if (cursor) focusedDay.current?.focus() }, [cursor])
  const close = () => { setCursor(null); trigger.current?.focus() }
  const move = date => setCursor(dayKey(date) < today ? fromDayKey(today) : date)
  const month = delta => move(new Date(cursor.getFullYear(), cursor.getMonth() + delta, 1))
  return (
    <div className="bs-bot-field" onKeyDown={e => {
      if (cursor && e.key === 'Escape') { e.stopPropagation(); close() }
    }}>
      <Key ref={trigger} disabled={disabled} aria-expanded={Boolean(cursor)}
        onClick={() => cursor ? close() : move(fromDayKey(day || today))}>
        <CalendarDays size={16} aria-hidden="true" />
        {day ? fromDayKey(day).toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'Choose date'}
      </Key>
      {cursor && <div className="bs-bot-calendar" role="group" aria-label="Join date">
        <div className="bs-bot-month">
          <Key aria-label="Previous month" disabled={dayKey(cursor).slice(0, 7) === today.slice(0, 7)} onClick={() => month(-1)}><ChevronLeft size={16} /></Key>
          <strong aria-live="polite">{cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>
          <Key aria-label="Next month" onClick={() => month(1)}><ChevronRight size={16} /></Key>
        </div>
        <div className="bs-bot-days" onKeyDown={e => {
          const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]
          if (step) { e.preventDefault(); move(addDays(cursor, step)) }
        }}>
          {['Mo','Tu','We','Th','Fr','Sa','Su'].map(name => <span key={name} aria-hidden="true">{name}</span>)}
          {monthGrid(cursor.getFullYear(), cursor.getMonth()).map(cell => cell.inMonth
            ? <button type="button" key={cell.key} disabled={disabled || cell.key < today}
                tabIndex={cell.key === dayKey(cursor) ? 0 : -1}
                ref={cell.key === dayKey(cursor) ? focusedDay : null}
                aria-label={fullDate(fromDayKey(cell.key))} aria-pressed={day === cell.key}
                aria-current={cell.key === today ? 'date' : undefined}
                onClick={() => { onChange(cell.key); close() }}>{cell.day}</button>
            : <span key={cell.key} />)}
        </div>
      </div>}
    </div>
  )
}

export default function BotArrival({ arrival, disabled }) {
  const { fields, match, matches, lookup, calendar, valid, date, edit } = arrival
  const planned = matches.find(event => botPlan(event, calendar.autoJoin.enabled).goes
    && dayKey(new Date(event.start)) === fields.day)
  return (
    <div className="bs-bot-field" role="group" aria-label="Join date and time">
      <span className="bs-lbl">Join date and time · {Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
      {lookup && !matches.length && <span role="status" className="bs-bot-hint">
        {!calendar ? 'Checking your calendar…' : calendar.error || !calendar.connected
          ? 'Calendar unavailable. Choose a date and time below.'
          : 'No match in your upcoming calendar events.'}
      </span>}
      {matches.length > 0 && <Select label="Calendar meeting" disabled={disabled}
        placeholder={matches.length > 1 ? 'Choose a date from your calendar' : 'Use calendar time'}
        value={match ? String(matches.indexOf(match)) : ''} onChange={arrival.choose}
        options={matches.map((event, i) => ({ value: String(i), label: displayTime(new Date(event.start)) + ' · ' + event.title }))} />}
      {arrival.calendarRoom ? <div className="bs-bot-field">
        <span className="bs-bot-hint">This meeting already has a bot. Change it in Upcoming.</span>
        <a className="bs-key" href={`/meetings/upcoming?event=${encodeURIComponent(arrival.calendarRoom.id)}`}>{arrival.calendarRoom.sharedCalendar ? 'Manage Zoom bot' : 'Choose bot room'}</a>
      </div> : planned && <span className="bs-bot-hint" role="status">Your calendar already plans a bot for {planned.title} on {planned.platform}. Review it in <a href="/meetings/upcoming">Upcoming</a>.</span>}
      <DayPicker day={fields.day} onChange={value => edit('day', value)} disabled={disabled} />
      <div className="bs-bot-time">
        <Select label="Hour" placeholder="Hour" options={hours} value={fields.hour} onChange={v => edit('hour', v)} disabled={disabled} />
        <Select label="Minute" options={minutes} value={fields.minute} onChange={v => edit('minute', v)} disabled={disabled} />
        <Select label="AM or PM" placeholder="AM/PM" options={periods} value={fields.period} onChange={v => edit('period', v)} disabled={disabled} />
      </div>
      <span className="bs-bot-hint" role="status">{valid
        ? (match ? 'From your calendar · ' : '') + displayTime(date)
        : 'Choose a valid local time more than 10 minutes from now.'}</span>
    </div>
  )
}
