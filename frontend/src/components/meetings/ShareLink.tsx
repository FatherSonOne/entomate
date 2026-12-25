import React, { useEffect, useState } from 'react'
import { Key, TextInput, Toggle } from '../bench'
import { shareLinkApi } from '../../services/api'

interface ShareLinkData { url: string; includeTranscript: boolean; createdAt: string }
interface Reply { data: ShareLinkData | null }

const problem = (err: unknown): string => {
  const reply = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error
  return typeof reply === 'string' ? reply : 'That did not work. Try again.'
}

/** Make, copy, change or turn off the read-only link to a meeting's minutes. */
export default function ShareLink({ meetingId, hasTranscript }: { meetingId: string; hasTranscript: boolean }): React.ReactElement {
  const [link, setLink] = useState<ShareLinkData | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    ;(shareLinkApi.get(meetingId) as Promise<Reply>).then(
      ({ data }) => { if (active) { setLink(data); setLoaded(true) } },
      (err: unknown) => { if (active) { setError(problem(err)); setLoaded(true) } },
    )
    return () => { active = false }
  }, [meetingId])

  const run = async (work: () => Promise<Reply>, done: string): Promise<void> => {
    setBusy(true)
    setError('')
    setNote('')
    try {
      setLink((await work()).data)
      setNote(done)
    } catch (err) {
      setError(problem(err))
    } finally {
      setBusy(false)
    }
  }
  const save = (includeTranscript: boolean, done: string): Promise<void> =>
    run(() => shareLinkApi.save(meetingId, includeTranscript) as Promise<Reply>, done)
  const copy = async (): Promise<void> => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link.url)
      setNote('Link copied')
    } catch {
      setError('Copying is blocked here. Select the link and copy it.')
    }
  }

  return (
    <div className="bs-mtg-share-field" aria-busy={!loaded || busy}>
      <span className="bs-lbl">Link to the minutes</span>
      {link ? (
        <>
          <p className="bs-sub">Anyone with this link can read the minutes without signing in. Private notes, audio and email addresses are never shown.</p>
          <TextInput readOnly aria-label="Link to the minutes" value={link.url} onFocus={(e) => e.currentTarget.select()} />
          {hasTranscript && (
            <div className="bs-share-opt">
              <span>Include the full transcript</span>
              <Toggle checked={link.includeTranscript} disabled={busy} label="Include the full transcript"
                onChange={(on) => { void save(on, on ? 'The transcript is now on the page' : 'The transcript is off the page') }} />
            </div>
          )}
          <div className="bs-mtg-share-keys">
            <Key size="sm" onClick={() => { void copy() }}>Copy link</Key>
            <Key size="sm" variant="danger" disabled={busy}
              onClick={() => { void run(() => shareLinkApi.revoke(meetingId) as Promise<Reply>, 'Link turned off. The old address no longer works.') }}>Turn off link</Key>
          </div>
        </>
      ) : (
        <>
          <p className="bs-sub">Makes a read-only page of the summary, decisions and action items for people without an account. You can turn it off at any time.</p>
          <div className="bs-mtg-share-keys">
            <Key size="sm" disabled={!loaded || busy} onClick={() => { void save(false, 'Link ready') }}>{busy ? 'Making the link…' : 'Create link'}</Key>
          </div>
        </>
      )}
      {note && <p className="bs-sub" role="status">{note}</p>}
      {error && <p className="bs-meeting-error" role="alert">{error}</p>}
    </div>
  )
}
