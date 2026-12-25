import React, { useMemo } from 'react'
import { Section } from '../bench'
import { formatClock, type TranscriptSegment } from '../../services/meetingTranscriptService'
import { talkTime } from '../../services/talkTime'

/** Each person's share of the talking, as a ruled list of bars. Nothing shows for a single voice. */
export default function TalkTime({ segments }: { segments: ReadonlyArray<TranscriptSegment> | null }): React.ReactElement | null {
  const people = useMemo(() => talkTime(segments), [segments])
  if (people.length === 0) return null
  return (
    <section className="bs-talk" aria-label="Talk time">
      <Section title="Talk time" level={3} aside="From the transcript" />
      <ul>
        {people.map((person) => (
          <li key={person.name}>
            <span className="bs-talk-name">{person.name}</span>
            <span className="bs-talk-time">{person.share < 1 ? '<1' : person.share}% · {formatClock(person.ms)}</span>
            <progress max={100} value={person.share} aria-hidden="true" />
          </li>
        ))}
      </ul>
    </section>
  )
}
