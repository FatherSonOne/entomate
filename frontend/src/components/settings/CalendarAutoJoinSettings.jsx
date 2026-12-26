/**
 * Settings › Bot auto-join
 *
 * Sends the meeting bot to calls on your connected calendar without a launch
 * step (feature audit 2026-11-22, rec 1). The backend
 * (services/calendarAutoJoin.js) schedules a bot ahead of time for
 * each qualifying event; this screen switches it on, picks the scope and
 * shows what it will do with the next day of events.
 * GET/PUT /api/calendar/auto-join.
 */

import React, { useCallback, useEffect, useState } from 'react'
import { SkeletonRows } from '../PageSkeleton'
import { calendarApi } from '../../services/api'
import { useOrg } from '../../contexts/OrgContext'
import { Key, Select, Signal, Toggle } from '../bench'
import { CALENDAR_NAME, readProvider } from '../../services/calendarProvider'
import { lastCheckedLabel, toHealth } from '../../services/autoJoinHealth'

const SCOPES = [
  { id: 'organized', label: 'Meetings I organise' },
  { id: 'all', label: 'Every meeting with a video link' },
]

const LEAD_TIMES = Array.from({ length: 6 }, (_, n) => ({
  value: String(n),
  label: n === 0 ? 'At meeting start' : `${n} minute${n === 1 ? '' : 's'} early`,
}))

const PLATFORM = { meet: 'Google Meet', zoom: 'Zoom', teams: 'Teams' }

const REASON = {
  no_link: 'No video link',
  not_organizer: 'Someone else organises it',
  no_invitees: 'Nobody else invited',
  declined: 'You declined',
  not_invited: 'No invitation found',
  zoom_required: 'Zoom required',
  cancelled: 'Cancelled',
  started: 'Already started',
  later: 'Later',
}

const BOT_STATUS = {
  pending: 'Bot scheduled',
  launching: 'Bot scheduled',
  joining: 'Bot joining',
  in_call: 'Bot in the call',
  timeout: 'Bot timed out',
  completed: 'Recorded',
  failed: 'Bot failed',
}

const timeFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

function rowSignal(e, enabled) {
  if (e.botStatus) return { tone: ['failed', 'timeout'].includes(e.botStatus) ? 'brand' : 'live', text: BOT_STATUS[e.botStatus] || 'Bot scheduled' }
  if (!e.join) return { tone: 'off', text: REASON[e.reason] || 'Skipped' }
  return enabled ? { tone: 'ai', text: 'Bot will join' } : { tone: 'off', text: 'Would join' }
}

function SharedCalendars({ selected, disabled, save }) {
  const [available, setAvailable] = useState(null)
  const [failed, setFailed] = useState(false)
  const [changes, setChanges] = useState({})
  const [limits, setLimits] = useState({})
  useEffect(() => {
    let active = true
    calendarApi.getCalendars().then(result => {
      if (active) setAvailable((result.calendars || []).filter(c =>
        !c.primary && ['reader', 'writer', 'owner'].includes(c.accessRole)))
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [])
  const saved = new Set(selected.map(c => c.id))
  const choices = new Map(selected.map(c => [c.id, c.name]))
  for (const c of available || []) choices.set(c.id, c.summary || c.id)
  const checked = id => changes[id] ?? saved.has(id)
  const ids = [...choices.keys()]
  const savedLimit = id => !saved.has(id) || Boolean(selected.find(c => c.id === id)?.invitedOnly)
  const limited = id => limits[id] ?? savedLimit(id)
  const dirty = ids.some(id => checked(id) !== saved.has(id) || (checked(id) && limited(id) !== savedLimit(id)))
  return <section className="bs-aj-next" aria-labelledby="shared-zoom">
    <h3 className="bs-h3" id="shared-zoom">Shared calendars for Zoom</h3>
    <p className="bs-agents-note">Your primary calendar stays included. Matching copies share one bot. With invitations required, your connected account must be listed as a guest on either copy. Declined invitations are skipped.</p>
    {failed ? <p role="alert">Could not list calendars. Reopen settings to retry.</p>
      : !available ? <p role="status">Loading calendars…</p>
      : !ids.length && <p className="bs-agents-note">No additional calendars with access to event details.</p>}
    {ids.map(id => <div key={id}><label className="bs-aj-consent">
      <input type="checkbox" checked={checked(id)} disabled={disabled}
        onChange={e => setChanges({ ...changes, [id]: e.target.checked })} />
      <span title={id}>{choices.get(id)}{available && !available.some(c => c.id === id) && ' · Unavailable'}</span>
    </label>
      {checked(id) && <label className="bs-aj-consent" style={{ marginInlineStart: '1.5rem' }}>
        <input type="checkbox" checked={limited(id)} disabled={disabled}
          aria-label={`Require my invitation on ${choices.get(id)}`}
          onChange={e => setLimits({ ...limits, [id]: e.target.checked })} />
        <span>Only Zoom meetings I’m invited to</span>
      </label>}
      {checked(id) && !limited(id) && <p className="bs-agents-note">The bot may join meetings you weren’t invited to.</p>}
    </div>)}
    {dirty && <Key disabled={disabled} onClick={() => save({
      calendarIds: ids.filter(checked), invitedOnlyIds: ids.filter(id => checked(id) && limited(id)),
    })}>Save calendars</Key>}
  </section>
}

export default function CalendarAutoJoinSettings({ onManageCalendar }) {
  const { org, myRole } = useOrg()
  const canSend = myRole === 'owner' || myRole === 'admin'
  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(null)
  const [consent, setConsent] = useState(false)

  const load = useCallback(async () => {
    try {
      // A partial response (no settings yet) must not crash Settings: fill the defaults.
      const res = (await calendarApi.getAutoJoin()) || {}
      setState({ ...res, settings: { enabled: false, scope: 'organized', lead_minutes: 0, ...(res.settings || {}) }, upcoming: Array.isArray(res.upcoming) ? res.upcoming : [] })
    } catch (err) {
      setError(err.message || 'Could not load auto-join settings')
    }
  }, [])

  useEffect(() => { load() }, [load])

  const save = async (patch) => {
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const settings = state.settings
      const body = {
        enabled: patch.enabled ?? settings.enabled,
        scope: patch.scope ?? settings.scope,
        orgId: org?.id,
        ...(patch.calendarIds ? { calendarIds: patch.calendarIds, invitedOnlyIds: patch.invitedOnlyIds } : {}),
        ...(patch.leadMinutes !== undefined ? { leadMinutes: patch.leadMinutes } : {}),
        ...(patch.enabled && !settings.consent_at ? { consentAcknowledged: consent } : {}),
      }
      const res = await calendarApi.updateAutoJoin(body)
      setNotice(
        body.enabled
          ? 'Auto-join settings saved. Invitees get an email with an opt-out link when a bot is scheduled.'
          : res.withdrawn ? `Off. ${res.withdrawn} scheduled bot${res.withdrawn === 1 ? '' : 's'} withdrawn.` : 'Auto-join is off. Settings saved.'
      )
      await load()
    } catch (err) {
      setError(err.message || 'Could not save')
    } finally {
      setSaving(false)
    }
  }

  if (error && !state) return <p className="bs-agents-note bs-agents-err" role="alert">{error}</p>
  if (!state) return <SkeletonRows label="Loading auto-join settings" shape="setting" count={3} />

  const { settings, connected, configured, botsConfigured, upcoming, previewError } = state
  const health = toHealth(state.health)
  const lastChecked = lastCheckedLabel(health.lastRunAt)
  const needsConsent = !settings.consent_at
  const calendarName = CALENDAR_NAME[readProvider(state.provider)] || 'Calendar'

  if (!configured || !botsConfigured) {
    return (
      <p className="bs-agents-note">
        Auto-join is not available yet: {!configured && !botsConfigured ? 'calendars and the meeting bot are' : !configured ? 'calendars are' : 'the meeting bot is'} not
        switched on for this Entomate server. Whoever runs the server can turn this on.
      </p>
    )
  }

  return (
    <div className="bs-agents">
      <p className="bs-agents-note">
        The bot joins calls on your calendar by itself, records and transcribes them, and the meeting shows up
        with its summary and action items. It only joins calls with a Google Meet, Zoom or Teams link and at least one
        other invitee, and never a meeting you declined.
      </p>

      <ul className="bs-agents-list">
        <li className="bs-agents-row">
          <div className="bs-agents-main">
            <div className="bs-agents-head">
              <span className="bs-h3">{calendarName}</span>
              <Signal tone={connected ? 'mint' : 'off'}>{connected ? 'Connected' : 'Not connected'}</Signal>
            </div>
            <p className="bs-agents-what">Auto-join reads the primary calendar of your connected account.</p>
          </div>
          <Key onClick={onManageCalendar}>{connected ? 'Manage calendar' : 'Connect'}</Key>
        </li>

        <li className="bs-agents-row">
          <div className="bs-agents-main">
            <div className="bs-agents-head">
              <span className="bs-h3">Auto-join</span>
              <Signal tone={settings.enabled ? 'ai' : 'off'}>{settings.enabled ? 'On' : 'Off'}</Signal>
            </div>
            <div className="bs-agents-bar">
              <span className="bs-lbl" id="aj-scope">Join</span>
              <Select
                className="bs-agents-select"
                aria-labelledby="aj-scope"
                sheetLabel="Auto-join: which meetings"
                value={settings.scope}
                disabled={!connected || saving || !canSend}
                onChange={(v) => save({ scope: v })}
                options={SCOPES.map((s) => ({ value: s.id, label: s.label }))}
              />
            </div>
            <div className="bs-agents-bar">
              <span className="bs-lbl" id="aj-lead">Bot arrival</span>
              <Select
                className="bs-agents-select"
                aria-labelledby="aj-lead"
                sheetLabel="Bot arrival"
                value={String(settings.lead_minutes)}
                disabled={!connected || saving || !canSend}
                onChange={(v) => save({ leadMinutes: Number(v) })}
                options={LEAD_TIMES}
              />
            </div>
            {!settings.enabled && needsConsent && connected && canSend && (
              <label className="bs-aj-consent">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                <span>
                  I’ll make sure the people I meet know the meeting is recorded. The bot also says so when it joins, and
                  invitees get an email with a link to opt out.
                </span>
              </label>
            )}
            {!canSend && <p className="bs-agents-what">Only workspace owners and admins can send the bot.</p>}
            {settings.enabled && (
              <p className="bs-agents-what" data-testid="aj-last-checked">
                {lastChecked ? `Calendar last checked ${lastChecked}.` : 'Not checked yet. It checks every few minutes and whenever you open Entomate.'}
                {health.missed.length > 0 && ` Missed today: ${health.missed.map((m) => m.title).join(', ')}.`}
              </p>
            )}
          </div>
          <Toggle
            checked={settings.enabled}
            disabled={!connected || saving || !canSend || (!settings.enabled && needsConsent && !consent)}
            label={settings.enabled ? 'Turn off auto-join' : 'Turn on auto-join'}
            onChange={(v) => save({ enabled: v })}
          />
        </li>
      </ul>

      {connected && <SharedCalendars key={JSON.stringify(settings.sharedCalendars || [])}
        selected={settings.sharedCalendars || []} disabled={saving || !canSend} save={save} />}

      {error && <p className="bs-agents-note bs-agents-err" role="alert">{error}</p>}
      {notice && <p className="bs-agents-note" role="status">{notice}</p>}

      {connected && (
        <section className="bs-aj-next" aria-labelledby="bs-aj-next-h">
          <h3 id="bs-aj-next-h" className="bs-lbl">Next 24 hours</h3>
          {previewError && <p className="bs-agents-note bs-agents-err">{previewError}</p>}
          {!previewError && upcoming.length === 0 && <p className="bs-agents-note">Nothing on your calendar.</p>}
          {upcoming.length > 0 && (
            <ul className="bs-aj-list">
              {upcoming.map((e) => {
                const sig = rowSignal(e, settings.enabled)
                return (
                  <li key={`${e.id}-${e.start}`} className="bs-aj-row">
                    <span className="bs-aj-time">{timeFmt.format(new Date(e.start))}</span>
                    <span className="bs-aj-title">
                      {e.title}
                      {e.platform && <span className="bs-aj-plat">{PLATFORM[e.platform]}</span>}
                    </span>
                    <Signal tone={sig.tone}>{sig.text}</Signal>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
