/**
 * "Your bot now": the bot runs on their way, in a call, writing minutes, or just
 * finished, with a link to each. Shown on Today and on Meetings (Start and the
 * workspace list), so a bot that joined a calendar meeting is never only on the Bot page.
 * Admins only (the runs come from /admin/bots/recent); renders nothing otherwise.
 */

import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Section, Signal } from '../bench'
import { botsApi } from '../../services/api'
import { useOrgSafe } from '../../contexts/OrgContext'
import '../meetings/meetingWorkspace.css'
import { BOT_LAUNCHED_EVENT, botNowRuns, isActive, type BotNowRun, type BotSessionView } from '../../services/botView'

const FAST_MS = 10_000
const SLOW_MS = 60_000

interface RecentResponse { sessions?: BotSessionView[] }

/** The runs to show right now, refreshed every 10 s while one is moving, else every minute. */
export function useBotNow(): BotNowRun[] {
  const orgCtx = useOrgSafe() as { org?: { id?: string } } | null
  const orgId = orgCtx?.org?.id
  const [runs, setRuns] = useState<BotNowRun[]>([])

  useEffect(() => {
    if (!orgId) return undefined
    let active = true
    let timer: number | undefined
    let failures = 0
    const check = async (): Promise<void> => {
      window.clearTimeout(timer)
      let next = SLOW_MS
      try {
        const res = (await botsApi.recent(orgId, 6, true)) as RecentResponse
        if (!active) return
        const list = botNowRuns(Array.isArray(res?.sessions) ? res.sessions : [])
        setRuns(list)
        failures = 0
        if (list.some((r) => r.moving)) next = FAST_MS
      } catch {
        // Members cannot read bot runs (403): stop asking after a few tries.
        failures += 1
        if (failures >= 3) return
      }
      if (active) timer = window.setTimeout(() => void check(), next)
    }
    const onVisible = (): void => { if (!document.hidden) void check() }
    const onLaunch = (): void => { void check() }
    void check()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener(BOT_LAUNCHED_EVENT, onLaunch)
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener(BOT_LAUNCHED_EVENT, onLaunch)
    }
  }, [orgId])

  return runs
}

/** One row per run, in the Meetings "recent" list style. */
export function BotNowList({ runs, title = 'Your bot now' }: { runs: BotNowRun[]; title?: string }): React.ReactElement | null {
  if (runs.length === 0) return null
  return (
    <section className="bs-meeting-recent bs-bot-now" aria-label={title} data-testid="bot-now">
      <Section title={title} aside={<Link className="bs-key sm" to="/bot">Bot page</Link>} />
      <ul className="bs-meeting-recent-list">
        {runs.map(({ view, tone, word, detail }) => (
          <li key={view.sessionId}>
            <Link to={isActive(view.phase) ? `/bot/live/${view.sessionId}` : `/meetings/${view.meetingId}`}>
              <span className="bs-bot-now-title">{view.title || 'Bot meeting'}</span>
              <span className="bs-bot-now-detail">{detail}</span>
              <Signal tone={tone}>{word}</Signal>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The hook and the list together, for pages that only need the list. */
export default function BotNow({ title }: { title?: string }): React.ReactElement | null {
  const runs = useBotNow()
  return <BotNowList runs={runs} title={title} />
}
