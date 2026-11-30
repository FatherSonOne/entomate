import { describe, expect, test } from 'vitest'
import { botNoticesToShow, botStatusNotice, type BotSessionView } from '../services/botView'

const run = (over: Partial<BotSessionView> = {}): BotSessionView => ({
  sessionId: 's-1', meetingId: 'm-1', title: 'Partner sync', platform: 'meet', status: 'joining',
  phase: 'joining', joinAt: null, startedAt: null, endedAt: null, launchedBy: 'me', autoJoin: false,
  recording: null, captionsOn: true, lobbySince: null, failure: null, meetingReady: false, marks: [], debrief: null,
  ...over,
})

describe('botStatusNotice', () => {
  test('names each state the person cares about', () => {
    expect(botStatusNotice(run())?.key).toBe('joining')
    expect(botStatusNotice(run({ lobbySince: '2026-11-30T14:20:00Z' }))).toMatchObject({ key: 'lobby', color: 'amber' })
    expect(botStatusNotice(run({ lobbySince: '2026-11-30T14:20:00Z' }))?.message).toMatch(/admit “Meet Mate”/)
    expect(botStatusNotice(run({ phase: 'live' }))?.key).toBe('in_call')
    expect(botStatusNotice(run({ phase: 'live', recording: true }))?.key).toBe('recording')
    expect(botStatusNotice(run({ phase: 'live', recording: false }))?.key).toBe('not_recording')
    expect(botStatusNotice(run({ phase: 'processing' }))?.key).toBe('left')
    expect(botStatusNotice(run({ phase: 'failed', failure: 'Nobody admitted the bot from the lobby within 40 minutes.' }))?.message)
      .toBe('Nobody admitted the bot from the lobby within 40 minutes.')
    expect(botStatusNotice(run({ phase: 'scheduled' }))).toBeNull()
    expect(botStatusNotice(run({ phase: 'ready' }))).toBeNull()
  })
})

describe('botNoticesToShow', () => {
  test('the first check only records where things stand', () => {
    const { notices, next } = botNoticesToShow([run({ lobbySince: 'x' })], null, 'me')
    expect(notices).toHaveLength(0)
    expect(next.get('s-1')).toBe('lobby')
  })

  test('a change or a new bot becomes one update; no change stays quiet', () => {
    const first = botNoticesToShow([run()], null, 'me').next
    const second = botNoticesToShow([run({ lobbySince: 'x' }), run({ sessionId: 's-2' })], first, 'me')
    expect(second.notices.map((n) => [n.sessionId, n.notice.key])).toEqual([['s-1', 'lobby'], ['s-2', 'joining']])
    const third = botNoticesToShow([run({ lobbySince: 'x' }), run({ sessionId: 's-2' })], second.next, 'me')
    expect(third.notices).toHaveLength(0)
    const fourth = botNoticesToShow([run({ phase: 'live', recording: true }), run({ sessionId: 's-2' })], third.next, 'me')
    expect(fourth.notices.map((n) => n.notice.key)).toEqual(['recording'])
  })

  test("someone else's bot stays quiet", () => {
    const first = botNoticesToShow([run({ launchedBy: 'them' })], null, 'me').next
    expect(botNoticesToShow([run({ launchedBy: 'them', phase: 'live' })], first, 'me').notices).toHaveLength(0)
  })
})
