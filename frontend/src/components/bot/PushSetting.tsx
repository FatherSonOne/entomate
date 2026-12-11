/**
 * "Bot updates on this device": web push for joined/lobby/recording/left and the
 * minutes (services/pushNotify.ts). Per device: each phone or computer turns it on.
 */

import React, { useEffect, useState } from 'react'
import { Key, Signal } from '../bench'
import { pushApi } from '../../services/api'
import { currentPushState, turnPushOff, turnPushOn, type PushState } from '../../services/pushNotify'

const WORDS: Record<PushState, { tone: 'live' | 'off' | 'brand'; word: string; note: string }> = {
  on: { tone: 'live', word: 'On', note: 'This device gets a notification when your bot waits in a lobby, starts recording, leaves, and when the minutes are ready or fail.' },
  off: { tone: 'off', word: 'Off', note: 'Get your bot’s status on this device, even with Entomate closed.' },
  blocked: { tone: 'brand', word: 'Blocked', note: 'Notifications are blocked for Entomate in this browser. Allow them in the browser’s site settings, then come back.' },
  needs_home_screen: { tone: 'off', word: 'Home Screen first', note: 'On iPhone and iPad, tap Share, then Add to Home Screen. Open Entomate from that icon and turn this on there.' },
  unsupported: { tone: 'off', word: 'Not available', note: 'This browser cannot receive push notifications. Try Chrome, Edge, Firefox or Safari.' },
}

export default function PushSetting(): React.ReactElement {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    currentPushState().then((s) => { if (live) setState(s) }, () => { if (live) setState('unsupported') })
    return () => { live = false }
  }, [])

  const run = async (fn: () => Promise<PushState>, done?: string): Promise<void> => {
    setBusy(true)
    setNote(null)
    try {
      const next = await fn()
      setState(next)
      if (next === 'on' && done) {
        await pushApi.test().catch(() => {})
        setNote(done)
      }
    } catch {
      setNote('That did not work. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  if (!state) return <div className="bs-bot-field" aria-busy="true"><span className="bs-lbl">Bot updates on this device</span></div>
  const w = WORDS[state]
  return (
    <div className="bs-bot-field" data-testid="push-setting">
      <span className="bs-lbl">Bot updates on this device</span>
      <span><Signal tone={w.tone}>{w.word}</Signal></span>
      <p className="bs-bot-note">{w.note}</p>
      <div className="bs-title-keys">
        {state === 'off' && <Key variant="primary" size="sm" disabled={busy} onClick={() => void run(turnPushOn, 'Done. A test notification is on its way.')}>{busy ? 'Turning on…' : 'Turn on'}</Key>}
        {state === 'on' && <>
          <Key size="sm" disabled={busy} onClick={() => void run(async () => { await pushApi.test(); return 'on' }, 'Test sent.')}>Send a test</Key>
          <Key size="sm" disabled={busy} onClick={() => void run(turnPushOff)}>Turn off</Key>
        </>}
      </div>
      {note && <p className="bs-bot-note" role="status">{note}</p>}
    </div>
  )
}
