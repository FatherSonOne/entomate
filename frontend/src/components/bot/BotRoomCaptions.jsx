import React, { useEffect, useRef, useState } from 'react'
import { meetingsApi } from '../../services/api'
import { canPlay, toRecordingJob } from '../../services/meetingRecorderService'
import { toSegments } from '../../services/meetingTranscriptService'
import { isActive } from '../../services/botView'
import { Key } from '../bench'
import RecordingPlayer from '../meetings/RecordingPlayer'
import LiveRoomTranscript from './LiveRoomTranscript'

function savedLines(meeting) {
  const raw = meeting?.transcript_segments
  const segments = toSegments(raw, { includeSourcePosition: true })
  if (segments) return segments.map(segment => {
    const atMs = raw[segment.sourcePosition - 1]?.atMs
    return {
      key: `saved:${segment.sourcePosition}`,
      speaker: segment.speaker,
      text: segment.text,
      atMs: Number.isFinite(atMs) && atMs >= 0 ? atMs : null,
    }
  })
  if (typeof meeting?.transcript !== 'string') return []
  return meeting.transcript.split(/\r?\n/).map(text => text.trim()).filter(Boolean)
    .map((text, index) => ({ key: `saved:${index}`, text, atMs: null }))
}

export default function BotRoomCaptions({ view, captions, paused }) {
  const ended = !isActive(view.phase) && view.phase !== 'scheduled'
  const canLoad = ended && view.meetingReady && Boolean(view.meetingId)
  // A room opened from history defaults to the saved transcript. A room left
  // open during the call keeps the user's place when the transcript arrives.
  const [preferSaved, setPreferSaved] = useState(canLoad)
  const [saved, setSaved] = useState({ lines: [], loaded: false, error: false })
  const [attempt, retry] = useState(0)
  const player = useRef(null)
  const processing = view.phase === 'processing'
  const audioSaved = view.debrief?.audioSaved

  useEffect(() => {
    if (!canLoad) return undefined
    let current = true
    let timer
    const getTranscript = async () => {
      let waitForTranscript = false
      try {
        const meeting = await meetingsApi.get(view.meetingId, { _noCache: true })
        if (!current) return
        const lines = savedLines(meeting)
        const kept = canPlay(meeting?.recording_job)
        const audioUrl = kept ? undefined : meeting?.audio_file_url || undefined
        const job = kept ? toRecordingJob(meeting.recording_job) : null
        const recording = kept || audioUrl ? {
          audioUrl,
          durationMs: job?.durationMs,
          offsetMs: job?.roomOffsetMs ?? 0,
        } : null
        setSaved({ lines, recording, loaded: true, error: false })
        waitForTranscript = lines.length === 0
      } catch {
        if (!current) return
        setSaved(result => ({ ...result, loaded: true, error: true }))
      }
      if (current && processing && waitForTranscript) timer = window.setTimeout(getTranscript, 6000)
    }
    void getTranscript()
    return () => { current = false; window.clearTimeout(timer) }
  }, [canLoad, view.meetingId, processing, audioSaved, attempt])

  if (canLoad && preferSaved && !saved.loaded) return <p className="bs-room-empty" role="status">Loading saved transcript…</p>

  const hasSaved = canLoad && saved.lines.length > 0
  const showSaved = hasSaved && (preferSaved || captions.lines.length === 0)
  const recording = showSaved ? saved.recording : null
  const playbackTime = atMs => {
    if (!recording || !Number.isFinite(atMs)) return null
    const cue = atMs - recording.offsetMs
    return cue >= 0 && (!recording.durationMs || cue < recording.durationMs) ? cue : null
  }

  return <>
    {hasSaved && captions.lines.length > 0 && <div className="bs-room-key-row" role="group" aria-label="Transcript source">
      <Key size="sm" aria-pressed={showSaved} onClick={() => setPreferSaved(true)}>Saved transcript</Key>
      <Key size="sm" aria-pressed={!showSaved} onClick={() => setPreferSaved(false)}>Live captions received</Key>
    </div>}
    {ended && !hasSaved && processing && !saved.error && <p className="bs-bot-note" role="status">
      The recording is processing. The room can show any available live captions while you wait.
    </p>}
    {canLoad && saved.error && <p className="bs-bot-note" role="status">
      Could not load the saved transcript.{' '}<Key size="sm" onClick={() => retry(n => n + 1)}>Retry transcript</Key>
    </p>}
    {showSaved
      ? <LiveRoomTranscript key="saved" captions={{ lines: saved.lines }} phase={view.phase} saved
          playbackTime={playbackTime} onPlayFrom={atMs => player.current?.playFrom(atMs)}
          playback={recording && <RecordingPlayer key={view.meetingId} ref={player} meetingId={view.meetingId}
            audioUrl={recording.audioUrl} durationMs={recording.durationMs} compact />} />
      : <LiveRoomTranscript key="captions" captions={captions} phase={view.phase} paused={paused} />}
  </>
}
