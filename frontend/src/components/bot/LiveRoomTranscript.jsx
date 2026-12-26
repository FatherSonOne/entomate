import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Search } from 'lucide-react'
import { Key, Signal, TextInput } from '../bench'
import { formatElapsed, isActive } from '../../services/botView'
import { findRoomTranscriptMatches } from '../../services/roomTranscriptSearch'

const pageEnd = () => Math.max(0, (document.scrollingElement || document.documentElement).scrollHeight - window.innerHeight)

function CaptionText({ text, ranges, selected }) {
  if (!ranges?.length) return text
  const parts = []
  let from = 0
  for (const range of ranges) {
    if (range.start > from) parts.push(text.slice(from, range.start))
    parts.push(<mark key={range.start} data-current-match={range.match === selected || undefined}>
      {text.slice(range.start, range.end)}
    </mark>)
    from = range.end
  }
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

export default function LiveRoomTranscript({ captions, phase, paused, saved = false, playback, playbackTime, onPlayFrom }) {
  const feed = useRef(null)
  const browse = useRef(null)
  const find = useRef(null)
  const searchInput = useRef(null)
  const follow = useRef(!saved)
  const previousY = useRef(0)
  const seekY = useRef(null)
  const [following, setFollowing] = useState(!saved)
  const [browseOpen, setBrowseOpen] = useState(null)
  const [seen, setSeen] = useState(saved ? captions.lines.length : 0)
  const [position, setPosition] = useState(null)
  const [target, setTarget] = useState(null)
  const [topShortcut, setTopShortcut] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const lines = captions.lines
  const search = useMemo(() => findRoomTranscriptMatches(lines, searchOpen ? query : ''), [lines, query, searchOpen])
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
    setSearchOpen(false)
    setSelected(null)
    seekY.current = null
    pinLatest()
    browse.current?.focus({ preventScroll: true })
  }

  const backToTop = () => {
    review()
    setBrowseOpen(false)
    setPosition(null)
    setTarget(null)
    setSearchOpen(false)
    setSelected(null)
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
    jumpToLine(line.index)
  }

  const jumpToLine = index => {
    const atMs = lines[index]?.atMs
    setTarget({ index, time: Number.isFinite(atMs) ? Math.max(0, Math.floor(atMs / 1000)) : null })
    feed.current?.children[index]?.scrollIntoView({ behavior: 'instant', block: 'start' })
    seekY.current = window.scrollY
  }

  const closeSearch = () => {
    setSearchOpen(false)
    setSelected(null)
    find.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (searchOpen) searchInput.current?.focus({ preventScroll: true })
  }, [searchOpen])

  const findNext = direction => {
    const count = search.matches.length
    if (!count) return
    const index = selected == null ? (direction > 0 ? 0 : count - 1) : (selected + direction + count) % count
    review()
    setBrowseOpen(false)
    setSelected(index)
    jumpToLine(search.matches[index].lineIndex)
  }

  const open = !searchOpen && (browseOpen ?? !following)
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

  return <section aria-labelledby="live-captions-title" className={playback ? 'bs-room-transcript-playback' : undefined}>
    <div className="bs-room-caption-head">
      <h2 id="live-captions-title" className="bs-h3">{saved ? 'Transcript' : 'Captions'}</h2>
      <span className="bs-lbl">Meeting time</span>
    </div>
    {captions.missedLines && <p className="bs-bot-note">Some earlier captions are outside the live buffer or were missed during reconnection.</p>}
    {captions.optOutsNotPlaced > 0 && <p className="bs-bot-note">{captions.optOutsNotPlaced === 1 ? 'One person' : `${captions.optOutsNotPlaced} people`} opted out and we haven’t recognised their voice yet, so their live captions may show. The saved transcript waits for your answer.</p>}
    {captions.optOutsHidden && <p className="bs-bot-note">Captions from opted-out participants are hidden.</p>}
    {!lines.length && <p className="bs-room-empty" role="status">{empty}</p>}
    <ol className="bs-room-caption-lines" ref={feed}>
      {lines.map((line, index) => {
        const time = line.atMs != null ? formatElapsed(line.atMs) : '—'
        const cue = playbackTime?.(line.atMs)
        return <li key={line.key || line.seq}
          data-caption-time={Number.isFinite(line.atMs) ? Math.max(0, Math.floor(line.atMs / 1000)) : ''}
          data-selected={target?.index === index || undefined}>
          {cue != null
            ? <button type="button" className="bs-room-timecode" aria-label={`Play recording from ${time}`}
                onClick={() => onPlayFrom(cue)}>{time}</button>
            : <time>{time}</time>}
          <div>{line.speaker && <strong>{line.speaker}</strong>}<p>
            <CaptionText text={line.text} ranges={search.ranges.get(index)} selected={selected} />
          </p></div>
        </li>
      })}
    </ol>
    <aside className="bs-room-caption-nav" aria-label="Caption navigation">
      {playback}
      <div className="bs-room-caption-toolbar">
        <div className="bs-room-position">
          <div role="status"><Signal tone={captions.interrupted ? 'brand' : active && following && !paused ? 'live' : 'off'}>{captionStatus}</Signal></div>
          {/* The player already shows the recording's own time. */}
          {times.length > 0 && !playback && <span className="bs-lbl">{formatElapsed(selectedTime * 1000)} / {formatElapsed(last * 1000)} elapsed</span>}
        </div>
        <div className="bs-room-key-row">
          {topShortcut && <Key size="sm" icon={<ArrowUp size={14} aria-hidden="true" />} onClick={backToTop}>Back to top</Key>}
          <Key ref={find} size="sm" icon={<Search size={14} aria-hidden="true" />} aria-expanded={searchOpen}
            aria-controls="room-caption-search" onClick={() => {
              if (searchOpen) closeSearch()
              else { review(); setSearchOpen(true) }
            }}>Search</Key>
          <Key ref={browse} size="sm" disabled={times.length < 2} aria-expanded={open} aria-controls="caption-time-controls"
            onClick={() => { setSearchOpen(false); setSelected(null); setBrowseOpen(!open) }}>{open ? 'Hide scrubber' : 'Browse captions'}</Key>
          {!following && <Key size="sm" variant="primary" icon={<ArrowDown size={14} aria-hidden="true" />} onClick={jump}>
            {active ? 'Jump to latest' : 'Jump to end'}{active && newCount > 0 ? ` · ${newCount} new` : ''}
          </Key>}
        </div>
      </div>
      {searchOpen && <form id="room-caption-search" className="bs-room-search" role="search" aria-label="Search room transcript"
        onSubmit={event => { event.preventDefault(); findNext(1) }}>
        <TextInput ref={searchInput} type="search" aria-label="Find a word or phrase" placeholder="Find a word or phrase" maxLength={240}
          value={query} onChange={event => { setQuery(event.target.value); setSelected(null) }}
          onKeyDown={event => {
            if (event.key === 'Escape') { event.preventDefault(); closeSearch() }
            if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); findNext(-1) }
          }} />
        <span className="bs-lbl" aria-live="polite">
          {query.trim() && (search.matches.length
            ? selected == null ? `${search.matches.length} ${search.matches.length === 1 ? 'match' : 'matches'}`
              : `${selected + 1} of ${search.matches.length}`
            : 'No matches')}
        </span>
        <div className="bs-room-key-row">
          <Key size="sm" iconOnly aria-label="Previous match" icon={<ChevronUp size={16} aria-hidden="true" />}
            disabled={!search.matches.length} onClick={() => findNext(-1)} />
          <Key size="sm" iconOnly type="submit" aria-label="Next match" icon={<ChevronDown size={16} aria-hidden="true" />}
            disabled={!search.matches.length} />
        </div>
      </form>}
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
