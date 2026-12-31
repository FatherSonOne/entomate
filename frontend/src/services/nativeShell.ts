/**
 * The Android app (mobile/) shows this same web app in its own window. Capacitor puts
 * `window.Capacitor` on the page there, with our EntomateShell plugin
 * (mobile/android/.../ShellPlugin.java) for what a web page cannot do on a phone.
 * In a browser every function here is a no-op.
 */

import { safeAuthDestination } from './authDestination'

/** Also the app's URL scheme and package; must match mobile/capacitor.config.json. */
export const APP_ID = 'com.qntmecos.entomate'
/** A provider that finishes in the browser returns here, and this path hands over to the app. */
export const APP_RETURN_PREFIX = '/app-return'

interface ShellPlugin {
  openSignIn(options: { url: string }): Promise<void>
  keepRecording(): Promise<void>
  stopRecording(): Promise<void>
  setBars(options: { color: string }): Promise<void>
  beginFile(options: { name: string; mimeType: string }): Promise<{ id: string }>
  appendFile(options: { id: string; data: string }): Promise<void>
  finishFile(options: { id: string }): Promise<void>
  cancelFile(options: { id: string }): Promise<void>
  addListener(event: 'returned', callback: (result: { url: string }) => void): unknown
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean
  Plugins?: { EntomateShell?: ShellPlugin }
}

function shell(): ShellPlugin | null {
  if (typeof window === 'undefined') return null
  const capacitor = (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor
  return capacitor?.isNativePlatform?.() ? capacitor.Plugins?.EntomateShell ?? null : null
}

export function inNativeApp(): boolean {
  return shell() !== null
}

/** Google refuses to sign in inside an app's own web view, so its page opens in a browser tab. */
export async function openSignInTab(url: string): Promise<void> {
  await shell()?.openSignIn({ url })
}

/**
 * Hold Android's "recording" service, which keeps the microphone and this page alive
 * behind other apps and the lock screen.
 * @returns a function that lets it go, or null outside the app.
 */
export async function keepRecordingInBackground(): Promise<(() => void) | null> {
  const plugin = shell()
  if (!plugin) return null
  await plugin.keepRecording()
  return () => { void plugin.stopRecording().catch(() => {}) }
}

/** Where a provider should send the person back to: the app when they started there. */
export function providerReturnUrl(path: string): string {
  return inNativeApp() ? APP_RETURN_PREFIX + path : path
}

/**
 * Where Google sign-in ends. Supabase sends the browser here itself: a web page in between
 * has to ask Chrome to switch apps, and Chrome may refuse without a tap. Supabase only does
 * so while this exact address is on its list (Authentication > URL Configuration > Redirect URLs).
 */
export const SIGNED_IN_URL = `${APP_ID}://signed-in`

/** The link that opens the app from a web page. Naming the package keeps other apps from answering it. */
export function appLink(action: 'open', params: Record<string, string>): string {
  return `intent://${action}?${new URLSearchParams(params)}#Intent;scheme=${APP_ID};package=${APP_ID};end`
}

export type AppReturn = { type: 'signed-in'; code: string } | { type: 'sign-in-failed' } | { type: 'open'; path: string }

/** Reads the link the app was opened with. Any app can send one, so nothing in it is trusted. */
export function readAppReturn(link: string): AppReturn | null {
  let url: URL
  try { url = new URL(link) } catch { return null }
  if (url.protocol !== `${APP_ID}:`) return null
  const action = link.slice(url.protocol.length).replace(/^\/+/, '').split(/[/?#]/)[0]
  if (action === 'signed-in') {
    const code = url.searchParams.get('code')
    return code ? { type: 'signed-in', code } : { type: 'sign-in-failed' }
  }
  if (action === 'open') {
    const path = safeAuthDestination(url.searchParams.get('path'))
    return path ? { type: 'open', path } : null
  }
  return null
}

/** Divisible by three, so the base64 parts join without padding. */
const FILE_PART_BYTES = 768 * 1024

function toBase64(part: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'))
    reader.readAsDataURL(part)
  })
}

/** Write a file into the phone's Downloads folder. */
export async function saveToDownloads(name: string, blob: Blob): Promise<void> {
  const plugin = shell()
  if (!plugin) return
  const { id } = await plugin.beginFile({ name, mimeType: blob.type.split(';')[0] || 'application/octet-stream' })
  try {
    for (let at = 0; at < blob.size; at += FILE_PART_BYTES) {
      await plugin.appendFile({ id, data: await toBase64(blob.slice(at, at + FILE_PART_BYTES)) })
    }
    await plugin.finishFile({ id })
  } catch (err) {
    await plugin.cancelFile({ id }).catch(() => {})
    throw err
  }
}

/**
 * A web view ignores `<a download>` on a file made in the page. Exports across the app are
 * built that way, some with a link that is never put in the document, so both a tap and
 * `link.click()` are caught here instead of in each export.
 */
function catchDownloads(): void {
  const save = (link: HTMLAnchorElement): boolean => {
    if (!link.hasAttribute('download') || !link.href.startsWith('blob:')) return false
    // Started at once: callers release the object URL right after the click.
    fetch(link.href).then(res => res.blob()).then(blob => saveToDownloads(link.download || 'entomate-file', blob))
      .catch(() => window.alert('The file could not be saved. Try again.'))
    return true
  }
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!save(this)) click.call(this)
  }
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null
    if (link && save(link)) event.preventDefault()
  }, true)
}

/** Paint the status and navigation bars like the page behind them. */
function matchBars(plugin: ShellPlugin): void {
  let last = ''
  const paint = (): void => {
    const color = getComputedStyle(document.body).backgroundColor
    const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
    if (!rgb || color === last) return
    last = color
    const hex = '#' + rgb.slice(1).map(n => Number(n).toString(16).padStart(2, '0')).join('')
    void plugin.setBars({ color: hex }).catch(() => {})
  }
  // Again after the theme's own colour fade has ended (--m-theme-duration, 300 ms).
  const repaint = (): void => {
    requestAnimationFrame(paint)
    window.setTimeout(paint, 500)
  }
  new MutationObserver(repaint).observe(document.documentElement, {
    attributes: true, attributeFilter: ['class', 'data-style', 'data-palette', 'data-foundation'],
  })
  repaint()
}

/** Call once at startup. */
export function installNativeShell(onSignedIn: (code: string) => Promise<void>): void {
  const plugin = shell()
  if (!plugin) return
  catchDownloads()
  matchBars(plugin)
  const failed = (): void => window.alert('Google sign-in did not finish. Try again.')
  plugin.addListener('returned', ({ url }) => {
    const result = readAppReturn(url)
    if (result?.type === 'open') window.location.assign(result.path)
    else if (result?.type === 'sign-in-failed') failed()
    else if (result?.type === 'signed-in') onSignedIn(result.code).catch(failed)
  })
}
