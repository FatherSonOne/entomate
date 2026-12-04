/**
 * How the workspace's bots have done over the last 30 days: how many got into the
 * meeting, the typical lobby wait, and the most common reasons the rest missed.
 */

import React, { useEffect, useState } from 'react'
import { Readout } from '../bench'
import { botsApi } from '../../services/api'

const minutes = (ms) => {
  if (ms == null) return '—'
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`
  return `${Math.round(ms / 60_000)} min`
}

export default function BotTrackRecord({ orgId, refreshKey }) {
  const [stats, setStats] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!orgId) return undefined
    let live = true
    botsApi.stats(orgId, 30)
      .then((res) => { if (live) { setStats(res?.stats || null); setFailed(false) } })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [orgId, refreshKey])

  if (failed || !stats || stats.sent === 0) return null
  return (
    <section className="bs-bot-record" aria-label="Bot track record, last 30 days">
      <Readout
        label="Got in · 30 days"
        value={stats.rate == null ? '—' : `${stats.rate}%`}
        context={`${stats.gotIn} of ${stats.sent} bot${stats.sent === 1 ? '' : 's'}${stats.missed ? `, ${stats.missed} missed` : ''}`}
      />
      <Readout
        label="Typical lobby wait"
        value={minutes(stats.medianLobbyMs)}
        context={stats.lobbyWaits ? `Across ${stats.lobbyWaits} admitted from a lobby` : 'No lobby waits yet'}
      />
      {stats.reasons.length > 0 && (
        <div className="bs-bot-record-why">
          <span className="bs-lbl">Why bots missed</span>
          <ul>
            {stats.reasons.map((r) => <li key={r.reason}>{r.reason} <span className="bs-bot-record-n">×{r.count}</span></li>)}
          </ul>
        </div>
      )}
    </section>
  )
}
