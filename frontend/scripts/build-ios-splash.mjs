#!/usr/bin/env node
/**
 * iOS launch screens (apple-touch-startup-image) for the Home Screen app.
 * iOS only shows one when the image matches the device's exact screen size,
 * so there is one per iPhone/iPad size (portrait; iPads also landscape).
 *
 * Writes public/splash/*.png and rewrites the block between the
 * <!-- ios-splash:start --> / <!-- ios-splash:end --> markers in index.html.
 * The mark is the Circuit E from public/icons/icon-maskable.svg (build-app-icons.mjs).
 *
 * Run: NODE_PATH=$(npm root -g) node scripts/build-ios-splash.mjs
 * (needs Playwright with Chromium; not a project dependency).
 */
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC = join(ROOT, 'public')
const OUT = join(PUBLIC, 'splash')
const VERSION = 'circuit-e-20261217'
mkdirSync(OUT, { recursive: true })

/* [css width, css height, device pixel ratio, devices] in portrait. */
const IPHONES = [
  [440, 956, 3, 'iPhone 16/17 Pro Max'],
  [420, 912, 3, 'iPhone Air'],
  [402, 874, 3, 'iPhone 16/17 Pro, 17'],
  [430, 932, 3, 'iPhone 14 Pro Max, 15 Plus/Pro Max, 16 Plus'],
  [393, 852, 3, 'iPhone 14 Pro, 15, 15 Pro, 16'],
  [428, 926, 3, 'iPhone 12/13 Pro Max, 14 Plus'],
  [390, 844, 3, 'iPhone 12, 13, 14, 16e'],
  [375, 812, 3, 'iPhone X, XS, 11 Pro, 12/13 mini'],
  [414, 896, 3, 'iPhone XS Max, 11 Pro Max'],
  [414, 896, 2, 'iPhone XR, 11'],
  [414, 736, 3, 'iPhone 6/7/8 Plus'],
  [375, 667, 2, 'iPhone 6/7/8, SE 2/3'],
  [320, 568, 2, 'iPhone SE 1'],
]
const IPADS = [
  [1032, 1376, 2, 'iPad Pro 13" (M4), Air 13"'],
  [1024, 1366, 2, 'iPad Pro 12.9"'],
  [834, 1210, 2, 'iPad Pro 11" (M4)'],
  [834, 1194, 2, 'iPad Pro 11", Air 11"'],
  [820, 1180, 2, 'iPad Air 10.9", iPad 10th/11th'],
  [834, 1112, 2, 'iPad Pro/Air 10.5"'],
  [810, 1080, 2, 'iPad 10.2"'],
  [768, 1024, 2, 'iPad 9.7", mini 5'],
  [744, 1133, 2, 'iPad mini 6/7'],
]

const screens = [
  ...IPHONES.map(([w, h, r, d]) => ({ w, h, r, d, o: 'portrait' })),
  ...IPADS.flatMap(([w, h, r, d]) => [{ w, h, r, d, o: 'portrait' }, { w, h, r, d, o: 'landscape' }]),
]

/* Reuse the maskable icon's mark group (no background) so the art stays one source. */
const iconSvg = readFileSync(join(PUBLIC, 'icons', 'icon-maskable.svg'), 'utf8')
const defs = iconSvg.match(/<defs>[\s\S]*?<\/defs>/)[0]
const markGroup = iconSvg.match(/<g transform="translate\(512 512\) scale\([\d.]+\)">[\s\S]*<\/g>/)[0]
  .replace(/^<g transform="translate\(512 512\) scale\([\d.]+\)">/, '').replace(/<\/g>$/, '')

function splashSvg(pw, ph) {
  const short = Math.min(pw, ph)
  const k = (short * 0.3) / 254 // mark at 30% of the short side, like the Android splash
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" viewBox="0 0 ${pw} ${ph}">${defs}
<rect width="${pw}" height="${ph}" fill="#0a0a0b"/>
<g transform="translate(${pw / 2} ${ph / 2}) scale(${k.toFixed(4)})">${markGroup}</g></svg>`
}

const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
const links = []
for (const s of screens) {
  const pw = (s.o === 'portrait' ? s.w : s.h) * s.r
  const ph = (s.o === 'portrait' ? s.h : s.w) * s.r
  const name = `apple-splash-${pw}x${ph}.png`
  await page.setViewportSize({ width: pw, height: ph })
  await page.setContent(`<html><body style="margin:0">${splashSvg(pw, ph)}</body></html>`)
  const file = join(OUT, name)
  writeFileSync(file, await page.screenshot({ clip: { x: 0, y: 0, width: pw, height: ph } }))
  try { execFileSync('convert', [file, '-strip', '-define', 'png:compression-level=9', file]) } catch { /* keep raw */ }
  links.push(`    <link rel="apple-touch-startup-image" media="screen and (device-width: ${s.w}px) and (device-height: ${s.h}px) and (-webkit-device-pixel-ratio: ${s.r}) and (orientation: ${s.o})" href="/splash/${name}?v=${VERSION}" />`)
}
await browser.close()

const indexPath = join(ROOT, 'index.html')
const html = readFileSync(indexPath, 'utf8')
const block = `<!-- ios-splash:start (scripts/build-ios-splash.mjs) -->\n${links.join('\n')}\n    <!-- ios-splash:end -->`
const re = /<!-- ios-splash:start[\s\S]*?<!-- ios-splash:end -->/
if (!re.test(html)) throw new Error('index.html is missing the ios-splash markers')
writeFileSync(indexPath, html.replace(re, block))
console.log(`${screens.length} iOS launch screens written to public/splash/`)
