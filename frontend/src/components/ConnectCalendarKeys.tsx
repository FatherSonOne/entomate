import React, { useState } from 'react'
import { calendarApi } from '../services/api'
import { inNativeApp, providerReturnUrl } from '../services/nativeShell'
import { offered } from '../services/calendarProvider'
import type { CalendarProvider, CalendarProviders } from '../services/calendarProvider'
import { Key } from './bench'
import type { KeySize } from './bench'

interface Props {
  providers: CalendarProviders | null | undefined
  returnUrl: string
  size?: KeySize
  onError: () => void
}

/** One key per calendar the server supports. With only one there is nothing to choose, so it names no provider. */
export default function ConnectCalendarKeys({ providers, returnUrl, size, onError }: Props): React.ReactElement {
  const [busy, setBusy] = useState(false)
  const choices = offered(providers)
  const connect = async (provider: CalendarProvider): Promise<void> => {
    setBusy(true)
    try {
      const { authUrl } = await calendarApi.getAuthUrl(providerReturnUrl(returnUrl), provider)
      if (!authUrl) throw new Error('Missing calendar authorization link')
      window.location.assign(authUrl)
      // The app stays here while the browser opens, and the person may come back without connecting.
      if (inNativeApp()) setBusy(false)
    } catch {
      setBusy(false)
      onError()
    }
  }
  return (
    <div className="bs-title-keys">
      {choices.map((p) => (
        <Key key={p} size={size} disabled={busy} onClick={() => { void connect(p) }}>
          {choices.length === 1 ? 'Connect calendar' : p === 'google' ? 'Connect Google' : 'Connect Outlook'}
        </Key>
      ))}
    </div>
  )
}
