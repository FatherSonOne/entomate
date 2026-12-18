import { describe, expect, it, vi } from 'vitest'

vi.mock('../services/api', () => ({ pushApi: {} }))
import { isAppleMobile, pushSupport } from '../services/pushNotify'

const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1' }
const ipadDesktopUA = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', maxTouchPoints: 5 }
const chrome = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36' }

describe('pushSupport', () => {
  it('iPhone in Safari must add to Home Screen first; from the Home Screen it can turn on', () => {
    expect(pushSupport({ nav: iphone, standalone: false, hasPush: false, permission: null })).toBe('needs_home_screen')
    expect(pushSupport({ nav: iphone, standalone: true, hasPush: true, permission: 'default' })).toBe('off')
  })
  it('an iPad that reports a Mac is still Apple mobile', () => {
    expect(isAppleMobile(ipadDesktopUA)).toBe(true)
    expect(isAppleMobile(chrome)).toBe(false)
  })
  it('a blocked or push-less browser says so', () => {
    expect(pushSupport({ nav: chrome, standalone: false, hasPush: true, permission: 'denied' })).toBe('blocked')
    expect(pushSupport({ nav: chrome, standalone: false, hasPush: false, permission: null })).toBe('unsupported')
  })
})

describe('testResultNote', () => {
  it('says what the push service answered', async () => {
    const { testResultNote } = await import('../services/pushNotify')
    expect(testResultNote({ sent: 1 })).toMatch(/Test sent/)
    expect(testResultNote({ sent: 0, failures: [{ status: 404, host: 'fcm.googleapis.com', body: 'gone' }] })).toMatch(/404, fcm.googleapis.com/)
    expect(testResultNote({ sent: 0 })).toMatch(/Turn off, then Turn on/)
  })
})
