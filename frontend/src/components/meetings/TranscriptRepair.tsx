import React, { useEffect, useId, useRef, useState } from 'react'
import { Key } from '../bench'
import { recordingsApi } from '../../services/api'
import { formatClock, type TranscriptSegment } from '../../services/meetingTranscriptService'
import type { MicBleedEdit } from '../../services/recordingAudioTracks'

type RepairRange = { startMs: number; endMs: number }

type RepairEdit = {
  position: number
  expected: Pick<TranscriptSegment, 'atMs' | 'speaker' | 'text'> & { eventId: string | null }
  speaker: string
  text: string
}

export type RepairResult = {
  transcript_segments: unknown
  transcript: string
  recording_job?: unknown
  transcript_repair_revisions?: string[]
}
type SaveRepair = (result: RepairResult) => void

function errorMessage(error: unknown, fallback: string) {
  const response = error as { response?: { data?: { error?: string } } }
  return response?.response?.data?.error || fallback
}

export function TranscriptLineEditor({ meetingId, line, onSaved, onClose }: {
  meetingId: string
  line: TranscriptSegment
  onSaved: SaveRepair
  onClose: () => void
}) {
  const [speaker, setSpeaker] = useState(line.speaker)
  const [text, setText] = useState(line.text)
  const [expected] = useState(() => ({ atMs: line.atMs, eventId: line.eventId ?? null, text: line.text, speaker: line.speaker }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!line.sourcePosition || saving) return
    setSaving(true)
    setError('')
    try {
      const edit: RepairEdit = {
        position: line.sourcePosition,
        expected,
        text, speaker,
      }
      onSaved(await recordingsApi.editTranscriptLines(meetingId, [edit]) as unknown as RepairResult)
      onClose()
    } catch (err) {
      setError(errorMessage(err, 'The transcript line could not be saved.'))
    } finally {
      setSaving(false)
    }
  }

  return <form className="space-y-2" aria-label="Edit transcript line" onSubmit={save}>
    <label className="block">
      <span className="block text-xs">Speaker</span>
      <input className="bs-input w-full" value={speaker} onChange={e => setSpeaker(e.target.value)}
        disabled={saving} maxLength={120} required />
    </label>
    <label className="block">
      <span className="block text-xs">Transcript text</span>
      <textarea className="bs-input w-full" value={text} onChange={e => setText(e.target.value)}
        rows={3} disabled={saving} maxLength={8000} required />
    </label>
    <div className="flex flex-wrap gap-2">
      <Key size="sm" type="submit" disabled={saving || !text.trim() || !speaker.trim()}>{saving ? 'Saving…' : 'Save line'}</Key>
      <Key size="sm" type="button" onClick={onClose} disabled={saving}>Cancel</Key>
    </div>
    {error && <p role="alert" className="bs-recording-error">{error}</p>}
  </form>
}

export function TranscriptRepair({ meetingId, durationMs, selection, disabled, onSaved, onListen, getBleedEdits }: {
  meetingId: string
  durationMs: number
  selection?: RepairRange
  disabled: boolean
  onSaved: SaveRepair
  onListen: (startMs: number, endMs: number) => void
  getBleedEdits: () => MicBleedEdit[] | undefined
}) {
  const panelId = useId()
  const [open, setOpen] = useState(Boolean(selection))
  const [start, setStart] = useState('0')
  const [end, setEnd] = useState(String(Math.min(durationMs, 30_000) / 1000))
  const [suggestions, setSuggestions] = useState<RepairEdit[]>([])
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const currentSelection = useRef(selection)
  currentSelection.current = selection

  useEffect(() => {
    if (!selection) return
    setOpen(true)
    setStart(String(selection.startMs / 1000))
    setEnd(String(selection.endMs / 1000))
    setSuggestions([])
    setNote('')
    setError('')
  }, [selection])

  const startMs = Math.round(Number(start) * 1000)
  const endMs = Math.round(Number(end) * 1000)
  const valid = start !== '' && end !== '' && startMs >= 0 && endMs <= durationMs &&
    endMs - startMs >= 1000 && endMs - startMs <= 30_000

  const request = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid || busy || disabled) return
    setBusy('Listening to participant tracks…')
    setNote('')
    setError('')
    setSuggestions([])
    try {
      const result = await recordingsApi.suggestTranscriptFixes(meetingId, {
        startMs, endMs, bleedEdits: getBleedEdits(),
      }) as unknown as { suggestions: RepairEdit[] }
      if (currentSelection.current !== selection) return
      setSuggestions(result.suggestions)
      if (!result.suggestions.length) setNote('No matching corrections found in this range.')
    } catch (err) {
      if (currentSelection.current === selection) setError(errorMessage(err, 'Transcript suggestions could not be prepared.'))
    } finally {
      setBusy('')
    }
  }

  const approve = async (edit: RepairEdit) => {
    if (busy || disabled) return
    setBusy('Saving correction…')
    setError('')
    try {
      onSaved(await recordingsApi.editTranscriptLines(meetingId, [edit]) as unknown as RepairResult)
      setSuggestions(current => current.filter(suggestion => suggestion !== edit))
      setNote('Correction saved.')
    } catch (err) {
      setError(errorMessage(err, 'The correction could not be saved.'))
    } finally {
      setBusy('')
    }
  }

  return <div className="mb-3 space-y-2">
    <Key size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>
      Transcript repair
    </Key>
    {open && <div id={panelId} className="bs-recording-clips space-y-2">
      <form aria-label="Transcript repair range" className="space-y-2" onSubmit={request}>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-xs">
            <span className="block">Repair start (seconds)</span>
            <input className="bs-input w-28" type="number" min={0} step="any" value={start} required
              disabled={Boolean(busy) || disabled} onChange={e => { setStart(e.target.value); setSuggestions([]); setNote('') }} />
          </label>
          <label className="block text-xs">
            <span className="block">Repair end (seconds)</span>
            <input className="bs-input w-28" type="number" min={0} max={durationMs / 1000} step="any" value={end} required
              disabled={Boolean(busy) || disabled} onChange={e => { setEnd(e.target.value); setSuggestions([]); setNote('') }} />
          </label>
          <Key size="sm" type="button" disabled={!valid} onClick={() => onListen(startMs, endMs)}>Listen to range</Key>
          <Key size="sm" type="submit" disabled={!valid || Boolean(busy) || disabled}>Suggest transcript fixes</Key>
        </div>
        <p className="text-xs text-content-secondary">Choose up to 30 seconds on the recording clock. Suggestions use current mic bleed reductions.</p>
      </form>
      {suggestions.length > 0 && <ul className="space-y-2" aria-label="Suggested transcript fixes">
        {suggestions.map(edit => <li key={edit.position} className="space-y-1 rounded border border-line p-2">
          <p className="text-xs font-medium">Transcript line {edit.position} · {formatClock(edit.expected.atMs)}</p>
          <p className="text-sm"><strong>Original</strong> · {edit.expected.speaker}: {edit.expected.text}</p>
          <p className="text-sm"><strong>Suggested</strong> · {edit.speaker}: {edit.text}</p>
          <div className="flex flex-wrap gap-2">
            <Key size="sm" disabled={Boolean(busy) || disabled} onClick={() => void approve(edit)}>Approve fix</Key>
            <Key size="sm" disabled={Boolean(busy)} onClick={() => setSuggestions(current => current.filter(item => item !== edit))}>Dismiss fix</Key>
          </div>
        </li>)}
      </ul>}
      {(busy || note) && <p role="status" className="text-xs text-content-secondary">{busy || note}</p>}
      {error && <p role="alert" className="bs-recording-error">{error}</p>}
    </div>}
  </div>
}
