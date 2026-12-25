import React, { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Key, TitleRule } from '../components/bench'
import { Logo } from '../components/Logo'
import { SkeletonRows } from '../components/PageSkeleton'
import { useAuth } from '../contexts/AuthContext'
import { aiAppsApi } from '../services/api'
import '../components/meetings/meetingWorkspace.css'

interface AppRequest { name: string; host: string; local: boolean }

const reason = (err: unknown): string => {
  const reply = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error
  return typeof reply === 'string' ? reply : 'Entomate could not check this app. Reload the page to try again.'
}

/**
 * /connect-app: an AI app (Claude, ChatGPT) asks to read the signed-in person's meetings.
 * The app chose its own name, so the address it returns to is what the person can trust.
 */
export default function ConnectApp(): React.ReactElement {
  const [params] = useSearchParams()
  const { user } = useAuth() as { user: { email?: string } | null }
  const clientId = params.get('client_id') ?? ''
  const redirectUri = params.get('redirect_uri') ?? ''
  const [app, setApp] = useState<AppRequest | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState(false)
  // Another site must not be able to lay its own button over Allow.
  const framed = window.top !== window.self

  useEffect(() => {
    let active = true
    ;(aiAppsApi.request(clientId, redirectUri) as Promise<{ data: AppRequest }>).then(
      ({ data }) => { if (active) setApp(data) },
      (err: unknown) => { if (active) setError(reason(err)) },
    )
    return () => { active = false }
  }, [clientId, redirectUri])

  const allow = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      const { data } = await (aiAppsApi.approve(Object.fromEntries(params)) as Promise<{ data: { redirect: string } }>)
      window.location.assign(data.redirect)
    } catch (err) {
      setError(reason(err))
      setBusy(false)
    }
  }

  return (
    <div className="bs-tokens bs-skin bs-meeting-guest bs-connect">
      <Logo size="sm" withText />
      <main>
        <TitleRule title={app ? `Connect ${app.name}` : 'Connect an app'} />
        {!app && !error && <SkeletonRows label="Checking the app" shape="text" count={3} />}
        {refused ? <p className="bs-para" role="status">Not connected. Nothing was shared, and you can close this page.</p> : app && !framed && (
          <>
            <p className="bs-para">
              An app calling itself <b>{app.name}</b> wants to read your Entomate meetings. It will return you to <b>{app.host}</b>.
            </p>
            {app.local && <p className="bs-para" role="note">This app runs on your own computer. Only allow it if you just started the connection yourself.</p>}
            <ul className="bs-rows">
              <li className="bs-row"><span className="bs-row-dash" aria-hidden="true">—</span><span className="bs-row-text">It can read minutes, transcripts, action items, tasks and projects in your workspaces, and your own notes.</span></li>
              <li className="bs-row"><span className="bs-row-dash" aria-hidden="true">—</span><span className="bs-row-text">It cannot change, send or delete anything.</span></li>
              <li className="bs-row"><span className="bs-row-dash" aria-hidden="true">—</span><span className="bs-row-text">You can disconnect it in Settings › Integrations at any time.</span></li>
            </ul>
            {user?.email && <p className="bs-sub">Signed in as {user.email}</p>}
            <div className="bs-title-keys">
              <Key variant="primary" disabled={busy} onClick={() => { void allow() }}>{busy ? 'Connecting…' : 'Allow'}</Key>
              <Key disabled={busy} onClick={() => setRefused(true)}>Don’t allow</Key>
            </div>
          </>
        )}
        {framed && <p className="bs-para" role="alert">Open this page in its own tab to connect an app.</p>}
        {error && <p className="bs-meeting-error" role="alert">{error}</p>}
      </main>
    </div>
  )
}
