import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useOrgSafe } from '../contexts/OrgContext'
import { botsApi, calendarApi } from '../services/api'
import { botPlan, normalizeUpcoming } from '../services/upcomingView'
import { Drawer, Key, Section, Signal, TitleRule } from '../components/bench'
import BotNavigation from '../components/bot/BotNavigation'
import { BookingStatus, ManualBooking, arrivalLabel, roomLabel } from '../components/bot/Booking'

const platform = p => ({ meet: 'Google Meet', zoom: 'Zoom', teams: 'Teams' })[p] || 'Unknown platform'

export function scheduleRows(sessions, calendar) {
  const events = calendar?.events || []
  const booked = sessions.map(s => {
    const event = events.find(e => e.sessionId === s.id || (s.mine && s.calendar_event_key &&
      [e.key, ...(e.copyKeys || [])].includes(s.calendar_event_key)))
    return { id: s.id, title: s.title || event?.title || platform(s.platform) + ' meeting',
      link: s.meeting_url, at: s.join_at, platform: s.platform, event, session: s,
      source: s.calendar_event_key ? 'Calendar' : 'Manual',
      status: s.status === 'joining' ? 'Joining' : Date.parse(s.join_at) < Date.now() ? 'Check status' : 'Booked' }
  })
  const plans = events.filter(e => !e.sessionId && !booked.some(b => b.event === e) &&
    Date.parse(e.joinAt) > Date.now() && botPlan(e, calendar.autoJoin.enabled).goes)
    .map(e => ({ id: e.key, title: e.title, at: e.joinAt, link: e.meetingLink, platform: e.platform,
      source: 'Calendar', status: 'Planned', event: e }))
  return [...booked, ...plans].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}

export default function ScheduledBots() {
  const ctx = useOrgSafe()
  if (!ctx?.org?.id || !['owner', 'admin'].includes(ctx.myRole)) return <p>Workspace owners and admins can manage scheduled bots.</p>
  return <Schedule key={ctx.org.id} orgId={ctx.org.id} />
}

function Schedule({ orgId }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [openId, open] = useState(null)
  const [version, reload] = useState(0)
  const refresh = () => reload(n => n + 1)
  useEffect(() => {
    let active = true
    setRows(null)
    setError('')
    Promise.all([botsApi.scheduled(orgId), calendarApi.getUpcomingMeetings(60).catch(() => null)])
      .then(([data, raw]) => {
        if (!active) return
        if (!raw || raw.error) setError('Calendar plans could not be checked. Workspace reservations are shown below.')
        const calendar = raw && (!raw.workspaceId || raw.workspaceId === orgId) ? normalizeUpcoming(raw) : null
        setRows(scheduleRows(data.sessions, calendar))
      }).catch(() => { if (active) setError('Could not load reservations. Try Refresh.') })
    return () => { active = false }
  }, [orgId, version])
  const selected = rows?.find(row => row.id === openId)
  const s = selected?.session
  return <div className="bs-bot">
    <TitleRule title="Scheduled bots" actions={<Key size="sm" onClick={refresh}>Refresh</Key>} />
    <BotNavigation />
    <p className="bs-bot-note">Workspace bookings and your next 60 days of calendar plans. Open a booking to check the provider’s reservation.</p>
    {error && <p role="alert">{error}</p>}
    {!rows && !error && <p role="status">Loading scheduled bots…</p>}
    {rows && !rows.length && <p>No scheduled bots found.</p>}
    {rows && [true, false].map(booked => {
      const group = rows.filter(row => Boolean(row.session) === booked)
      return group.length > 0 && <section key={String(booked)}>
        <Section title={(booked ? 'Bookings' : 'Calendar plans') + ' · ' + group.length} level={3} />
        {!booked && <p className="bs-bot-note">Auto-join normally reserves these within 12 hours of the meeting.</p>}
        {group.map(row => <button type="button" className="bs-schedule-row" key={row.id} onClick={() => open(row.id)}>
          <span><strong>{row.title}</strong><small>{platform(row.platform)} · {row.source} · {roomLabel(row.link)}</small></span>
          <time dateTime={row.at}>{arrivalLabel(row.at)}</time>
          <Signal tone={booked ? 'mint' : 'off'}>{row.status} ›</Signal>
        </button>)}
      </section>
    })}
    <Drawer open={Boolean(selected)} onClose={() => open(null)} label="Bot booking">
      {selected && <div key={selected.id} className="bs-bot-field">
        <h2>{selected.title}</h2>
        <strong>{arrivalLabel(selected.at)}</strong>
        <span>{platform(selected.platform)} · {selected.source}</span>
        <span style={{ overflowWrap: 'anywhere' }}>{roomLabel(selected.link)}</span>
        <BookingStatus id={s?.id} link={selected.link} at={selected.at} />
        {s?.mine && !s.calendar_event_key && <ManualBooking {...selected} refresh={refresh} />}
        {s && !s.mine && <p>Booked by another workspace member.</p>}
        {selected.event && <Link className="bs-key sm" to={'/meetings/upcoming?event=' + encodeURIComponent(selected.event.id)}>
          {selected.source === 'Manual' ? 'View calendar meeting' : 'Manage calendar booking'}
        </Link>}
        {s && <Link className="bs-key sm" to={'/meetings/' + s.meeting_id}>Open bot details</Link>}
      </div>}
    </Drawer>
  </div>
}
