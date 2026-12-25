import { describe, expect, test } from 'vitest'
import { talkTime } from '../services/talkTime'

const words = (n: number): string => Array(n).fill('word').join(' ')

describe('talkTime', () => {
  test('adds up saved line lengths, longest first', () => {
    expect(talkTime([
      { atMs: 0, endMs: 10_000, speaker: 'Ana', text: 'a' },
      { atMs: 10_000, endMs: 40_000, speaker: 'Ben', text: 'b' },
    ])).toEqual([{ name: 'Ben', ms: 30_000, share: 75 }, { name: 'Ana', ms: 10_000, share: 25 }])
  })

  test('without an end time, a long silence is not counted as talking', () => {
    const [ana] = talkTime([
      { atMs: 0, speaker: 'Ana', text: words(10) },
      { atMs: 600_000, speaker: 'Ben', text: words(5) },
    ])
    expect(ana).toMatchObject({ name: 'Ana', ms: 4_000 })
  })

  test('says nothing for one voice or no transcript', () => {
    expect(talkTime([{ atMs: 0, endMs: 5, speaker: 'Ana', text: 'hi' }])).toEqual([])
    expect(talkTime(null)).toEqual([])
  })
})
