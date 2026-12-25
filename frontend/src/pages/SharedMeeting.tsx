import React, { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Key, Section, TitleRule } from '../components/bench'
import { Logo } from '../components/Logo'
import { SkeletonRows } from '../components/PageSkeleton'
import { formatClock } from '../services/meetingTranscriptService'
import { getSharedMinutes, type SharedMinutes } from '../services/sharedMinutes'
import '../components/meetings/meetingWorkspace.css'

type State = { is: 'loading' } | { is: 'gone' } | { is: 'failed' } | { is: 'ready'; minutes: SharedMinutes }

/** Keep a shared page out of search results, and its address out of the next site's referrer. */
function usePrivatePage(title: string | undefined): void {
  useEffect(() => {
    const tags = Object.entries({ robots: 'noindex, nofollow', referrer: 'no-referrer' }).map(([name, content]) => {
      const tag = document.createElement('meta')
      tag.name = name
      tag.content = content
      document.head.appendChild(tag)
      return tag
    })
    return () => tags.forEach((tag) => tag.remove())
  }, [])
  useEffect(() => { document.title = title ? `${title} · Entomate` : 'Shared minutes · Entomate' }, [title])
}

function List({ title, items }: { title: string; items: string[] }): React.ReactElement | null {
  if (items.length === 0) return null
  return (
    <section className="bs-shared-sec">
      <Section title={title} aside={String(items.length)} />
      <ul className="bs-rows">{items.map((item, i) => <li key={i} className="bs-row"><span className="bs-row-dash" aria-hidden="true">—</span><span className="bs-row-text">{item}</span></li>)}</ul>
    </section>
  )
}

function dueLabel(day: string): string {
  return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function Minutes({ minutes }: { minutes: SharedMinutes }): React.ReactElement {
  const { summary, actionItems, transcript, people } = minutes
  const empty = !summary && !minutes.decisions.length && !minutes.keyPoints.length && !minutes.sections.length && !actionItems.length
  return (
    <>
      {people.length > 0 && <p className="bs-sub">{people.join(', ')}</p>}
      {empty && <p className="bs-para">The minutes for this meeting are not written yet. Check back soon.</p>}
      {summary && <section className="bs-shared-sec"><Section title="Summary" /><p className="bs-para">{summary}</p></section>}
      <List title="Decisions" items={minutes.decisions} />
      {actionItems.length > 0 && (
        <section className="bs-shared-sec">
          <Section title="Action items" aside={String(actionItems.length)} />
          <ul className="bs-rows">
            {actionItems.map((item, i) => (
              <li key={i} className="bs-row">
                <span className="bs-row-dash" aria-hidden="true">—</span><span className="bs-row-text">{item.task}</span>
                <span className="bs-lbl">{[item.owner, item.done ? 'Done' : item.dueDate && `Due ${dueLabel(item.dueDate)}`].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <List title="Key points" items={minutes.keyPoints} />
      {minutes.sections.map((section) => <List key={section.title} title={section.title} items={section.items} />)}
      {transcript && transcript.length > 0 && (
        <section className="bs-shared-sec">
          <Section title="Transcript" aside={`${transcript.length} lines`} />
          <ol className="bs-shared-lines">
            {transcript.map((line, i) => (
              <li key={i}>
                <span className="bs-lbl">{line.atMs === null ? '' : formatClock(line.atMs)}</span>
                <p><b>{line.speaker}</b> {line.text}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  )
}

/** /shared/:token: a meeting's minutes, read-only, for people without an account. */
export default function SharedMeeting(): React.ReactElement {
  const { token = '' } = useParams()
  const [state, setState] = useState<State>({ is: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const minutes = state.is === 'ready' ? state.minutes : undefined
  usePrivatePage(minutes?.title)

  useEffect(() => {
    const controller = new AbortController()
    setState({ is: 'loading' })
    getSharedMinutes(token, controller.signal).then(
      (found) => setState(found ? { is: 'ready', minutes: found } : { is: 'gone' }),
      () => { if (!controller.signal.aborted) setState({ is: 'failed' }) },
    )
    return () => controller.abort()
  }, [token, attempt])

  const meta = minutes && [
    minutes.date && new Date(minutes.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
    minutes.durationMinutes && `${minutes.durationMinutes} min`,
  ].filter(Boolean).join(' · ')

  return (
    <div className="bs-tokens bs-skin bs-meeting-guest bs-shared">
      <Link to="/" className="bs-shared-brand" aria-label="Entomate home"><Logo size="sm" withText /></Link>
      <main>
        <TitleRule title={minutes?.title ?? 'Shared minutes'} />
        {meta && <p className="bs-lbl">{meta}</p>}
        {state.is === 'loading' && <SkeletonRows label="Loading the minutes" shape="text" count={4} />}
        {state.is === 'gone' && <p className="bs-para" role="alert">This link does not work. It may have been turned off or copied without its last characters. Ask the person who sent it for a new one.</p>}
        {state.is === 'failed' && (
          <div role="alert">
            <p className="bs-para">The minutes could not be loaded.</p>
            <Key onClick={() => setAttempt((n) => n + 1)}>Try again</Key>
          </div>
        )}
        {minutes && <Minutes minutes={minutes} />}
      </main>
      <footer className="bs-lbl">Written with Entomate</footer>
    </div>
  )
}
