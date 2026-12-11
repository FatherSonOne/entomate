import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { useOrgSafe } from '../contexts/OrgContext'
import { botsApi } from '../services/api'
import { PLATFORM_LABEL, elapsedMs, formatElapsed, phaseSignal, runTitle } from '../services/botView'
import { Section, Signal, TitleRule } from '../components/bench'
import BotNavigation from '../components/bot/BotNavigation'
import useBotRoomData from '../components/bot/useBotRoomData'
import { arrivalLabel } from '../components/bot/Booking'
import PushSetting from '../components/bot/PushSetting'

function RoomElapsed({ bot }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <time>{formatElapsed(elapsedMs(bot, now))}</time>
}

export default function LiveBots() {
  const org = useOrgSafe()
  return org?.org?.id ? <WorkspaceBots key={org.org.id} orgId={org.org.id}
    canManage={['owner', 'admin'].includes(org.myRole)} /> : <p>Select a workspace to view its live bots.</p>
}

function WorkspaceBots({ orgId, canManage }) {
  const load = useCallback(() => botsApi.live(orgId), [orgId])
  const { data, error } = useBotRoomData(load)
  const [next, setNext] = useState(null)
  useEffect(() => { window.scrollTo(0, 0) }, [])
  useEffect(() => {
    if (!canManage) return undefined
    let active = true
    botsApi.scheduled(orgId).then(res => {
      if (active) setNext(res.sessions?.find(bot => Date.parse(bot.join_at) > Date.now()) || null)
    }).catch(() => {})
    return () => { active = false }
  }, [orgId, canManage])
  const sessions = data?.sessions || []
  return <div className="bs-live-bots">
    <TitleRule title="Live rooms" meta="Tools / Bot" actions={canManage &&
      <Link className="bs-key pri" to="/bot/send">Send or schedule</Link>} />
    <BotNavigation canManage={canManage} />
    <section aria-label="Bots in progress">
      <Section title="In progress" aside={data ? `${sessions.length} active` : undefined} />
      {error && <p className="bs-bot-note" role="status">{error}</p>}
      {!data && !error && <p className="bs-bot-note" role="status">Checking for live bots…</p>}
      {data && sessions.length === 0 && <div className="bs-room-empty">
        <h2 className="bs-h3">No bots in a call or joining</h2>
        <p className="bs-bot-note">A room appears as soon as a bot starts joining.</p>
      </div>}
      {sessions.length > 0 && <ul className="bs-room-tiles">
        {sessions.map(bot => {
          const status = bot.phase === 'live'
            ? { tone: 'live', word: bot.recording === true ? 'Recording' : 'In call' }
            : phaseSignal(bot.phase, Boolean(bot.lobbySince))
          return <li key={bot.sessionId}><Link className="bs-room-tile" to={`/bot/live/${bot.sessionId}`}>
            <Signal tone={status.tone}>{status.word}</Signal>
            <div><h2>{runTitle(bot)}</h2><p className="bs-bot-note">
              {PLATFORM_LABEL[bot.platform]} · {bot.autoJoin ? 'Calendar bot' : 'Sent manually'}
            </p></div>
            <div className="bs-room-tile-footer">
              {bot.phase === 'live' && <RoomElapsed bot={bot} />}
              <span>Open room <ArrowRight size={16} aria-hidden="true" /></span>
            </div>
          </Link></li>
        })}
      </ul>}
    </section>
    <section className="bs-room-next" aria-label="Notifications">
      <Section title="Notifications" />
      <PushSetting />
    </section>
    {canManage && <section className="bs-room-next" aria-label="Next reservation">
      <Section title="Next reservation" aside={<Link to="/bot/schedule" className="bs-key sm">All bookings</Link>} />
      {next ? <Link className="bs-room-reservation" to="/bot/schedule">
        <time dateTime={next.join_at}>{arrivalLabel(next.join_at)}</time>
        <strong>{runTitle({ title: next.title, platform: next.platform })}</strong>
        <Signal tone="off">Booked</Signal>
      </Link> : <p className="bs-bot-note">Upcoming bookings and calendar plans are in Scheduled bots.</p>}
    </section>}
  </div>
}
