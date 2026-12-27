import { afterEach, describe, expect, it, vi } from 'vitest'
import { framedByGoogle, meetingCode, onConnected, sendToPanel } from './meetPanel'

const HANDOFF = { type: 'entomate:meet-panel-connected', tokenHash: 'hash' }

describe('meetingCode', () => {
  it('reads a Meet code and refuses anything else', () => {
    expect(meetingCode(' ABC-defg-hij ')).toBe('abc-defg-hij')
    for (const bad of ['', null, undefined, 'abc', 'abc-defg-hij?x=1', '../abc-defg-hij']) expect(meetingCode(bad)).toBeNull()
  })
})

describe('framedByGoogle', () => {
  it('goes by the outermost page', () => {
    expect(framedByGoogle(['https://meet.google.com'])).toBe(true)
    expect(framedByGoogle(['https://x.googleusercontent.com', 'https://meet.google.com'])).toBe(true)
    expect(framedByGoogle(['https://meet.google.com', 'https://evil.example'])).toBe(false)
    expect(framedByGoogle(['https://evilgoogle.com'])).toBe(false)
    expect(framedByGoogle(['http://meet.google.com'])).toBe(false)
    expect(framedByGoogle(undefined)).toBe(true)
  })
})

describe('the sign-in handoff', () => {
  const popup = window
  const post = (init: MessageEventInit): void => { window.dispatchEvent(new MessageEvent('message', init)) }

  afterEach(() => { Object.defineProperty(window, 'opener', { value: null, configurable: true, writable: true }) })

  it('takes a code only from its own window on its own site', () => {
    const receive = vi.fn()
    const stop = onConnected(popup, receive)
    post({ data: HANDOFF, origin: 'https://evil.example', source: popup })
    post({ data: HANDOFF, origin: window.location.origin, source: null })
    post({ data: { ...HANDOFF, tokenHash: 7 }, origin: window.location.origin, source: popup })
    post({ data: null, origin: window.location.origin, source: popup })
    expect(receive).not.toHaveBeenCalled()
    post({ data: HANDOFF, origin: window.location.origin, source: popup })
    expect(receive).toHaveBeenCalledExactlyOnceWith('hash')
    stop()
    post({ data: HANDOFF, origin: window.location.origin, source: popup })
    expect(receive).toHaveBeenCalledTimes(1)
  })

  it('sends the code to this site only, and says when the panel is gone', () => {
    expect(sendToPanel('hash')).toBe(false)
    const postMessage = vi.fn()
    Object.defineProperty(window, 'opener', { value: { closed: false, postMessage }, configurable: true, writable: true })
    expect(sendToPanel('hash')).toBe(true)
    expect(postMessage).toHaveBeenCalledWith(HANDOFF, window.location.origin)
  })
})
