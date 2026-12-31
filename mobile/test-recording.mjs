// The reason this app exists: a page's recording must go on while another app is in front.
// Drives the debug app from outside, over the web view's debugging port. A test inside the app
// cannot show this, because Android never takes the microphone from an app under test.
// Runs from mobile/android with an emulator up.
import { execFileSync } from 'node:child_process'

const APP = 'com.qntmecos.entomate'
const PAGE = 'https://entomate.logosvision.org/privacy' // The app gives the microphone to this address only.
const AWAY_S = 90
const wait = s => new Promise(done => setTimeout(done, s * 1000))
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', timeout: 90_000, maxBuffer: 64e6 })
const sh = command => adb('shell', command)

/** Android's own record of whether it feeds this app silence: the last entry in its recording log. */
function silenced() {
  const report = sh('dumpsys audio')
  const entries = report.split('\n').filter(l => l.includes(APP) && /\brec \w+/.test(l) && /silenced/.test(l))
  console.log('  Android:', entries.at(-1)?.trim() ?? 'no recording entry')
  if (!entries.length) {
    console.log(report.split('\n').filter(l => /silenced|entomate/.test(l)).slice(-15).join('\n'))
    throw new Error('Android lists no recording by this app')
  }
  return !/not silenced/.test(entries.at(-1))
}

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

async function run(expression) {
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

const RECORD = `(async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
  const ctx = new AudioContext(), meter = ctx.createAnalyser(), samples = new Float32Array(2048)
  ctx.createMediaStreamSource(stream).connect(meter)
  const p = window.probe = { sound: 0, silence: 0, bytes: 0, seconds: 0 }
  const recorder = new MediaRecorder(stream)
  recorder.ondataavailable = e => { p.bytes += e.data.size }
  recorder.start(5000)
  setInterval(() => {
    meter.getFloatTimeDomainData(samples)
    samples.some(s => Math.abs(s) > 1e-4) ? p.sound++ : p.silence++
    p.seconds = ctx.currentTime
  }, 250)
})()`
const probe = async when => {
  const p = await run('({ ...window.probe, hidden: document.hidden })')
  console.log(when, JSON.stringify(p))
  return p
}
const reset = () => run('Object.assign(window.probe, { sound: 0, silence: 0, bytes: 0 }) && 0')
const check = (ok, message) => { if (!ok) throw new Error(message) }

adb('install', '-r', 'app/build/outputs/apk/debug/app-debug.apk')
for (const p of ['RECORD_AUDIO', 'POST_NOTIFICATIONS']) sh(`pm grant ${APP} android.permission.${p}`)
const open = () => sh(`am start -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${APP}/.MainActivity`)
open()
await wait(5)
await run(`location.href = '${PAGE}'`)
await wait(8)
check(await run('location.href') === PAGE, 'The privacy page did not open')
await run(RECORD)
await wait(5)
const onScreen = await probe('On screen:')
check(!silenced(), 'Android silences the microphone while the app is on screen')
const tone = onScreen.sound > onScreen.silence
console.log(tone ? 'The microphone hears the tone.' : 'The emulator has no microphone sound, so only Android\'s own record counts.')

// The control: without the service Android must cut the microphone, or this test proves nothing.
sh('input keyevent KEYCODE_HOME')
await wait(75)
check(silenced(), 'Android left the microphone on without the service, so this test proves nothing')

open()
await wait(4)
check(!silenced(), 'The microphone did not come back with the app')
await run("window.Capacitor.Plugins.EntomateShell.keepRecording().then(() => 0)")
await reset()
const before = await probe('Back, with the service:')
sh('input keyevent KEYCODE_HOME')
await wait(3)
sh('input keyevent KEYCODE_SLEEP')
await wait(AWAY_S)
check(!silenced(), 'Android cut the microphone in spite of the service')
const kept = await probe('Away and locked, with the service:')
check(kept.hidden, 'The page was never hidden')
check(kept.seconds - before.seconds > AWAY_S - 5, 'The page was frozen')
check(kept.bytes > 15_000, 'Nothing was recorded')
if (tone) check(kept.silence <= kept.sound / 20, 'The recording has silent stretches')

sh('input keyevent KEYCODE_WAKEUP')
open()
await wait(3)
await run("window.Capacitor.Plugins.EntomateShell.stopRecording().then(() => 0)")
await wait(2)
check(!sh(`dumpsys activity services ${APP}`).includes('RecordingService'), 'The recording notice stayed after stopping')
console.log('Recording goes on behind another app and with the screen locked.')
process.exit(0)
