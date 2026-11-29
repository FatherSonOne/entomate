import React from 'react'

export interface AnswerRecordLink {
  kind: string
  id: string
  label: string
  anchor?: string
}

const RECORD_PATHS: Record<string, string> = { meeting: '/meetings', project: '/projects' }
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const GUIDE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** The page a saved link opens, or null when it cannot be opened. */
export function recordLinkPath(link: unknown): string | null {
  const { kind, id, anchor } = (link && typeof link === 'object' ? link : {}) as Partial<Record<keyof AnswerRecordLink, unknown>>
  if (typeof kind !== 'string' || typeof id !== 'string') return null
  if (kind === 'guide') {
    if (!GUIDE_ID.test(id) || (anchor !== undefined && (typeof anchor !== 'string' || !GUIDE_ID.test(anchor)))) return null
    return `/guide?s=${id}${anchor ? `#guide-${anchor}` : ''}`
  }
  const base = Object.prototype.hasOwnProperty.call(RECORD_PATHS, kind) ? RECORD_PATHS[kind] : null
  return base && UUID_PATTERN.test(id) ? `${base}/${id}` : null
}

interface AnswerRecordLinksProps {
  links: AnswerRecordLink[] | undefined
  onOpen: (path: string) => void
}

export default function AnswerRecordLinks({ links, onOpen }: AnswerRecordLinksProps) {
  const records = (Array.isArray(links) ? links : []).flatMap((link) => {
    const path = recordLinkPath(link)
    return path && typeof link.label === 'string' && link.label.trim() ? [{ path, label: link.label, isGuide: link.kind === 'guide' }] : []
  })
  if (records.length === 0) return null
  return (
    <div className="la-answer-records" role="group" aria-label={records.some((r) => r.isGuide) ? 'Sources in this answer' : 'Records in this answer'}>
      {records.map((r) => r.isGuide ? (
        <a
          key={r.path}
          href={r.path}
          className="la-record-link"
          onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            onOpen(r.path)
          }}
          aria-label={`Open ${r.label} in the User Guide`}
          title="Open User Guide"
        >
          {r.label}
        </a>
      ) : (
        <button
          key={r.path}
          type="button"
          className="la-record-link"
          onClick={() => onOpen(r.path)}
          aria-label={`Open ${r.label}`}
          title="Open record"
        >
          {r.label}
        </button>
      ))}
    </div>
  )
}
