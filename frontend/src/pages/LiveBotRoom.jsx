import React, { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useOrgSafe } from '../contexts/OrgContext'
import { botsApi } from '../services/api'
import { PLATFORM_LABEL, phaseSignal, runTitle, elapsedMs, formatElapsed } from '../services/botView'
import { Drawer, Key, Section, Signal, TitleRule } from '../components/bench'
import BotLive from '../components/bot/BotLive'
import useBotRoomData from '../components/bot/useBotRoomData'
import { arrivalLabel } from '../components/bot/Booking'

const stamp = value => value ? new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : null

export default function LiveBotRoom() {
  const { sessionId } = useParams()
  const orgId = useOrgSafe()?.org?.id
  return orgId ? <Room key={orgId + ':' + sessionId} sessionId={sessionId} orgId={orgId} /> : <p>Select a workspace to open a bot room.</p>
}

function Room({ sessionId, orgId }) {
  const [version, refresh] = useState(0)
  const load = useCallback(() => botsApi.room(sessionId, orgId), [sessionId, orgId, version])
  const { data, error } = useBotRoomData(load)
  const [confirm, setConfirm] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState('')
  useEffect(() => { window.scrollTo(0, 0) }, [])

  const stop = async () => {
    setStopError('')
    setStopping(true)
    try {
      await botsApi.stop(sessionId, 'manual_stop_from_live_room')
      setConfirm(false)
      refresh(n => n + 1)
    } catch {
      setStopError('Could not stop this bot. Verify its status before trying again.')
    } finally { setStopping(false) }
  }

  if (!data?.session) return <div className="bs-room-page">
    <TitleRule title="Live room" actions={<Link to="/bot" className="bs-key">Live rooms</Link>} />
    <p className="bs-bot-note" role="status">{error || 'Opening bot room…'}</p>
  </div>

  const { session: bot, profile, botName, canControl } = data
  const title = runTitle(bot)
  const phase = bot.phase === 'live'
    ? { tone: 'live', word: bot.recording === true ? 'Recording' : bot.recording === false ? 'In call · Not recording' : 'In call' }
    : phaseSignal(bot.phase, Boolean(bot.lobbySince))
  const details = <RoomDetails data={data} />
  return <div className="bs-room-page">
    {!canControl || ['live', 'joining', 'scheduled'].includes(bot.phase)
      ? <Link id="bot-room-top" className="bs-room-back" to="/bot">← Live rooms</Link>
      : <Link id="bot-room-top" className="bs-room-back" to="/bot/send">← Last runs</Link>}
    <TitleRule title={title} meta={PLATFORM_LABEL[bot.platform]}
      actions={<div className="bs-room-key-row"><Signal tone={phase.tone}>{phase.word}</Signal>
        {bot.phase === 'live' && <RoomClock bot={bot} />}</div>} />
    {error && <p className="bs-bot-note" role="status">{error}</p>}
    {bot.failure && <p className="bs-bot-note" role="status">{bot.failure}</p>}
    {bot.phase === 'joining' && bot.lobbySince && <p className="bs-bot-note" role="status">
      Waiting since {stamp(bot.lobbySince)}. Ask the host to admit {botName}.
    </p>}
    {bot.phase === 'scheduled' && bot.joinAt && <p className="bs-bot-note">Scheduled for {arrivalLabel(bot.joinAt)}.</p>}
    {bot.meetingReady && <p><Link className="bs-key sm" to={`/meetings/${bot.meetingId}`}>Open meeting</Link></p>}
    <details className="bs-room-mobile-profile">
      <summary>Bot profile and activity · {profile?.name || 'General'}</summary>
      {details}
    </details>
    <div className="bs-room-layout">
      <div className="bs-room-content">
        <BotLive view={bot} room canControl={canControl} onStop={() => { setStopError(''); setConfirm(true) }} stopping={stopping} />
      </div>
      <aside className="bs-room-context">{details}</aside>
    </div>
    <Drawer open={confirm} onClose={() => setConfirm(false)} label="Stop bot" dismissible={!stopping}
      footer={<div className="bs-room-key-row"><Key disabled={stopping} onClick={() => setConfirm(false)}>Keep bot in call</Key>
        <Key disabled={stopping} variant="danger" onClick={stop}>{stopping ? 'Stopping…' : 'Confirm stop'}</Key></div>}>
      <p>Stop the bot for {title}? It will leave this meeting. Any recording it captured will be processed for the meeting.</p>
      {stopError && <p role="alert">{stopError}</p>}
    </Drawer>
  </div>
}

function RoomClock({ bot }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <time className="bs-room-clock" aria-label="Elapsed time">{formatElapsed(elapsedMs(bot, now))}</time>
}

function RoomDetails({ data }) {
  const { session: bot, profile, botName, sentAt } = data
  const admitted = bot.inCallAt || (bot.phase === 'live' ? bot.startedAt : null)
  return <>
    <section className="bs-room-profile" aria-label="Bot profile">
      <p className="bs-lbl">Bot profile</p>
      <h2 className="bs-h3">{profile?.name || 'General'}</h2>
      {!!profile?.focusAreas?.length && <p className="bs-bot-note">{profile.focusAreas.join(' · ')}</p>}
      <dl>
        <div><dt>Bot name</dt><dd>{botName}</dd></div>
        <div><dt>Platform</dt><dd>{PLATFORM_LABEL[bot.platform]}</dd></div>
        <div><dt>Assignment</dt><dd>{bot.autoJoin ? 'Calendar bot' : 'Sent manually'}</dd></div>
        {admitted && <div><dt>Joined</dt><dd><time dateTime={admitted}>{stamp(admitted)}</time></dd></div>}
        {bot.captionsOn != null && <div><dt>Live captions</dt><dd>{bot.captionsOn ? 'Enabled' : 'Unavailable'}</dd></div>}
      </dl>
    </section>
    <section className="bs-room-activity" aria-label="Bot activity">
      <Section title="Activity" />
      <ol>
        {sentAt && <li><time dateTime={sentAt}>{stamp(sentAt)}</time><span>Sent to meeting</span></li>}
        {bot.lobbySince && <li><time dateTime={bot.lobbySince}>{stamp(bot.lobbySince)}</time><span>Reached waiting room</span></li>}
        {admitted && <li><time dateTime={admitted}>{stamp(admitted)}</time><span>Joined the meeting</span></li>}
        {bot.recordingSince && <li><time dateTime={bot.recordingSince}>{stamp(bot.recordingSince)}</time><span>Recording started</span></li>}
        {bot.heard?.lastAt && <li><time dateTime={bot.heard.lastAt}>{stamp(bot.heard.lastAt)}</time><span>Last speech heard</span></li>}
        {(bot.marks || []).map(mark => <li key={mark.id}>
          <time>{mark.atMs != null ? formatElapsed(mark.atMs) : '—'}</time><span>{mark.note || 'Moment marked'}</span></li>)}
        {bot.endedAt && <li><time dateTime={bot.endedAt}>{stamp(bot.endedAt)}</time><span>Bot left the meeting</span></li>}
      </ol>
    </section>
  </>
}
