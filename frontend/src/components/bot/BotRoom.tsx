import React, { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { Cell, Drawer, Grid, Key, Led, Section } from '../bench'
import { botsApi } from '../../services/api'
import { formatElapsed, isActive, runTitle, soFar, type BotSessionView, type SoFarStep } from '../../services/botView'
import BotLive from './BotLive'
import useBotRoomData from './useBotRoomData'

/**
 * One bot on the Bot page: the live display with its keys and captions, and
 * what it has done so far beside it. A bot that has left stays readable here
 * (its transcript and the times), for anyone who had the page open.
 */

interface RoomData {
  session: BotSessionView
  profile: { name: string } | null
  sentAt: string | null
  canControl: boolean
}

const clock = (iso: string): string => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const TONE: Record<SoFarStep['state'], 'mint' | 'brand' | 'off'> = { done: 'mint', now: 'brand', next: 'off' }

function SoFar({ data }: { data: RoomData }): React.ReactElement {
  const { session: bot, profile, sentAt } = data
  const live = bot.phase === 'live'
  return (
    <section aria-label="So far">
      <Section title="So far" level={3} />
      <ol className="bs-sofar">
        {soFar(bot, sentAt).map((s) => (
          <li key={s.key} data-state={s.state} aria-current={s.state === 'now' ? 'step' : undefined}>
            <Led tone={s.state === 'now' && live ? 'live' : TONE[s.state]} />
            <span>{s.label}</span>
            {s.at ? <time dateTime={s.at}>{clock(s.at)}</time> : <span className="sr-only">Not yet</span>}
          </li>
        ))}
        {bot.marks.map((m) => (
          <li key={m.id} data-state="done">
            <Led tone="mint" />
            <span>{m.note || 'Moment marked'}</span>
            <span className="bs-mono">{m.atMs != null ? formatElapsed(m.atMs) : '—'}</span>
          </li>
        ))}
      </ol>
      <dl className="bs-sofar-facts">
        <div><dt>Meeting profile</dt><dd>{profile?.name || 'General'}</dd></div>
      </dl>
    </section>
  )
}

export default function BotRoom({ sessionId, orgId, host }: { sessionId: string; orgId: string; host: string | null }): React.ReactElement {
  const [version, setVersion] = useState(0)
  // `version` asks again at once after a stop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => botsApi.room(sessionId, orgId), [sessionId, orgId, version])
  const { data: raw, error } = useBotRoomData(load)
  const data = raw as RoomData | null
  const [confirm, setConfirm] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [stopError, setStopError] = useState('')

  if (!data?.session) return <p className="bs-bot-note" role="status">{error || 'Opening the bot…'}</p>

  const bot = data.session
  const title = runTitle(bot)
  const out = isActive(bot.phase) || bot.phase === 'scheduled'
  const stop = async (): Promise<void> => {
    setStopping(true)
    setStopError('')
    try {
      await botsApi.stop(sessionId, bot.phase === 'scheduled' ? 'manual_booking_cancelled' : 'manual_stop_from_bot_page')
      setConfirm(false)
      setVersion((n) => n + 1)
    } catch {
      setStopError('The bot could not be stopped. Try again, or remove it from the call yourself.')
    } finally {
      setStopping(false)
    }
  }

  return (
    <>
      <Grid>
        <Cell span={8}>
          {error && <p className="bs-bot-note" role="status">{error}</p>}
          {!out && (
            <div className="bs-bot-left" role="status">
              <p className="bs-h3">{bot.failure || (bot.phase === 'processing' ? 'The bot left. Its minutes are being written.' : bot.meetingReady ? 'The bot left. The minutes are ready.' : 'The bot left.')}</p>
              <Link className="bs-key" to={`/meetings/${bot.meetingId}`}>Open the meeting</Link>
            </div>
          )}
          <BotLive view={bot} room host={host} canControl={data.canControl} stopping={stopping} onStop={() => { setStopError(''); setConfirm(true) }} />
        </Cell>
        <Cell span={4} rule><SoFar data={data} /></Cell>
      </Grid>
      <Drawer
        open={confirm}
        onClose={() => setConfirm(false)}
        label="Stop bot"
        dismissible={!stopping}
        footer={<>
          <Key disabled={stopping} onClick={() => setConfirm(false)}>Keep it</Key>
          <Key disabled={stopping} variant="danger" onClick={() => { void stop() }}>{stopping ? 'Stopping…' : 'Confirm stop'}</Key>
        </>}
      >
        <p>{bot.phase === 'live'
          ? `Stop the bot in ${title}? It leaves the call. What it recorded so far still becomes minutes.`
          : `Stop the bot for ${title}? It will not join, so nothing is recorded.`}</p>
        {stopError && <p role="alert">{stopError}</p>}
      </Drawer>
    </>
  )
}
