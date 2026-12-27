/**
 * The bot in a call, with its controls: live captions, Mark (M), Pause /
 * Resume, Pop out and Stop. Used on the Bot page and the meeting page's live
 * view. The pop-out is the same React tree rendered into a small always-on-
 * top window (Document Picture-in-Picture in Chrome and Edge, a plain popup
 * elsewhere), so it shares this component's state and polling.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useOutletContext } from 'react-router-dom'
import { botsApi } from '../../services/api'
import { Key, Led, Section, useMediaQuery, PHONE_QUERY } from '../bench'
import { BotLiveDisplay, CaptionList } from './BotDisplays'
import BotRoomCaptions from './BotRoomCaptions'
import { admitHelp, botNameOf, formatElapsed, isActive, runTitle } from '../../services/botView'

const POLL_MS = 2000

const EMPTY_CAPTIONS = {
  lines: [], seq: 0, paused: false, pausedByYou: false, lastLineAt: null, watchingSince: null,
  captionsOn: null, heard: null, rejectedAt: null, optOutsHidden: false, optOutsNotPlaced: 0, available: false, interrupted: false, missedLines: false,
}

/**
 * Poll serially. Full-page rooms retain all captions received while open.
 * @returns {[typeof EMPTY_CAPTIONS, React.Dispatch<React.SetStateAction<typeof EMPTY_CAPTIONS>>]}
 */
export function useBotCaptions(sessionId, active, history = false) {
  const [state, setState] = useState(EMPTY_CAPTIONS)
  const cursor = useRef({ seq: 0, epoch: null })
  useEffect(() => { cursor.current = { seq: 0, epoch: null }; setState(EMPTY_CAPTIONS) }, [sessionId, history])
  useEffect(() => {
    if (!active && !history) return undefined
    let subscribed = true
    let timer
    const poll = async () => {
      try {
        const previous = cursor.current
        let res = await botsApi.captions(sessionId, previous.seq, history || undefined)
        if (!subscribed) return
        let epoch = res?.watchingSince ?? null
        const restarted = previous.epoch !== null && previous.epoch !== epoch
        if (restarted && previous.seq) {
          res = await botsApi.captions(sessionId, 0, history || undefined)
          if (!subscribed) return
          epoch = res?.watchingSince ?? null
        }
        const after = restarted ? 0 : previous.seq
        const fresh = (Array.isArray(res?.lines) ? res.lines : [])
          .filter(line => line.seq > after)
          .map(line => ({ ...line, key: `${epoch}:${line.seq}` }))
        const seq = Math.max(after, Number(res?.seq) || 0)
        cursor.current = { seq, epoch }
        setState(current => {
          const previousLines = restarted && !history ? [] : current.lines
          const lines = fresh.length ? [...previousLines, ...fresh] : previousLines
          return {
            lines: !history && lines.length > 200 ? lines.slice(-200) : lines,
            seq,
            paused: Boolean(res?.paused),
            pausedByYou: Boolean(res?.pausedByYou),
            lastLineAt: typeof res?.lastLineAt === 'string' ? res.lastLineAt : null,
            watchingSince: epoch,
            captionsOn: typeof res?.captionsOn === 'boolean' ? res.captionsOn : null,
            heard: res?.heard && typeof res.heard === 'object' ? res.heard : null,
        rejectedAt: typeof res?.rejectedAt === 'string' ? res.rejectedAt : null,
            optOutsHidden: Boolean(res?.optOutsHidden),
            optOutsNotPlaced: Number(res?.optOutsNotPlaced) || 0,
            available: current.available || seq > 0,
            interrupted: false,
            missedLines: current.missedLines || Boolean(restarted && previous.seq) ||
              (fresh.length > 0 && fresh[0].seq > after + 1),
          }
        })
      } catch {
        if (subscribed) setState(current => ({ ...current, interrupted: true }))
      } finally {
        if (subscribed && active) timer = window.setTimeout(poll, POLL_MS)
      }
    }
    void poll()
    return () => { subscribed = false; window.clearTimeout(timer) }
  }, [sessionId, active, history])
  return [state, setState]
}

export const canPip = () => typeof window !== 'undefined' && 'documentPictureInPicture' in window

/** Copy the app's styles and theme into the pop-out window's document. */
export function dressWindow(win, title = 'Entomate · bot') {
  const doc = win.document
  doc.title = title
  // Picture-in-Picture has its own about:blank document. Resolve the app's
  // root-relative styles and font URLs against the opener before copying them.
  const base = doc.createElement('base')
  base.href = document.baseURI
  doc.head.appendChild(base)
  const html = doc.documentElement
  const appHtml = document.documentElement
  Object.assign(html.dataset, appHtml.dataset)
  html.lang = appHtml.lang
  html.className = appHtml.classList.contains('dark') ? 'dark' : ''
  html.style.colorScheme = appHtml.classList.contains('dark') ? 'dark' : 'light'
  for (const sheet of document.styleSheets) {
    if (sheet.disabled) continue
    try {
      const style = doc.createElement('style')
      style.media = sheet.media.mediaText
      style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n')
      doc.head.appendChild(style)
    } catch {
      // Cross-origin sheets can be linked, but their rules cannot be read.
      if (!sheet.href) continue
      const link = doc.createElement('link')
      link.rel = 'stylesheet'
      link.href = sheet.href
      link.media = sheet.media.mediaText
      doc.head.appendChild(link)
    }
  }
  doc.body.className = 'bs-bot-popbody'
  const root = doc.createElement('div')
  doc.body.appendChild(root)
  return root
}

/** The pop-out after the call: one line and a key back to the app. Plain DOM: React has let go of it. */
function showDebriefReady(win) {
  const doc = win.document
  doc.body.replaceChildren()
  const box = doc.createElement('div')
  box.className = 'bs-bot-pop bs-bot-pop-done'
  const head = doc.createElement('p')
  head.className = 'bs-lbl'
  head.textContent = 'The bot left'
  const line = doc.createElement('p')
  line.className = 'bs-h3'
  line.textContent = 'Debrief ready. It is open in Entomate.'
  const open = doc.createElement('button')
  open.type = 'button'
  open.className = 'bs-key pri'
  open.textContent = 'Open'
  open.addEventListener('click', () => { try { window.focus() } catch { /* refused */ } win.close() })
  box.append(head, line, open)
  doc.body.appendChild(box)
}

/** @param {any} props */
export default function BotLive({ view, canControl, onStop, stopping, room = false, host = null }) {
  const isPhone = useMediaQuery(PHONE_QUERY)
  const openRecorder = useOutletContext()?.openRecorder ?? null
  const live = view.phase === 'live'
  const [captions, setCaptions] = useBotCaptions(view.sessionId, live || (room && view.phase === 'joining'), room)
  const [busy, setBusy] = useState(null)
  const [note, setNote] = useState(null)
  const [pop, setPop] = useState(null) // { win, root }
  const [readBack, setReadBack] = useState(false) // room: the whole caption feed, with search

  // Not recording: paused here, or Recall reports the bot in the call without recording.
  const paused = captions.paused || view.recording === false
  const togglePause = async () => {
    setBusy('pause')
    try {
      await (paused ? botsApi.resume(view.sessionId) : botsApi.pause(view.sessionId))
      setCaptions((s) => ({ ...s, paused: !paused, pausedByYou: !paused }))
      setNote(paused ? 'Recording again' : 'Paused. Nothing is recorded until you resume.')
    } catch {
      setNote(paused ? 'Could not resume. Try again.' : 'Could not pause. Try again.')
    } finally {
      setBusy(null)
    }
  }

  const mark = useCallback(async () => {
    if (!live) return
    setBusy('mark')
    try {
      const res = await botsApi.mark(view.sessionId)
      const at = res?.mark?.atMs
      setNote(at != null ? `Marked ${formatElapsed(at)}. It shows in the debrief.` : 'Marked. It shows in the debrief.')
    } catch (err) {
      setNote(err?.response?.status === 503 ? 'Marks need a quick database update first.' : 'Could not mark. Try again.')
    } finally {
      setBusy(null)
    }
  }, [live, view.sessionId])

  // M marks the moment, in the app and in the pop-out (not while typing).
  useEffect(() => {
    if (!live || !canControl) return undefined
    const onKey = (e) => {
      const t = e.target
      if (e.key !== 'm' && e.key !== 'M') return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      e.preventDefault()
      if (!paused && !busy) mark()
    }
    const docs = [document, pop?.win?.document].filter(Boolean)
    docs.forEach((d) => d.addEventListener('keydown', onKey))
    return () => docs.forEach((d) => d.removeEventListener('keydown', onKey))
  }, [live, canControl, mark, pop, paused, busy])

  // The first words of a call: say once that the bot is hearing people (the
  // reassurance that was missing while captions were silent).
  const firstSpeaker = captions.lines.find((l) => !l.hidden && l.speaker)?.speaker || null
  const heardOnce = captions.lines.length > 0 || Boolean(captions.heard)
  useEffect(() => {
    if (!live || !heardOnce) return
    const key = `entomate.bot.heard.${view.sessionId}`
    try { if (window.sessionStorage.getItem(key)) return; window.sessionStorage.setItem(key, '1') } catch { /* private mode: show it anyway */ }
    setNote(firstSpeaker ? `The bot is hearing people. First words from ${firstSpeaker}.` : 'The bot is hearing people.')
  }, [live, heardOnce, firstSpeaker, view.sessionId])

  useEffect(() => {
    if (!note) return undefined
    const t = window.setTimeout(() => setNote(null), 6000)
    return () => window.clearTimeout(t)
  }, [note])

  const openPop = async () => {
    if (pop) { pop.win.focus(); return }
    try {
      const win = canPip()
        ? await window.documentPictureInPicture.requestWindow({ width: 380, height: 460 })
        : window.open('', 'entomate-bot', 'popup,width=380,height=500')
      if (!win) { setNote('Your browser blocked the pop-out. Allow pop-ups for Entomate.'); return }
      const root = dressWindow(win)
      win.addEventListener('pagehide', () => setPop(null), { once: true })
      setPop({ win, root })
    } catch {
      setNote('The pop-out could not open in this browser.')
    }
  }

  // When this view goes away: if the call ended, the pop-out turns into
  // "Debrief ready" (the app is moving to the debrief); otherwise it closes.
  const meetingIdRef = useRef(view.meetingId)
  meetingIdRef.current = view.meetingId
  useEffect(() => () => {
    if (!pop?.win || pop.win.closed) return
    const { win } = pop
    botsApi.forMeeting(meetingIdRef.current)
      .then((res) => {
        const phase = res?.session?.phase
        if (phase === 'processing' || phase === 'ready') showDebriefReady(win)
        else win.close()
      })
      .catch(() => win.close())
  }, [pop])

  const keys = (
    <>
      <Key size="sm" onDisplay onClick={mark} disabled={Boolean(busy) || paused} kbd="M">Mark</Key>
      <Key size="sm" onDisplay onClick={togglePause} disabled={Boolean(busy)}>{paused ? 'Resume' : 'Pause'}</Key>
      {!isPhone && <Key size="sm" onDisplay onClick={openPop} aria-pressed={Boolean(pop)}>{pop ? 'Popped out' : 'Pop out ↗'}</Key>}
    </>
  )
  const status = note && <p className="bs-bot-disp-note bs-bot-live-note" role="status">{note}</p>

  return (
    <>
      {(!room || isActive(view.phase) || view.phase === 'scheduled') && <BotLiveDisplay
        view={view}
        host={host}
        canControl={canControl}
        onStop={onStop}
        stopping={stopping}
        onRecordHere={openRecorder}
        keys={keys}
        captions={captions}
        paused={paused}
        showCaptions={!room}
        footer={status}
      />}
      {view.phase === 'joining' && view.lobbySince && <LobbyHelp view={view} host={host} />}
      {room && live && !readBack && <section className="bs-bot-words">
        <Section title="Captions" level={3} aside={captions.lines.length > 0
          ? <Key size="sm" onClick={() => setReadBack(true)}>Read back and search</Key> : undefined} />
        <CaptionList captions={captions} captionsOn={captions.captionsOn ?? view.captionsOn ?? null} paused={paused} byYou={Boolean(captions.pausedByYou)} plain />
      </section>}
      {room && live && readBack && <section className="bs-bot-words">
        <Key size="sm" onClick={() => setReadBack(false)}>Show only the latest</Key>
        <BotRoomCaptions view={view} captions={captions} paused={paused} />
      </section>}
      {room && !live && !isActive(view.phase) && view.phase !== 'scheduled' && <BotRoomCaptions view={view} captions={captions} paused={paused} />}
      {pop && createPortal(
        <BotPopPanel
          view={view}
          canControl={canControl}
          captions={captions}
          paused={paused}
          busy={busy}
          note={note}
          onMark={mark}
          onPause={togglePause}
          onStop={onStop}
          stopping={stopping}
          onOpen={() => { try { window.focus() } catch { /* some browsers refuse */ } }}
        />,
        pop.root,
      )}
    </>
  )
}

/** What to do about a waiting bot when you are in the call yourself. */
function LobbyHelp({ view, host }) {
  return (
    <section className="bs-bot-help" aria-label="In the call yourself?">
      <Section title="In the call yourself?" level={3} />
      <dl>
        {host !== 'you' && <div>
          <dt>If you are a host or co-host, let it in</dt>
          <dd>{admitHelp(view.platform, botNameOf(view))}</dd>
        </div>}
        <div>
          <dt>{host === 'you' ? 'Or record on this device' : 'If not, record on this device'}</dt>
          <dd>Nothing is lost while the bot waits. If it gets in later, both recordings go to the same meeting. A second bot would only wait in the same lobby.</dd>
        </div>
      </dl>
    </section>
  )
}

/** The pop-out window: REC, timer, captions, Mark / Pause / Stop. */
function BotPopPanel({ view, canControl, captions, paused, busy, note, onMark, onPause, onStop, stopping, onOpen }) {
  const keys = (
    <>
      <Key size="sm" onDisplay onClick={onMark} disabled={busy === 'mark' || paused} kbd="M">Mark</Key>
      <Key size="sm" onDisplay onClick={onPause} disabled={busy === 'pause'}>{paused ? 'Resume' : 'Pause'}</Key>
    </>
  )
  return (
    <div className="bs-bot-pop">
      <BotLiveDisplay
        view={view}
        canControl={canControl}
        onStop={onStop}
        stopping={stopping}
        keys={keys}
        captions={captions}
        paused={paused}
        compact
        footer={note && <p className="bs-bot-disp-note bs-bot-live-note" role="status">{note}</p>}
      />
      <div className="bs-bot-pop-foot">
        <span className="bs-lbl">{captions.optOutsHidden ? <><Led tone="mint" /> Opt-outs hidden</> : runTitle(view)}</span>
        <button type="button" className="bs-linkbtn bs-lbl" onClick={onOpen}>Open in Entomate</button>
      </div>
    </div>
  )
}
