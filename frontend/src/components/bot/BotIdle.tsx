import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cell, Display, Grid, Key, Led, Section } from '../bench'
import { SkeletonRows } from '../PageSkeleton'
import { botsApi } from '../../services/api'
import { PLATFORM_LABEL, BOT_LAUNCHED_EVENT, isActive, type BotSessionView } from '../../services/botView'
import type { NextBot, UpcomingData } from '../../services/upcomingView'
import BotTrackRecord from './BotTrackRecord'
import { countdown } from './BotDisplays'
import { PastBotRows } from './PastBots'

/** The Bot page with no bot out: when the next one leaves, and how the last ones went. */

const REFRESH_MS = 15_000
const LAST = 4

function admission(next: NextBot): string {
  if (next.host === 'you') return 'You host this one, so you let it in.'
  const who = next.host || 'The host'
  return next.told ? `${who} has your message and lets it in.` : `${who} has to let it in.`
}

function NextBotDisplay({ next }: { next: NextBot }): React.ReactElement {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const left = countdown(Date.parse(next.at) - now)
  const when = new Date(next.at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  return (
    <Display className="bs-bot-disp">
      <div className="bs-bot-disp-head">
        <span className="bs-lbl bs-bot-disp-state"><Led tone="off" /> Next bot</span>
        <span className="bs-lbl">{next.platform ? `${PLATFORM_LABEL[next.platform]} · ` : ''}{when}</span>
      </div>
      <div className="bs-bot-clock is-countdown" role="timer" aria-label={`The next bot joins in ${left}`}><span>{left}</span></div>
      <p className="bs-bot-disp-note">until it joins {next.title}. {admission(next)}</p>
      <div className="bs-bot-keys">
        <Link className="bs-key sm on-display" to={next.path}>Open the meeting</Link>
        <Link className="bs-key sm on-display" to="/meetings/upcoming">All upcoming</Link>
      </div>
    </Display>
  )
}

export default function BotIdle({ orgId, canManage, next, upcoming, onAllPast }: {
  orgId: string
  canManage: boolean
  /** undefined while the calendar is still loading. */
  next: NextBot | null | undefined
  upcoming: UpcomingData | null
  onAllPast: () => void
}): React.ReactElement {
  const [runs, setRuns] = useState<BotSessionView[] | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    if (!canManage) return
    try {
      const res = await botsApi.recent(orgId, 12, true) as { sessions?: BotSessionView[] }
      setRuns((res.sessions ?? []).filter((v) => !isActive(v.phase) && v.phase !== 'scheduled').slice(0, LAST))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [orgId, canManage])
  const moving = Boolean(runs?.some((v) => v.phase === 'processing'))
  useEffect(() => {
    void load()
    const onLaunch = (): void => { void load() }
    window.addEventListener(BOT_LAUNCHED_EVENT, onLaunch)
    const timer = moving ? window.setInterval(onLaunch, REFRESH_MS) : undefined
    return () => { window.removeEventListener(BOT_LAUNCHED_EVENT, onLaunch); window.clearInterval(timer) }
  }, [load, moving])

  return (
    <Grid>
      <Cell span={8}>
        {next === undefined ? <SkeletonRows label="Checking your calendar" shape="calendar" count={1} />
          : next ? <NextBotDisplay next={next} />
            : (
              <div className="bs-bot-none">
                <p className="bs-h3">No bot is booked.</p>
                <p className="bs-bot-note">{canManage
                  ? 'Send one to a call now, or pick the meetings it should join.'
                  : 'When an owner or admin sends a bot, it shows here with its live captions.'}</p>
                <Link className="bs-key sm" to="/meetings/upcoming">All upcoming</Link>
              </div>
            )}
        {canManage && (
          <section className="bs-bot-last" aria-label="Last bots">
            <Section title="Last bots" level={3} aside={<Key size="sm" onClick={onAllPast}>All past bots</Key>} />
            {failed && !runs ? <p className="bs-bot-note" role="alert">The last bots could not be loaded. <Key size="sm" onClick={() => { void load() }}>Try again</Key></p>
              : !runs ? <SkeletonRows label="Loading the last bots" shape="calendar" count={3} />
                : runs.length === 0 ? <p className="bs-bot-note">No past bots yet. They show here once a bot has left a call.</p>
                  : <PastBotRows runs={runs} upcoming={upcoming} onChanged={() => { void load() }} />}
          </section>
        )}
      </Cell>
      <Cell span={4} rule><BotTrackRecord orgId={orgId} refreshKey={runs?.length ?? 0} /></Cell>
    </Grid>
  )
}
