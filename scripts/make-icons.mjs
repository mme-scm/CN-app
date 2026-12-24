/**
 * Draws the app icon and writes public/icon.svg and the PNG sizes. Run by hand after a change: node scripts/make-icons.mjs
 * An original mark: one cell of a practice sheet with its guide lines, and one brush stroke pressed down to the right.
 * Colours come from theme.css.
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'
import { colour } from './theme.mjs'

const ground = colour('--color-accent').light, guide = colour('--color-accent-soft').light, stroke = colour('--color-on-accent').light
const out = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url))

/** 512 units. `inset`: distance of the cell from the edge; `round`: radius of the ground (0 where the system cuts the corners). */
function mark({ inset, round }) {
  const a = inset, b = 512 - inset, s = (b - a) / 400
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="${round}" fill="${ground}"/>
<g fill="none" stroke="${guide}" stroke-width="${(10 * s).toFixed(1)}" stroke-opacity=".62">
<rect x="${a}" y="${a}" width="${b - a}" height="${b - a}" rx="${(14 * s).toFixed(1)}"/>
<path stroke-opacity=".38" stroke-dasharray="${(22 * s).toFixed(1)} ${(15.8 * s).toFixed(1)}" d="M256 ${a}V${b}M${a} 256H${b}M${a} ${a}L${b} ${b}M${b} ${a}L${a} ${b}"/>
</g>
<path fill="${stroke}" transform="translate(${a} ${a}) scale(${s.toFixed(4)})" d="${STROKE}"/>
</svg>
`
}
/** In a cell of 400 units: enters with a slant at the top left, swells on the way down, presses, and lifts off to a point at the right. */
const STROKE = 'M84 58 L112 48 Q120 46 124 55 C158 136 226 262 384 302 Q398 306 384 311 C344 320 312 334 278 358 Q262 369 250 353 C188 284 128 186 80 74 Q75 62 84 58Z'

writeFileSync(out('icon.svg'), mark({ inset: 52, round: 112 }))
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  for (const [name, size, o] of [['icon-180.png', 180, { inset: 52, round: 0 }], ['icon-192.png', 192, { inset: 52, round: 112 }], ['icon-512.png', 512, { inset: 52, round: 112 }], ['icon-maskable-512.png', 512, { inset: 104, round: 0 }]]) {
    await page.setViewportSize({ width: size, height: size })
    await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${mark(o)}`)
    writeFileSync(out(name), await page.screenshot({ omitBackground: true }))
  }
} finally { await browser.close() }
