import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Key, Signal, Switch } from '../bench'
import { SkeletonRows } from '../PageSkeleton'
import { botsApi } from '../../services/api'
import { PLATFORM_LABEL, pastOutcome, runTitle, type BotSessionView } from '../../services/botView'
import { nextLike, type UpcomingData } from '../../services/upcomingView'
import BotReceipt from './BotReceipt'
import useArchiveSelection from './useArchiveSelection'

/**
 * Finished bots: how each one ended, and the one thing to do about it. The
 * full list (All, Didn't get in, Archived) and the short "Last bots" list on
 * the Now view share the rows and the "What happened" panel.
 */

export type PastFilter = 'current' | 'missed' | 'archived'
export const PAST_FILTERS: { value: PastFilter; label: string }[] = [
  { value: 'current', label: 'All' },
  { value: 'missed', label: 'Didn’t get in' },
  { value: 'archived', label: 'Archived' },
]

const EMPTY: Record<PastFilter, string> = {
  current: 'No past bots yet. They show here once a bot has left a call.',
  missed: 'Every bot got into its call.',
  archived: 'Nothing is archived. Open a past bot and choose Archive to put it here.',
}

const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const yearFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })

const wentAt = (v: BotSessionView): string | null => v.joinAt || v.startedAt || v.createdAt || v.endedAt

function When({ at }: { at: string | null }): React.ReactElement {
  if (!at) return <span className="bs-past-when">—</span>
  const d = new Date(at)
  const fmt = d.getFullYear() === new Date().getFullYear() ? dayFmt : yearFmt
  return <time className="bs-past-when" dateTime={at}>{fmt.format(d)}<span>{timeFmt.format(d)}</span></time>
}

interface RowsProps {
  runs: BotSessionView[]
  /** The next meetings, so a missed bot can point at the next call with the same name. */
  upcoming: UpcomingData | null
  onChanged: () => void
  checkbox?: (run: BotSessionView) => React.ReactNode
}

export function PastBotRows({ runs, upcoming, onChanged, checkbox }: RowsProps): React.ReactElement {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = runs.find((r) => r.sessionId === openId) ?? null
  return (
    <>
      <ul className="bs-past">
        {runs.map((run) => {
          const { tone, word, line, key } = pastOutcome(run)
          const title = runTitle(run)
          const box = checkbox?.(run)
          return (
            <li key={run.sessionId} className={box ? 'is-picking' : undefined}>
              {box}
              <When at={wentAt(run)} />
              <button type="button" className="bs-past-main" onClick={() => setOpenId(run.sessionId)} aria-label={`What happened: ${title}`}>
                <strong>{title}</strong>
                <span>{[line, PLATFORM_LABEL[run.platform]].filter(Boolean).join(' · ')}</span>
              </button>
              <span className="bs-past-sig"><Signal tone={tone}>{word}</Signal></span>
              <span className="bs-past-key">
                {key.opens === 'meeting'
                  ? <Link className="bs-key sm" to={`/meetings/${run.meetingId}`} aria-label={`${key.label}: ${title}`}>{key.label}</Link>
                  : <Key size="sm" onClick={() => setOpenId(run.sessionId)} aria-label={`${key.label} ${title}`}>{key.label}</Key>}
              </span>
            </li>
          )
        })}
      </ul>
      <BotReceipt
        sessionId={open?.sessionId ?? null}
        run={open}
        next={open?.missed ? nextLike(open.title, upcoming) : null}
        onClose={() => setOpenId(null)}
        onChanged={() => { setOpenId(null); onChanged() }}
      />
    </>
  )
}

interface Page { sessions: BotSessionView[]; more: boolean }

export default function PastBots({ orgId, filter, onFilter, upcoming }: {
  orgId: string
  filter: PastFilter
  onFilter: (next: PastFilter) => void
  upcoming: UpcomingData | null
}): React.ReactElement {
  const [page, setPage] = useState(0)
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<Page | null>(null)
  const [failed, setFailed] = useState(false)
  const [picking, setPicking] = useState(false)
  const refresh = useCallback(() => setVersion((n) => n + 1), [])
  const selection = useArchiveSelection(orgId, picking ? result?.sessions ?? [] : [], refresh)

  useEffect(() => {
    let active = true
    setFailed(false)
    botsApi.archive(orgId, page, filter)
      .then((data: unknown) => {
        if (!active) return
        const next = data as Page
        if (page > 0 && next.sessions.length === 0) setPage(page - 1)
        else setResult(next)
      })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [orgId, page, filter, version])

  const pick = (next: PastFilter): void => { setPage(0); setPicking(false); setResult(null); onFilter(next) }

  return (
    <section aria-label="Past bots">
      <div className="bs-past-bar">
        <Switch label="Show past bots" options={PAST_FILTERS} value={filter} onChange={pick} />
        {filter !== 'archived' && Boolean(result?.sessions.length) && (
          <Key size="sm" aria-pressed={picking} onClick={() => setPicking(!picking)}>{picking ? 'Done' : 'Select'}</Key>
        )}
      </div>
      {selection.controls}
      {failed ? <p className="bs-bot-note" role="alert">Past bots could not be loaded. <Key size="sm" onClick={refresh}>Try again</Key></p>
        : !result ? <SkeletonRows label="Loading past bots" shape="calendar" count={5} />
          : result.sessions.length === 0 ? <p className="bs-bot-note">{EMPTY[filter]}</p>
            : <PastBotRows runs={result.sessions} upcoming={upcoming} onChanged={refresh} checkbox={picking ? selection.checkbox : undefined} />}
      {result && (page > 0 || result.more) && (
        <nav className="bs-past-pages" aria-label="Pages of past bots">
          <Key size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</Key>
          <span className="bs-lbl">Page {page + 1}</span>
          <Key size="sm" disabled={!result.more} onClick={() => setPage(page + 1)}>Older</Key>
        </nav>
      )}
    </section>
  )
}
