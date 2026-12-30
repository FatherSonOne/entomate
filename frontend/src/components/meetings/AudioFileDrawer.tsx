import React, { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Drawer, Key, TextInput } from '../bench'
import { AUDIO_FILE_ACCEPT, MAX_AUDIO_FILE_BYTES, sendAudioFile } from '../../services/audioFileImport'

export interface AudioFileDrawerProps {
  open: boolean
  onClose: () => void
  /** The meeting whose audio the file replaces; a new meeting when left out. */
  meetingId?: string
  /** The file is on the server and its transcript has started. */
  onSent: (meetingId: string) => void
}

/** Now, in the local form a datetime-local input takes. */
function localNow(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

const megabytes = (bytes: number): string => `${Math.max(1, Math.round(bytes / 1_000_000)).toLocaleString()} MB`

/**
 * Use an audio file made elsewhere: as a new meeting, or in place of the audio of a meeting
 * recorded in the browser. The server then writes the transcript and minutes as usual.
 */
export default function AudioFileDrawer({ open, onClose, meetingId, onSent }: AudioFileDrawerProps): React.ReactElement {
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [when, setWhen] = useState(localNow)
  const [consent, setConsent] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)
  const replacing = Boolean(meetingId)
  const sending = progress !== null

  useEffect(() => {
    if (!open) return
    setFile(null)
    setTitle('')
    setWhen(localNow())
    setConsent(false)
    setError(null)
  }, [open])
  useEffect(() => () => abort.current?.abort(), [])

  const choose = (next: File | null): void => {
    setFile(next)
    setError(next && next.size > MAX_AUDIO_FILE_BYTES ? 'This file is too large. The limit is 400 MB.' : null)
    if (next && !title) setTitle(next.name.replace(/\.[^.]+$/, ''))
  }

  const ready = file !== null && file.size > 0 && file.size <= MAX_AUDIO_FILE_BYTES && (replacing || (consent && when !== ''))

  const send = async (): Promise<void> => {
    if (!file || !ready) return
    const controller = new AbortController()
    abort.current = controller
    setProgress(0)
    setError(null)
    try {
      const id = await sendAudioFile({
        file, meetingId, title, recordedAt: replacing ? undefined : new Date(when).toISOString(),
        signal: controller.signal, onProgress: setProgress,
      })
      onSent(id)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'The file could not be sent. Try again.')
    } finally {
      setProgress(null)
    }
  }

  const percent = Math.round((progress ?? 0) * 100)
  return (
    <Drawer
      open={open}
      onClose={onClose}
      dismissible={!sending}
      label={replacing ? 'Replace the audio' : 'Add an audio file'}
      footer={
        <>
          <Key onClick={sending ? () => abort.current?.abort() : onClose}>Cancel</Key>
          <Key variant="primary" onClick={() => void send()} disabled={!ready || sending}>
            {sending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {sending ? `Sending ${percent}%` : replacing ? 'Replace audio' : 'Add meeting'}
          </Key>
        </>
      }
    >
      <div className="bs-mtg-share">
        <p className="bs-sub">
          {replacing
            ? 'Entomate writes a new transcript, summary and decisions from this file. They replace the ones here, including your edits to them. Tasks, notes and the follow-up email stay.'
            : 'Entomate writes the transcript, summary, decisions and action items from the file, the same as for a call it recorded.'}
        </p>
        <label className="bs-mtg-share-field">
          <span className="bs-lbl">Audio file</span>
          <input type="file" className="bs-input" accept={AUDIO_FILE_ACCEPT} disabled={sending}
            onChange={(e) => choose(e.target.files?.[0] ?? null)} />
          <span className="bs-sub">{file ? `${megabytes(file.size)}. Keep this page open while it sends.` : 'MP3, M4A, WAV, OGG or WebM, up to 400 MB.'}</span>
        </label>
        {!replacing && (
          <>
            <label className="bs-mtg-share-field">
              <span className="bs-lbl">Meeting name</span>
              <TextInput value={title} maxLength={200} disabled={sending} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="bs-mtg-share-field">
              <span className="bs-lbl">When it started</span>
              <TextInput type="datetime-local" value={when} max={localNow()} disabled={sending} onChange={(e) => setWhen(e.target.value)} />
            </label>
            <label className="bs-aj-consent">
              <input type="checkbox" checked={consent} disabled={sending} onChange={(e) => setConsent(e.target.checked)} />
              <span>Everyone in the meeting knows it was recorded.</span>
            </label>
          </>
        )}
        {sending && <progress className="bs-file-progress" max={100} value={percent} aria-label="Sending the file" />}
        {error && <p className="bs-bot-note bs-bot-err" role="alert">{error}</p>}
      </div>
    </Drawer>
  )
}
