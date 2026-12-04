import React, { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useOrgSafe } from '../contexts/OrgContext'
import { botsApi } from '../services/api'
import { PLATFORM_LABEL, runTitle } from '../services/botView'
import { Key, Signal, Switch, TitleRule } from '../components/bench'
import BotReceipt, { ArchiveAction } from '../components/bot/BotReceipt'
import useArchiveSelection from '../components/bot/useArchiveSelection'
import BotNavigation from '../components/bot/BotNavigation'

const status = { completed: 'Completed', failed: 'Failed', timeout: 'Timed out', stopped: 'Stopped' }
const stamp = iso => new Date(iso).toLocaleString(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

export default function BotArchive() {
  const ctx = useOrgSafe()
  if (!ctx?.org?.id || !['owner', 'admin'].includes(ctx.myRole)) return <p>Workspace owners and admins can manage the run archive.</p>
  return <History key={ctx.org.id} orgId={ctx.org.id} />
}

function History({ orgId }) {
  const [filter, setFilter] = useState('archived')
  const [page, setPage] = useState(0)
  const [version, reload] = useState(0)
  const [result, setResult] = useState(null)
  const [run, open] = useState(null)
  const [error, setError] = useState(false)
  const refresh = () => { open(null); reload(n => n + 1) }
  const selection = useArchiveSelection(orgId, filter === 'all' ? result?.sessions || [] : [], refresh)
  useEffect(() => {
    let active = true
    setResult(null)
    setError(false)
    botsApi.archive(orgId, page, filter === 'all').then(data => {
      if (!active) return
      if (page && !data.sessions.length) setPage(page - 1)
      else setResult(data)
    }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [orgId, page, filter, version])
  return <div className="bs-bot">
    <TitleRule title="Run archive" />
    <BotNavigation />
    <p className="bs-bot-note">Workspace runs, newest request first. Archiving hides a run from Last runs for everyone. Restoring makes it eligible to appear there again.</p>
    <Switch label="Show runs" value={filter} onChange={v => { setPage(0); setFilter(v) }}
      options={[{ value: 'archived', label: 'Archived' }, { value: 'all', label: 'All finished runs' }]} />
    {filter === 'all' && selection.controls}
    {error ? <p role="alert">Could not load runs. <Key size="sm" onClick={refresh}>Retry</Key></p>
      : !result ? <p role="status">Loading runs…</p>
      : !result.sessions.length ? <p>{filter === 'all' ? 'No finished runs yet.' : 'No archived runs yet. Choose Archive run in Last runs or All finished runs.'}</p>
      : result.sessions.map(s => {
        const at = s.startedAt || s.endedAt || s.createdAt
        return <article className="bs-archive-row" key={s.sessionId}>
          <div>{selection.checkbox(s)}<strong>{s.meetingId ? <Link to={'/meetings/' + s.meetingId}>{runTitle(s)}</Link> : runTitle(s)}</strong>
            <small>{PLATFORM_LABEL[s.platform]} · {s.startedAt ? 'Started' : s.endedAt ? 'Ended' : 'Requested'} <time dateTime={at}>{stamp(at)}</time></small>
            {s.archivedAt && <small>Archived <time dateTime={s.archivedAt}>{stamp(s.archivedAt)}</time></small>}
          </div>
          <Signal tone={s.status === 'completed' ? 'mint' : s.status === 'stopped' ? 'off' : 'brand'}>{status[s.status]}</Signal>
          <div><Link className="bs-key sm" to={`/bot/live/${s.sessionId}`}>Open room</Link>{' '}
            <Key size="sm" onClick={() => open(s)}>Receipt</Key>{' '}<ArchiveAction run={s} onChanged={refresh} disabled={selection.busy} /></div>
        </article>
      })}
    {result && (page > 0 || result.more) && <p>
      <Key size="sm" disabled={!page} onClick={() => setPage(page - 1)}>Newer</Key> Page {page + 1}{' '}
      <Key size="sm" disabled={!result.more} onClick={() => setPage(page + 1)}>Older</Key>
    </p>}
    <BotReceipt sessionId={run?.sessionId} run={run} onClose={() => open(null)} onChanged={refresh} />
  </div>
}
