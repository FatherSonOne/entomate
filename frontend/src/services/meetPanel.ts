/**
 * The Entomate panel inside Google Meet: which call it is in, and signing in.
 * Meet shows the panel in a frame, where the browser keeps storage apart from the
 * normal Entomate tab. So the panel signs in through a small window that passes it a
 * one-time code, and then holds a session of its own.
 */

const CODE = /^[a-z]{3,4}-[a-z]{4}-[a-z]{3,4}$/
const SDK_WAIT_MS = 15_000
export const CONNECT_PATH = '/meet-panel/connect'
const CONNECTED = 'entomate:meet-panel-connected'

export type PanelProblem = 'not_in_meet' | 'no_project' | 'meet_failed'

export class PanelError extends Error {
  readonly problem: PanelProblem

  constructor(problem: PanelProblem) {
    super(problem)
    this.problem = problem
  }
}

export function meetingCode(value: string | null | undefined): string | null {
  const code = (value ?? '').trim().toLowerCase()
  return CODE.test(code) ? code : null
}

export const meetingUrl = (code: string): string => `https://meet.google.com/${code}`

/**
 * Whether the page that frames the panel is Google's. Another site must not be able to lay
 * its own page over the panel's keys. Browsers that do not say (Firefox) are let through:
 * the panel is signed out there, because storage is kept per outer site.
 */
export function framedByGoogle(origins: ArrayLike<string> | undefined): boolean {
  if (!origins?.length) return true
  const top = origins[origins.length - 1]
  return top !== undefined && /^https:\/\/(?:[\w-]+\.)*google\.com$/.test(top)
}

let opening: Promise<string> | null = null

async function askMeet(project: string | null): Promise<string> {
  // In its own tab the panel can be tried out with ?code=abc-defg-hij.
  if (window.top === window.self) {
    const code = meetingCode(new URLSearchParams(window.location.search).get('code'))
    if (code) return code
    throw new PanelError('not_in_meet')
  }
  if (!framedByGoogle(window.location.ancestorOrigins)) throw new PanelError('not_in_meet')
  if (!project || !/^\d+$/.test(project)) throw new PanelError('no_project')
  const { meet } = await import('@googleworkspace/meet-addons/meet.addons')
  const session = await meet.addon.createAddonSession({ cloudProjectNumber: project })
  const client = await session.createSidePanelClient()
  const code = meetingCode((await client.getMeetingInfo()).meetingCode)
  if (!code) throw new PanelError('meet_failed')
  return code
}

/** The code of the call the panel is open in. Meet allows one session per page load, so it is asked once. */
export function currentCall(): Promise<string> {
  if (!opening) {
    const project = new URLSearchParams(window.location.search).get('project')
    let timer: number | undefined
    const late = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new PanelError('meet_failed')), SDK_WAIT_MS)
    })
    opening = Promise.race([askMeet(project), late])
      .catch((err: unknown) => { throw err instanceof PanelError ? err : new PanelError('meet_failed') })
      .finally(() => window.clearTimeout(timer))
  }
  return opening
}

/** Panel side: wait for the sign-in window's one-time code. Returns a stop function. */
export function onConnected(popup: Window, receive: (tokenHash: string) => void): () => void {
  const listen = (event: MessageEvent): void => {
    if (event.origin !== window.location.origin || event.source !== popup) return
    const data = event.data as { type?: unknown; tokenHash?: unknown } | null
    if (data?.type === CONNECTED && typeof data.tokenHash === 'string') receive(data.tokenHash)
  }
  window.addEventListener('message', listen)
  return () => window.removeEventListener('message', listen)
}

/** Window side: hand the code to the panel. Only a page of this same site can receive it. */
export function sendToPanel(tokenHash: string): boolean {
  const opener = window.opener as Window | null
  if (!opener || opener.closed) return false
  opener.postMessage({ type: CONNECTED, tokenHash }, window.location.origin)
  return true
}
