import { describe, test, expect } from 'vitest'
import { QUIET_WARN_MS, quietWarning } from '../services/botView'

const T0 = Date.parse('2026-11-22T15:00:00Z')
const iso = (ms: number): string => new Date(ms).toISOString()
const base = { startedAt: iso(T0), lastLineAt: null, watchingSince: iso(T0 - 3600_000), captionsOn: true, paused: false }

describe('quietWarning', () => {
  test('warns after ten minutes with no captions while recording', () => {
    expect(quietWarning(base, T0 + QUIET_WARN_MS - 1)).toBeNull()
    expect(quietWarning(base, T0 + 11 * 60_000)).toMatch(/No words have reached Entomate since .* \(11 minutes\)/)
  })
  test('a caption line resets the clock; a restart of the server too', () => {
    expect(quietWarning({ ...base, lastLineAt: iso(T0 + 5 * 60_000) }, T0 + 14 * 60_000)).toBeNull()
    expect(quietWarning({ ...base, watchingSince: iso(T0 + 5 * 60_000) }, T0 + 14 * 60_000)).toBeNull()
  })
  test('after words, says when someone was last heard', () => {
    const msg = quietWarning({ ...base, lastLineAt: iso(T0 + 60_000) }, T0 + 13 * 60_000)
    expect(msg).toMatch(/^Nothing heard since .* \(12 minutes\)/)
  })
  test('a bot sent the night before counts from when it started recording, not the send', () => {
    // Sent 11 h earlier: the warning only depends on startedAt (recording start), passed by the view.
    const msg = quietWarning({ ...base, watchingSince: iso(T0 - 8 * 3600_000) }, T0 + 15 * 60_000)
    expect(msg).toMatch(/\(15 minutes\)/)
  })
  test('never warns while not recording, or when captions are off', () => {
    expect(quietWarning({ ...base, paused: true }, T0 + 20 * 60_000)).toBeNull()
    expect(quietWarning({ ...base, captionsOn: false }, T0 + 20 * 60_000)).toBeNull()
    expect(quietWarning({ ...base, captionsOn: null }, T0 + 20 * 60_000)).toBeNull()
  })
})
