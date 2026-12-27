import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Drawer, Key, Section, Signal } from '../components/bench'
import { useBotCaptions } from '../components/bot/BotLive'
import { BotLiveDisplay } from '../components/bot/BotDisplays'
import { CONSENT, launchError } from '../components/bot/SendBotForm'
import { Logo } from '../components/Logo'
import { SkeletonRows } from '../components/PageSkeleton'
import { useAuth } from '../contexts/AuthContext'
import { useOrg } from '../contexts/OrgContext'
import { botsApi, meetPanelApi, settingsApi } from '../services/api'
import { formatElapsed, isActive, type BotSessionView } from '../services/botView'
import { CONNECT_PATH, currentCall, meetingUrl, onConnected, PanelError, type PanelProblem } from '../services/meetPanel'
import { supabase } from '../services/supabaseClient'
import '../styles/meet-panel.css'

const POLL_MS = 5_000
const DECISIONS_SHOWN = 4

interface OpenItem { id: string; text: string; owner: string | null; dueDate: string | null; overdue: boolean; meetingId: string }
interface CallContext {
  event: { title: string; host: string | null } | null
  last: { id: string; title: string; date: string; decisions: string[] } | null
  open: OpenItem[]
  openCount: number
}

const PROBLEM: Record<PanelProblem, { head: string; body: string }> = {
  not_in_meet: { head: 'Open this in a Google Meet call', body: 'Join a call, open Meeting tools and pick Entomate.' },
  no_project: { head: 'Setup is not finished', body: 'The panel’s address in Google Cloud has to end with ?project= and your project number.' },
  meet_failed: { head: 'Meet did not answer', body: 'Close the panel and open it again. If you are in the waiting screen, join the call first.' },
}

const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
// A due date has no time: read it as that day here, not as midnight UTC.
const dueDay = (date: string): string => day(`${date.slice(0, 10)}T00:00:00`)

function PanelLink({ to, children }: { to: string; children: React.ReactNode }): React.ReactElement {
  return <a className="mp-link" href={to} target="_blank" rel="noopener noreferrer">{children}</a>
}

/** Signs the panel in through a small window (services/meetPanel.ts). */
function SignInStep(): React.ReactElement {
  const [state, setState] = useState<'idle' | 'waiting' | 'signing' | 'blocked' | 'failed'>('idle')
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  const start = (): void => {
    stop.current?.()
    const popup = window.open(CONNECT_PATH, 'entomate-meet-connect', 'popup,width=480,height=680')
    if (!popup) { setState('blocked'); return }
    setState('waiting')
    stop.current = onConnected(popup, (tokenHash) => {
      stop.current?.()
      setState('signing')
      supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'magiclink' })
        .then(({ error }) => { if (error) setState('failed') })
        .catch(() => setState('failed'))
    })
  }

  return (
    <section className="mp-step">
      <h1 className="bs-h2">Sign in to Entomate</h1>
      <p className="bs-para">See what was decided last time, and send the bot without leaving the call.</p>
      <Key variant="primary" disabled={state === 'signing'} onClick={start}>{state === 'signing' ? 'Signing in…' : 'Sign in'}</Key>
      {state === 'waiting' && <p className="bs-sub" role="status">Finish in the window that opened. If it closed, press Sign in again.</p>}
      {state === 'blocked' && <p className="bs-bot-err" role="alert">Your browser blocked the sign-in window. Allow pop-ups for meet.google.com and try again.</p>}
      {state === 'failed' && <p className="bs-bot-err" role="alert">That sign-in did not go through. Press Sign in to try again.</p>}
    </section>
  )
}

/** Confirm consent and send the bot to this call. */
function SendStep({ code, orgId, title, again, onSent }: { code: string; orgId: string; title: string | null; again: boolean; onSent: () => void }): React.ReactElement {
  const [consent, setConsent] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [copy, setCopy] = useState<{ label: string; why: string }>(CONSENT.permissive)

  useEffect(() => {
    let active = true
    ;(settingsApi.getWorkspace(orgId) as Promise<{ settings?: { data_controls_json?: { consent_jurisdiction?: string } } }>)
      .then((res) => {
        const rule = res?.settings?.data_controls_json?.consent_jurisdiction
        const found = Object.entries(CONSENT).find(([key]) => key === rule)?.[1]
        if (active && found) setCopy(found)
      })
      .catch(() => { /* the default wording still asks for consent */ })
    return () => { active = false }
  }, [orgId])

  const send = async (): Promise<void> => {
    setSending(true)
    setError('')
    try {
      await botsApi.launch({
        workspaceId: orgId, meetingId: crypto.randomUUID(), meetingUrl: meetingUrl(code), platform: 'meet',
        consentAcknowledged: true, ...(title ? { title } : {}),
      })
      onSent()
    } catch (err) {
      setError(launchError(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="mp-send">
      <label className="bs-aj-consent">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>{copy.label}</span>
      </label>
      <details className="bs-bot-why"><summary>Why</summary><p className="bs-bot-hint">{copy.why}</p></details>
      {error && <p className="bs-bot-err" role="alert">{error}</p>}
      <Key variant="primary" disabled={!consent || sending} onClick={() => { void send() }}>
        {sending ? 'Sending…' : again ? 'Send another bot' : 'Send the bot'}
      </Key>
    </div>
  )
}

/** The bot in this call: its clock, captions and keys. */
function BotOut({ view, host, canControl, onChanged }: { view: BotSessionView; host: string | null; canControl: boolean; onChanged: () => void }): React.ReactElement {
  const live = view.phase === 'live'
  const [captions, setCaptions] = useBotCaptions(view.sessionId, live)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState(false)
  const paused = captions.paused || view.recording === false

  const run = async (work: () => Promise<string>, failed: string): Promise<void> => {
    setBusy(true)
    setNote('')
    try { setNote(await work()) } catch { setNote(failed) } finally { setBusy(false) }
  }
  const mark = (): Promise<void> => run(async () => {
    const res = await (botsApi.mark(view.sessionId, undefined) as unknown as Promise<{ mark?: { atMs?: number | null } }>)
    return res.mark?.atMs != null ? `Marked ${formatElapsed(res.mark.atMs)}.` : 'Marked.'
  }, 'Could not mark. Try again.')
  const togglePause = (): Promise<void> => run(async () => {
    await (paused ? botsApi.resume(view.sessionId) : botsApi.pause(view.sessionId))
    setCaptions((s: typeof captions) => ({ ...s, paused: !paused, pausedByYou: !paused }))
    return paused ? 'Recording again.' : 'Paused. Nothing is recorded until you resume.'
  }, paused ? 'Could not resume. Try again.' : 'Could not pause. Try again.')
  const stopBot = (): Promise<void> => run(async () => {
    await botsApi.stop(view.sessionId, 'manual_stop_from_meet_panel')
    setConfirm(false)
    onChanged()
    return 'The bot is leaving.'
  }, 'The bot could not be stopped. Try again, or remove it from the call yourself.')

  return (
    <>
      <BotLiveDisplay
        view={view}
        host={host}
        canControl={canControl}
        onStop={() => { setNote(''); setConfirm(true) }}
        stopping={busy && confirm}
        captions={captions}
        paused={paused}
        compact
        keys={<>
          <Key size="sm" onDisplay onClick={() => { void mark() }} disabled={busy || paused}>Mark</Key>
          <Key size="sm" onDisplay onClick={() => { void togglePause() }} disabled={busy}>{paused ? 'Resume' : 'Pause'}</Key>
        </>}
        footer={note && !confirm ? <p className="bs-bot-disp-note" role="status">{note}</p> : null}
      />
      <Drawer
        open={confirm}
        onClose={() => setConfirm(false)}
        label="Stop bot"
        dismissible={!busy}
        footer={<>
          <Key disabled={busy} onClick={() => setConfirm(false)}>Keep it</Key>
          <Key disabled={busy} variant="danger" onClick={() => { void stopBot() }}>{busy ? 'Stopping…' : 'Stop the bot'}</Key>
        </>}
      >
        <p>{live ? 'It leaves the call. What it recorded so far still becomes minutes.' : 'It will not join, so nothing is recorded.'}</p>
        {note && <p role="alert">{note}</p>}
      </Drawer>
    </>
  )
}

function LastTime({ context }: { context: CallContext }): React.ReactElement {
  const { last, open, openCount } = context
  const more = openCount - open.length
  if (!last && open.length === 0) {
    return <p className="bs-sub">Nothing from earlier yet. After this call, its decisions and tasks show here next time.</p>
  }
  return (
    <>
      {last && (
        <section aria-label="Last time">
          <Section title="Last time" level={3} aside={day(last.date)} />
          <p className="mp-from"><PanelLink to={`/meetings/${last.id}`}>{last.title}</PanelLink></p>
          {last.decisions.length === 0 ? <p className="bs-sub">No decisions were recorded.</p> : (
            <ul className="bs-rows">
              {last.decisions.slice(0, DECISIONS_SHOWN).map((d, i) => (
                <li className="bs-row bs-row-dec" key={i}><span className="bs-row-dash" aria-hidden="true">—</span><span className="bs-row-text">{d}</span></li>
              ))}
            </ul>
          )}
          {last.decisions.length > DECISIONS_SHOWN && <p className="bs-sub"><PanelLink to={`/meetings/${last.id}`}>All {last.decisions.length} decisions</PanelLink></p>}
        </section>
      )}
      <section aria-label="Still open">
        <Section title="Still open" level={3} aside={openCount || undefined} />
        {open.length === 0 ? <p className="bs-sub">Nothing is open.</p> : (
          <ul className="bs-rows">
            {open.map((item) => (
              <li className="mp-task" key={item.id}>
                <PanelLink to={`/meetings/${item.meetingId}`}>{item.text}</PanelLink>
                <span className="mp-task-meta">
                  <span>{item.owner || 'No owner'}</span>
                  {item.dueDate && (item.overdue ? <Signal tone="brand">Overdue · {dueDay(item.dueDate)}</Signal> : <span>Due {dueDay(item.dueDate)}</span>)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {more > 0 && <p className="bs-sub">And {more} more in <PanelLink to="/tasks">Tasks</PanelLink>.</p>}
      </section>
    </>
  )
}

function CallPanel({ code, orgId, canControl }: { code: string; orgId: string; canControl: boolean }): React.ReactElement {
  const [context, setContext] = useState<CallContext | null>(null)
  const [contextFailed, setContextFailed] = useState(false)
  // undefined: not known yet. null: no bot for this call.
  const [bot, setBot] = useState<BotSessionView | null | undefined>(undefined)
  const [botFailed, setBotFailed] = useState(false)
  const [asked, setAsked] = useState(0)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    let active = true
    setContextFailed(false)
    ;(meetPanelApi.context(orgId, code) as Promise<{ data: CallContext }>).then(
      ({ data }) => { if (active) setContext(data) },
      () => { if (active) setContextFailed(true) },
    )
    return () => { active = false }
  }, [orgId, code, tries])

  useEffect(() => {
    let active = true
    let timer: number | undefined
    const check = async (): Promise<void> => {
      try {
        const { data } = await (meetPanelApi.bot(orgId, code) as Promise<{ data: BotSessionView | null }>)
        if (!active) return
        setBot(data)
        setBotFailed(false)
      } catch {
        if (active) setBotFailed(true)
      }
      if (active) timer = window.setTimeout(() => { void check() }, POLL_MS)
    }
    void check()
    return () => { active = false; window.clearTimeout(timer) }
  }, [orgId, code, asked])

  const recheck = useCallback(() => setAsked((n) => n + 1), [])
  const out = bot ? isActive(bot.phase) || bot.phase === 'scheduled' : false

  return (
    <>
      <h1 className="bs-h2 mp-title">{context?.event?.title || bot?.title || 'This call'}</h1>

      <section aria-label="The bot" className="mp-bot">
        {bot === undefined && !botFailed && <SkeletonRows label="Checking for a bot" shape="text" count={2} />}
        {botFailed && <p className="bs-sub" role="status">Entomate cannot reach the bot’s status right now. Still trying.</p>}
        {bot && out && <BotOut key={bot.sessionId} view={bot} host={context?.event?.host ?? null} canControl={canControl} onChanged={recheck} />}
        {bot && !out && (
          <div className="mp-left" role="status">
            <p>{bot.failure || (bot.phase === 'ready' ? 'The minutes are ready.' : bot.phase === 'processing' ? 'The bot left. Its minutes are being written.' : bot.minutesOutcome === 'nothing_heard' ? 'The bot left. Nobody spoke, so there are no minutes.' : 'The bot was stopped.')}</p>
            {bot.meetingReady && <PanelLink to={`/meetings/${bot.meetingId}`}>Open the minutes</PanelLink>}
          </div>
        )}
        {bot !== undefined && !out && (canControl
          ? <SendStep code={code} orgId={orgId} title={context?.event?.title ?? null} again={Boolean(bot)} onSent={recheck} />
          : <p className="bs-sub">Ask an owner or admin of your workspace to send the bot.</p>)}
      </section>

      {context ? <LastTime context={context} />
        : contextFailed ? <div className="mp-left" role="alert"><p>Earlier meetings could not be loaded.</p><Key size="sm" onClick={() => setTries((n) => n + 1)}>Try again</Key></div>
          : <SkeletonRows label="Looking up earlier meetings" shape="text" count={4} />}
    </>
  )
}

/** /meet-panel: what Google Meet shows in its side panel. */
export default function MeetPanel(): React.ReactElement {
  const { user, loading } = useAuth() as { user: { id: string; email?: string } | null; loading: boolean }
  const { org, myRole, loading: orgLoading, resolvedUserId } = useOrg() as {
    org: { id: string; name: string } | null; myRole: string | null; loading: boolean; resolvedUserId: string | null
  }
  const [code, setCode] = useState<string | null>(null)
  const [problem, setProblem] = useState<PanelProblem | null>(null)

  useEffect(() => {
    let active = true
    currentCall().then(
      (found) => { if (active) setCode(found) },
      (err: unknown) => { if (active) setProblem(err instanceof PanelError ? err.problem : 'meet_failed') },
    )
    return () => { active = false }
  }, [])

  const waiting = loading || (user && (orgLoading || resolvedUserId !== user.id))
  let body: React.ReactNode
  if (problem) {
    body = <section className="mp-step"><h1 className="bs-h2">{PROBLEM[problem].head}</h1><p className="bs-para">{PROBLEM[problem].body}</p></section>
  } else if (!code || waiting) {
    body = <SkeletonRows label="Opening the panel" shape="text" count={4} />
  } else if (!user) {
    body = <SignInStep />
  } else if (!org) {
    body = <section className="mp-step"><h1 className="bs-h2">No workspace yet</h1><p className="bs-para"><PanelLink to="/dashboard">Open Entomate</PanelLink> to set one up, then reopen this panel.</p></section>
  } else {
    body = <CallPanel key={`${org.id}:${code}`} code={code} orgId={org.id} canControl={myRole === 'owner' || myRole === 'admin'} />
  }

  return (
    <div className="bs-tokens bs-skin mp">
      <header className="mp-head"><Logo size="sm" withText /></header>
      <main className="mp-main">{body}</main>
      {user && (
        <footer className="mp-foot">
          <span>{[org?.name, user.email].filter(Boolean).join(' · ')}</span>
          {/* Only this panel: the person stays signed in to Entomate everywhere else. */}
          <button type="button" className="mp-link" onClick={() => { void supabase.auth.signOut({ scope: 'local' }) }}>Sign out of this panel</button>
        </footer>
      )}
    </div>
  )
}
