import React, { useState } from 'react'
import { calendarApi } from '../services/api'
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
      const { authUrl } = await calendarApi.getAuthUrl(returnUrl, provider)
      if (!authUrl) throw new Error('Missing calendar authorization link')
      window.location.assign(authUrl)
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
