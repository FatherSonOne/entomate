/** Who spoke and for how long, worked out from the timed transcript lines. */

import type { TranscriptSegment } from './meetingTranscriptService'

export interface TalkTime {
  name: string
  ms: number
  /** Whole percent of all speech. */
  share: number
}

/** About 150 words a minute, for lines saved without an end time. */
const MS_PER_WORD = 400

function lineMs(line: TranscriptSegment, next: TranscriptSegment | undefined): number {
  if (line.endMs !== undefined && line.endMs > line.atMs) return line.endMs - line.atMs
  const spoken = line.text.trim().split(/\s+/).length * MS_PER_WORD
  const gap = next ? next.atMs - line.atMs : 0
  return gap > 0 ? Math.min(gap, spoken) : spoken
}

/** Longest first. Empty when fewer than two people are told apart, since a split of one says nothing. */
export function talkTime(segments: ReadonlyArray<TranscriptSegment> | null): TalkTime[] {
  if (!segments) return []
  const lines = [...segments].sort((a, b) => a.atMs - b.atMs)
  const totals = new Map<string, number>()
  lines.forEach((line, i) => totals.set(line.speaker, (totals.get(line.speaker) ?? 0) + lineMs(line, lines[i + 1])))
  const all = [...totals.values()].reduce((sum, ms) => sum + ms, 0)
  if (totals.size < 2 || all === 0) return []
  return [...totals]
    .map(([name, ms]) => ({ name, ms, share: Math.round((ms / all) * 100) }))
    .sort((a, b) => b.ms - a.ms)
}
