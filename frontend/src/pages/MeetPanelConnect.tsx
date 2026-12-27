import React, { useState } from 'react'
import { Key, TitleRule } from '../components/bench'
import { Logo } from '../components/Logo'
import { useAuth } from '../contexts/AuthContext'
import { meetPanelApi } from '../services/api'
import { sendToPanel } from '../services/meetPanel'
import '../components/meetings/meetingWorkspace.css'

/** /meet-panel/connect: the small window that signs in the panel inside Google Meet. */
export default function MeetPanelConnect(): React.ReactElement {
  const { user, signOut } = useAuth() as { user: { email?: string } | null; signOut: () => Promise<void> }
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'lost'>(() => (window.opener ? 'ask' : 'lost'))
  const [error, setError] = useState('')

  const connect = async (): Promise<void> => {
    setState('busy')
    setError('')
    try {
      const { data } = await (meetPanelApi.signInCode() as Promise<{ data: { tokenHash: string } }>)
      if (!sendToPanel(data.tokenHash)) { setState('lost'); return }
      setState('done')
      window.setTimeout(() => window.close(), 600)
    } catch {
      setError('Entomate could not connect the panel. Try again in a moment.')
      setState('ask')
    }
  }

  return (
    <div className="bs-tokens bs-skin bs-meeting-guest bs-connect">
      <Logo size="sm" withText />
      <main>
        <TitleRule title="Entomate in Google Meet" />
        {state === 'done' && <p className="bs-para" role="status">Connected. You can close this window and go back to your call.</p>}
        {state === 'lost' && <p className="bs-para" role="status">You are signed in. Go back to your call and press Sign in on the Entomate panel once more.</p>}
        {(state === 'ask' || state === 'busy') && (
          <>
            <dl className="bs-connect-who">
              <div><dt className="bs-lbl">Signed in as</dt><dd>{user?.email}</dd></div>
              <Key size="sm" disabled={state === 'busy'} onClick={() => { void signOut() }}>Use another account</Key>
            </dl>
            <p className="bs-para">The panel in your call can show this account’s meetings and send its bot. Only connect it if you just pressed Sign in there.</p>
            <div className="bs-title-keys">
              <Key variant="primary" disabled={state === 'busy'} onClick={() => { void connect() }}>{state === 'busy' ? 'Connecting…' : 'Connect the panel'}</Key>
            </div>
          </>
        )}
        {error && <p className="bs-meeting-error" role="alert">{error}</p>}
      </main>
    </div>
  )
}
