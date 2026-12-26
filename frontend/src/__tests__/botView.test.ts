import { describe, expect, test } from 'vitest'
import {
  activeMs, activeSignal, admitHelp, botNowRuns, botsOutLine, orderActive, pastOutcome, soFar, debriefToNotify, elapsedMs, formatElapsed, isDebriefDelayed, markSeen, phaseSignal, readSeen, runSignal, runTitle,
  type BotSessionView,
} from '../services/botView'

const NOW = Date.parse('2026-11-22T16:00:00Z')
const run = (over: Partial<BotSessionView>): BotSessionView => ({
  sessionId: 's1', meetingId: 'm1', title: null, platform: 'meet', status: 'completed', phase: 'ready',
  joinAt: null, startedAt: '2026-11-22T15:00:00Z', endedAt: '2026-11-22T15:24:00Z', launchedBy: 'u1',
  autoJoin: false, failure: null, meetingReady: true, marks: [], debrief: null, ...over,
})

describe('botView', () => {
  test('formats elapsed time as a clock', () => {
    expect(formatElapsed(1421000)).toBe('23:41')
    expect(formatElapsed(3725000)).toBe('1:02:05')
    expect(formatElapsed(-5)).toBe('00:00')
  })

  test('elapsed runs to now while live and stops at the end', () => {
    expect(elapsedMs({ startedAt: '2026-11-22T15:00:00Z', endedAt: null }, NOW)).toBe(3600000)
    expect(elapsedMs({ startedAt: '2026-11-22T15:00:00Z', endedAt: '2026-11-22T15:24:00Z' }, NOW)).toBe(1440000)
    // Sent the night before, admitted at 15:30: counts from admission.
    expect(elapsedMs({ startedAt: '2026-11-22T03:00:00Z', inCallAt: '2026-11-22T15:30:00Z', endedAt: null }, NOW)).toBe(1800000)
    expect(elapsedMs({ startedAt: null, endedAt: null }, NOW)).toBe(0)
  })

  test('titles fall back to the platform', () => {
    expect(runTitle({ title: null, platform: 'zoom' })).toBe('Zoom meeting')
    expect(runTitle({ title: 'Acme weekly', platform: 'meet' })).toBe('Acme weekly')
  })

  test('every phase is an LED plus a word', () => {
    expect(phaseSignal('live')).toEqual({ tone: 'live', word: 'Recording' })
    expect(phaseSignal('ready').tone).toBe('mint')
    expect(phaseSignal('failed').tone).toBe('brand')
  })

  test('selects an unseen debrief this person sent', () => {
    const sessions = [
      run({ sessionId: 'live', phase: 'live', endedAt: null }),
      run({ sessionId: 'other', launchedBy: 'u2' }),
      run({ sessionId: 'mine' }),
    ]
    expect(debriefToNotify(sessions, { userId: 'u1', seen: [], now: NOW })?.sessionId).toBe('mine')
    expect(debriefToNotify(sessions, { userId: 'u1', seen: ['mine'], now: NOW })).toBeNull()
  })

  test('skips stale, failed, and unsaved minutes', () => {
    const opts = { userId: 'u1', seen: [], now: NOW }
    expect(debriefToNotify([run({ endedAt: '2026-11-21T01:00:00Z' })], opts)).toBeNull()
    expect(debriefToNotify([run({ phase: 'failed' })], opts)).toBeNull()
    expect(debriefToNotify([run({ phase: 'stopped' })], opts)).toBeNull()
    expect(debriefToNotify([run({ phase: 'processing', meetingReady: false })], opts)).toBeNull()
    expect(debriefToNotify([run({ phase: 'ready', meetingReady: false })], opts)).toBeNull()
  })

  test('distinguishes delayed minutes from ongoing and completed work', () => {
    expect(isDebriefDelayed(run({ phase: 'processing' }), NOW)).toBe(true)
    expect(isDebriefDelayed(run({ phase: 'processing', endedAt: '2026-11-22T15:59:00Z' }), NOW)).toBe(false)
    expect(isDebriefDelayed(run({ phase: 'ready' }), NOW)).toBe(false)
  })

  test('seen list survives bad storage', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }
    markSeen(storage, 'a'); markSeen(storage, 'b'); markSeen(storage, 'a')
    expect(readSeen(storage)).toEqual(['a', 'b'])
    store.set('entomate.bot.debriefSeen', '{nope')
    expect(readSeen(storage)).toEqual([])
  })
})

describe('lobby signal', () => {
  test('says the bot is waiting to be admitted while it sits in the lobby', () => {
    expect(phaseSignal('joining', true).word).toBe('Waiting to be admitted')
    expect(phaseSignal('joining').word).toBe('Joining')
    expect(phaseSignal('live', true).word).toBe('Recording')
  })
})

describe('botNowRuns', () => {
  test('live, lobby, soon, writing and finished runs, each with a line in words', () => {
    const list = botNowRuns([
      run({ sessionId: 'live', phase: 'live', status: 'in_call', endedAt: null, recordingSince: '2026-11-22T15:00:30Z', heard: null }),
      run({ sessionId: 'lobby', phase: 'joining', status: 'joining', endedAt: null, lobbySince: '2026-11-22T15:58:00Z' }),
      run({ sessionId: 'soon', phase: 'scheduled', status: 'pending', endedAt: null, joinAt: '2026-11-22T16:30:00Z' }),
      run({ sessionId: 'later', phase: 'scheduled', status: 'pending', endedAt: null, joinAt: '2026-11-22T19:30:00Z' }),
      run({ sessionId: 'quiet', phase: 'stopped', endedAt: '2026-11-22T15:15:00Z', minutesOutcome: 'nothing_heard', inCallAt: '2026-11-22T15:00:00Z' }),
      run({ sessionId: 'old', phase: 'ready', endedAt: '2026-11-22T10:00:00Z' }),
    ], NOW)
    expect(list.map((r) => r.view.sessionId)).toEqual(['live', 'lobby', 'soon', 'quiet'])
    expect(list[0]).toMatchObject({ word: 'Recording', moving: true })
    expect(list[0]?.detail).toMatch(/nothing heard yet/)
    expect(list[1]?.detail).toMatch(/lobby/)
    expect(list[3]).toMatchObject({ word: 'Nobody spoke', moving: false })
  })
  test('minutes that failed say so', () => {
    expect(runSignal(run({ phase: 'failed', minutesOutcome: 'failed' }))).toEqual({ tone: 'brand', word: 'Minutes failed' })
  })
})

describe('the Bot page', () => {
  const live = run({ sessionId: 'live', phase: 'live', recording: true, endedAt: null, inCallAt: '2026-11-22T15:30:00Z', recordingSince: '2026-11-22T15:31:00Z' })
  const lobby = run({ sessionId: 'lobby', phase: 'joining', endedAt: null, lobbySince: '2026-11-22T15:56:00Z', platform: 'zoom' })
  const joining = run({ sessionId: 'joining', phase: 'joining', endedAt: null })

  test('puts the bot that needs someone first', () => {
    expect(orderActive([live, joining, lobby, run({})]).map((v) => v.sessionId)).toEqual(['lobby', 'joining', 'live'])
    expect(botsOutLine([])).toBe('No bot out')
    expect(botsOutLine([live])).toBe('1 bot out')
    expect(botsOutLine([live, lobby])).toBe('2 bots out · 1 is waiting')
    expect([live, lobby, joining].map((v) => activeSignal(v).word)).toEqual(['Recording', 'Waiting', 'Joining'])
    expect([live, lobby, joining].map((v) => activeMs(v, NOW))).toEqual([1800000, 240000, null])
  })

  test('so far: done, now and next', () => {
    expect(soFar(lobby, '2026-11-22T15:54:00Z').map((s) => [s.label, s.state])).toEqual([
      ['Sent by hand', 'done'], ['Reached Zoom', 'done'], ['In the lobby', 'now'], ['Let in', 'next'], ['Recording', 'next'],
    ])
    expect(soFar(live, null).at(-1)).toMatchObject({ label: 'Recording', state: 'now' })
  })

  test('says where to click in each app', () => {
    expect(admitHelp('zoom', 'Meet Mate')).toMatch(/Participants.*Meet Mate.*Admit/)
    expect(admitHelp('teams', 'Meet Mate')).toMatch(/People.*check mark/)
    expect(admitHelp('meet', 'Meet Mate')).toMatch(/People.*Admit/)
  })

  test('past bots: each ending has a word, a line and one key', () => {
    expect(pastOutcome(run({ missed: 'Nobody let the bot in', phase: 'failed', status: 'timeout' }))).toMatchObject({ word: 'Didn’t get in', line: 'Nobody let the bot in', key: { opens: 'receipt' } })
    expect(pastOutcome(run({}))).toMatchObject({ word: 'Minutes ready', key: { label: 'Minutes', opens: 'meeting' } })
    const debrief = { durationMs: 1_440_000, decisions: 0, actionItems: 0 } as BotSessionView['debrief']
    expect(pastOutcome(run({ debrief })).line).toBe('24 min · Nothing to follow up')
    expect(pastOutcome(run({ debrief: { ...debrief!, actionItems: 1 } })).line).toBe('24 min · 1 action item')
    expect(pastOutcome(run({ status: 'stopped', phase: 'stopped' }))).toMatchObject({ word: 'Stopped', line: 'Stopped before it recorded' })
  })
})
