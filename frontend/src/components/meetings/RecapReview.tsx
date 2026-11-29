import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Key } from '../bench'
import { meetingsApi } from '../../services/api'
import { formatClock } from '../../services/meetingTranscriptService'

type SourceLine = { position: number; eventId: string | null; atMs: number; speaker: string; text: string }
type Action = { text: string; owner: string | null; dueDate: string | null }
type Change = {
  id: string
  status: 'pending' | 'approved' | 'dismissed'
  source: SourceLine
} & (
  { kind: 'summary' | 'decision'; before: string | null; after: string }
  | { kind: 'action'; before: Action | null; after: Action; taskId?: string }
)
type Review = { revision: string; changes: Change[] }
type ReviewResponse = { review: Review | null }

const labels = { summary: 'Summary', decision: 'Decision', action: 'Action item' }
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' })

function actionDetails(action: Action) {
  return <>
    <p className="whitespace-pre-wrap break-words">{action.text}</p>
    <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-xs">
      <dt className="text-content-secondary">Owner</dt><dd>{action.owner ?? 'Unassigned'}</dd>
      <dt className="text-content-secondary">Due</dt>
      <dd><time dateTime={action.dueDate ?? undefined}>{action.dueDate ? dateFormat.format(new Date(action.dueDate)) : 'No date'}</time></dd>
    </dl>
  </>
}

function changeText(value: Action | string | null) {
  return value && typeof value === 'object' ? actionDetails(value)
    : <p className="whitespace-pre-wrap break-words">{value ?? 'No previous entry'}</p>
}

export function RecapReview({ meetingId, onSource, onApproved }: {
  meetingId: string
  onSource: (source: SourceLine) => void
  onApproved: (kind: Change['kind']) => void
}) {
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(false)
  const [review, setReview] = useState<Review | null>(null)
  const [request, setRequest] = useState('')
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let cancelled = false
    void meetingsApi.recapReview(meetingId).then(result => {
      if (!cancelled) setReview((result as unknown as ReviewResponse).review)
    }).catch(err => {
      if (!cancelled) setError(err.message || 'The recap review could not be loaded.')
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [meetingId])

  const generate = async () => {
    setOpen(true)
    setRequest('preview')
    setError('')
    setNotice('')
    try {
      const result = await meetingsApi.draftRecapReview(meetingId) as unknown as ReviewResponse
      setReview(result.review)
      setStale(false)
    } catch (err) {
      setError((err as Error).message || 'The recap preview could not be generated.')
    } finally {
      setRequest('')
    }
  }

  const resolve = async (change: Change, approve: boolean) => {
    if (!review || request) return
    setRequest(change.id)
    setError('')
    setNotice('')
    try {
      const result = await meetingsApi.resolveRecapChange(meetingId, change.id, review.revision, approve) as unknown as ReviewResponse
      setReview(result.review)
      if (approve) {
        setNotice(change.kind === 'action' ? 'Action approved and task created.' : 'Change approved and saved to the recap.')
        onApproved(change.kind)
      } else setNotice('Change dismissed.')
    } catch (err) {
      const failure = err as Error & { status?: number }
      setError(failure.message || 'This recap change could not be saved.')
      if (failure.status === 409 && failure.message.startsWith('The transcript changed')) setStale(true)
    } finally {
      setRequest('')
    }
  }

  const pending = review?.changes.filter(change => change.status === 'pending').length ?? 0
  return <section className="bs-cell space-y-3" aria-label="Recap review">
    <div className="flex flex-wrap items-center gap-3">
      <Key size="sm" aria-expanded={open} disabled={loading || Boolean(request)} onClick={() => {
        if (stale || !review) void generate()
        else setOpen(value => !value)
      }}>
        {request === 'preview' ? 'Preparing recap preview…' : stale ? 'Generate fresh preview' : 'Review recap changes'}
      </Key>
      <p className="text-xs text-content-secondary">{pending ? `${pending} pending` : review ? 'Review up to date' : 'Transcript corrected'}</p>
    </div>
    {open && review && !stale && (review.changes.length ? <ul className="space-y-3" aria-label="Proposed recap changes">
      {review.changes.map(change => {
        const source = change.source
        const clock = formatClock(source.atMs)
        const title = labels[change.kind]
        return <li key={change.id} className="space-y-3 rounded-lg border border-line p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="bs-lbl">{title}</h3>
            {change.status !== 'pending' && <span className="text-xs capitalize text-content-secondary">{change.status}</span>}
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <div className="min-w-0 rounded border border-line p-2 text-sm">
              <h4 className="mb-1 text-xs font-medium text-content-secondary">Before</h4>
              {changeText(change.before)}
            </div>
            <div className="min-w-0 rounded border border-line p-2 text-sm">
              <h4 className="mb-1 text-xs font-medium text-content-secondary">{change.status === 'approved' ? 'Approved change' : 'Proposed'}</h4>
              {changeText(change.after)}
            </div>
          </div>
          <div className="flex flex-wrap items-start gap-2 text-sm">
            <a href={source.eventId ? `#transcript-line-${source.eventId}` : '#meeting-transcript'}
              className="bs-key tc" aria-label={`View transcript line ${source.position} at ${clock}, ${source.speaker}`}
              onClick={event => { event.preventDefault(); onSource(source) }}>{clock}</a>
            <blockquote className="min-w-0 flex-1 break-words text-content-secondary"><strong>{source.speaker}</strong> · {source.text}</blockquote>
          </div>
          {change.status === 'pending' && <div className="flex flex-wrap gap-2">
            <Key size="sm" disabled={Boolean(request)} onClick={() => void resolve(change, true)}
              aria-label={change.kind === 'action' ? `Approve and create task · ${change.after.text}` : `Approve ${title.toLowerCase()}`}>
              {change.kind === 'action' ? 'Approve and create task' : 'Approve'}
            </Key>
            <Key size="sm" disabled={Boolean(request)} onClick={() => void resolve(change, false)}
              aria-label={`Dismiss ${title.toLowerCase()}`}>Dismiss</Key>
          </div>}
          {change.kind === 'action' && change.taskId &&
            <Link className="bs-key sm" to={`/tasks?item=${encodeURIComponent(`action:${change.taskId}`)}`}>Open task</Link>}
        </li>
      })}
    </ul> : <p className="text-sm text-content-secondary">No supported recap changes found.</p>)}
    {error && <p className="text-sm text-semantic-error" role="alert">{error}</p>}
    {notice && <p className="text-sm" role="status">{notice}</p>}
  </section>
}
