import React, { useEffect, useRef, useState } from 'react'
import { calendarApi } from '../../services/api'
import { CALENDAR_NAME, offered, readProvider } from '../../services/calendarProvider'
import { inNativeApp, providerReturnUrl } from '../../services/nativeShell'
import type { CalendarProvider, CalendarProviders } from '../../services/calendarProvider'
import { Key, Signal } from '../bench'

const RETURN_URL = '/settings?s=connections&dr=calendar'
const COMPANY: Record<CalendarProvider, string> = { google: 'Google', microsoft: 'Outlook' }

export interface CalendarStatus {
  configured?: boolean
  connected?: boolean
  provider?: string | null
  providers?: CalendarProviders
  outlook?: { adminConsentUrl?: string }
}
interface Calendar { id?: string; summary?: string; primary?: boolean }

interface Props {
  status: CalendarStatus | null | undefined
  oauthError: string | null
  onDisconnect: () => Promise<void>
}

const OAUTH_ERRORS: Record<string, string> = {
  cancelled: 'Google authorization was canceled.',
  failed: 'Google Calendar could not be connected. Try choosing your account again.',
  outlook_cancelled: 'Outlook was not connected. If Microsoft asked for admin approval, send your Microsoft 365 admin the approval link below.',
  outlook_failed: 'Outlook could not be connected. Try choosing your account again.',
  outlook_no_mailbox: 'That Microsoft account has no Outlook calendar. Choose another account.',
}

export default function CalendarConnectionSettings({ status, oauthError, onDisconnect }: Props): React.ReactElement {
  const [primary, setPrimary] = useState<Calendar>()
  const [busy, setBusy] = useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const accountButton = useRef<HTMLButtonElement>(null)
  const focusAccountButton = () => requestAnimationFrame(() => accountButton.current?.focus())
  const connected = status?.connected === true
  const current = connected ? readProvider(status?.provider) ?? 'google' : null
  // The calendar in use comes first.
  const choices = offered(status?.providers).sort((a, b) => Number(b === current) - Number(a === current))
  const adminUrl = status?.outlook?.adminConsentUrl

  useEffect(() => {
    if (!connected) return
    let active = true
    calendarApi.getCalendars()
      .then((result) => {
        if (active) setPrimary(result?.calendars?.find((calendar) => calendar.primary))
      })
      .catch(() => { /* You can still switch if the provider cannot return the current calendar. */ })
    return () => { active = false }
  }, [connected])

  const connect = async (provider: CalendarProvider) => {
    setBusy(true)
    setError('')
    try {
      const result = await calendarApi.getAuthUrl(providerReturnUrl(RETURN_URL), provider)
      if (!result?.authUrl) throw new Error('Missing calendar authorization link')
      window.location.assign(result.authUrl)
      if (inNativeApp()) setBusy(false)
    } catch {
      setError(`Could not open the ${COMPANY[provider]} account picker. Try again.`)
      setBusy(false)
    }
  }

  const disconnect = async () => {
    setBusy(true)
    setError('')
    try {
      await calendarApi.disconnect()
      setPrimary(undefined)
      setConfirmDisconnect(false)
      await onDisconnect()
    } catch {
      setError('Could not disconnect the calendar. Try again.')
    } finally {
      setBusy(false)
      focusAccountButton()
    }
  }

  const copyAdminLink = async () => {
    try {
      await navigator.clipboard.writeText(adminUrl ?? '')
      setCopied(true)
    } catch {
      setError('Could not copy the link. Try again.')
    }
  }

  const keyLabel = (p: CalendarProvider): string => {
    if (p === current) return `Switch ${COMPANY[p]} account`
    return connected ? `Use ${COMPANY[p]} instead` : `Choose ${COMPANY[p]} account`
  }

  return (
    <>
      <p className="bs-set-note">
        Choose the account whose primary calendar Entomate should use. You can connect your work calendar while staying signed in to Entomate with your personal account.
        {choices.length > 1 && ' Entomate uses one calendar at a time.'}
      </p>
      {status === undefined && <p className="bs-set-note" role="status">Checking your calendar…</p>}
      {status === null && <p className="bs-set-note" role="status">Calendar status is unavailable.</p>}
      {status?.configured === false && <p className="bs-set-note">Calendars are unavailable on this server.</p>}
      {oauthError && OAUTH_ERRORS[oauthError] && (
        <p className="bs-set-note" role={oauthError.endsWith('cancelled') ? 'status' : 'alert'}>{OAUTH_ERRORS[oauthError]}</p>
      )}
      {error && <p className="bs-set-note" role="alert">{error}</p>}
      {status?.configured && (
        <>
          <div className="bs-set-row">
            <div className="bs-set-l">
              <b>{current ? CALENDAR_NAME[current] : 'Primary calendar'}</b>
              {connected && primary && <span style={{ overflowWrap: 'anywhere' }}>{primary.id || primary.summary}</span>}
            </div>
            <Signal tone={connected ? 'live' : 'off'}>{connected ? 'Connected' : 'Not connected'}</Signal>
          </div>
          {connected && (
            <p className="bs-set-note">
              Switching or disconnecting turns off bot auto-join and withdraws future bots scheduled from this calendar.
            </p>
          )}
          <div className="bs-set-keys">
            {choices.map((p, i) => (
              <Key key={p} ref={i === 0 ? accountButton : undefined} variant={!connected || p === current ? 'primary' : 'plain'}
                disabled={busy || confirmDisconnect} onClick={() => { void connect(p) }}>
                {keyLabel(p)}
              </Key>
            ))}
            {connected && !confirmDisconnect && (
              <Key disabled={busy} onClick={() => setConfirmDisconnect(true)}>Disconnect</Key>
            )}
            {confirmDisconnect && (
              <>
                <Key autoFocus variant="danger" disabled={busy} onClick={() => { void disconnect() }}>Confirm disconnect</Key>
                <Key disabled={busy} onClick={() => { setConfirmDisconnect(false); focusAccountButton() }}>Cancel</Key>
              </>
            )}
          </div>
          {adminUrl && current !== 'microsoft' && (
            <>
              <p className="bs-set-note">
                Work or school Outlook account? Many organizations need a Microsoft 365 admin to approve Entomate once. Send them this link.
              </p>
              <div className="bs-set-keys">
                <Key size="sm" onClick={() => { void copyAdminLink() }}>{copied ? 'Link copied' : 'Copy admin approval link'}</Key>
              </div>
            </>
          )}
        </>
      )}
    </>
  )
}
