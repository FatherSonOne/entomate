import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SkeletonRows } from '../PageSkeleton'
import { Link } from 'react-router-dom'
import { meetingsApi } from '../../services/api'
import cache from '../../services/apiCache'
import { useToast } from '../vc/ToastProvider'
import { Key, Led, Section, Signal, Toggle } from '../bench'
import {
  addRecipients, canEdit, draftFrom, isCorrection, letterParts, normalizeFollowUp, patchFrom, recipientLabel,
  NO_MEETING_FOLLOW_UP, sendBlocker, sendingView, SOURCE_LABEL,
  type FollowUpData, type FollowUpInclude, type FollowUpItem, type LetterDraft, type Recipient,
} from '../../services/followUpView'

/**
 * Follow-up tab on the meeting page (Slate pick C "Letter", 2026-11-23).
 * The email is drawn as the letter itself. Edit turns every part of it into a
 * field (the notetaker gets names and words wrong) and holds the auto-send
 * while you type; Save keeps the edited words as what gets sent. Editing one
 * that already went out makes a corrected version, sent only on request; the
 * sent one is kept. It goes out on its own 2 hours after the meeting unless
 * someone edits or stops it; the Sending block says when. Data: GET/PUT /api/meetings/:id/follow-up,
 * POST .../send, .../stop and .../discard, PUT /api/meetings/follow-up/auto-send.
 */

interface ToastApi {
  success: (title: string, message?: string) => void
  error: (title: string, message?: string) => void
}

interface FollowUpPatch {
  recipients?: Recipient[]
  subject?: string
  opening?: string
  signoff?: string
  include?: Partial<FollowUpInclude>
  body?: { summary: string; decisions: string[]; items: FollowUpItem[] } | null
  nextMeeting?: { title: string; when: string | null } | null
}

export interface FollowUpState {
  data: FollowUpData | null
  loading: boolean
  loadError: string | null
  retry: () => Promise<void>
  busy: 'save' | 'send' | 'stop' | 'auto' | 'discard' | null
  save: (patch: FollowUpPatch) => Promise<boolean>
  send: () => Promise<boolean>
  stop: () => Promise<boolean>
  setAutoSend: (enabled: boolean) => Promise<void>
  /** The letter being edited, or null when it is not. */
  draft: LetterDraft | null
  editing: boolean
  startEdit: () => void
  setDraft: (next: LetterDraft) => void
  cancelEdit: () => void
  saveDraft: () => Promise<void>
  /** Throw away an unsent correction; the sent version comes back. */
  discard: () => Promise<boolean>
}

/** The server's own words when it gave any (409/422), else the client's. */
function errorText(err: unknown): string {
  const e = err as { message?: string; originalError?: { response?: { data?: { error?: unknown } } } }
  const own = e?.originalError?.response?.data?.error
  return typeof own === 'string' && own ? own : e?.message || 'Something went wrong.'
}

/**
 * Loads the follow-up once the meeting has minutes. While one is scheduled it
 * reads again shortly after its send time so the tab flips to Sent.
 */
export function useFollowUp(meetingId: string, ready: boolean): FollowUpState {
  const toast = useToast() as ToastApi
  const [data, setData] = useState<FollowUpData | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState<FollowUpState['busy']>(null)
  const [draft, setDraftState] = useState<LetterDraft | null>(null)
  const path = `/meetings/${meetingId}/follow-up`
  const scope = useRef({ meetingId, ready, active: false, read: 0, writes: 0 })
  const isCurrent = useCallback((s: typeof scope.current) => s.active && scope.current === s, [])

  // Retire the previous meeting before paint, including its pending callbacks.
  useLayoutEffect(() => {
    const current = { meetingId, ready, active: true, read: 0, writes: 0 }
    scope.current = current
    setData(null)
    setLoadError(null)
    setLoading(false)
    setBusy(null)
    setDraftState(null)
    return () => { current.active = false }
  }, [meetingId, ready])

  const load = useCallback(async (quiet = false) => {
    const current = scope.current
    if (!isCurrent(current) || current.meetingId !== meetingId || !current.ready) return
    const request = ++current.read
    const latest = (): boolean => isCurrent(current) && current.read === request && current.writes === 0
    if (!quiet) setLoading(true)
    try {
      cache.invalidate(path)
      const reply = await meetingsApi.followUp(meetingId)
      if (!latest()) return
      setData(normalizeFollowUp(reply))
      setLoadError(null)
    } catch (err) {
      if (latest()) setLoadError(errorText(err))
    } finally {
      if (latest()) setLoading(false)
    }
  }, [meetingId, path, isCurrent])

  const retry = useCallback(() => load(), [load])

  useEffect(() => { if (ready) load() }, [ready, load])

  const sendAt = data?.row?.status === 'scheduled' ? data.row.sendAt : null
  useEffect(() => {
    if (!sendAt) return undefined
    const wait = new Date(sendAt).getTime() - Date.now() + 90 * 1000
    if (!Number.isFinite(wait) || wait > 30 * 60 * 1000) return undefined
    const t = window.setTimeout(() => load(true), Math.max(wait, 15 * 1000))
    return () => window.clearTimeout(t)
  }, [sendAt, load])

  const run = useCallback(async (kind: NonNullable<FollowUpState['busy']>, call: () => Promise<unknown>, done?: string): Promise<boolean> => {
    const current = scope.current
    if (!isCurrent(current) || current.meetingId !== meetingId || !current.ready) return false
    // Reads from before or during a mutation cannot restore its old snapshot.
    current.read++
    current.writes++
    setLoading(false)
    setBusy(kind)
    let recover = false
    let ok = false
    try {
      const reply = await call()
      if (!isCurrent(current)) return false
      cache.invalidate(path)
      setData(normalizeFollowUp(reply))
      setLoadError(null)
      if (done) toast.success(done)
      ok = true
    } catch (err) {
      if (!isCurrent(current)) return false
      toast.error(kind === 'send' ? 'Not sent' : 'Not saved', errorText(err))
      recover = true
    } finally {
      if (isCurrent(current)) {
        current.writes--
        current.read++
        setLoading(false)
        if (current.writes === 0) setBusy(null)
        if (recover) load(true)
      }
    }
    return ok
  }, [meetingId, path, toast, load, isCurrent])

  const save = useCallback((patch: FollowUpPatch) => run('save', () => meetingsApi.saveFollowUp(meetingId, patch)), [run, meetingId])
  const correcting = isCorrection(data?.row)
  const send = useCallback(
    () => run('send', () => meetingsApi.sendFollowUp(meetingId), correcting ? 'Corrected version sent' : 'Follow-up sent'),
    [run, meetingId, correcting],
  )
  const discard = useCallback(
    () => run('discard', () => meetingsApi.discardFollowUp(meetingId), 'Correction thrown away. The sent version stands.'),
    [run, meetingId],
  )

  // Edit: the whole letter becomes fields. A scheduled one is held at once so
  // the agent cannot send the old words while you type.
  const startEdit = useCallback(() => {
    if (!data?.row) return
    setDraftState(draftFrom(data))
    if (data.row.status === 'scheduled') void run('save', () => meetingsApi.saveFollowUp(meetingId, {}), 'Held. It waits for you now.')
  }, [data, run, meetingId])
  const cancelEdit = useCallback(() => setDraftState(null), [])
  const setDraft = useCallback((next: LetterDraft) => setDraftState(next), [])
  const wasSent = data?.row?.status === 'sent'
  const saveDraft = useCallback(async () => {
    if (!draft) return
    const ok = await run(
      'save',
      () => meetingsApi.saveFollowUp(meetingId, patchFrom(draft)),
      wasSent ? 'Saved as a corrected version. It goes when you press Send corrected version.' : 'Saved. This is what gets sent.',
    )
    if (ok) setDraftState(null)
  }, [draft, run, meetingId, wasSent])
  const stop = useCallback(() => run('stop', () => meetingsApi.stopFollowUp(meetingId), 'Stopped. It will not go out on its own.'), [run, meetingId])
  const setAutoSend = useCallback(async (enabled: boolean) => {
    const current = scope.current
    if (!isCurrent(current) || current.meetingId !== meetingId || !current.ready) return
    current.read++
    current.writes++
    setLoading(false)
    setBusy('auto')
    try {
      await meetingsApi.setFollowUpAutoSend(enabled)
      if (!isCurrent(current)) return
      setData((d) => (d ? { ...d, autoSend: enabled } : d))
    } catch (err) {
      if (isCurrent(current)) toast.error('Not saved', errorText(err))
    } finally {
      if (isCurrent(current)) {
        current.writes--
        current.read++
        setLoading(false)
        if (current.writes === 0) setBusy(null)
      }
    }
  }, [meetingId, toast, isCurrent])

  return {
    data, loading, loadError, retry, busy, save, send, stop, setAutoSend,
    draft, editing: draft !== null, startEdit, setDraft, cancelEdit, saveDraft, discard,
  }
}

/** One edit field. Multiline fields grow with their text. */
function Field({
  value, onChange, label, multiline, className, placeholder,
}: { value: string; onChange: (v: string) => void; label: string; multiline?: boolean; className?: string; placeholder?: string }): React.ReactElement {
  if (multiline) {
    return (
      <textarea
        aria-label={label}
        className={`bs-fu-ed bs-fu-ed-area ${className ?? ''}`}
        value={value}
        placeholder={placeholder}
        rows={Math.max(2, value.split('\n').length)}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }
  return (
    <input
      aria-label={label}
      className={`bs-fu-ed ${className ?? ''}`}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

/** The To line: one chip per person, × to remove, a field to add more. */
function ToLine({
  list, onChange, editable,
}: { list: Recipient[]; onChange: (next: Recipient[]) => void; editable: boolean }): React.ReactElement {
  const [typed, setTyped] = useState('')
  const [bad, setBad] = useState<string[]>([])
  const add = (): void => {
    if (!typed.trim()) return
    const out = addRecipients(list, typed)
    setBad(out.rejected)
    if (out.list.length !== list.length) onChange(out.list)
    setTyped(out.rejected.join(', '))
  }
  return (
    <div className="bs-fu-to">
      {list.length > 0 && (
        <div className="bs-fu-chips">
          {list.map((r) => (
            <span key={r.email} className="bs-fu-chip" title={r.email}>
              <span className="bs-fu-chip-name">{recipientLabel(r)}</span>
              <small>{SOURCE_LABEL[r.source]}</small>
              {editable && (
                <button
                  type="button"
                  aria-label={`Remove ${recipientLabel(r)}`}
                  onClick={() => onChange(list.filter((x) => x.email !== r.email))}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      {editable && (
        <input
          className="bs-fu-add"
          aria-label="Add a person by email"
          placeholder={list.length ? '+ Add' : 'Add an email'}
          value={typed}
          onChange={(e) => { setTyped(e.target.value); setBad([]) }}
          onBlur={add}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() } }}
        />
      )}
      {!editable && list.length === 0 && <span className="bs-sub">Nobody yet</span>}
      {bad.length > 0 && <span className="bs-fu-bad" role="alert">Not an email: {bad.join(', ')}</span>}
    </div>
  )
}

/** The edit bar above the letter: Edit, or Cancel + Save while editing. */
function EditBar({ state }: { state: FollowUpState }): React.ReactElement | null {
  const data = state.data
  const row = data?.row
  if (!data || !row || !canEdit(data)) return null
  if (!state.editing) {
    const sent = row.status === 'sent'
    return (
      <div className="bs-fu-bar">
        <span className="bs-sub">
          {sent ? 'Spotted a wrong word? Edit it and send a corrected version.' : 'Spotted a wrong word or name? Fix it before it goes.'}
        </span>
        <Key size="sm" onClick={state.startEdit} disabled={state.busy !== null}>
          {sent ? 'Edit and correct' : 'Edit'}
        </Key>
      </div>
    )
  }
  const saving = state.busy === 'save'
  return (
    <div className="bs-fu-bar bs-fu-bar-on" role="group" aria-label="Editing the follow-up">
      <span className="bs-sub">
        <Led tone="brand" />
        {row.status === 'sent' ? 'Editing a corrected version. The sent one is kept.' : 'Editing. It will not send on its own.'}
      </span>
      <span className="bs-fu-bar-keys">
        <Key size="sm" onClick={state.cancelEdit} disabled={saving}>Cancel</Key>
        <Key size="sm" variant="primary" onClick={() => { void state.saveDraft() }} disabled={state.busy !== null}>
          {saving ? 'Saving' : 'Save changes'}
        </Key>
      </span>
    </div>
  )
}

/** The letter while editing: every part is a field. */
function LetterEditor({ state, draft }: { state: FollowUpState; draft: LetterDraft }): React.ReactElement {
  const inc = state.data?.row?.include
  const set = (patch: Partial<LetterDraft>): void => state.setDraft({ ...draft, ...patch })
  const setDecision = (i: number, v: string): void => set({ decisions: draft.decisions.map((d, n) => (n === i ? v : d)) })
  const setItem = (i: number, patch: Partial<FollowUpItem>): void =>
    set({ items: draft.items.map((it, n) => (n === i ? { ...it, ...patch } : it)) })
  return (
    <>
      <div className="bs-fu-hdr">
        <span className="bs-lbl bs-fu-to-lbl">To</span>
        <ToLine list={draft.recipients} editable onChange={(recipients) => set({ recipients })} />
        <span className="bs-lbl">Subject</span>
        <Field label="Subject" value={draft.subject} onChange={(subject) => set({ subject })} className="bs-fu-subject" />
      </div>
      <div className="bs-fu-letter bs-fu-editing">
        <Field label="Opening" multiline value={draft.opening} onChange={(opening) => set({ opening })} />
        {inc?.summary && (
          <>
            <h4>Summary</h4>
            <Field label="Summary" multiline value={draft.summary} onChange={(summary) => set({ summary })} />
          </>
        )}
        {inc?.decisions && (
          <>
            <h4>Decided</h4>
            <ul className="bs-fu-dec">
              {draft.decisions.map((d, i) => (
                // eslint-disable-next-line react/no-array-index-key -- rows are edited in place; text is the thing that changes
                <li key={i} className="bs-fu-edrow">
                  <span className="bs-fu-tick" aria-hidden="true" />
                  <Field label={`Decision ${i + 1}`} multiline value={d} onChange={(v) => setDecision(i, v)} />
                  <button type="button" className="bs-fu-x" aria-label={`Remove decision ${i + 1}`} onClick={() => set({ decisions: draft.decisions.filter((_, n) => n !== i) })}>×</button>
                </li>
              ))}
            </ul>
            <button type="button" className="bs-fu-addrow" onClick={() => set({ decisions: [...draft.decisions, ''] })}>+ Add a decision</button>
          </>
        )}
        {inc?.items && (
          <>
            <h4>Who is on what</h4>
            <div className="bs-fu-who bs-fu-who-head" aria-hidden="true"><span>Task</span><span>Who</span><span>When</span></div>
            {draft.items.map((it, i) => (
              // eslint-disable-next-line react/no-array-index-key -- rows are edited in place
              <div key={i} className="bs-fu-who bs-fu-who-ed">
                <Field label={`Task ${i + 1}`} multiline value={it.title} onChange={(title) => setItem(i, { title })} />
                <Field label={`Who is on task ${i + 1}`} value={it.owner ?? ''} placeholder="Unassigned" onChange={(owner) => setItem(i, { owner })} />
                <Field label={`When task ${i + 1} is due`} value={it.due ?? ''} placeholder="No date" onChange={(due) => setItem(i, { due })} className="bs-fu-d" />
                <button type="button" className="bs-fu-x" aria-label={`Remove task ${i + 1}`} onClick={() => set({ items: draft.items.filter((_, n) => n !== i) })}>×</button>
              </div>
            ))}
            <button type="button" className="bs-fu-addrow" onClick={() => set({ items: [...draft.items, { title: '', owner: null, due: null }] })}>+ Add a row</button>
            <p className="bs-fu-note">Changes here are for this email only. Tasks in the meeting keep their own owner and date.</p>
          </>
        )}
        {(inc?.next || draft.nextTitle) && (
          <>
            <h4>Next</h4>
            <div className="bs-fu-next-ed">
              <Field label="Next meeting" value={draft.nextTitle} placeholder="Next meeting (leave blank to drop it)" onChange={(nextTitle) => set({ nextTitle })} />
              <Field label="When the next meeting is" value={draft.nextWhen} placeholder="Fri 11 Dec, 15:00" onChange={(nextWhen) => set({ nextWhen })} className="bs-fu-d" />
            </div>
          </>
        )}
        <Field label="Sign-off" multiline value={draft.signoff} onChange={(signoff) => set({ signoff })} className="bs-fu-signoff" />
      </div>
    </>
  )
}

/** The letter: To, Subject, the opening (an agent wrote it), Decided, Who is on what, Next, sign-off. */
export function FollowUpLetter({ state }: { state: FollowUpState }): React.ReactElement {
  const data = state.data
  const loadStatus = state.loadError ? (
    <div className="bs-fu-wait" role="alert" aria-busy={state.loading}>
      <p className="bs-sub">{data?.row ? 'The follow-up could not be refreshed. Showing the last loaded draft.' : 'The follow-up could not be loaded.'}</p>
      <p className="bs-sub">{state.loadError}</p>
      <Key size="sm" onClick={state.retry} disabled={state.loading || state.busy !== null}>
        {state.loading ? 'Retrying…' : 'Retry'}
      </Key>
    </div>
  ) : null
  if (!data?.row && loadStatus) return loadStatus
  if (!data) return <SkeletonRows label="Loading follow-up" shape="text" count={3} />
  const row = data.row
  if (!row) return <p className="bs-sub bs-fu-wait">{data.noMeeting ? NO_MEETING_FOLLOW_UP : 'The follow-up is drafted as soon as the minutes are ready.'}</p>
  const editable = canEdit(data)
  const p = letterParts(data)
  const inc = row.include
  const sent = row.status === 'sent'
  return (
    <>
      {loadStatus}
      <EditBar state={state} />
    <article className={`bs-fu-paper${state.editing ? ' is-editing' : ''}`} aria-label="Follow-up email">
      {state.editing && state.draft ? <LetterEditor state={state} draft={state.draft} /> : (
        <>
      <div className="bs-fu-hdr">
        <span className="bs-lbl bs-fu-to-lbl">To</span>
        <ToLine list={row.recipients} editable={editable && !sent} onChange={(recipients) => { void state.save({ recipients }) }} />
        {row.leftOut.length > 0 && !sent && (
          <p className="bs-fu-left">
            <span>Left out, not in the call:</span>
            {row.leftOut.map((r) => (
              <span key={r.email} className="bs-fu-left-one">
                {recipientLabel(r)}
                {editable && (
                  <Key size="sm" disabled={state.busy !== null} onClick={() => { void state.save({ recipients: [...row.recipients, r] }) }} aria-label={`Add ${recipientLabel(r)} back`}>
                    Add back
                  </Key>
                )}
              </span>
            ))}
          </p>
        )}
        <span className="bs-lbl">Subject</span>
        <p className="bs-fu-ro bs-fu-subject">{row.subject}</p>
      </div>
      <div className="bs-fu-letter">
        {!row.editedAt && !sent && (
          <div className="bs-fu-ai"><Led tone="ai" />Opening written by Entomate · press Edit to change any of it</div>
        )}
        <p className="bs-fu-ro">{row.opening}</p>
        {inc.summary && p.summary && (<><h4>Summary</h4><p>{p.summary}</p></>)}
        {inc.decisions && p.decisions.length > 0 && (
          <>
            <h4>Decided</h4>
            <ul className="bs-fu-dec">{p.decisions.map((d, i) => <li key={`${i}-${d}`}><span className="bs-fu-tick" aria-hidden="true" />{d}</li>)}</ul>
          </>
        )}
        {inc.items && p.items.length > 0 && (
          <>
            <h4>Who is on what</h4>
            {p.items.map((i, n) => (
              <div key={`${n}-${i.title}`} className="bs-fu-who">
                <span>{i.title}</span><span className="bs-fu-o">{i.owner || 'Unassigned'}</span><span className="bs-fu-d">{i.due || ''}</span>
              </div>
            ))}
          </>
        )}
        {inc.next && row.nextMeeting && (
          <><h4>Next</h4><p>{row.nextMeeting.title}{row.nextMeeting.when ? ` · ${row.nextMeeting.when}` : ''}</p></>
        )}
        <p className="bs-fu-ro bs-fu-signoff">{row.signoff}</p>
        <p className="bs-fu-foot">Sent by Entomate. Replies go to you. Private notes are never included.</p>
      </div>
        </>
      )}
    </article>
    </>
  )
}

/** When it goes, in one block: the LED + word, the time, Stop. */
export function FollowUpSending({ state }: { state: FollowUpState }): React.ReactElement | null {
  const data = state.data
  if (!data) return null
  const v = sendingView(data)
  const blocker = data.row ? sendBlocker(data) : null
  return (
    <div className="bs-fu-auto" role="status">
      <Signal tone={v.tone}>{v.word}</Signal>
      {v.time && <div className="bs-fu-big">{v.time}</div>}
      <p className="bs-sub">{v.sub}</p>
      {blocker && data.row && !['sent', 'sending'].includes(data.row.status) && blocker !== 'Add at least one person.' && (
        <p className="bs-sub bs-fu-why">{blocker}</p>
      )}
      {v.canStop && data.canSend && (
        <div className="bs-fu-keys">
          <Key size="sm" onClick={state.stop} disabled={state.busy !== null}>{state.busy === 'stop' ? 'Stopping' : 'Stop'}</Key>
        </div>
      )}
      {isCorrection(data.row) && data.canSend && !state.editing && (
        <div className="bs-fu-keys">
          <Key size="sm" variant="danger" onClick={() => { void state.discard() }} disabled={state.busy !== null}>
            {state.busy === 'discard' ? 'Throwing away' : 'Throw away correction'}
          </Key>
        </div>
      )}
    </div>
  )
}

const INCLUDES: { key: keyof FollowUpInclude; label: string }[] = [
  { key: 'decisions', label: 'Decisions' },
  { key: 'items', label: 'Who is on what' },
  { key: 'next', label: 'Next meeting' },
  { key: 'summary', label: 'Summary' },
  { key: 'copy', label: 'Send me a copy' },
]

/** Include ticks and the per-person switch. */
export function FollowUpOptions({ state }: { state: FollowUpState }): React.ReactElement | null {
  const data = state.data
  if (!data?.row) return null
  const row = data.row
  // On a sent one the ticks change with a correction, so only while editing.
  const editable = canEdit(data) && (row.status !== 'sent' || state.editing)
  return (
    <>
      <div>
        <Section title="Includes" level={3} />
        <div className="bs-fu-opts">
          {INCLUDES.filter((o) => o.key !== 'next' || row.nextMeeting || state.editing).map((o) => (
            <label key={o.key}>
              <input
                type="checkbox"
                className="bs-check"
                checked={row.include[o.key]}
                disabled={!editable || state.busy !== null}
                onChange={(e) => state.save({ include: { [o.key]: e.target.checked } })}
              />
              {o.label}
            </label>
          ))}
        </div>
      </div>
      <div>
        <Section title="Send on their own" level={3} />
        <div className="bs-fu-switch">
          <Toggle
            checked={data.autoSend}
            disabled={state.busy !== null}
            label="Send my follow-ups on their own"
            onChange={state.setAutoSend}
          />
          <span className="bs-sub">
            {data.autoSend ? 'On: follow-ups go 2 hours after meetings that have no calendar invite.' : 'Off: those follow-ups wait for Send now.'}
            {' '}Calendar meetings use the follow-up settings you pick in <Link to="/meetings?tab=upcoming">Upcoming</Link>; without them they wait for you.
          </span>
        </div>
      </div>
    </>
  )
}

/** The context column while the Follow-up tab is open. */
export function FollowUpContext({ state }: { state: FollowUpState }): React.ReactElement {
  const row = state.data?.row
  const list = row ? (row.status === 'sent' && row.sentTo.length ? row.sentTo : row.recipients) : []
  return (
    <div className="bs-mtg-context">
      <div>
        <Section title="Sending" level={3} />
        <FollowUpSending state={state} />
      </div>
      {row && (
        <div>
          <Section title={row.status === 'sent' ? 'Went to' : 'Goes to'} level={3} />
          <ul className="bs-fu-people">
            {list.map((r) => (
              <li key={r.email}><span>{recipientLabel(r)}</span><span className="bs-fu-mail">{r.email}</span></li>
            ))}
            {list.length === 0 && <li><span className="bs-sub">Add people in the To line.</span></li>}
          </ul>
        </div>
      )}
      <FollowUpOptions state={state} />
    </div>
  )
}

