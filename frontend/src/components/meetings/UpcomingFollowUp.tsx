import React, { useMemo, useState } from 'react'
import { Key, Section, Signal, Switch } from '../bench'
import { calendarApi } from '../../services/api'
import { followUpGuests, readFollowUp, type FollowUpMode, type FollowUpPref, type UpcomingEvent } from '../../services/upcomingView'

/**
 * Meetings › Upcoming › a meeting: its follow-up email settings, chosen before
 * the meeting (2026-12-18). Send on its own, review first, or don't send, and
 * exactly who gets it, for this meeting or the whole series. A calendar
 * meeting with no settings waits for review after the minutes land.
 * PUT /api/calendar/follow-up-pref.
 */

const OPTIONS: { value: FollowUpMode; label: string }[] = [
  { value: 'auto', label: 'Send on its own' },
  { value: 'review', label: 'Review first' },
  { value: 'off', label: 'Don’t send' },
]

const HELP: Record<FollowUpMode, string> = {
  auto: 'Goes to the people ticked below 2 hours after the meeting. You can still edit or stop it on the meeting’s Follow-up tab.',
  review: 'Drafted when the minutes land, then waits on the meeting’s Follow-up tab until you press Send.',
  off: 'No follow-up is drafted for this meeting. You can still write one by hand afterwards.',
}

interface Props {
  event: UpcomingEvent
  onSaved: (pref: FollowUpPref | null) => void
}

export default function UpcomingFollowUp({ event, onSaved }: Props): React.ReactElement | null {
  const guests = useMemo(() => followUpGuests(event), [event])
  const pref = event.followUp ?? null
  const [mode, setMode] = useState<FollowUpMode>(pref?.mode ?? 'review')
  const [picked, setPicked] = useState<Set<string>>(() => new Set(
    (pref?.recipients ?? guests.filter((g) => !g.declined)).map((g) => g.email.toLowerCase()),
  ))
  const [series, setSeries] = useState<boolean>(Boolean(event.seriesId) && (pref ? pref.series : true))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  // People chosen earlier who are no longer on the invite still count.
  const people = useMemo(() => {
    const known = new Set(guests.map((g) => g.email.toLowerCase()))
    const extra = (pref?.recipients ?? []).filter((r) => !known.has(r.email.toLowerCase())).map((r) => ({ ...r, declined: false }))
    return [...guests, ...extra]
  }, [guests, pref])

  if (!event.key || event.allDay || people.length === 0) return null

  const toggle = (email: string): void => {
    const k = email.toLowerCase()
    setPicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
    setSaved(false)
    setError('')
  }

  const save = async (): Promise<void> => {
    const recipients = mode === 'off' ? null : people.filter((p) => picked.has(p.email.toLowerCase())).map((p) => ({ name: p.name, email: p.email }))
    if (recipients && recipients.length === 0) { setError('Tick at least one person, or choose Don’t send.'); return }
    setBusy(true)
    setError('')
    try {
      const res = await calendarApi.setFollowUpPref({
        eventKey: event.key,
        copyKeys: event.copyKeys ?? [],
        seriesId: event.seriesId ?? null,
        applyToSeries: series && Boolean(event.seriesId),
        mode,
        recipients,
      }) as { followUp?: unknown }
      setSaved(true)
      onSaved(readFollowUp(res?.followUp))
    } catch {
      setError('Could not save the follow-up settings. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="bs-up-fu" aria-label="Follow-up email">
      <Section title="Follow-up email" level={3} />
      {!pref && (
        <p className="bs-up-fu-ask">
          <Signal tone="brand">Not set</Signal>
          <span>Until you choose, this meeting’s follow-up waits for you to review it.</span>
        </p>
      )}
      <Switch label="Follow-up email" options={OPTIONS} value={mode} disabled={busy} onChange={(m) => { setMode(m); setSaved(false); setError('') }} />
      <p className="bs-up-fu-help">{HELP[mode]}</p>
      {mode !== 'off' && (
        <fieldset className="bs-up-fu-people" disabled={busy}>
          <legend className="bs-lbl">Send to</legend>
          {people.map((p) => (
            <label key={p.email}>
              <input type="checkbox" className="bs-check" checked={picked.has(p.email.toLowerCase())} onChange={() => toggle(p.email)} />
              <span className="bs-up-fu-who">
                <span>{p.name || p.email}</span>
                {p.name && <span className="bs-up-fu-mail">{p.email}</span>}
              </span>
              {p.declined && <span className="bs-up-fu-mail">Declined</span>}
            </label>
          ))}
        </fieldset>
      )}
      {event.seriesId && (
        <label className="bs-up-fu-series">
          <input type="checkbox" className="bs-check" checked={series} disabled={busy} onChange={(e) => { setSeries(e.target.checked); setSaved(false) }} />
          Use for every meeting in this series
        </label>
      )}
      <div className="bs-up-fu-keys">
        <Key size="sm" disabled={busy} onClick={() => { void save() }}>{busy ? 'Saving…' : 'Save follow-up settings'}</Key>
        {saved && <span className="bs-up-fu-help" role="status">Saved{series && event.seriesId ? ' for the series' : ''}.</span>}
      </div>
      {error && <p className="bs-up-fu-err" role="alert">{error}</p>}
    </section>
  )
}
