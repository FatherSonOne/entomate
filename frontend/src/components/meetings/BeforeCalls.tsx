import React, { useState } from 'react'
import { Key } from '../bench'
import { SendToHostKey } from '../bot/BotDisplays'
import { useOrgSafe } from '../../contexts/OrgContext'
import { hostHeadsUp } from '../../services/botView'
import { MO, WD, beforeCalls, hostName, startDate, timeOf, type UpcomingEvent } from '../../services/upcomingView'

/**
 * Upcoming › "Before these calls": what is left to do in the next two weeks.
 * Hosts who have not been told about the bot (copy a message; Entomate never
 * sends it), and follow-up emails without settings. Gone when nothing is left.
 */

const SHOWN = 5

interface Props {
  events: UpcomingEvent[]
  autoJoinOn: boolean
  /** Phone: one line that opens, so the calendar stays on the first screen. */
  collapsed: boolean
  onHostTold: (e: UpcomingEvent, told: boolean) => void
  onFollowUp: (e: UpcomingEvent) => void
  onOpen: (e: UpcomingEvent) => void
}

export default function BeforeCalls({ events, autoJoinOn, collapsed, onHostTold, onFollowUp, onOpen }: Props): React.ReactElement | null {
  const workspace = useOrgSafe() as { org: { settings?: { bot_name?: string } } | null } | null
  const [all, setAll] = useState(false)
  // Copied just now: the row stays, so its "Copied" note can be read.
  const [copied, setCopied] = useState<ReadonlySet<string>>(new Set())
  const items = beforeCalls(events.map((e) => (copied.has(e.id) ? { ...e, hostToldAt: null } : e)), autoJoinOn)
  if (items.length === 0) return null
  const left = items.filter((i) => i.followUp || !copied.has(i.event.id)).length

  const list = (
    <>
      <ul className="bs-before-list">
        {(all ? items : items.slice(0, SHOWN)).map(({ event: e, tellHost, followUp }) => {
          const d = startDate(e)
          return (
            <li key={e.id}>
              <button type="button" className="bs-before-t" onClick={() => onOpen(e)}>
                <strong>{e.title}</strong>
                <span className="bs-mono">{WD[d.getDay()]} {d.getDate()} {MO[d.getMonth()]} · {timeOf(e)}</span>
              </button>
              {tellHost && (
                <div className="bs-before-do">
                  <span>Tell {e.organizer ? hostName(e) : 'the host'} the bot is coming</span>
                  <SendToHostKey text={hostHeadsUp(e.title, workspace?.org?.settings?.bot_name)} onSent={() => { setCopied((s) => new Set(s).add(e.id)); onHostTold(e, true) }}>Copy message</SendToHostKey>
                </div>
              )}
              {followUp && (
                <div className="bs-before-do">
                  <span>Choose who gets the follow-up email</span>
                  <Key size="sm" onClick={() => onFollowUp(e)} aria-label={`Set the follow-up email for ${e.title}`}>Set</Key>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {items.length > SHOWN && <Key size="sm" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${items.length - SHOWN} more`}</Key>}
    </>
  )

  if (collapsed) {
    return (
      <details className="bs-before is-fold">
        <summary><strong>Before these calls</strong><span>{left === 0 ? 'All done' : `${left} to do`}</span></summary>
        {list}
      </details>
    )
  }
  return (
    <section className="bs-up-ctx bs-before" aria-label="Before these calls">
      <div className="bs-up-ctx-h"><h3 className="bs-h3">Before these calls</h3><span className="bs-lbl">{left === 0 ? 'All done' : `${left} to do`}</span></div>
      {list}
    </section>
  )
}
