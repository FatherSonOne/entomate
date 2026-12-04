import React, { useEffect, useState } from 'react'
import { Key, Signal, TextInput } from '../bench'
import BotArrival, { useBotArrival } from './BotArrival'
import { botsApi, calendarApi } from '../../services/api'

export const arrivalLabel = iso => new Date(iso).toLocaleString(undefined, {
  weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})
export function roomLabel(url) {
  try {
    const { hostname, pathname } = new URL(url)
    return /teams\./.test(hostname) ? hostname : hostname + pathname
  } catch { return 'Room unavailable' }
}

export function verifyReservation(state, link, at) {
  const last = state?.status_changes?.at(-1)?.code
  if (!state?.id || !Array.isArray(state.status_changes)) return 'Unable to verify'
  if (last && !['scheduled', 'ready', 'pending'].includes(last)) {
    return ({ joining_call: 'Joining', in_waiting_room: 'Waiting for admission', in_call_recording: 'Recording',
      in_call_not_recording: 'In call', fatal: 'Bot failed', done: 'Bot finished' })[last] || 'Check bot status'
  }
  if (Date.parse(state.join_at) !== Date.parse(at)) return 'Check arrival time'
  if (Date.parse(at) <= Date.now()) return 'Awaiting dispatch'
  const actual = state.meeting_url
  if (typeof actual === 'string') return actual === link ? 'Verified by Recall' : 'Check meeting link'
  try {
    const url = new URL(link)
    const id = url.pathname.replace(/\/$/, '').split('/').pop()
    if (!actual?.meeting_id || !id) return 'Room unverified'
    if (/(^|\.)zoom\.us$/.test(url.hostname) && actual.platform === 'zoom') {
      if (String(actual.meeting_id) !== id) return 'Check Zoom room'
      if ((url.searchParams.get('pwd') || '') !== (actual.meeting_password || '')) return 'Check Zoom passcode'
      return 'Verified by Recall'
    }
    if (url.hostname === 'meet.google.com' && actual.platform === 'google_meet') {
      return actual.meeting_id === id ? 'Verified by Recall' : 'Check Meet room'
    }
  } catch { /* Never show verification for an unknown link. */ }
  return 'Room unverified'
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
      catch { label = 'Unable to verify' }
      if (active) setResult({ label, time: new Date().toLocaleTimeString() })
    }
    check()
    return () => { active = false }
  }, [id, link, at, auto, attempt])
  if (!id) return <p className="bs-bot-note">Calendar plan · No provider reservation yet</p>
  const loading = (auto || attempt > 0) && !result
  return <div className="bs-bot-field" aria-live="polite">
    <Signal tone={result?.label === 'Verified by Recall' ? 'mint' : result ? 'brand' : 'off'}>
      {result?.label || (loading ? 'Checking reservation…' : 'Booked · Unverified')}
    </Signal>
    {result && <span className="bs-bot-note">{result.label === 'Verified by Recall' && 'Room and arrival match. Host admission may be required. '}Checked {result.time}</span>}
    <div><Key size="sm" disabled={loading} onClick={() => retry(n => n + 1)}>Verify booking</Key></div>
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
      setError(err?.response?.data?.message || err?.message || 'Could not confirm the change. Refresh and verify the booking.')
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
