#!/usr/bin/env node
/**
 * Builds every install-surface icon from the vector Circuit E (the mark in the
 * app header), so nothing is upscaled from an old raster.
 *
 *   public/favicon.svg                   browser tab (vector)
 *   public/favicon.ico, favicon-16/32    legacy tabs, bookmarks, Windows
 *   public/icons/icon-{192,512,1024}.png manifest "any": desktop install + Android splash
 *   public/icons/icon-maskable-{192,512,1024}.png  Android launcher / install dialog
 *   public/icons/apple-touch-icon.png    iOS Add to Home Screen (180, opaque)
 *   public/icons/badge-96.png            Android notification status-bar badge (white alpha)
 *   public/icons/*.svg                   the other sources, kept for reuse
 *
 * Geometry matches E_BARS / E_ROUTES in src/components/circuitMarks.js.
 * Run: NODE_PATH=$(npm root -g) node scripts/build-app-icons.mjs
 * (needs Playwright with Chromium; not a project dependency).
 */
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')
const ICONS = join(PUBLIC, 'icons')
mkdirSync(ICONS, { recursive: true })

const INK = '#0a0a0b' // manifest background_color / theme_color
const LINE = '#FF3B5C'
const HALO = '#FF1F4B'

/* Circuit E in its own units, centred on 0,0. Extent about ±127 x ±123. */
const BARS = [[-99, 185], [0, 165], [99, 185]]
const BAR_X = -58
const BAR_H = 48
const NODE_X = -113
const STUB_X = -66
const ROUTES = [
  { d: 'M-113 -99L-64 -50H-12', end: [-12, -50] },
  { d: 'M-113 99L-64 50H-12', end: [-12, 50] },
]

const defs = `<defs>
<linearGradient id="bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF5470"/><stop offset=".5" stop-color="${LINE}"/><stop offset="1" stop-color="#E52C51"/></linearGradient>
<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#141416"/><stop offset="1" stop-color="#070708"/></linearGradient>
<radialGradient id="warm" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${HALO}" stop-opacity=".16"/><stop offset="1" stop-color="${HALO}" stop-opacity="0"/></radialGradient>
<filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9"/></filter>
</defs>`

/**
 * detail: 'full' (halo + routes + nodes), 'clean' (no halo), 'tiny' (bars and
 * nodes only, thicker, for 16px). ground: colour of the node centres.
 */
function mark({ detail = 'full', ground = INK, mono = false } = {}) {
  const fillBar = mono ? '#fff' : 'url(#bar)'
  const stroke = mono ? '#fff' : LINE
  const halo = detail === 'full' && !mono
  const sw = detail === 'tiny' ? 16 : 8
  const r = detail === 'tiny' ? 14 : 10
  let s = ''
  for (const [cy, w] of BARS) {
    if (halo) s += `<rect x="${BAR_X}" y="${cy - BAR_H / 2}" width="${w}" height="${BAR_H}" fill="${HALO}" opacity=".5" filter="url(#soft)"/>`
    s += `<rect x="${BAR_X}" y="${cy - BAR_H / 2}" width="${w}" height="${BAR_H}" rx="3" fill="${fillBar}"/>`
  }
  const traces = BARS.map(([cy]) => `M${NODE_X} ${cy}H${STUB_X}`)
  if (detail !== 'tiny') traces.push(...ROUTES.map((x) => x.d))
  for (const d of traces) {
    if (halo) s += `<path d="${d}" fill="none" stroke="${HALO}" stroke-opacity=".45" stroke-width="12" filter="url(#soft)"/>`
    s += `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="miter"/>`
  }
  const nodes = BARS.map(([cy]) => [NODE_X, cy])
  if (detail !== 'tiny') nodes.push(...ROUTES.map((x) => x.end))
  for (const [cx, cy] of nodes) {
    if (halo) s += `<circle cx="${cx}" cy="${cy}" r="14" fill="${HALO}" opacity=".45" filter="url(#soft)"/>`
    s += mono
      ? `<circle cx="${cx}" cy="${cy}" r="${r + sw / 2}" fill="#fff"/>`
      : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${ground}" stroke="${stroke}" stroke-width="${sw}"/>`
  }
  return s
}

/** Places the mark so its width is `width` px on a `size` canvas, optically centred. */
const place = (size, width, inner) => {
  const k = width / 254
  return `<g transform="translate(${size / 2} ${size / 2}) scale(${k.toFixed(4)})">${inner}</g>`
}

const svg = (size, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><title>Entomate</title>${defs}${body}</svg>`

/* Rounded dark tile: reads as an app on desktop and melts into the splash ground. */
const tile = (size, rFrac = 0.225) => {
  const r = size * rFrac
  return `<rect width="${size}" height="${size}" rx="${r}" fill="url(#tile)"/>`
    + `<rect width="${size}" height="${size}" rx="${r}" fill="url(#warm)"/>`
    + `<rect x=".5" y=".5" width="${size - 1}" height="${size - 1}" rx="${r - 0.5}" fill="none" stroke="#fff" stroke-opacity=".07"/>`
}
/* Full-bleed square: Android masks it, iOS rounds it. */
const bleed = (size) => `<rect width="${size}" height="${size}" fill="url(#tile)"/><rect width="${size}" height="${size}" fill="url(#warm)"/>`

const S = 1024
const sources = {
  // Mark at 56% of the tile.
  'icon.svg': svg(S, tile(S) + place(S, S * 0.56, mark())),
  // Mark at 50%: its corners stay inside the 80% safe circle (radius 410 at 1024).
  'icon-maskable.svg': svg(S, bleed(S) + place(S, S * 0.5, mark())),
  // iOS rounds the corners itself and shows transparency as black: opaque, 60%.
  'apple-touch-icon.svg': svg(S, bleed(S) + place(S, S * 0.6, mark())),
  // Small sizes: no halo, tighter tile radius, larger mark.
  'favicon.svg': svg(S, tile(S, 0.2) + place(S, S * 0.68, mark({ detail: 'clean' }))),
  'favicon-tiny.svg': svg(S, tile(S, 0.2) + place(S, S * 0.74, mark({ detail: 'tiny' }))),
  'badge.svg': svg(S, place(S, S * 0.84, mark({ detail: 'tiny', mono: true }))),
}
for (const [name, text] of Object.entries(sources)) writeFileSync(name === 'favicon.svg' ? join(PUBLIC, name) : join(ICONS, name), text)

const renders = [
  ['icon.svg', 192, 'icon-192.png'],
  ['icon.svg', 512, 'icon-512.png'],
  ['icon.svg', 1024, 'icon-1024.png'],
  ['icon-maskable.svg', 192, 'icon-maskable-192.png'],
  ['icon-maskable.svg', 512, 'icon-maskable-512.png'],
  ['icon-maskable.svg', 1024, 'icon-maskable-1024.png'],
  ['apple-touch-icon.svg', 180, 'apple-touch-icon.png'],
  ['badge.svg', 96, 'badge-96.png'],
  ['favicon.svg', 32, '../favicon-32x32.png'],
  ['favicon.svg', 48, null],
  ['favicon-tiny.svg', 16, '../favicon-16x16.png'],
]

const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })
const png = {}
for (const [src, size, out] of renders) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<html><body style="margin:0;background:transparent">${sources[src].replace(`width="${S}" height="${S}"`, `width="${size}" height="${size}"`)}</body></html>`)
  const buf = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
  png[`${src}@${size}`] = buf
  if (out) {
    const file = join(ICONS, out)
    writeFileSync(file, buf)
    // Recompress when ImageMagick is around (about half the bytes); skip otherwise.
    try { execFileSync('convert', [file, '-strip', '-define', 'png:compression-level=9', file]) } catch { /* keep the raw PNG */ }
  }
}
await browser.close()

/* favicon.ico: 16, 32, 48 as embedded PNGs. */
const entries = [png['favicon-tiny.svg@16'], png['favicon.svg@32'], png['favicon.svg@48']]
const sizes = [16, 32, 48]
const header = Buffer.alloc(6 + 16 * entries.length)
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(entries.length, 4)
let offset = header.length
entries.forEach((buf, i) => {
  const o = 6 + i * 16
  header.writeUInt8(sizes[i], o); header.writeUInt8(sizes[i], o + 1)
  header.writeUInt8(0, o + 2); header.writeUInt8(0, o + 3)
  header.writeUInt16LE(1, o + 4); header.writeUInt16LE(32, o + 6)
  header.writeUInt32LE(buf.length, o + 8); header.writeUInt32LE(offset, o + 12)
  offset += buf.length
})
writeFileSync(join(PUBLIC, 'favicon.ico'), Buffer.concat([header, ...entries]))
console.log('App icons written to public/ and public/icons/')
