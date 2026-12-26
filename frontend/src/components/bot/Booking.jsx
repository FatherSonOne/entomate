import React, { useEffect, useState } from 'react'
import { Key, Signal, TextInput } from '../bench'
import BotArrival, { useBotArrival } from './BotArrival'
import { botsApi, calendarApi } from '../../services/api'

export const arrivalLabel = iso => new Date(iso).toLocaleString(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  ...(new Date(iso).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
})
export function roomLabel(url) {
  try {
    const { hostname, pathname } = new URL(url)
    return /teams\./.test(hostname) ? hostname : hostname + pathname
  } catch { return 'Room unavailable' }
}

/** The bot service holds this booking with the same room and time. */
export const BOOKING_CONFIRMED = 'Booking confirmed'

export function verifyReservation(state, link, at) {
  const last = state?.status_changes?.at(-1)?.code
  if (!state?.id || !Array.isArray(state.status_changes)) return 'Could not check'
  if (last && !['scheduled', 'ready', 'pending'].includes(last)) {
    return ({ joining_call: 'Joining', in_waiting_room: 'Waiting for admission', in_call_recording: 'Recording',
      in_call_not_recording: 'In call', fatal: 'Bot failed', done: 'Bot finished' })[last] || 'See the Bot page'
  }
  if (Date.parse(state.join_at) !== Date.parse(at)) return 'Check arrival time'
  if (Date.parse(at) <= Date.now()) return 'Leaving now'
  const actual = state.meeting_url
  if (typeof actual === 'string') return actual === link ? BOOKING_CONFIRMED : 'Check meeting link'
  try {
    const url = new URL(link)
    const id = url.pathname.replace(/\/$/, '').split('/').pop()
    if (!actual?.meeting_id || !id) return 'Room not confirmed'
    if (/(^|\.)zoom\.us$/.test(url.hostname) && actual.platform === 'zoom') {
      if (String(actual.meeting_id) !== id) return 'Check Zoom room'
      if ((url.searchParams.get('pwd') || '') !== (actual.meeting_password || '')) return 'Check Zoom passcode'
      return BOOKING_CONFIRMED
    }
    if (url.hostname === 'meet.google.com' && actual.platform === 'google_meet') {
      return actual.meeting_id === id ? BOOKING_CONFIRMED : 'Check Meet room'
    }
  } catch { /* Never show verification for an unknown link. */ }
  return 'Room not confirmed'
}

export function BookingStatus({ id, link, at, auto = true }) {
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!id || (!auto && !attempt)) return
    let active = true
    setResult(null)
    const check = async () => {
      let label
      try { label = verifyReservation(await botsApi.getState(id), link, at) }
      catch { label = 'Could not check' }
      if (active) setResult({ label, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })
    }
    check()
    return () => { active = false }
  }, [id, link, at, auto, attempt])
  if (!id) return <p className="bs-bot-note">Planned from your calendar. Entomate books the bot closer to the time.</p>
  const loading = (auto || attempt > 0) && !result
  return <div className="bs-bot-field" aria-live="polite">
    <Signal tone={result?.label === BOOKING_CONFIRMED ? 'mint' : result ? 'brand' : 'off'}>
      {result?.label || (loading ? 'Checking the booking…' : 'Booked, not checked yet')}
    </Signal>
    {result && <span className="bs-bot-note">{result.label === BOOKING_CONFIRMED && 'The room and time match. '}Checked {result.time}</span>}
    <div><Key size="sm" disabled={loading} onClick={() => retry(n => n + 1)}>Check again</Key></div>
  </div>
}

export function ManualBooking({ id, title, link, at, event, refresh }) {
  const [action, setAction] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editable = Date.parse(at) > Date.now() + 600000
  const submit = async changes => {
    setBusy(true)
    setError('')
    try {
      // Keep this occurrence skipped when the manual bot moves or is withdrawn.
      if (event?.key && (!changes || changes.meetingUrl !== link || Date.parse(changes.joinAt) !== Date.parse(at))) {
        await calendarApi.setAutoJoinOverride(event.key, 'skip', event.copyKeys)
      }
      if (changes) await botsApi.editSchedule(id, changes)
      else await botsApi.stop(id, 'manual_booking_cancelled')
      setAction('')
      refresh()
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Could not confirm the change. Refresh and check the booking.')
    } finally { setBusy(false) }
  }
  return <div className="bs-bot-field">
    {!action && <div>
      <Key size="sm" disabled={!editable} onClick={() => setAction('edit')}>Edit booking</Key>{' '}
      <Key size="sm" onClick={() => setAction('cancel')}>Cancel booking</Key>
      {!editable && <p>Editing closes 10 minutes before arrival.</p>}
    </div>}
    {action === 'edit' && <Edit title={title} link={link} at={at} busy={busy} submit={submit} />}
    {action === 'cancel' && <div>
      <p>Cancel this bot for {title} on {arrivalLabel(at)}? Other dates and the calendar invitation stay unchanged.</p>
      <Key size="sm" disabled={busy} onClick={() => submit(null)}>Confirm cancellation</Key>
    </div>}
    {action && <div><Key size="sm" disabled={busy} onClick={() => { setAction(''); setError('') }}>Keep original booking</Key></div>}
    {error && <p role="alert">{error}</p>}
  </div>
}

function Edit({ title, link, at, busy, submit }) {
  const [name, setName] = useState(title)
  const [url, setUrl] = useState(link)
  const [consent, setConsent] = useState(false)
  const arrival = useBotArrival('', false, at)
  return <div className="bs-bot-field">
    <label>Meeting name<TextInput value={name} maxLength={200} disabled={busy} onChange={e => setName(e.target.value)} /></label>
    <label>Meeting link<TextInput type="url" value={url} disabled={busy} onChange={e => setUrl(e.target.value)} /></label>
    <BotArrival arrival={arrival} disabled={busy} />
    <p className="bs-bot-note">Updates this bot only. The calendar invitation, profile and consent recipients stay unchanged.</p>
    <label><input type="checkbox" checked={consent} disabled={busy} onChange={e => setConsent(e.target.checked)} /> The same guests have agreed to this recording.</label>
    <div><Key disabled={busy || !arrival.valid || !url.trim() || !consent} onClick={() => submit({
      title: name.trim(), meetingUrl: url.trim(), joinAt: arrival.date.toISOString(), consentAcknowledged: true,
    })}>{busy ? 'Saving…' : 'Save booking'}</Key></div>
  </div>
}
