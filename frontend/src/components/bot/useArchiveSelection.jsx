import React, { useEffect, useState } from 'react'
import { Key } from '../bench'
import { botsApi } from '../../services/api'
import { runTitle } from '../../services/botView'
import { finishedRun } from './BotReceipt'

export default function useArchiveSelection(orgId, rows, refresh) {
  const [picked, pick] = useState([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const eligible = rows.filter(s => finishedRun(s) && !s.archivedAt)
  const ids = eligible.map(s => s.sessionId)
  const selected = picked.filter(id => ids.includes(id))
  const failures = eligible.filter(s => ['failed', 'stopped'].includes(s.status)).map(s => s.sessionId)
  useEffect(() => { pick([]); setNotice('') }, [orgId])
  // Drop selections that leave the page, even if they later return on a refresh.
  const visible = ids.join(',')
  useEffect(() => {
    const current = new Set(visible.split(','))
    pick(prev => prev.every(id => current.has(id)) ? prev : prev.filter(id => current.has(id)))
  }, [visible])
  const choose = next => { setNotice(''); pick(next) }
  const archive = async () => {
    if (!selected.length || busy) return
    setBusy(true)
    try {
      const { archivedIds } = await botsApi.archiveMany(orgId, selected)
      const count = archivedIds.length
      const skipped = selected.length - count
      pick([])
      setNotice(`Archived ${count} ${count === 1 ? 'run' : 'runs'}.` +
        (skipped ? ` Skipped ${skipped} already archived or unavailable.` : ''))
      refresh(archivedIds)
    } catch {
      setNotice('Could not confirm the archive update. Refresh or retry.')
    } finally { setBusy(false) }
  }
  return {
    busy,
    controls: <>
      {ids.length > 0 && <div className="bs-archive-tools" role="group" aria-label="Archive runs on this page">
        <Key size="sm" disabled={busy} onClick={() => choose(ids)}>Select all finished</Key>
        {failures.length > 0 && <Key size="sm" disabled={busy} onClick={() => choose(failures)}>Select failed and stopped</Key>}
        {selected.length > 0 && <>
          <Key size="sm" disabled={busy} onClick={() => choose([])}>Clear selection</Key>
          <Key size="sm" disabled={busy} onClick={archive}>{busy ? 'Archiving…' : `Archive selected (${selected.length})`}</Key>
          <small>Hides selected runs for the workspace. Restore them in Run archive.</small>
        </>}
      </div>}
      {notice && <p role="status" className="bs-bot-note">{notice}</p>}
    </>,
    checkbox: s => ids.includes(s.sessionId) && <input type="checkbox" className="bs-archive-check"
      aria-label={`Select ${runTitle(s)}, ${s.status}, ${new Date(s.startedAt || s.endedAt || s.createdAt || s.joinAt).toLocaleString()}`}
      disabled={busy} checked={selected.includes(s.sessionId)}
      onChange={e => choose(e.target.checked ? [...selected, s.sessionId] : selected.filter(id => id !== s.sessionId))} />,
  }
}
