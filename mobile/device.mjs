// What the emulator tests share: adb, and a line into the debug app's page over the web view's debugging port.
import { execFileSync } from 'node:child_process'

export const APP = 'com.qntmecos.entomate'
export const PAGE = 'https://entomate.logosvision.org/privacy' // The app gives the microphone to this address only.
export const wait = s => new Promise(done => setTimeout(done, s * 1000))
export const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 90_000, maxBuffer: 64e6 })
export const sh = command => adb('shell', command)

async function page() {
  const pid = sh(`pidof ${APP}`).trim()
  adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`)
  for (let i = 0; i < 30; i++) {
    const tabs = await fetch('http://localhost:9222/json').then(r => r.json(), () => [])
    const tab = tabs.find(t => t.type === 'page' && t.url.startsWith('https://entomate.'))
    if (tab) return tab.webSocketDebuggerUrl
    await wait(1)
  }
  throw new Error('The web view did not open the site')
}

/** Runs a script in the app's page. */
export async function run(expression) {
  const socket = new WebSocket(await page())
  try {
    return await new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('The page does not answer')), 20_000).unref()
      socket.onerror = () => reject(new Error('Cannot reach the page'))
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }))
      socket.onmessage = ({ data }) => {
        const { id, result } = JSON.parse(data)
        if (id !== 1) return
        if (result?.exceptionDetails) reject(new Error(result.exceptionDetails.exception?.description ?? 'Script failed'))
        else resolve(result?.result?.value)
      }
    })
  } finally {
    socket.close()
  }
}

export const check = (ok, message) => { if (!ok) throw new Error(message) }
export const open = () => sh(`am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${APP}/.MainActivity`)
