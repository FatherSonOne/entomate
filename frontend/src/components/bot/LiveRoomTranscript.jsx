import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Key, Signal } from '../bench'
import { formatElapsed, isActive } from '../../services/botView'

const pageEnd = () => Math.max(0, (document.scrollingElement || document.documentElement).scrollHeight - window.innerHeight)

export default function LiveRoomTranscript({ captions, phase, paused, saved = false }) {
  const feed = useRef(null)
  const browse = useRef(null)
  const follow = useRef(!saved)
  const previousY = useRef(0)
  const seekY = useRef(null)
  const [following, setFollowing] = useState(!saved)
  const [browseOpen, setBrowseOpen] = useState(null)
  const [seen, setSeen] = useState(saved ? captions.lines.length : 0)
  const [position, setPosition] = useState(null)
  const [target, setTarget] = useState(null)
  const [topShortcut, setTopShortcut] = useState(false)
  const lines = captions.lines
  const active = isActive(phase) || phase === 'scheduled'
  const times = useMemo(() => lines.flatMap((line, index) =>
    Number.isFinite(line.atMs) ? [{ index, time: Math.max(0, Math.floor(line.atMs / 1000)) }] : []
  ).sort((a, b) => a.time - b.time || a.index - b.index), [lines])
  const first = times[0]?.time ?? 0
  const last = times.at(-1)?.time ?? 0
  const lengthRef = useRef(lines.length)
  lengthRef.current = lines.length

  const pinLatest = useCallback(() => {
    if (!follow.current || !lengthRef.current) return
    window.scrollTo({ top: pageEnd(), behavior: 'instant' })
    previousY.current = window.scrollY
    setTopShortcut(window.scrollY > 112)
  }, [])

  useLayoutEffect(pinLatest, [lines.length, pinLatest])
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !feed.current) return undefined
    const observer = new ResizeObserver(pinLatest)
    observer.observe(feed.current)
    return () => observer.disconnect()
  }, [pinLatest])

  const review = useCallback(() => {
    if (!follow.current) return
    follow.current = false
    setSeen(lengthRef.current)
    setBrowseOpen(null)
    setFollowing(false)
  }, [])

  // Forward scrolling stays in review mode until the reader explicitly
  // chooses to follow again. Seeking near the end can hit the page boundary.
  useEffect(() => {
    let frame = 0
    const scroll = () => {
      const y = window.scrollY
      setTopShortcut(y > 112)
      if (seekY.current !== null && Math.abs(y - seekY.current) > 1) {
        seekY.current = null
        setTarget(null)
      }
      if (y < previousY.current - 1 && pageEnd() - y > 36) review()
      previousY.current = y
      if (follow.current || frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        const rows = feed.current?.children
        if (!rows?.length) return
        // Caption rows are in document order. Find the first visible line.
        let lo = 0
        let hi = rows.length - 1
        while (lo < hi) {
          const middle = Math.floor((lo + hi) / 2)
          if (rows[middle].getBoundingClientRect().bottom <= 80) lo = middle + 1
          else hi = middle
        }
        const time = rows[lo].dataset.captionTime
        if (time !== '') setPosition(Number(time))
      })
    }
    setTopShortcut(window.scrollY > 112)
    window.addEventListener('scroll', scroll, { passive: true })
    return () => { window.removeEventListener('scroll', scroll); window.cancelAnimationFrame(frame) }
  }, [review])

  const jump = () => {
    follow.current = true
    setFollowing(true)
    setBrowseOpen(null)
    setTarget(null)
    seekY.current = null
    pinLatest()
    browse.current?.focus({ preventScroll: true })
  }

  const backToTop = () => {
    review()
    setBrowseOpen(false)
    setPosition(null)
    setTarget(null)
    seekY.current = null
    window.scrollTo({ top: 0, behavior: 'instant' })
    setTopShortcut(false)
    document.getElementById('bot-room-top')?.focus({ preventScroll: true })
  }

  const seek = event => {
    const time = Number(event.target.value)
    review()
    setBrowseOpen(true)
    const index = times.findIndex(line => line.time >= time)
    const line = times[Math.max(0, index)]
    if (!line) return
    setTarget(line)
    feed.current?.children[line.index]?.scrollIntoView({ behavior: 'instant', block: 'start' })
    seekY.current = window.scrollY
  }

  const open = browseOpen ?? !following
  const selectedTime = following ? last : target?.time ?? position ?? first
  const newCount = Math.max(0, lines.length - seen)
  const captionStatus = saved ? 'Saved transcript'
    : captions.interrupted ? 'Caption connection interrupted'
    : paused && active ? 'Paused'
    : !active ? 'Call ended'
    : !lines.length ? 'Waiting for captions'
    : following ? 'Following live' : 'Reading earlier captions'
  const empty = !active ? 'No captions are available for this run.'
    : captions.interrupted ? 'Could not load captions. Retrying…'
    : phase !== 'live' ? 'Captions appear here once the bot joins and starts recording.'
    : paused ? 'Captions resume when recording starts again.'
    : captions.captionsOn === false ? 'Live captions weren’t enabled for this bot.'
    : 'Waiting for speech.'

  return <section aria-labelledby="live-captions-title">
    <div className="bs-room-caption-head">
      <h2 id="live-captions-title" className="bs-h3">{saved ? 'Transcript' : 'Captions'}</h2>
      <span className="bs-lbl">Meeting time</span>
    </div>
    {captions.missedLines && <p className="bs-bot-note">Some earlier captions are outside the live buffer or were missed during reconnection.</p>}
    {captions.optOutsHidden && <p className="bs-bot-note">Captions from opted-out participants are hidden.</p>}
    {!lines.length && <p className="bs-room-empty" role="status">{empty}</p>}
    <ol className="bs-room-caption-lines" ref={feed}>
      {lines.map((line, index) => <li key={line.key || line.seq}
        data-caption-time={Number.isFinite(line.atMs) ? Math.max(0, Math.floor(line.atMs / 1000)) : ''}
        data-selected={target?.index === index || undefined}>
        <time>{line.atMs != null ? formatElapsed(line.atMs) : '—'}</time>
        <div>{line.speaker && <strong>{line.speaker}</strong>}<p>{line.text}</p></div>
      </li>)}
    </ol>
    <aside className="bs-room-caption-nav" aria-label="Caption navigation">
      <div className="bs-room-caption-toolbar">
        <div className="bs-room-position">
          <div role="status"><Signal tone={captions.interrupted ? 'brand' : active && following && !paused ? 'live' : 'off'}>{captionStatus}</Signal></div>
          {times.length > 0 && <span className="bs-lbl">{formatElapsed(selectedTime * 1000)} / {formatElapsed(last * 1000)} elapsed</span>}
        </div>
        <div className="bs-room-key-row">
          {topShortcut && <Key size="sm" icon={<ArrowUp size={14} aria-hidden="true" />} onClick={backToTop}>Back to top</Key>}
          <Key ref={browse} size="sm" disabled={times.length < 2} aria-expanded={open} aria-controls="caption-time-controls"
            onClick={() => setBrowseOpen(!open)}>{open ? 'Hide scrubber' : 'Browse captions'}</Key>
          {!following && <Key size="sm" variant="primary" icon={<ArrowDown size={14} aria-hidden="true" />} onClick={jump}>
            {active ? 'Jump to latest' : 'Jump to end'}{active && newCount > 0 ? ` · ${newCount} new` : ''}
          </Key>}
        </div>
      </div>
      {open && times.length > 1 && <div id="caption-time-controls" className="bs-room-scrubber">
        <time>{formatElapsed(first * 1000)}</time>
        <input type="range" aria-label="Find captions by elapsed time" min={first} max={last} step={1}
          value={selectedTime} aria-valuetext={`${formatElapsed(selectedTime * 1000)} elapsed`}
          onChange={seek} />
        <time>{formatElapsed(last * 1000)}</time>
      </div>}
    </aside>
  </section>
}
