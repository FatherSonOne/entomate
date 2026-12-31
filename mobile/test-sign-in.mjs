// DIAGNOSTIC (first run): which ways back from Chrome reach the app?
import { writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { APP, PAGE, adb, open, run, sh, wait } from './device.mjs'

const shot = n => writeFileSync(`../results/s-${n}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { timeout: 60000, maxBuffer: 64e6 }))
const top = () => sh('dumpsys activity activities').split('\n').find(l => l.includes('topResumedActivity'))?.trim()
adb('install', '-r', 'app/build/outputs/apk/debug/app-debug.apk')
console.log('chrome', sh('dumpsys package com.android.chrome').match(/versionName=.*/)?.[0])
sh("echo 'chrome --disable-fre --no-first-run --no-default-browser-check' > /data/local/tmp/chrome-command-line")
sh('am set-debug-app --persistent com.android.chrome')
open(); await wait(6)
await run(`location.href = '${PAGE}'`); await wait(8)
await run(`window.alert = m => { window.alerted = m }; Capacitor.Plugins.EntomateShell.addListener('returned', r => { window.arrived = r.url }); 0`)

async function go(name, url, tap) {
  await run('window.arrived = window.alerted = null; 0')
  await run(`Capacitor.Plugins.EntomateShell.openSignIn({ url: ${JSON.stringify(url)} }).then(() => 0)`)
  await wait(15)
  shot(name)
  console.log(`CASE ${name}: top=${top()}`, JSON.stringify(await run('({ arrived: window.arrived, alerted: window.alerted })')))
  if (tap) {
    sh('uiautomator dump /sdcard/ui.xml')
    const m = sh('cat /sdcard/ui.xml').match(/text="Open Entomate"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
    console.log('button', !!m)
    if (m) { sh(`input tap ${(+m[1] + +m[3]) / 2 | 0} ${(+m[2] + +m[4]) / 2 | 0}`); await wait(5); shot(name + '-tapped')
      console.log(`CASE ${name} tapped: top=${top()}`, JSON.stringify(await run('({ arrived: window.arrived, alerted: window.alerted })'))) }
  }
  open(); await wait(3)
}
async function supabaseReturn(redirect) {
  const challenge = createHash('sha256').update(randomBytes(32)).digest('base64url')
  const a = await fetch('https://epftmicjaxrthmpyoguy.supabase.co/auth/v1/authorize?' + new URLSearchParams({ provider: 'google', redirect_to: redirect, code_challenge: challenge, code_challenge_method: 's256' }), { redirect: 'manual' })
  const state = new URL(a.headers.get('location')).searchParams.get('state')
  const back = 'https://epftmicjaxrthmpyoguy.supabase.co/auth/v1/callback?' + new URLSearchParams({ error: 'access_denied', state })
  const b = await fetch(back, { redirect: 'manual' })
  console.log('Supabase sends', redirect, 'to', b.status, b.headers.get('location'))
  return back
}
await go('page-hop', 'https://entomate.logosvision.org/auth/callback?code=test1', true)
await go('302-scheme', 'https://httpbin.org/redirect-to?url=' + encodeURIComponent(`${APP}://signed-in?code=test2`))
await supabaseReturn('https://entomate.logosvision.org/auth/callback')
await supabaseReturn(`${APP}://signed-in`)
process.exit(0)
