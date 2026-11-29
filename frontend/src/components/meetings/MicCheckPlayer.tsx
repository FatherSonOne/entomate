import { useRef, useState, type RefObject } from 'react'

export default function MicCheckPlayer({ beforeUrl, afterUrl, audioRef }: {
  beforeUrl: string
  afterUrl?: string
  audioRef: RefObject<HTMLAudioElement>
}) {
  const [after, setAfter] = useState(Boolean(afterUrl))
  const pending = useRef<{ time: number; play: boolean } | null>(null)
  const select = (next: boolean) => {
    if (next === after) return
    const audio = audioRef.current
    if (audio) {
      pending.current ??= { time: audio.currentTime, play: !audio.paused }
      audio.pause()
    }
    setAfter(next)
  }
  return (
    <>
      {afterUrl && (
        <div role="group" aria-label="Compare noise reduction" className="flex flex-wrap gap-2">
          <button type="button" className={`vbtn ${after ? 'vbtn-ghost' : 'vbtn-primary'}`} aria-pressed={!after}
            onClick={() => select(false)}>Before</button>
          <button type="button" className={`vbtn ${after ? 'vbtn-primary' : 'vbtn-ghost'}`} aria-pressed={after}
            onClick={() => select(true)}>After</button>
        </div>
      )}
      <audio ref={audioRef} className="w-full" src={(after && afterUrl) || beforeUrl} controls aria-label="Mic check playback"
        onLoadedMetadata={event => {
          const change = pending.current
          if (!change) return
          pending.current = null
          const audio = event.currentTarget
          audio.currentTime = Math.min(change.time, Number.isFinite(audio.duration) ? audio.duration : change.time)
          if (change.play) void audio.play().catch(() => {})
        }} />
    </>
  )
}
