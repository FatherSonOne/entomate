import React from 'react'
import { PART_BYTES } from '../../services/audioFileImport'

export interface FileSendProgressProps {
  /** How much the server has, 0 to 1. */
  value: number
  /** The file's size. */
  bytes: number
}

const BARS = 56
const HEIGHT = 48

/** A drawn waveform, the same on every render. It is a picture of audio, not this file's own sound. */
const LEVELS = Array.from({ length: BARS }, (_, i) =>
  0.16 + 0.84 * Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.113 + 0.4) * (0.62 + 0.38 * Math.sin(i * 1.9))))

const megabytes = (bytes: number): string => Math.round(bytes / 1_000_000).toLocaleString()

/**
 * An audio file on its way to the server, as a waveform: bars the server has are solid, the
 * bars of the part being sent move, the rest wait. Once it has them all, every bar moves
 * until the server confirms the file.
 */
export function FileSendProgress({ value, bytes }: FileSendProgressProps): React.ReactElement {
  const percent = Math.round(value * 100)
  const sent = value >= 1 ? 0 : Math.round(value * BARS)
  const moving = value >= 1 ? BARS : Math.max(sent + 1, Math.round((value + PART_BYTES / Math.max(bytes, 1)) * BARS))
  const label = value >= 1 ? 'All sent. Starting the transcript' : `${megabytes(value * bytes)} of ${megabytes(bytes)} MB sent`
  return (
    <div className="bs-send" role="progressbar" aria-label="Sending the file" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={percent} aria-valuetext={label}>
      <svg viewBox={`0 0 ${BARS * 5 - 2} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        {LEVELS.map((level, i) => (
          <rect key={i} x={i * 5} y={(HEIGHT * (1 - level)) / 2} width={3} height={HEIGHT * level}
            data-state={i < sent ? 'sent' : i < moving ? 'moving' : 'waiting'} />
        ))}
      </svg>
      <p><span>{label}</span><b>{percent}%</b></p>
    </div>
  )
}
