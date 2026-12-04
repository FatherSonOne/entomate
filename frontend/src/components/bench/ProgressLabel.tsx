import React, { useLayoutEffect, useRef } from 'react'
import { MOTION, prefersReducedMotion } from './motion'

export type ProgressPhase = 'idle' | 'busy' | 'done' | 'error'

export interface ProgressLabelProps {
  phase: ProgressPhase
  /** What the key says at rest ("Export"). */
  idle: React.ReactNode
  /** While the work runs ("Preparing"). */
  busy: React.ReactNode
  /** The brief closing beat ("Downloaded"). */
  done: React.ReactNode
  /** The brief failure beat ("Export failed"). */
  error: React.ReactNode
}

/**
 * The label of a key that runs a job with no measurable progress (an export
 * the server builds in one go). While busy, a scan line travels along the
 * key's bottom edge and a small transcription waveform (the debrief loader's, scaled to the key) runs after the label; on
 * completion the line fills the edge and a check draws in, then the key
 * settles back to its resting label. The key's width eases between labels
 * instead of jumping. Reduced motion keeps the label swaps and drops travel.
 * Put it inside a Key; the owner decides how long `done` and `error` hold.
 */
export function ProgressLabel({ phase, idle, busy, done, error }: ProgressLabelProps): React.ReactElement {
  const textRef = useRef<HTMLSpanElement>(null)
  const lastWidth = useRef<number | null>(null)

  // Ease the key's width from the old label to the new one (FLIP on the label box).
  useLayoutEffect(() => {
    const el = textRef.current
    if (!el) return
    const next = el.getBoundingClientRect().width
    const prev = lastWidth.current
    lastWidth.current = next
    if (prev === null || Math.abs(prev - next) < 0.5 || typeof el.animate !== 'function' || prefersReducedMotion()) return
    const anim = el.animate([{ width: `${prev}px` }, { width: `${next}px` }], { duration: MOTION.base, easing: MOTION.easeOut })
    return () => anim.cancel()
  }, [phase])

  return (
    <>
      <span ref={textRef} className="bs-prog-label" data-phase={phase}>
        <span key={phase} className="bs-prog-text">
          {phase === 'done' && (
            <svg className="bs-prog-check" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 8.5l3 3 6-7" pathLength={1} />
            </svg>
          )}
          {phase === 'idle' ? idle : phase === 'busy' ? busy : phase === 'done' ? done : error}
          {phase === 'busy' && (
            <span className="bs-prog-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>
          )}
        </span>
      </span>
      {phase !== 'idle' && (
        <span className="bs-prog-line" data-phase={phase} aria-hidden="true"><i /></span>
      )}
    </>
  )
}
