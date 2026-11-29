import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useOutletContext, useSearchParams } from 'react-router-dom'
import {
  CATEGORIES, GUIDE_CHANGES, SHORTCUTS, guideSections, guideUpdated, guideVersion,
} from './guideData'
import type { GuideSection, GuideShortcut } from './guideData'
import { markGuideSeen, readSeenVersion } from './useGuideNewFeatures'
import { GUIDE_SHOTS } from './guideShots'
import GuidePdfLinks from './GuidePdfLinks'
import {
  Drawer, GroupHead, Key, Section, Signal, TextInput, TitleRule,
} from '../bench'
import { smoothScrollBehavior } from '../bench/motion'
import {
  SECTION_LINKS, buildContents, chapterKey, changedSince, eyebrow, findEntry, flatten, highlight, prevNext,
  readUrlState, searchGuide, shortDate, writeUrlState,
} from '../../services/guideView'
import type { ContentsEntry, ContentsGroup, GuideHit, GuideUrlState } from '../../services/guideView'

interface OutletCtx { openAssistant?: () => void }

const SearchIcon = (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <circle cx="7" cy="7" r="4.5" /><path d="M10.4 10.4L14 14" />
  </svg>
)

/** Text with the query marked. */
function Hl({ text, q }: { text: string; q: string }): React.ReactElement {
  return (
    <>
      {highlight(text, q).map((p, i) => (p.hit ? <mark key={i} className="bs-hit">{p.text}</mark> : <React.Fragment key={i}>{p.text}</React.Fragment>))}
    </>
  )
}

const hasHit = (text: string, q: string): boolean => !!q.trim() && text.toLowerCase().includes(q.trim().toLowerCase())

function Steps({ items, q }: { items: ReadonlyArray<string>; q: string }): React.ReactElement {
  return (
    <ol className="bs-guide-steps">
      {items.map((t, i) => <li key={i} className={hasHit(t, q) ? 'is-hit' : undefined}><span><Hl text={t} q={q} /></span></li>)}
    </ol>
  )
}

/**
 * A screenshot of the real app (seeded qntmecos workspace). Both themes ship;
 * CSS shows the one matching html.dark. Missing ids render nothing.
 */
function GuideFigure({ id }: { id: string }): React.ReactElement | null {
  const shot = GUIDE_SHOTS[id]
  if (!shot) return null
  return (
    <figure className="bs-guide-fig">
      <div className="bs-guide-shot">
        <img className="is-light" src={`/guide/${id}-light.webp`} alt={shot.alt} loading="lazy" decoding="async" width={shot.w} height={shot.h} />
        <img className="is-dark" src={`/guide/${id}-dark.webp`} alt="" aria-hidden="true" loading="lazy" decoding="async" width={shot.w} height={shot.h} />
      </div>
      <figcaption>{shot.caption}</figcaption>
    </figure>
  )
}

export function KeyMap({ items }: { items: ReadonlyArray<GuideShortcut> }): React.ReactElement {
  return (
    <dl className="bs-guide-keymap">
      {items.map((s) => (
        <React.Fragment key={s.keys.join('+') + s.label}>
          <dt>{s.keys.map((k) => <kbd key={k}>{k}</kbd>)}</dt>
          <dd>{s.label}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

function Reader({ entry, q, updated, groups, onGo, onJump }: {
  entry: ContentsEntry
  q: string
  updated: boolean
  groups: ReadonlyArray<ContentsGroup>
  onGo: (id: string) => void
  onJump: (id: string) => void
}): React.ReactElement {
  const s: GuideSection = entry.section
  const href = SECTION_LINKS[s.id]
  const { prev, next } = prevNext(groups, s.id)
  const [copied, setCopied] = useState(false)
  const copyLink = (): void => {
    const url = `${window.location.origin}/guide?s=${encodeURIComponent(s.id)}`
    navigator.clipboard?.writeText(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600) }).catch(() => { /* clipboard refused */ })
  }
  return (
    <article aria-labelledby="guide-section-title" data-chapter={chapterKey(entry.group)} data-guide-section={s.id} data-guide-title={s.title}>
      <header className="bs-guide-head">
      <span className="bs-guide-bar" aria-hidden="true" />
      <div className="bs-guide-eyebrow">
        <span className="bs-guide-chip">{eyebrow(entry)}</span>
        {updated && <Signal tone="ai">Updated</Signal>}
      </div>
      <h2 id="guide-section-title" className="bs-guide-h"><Hl text={s.title} q={q} /></h2>
      <p className="bs-guide-sum"><Hl text={s.summary} q={q} /></p>
      <div className="bs-guide-acts">
        {href && <Link to={href} className="bs-key pri">Open {s.title} →</Link>}
        <Key size="sm" onClick={copyLink}>{copied ? 'Copied' : 'Copy link'}</Key>
      </div>
      {!!s.subsections?.length && (
        <nav className="bs-guide-onpage" aria-label="In this topic">
          <span className="bs-lbl">In this topic</span>
          <ul>
            {s.subsections.map((sub) => (
              <li key={sub.id}><button type="button" onClick={() => onJump(sub.id)}>{sub.title}</button></li>
            ))}
          </ul>
        </nav>
      )}
      </header>
      <GuideFigure id={s.id} />

      {s.id === 'keyboard-shortcuts' && (
        <div className="bs-guide-blk">
          <Section level={3} title="Shortcuts" aside={`${SHORTCUTS.length} keys`} />
          <KeyMap items={SHORTCUTS} />
        </div>
      )}
      {(s.steps?.length ?? 0) > 0 && (
        <div className="bs-guide-blk">
          <Section level={3} title="Steps" />
          <Steps items={s.steps ?? []} q={q} />
        </div>
      )}
      {(s.subsections ?? []).map((sub) => (
        <div key={sub.id} className="bs-guide-blk" id={`guide-${sub.id}`} data-guide-anchor={sub.id} data-guide-title={sub.title} tabIndex={-1}>
          <Section level={3} title={<Hl text={sub.title} q={q} />} />
          {sub.description && <p className="bs-guide-desc">{sub.description}</p>}
          <GuideFigure id={sub.id} />
          <Steps items={sub.steps} q={q} />
          {sub.note && <p className="bs-guide-note"><span className="bs-lbl">Note</span><span><Hl text={sub.note} q={q} /></span></p>}
        </div>
      ))}
      {(s.useCases?.length ?? 0) > 0 && (
        <div className="bs-guide-blk">
          <Section level={3} title="Questions" aside={String(s.useCases?.length ?? 0)} />
          {(s.useCases ?? []).map((uc) => (
            <div key={uc.id} id={`guide-q-${uc.id}`} className="bs-guide-q" data-guide-anchor={`q-${uc.id}`} data-guide-title={uc.title} tabIndex={-1}>
              <p className="bs-guide-qt"><Hl text={uc.title} q={q} /></p>
              <Steps items={uc.steps} q={q} />
            </div>
          ))}
        </div>
      )}
      {(s.tips?.length ?? 0) > 0 && (
        <div className="bs-guide-blk bs-guide-tip">
          <p className="bs-lbl">Good to know</p>
          <ul className="bs-guide-bul">
            {(s.tips ?? []).map((t, i) => <li key={i} className={hasHit(t, q) ? 'is-hit' : undefined}><span><Hl text={t} q={q} /></span></li>)}
          </ul>
        </div>
      )}

      <nav className="bs-guide-pn" aria-label="Previous and next section">
        {prev ? <button type="button" onClick={() => onGo(prev.id)}><span className="bs-lbl">← Previous</span><b>{prev.section.title}</b></button> : <span />}
        {next ? <button type="button" className="is-next" onClick={() => onGo(next.id)}><span className="bs-lbl">Next →</span><b>{next.section.title}</b></button> : <span />}
      </nav>
    </article>
  )
}

function Contents({ groups, current, updated, news, onGo, onNews }: {
  groups: ReadonlyArray<ContentsGroup>
  current: string | null
  updated: ReadonlySet<string>
  news: boolean
  onGo: (id: string) => void
  onNews: () => void
}): React.ReactElement {
  const navRef = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const nav = navRef.current
    const pane = nav?.closest('.bs-guide-side-body, .bs-drawer-body')
    const selected = nav?.querySelector('[aria-current="page"]')
    if (!pane?.clientHeight || !selected) return
    const row = selected.getBoundingClientRect()
    const bounds = pane.getBoundingClientRect()
    if (row.top < bounds.top) pane.scrollTop += row.top - bounds.top
    else if (row.bottom > bounds.bottom) pane.scrollTop += row.bottom - bounds.bottom
  }, [current, news])

  return (
    <nav className="bs-guide-toc" aria-label="Guide contents" ref={navRef}>
      {groups.map((g) => (
        <div key={g.label} data-chapter={chapterKey(g.label)}>
          <span className="bs-lbl bs-guide-tg"><i aria-hidden="true" />{g.label}</span>
          {g.entries.map((e) => (
            <button key={e.id} type="button" className="bs-guide-ti" aria-current={!news && e.id === current ? 'page' : undefined} onClick={() => onGo(e.id)}>
              <span className="bs-guide-n">{e.number ?? ''}</span>
              <span className="bs-guide-tt">{e.section.title}</span>
              {updated.has(e.id) ? <Signal tone="ai" className="bs-guide-upd">Upd</Signal> : <span />}
            </button>
          ))}
        </div>
      ))}
      <button type="button" className="bs-guide-ti bs-guide-newrow" aria-current={news ? 'page' : undefined} onClick={onNews}>
        <span className="bs-guide-n" />
        <span className="bs-guide-tt">What’s new</span>
        <span className="bs-mono bs-mut">{GUIDE_CHANGES.length}</span>
      </button>
    </nav>
  )
}

function Results({ hits, q, onPick, onAsk }: {
  hits: ReadonlyArray<GuideHit>
  q: string
  onPick: (id: string, anchor: string | null) => void
  onAsk?: () => void
}): React.ReactElement {
  if (hits.length === 0) {
    return (
      <div className="bs-guide-empty">
        <p className="bs-h3">Nothing in the guide matches “{q.trim()}”.</p>
        <p className="bs-sub">Ask Entomate looks across the guide and your workspace.</p>
        {onAsk && <Key kbd="⌘/" onClick={onAsk}>Ask Entomate</Key>}
      </div>
    )
  }
  return (
    <div>
      <GroupHead label={`${hits.length} ${hits.length === 1 ? 'section matches' : 'sections match'} “${q.trim()}”`} count="↵ opens the first" />
      <ul className="bs-guide-results">
        {hits.map(({ entry, snippets }) => (
          <li key={entry.id}>
            <button type="button" onClick={() => onPick(entry.id, snippets[0]?.anchor ?? null)}>
              <span className="bs-lbl">{eyebrow(entry)}</span>
              <span className="bs-h3"><Hl text={entry.section.title} q={q} /></span>
              {snippets.length === 0 && <span className="bs-guide-snip"><span /><span><Hl text={entry.section.summary} q={q} /></span></span>}
              {snippets.map((sn, i) => (
                <span key={i} className="bs-guide-snip"><span className="bs-lbl">{sn.kind}</span><span><Hl text={sn.text} q={q} /></span></span>
              ))}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function News({ groups, onGo }: { groups: ReadonlyArray<ContentsGroup>; onGo: (id: string) => void }): React.ReactElement {
  return (
    <section aria-labelledby="guide-news-title">
      <div className="bs-guide-eyebrow"><span className="bs-lbl">Newest first</span></div>
      <h2 id="guide-news-title" className="bs-guide-h">What’s new</h2>
      <p className="bs-guide-sum">Every change to the guide. Each one links to its section.</p>
      <ul className="bs-guide-news">
        {GUIDE_CHANGES.map((c, i) => (
          <li key={i}>
            <button type="button" onClick={() => onGo(c.section)}>
              <span className="bs-mono bs-mut">{shortDate(c.date)}</span>
              <span><b>{findEntry(groups, c.section)?.section.title ?? c.section}</b><span className="bs-sub">{c.text}</span></span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function UsersGuide(): React.ReactElement {
  const [params, setParams] = useSearchParams()
  const { key: locationKey, hash } = useLocation()
  const url = readUrlState(params)
  const outlet = useOutletContext<OutletCtx | undefined>()
  const groups = useMemo(() => buildContents(CATEGORIES, guideSections), [])
  // Read what this browser saw last before anything marks the guide as seen.
  const [updated] = useState<Set<string>>(() => changedSince(GUIDE_CHANGES, readSeenVersion(), guideVersion, guideUpdated))
  const [contentsOpen, setContentsOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const readerRef = useRef<HTMLDivElement>(null)
  const nextAnchor = useRef<string | null>(null)

  useEffect(() => { markGuideSeen() }, [])

  const entry = findEntry(groups, url.section) ?? flatten(groups)[0] ?? null
  const searching = url.query.trim().length > 0
  const current = searching ? null : (entry?.id ?? null)
  const showingNews = url.news && !searching
  const hits = useMemo(() => searchGuide(groups, url.query), [groups, url.query])

  const setUrl = useCallback((next: Partial<GuideUrlState>, push = false) => {
    setParams((prev) => writeUrlState(prev, next), { replace: !push })
  }, [setParams])

  const go = useCallback((id: string, anchor?: string | null, mark = '') => {
    nextAnchor.current = anchor ?? null
    if (readerRef.current?.contains(document.activeElement)) readerRef.current.focus({ preventScroll: true })
    setContentsOpen(false)
    setUrl({ section: id, query: '', news: false, mark }, true)
  }, [setUrl])

  const showNews = useCallback(() => {
    setContentsOpen(false)
    setUrl({ news: true, query: '', mark: '' }, true)
  }, [setUrl])

  const jumpTo = useCallback((anchor: string, focus: boolean) => {
    const reader = readerRef.current
    const target = document.getElementById(`guide-${anchor}`)
    if (!reader || !target || !reader.contains(target)) return
    if (focus) target.focus({ preventScroll: true })
    const offset = target.getBoundingClientRect().top - reader.getBoundingClientRect().top
    reader.scrollTo({ top: reader.scrollTop + offset - 16, behavior: focus ? smoothScrollBehavior() : 'instant' })
  }, [])

  // Query-only navigation updates the reader without scrolling the app shell.
  useLayoutEffect(() => {
    const anchor = nextAnchor.current ?? /^#guide-([a-z0-9-]+)$/.exec(hash)?.[1]
    nextAnchor.current = null
    readerRef.current?.scrollTo({ top: 0, behavior: 'instant' })
    if (anchor) jumpTo(anchor, false)
  }, [locationKey, hash, jumpTo])

  // "/" focuses guide search (⌘K stays the global palette).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? ''
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape') setUrl({ query: '' })
    if (e.key === 'Enter' && hits[0]) go(hits[0].entry.id, hits[0].snippets[0]?.anchor ?? null, url.query.trim())
  }

  const contents = (
    <Contents groups={groups} current={current} updated={updated} news={showingNews} onGo={go} onNews={showNews} />
  )

  return (
    <div className="bs-guide">
      <TitleRule
        title="User guide"
        meta={<>Version <b>{shortDate(guideUpdated)}</b> · {flatten(groups).length} sections</>}
        actions={(
          <>
            <TextInput
              ref={searchRef}
              icon={SearchIcon}
              className="bs-guide-search"
              type="search"
              placeholder="Search the guide"
              aria-label="Search the guide"
              value={url.query}
              onChange={(e) => setUrl({ query: e.target.value })}
              onKeyDown={onSearchKey}
            />
            <Key className="bs-guide-contents-toggle" aria-haspopup="dialog" aria-expanded={contentsOpen} onClick={() => setContentsOpen(true)}>Contents</Key>
            <Key kbd={String(GUIDE_CHANGES.length)} onClick={showNews} aria-pressed={showingNews}>What’s new</Key>
            <div className="bs-guide-pdf">
              <GuidePdfLinks viewClassName="bs-key pri" downloadClassName="bs-key" compact />
            </div>
          </>
        )}
      />
      <div className="bs-guide-layout">
        <aside className="bs-guide-side" aria-labelledby="guide-contents-title">
          <p id="guide-contents-title" className="bs-guide-contents-title">Contents</p>
          <div className="bs-guide-side-body">
            {contents}
            <div className="bs-guide-keys">
              <Section level={3} title="Shortcuts" aside={<button type="button" className="bs-guide-link" onClick={() => go('keyboard-shortcuts')}>All {SHORTCUTS.length}</button>} />
              <KeyMap items={SHORTCUTS.filter((s) => s.top)} />
            </div>
          </div>
        </aside>
        <div className="bs-guide-reader" data-guide-reader role="region" aria-label="Guide reader" tabIndex={0} ref={readerRef} aria-live="polite">
          {searching
            ? <Results hits={hits} q={url.query} onPick={(id, anchor) => go(id, anchor, url.query.trim())} onAsk={outlet?.openAssistant} />
            : url.news
              ? <News groups={groups} onGo={go} />
              : entry && <Reader entry={entry} q={url.mark} updated={updated.has(entry.id)} groups={groups} onGo={go} onJump={(id) => jumpTo(id, true)} />}
        </div>
      </div>
      <Drawer open={contentsOpen} onClose={() => setContentsOpen(false)} label="Contents">
        {contents}
      </Drawer>
    </div>
  )
}
