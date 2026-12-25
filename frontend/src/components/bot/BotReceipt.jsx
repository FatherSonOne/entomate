/**
 * A bot run's receipt in a drawer: the verdict, why it left, and each step
 * (sent, accepted by Recall, reached the platform, lobby, admitted, recording,
 * left) with its time. Copy puts the plain-text receipt on the clipboard for a
 * support ticket or an email to the host.
 */

import React, { useEffect, useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Drawer, Key, Section, Signal } from '../bench'
import { SkeletonRows } from '../PageSkeleton'
import { botsApi } from '../../services/api'
import { runTitle } from '../../services/botView'

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
const day = (iso) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })

export const finishedRun = run => ['completed', 'failed', 'timeout', 'stopped'].includes(run?.status)

export function ArchiveAction({ run, onChanged, disabled = false }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!finishedRun(run)) return null
  const change = async () => {
    setBusy(true)
    setError('')
    try {
      await botsApi.setArchived(run.sessionId, !run.archivedAt)
      onChanged(run)
    } catch {
      setError('Could not update the archive. Try again.')
    } finally { setBusy(false) }
  }
  return <span>
    <Key size="sm" disabled={busy || disabled} onClick={change}>{busy ? 'Saving…' : run.archivedAt ? 'Restore' : 'Archive'}</Key>
    {error && <span role="alert">{error}</span>}
  </span>
}

/**
 * `next`: the next meeting with this title that a bot will join, for a run that never got in.
 * @param {any} props
 */
export default function BotReceipt({ sessionId, onClose, run, onChanged, next = null }) {
  const [receipt, setReceipt] = useState(null)
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!sessionId) return undefined
    let live = true
    setReceipt(null); setError(null); setCopied(false)
    botsApi.receipt(sessionId)
      .then((res) => { if (live) setReceipt(res?.receipt || null) })
      .catch(() => { if (live) setError('The receipt could not be loaded. Try again in a minute.') })
    return () => { live = false }
  }, [sessionId])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(receipt.text)
      setCopied(true)
    } catch {
      setError('Copy did not work in this browser.')
    }
  }

  return (
    <Drawer
      open={Boolean(sessionId)}
      onClose={onClose}
      label="What happened"
      footer={<>
        {receipt && (
        <Key onClick={copy}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? 'Copied' : 'Copy receipt'}</Key>
        )}
        {run && <ArchiveAction key={run.sessionId} run={run} onChanged={onChanged} />}
      </>}
    >
      {run && <h2 className="bs-up-prep-h">{runTitle(run)}</h2>}
      {error && <p className="bs-bot-note bs-bot-err" role="alert">{error}</p>}
      {!receipt && !error && <SkeletonRows label="Loading the receipt" count={5} />}
      {receipt && (
        <div className="bs-bot-receipt">
          <p className="bs-h3">{receipt.verdict}</p>
          {receipt.why && <p className="bs-bot-note">Why it left: {receipt.why}</p>}
          <ol className="bs-bot-receipt-steps">
            {receipt.steps.map((s) => (
              <li key={s.key} className={s.at && !s.bad ? 'is-done' : 'is-missing'}>
                <span className="bs-bot-receipt-mark" aria-hidden="true">{s.at && !s.bad ? <Check /> : <X />}</span>
                <span className="bs-bot-receipt-label">{s.label}</span>
                <span className="bs-bot-receipt-at">
                  {s.at ? <time dateTime={s.at}>{day(s.at)} · {time(s.at)}</time> : <Signal tone="off">Did not happen</Signal>}
                </span>
              </li>
            ))}
          </ol>
          <p className="bs-bot-note">
            From {receipt.source}.{receipt.recallUnreachable ? ' Recall could not be reached for its own history.' : ''}
          </p>
        </div>
      )}
      {run?.missed && <section className="bs-bot-next">
        <Section title="Next time" level={3} />
        {next ? <>
          <p>The next one is on {day(next.start)}. Tell the host before it starts, so they expect the bot.</p>
          <Link className="bs-key" to={`/meetings/upcoming?event=${encodeURIComponent(next.id)}`}>Prepare that call</Link>
        </> : <p>Tell the host before the call. <Link to="/meetings/upcoming">Upcoming</Link> shows who has not been told.</p>}
      </section>}
      {run?.meetingId && !run.missed && <p><Link className="bs-key" to={`/meetings/${run.meetingId}`}>Open the meeting</Link></p>}
    </Drawer>
  )
}
