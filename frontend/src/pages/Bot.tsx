import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Drawer, Key, Signal, Switch, TitleRule } from '../components/bench'
import { SkeletonRows } from '../components/PageSkeleton'
import BotIdle from '../components/bot/BotIdle'
import BotRoom from '../components/bot/BotRoom'
import BotSetup from '../components/bot/BotSetup'
import PastBots, { PAST_FILTERS, type PastFilter } from '../components/bot/PastBots'
import SendBotForm from '../components/bot/SendBotForm'
import { afterLaunch } from '../components/bot/SendBotKey'
import useBotRoomData from '../components/bot/useBotRoomData'
import { useOrgSafe } from '../contexts/OrgContext'
import { botsApi, calendarApi } from '../services/api'
import { activeMs, activeSignal, botsOutLine, formatElapsed, orderActive, runTitle, type BotSessionView } from '../services/botView'
import { nextBot, normalizeUpcoming, type BotBooking, type UpcomingData } from '../services/upcomingView'

/**
 * Tools › Bot (Slate pick 2026-12-25, "the waiting bot on top"). One page for
 * every bot: Now shows the bots that are out, the one waiting in a lobby first,
 * or the next one to leave; Past bots shows how each one went. Sending a bot and
 * setting it up are side panels. Planning lives in Meetings › Upcoming.
 *
 * Address: /bot · /bot/live/:sessionId (one bot) · ?show=past&filter= ·
 * ?send=1 (or ?send=now) and ?setup=1 open the panels.
 */

const CALENDAR_DAYS = 30
type Show = 'now' | 'past'
const SHOWS: { value: Show; label: string }[] = [{ value: 'now', label: 'Now' }, { value: 'past', label: 'Past bots' }]

export default function Bot(): React.ReactElement {
  const workspace = useOrgSafe() as { org: { id: string } | null; myRole: string | null } | null
  const orgId = workspace?.org?.id
  if (!orgId) return <p>Select a workspace to see its bots.</p>
  return <BotPage key={orgId} orgId={orgId} canManage={['owner', 'admin'].includes(workspace?.myRole ?? '')} />
}

/** The bots that are out, when there is more than one to choose from. */
function BotTabs({ active, selected }: { active: BotSessionView[]; selected: string }): React.ReactElement {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <nav className="bs-bot-tabs" aria-label="Bots out now">
      {active.map((v) => {
        const sig = activeSignal(v)
        const ms = activeMs(v, now)
        return (
          <Link key={v.sessionId} to={`/bot/live/${v.sessionId}`} replace aria-current={v.sessionId === selected ? 'page' : undefined}>
            <span><strong>{runTitle(v)}</strong><Signal tone={sig.tone}>{sig.word}</Signal></span>
            {ms != null && <time>{formatElapsed(ms)}</time>}
          </Link>
        )
      })}
    </nav>
  )
}

function BotPage({ orgId, canManage }: { orgId: string; canManage: boolean }): React.ReactElement {
  const navigate = useNavigate()
  const { sessionId } = useParams()
  const [params, setParams] = useSearchParams()
  const show: Show = canManage && !sessionId && params.get('show') === 'past' ? 'past' : 'now'
  const filter = PAST_FILTERS.find((f) => f.value === params.get('filter'))?.value ?? 'current'

  const loadLive = useCallback(() => botsApi.live(orgId), [orgId])
  const { data: liveData, error: liveError } = useBotRoomData(loadLive)
  const active = useMemo(() => orderActive((liveData as { sessions?: BotSessionView[] } | null)?.sessions ?? []), [liveData])

  const [upcoming, setUpcoming] = useState<UpcomingData | null>(null)
  const [bookings, setBookings] = useState<BotBooking[]>([])
  const [planLoaded, setPlanLoaded] = useState(false)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true
    Promise.all([
      calendarApi.getUpcomingMeetings(CALENDAR_DAYS).then((raw: unknown) => normalizeUpcoming(raw)).catch(() => null),
      canManage ? botsApi.scheduled(orgId).then((r: unknown) => (r as { sessions?: BotBooking[] }).sessions ?? []).catch(() => []) : [],
    ]).then(([calendar, booked]) => {
      if (!live) return
      setUpcoming(calendar)
      setBookings(booked)
      setPlanLoaded(true)
    })
    return () => { live = false }
  }, [orgId, canManage, version])

  const setParam = (changes: Record<string, string | null>): void => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k) }
    setParams(next, { replace: true })
  }
  const showPast = (f: PastFilter = 'current'): void => navigate(f === 'current' ? '/bot?show=past' : `/bot?show=past&filter=${f}`)

  // The bot that needs someone first is the page: its own address, so a refresh or a shared link keeps it.
  const first = active[0]
  if (!sessionId && show === 'now' && first && !params.get('send') && !params.get('setup')) return <Navigate to={`/bot/live/${first.sessionId}`} replace />

  const selected = sessionId ?? (show === 'now' ? first?.sessionId : undefined)
  const selectedView = active.find((v) => v.sessionId === selected)
  const host = upcoming?.events.find((e) => e.botSessionId === selected || e.sessionId === selected)?.organizer ?? null
  const listed = active.length > 1 || (active.length === 1 && !selectedView)

  return (
    <div className="bs-bot">
      <TitleRule
        title="Bot"
        meta={liveData ? botsOutLine(active) : undefined}
        actions={<>
          {canManage && <Switch label="Bot view" options={SHOWS} value={show} onChange={(v) => (v === 'past' ? showPast() : navigate('/bot'))} />}
          <Key onClick={() => setParam({ setup: '1' })}>Bot setup</Key>
          {canManage && <Key variant={active.length === 0 && show === 'now' ? 'primary' : 'plain'} onClick={() => setParam({ send: '1' })}>Send a bot</Key>}
        </>}
      />
      {show === 'past'
        ? <PastBots orgId={orgId} filter={filter} upcoming={upcoming} onFilter={(f) => setParam({ filter: f === 'current' ? null : f })} />
        : <>
          {selected && listed && <BotTabs active={active} selected={selected} />}
          {selected && selectedView && !listed && <h2 className="bs-bot-one">{runTitle(selectedView)}</h2>}
          {selected ? <BotRoom key={selected} sessionId={selected} orgId={orgId} host={host} />
            : !liveData ? (liveError ? <p className="bs-bot-note" role="status">{liveError}</p> : <SkeletonRows label="Checking for bots" shape="calendar" count={3} />)
              : <BotIdle orgId={orgId} canManage={canManage} upcoming={upcoming} next={planLoaded ? nextBot(upcoming, bookings) : undefined} onAllPast={() => showPast()} />}
        </>}
      {canManage && (
        <Drawer open={Boolean(params.get('send'))} onClose={() => setParam({ send: null })} label="Send a bot">
          <SendBotForm
            initialTiming={params.get('send') === 'now' ? 'now' : 'later'}
            onLaunched={(sent: { sessionId?: string; meetingId: string; scheduled: boolean }) => { setVersion((n) => n + 1); navigate(afterLaunch(sent)) }}
          />
        </Drawer>
      )}
      <BotSetup open={Boolean(params.get('setup'))} onClose={() => setParam({ setup: null })} orgId={orgId} canManage={canManage} />
    </div>
  )
}
