/**
 * Follow-up email tab (Slate pick C "Letter", 2026-11-23): pure view logic.
 * Shapes the reply of GET /api/meetings/:id/follow-up and says what the
 * Sending block shows. No React, no API calls.
 */

import type { SignalTone } from '../components/bench'

export type FollowUpStatus = 'draft' | 'scheduled' | 'sending' | 'sent' | 'stopped' | 'failed'
export type RecipientSource = 'invite' | 'owner' | 'added'

export interface Recipient {
  name: string | null
  email: string
  source: RecipientSource
}

export interface FollowUpInclude {
  decisions: boolean
  items: boolean
  next: boolean
  summary: boolean
  copy: boolean
}

export interface NextMeeting {
  title: string
  start: string | null
  when: string | null
}

export interface FollowUpRow {
  id: string
  status: FollowUpStatus
  recipients: Recipient[]
  subject: string
  opening: string
  signoff: string
  include: FollowUpInclude
  nextMeeting: NextMeeting | null
  sendAt: string | null
  sentAt: string | null
  sentTo: Recipient[]
  error: string | null
  editedAt: string | null
  /** The letter as edited, or null to draw it from the minutes. */
  body: FollowUpParts | null
  /** Earlier sent versions, when this one is a correction. */
  history: SentVersion[]
  /** Invitees left out because the bot never saw them in the call. */
  leftOut: Recipient[]
}

export interface SentVersion {
  sentAt: string | null
  subject: string
}

export interface FollowUpItem {
  title: string
  owner: string | null
  due: string | null
}

export interface FollowUpParts {
  summary: string
  decisions: string[]
  items: FollowUpItem[]
}

export interface FollowUpData {
  /** Only background talk was recorded, so nothing is drafted. */
  noMeeting?: boolean
  row: FollowUpRow | null
  parts: FollowUpParts
  autoSend: boolean
  mailReady: boolean
  canSend: boolean
}

export const DEFAULT_INCLUDE: FollowUpInclude = { decisions: true, items: true, next: true, summary: false, copy: true }
export const MAX_RECIPIENTS = 20
export const NO_MEETING_FOLLOW_UP = 'No meeting took place, so there is no follow-up email.'
const STATUSES: ReadonlyArray<FollowUpStatus> = ['draft', 'scheduled', 'sending', 'sent', 'stopped', 'failed']
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/

type Loose = Record<string, unknown>
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)

function toRecipients(v: unknown): Recipient[] {
  if (!Array.isArray(v)) return []
  return v
    .map(obj)
    .filter((r) => EMAIL_RE.test(str(r.email)))
    .map((r) => ({
      name: strOrNull(r.name),
      email: str(r.email),
      source: (['invite', 'owner', 'added'] as const).find((s) => s === r.source) ?? 'added',
    }))
}

function toInclude(v: unknown): FollowUpInclude {
  const o = obj(v)
  const pick = (k: keyof FollowUpInclude): boolean => (typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_INCLUDE[k])
  return { decisions: pick('decisions'), items: pick('items'), next: pick('next'), summary: pick('summary'), copy: pick('copy') }
}

function toParts(v: unknown): FollowUpParts {
  const p = obj(v)
  return {
    summary: str(p.summary),
    decisions: Array.isArray(p.decisions) ? p.decisions.filter((d): d is string => typeof d === 'string' && d.trim() !== '') : [],
    items: Array.isArray(p.items)
      ? p.items.map(obj).filter((i) => str(i.title)).map((i) => ({ title: str(i.title), owner: strOrNull(i.owner), due: strOrNull(i.due) }))
      : [],
  }
}

function toRow(v: unknown): FollowUpRow | null {
  const r = obj(v)
  if (!str(r.id)) return null
  const status = STATUSES.find((s) => s === r.status) ?? 'draft'
  const nx = obj(r.next_meeting)
  return {
    id: str(r.id),
    status,
    recipients: toRecipients(r.recipients),
    subject: str(r.subject),
    opening: str(r.opening),
    signoff: str(r.signoff),
    include: toInclude(r.include),
    nextMeeting: str(nx.title) ? { title: str(nx.title), start: strOrNull(nx.start), when: strOrNull(nx.when) } : null,
    sendAt: strOrNull(r.send_at),
    sentAt: strOrNull(r.sent_at),
    sentTo: toRecipients(r.sent_to),
    leftOut: toRecipients(r.left_out).map((x) => ({ ...x, source: 'invite' as const })),
    error: strOrNull(r.error),
    editedAt: strOrNull(r.edited_at),
    body: r.body && typeof r.body === 'object' && !Array.isArray(r.body) ? toParts(r.body) : null,
    history: Array.isArray(r.history) ? r.history.map(obj).map((h) => ({ sentAt: strOrNull(h.sent_at), subject: str(h.subject) })) : [],
  }
}

/** Survives an empty or partial reply. */
export function normalizeFollowUp(reply: unknown): FollowUpData {
  const o = obj(reply)
  return {
    row: toRow(o.followUp),
    parts: toParts(o.parts),
    noMeeting: o.noMeeting === true,
    autoSend: o.autoSend !== false,
    mailReady: o.mailReady === true,
    canSend: o.canSend === true,
  }
}

/** "15:05" in the viewer's own time zone. */
export function clock(iso: string | null, timeZone?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone })
}

/** "Ana Ruiz" or the part of the email before the @. */
export function recipientLabel(r: Recipient): string {
  return r.name?.trim() || r.email.split('@')[0] || r.email
}

/** "Ana, Bo and Cy" / "Ana and 4 others". */
export function peopleLine(list: ReadonlyArray<Recipient>): string {
  const names = list.map((r) => recipientLabel(r).split(/\s+/)[0] ?? '')
  if (names.length === 0) return 'nobody yet'
  if (names.length === 1) return names[0] ?? ''
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names[0] ?? ''} and ${names.length - 1} others`
}

export interface SendingView {
  tone: SignalTone
  word: string
  /** The big mono time, or '' when there is none. */
  time: string
  sub: string
  /** Show the Stop key. */
  canStop: boolean
  /** A short word for the tab ("Sends 15:05", "Sent", "Draft"). */
  tabWord: string
}

/** What the Sending block says for this follow-up. Pure. */
export function sendingView(data: FollowUpData, timeZone?: string): SendingView {
  const row = data.row
  if (!row && data.noMeeting) {
    return { tone: 'off', word: 'No follow-up', time: '', sub: NO_MEETING_FOLLOW_UP, canStop: false, tabWord: '' }
  }
  if (!row) {
    return { tone: 'off', word: 'Waiting for the minutes', time: '', sub: 'The follow-up is drafted as soon as the minutes are ready.', canStop: false, tabWord: '' }
  }
  const n = row.status === 'sent' ? (row.sentTo.length || row.recipients.length) : row.recipients.length
  const copy = row.include.copy ? ' A copy goes to you.' : ''
  switch (row.status) {
    case 'scheduled':
      return {
        tone: 'ai', word: 'Agent will send', time: clock(row.sendAt, timeZone),
        sub: 'Sends on its own 2 hours after the meeting ends, unless you edit it or stop it.',
        canStop: true, tabWord: `Sends ${clock(row.sendAt, timeZone)}`,
      }
    case 'sending':
      return { tone: 'live', word: 'Sending', time: '', sub: `Going out to ${n} ${n === 1 ? 'person' : 'people'} now.`, canStop: false, tabWord: 'Sending' }
    case 'sent':
      return {
        tone: 'mint', word: 'Sent', time: clock(row.sentAt, timeZone),
        sub: `To ${peopleLine(row.sentTo.length ? row.sentTo : row.recipients)}.${row.include.copy ? ' A copy went to you.' : ''} Replies go to you.`,
        canStop: false, tabWord: 'Sent',
      }
    case 'stopped':
      return { tone: 'off', word: 'Stopped', time: '', sub: 'It will not go out on its own. Send now still works.', canStop: false, tabWord: 'Stopped' }
    case 'failed':
      return { tone: 'brand', word: 'Not sent', time: '', sub: row.error || 'The email could not be sent.', canStop: false, tabWord: 'Not sent' }
    default: {
      const prev = row.history[row.history.length - 1]
      if (prev) {
        const at = clock(prev.sentAt, timeZone)
        return {
          tone: 'brand', word: 'Correction held', time: '',
          sub: `The first version went out${at ? ` at ${at}` : ''}. Your corrected version goes only when you press Send corrected version.`,
          canStop: false, tabWord: 'Correction',
        }
      }
      let sub = `Ready when you are.${copy}`
      if (!row.recipients.length) sub = 'Add who gets it, then press Send now.'
      else if (row.editedAt) sub = 'You edited it, so it waits for you. Press Send now when it reads right.'
      else if (!data.autoSend) sub = `Sending on its own is off, so it waits for you.${copy}`
      return { tone: 'brand', word: row.editedAt ? 'Held for you' : 'Draft ready', time: '', sub, canStop: false, tabWord: 'Draft' }
    }
  }
}

/** Why Send now is off, or null when it can be pressed. */
export function sendBlocker(data: FollowUpData): string | null {
  const row = data.row
  if (!row) return 'The minutes are not ready yet.'
  if (row.status === 'sent' || row.status === 'sending') return 'It has already gone out.'
  if (!data.canSend) return 'Only the person it is sent for, or a workspace admin, can send it.'
  if (!data.mailReady) return 'Email is not set up on the server.'
  if (!row.recipients.length) return 'Add at least one person.'
  return null
}

/** Editable by the people who may send it, except in the seconds it is going out. Editing a sent one makes a correction. */
export function canEdit(data: FollowUpData): boolean {
  return Boolean(data.row && data.canSend && data.row.status !== 'sending')
}

/** A corrected version of a follow-up that already went out, not sent yet. */
export function isCorrection(row: FollowUpRow | null | undefined): boolean {
  return Boolean(row && row.history.length > 0 && row.status !== 'sent' && row.status !== 'sending')
}

/** What the letter says: the edited body when there is one, else the minutes. */
export function letterParts(data: FollowUpData): FollowUpParts {
  return data.row?.body ?? data.parts
}

/** The editable copy of the whole letter. */
export interface LetterDraft {
  recipients: Recipient[]
  subject: string
  opening: string
  summary: string
  decisions: string[]
  items: FollowUpItem[]
  nextTitle: string
  nextWhen: string
  signoff: string
}

export function draftFrom(data: FollowUpData): LetterDraft | null {
  const row = data.row
  if (!row) return null
  const p = letterParts(data)
  return {
    recipients: [...row.recipients],
    // A sent one is being corrected: say so in the subject (editable, like the rest).
    subject: row.status === 'sent' && !row.subject.startsWith('Corrected: ') ? `Corrected: ${row.subject}` : row.subject,
    opening: row.opening,
    summary: p.summary,
    decisions: [...p.decisions],
    items: p.items.map((i) => ({ ...i })),
    nextTitle: row.nextMeeting?.title ?? '',
    nextWhen: row.nextMeeting?.when ?? '',
    signoff: row.signoff,
  }
}

/** The PUT body for a draft: blank decisions and rows are dropped. */
export function patchFrom(d: LetterDraft): {
  recipients: Recipient[]; subject: string; opening: string; signoff: string
  body: FollowUpParts; nextMeeting: { title: string; when: string | null } | null
} {
  const t = (v: string | null | undefined): string => (v ?? '').trim()
  return {
    recipients: d.recipients,
    subject: t(d.subject),
    opening: t(d.opening),
    signoff: t(d.signoff),
    body: {
      summary: t(d.summary),
      decisions: d.decisions.map(t).filter(Boolean),
      items: d.items
        .map((i) => ({ title: t(i.title), owner: t(i.owner) || null, due: t(i.due) || null }))
        .filter((i) => i.title),
    },
    nextMeeting: t(d.nextTitle) ? { title: t(d.nextTitle), when: t(d.nextWhen) || null } : null,
  }
}

/**
 * Parse what was typed in the To field ("Ana <ana@x.com>", "ana@x.com, bo@x.com")
 * and add the new ones. Returns the list and the parts that were not emails.
 */
export function addRecipients(list: ReadonlyArray<Recipient>, typed: string): { list: Recipient[]; rejected: string[] } {
  const out = [...list]
  const seen = new Set(out.map((r) => r.email.toLowerCase()))
  const rejected: string[] = []
  for (const raw of typed.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)) {
    const m = /^(.*?)\s*<([^>]+)>$/.exec(raw)
    const email = (m?.[2] ?? raw).trim()
    const name = m ? (m[1] ?? '').replace(/^"|"$/g, '').trim() || null : null
    if (!EMAIL_RE.test(email)) { rejected.push(raw); continue }
    if (seen.has(email.toLowerCase()) || out.length >= MAX_RECIPIENTS) continue
    seen.add(email.toLowerCase())
    out.push({ name, email, source: 'added' })
  }
  return { list: out, rejected }
}

export const SOURCE_LABEL: Record<RecipientSource, string> = { invite: 'Invite', owner: 'Owner', added: 'Added' }
