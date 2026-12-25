import React from 'react'
import { matchPath } from 'react-router-dom'
import '../styles/page-skeleton.css'

type RowShape = 'list' | 'meeting' | 'calendar' | 'task' | 'setting' | 'search' | 'text'

const profiles = {
  today: ['Today', 'overview'],
  meetings: ['Meetings', 'meeting'],
  upcoming: ['Upcoming meetings', 'calendar'],
  'meeting-start': ['Recording setup', 'recording'],
  'meeting-detail': ['Meeting', 'recap'],
  room: ['Live room', 'lobby'],
  projects: ['Projects', 'overview'],
  'project-archive': ['Archived projects', 'list'],
  'project-detail': ['Project', 'project'],
  tasks: ['Tasks', 'task'],
  lanes: ['Task lanes', 'lanes'],
  automations: ['Automations', 'split'],
  analytics: ['Insights', 'analytics'],
  search: ['Search', 'search'],
  settings: ['Settings', 'settings'],
  bot: ['Bot', 'form'],
  guide: ['User guide', 'article'],
  history: ['AI conversations', 'history'],
  workflow: ['Workflow editor', 'canvas'],
  workspace: ['workspace', 'auth'],
  signin: ['Sign-in', 'auth'],
  reset: ['Password reset', 'auth'],
  optout: ['Opt-out options', 'auth'],
  landing: ['Entomate', 'landing'],
  privacy: ['Privacy policy', 'article'],
  terms: ['Terms', 'article'],
  deletion: ['Data deletion', 'article'],
  missing: ['Page', 'auth'],
} as const

type Page = keyof typeof profiles
type PageShape = typeof profiles[Page][1]

const routes: ReadonlyArray<readonly [string, Page]> = [
  ['/', 'landing'],
  ['/dashboard', 'today'],
  ['/meetings', 'meeting-start'],
  ['/meetings/workspace', 'meetings'],
  ['/meetings/upcoming', 'upcoming'],
  ['/meetings/room', 'room'],
  ['/meetings/room/:id', 'room'],
  ['/meetings/:id', 'meeting-detail'],
  ['/meet/:id', 'room'],
  ['/projects', 'projects'],
  ['/projects/:id', 'project-detail'],
  ['/tasks', 'tasks'],
  ['/automations', 'automations'],
  ['/analytics', 'analytics'],
  ['/search', 'search'],
  ['/settings', 'settings'],
  ['/bot', 'bot'],
  ['/bot/live/:sessionId', 'bot'],
  ['/guide', 'guide'],
  ['/assistant/history', 'history'],
  ['/workflows/:id', 'workflow'],
  ['/sign-in', 'signin'],
  ['/auth/callback', 'signin'],
  ['/reset-password', 'reset'],
  ['/opt-out/:token', 'optout'],
  ['/privacy', 'privacy'],
  ['/terms', 'terms'],
  ['/data-deletion', 'deletion'],
]

export function loadingPage(pathname: string, search = ''): Page {
  const page = routes.find(([path]) => matchPath(path, pathname))?.[1] ?? 'missing'
  const params = new URLSearchParams(search)
  if (page === 'tasks' && params.get('view') === 'lanes') return 'lanes'
  if (page === 'projects' && params.get('show') === 'archived') return 'project-archive'
  if (page === 'meeting-start' && params.get('tab') === 'upcoming') return 'upcoming'
  if (page === 'meeting-start' && params.get('tab') === 'past') return 'meetings'
  return page
}

export function SkeletonRegion({ label, children, className = '' }: {
  label?: string
  children: React.ReactNode
  className?: string
}): React.ReactElement {
  return (
    <div className={`en-skel ${className}`}>
      {label && <span className="sr-only" role="status">{label}</span>}
      <div className="en-skel-art" aria-hidden="true">{children}</div>
    </div>
  )
}

export function SkeletonBar({ className = '' }: { className?: string }): React.ReactElement {
  return <span className={`en-skel-bar ${className}`} aria-hidden="true" />
}

function Rows({ count, shape }: { count: number; shape: RowShape }): React.ReactElement {
  return (
    <div className={`en-skel-rows en-skel-rows--${shape}`}>
      {Array.from({ length: count }, (_, i) => (
        <div className="en-skel-row" key={i}>
          <SkeletonBar className="en-skel-lead" />
          <div className="en-skel-lines">
            <SkeletonBar className="en-skel-main" />
            <SkeletonBar className="en-skel-sub" />
          </div>
          <SkeletonBar className="en-skel-end" />
        </div>
      ))}
    </div>
  )
}

export function SkeletonRows({ label, count = 4, shape = 'list' }: {
  label?: string
  count?: number
  shape?: RowShape
}): React.ReactElement {
  return <SkeletonRegion label={label}><Rows count={count} shape={shape} /></SkeletonRegion>
}

function Keys({ count = 2 }: { count?: number }): React.ReactElement {
  return (
    <div className="en-skel-keys">
      {Array.from({ length: count }, (_, i) => <SkeletonBar className="en-skel-key" key={i} />)}
    </div>
  )
}

function Display({ shape = 'text' }: { shape?: RowShape }): React.ReactElement {
  return <div className="en-skel-display"><SkeletonBar className="en-skel-section-title" /><Rows count={3} shape={shape} /></div>
}

function Readouts(): React.ReactElement {
  return (
    <div className="en-skel-readouts">
      {[0, 1, 2].map(i => <div key={i}><SkeletonBar className="en-skel-kicker" /><SkeletonBar className="en-skel-value" /></div>)}
    </div>
  )
}

export function SkeletonLanes({ label }: { label?: string }): React.ReactElement {
  return <SkeletonRegion label={label}><Lanes /></SkeletonRegion>
}

function Lanes(): React.ReactElement {
  return (
    <div className="en-skel-lanes">
      {[0, 1, 2, 3, 4].map(i => (
        <div key={i}><SkeletonBar className="en-skel-kicker" /><Rows count={i % 2 ? 2 : 3} shape="text" /></div>
      ))}
    </div>
  )
}

export function SkeletonOverview({ label, chart = false, calendar = false }: {
  label: string
  chart?: boolean
  calendar?: boolean
}): React.ReactElement {
  return <SkeletonRegion label={label}><Overview chart={chart} calendar={calendar} /></SkeletonRegion>
}

function Overview({ chart = false, calendar = false }): React.ReactElement {
  return (
    <div className="en-skel-split">
      <div>
        {chart ? (
          <div className="en-skel-display en-skel-chart">
            <div><SkeletonBar className="en-skel-kicker" /><SkeletonBar className="en-skel-value" /></div>
            <div className="en-skel-meter">{[56, 78, 64, 92, 71, 83].map(height => <SkeletonBar key={height} className={`en-skel-meter-${height}`} />)}</div>
          </div>
        ) : <Display shape="calendar" />}
        <SkeletonBar className="en-skel-section-title" />
        <Rows count={4} shape={calendar ? 'calendar' : 'list'} />
      </div>
      <Readouts />
    </div>
  )
}

function Form(): React.ReactElement {
  return (
    <div className="en-skel-form">
      {[0, 1, 2].map(i => <div key={i}><SkeletonBar className="en-skel-kicker" /><SkeletonBar className="en-skel-field" /></div>)}
      <Keys count={1} />
    </div>
  )
}

function Body({ shape, page }: { shape: PageShape; page: Page }): React.ReactElement {
  switch (shape) {
    case 'overview':
      return <Overview calendar={page === 'today'} />
    case 'analytics':
      return <Overview chart />
    case 'recap':
    case 'project':
      return <><Display shape={shape === 'project' ? 'calendar' : 'text'} /><Keys count={3} /><div className="en-skel-split"><Rows count={5} shape="text" /><Rows count={4} shape="list" /></div></>
    case 'recording':
      return <><Display /><SkeletonBar className="en-skel-section-title" /><Rows count={4} shape="calendar" /></>
    case 'meeting':
      return <><Keys count={3} /><SkeletonBar className="en-skel-field" /><Rows count={5} shape="meeting" /></>
    case 'calendar':
      return <><Keys count={2} /><Rows count={5} shape="calendar" /></>
    case 'task':
      return <><Keys count={3} /><Rows count={7} shape="task" /></>
    case 'lanes':
      return <><Keys count={3} /><Lanes /></>
    case 'split':
      return <div className="en-skel-split"><div><Keys /><Rows count={5} shape="setting" /></div><div><SkeletonBar className="en-skel-section-title" /><Rows count={3} shape="list" /></div></div>
    case 'settings':
      return <div className="en-skel-split"><div><Keys count={4} /><SkeletonBar className="en-skel-section-title" /><Rows count={6} shape="setting" /></div><div className="en-skel-settings-nav"><Rows count={5} shape="text" /></div></div>
    case 'search':
      return <><SkeletonBar className="en-skel-field en-skel-query" /><Keys count={2} /><Rows count={4} shape="search" /></>
    case 'history':
      return <><SkeletonBar className="en-skel-field en-skel-query" /><Rows count={6} shape="list" /></>
    case 'form':
      return <div className="en-skel-split"><Form /><Rows count={4} shape="list" /></div>
    case 'lobby':
      return <div className="en-skel-lobby"><SkeletonBar className="en-skel-camera" /><Form /></div>
    case 'auth':
      return <Form />
    case 'article':
      return <div className="en-skel-article"><Rows count={6} shape="text" /></div>
    case 'landing':
      return <div className="en-skel-landing"><Rows count={2} shape="text" /><Keys /><Display /></div>
    case 'canvas':
      return <div className="en-skel-canvas"><div className="en-skel-palette"><Rows count={6} shape="setting" /></div><div className="en-skel-node"><Rows count={2} shape="text" /></div></div>
    case 'list':
      return <><Keys count={3} /><Rows count={6} shape="list" /></>
  }
}

export default function PageSkeleton({ page, label, standalone = false }: {
  page: Page
  label?: string
  standalone?: boolean
}): React.ReactElement {
  const [name, shape] = profiles[page]
  return (
    <SkeletonRegion label={label ?? `Loading ${name}`} className={`en-skel-page${standalone ? ' en-skel-standalone' : ''}`}>
      <div className={`en-skel-page-inner en-skel-page--${shape}`} data-loading-page={page}>
        {['meeting', 'calendar', 'recording', 'recap'].includes(shape) && <div className="en-skel-page-nav"><Keys count={3} /></div>}
        <div className="en-skel-head">
          <div className="en-skel-heading">
            <SkeletonBar className="en-skel-title" />
            <SkeletonBar className="en-skel-meta" />
          </div>
          {shape !== 'auth' && shape !== 'article' && <Keys />}
        </div>
        <Body shape={shape} page={page} />
      </div>
    </SkeletonRegion>
  )
}
