// The reason this app exists: a page's recording must go on while another app is in front.
// Drives the debug app from outside, over the web view's debugging port. A test inside the app
// cannot show this, because Android never takes the microphone from an app under test.
// Runs from mobile/android with an emulator up.
import { APP, PAGE, adb, check, open, run, sh, wait } from './device.mjs'

const AWAY_S = 90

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

const RECORD = `(async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
  const ctx = new AudioContext()
  ctx.createMediaStreamSource(stream).connect(ctx.createAnalyser())
  const p = window.probe = { bytes: 0, seconds: 0 }
  const recorder = new MediaRecorder(stream)
  recorder.ondataavailable = e => { p.bytes += e.data.size }
  recorder.start(5000)
  setInterval(() => { p.seconds = ctx.currentTime }, 250)
})()`
const probe = async when => {
  const p = await run('({ ...window.probe, hidden: document.hidden })')
  console.log(when, JSON.stringify(p))
  return p
}
const reset = () => run('Object.assign(window.probe, { bytes: 0 }) && 0')

adb('install', '-r', 'app/build/outputs/apk/debug/app-debug.apk')
for (const p of ['RECORD_AUDIO', 'POST_NOTIFICATIONS']) sh(`pm grant ${APP} android.permission.${p}`)
open()
await wait(5)
await run(`location.href = '${PAGE}'`)
await wait(8)
check(await run('location.href') === PAGE, 'The privacy page did not open')
// The emulator's microphone only ever gives silence, so Android's own record says who gets sound.
await run(RECORD)
await wait(5)
await probe('On screen:')
check(!silenced(), 'Android silences the microphone while the app is on screen')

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

sh('input keyevent KEYCODE_WAKEUP')
open()
await wait(3)
await run("window.Capacitor.Plugins.EntomateShell.stopRecording().then(() => 0)")
await wait(2)
check(!sh(`dumpsys activity services ${APP}`).includes('RecordingService'), 'The recording notice stayed after stopping')
console.log('Recording goes on behind another app and with the screen locked.')
process.exit(0)
