import { useEffect, useRef, useState, type RefObject } from 'react'
import { Key } from '../bench'
import { recordingsApi } from '../../services/api'
import type { EchoRange } from '../../services/recordingAudioTracks'
import AudioComparisonPlayer from './MicCheckPlayer'

const MAX_CLIP_MS = 60_000

export function RecordingEchoRepair({ meetingId, marker, durationMs, position, audioRef, onPlay }: {
  meetingId: string
  marker: EchoRange
  durationMs: number
  position: number
  audioRef: RefObject<HTMLAudioElement>
  onPlay: () => void
}) {
  const [range, setRange] = useState(() => {
    const startMs = Math.max(0, marker.startMs - 1_000)
    return { startMs, endMs: Math.min(durationMs, marker.endMs + 1_000, startMs + MAX_CLIP_MS) }
  })
  const [preview, setPreview] = useState<{ original: string; repaired: string; startAt: number } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const valid = Number.isSafeInteger(range.startMs) && Number.isSafeInteger(range.endMs)
    && range.startMs >= 0 && range.endMs <= durationMs
    && range.endMs - range.startMs <= MAX_CLIP_MS
    && Math.min(range.endMs, marker.endMs) - Math.max(range.startMs, marker.startMs) >= 250

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (preview) return () => {
      URL.revokeObjectURL(preview.original)
      URL.revokeObjectURL(preview.repaired)
    }
  }, [preview])

  const load = async () => {
    if (!valid || request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    setPreview(null)
    try {
      const [original, repaired] = await Promise.all([
        recordingsApi.previewEchoClip(meetingId, range, 'original', controller.signal),
        recordingsApi.previewEchoClip(meetingId, range, 'repaired', controller.signal),
      ]) as unknown as [Blob, Blob]
      if (controller.signal.aborted) return
      if (!(original instanceof Blob && original.size && repaired instanceof Blob && repaired.size)) throw new Error('Empty echo preview')
      const startAt = position >= range.startMs && position < range.endMs ? (position - range.startMs) / 1000 : 0
      setPreview({ original: URL.createObjectURL(original), repaired: URL.createObjectURL(repaired), startAt })
    } catch {
      if (!controller.signal.aborted) setError('Echo repair could not be prepared for this range. Try a shorter range around the marker.')
      controller.abort()
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  return <section className="bs-recording-clips" aria-label="Echo repair">
    <div className="bs-recording-clip-times">
      {(['startMs', 'endMs'] as const).map((edge, index) => (
        <label key={edge}>{index === 0 ? 'Clip start (seconds)' : 'Clip end (seconds)'}
          <input className="bs-input" type="number" min={0} max={durationMs / 1000} step={0.001} disabled={busy}
            value={Number.isFinite(range[edge]) ? range[edge] / 1000 : ''}
            onChange={event => {
              setRange({ ...range, [edge]: Math.round(event.currentTarget.valueAsNumber * 1000) })
              setPreview(null)
              setError('')
            }} />
        </label>
      ))}
    </div>
    {!valid && <p className="bs-recording-clip-help">Choose up to 60 seconds with at least a quarter-second of the marked echo.</p>}
    <Key size="sm" disabled={!valid || busy} onClick={() => void load()}>
      {busy ? 'Preparing echo repair…' : 'Preview echo repair'}
    </Key>
    {error && <p className="bs-recording-error" role="alert">{error}</p>}
    {preview && <>
      <AudioComparisonPlayer key={preview.original} audioRef={audioRef} beforeUrl={preview.original} afterUrl={preview.repaired}
        beforeLabel="Original" afterLabel="Reduced echo" compareLabel="Compare echo repair" playbackLabel="Echo repair playback"
        startWithAfter={false} startAt={preview.startAt} onPlay={onPlay} />
      <a className="bs-key" href={preview.repaired} download="Entomate-echo-repaired-clip.wav">Download repaired clip</a>
    </>}
  </section>
}
