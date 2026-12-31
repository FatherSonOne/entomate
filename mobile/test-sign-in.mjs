// Google sign-in ends in the browser and must come back into the app by itself. No Google
// account here, so this plays the person who presses Cancel: Supabase sends that answer down
// the same road as a finished sign-in. Runs after test-recording.mjs, with the debug app installed.
import { APP, PAGE, adb, check, open, run, sh, wait } from './device.mjs'

const RETURN = `${APP}://signed-in` // SIGNED_IN_URL in frontend/src/services/nativeShell.ts
const SUPABASE = 'https://epftmicjaxrthmpyoguy.supabase.co/auth/v1'

const authorize = `${SUPABASE}/authorize?${new URLSearchParams({
  provider: 'google', redirect_to: RETURN, code_challenge: 'x'.repeat(43), code_challenge_method: 's256',
})}`
const google = await fetch(authorize, { redirect: 'manual' })
const state = new URL(google.headers.get('location')).searchParams.get('state')
const cancelled = `${SUPABASE}/callback?${new URLSearchParams({ error: 'access_denied', state })}`
const target = (await fetch(cancelled, { redirect: 'manual' })).headers.get('location')
console.log('Supabase sends the browser to', target)
check(target?.startsWith(RETURN), `${RETURN} is not in Supabase's list of redirect URLs`)

// Skip Chrome's welcome screen.
sh("echo 'chrome --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line")
sh('am set-debug-app --persistent com.android.chrome')
adb('shell', 'am', 'force-stop', APP)
open()
await wait(6)
await run(`location.href = '${PAGE}'`)
await wait(8)
await run(`window.alert = text => { window.told = text }
  window.Capacitor.Plugins.EntomateShell.addListener('returned', ({ url }) => { window.arrived = url }); 0`)
await run(`window.Capacitor.Plugins.EntomateShell.openSignIn({ url: ${JSON.stringify(cancelled)} }).then(() => 0)`)
await wait(12)
const front = sh('dumpsys activity activities').split('\n').find(line => line.includes('topResumedActivity')) ?? ''
const { arrived, told } = await run('({ arrived: window.arrived, told: window.told })')
console.log('In front:', front.trim(), '\nThe app got:', arrived, '\nThe app said:', told)
check(front.includes(APP), 'The browser stayed in front')
check(arrived?.startsWith(RETURN), 'The app did not get the answer')
console.log('Sign-in comes back into the app.')
process.exit(0)
