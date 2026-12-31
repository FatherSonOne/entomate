import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { APP_ID, appLink, inNativeApp, installNativeShell, keepRecordingInBackground, providerReturnUrl, readAppReturn, saveToDownloads, SIGNED_IN_URL } from '../services/nativeShell'

type Returned = (result: { url: string }) => void
let returned: Returned | null = null
const parts: string[] = []
const plugin = {
  openSignIn: vi.fn(async () => {}),
  keepRecording: vi.fn(async () => {}),
  stopRecording: vi.fn(async () => {}),
  setBars: vi.fn(async () => {}),
  beginFile: vi.fn(async () => ({ id: 'f1' })),
  appendFile: vi.fn(async ({ data }: { data: string }) => { parts.push(data) }),
  finishFile: vi.fn(async () => {}),
  cancelFile: vi.fn(async () => {}),
  addListener: vi.fn((_event: string, cb: Returned) => { returned = cb }),
}

/** What Android hands over for the link a browser opened. */
const received = (link: string): string => link.replace(/^intent:/, `${APP_ID}:`).replace(/#Intent.*$/, '')

describe('in a browser', () => {
  test('nothing is native', async () => {
    expect(inNativeApp()).toBe(false)
    expect(await keepRecordingInBackground()).toBeNull()
    expect(providerReturnUrl('/dashboard')).toBe('/dashboard')
  })
})

describe('in the Android app', () => {
  const click = HTMLAnchorElement.prototype.click
  beforeEach(() => {
    vi.clearAllMocks()
    parts.length = 0
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: { EntomateShell: plugin } })
  })
  afterEach(() => {
    HTMLAnchorElement.prototype.click = click
    vi.unstubAllGlobals()
  })

  test('the return links survive the trip and name our package', () => {
    const link = appLink('open', { path: '/settings?s=connections&connected=true' })
    expect(link).toContain(`package=${APP_ID}`)
    expect(readAppReturn(received(link))).toEqual({ type: 'open', path: '/settings?s=connections&connected=true' })
    expect(readAppReturn(`${SIGNED_IN_URL}?code=a-b`)).toEqual({ type: 'signed-in', code: 'a-b' })
  })

  test('a link from another app cannot leave Entomate or run anything', () => {
    for (const path of ['https://evil.test', '//evil.test', 'javascript:alert(1)', '/auth/callback?code=x']) {
      expect(readAppReturn(received(appLink('open', { path })))).toBeNull()
    }
    expect(readAppReturn('https://evil.test/open?path=/dashboard')).toBeNull()
  })

  test('the recording service is held and let go', async () => {
    const release = await keepRecordingInBackground()
    expect(plugin.keepRecording).toHaveBeenCalledOnce()
    release?.()
    expect(plugin.stopRecording).toHaveBeenCalledOnce()
  })

  test('a big file is sent in parts that join back to the same bytes', async () => {
    const bytes = new Uint8Array(2_000_001).map((_, i) => i % 251)
    await saveToDownloads('audio.webm', new Blob([bytes], { type: 'audio/webm;codecs=opus' }))
    expect(plugin.beginFile).toHaveBeenCalledWith({ name: 'audio.webm', mimeType: 'audio/webm' })
    expect(parts.length).toBeGreaterThan(1)
    expect(atob(parts.join('')) === Array.from(bytes, b => String.fromCharCode(b)).join('')).toBe(true)
    expect(plugin.finishFile).toHaveBeenCalledOnce()
  })

  test('an export link that is never in the page is saved to Downloads; the sign-in code is passed on', async () => {
    const signedIn = vi.fn(async () => {})
    installNativeShell(signedIn)
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['# Minutes'], { type: 'text/markdown' }) })))
    const link = document.createElement('a')
    link.href = 'blob:http://localhost/1'
    link.download = 'minutes.md'
    link.click()
    await vi.waitFor(() => expect(plugin.finishFile).toHaveBeenCalledOnce())
    expect(plugin.beginFile).toHaveBeenCalledWith({ name: 'minutes.md', mimeType: 'text/markdown' })

    returned?.({ url: `${APP_ID}://signed-in?code=abc` })
    expect(signedIn).toHaveBeenCalledWith('abc')

    const alert = vi.fn()
    vi.stubGlobal('alert', alert)
    returned?.({ url: `${SIGNED_IN_URL}?error=access_denied` })
    expect(alert).toHaveBeenCalledWith('Google sign-in did not finish. Try again.')
  })
})
