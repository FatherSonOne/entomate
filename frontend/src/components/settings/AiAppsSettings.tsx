import React, { useCallback, useEffect, useState } from 'react'
import { aiAppsApi } from '../../services/api'
import { Key, Section, TextInput } from '../bench'

interface Connection { id: string; name: string; host: string; createdAt: string; lastUsedAt: string | null }
interface Reply { data: { url: string; connections: Connection[] } }

const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/** Settings › Connections › AI apps: the address to paste into Claude or ChatGPT, and who is connected. */
export default function AiAppsSettings(): React.ReactElement {
  const [url, setUrl] = useState('')
  const [connections, setConnections] = useState<Connection[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const { data } = await (aiAppsApi.list() as Promise<Reply>)
      setUrl(data.url)
      setConnections(data.connections)
    } catch {
      setError('Could not load your connected apps.')
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url)
      setNote('Address copied')
    } catch {
      setNote('Copying is blocked here. Select the address and copy it.')
    }
  }
  const disconnect = async (app: Connection): Promise<void> => {
    setBusy(app.id)
    setNote('')
    try {
      await aiAppsApi.disconnect(app.id)
      setNote(`${app.name} is disconnected`)
      await load()
    } catch {
      setError(`Could not disconnect ${app.name}. Try again.`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="bs-mtg-share">
      <p className="bs-sub">Ask Claude or ChatGPT about your meetings. They can read minutes, transcripts, action items, tasks and projects, and cannot change anything.</p>
      {url && (
        <div className="bs-mtg-share-field">
          <span className="bs-lbl">Address</span>
          <TextInput readOnly aria-label="Address for AI apps" value={url} onFocus={(e) => e.currentTarget.select()} />
          <div className="bs-mtg-share-keys"><Key size="sm" onClick={() => { void copy() }}>Copy address</Key></div>
        </div>
      )}
      <ol className="bs-steps">
        <li>In Claude, open Settings › Connectors and add a custom connector. In ChatGPT, create a connector from its connector settings.</li>
        <li>Paste the address above and choose Connect.</li>
        <li>Entomate opens and asks you to allow it.</li>
      </ol>
      <div className="bs-mtg-share-field">
        <Section title="Connected apps" level={3} />
        {connections?.length === 0 && <p className="bs-sub">None yet.</p>}
        {connections && connections.length > 0 && (
          <ul className="bs-rows">
            {connections.map((app) => (
              <li key={app.id} className="bs-row">
                <span className="bs-row-dash" aria-hidden="true">—</span><span className="bs-row-text">{app.name}<br /><span className="bs-sub">{app.host} · {app.lastUsedAt ? `last used ${day(app.lastUsedAt)}` : `added ${day(app.createdAt)}`}</span></span>
                <Key size="sm" disabled={busy === app.id} aria-label={`Disconnect ${app.name}`} onClick={() => { void disconnect(app) }}>Disconnect</Key>
              </li>
            ))}
          </ul>
        )}
      </div>
      {note && <p className="bs-sub" role="status">{note}</p>}
      {error && <div role="alert"><p className="bs-meeting-error">{error}</p><Key size="sm" onClick={() => { void load() }}>Try again</Key></div>}
    </div>
  )
}
