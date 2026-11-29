import { useRef, useState, type RefObject } from 'react'

export default function AudioComparisonPlayer({
  beforeUrl, afterUrl, audioRef, beforeLabel = 'Before', afterLabel = 'After',
  compareLabel = 'Compare noise reduction', playbackLabel = 'Mic check playback',
  startWithAfter = true, startAt = 0, onPlay,
}: {
  beforeUrl: string
  afterUrl?: string
  audioRef: RefObject<HTMLAudioElement>
  beforeLabel?: string
  afterLabel?: string
  compareLabel?: string
  playbackLabel?: string
  startWithAfter?: boolean
  startAt?: number
  onPlay?: () => void
}) {
  const [after, setAfter] = useState(Boolean(afterUrl) && startWithAfter)
  const pending = useRef<{ time: number; play: boolean; rate: number } | null>(
    startAt > 0 ? { time: startAt, play: false, rate: 1 } : null,
  )
  const select = (next: boolean) => {
    if (next === after) return
    const audio = audioRef.current
    if (audio) {
      pending.current ??= { time: audio.currentTime, play: !audio.paused, rate: audio.playbackRate }
      audio.pause()
    }
    setAfter(next)
  }
  return (
    <>
      {afterUrl && (
        <div role="group" aria-label={compareLabel} className="flex flex-wrap gap-2">
          <button type="button" className={`vbtn ${after ? 'vbtn-ghost' : 'vbtn-primary'}`} aria-pressed={!after}
            onClick={() => select(false)}>{beforeLabel}</button>
          <button type="button" className={`vbtn ${after ? 'vbtn-primary' : 'vbtn-ghost'}`} aria-pressed={after}
            onClick={() => select(true)}>{afterLabel}</button>
        </div>
      )}
      <audio ref={audioRef} className="w-full" src={(after && afterUrl) || beforeUrl} controls aria-label={playbackLabel} onPlay={onPlay}
        onLoadedMetadata={event => {
          const change = pending.current
          if (!change) return
          pending.current = null
          const audio = event.currentTarget
          audio.playbackRate = change.rate
          audio.currentTime = Math.min(change.time, Number.isFinite(audio.duration) ? audio.duration : change.time)
          if (change.play) void audio.play().catch(() => {})
        }} />
    </>
  )
}
