/**
 * Send the bot: paste a link, confirm consent, go. Used in the "Send a
 * bot" panel (Bot page, Meetings, Today). Invitees for
 * the opt-out email sit behind a disclosure; the bot's name is a workspace
 * setting, not a per-launch field. The consent line adapts to the
 * workspace's jurisdiction, with the full note behind "Why".
 */

import React, { useEffect, useMemo, useState } from 'react'
import { askForDeviceNotices } from '../../services/deviceNotify'
import { Loader2 } from 'lucide-react'
import { useOrgSafe } from '../../contexts/OrgContext'
import { settingsApi, botsApi } from '../../services/api'
import { Key, Switch, TextInput, TextArea } from '../bench'
import { isPhonePage, meetingLinkFrom } from '../../services/meetingLink'
import { BOT_LAUNCHED_EVENT, PLATFORM_LABEL } from '../../services/botView'
import MeetingProfileField from '../intelligence/MeetingProfileField'
import BotArrival, { useBotArrival } from './BotArrival'

const ADMIN_ROLES = ['owner', 'admin']

const PLATFORMS = [
  { value: 'meet', label: 'Meet' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'teams', label: 'Teams' },
]

export function detectPlatform(url) {
  const u = String(url || '').toLowerCase()
  if (u.includes('zoom.us')) return 'zoom'
  if (u.includes('teams.microsoft') || u.includes('teams.live')) return 'teams'
  return 'meet'
}

/** The platform when the link says it plainly; null for a vanity or company link we have to ask about. */
export function knownPlatform(url) {
  try {
    const host = new URL(String(url || '').trim()).hostname.toLowerCase()
    if (host === 'meet.google.com') return 'meet'
    if (/(^|\.)zoom\.us$/.test(host)) return 'zoom'
    if (/(^|\.)teams\.(microsoft|live)\.com$/.test(host)) return 'teams'
  } catch { /* still typing */ }
  return null
}

export function isMeetingUrl(url) {
  try {
    const parsed = new URL(String(url || '').trim())
    return parsed.protocol === 'https:' && parsed.hostname.includes('.') && !isPhonePage(parsed.href)
  } catch {
    return false
  }
}

export function parseEmails(text) {
  return String(text || '').split(/[\n,;\s]+/).map((s) => s.trim().toLowerCase()).filter((s) => s.includes('@'))
}

export const CONSENT = {
  permissive: {
    label: 'Everyone in this meeting has agreed to be recorded.',
    why: 'You confirm you have whatever consent your context needs. Entomate posts a notice in the meeting chat when the bot joins.',
  },
  two_party: {
    label: 'Every participant has explicitly agreed to be recorded.',
    why: 'Some US states (CA, FL, IL, MD, MA, MT, NV, NH, PA, WA) need all-party consent. The legal duty rests with you, not Entomate.',
  },
  gdpr: {
    label: 'I have a GDPR lawful basis, usually explicit consent, from every participant.',
    why: 'Needed when EU or UK participants may join. Keep a record of your lawful basis.',
  },
}

/** Plain words for a failed launch (the raw Recall message stays in the logs). */
export function launchError(err) {
  const data = err?.response?.data || {}
  const msg = String(data.message || err?.message || '')
  if (['bot_hours_exhausted', 'bot_already_sent', 'calendar_room', 'invalid_join_time'].includes(data.error)) return msg
  if (data.error === 'invalid_intelligence_profile') return 'That intelligence profile is unavailable. Choose another or use General.'
  if (data.error === 'consent_required' || /consent/i.test(msg)) return 'Tick the consent line first.'
  if (/too little time to reserve/i.test(msg)) return 'That join time is too close for a scheduled bot. Use Join now instead.'
  if (err?.status === 403 || /403|forbidden|insufficient role/i.test(msg)) return 'Only owners and admins can send the bot.'
  if (err?.isNetworkError) return 'Entomate could not reach the server. Check your connection and try again.'
  if (/invalid.*url|meeting_url/i.test(msg)) return 'That meeting link did not work. Copy it again from the invite.'
  return 'The bot could not be sent. Check the link and try again in a minute.'
}

export default function SendBotForm({ onLaunched, autoFocus = false, initialTiming = 'later' }) {
  const orgCtx = useOrgSafe()
  const org = orgCtx?.org
  const canSend = ADMIN_ROLES.includes(orgCtx?.myRole)

  const [typed, setUrl] = useState('')
  // What the bot is sent to: the video link, even when a whole invite or a phone link was pasted.
  const url = meetingLinkFrom(typed) ?? typed.trim()
  const [title, setTitle] = useState('')
  const [platform, setPlatform] = useState('meet')
  const [platformPicked, setPlatformPicked] = useState(false)
  const [consent, setConsent] = useState(false)
  const [emails, setEmails] = useState('')
  const [jurisdiction, setJurisdiction] = useState('permissive')
  const [sending, setSending] = useState(false)
  const [timing, setTiming] = useState(initialTiming)
  const [error, setError] = useState(null)
  const [profileId, setProfileId] = useState('')

  useEffect(() => {
    if (!org?.id || !canSend) return
    let cancelled = false
    settingsApi.getWorkspace(org.id)
      .then((res) => {
        const j = res?.data?.settings?.data_controls_json?.consent_jurisdiction || res?.settings?.data_controls_json?.consent_jurisdiction
        if (!cancelled && CONSENT[j]) setJurisdiction(j)
      })
      .catch(() => { /* default copy */ })
    return () => { cancelled = true }
  }, [org?.id, canSend])

  useEffect(() => {
    if (!platformPicked || knownPlatform(url)) setPlatform(detectPlatform(url))
  }, [url, platformPicked])

  const invitees = useMemo(() => parseEmails(emails), [emails])
  const copy = CONSENT[jurisdiction] || CONSENT.permissive
  const urlOk = isMeetingUrl(url)
  const scheduled = timing === 'later'
  const arrival = useBotArrival(url, canSend && scheduled)
  const calendarRoom = scheduled && arrival.calendarRoom
  const ready = canSend && urlOk && consent && !sending && org?.id && !calendarRoom
    && (!scheduled || (arrival.valid && (!arrival.lookup || arrival.calendar)))

  if (!canSend) {
    return <p className="bs-bot-note">Only owners and admins can send the bot.</p>
  }

  const submit = async (e) => {
    e.preventDefault()
    if (!ready) return
    setSending(true)
    setError(null)
    askForDeviceNotices()
    const meetingId = crypto.randomUUID()
    try {
      const submitBot = scheduled ? botsApi.schedule : botsApi.launch
      const res = await submitBot({
        ...(scheduled ? { joinAt: arrival.date.toISOString() } : {}),
        workspaceId: org.id,
        meetingId,
        meetingUrl: url.trim(),
        ...(scheduled && (title.trim() || arrival.match?.title) ? { title: title.trim() || arrival.match.title } : {}),
        platform,
        consentAcknowledged: true,
        participantEmails: invitees,
        ...(profileId ? { intelligenceProfileId: profileId } : {}),
      })
      window.dispatchEvent(new CustomEvent(BOT_LAUNCHED_EVENT))
      onLaunched?.({ sessionId: res?.sessionId, meetingId, scheduled, attendees: res?.attendees || [] })
      arrival.reset()
      setTitle('')
      setTiming(initialTiming)
      setUrl(''); setConsent(false); setEmails(''); setPlatformPicked(false); setProfileId('')
    } catch (err) {
      setError(launchError(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <form className="bs-bot-form" onSubmit={submit} noValidate>
      <div className="bs-bot-field">
        <span className="bs-lbl">When should the bot join?</span>
        <Switch label="Bot arrival" value={timing}
          options={[{ value: 'later', label: 'Schedule for later' }, { value: 'now', label: 'Join now' }]}
          onChange={(value) => { if (!sending) setTiming(value) }} />
      </div>
      <label className="bs-bot-field">
        <span className="bs-lbl">Meeting link</span>
        <TextInput
          type="url"
          inputMode="url"
          placeholder="https://meet.google.com/abc-defg-hij"
          value={typed}
          onChange={(e) => setUrl(e.target.value)}
          onPaste={(e) => {
            const link = meetingLinkFrom(e.clipboardData.getData('text'))
            if (link) { e.preventDefault(); setUrl(link) }
          }}
          autoFocus={autoFocus}
          aria-invalid={url.length > 0 && !urlOk}
        />
        {url.length > 8 && !urlOk && <span className="bs-bot-hint">{isPhonePage(url)
          ? 'That link lists phone numbers, which a bot cannot use. Paste the video link from the invite.'
          : 'Paste the full https:// link from the invite, or the whole invite.'}</span>}
        {knownPlatform(url) && <span className="bs-bot-hint">{PLATFORM_LABEL[knownPlatform(url)]} link{typed.trim() !== url && `: ${url}`}</span>}
      </label>

      {scheduled && <BotArrival arrival={arrival} disabled={sending} />}
      {scheduled && <label className="bs-bot-field">Meeting name (optional)
        <TextInput value={title} placeholder={arrival.match?.title || 'Meeting name'} maxLength={200}
          onChange={e => setTitle(e.target.value)} disabled={sending} />
      </label>}

      {!calendarRoom && <>
        {/* Asked only when the link does not say. */}
        {urlOk && !knownPlatform(url) && <div className="bs-bot-field">
          <span className="bs-lbl">Which app is this link for?</span>
          <Switch
            label="Meeting platform"
            options={PLATFORMS}
            value={platform}
            onChange={(v) => { setPlatform(v); setPlatformPicked(true) }}
          />
        </div>}

        <MeetingProfileField value={profileId} onChange={setProfileId} disabled={sending} />

        <details className="bs-bot-more">
          <summary>Invitees (optional){invitees.length > 0 && ` · ${invitees.length}`}</summary>
          <p className="bs-bot-hint">Each gets an email before the call with a link to opt out. People who opt out are left out of the captions and the transcript. If we can’t tell which voice is theirs, we ask you before anything is saved.</p>
          <TextArea
            rows={3}
            placeholder="dana@acme.com, sam@acme.com"
            value={emails}
            onChange={(e) => setEmails(e.target.value)}
            aria-label="Invitee emails"
          />
        </details>

        <div className="bs-bot-consent">
          <label className="bs-aj-consent">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>{copy.label}</span>
          </label>
          <details className="bs-bot-why">
            <summary>Why</summary>
            <p className="bs-bot-hint">{copy.why}</p>
          </details>
        </div>

        {error && <p className="bs-bot-note bs-bot-err" role="alert">{error}</p>}

        <div className="bs-bot-send">
          <Key type="submit" variant="primary" disabled={!ready}>
            {sending && <Loader2 className="animate-spin" aria-hidden="true" />}{scheduled ? 'Schedule bot' : 'Send bot now'}
          </Key>
        </div>
      </>}
    </form>
  )
}
