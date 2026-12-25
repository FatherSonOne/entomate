import { describe, it, expect } from 'vitest'
import {
  addRecipients, canEdit, clock, draftFrom, isCorrection, letterParts, normalizeFollowUp, patchFrom, peopleLine,
  sendBlocker, sendingView, type FollowUpData,
} from '../services/followUpView'

const reply = (row: Record<string, unknown> | null, extra: Record<string, unknown> = {}): FollowUpData => normalizeFollowUp({
  followUp: row && {
    id: 'f1', status: 'draft', subject: 'Follow-up: Q4', opening: 'Hi all', signoff: 'Thanks,\nFrank',
    recipients: [{ name: 'Ana Ruiz', email: 'ana@x.test', source: 'invite' }, { email: 'bo@x.test' }, { email: 'nope' }],
    include: { summary: true }, send_at: null, ...row,
  },
  parts: { summary: 'S', decisions: ['Ship', '', 3], items: [{ title: 'Brief', owner: 'Ana', due: 'Fri 27 Nov' }, { owner: 'x' }] },
  autoSend: true, mailReady: true, canSend: true, ...extra,
})

describe('normalizeFollowUp', () => {
  it('survives an empty reply', () => {
    expect(normalizeFollowUp(undefined)).toMatchObject({ row: null, parts: { decisions: [], items: [] }, autoSend: true, mailReady: false, canSend: false })
  })
  it('keeps valid recipients, fills include defaults and cleans parts', () => {
    const d = reply({})
    expect(d.row?.recipients.map((r) => r.email)).toEqual(['ana@x.test', 'bo@x.test'])
    expect(d.row?.recipients[1]?.source).toBe('added')
    expect(d.row?.include).toEqual({ decisions: true, items: true, next: true, summary: true, copy: true })
    expect(d.parts.decisions).toEqual(['Ship'])
    expect(d.parts.items).toHaveLength(1)
  })
})

describe('sendingView', () => {
  it('a scheduled one says the agent will send, with the time and Stop', () => {
    const v = sendingView(reply({ status: 'scheduled', send_at: '2026-11-23T15:05:00Z' }), 'UTC')
    expect(v).toMatchObject({ tone: 'ai', word: 'Agent will send', time: '15:05', canStop: true, tabWord: 'Sends 15:05' })
  })
  it('an edited draft is held for you', () => {
    expect(sendingView(reply({ edited_at: '2026-11-23T14:50:00Z' }))).toMatchObject({ tone: 'brand', word: 'Held for you' })
  })
  it('says why a draft waits when auto-send is off', () => {
    expect(sendingView(reply({}, { autoSend: false })).sub).toMatch(/off/)
  })
  it('sent shows who it went to', () => {
    const v = sendingView(reply({ status: 'sent', sent_at: '2026-11-23T15:05:00Z', sent_to: [{ name: 'Ana Ruiz', email: 'ana@x.test' }] }), 'UTC')
    expect(v).toMatchObject({ tone: 'mint', word: 'Sent', time: '15:05' })
    expect(v.sub).toMatch(/^To Ana\./)
  })
  it('failed shows the server error', () => {
    expect(sendingView(reply({ status: 'failed', error: 'Resend says no' })).sub).toBe('Resend says no')
  })
  it('no row yet: waits for the minutes', () => {
    expect(sendingView(reply(null)).word).toBe('Waiting for the minutes')
  })
})

describe('sendBlocker and canEdit', () => {
  it('lets a draft with people be sent and edited', () => {
    expect(sendBlocker(reply({}))).toBeNull()
    expect(canEdit(reply({}))).toBe(true)
  })
  it('blocks once sent, without permission, without mail or people', () => {
    expect(sendBlocker(reply({ status: 'sent' }))).toMatch(/already/)
    expect(canEdit(reply({ status: 'sent' }))).toBe(true) // edits become a corrected version
    expect(canEdit(reply({ status: 'sending' }))).toBe(false)
    expect(canEdit(reply({}, { canSend: false }))).toBe(false)
    expect(sendBlocker(reply({}, { canSend: false }))).toMatch(/admin/)
    expect(sendBlocker(reply({}, { mailReady: false }))).toMatch(/not set up/)
    expect(sendBlocker(reply({ recipients: [] }))).toMatch(/Add/)
  })
})

describe('addRecipients', () => {
  it('parses names and lists, skips duplicates, reports bad entries', () => {
    const out = addRecipients([{ name: null, email: 'ana@x.test', source: 'invite' }], 'Cy Lee <cy@x.test>, ANA@x.test; nope')
    expect(out.list.map((r) => r.email)).toEqual(['ana@x.test', 'cy@x.test'])
    expect(out.list[1]).toEqual({ name: 'Cy Lee', email: 'cy@x.test', source: 'added' })
    expect(out.rejected).toEqual(['nope'])
  })
})

describe('labels', () => {
  it('peopleLine and clock', () => {
    expect(peopleLine([])).toBe('nobody yet')
    expect(peopleLine([{ name: 'Ana Ruiz', email: 'a@x.test', source: 'invite' }, { name: null, email: 'bo@x.test', source: 'added' }])).toBe('Ana and bo')
    expect(clock('2026-11-23T09:07:00Z', 'UTC')).toBe('09:07')
    expect(clock(null)).toBe('')
  })
})

describe('editing the letter', () => {
  it('shows the edited body over the minutes', () => {
    expect(letterParts(reply({})).decisions).toEqual(['Ship'])
    const d = reply({ body: { summary: 'Fixed', decisions: ['Ship on Fri'], items: [] } })
    expect(letterParts(d)).toEqual({ summary: 'Fixed', decisions: ['Ship on Fri'], items: [] })
  })

  it('round-trips a draft and drops blank rows', () => {
    const d = draftFrom(reply({ next_meeting: { title: 'Weekly', when: 'Fri 11 Dec' } }))!
    expect(d.subject).toBe('Follow-up: Q4')
    expect(d.items).toEqual([{ title: 'Brief', owner: 'Ana', due: 'Fri 27 Nov' }])
    const patch = patchFrom({ ...d, decisions: ['Ship ', ''], items: [...d.items, { title: ' ', owner: 'x', due: null }], nextWhen: '' })
    expect(patch.body).toEqual({ summary: 'S', decisions: ['Ship'], items: [{ title: 'Brief', owner: 'Ana', due: 'Fri 27 Nov' }] })
    expect(patch.nextMeeting).toEqual({ title: 'Weekly', when: null })
    expect(patchFrom({ ...d, nextTitle: '' }).nextMeeting).toBeNull()
  })

  it('marks a correction of a sent one in the subject, once', () => {
    expect(draftFrom(reply({ status: 'sent' }))!.subject).toBe('Corrected: Follow-up: Q4')
    expect(draftFrom(reply({ status: 'sent', subject: 'Corrected: X' }))!.subject).toBe('Corrected: X')
  })

  it('a held correction says the first version went and waits for you', () => {
    const d = reply({ history: [{ sent_at: '2026-12-04T12:17:00Z', subject: 'Follow-up: Q4' }] })
    expect(isCorrection(d.row)).toBe(true)
    const v = sendingView(d, 'UTC')
    expect(v.word).toBe('Correction held')
    expect(v.sub).toContain('12:17')
    expect(v.tabWord).toBe('Correction')
    expect(isCorrection(reply({ status: 'sent', history: [{ sent_at: null }] }).row)).toBe(false)
  })
})

it('says there is no follow-up when no meeting took place, instead of waiting', () => {
  expect(sendingView(normalizeFollowUp({ followUp: null, noMeeting: true })).word).toBe('No follow-up')
  expect(sendingView(normalizeFollowUp({ followUp: null })).word).toBe('Waiting for the minutes')
})
