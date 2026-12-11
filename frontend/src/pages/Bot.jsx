/**
 * Bot (Tools › Bot) — send the meeting bot and watch it while it's in the
 * call. Desktop direction B from the bot Slate pass: the live display beside
 * readouts, the send form when nothing is running, last runs in the context
 * column. A completed run can be opened from Last runs. On phone, sending
 * a bot opens its live meeting page directly.
 *
 * Replaces the old Bot Launcher (session ids, Recall ids, curl and webhook
 * copy are gone; the bot's name is the workspace default).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { SkeletonRows } from '../components/PageSkeleton'
import BotReceipt, { ArchiveAction } from '../components/bot/BotReceipt'
import useArchiveSelection from '../components/bot/useArchiveSelection'
import { Link, useNavigate } from 'react-router-dom'
import { useOrgSafe } from '../contexts/OrgContext'
import { botsApi } from '../services/api'
import {
  TitleRule, Section, Key, Signal, Grid, Cell, Readout, useMediaQuery, PHONE_QUERY,
} from '../components/bench'
import SendBotForm from '../components/bot/SendBotForm'
import BotNameSetting from '../components/bot/BotNameSetting'
import PushSetting from '../components/bot/PushSetting'
import BotTrackRecord from '../components/bot/BotTrackRecord'
import BotLive from '../components/bot/BotLive'
import BotNavigation from '../components/bot/BotNavigation'
import {
  BOT_LAUNCHED_EVENT, isActive, isDebriefDelayed, phaseSignal, runSignal, runTitle,
} from '../services/botView'

const ADMIN_ROLES = ['owner', 'admin']

const when = (iso) => {
  if (!iso) return ''
  const d = new Date(iso)
  const today = new Date().toDateString() === d.toDateString()
  return today
    ? d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
    : d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })
}

export default function Bot() {
  const navigate = useNavigate()
  const isPhone = useMediaQuery(PHONE_QUERY)
  const orgCtx = useOrgSafe()
  const orgId = orgCtx?.org?.id
  const canSend = ADMIN_ROLES.includes(orgCtx?.myRole)

  const [sessions, setSessions] = useState(null)
  const [error, setError] = useState(null)
  const [stopping, setStopping] = useState(false)
  const [receiptFor, setReceiptFor] = useState(null)
  const [stopError, setStopError] = useState(null)

  const load = useCallback(async () => {
    if (!orgId || !canSend) return
    try {
      const res = await botsApi.recent(orgId, 8, true)
      setSessions(Array.isArray(res?.sessions) ? res.sessions : [])
      setError(null)
    } catch {
      setError('Bot runs could not be loaded. Check your connection.')
      setSessions((s) => s || [])
    }
  }, [orgId, canSend])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const onLaunch = () => load()
    window.addEventListener(BOT_LAUNCHED_EVENT, onLaunch)
    return () => window.removeEventListener(BOT_LAUNCHED_EVENT, onLaunch)
  }, [load])

  const live = useMemo(() => (sessions || []).find((s) => isActive(s.phase) || (s.phase === 'scheduled' && Date.parse(s.joinAt) - Date.now() < 10 * 60 * 1000)) || null, [sessions])
  const hasActive = Boolean(live) || (sessions || []).some((run) => run.phase === 'processing' && !isDebriefDelayed(run))
  useEffect(() => {
    if (!hasActive) return undefined
    const t = window.setInterval(load, 4000)
    return () => window.clearInterval(t)
  }, [hasActive, load])

  const onLaunched = ({ sessionId, meetingId, scheduled }) => {
    if (sessionId && !scheduled) navigate(`/bot/live/${sessionId}`)
    else if (isPhone || scheduled || live) navigate(`/meetings/${meetingId}`)
    else load()
  }

  const stop = async () => {
    if (!live) return
    setStopping(true)
    setStopError(null)
    try {
      await botsApi.stop(live.sessionId, 'manual_stop_from_bot_page')
      await load()
    } catch {
      setStopError('The bot could not be stopped. Try again, or remove it from the call.')
    } finally {
      setStopping(false)
    }
  }

  const sig = live ? phaseSignal(live.phase, Boolean(live.lobbySince)) : null
  const meta = (
    <>
      <b>Tools</b> / Bot · {live ? sig.word.toLowerCase() : 'ready'}
    </>
  )
  const actions = canSend && (
    <Key onClick={() => navigate('/settings', { state: { section: 'auto-join' } })}>Auto-join</Key>
  )
  const past = (sessions || []).filter((s) => s.sessionId !== live?.sessionId)
  const hideArchived = ids => {
    setReceiptFor(null)
    setSessions(rows => rows?.filter(s => !ids.includes(s.sessionId)))
    load()
  }
  const archived = run => hideArchived([run.sessionId])
  const selection = useArchiveSelection(orgId, past, hideArchived)

  return (
    <div className="bs-bot">
      <TitleRule title="Bot" meta={meta} actions={actions} />
      <BotNavigation canManage={canSend} />
      {!canSend ? (
        <div className="bs-cell">
          <p className="bs-h3">Only owners and admins can send the bot.</p>
          <p className="bs-bot-note">Bot meetings still show up in <Link to="/meetings">Meetings</Link> for everyone in the workspace.</p>
        </div>
      ) : (
        <Grid>
          <Cell span={8}>
            {live && (
              <>
                <BotLive view={live} canControl onStop={stop} stopping={stopping} />
                {stopError && <p className="bs-bot-note bs-bot-err" role="alert">{stopError}</p>}
                <p className="bs-bot-note bs-bot-after">
                  When the minutes are ready, open them from Last runs.{' '}
                  <Link to={`/meetings/${live.meetingId}`}>Open the meeting now</Link>
                  {isActive(live.phase) && <> · <Link to={`/bot/live/${live.sessionId}`}>Open live room</Link></>}
                </p>
              </>
            )}
            <Section title="Send or schedule bot" level={3} />
            <SendBotForm onLaunched={onLaunched} />
            <BotNameSetting orgId={orgId} />
            <PushSetting />
          </Cell>
          <Cell span={4} rule>
            {live ? (
              <>
                <Readout label="Status" value={<Signal tone={sig.tone}>{sig.word}</Signal>} context={live.autoJoin ? 'Sent by your calendar' : 'Sent by hand'} />
                <Readout label="In the call since" value={live.inCallAt && live.phase === 'live' ? when(live.inCallAt) : '—'} context={live.startedAt ? `Sent ${when(live.startedAt)}` : undefined} />
                {live.timeline?.length > 0 && (
                  <ol className="bs-bot-timeline" aria-label="What the bot has done">
                    {live.timeline.map((t) => (
                      <li key={`${t.key}-${t.at}`}><span className="bs-lbl">{new Date(t.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span> {t.label}</li>
                    ))}
                  </ol>
                )}
              </>
            ) : null}
            <BotTrackRecord orgId={orgId} refreshKey={past.length} />
            <Section title="Last runs" level={3} />
            {selection.controls}
            {error && <p className="bs-bot-note bs-bot-err">{error}</p>}
            {sessions == null ? (
              <SkeletonRows label="Loading bot runs" shape="calendar" count={3} />
            ) : past.length === 0 ? (
              <p className="bs-bot-note">No bot runs yet. Send one, or switch on Auto-join for your calendar.</p>
            ) : (
              <ul className="bs-bot-runs">
                {past.map((s) => {
                  const ps = runSignal(s)
                  const outcome = s.minutesOutcome ? ps.word
                    : s.status === 'timeout' ? 'Timed out' : s.status === 'stopped' ? 'Stopped'
                    : s.status === 'completed' && s.phase === 'stopped' ? 'Completed · No minutes'
                    : isDebriefDelayed(s) ? 'Minutes delayed' : ps.word
                  return (
                    <li key={s.sessionId}>
                      <span className="bs-bot-run-when">{selection.checkbox(s)}{when(s.endedAt || s.joinAt || s.startedAt)}</span>
                      <span className="bs-bot-run-main">
                        {/* Every run opens its meeting page: the minutes, the live view, or why there are none. */}
                        <Link to={`/meetings/${s.meetingId}`}>{runTitle(s)}</Link>
                        <Signal tone={ps.tone}>{outcome}</Signal>
                        {s.phase === 'failed' && s.failure && <span className="bs-bot-run-why">{s.failure}</span>}
                        {s.phase !== 'scheduled' && <>
                          <Link to={`/bot/live/${s.sessionId}`}>Open room</Link>
                          <button type="button" className="bs-bot-run-receipt" onClick={() => setReceiptFor(s.sessionId)}>
                            {s.phase === 'failed' || s.phase === 'stopped' ? 'What happened? See the receipt' : 'Receipt'}
                          </button>
                        </>}
                        <ArchiveAction run={s} onChanged={archived} disabled={selection.busy} />
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </Cell>
        </Grid>
      )}
      <BotReceipt sessionId={receiptFor} onClose={() => setReceiptFor(null)}
        run={past.find(s => s.sessionId === receiptFor)} onChanged={archived} />
    </div>
  )
}
