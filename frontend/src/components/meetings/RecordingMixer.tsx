import React, { useEffect, useRef, useState } from 'react'
import { Key } from '../bench'
import { recordingsApi } from '../../services/api'
import { micBleedKey, type MicBleedEdit, type RoomParticipantTrack } from '../../services/recordingAudioTracks'
import { formatClock } from '../../services/meetingTranscriptService'

type Gains = Partial<Record<RoomParticipantTrack, number>>
interface SavedMix { gains: Gains; bleedEdits?: MicBleedEdit[] }

export function useRecordingMix(meetingId: string, enabled: boolean, onPreview: (blob: Blob) => void) {
  const [loaded, setLoaded] = useState(false)
  const [gains, setGains] = useState<Gains>({})
  const [saved, setSaved] = useState<SavedMix | null>(null)
  const [suggestions, setSuggestions] = useState<MicBleedEdit[]>([])
  const [bleedEdits, setBleedEdits] = useState<MicBleedEdit[]>([])
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const cache = useRef<{ key: string; audio: Blob } | null>(null)
  const latest = useRef(onPreview)
  latest.current = onPreview
  const signature = JSON.stringify([Object.entries(gains).sort(), bleedEdits])
  const applied = new Set(bleedEdits.map(micBleedKey))
  const markers = [...bleedEdits, ...suggestions.filter(edit => !applied.has(micBleedKey(edit)))]
    .sort((a, b) => a.startMs - b.startMs || a.target.localeCompare(b.target))

  useEffect(() => {
    if (!enabled || loaded) return
    const controller = new AbortController()
    void recordingsApi.recordingMix(meetingId, controller.signal).then(result => {
      if (controller.signal.aborted) return
      const { mix } = result as unknown as { mix: SavedMix | null }
      setSaved(mix)
      setGains(mix?.gains ?? {})
      setBleedEdits(mix?.bleedEdits ?? [])
      setLoaded(true)
    }).catch(() => {
      if (!controller.signal.aborted) setError('Mix settings could not be loaded. Reopen the mixer to try again.')
    })
    return () => controller.abort()
  }, [enabled, loaded, meetingId])

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label)
    setError('')
    setNotice('')
    try { await action() }
    catch { setError('The mixer could not complete this action. Try again shortly.') }
    finally { setBusy('') }
  }
  const preview = () => run('Preparing adjusted preview…', async () => {
    if (cache.current?.key !== signature) {
      const audio = await (bleedEdits.length
        ? recordingsApi.previewRecordingMix(meetingId, gains, bleedEdits) : recordingsApi.previewRecordingMix(meetingId, gains)) as unknown as Blob
      if (!(audio instanceof Blob) || !audio.size) throw new Error('Empty preview')
      cache.current = { key: signature, audio }
    }
    latest.current(cache.current.audio)
  })
  const balance = () => run('Measuring participant loudness…', async () => {
    const result = await recordingsApi.balanceRecordingMix(meetingId) as unknown as { gains: Gains }
    setGains(result.gains)
    setNotice('Suggested volumes applied. Preview the adjusted mix to listen.')
  })
  const save = () => run('Saving adjusted mix…', async () => {
    const result = await (bleedEdits.length
      ? recordingsApi.saveRecordingMix(meetingId, gains, bleedEdits) : recordingsApi.saveRecordingMix(meetingId, gains)) as unknown as { mix: SavedMix }
    setSaved(result.mix)
    setNotice('Adjusted mix saved.')
  })
  const scan = (atMs: number) => run('Checking participant tracks for mic bleed…', async () => {
    const result = await recordingsApi.analyzeMicBleed(meetingId, Math.round(atMs)) as unknown as { suggestions: MicBleedEdit[] }
    setSuggestions(result.suggestions)
    if (!result.suggestions.length) setNotice('No likely mic bleed found in this range.')
  })

  return {
    gains, saved, loaded, busy, notice, error,
    needsPreview: cache.current?.key !== signature,
    markers, applied, bleedEdits, scan,
    toggleBleed: (edit: MicBleedEdit) => {
      const key = micBleedKey(edit)
      setBleedEdits(current => current.some(entry => micBleedKey(entry) === key)
        ? current.filter(entry => micBleedKey(entry) !== key) : [...current, edit])
      setNotice('')
    },
    dismissBleed: (edit: MicBleedEdit) => setSuggestions(current => current.filter(entry => micBleedKey(entry) !== micBleedKey(edit))),
    setGain: (track: RoomParticipantTrack, gain: number) => {
      setGains(current => ({ ...current, [track]: gain }))
      setNotice('')
    },
    preview, balance, save,
    download: () => run('Preparing mix download…', () => recordingsApi.downloadRecordingMix(meetingId)),
  }
}

export function RecordingMixer({
  mixer, source, onCombined, position, durationMs, labelOf, onBleed,
}: {
  mixer: ReturnType<typeof useRecordingMix>
  source: 'combined' | 'adjusted' | 'participant'
  onCombined: () => void
  position: number
  durationMs: number
  labelOf: (track: RoomParticipantTrack) => string
  onBleed: (edit: MicBleedEdit) => void
}) {
  const blocked = !mixer.loaded || Boolean(mixer.busy)
  return (
    <section className="bs-recording-clips" aria-label="Recap mixer">
      <div className="bs-recording-clip-actions">
        <Key size="sm" disabled={blocked} onClick={() => void mixer.balance()}>Balance voices</Key>
        <Key size="sm" disabled={blocked || durationMs < 1000} onClick={() => void mixer.scan(Math.min(position, durationMs - 1000))}>
          Find mic bleed from playhead
        </Key>
        <div className="bs-recording-clip-actions" role="group" aria-label="Compare mixes">
          <Key size="sm" aria-pressed={source === 'combined'} onClick={onCombined}>Original Combined</Key>
          <Key size="sm" aria-pressed={source === 'adjusted'} disabled={blocked} onClick={() => void mixer.preview()}>
            {source === 'adjusted' && mixer.needsPreview ? 'Refresh adjusted preview'
              : mixer.bleedEdits.length ? 'Preview reduced mic bleed' : 'Preview adjusted mix'}
          </Key>
        </div>
        <Key size="sm" disabled={blocked} onClick={() => void mixer.save()}>Save adjusted mix</Key>
        {mixer.saved && <Key size="sm" disabled={Boolean(mixer.busy)} onClick={() => void mixer.download()}>Download saved mix</Key>}
      </div>
      {mixer.markers.length > 0 && <ul className="bs-recording-clip-list bs-recording-bleed-list" aria-label="Mic bleed suggestions">
        {mixer.markers.map(edit => {
          const key = micBleedKey(edit)
          const approved = mixer.applied.has(key)
          const overlaps = mixer.bleedEdits.some(other => other.target === edit.target &&
            other.startMs < edit.endMs && other.endMs > edit.startMs)
          return <li key={key}>
            <Key size="sm" onClick={() => onBleed(edit)}>
              {formatClock(edit.startMs)}–{formatClock(edit.endMs)} · {labelOf(edit.source)} on {labelOf(edit.target)}’s mic
            </Key>
            <Key size="sm" aria-pressed={approved} disabled={blocked || (!approved && (overlaps || mixer.bleedEdits.length >= 40))}
              onClick={() => mixer.toggleBleed(edit)}>
              {approved ? 'Remove reduction' : 'Reduce bleed'}
            </Key>
            {!approved && <Key size="sm" disabled={blocked} onClick={() => mixer.dismissBleed(edit)}>Dismiss</Key>}
          </li>
        })}
      </ul>}
      <p className="bs-recording-clip-help">Adjust each participant’s volume on the timeline, then preview the mix.</p>
      {(mixer.busy || mixer.notice || (!mixer.loaded && !mixer.error)) && <p className="bs-recording-clip-help" role="status">
        {mixer.busy || mixer.notice || 'Loading mix settings…'}
      </p>}
      {mixer.error && <p className="bs-recording-error" role="alert">{mixer.error}</p>}
    </section>
  )
}
