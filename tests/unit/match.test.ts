/** Stroke grading, on every 20th character of the Ministry of Education's stroke data and with simulated hands. */
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { CharData } from '../../src/core/types'
import { matchStroke, pathLength, resample, type Pt } from '../../src/write/match'

const DIR = 'node_modules/taiwan-strokes/data'
const CHARS = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().filter((_, i) => i % 20 === 0).map((f) => (JSON.parse(readFileSync(`${DIR}/${f}`, 'utf8')) as CharData).medians).filter((m) => m?.length)

/** Small seeded generator, so that a failure can be repeated; `g` gives normally distributed numbers. */
function rng(seed: number) {
  const u = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }
  return { u, g: () => Math.sqrt(-2 * Math.log(1 - u() * 0.999999)) * Math.cos(2 * Math.PI * u()) }
}
type Rand = ReturnType<typeof rng>
/** A stroke as a hand draws it: shifted, turned a little, bent slowly along its length, and with a tremor. `sd` in units of a 1024 cell. */
function hand(m: Pt[], r: Rand, sd: number): Pt[] {
  const len = pathLength(m), p = resample(m, Math.max(8, Math.round(len / 12))), turn = r.g() * 0.06, dx = r.g() * sd, dy = r.g() * sd
  const bend = [0, 1, 2, 3].map(() => [r.g() * Math.min(sd * 0.6, len * 0.08), r.g() * Math.min(sd * 0.6, len * 0.08)] as Pt), cx = p.reduce((t, q) => t + q[0], 0) / p.length, cy = p.reduce((t, q) => t + q[1], 0) / p.length
  return p.map(([x, y], i) => {
    const s = (3 * i) / (p.length - 1), a = Math.min(2, Math.floor(s)), f = s - a, X = x - cx, Y = y - cy
    return [cx + X * Math.cos(turn) - Y * Math.sin(turn) + dx + bend[a]![0] * (1 - f) + bend[a + 1]![0] * f + r.g() * 1.5, cy + X * Math.sin(turn) + Y * Math.cos(turn) + dy + bend[a]![1] * (1 - f) + bend[a + 1]![1] * f + r.g() * 1.5]
  })
}
const place = (p: Pt[], size: number, x = 0, y = 0): Pt[] => p.map(([a, b]) => [512 + x + (a - 512) * size, 400 + y + (b - 400) * size])
/** Writes a whole character; after a miss the stroke is taken as repeated correctly. Returns the number of misses. */
function write(m: Pt[][], draw: (s: Pt[], i: number) => Pt[]): number {
  const done: Pt[][] = []
  let misses = 0
  m.forEach((s, i) => { const d = draw(s, i), v = matchStroke(d, { medians: m }, i, done); if (!v.ok || v.late) misses++; done.push(d) })
  return misses
}
const share = (f: (m: Pt[][], i: number) => boolean) => CHARS.filter(f).length / CHARS.length

describe('good writing is accepted', () => {
  it('has enough characters to say something', () => { expect(CHARS.length).toBeGreaterThan(250) })
  it('the model itself, at any reasonable size and place', { timeout: 30_000 }, () => {
    // One in twenty of all 6000 characters, so many are rarer and denser than those in a textbook.
    for (const [size, x, y, most] of [[1, 0, 0, 0.001], [0.8, 0, 0, 0.01], [0.85, -60, 50, 0.015], [0.7, 60, -60, 0.04], [0.6, 0, 0, 0.03]] as const) expect(share((m) => write(m, (s) => place(s, size, x, y)) > 0), `size ${size}`).toBeLessThan(most)
  })
  it('careful and ordinary hands', { timeout: 30_000 }, () => {
    expect(share((m, i) => write(m, (s) => hand(s, rng(i), 14)) > 0)).toBeLessThan(0.01)
    expect(share((m, i) => write(m, (s, k) => hand(s, rng(i * 64 + k), 24)) > 0)).toBeLessThan(0.04)
  })
  it('an ordinary hand that writes small', () => {
    expect(share((m, i) => write(m, (s, k) => place(hand(s, rng(i * 64 + k), 20), 0.6)) > 0)).toBeLessThan(0.05)
  })
  it('a tick where the Pencil lands', () => {
    expect(share((m) => write(m, (s) => [[s[0]![0] - 3, s[0]![1] + 2] as Pt, ...resample(s, 40)]) > 0)).toBeLessThan(0.01)
  })
})

describe('wrong writing is noticed', () => {
  it('a stroke drawn backwards', () => {
    let n = 0, seen = 0
    for (const m of CHARS) m.forEach((s, i) => { if (pathLength(s) < 120) return; n++; const v = matchStroke([...s].reverse(), { medians: m }, i, m.slice(0, i)); if (!v.ok) seen++ })
    expect(seen / n).toBeGreaterThan(0.995)
  })
  it('the second stroke before the first', () => {
    const two = CHARS.filter((m) => m.length > 1)
    expect(two.filter((m) => matchStroke(m[1]!, { medians: m }, 0).ok).length / two.length).toBeLessThan(0.005)
  })
  it('the right stroke in a wrong place, once the character has begun', () => {
    let n = 0, seen = 0
    for (const m of CHARS) m.forEach((s, i) => { if (i < 2) return; n++; if (!matchStroke(s.map(([x, y]) => [x + 330, y - 250]), { medians: m }, i, m.slice(0, i)).ok) seen++ })
    expect(seen / n).toBeGreaterThan(0.97)
  })
  it('a corner stroke that stops at the corner', () => {
    let n = 0, seen = 0
    for (const m of CHARS) m.forEach((s, i) => {
      // across, then straight down for at least a third of the way
      const p = resample(s, 25), way = (a: number, b: number): Pt => [p[b]![0] - p[a]![0], p[b]![1] - p[a]![1]], c = p.findIndex((_, k) => k > 4 && k < 17 && Math.abs(Math.atan2(...way(k, k + 3)) - Math.atan2(...way(k - 4, k - 1))) > 1.1)
      const a = c > 0 ? way(0, c) : null, b = c > 0 ? way(c + 2, 24) : null
      if (!a || !b || Math.abs(a[0]) < 3 * Math.abs(a[1]) || Math.abs(b[1]) < 3 * Math.abs(b[0]) || pathLength(p.slice(c)) < 150) return
      n++; if (!matchStroke(p.slice(0, c + 1), { medians: m }, i, m.slice(0, i)).ok) seen++
    })
    expect(n).toBeGreaterThan(60); expect(seen / n).toBeGreaterThan(0.85)
  })
  it('two neighbouring lines of the same kind written in the wrong order', () => {
    let n = 0, seen = 0
    for (const m of CHARS) for (let i = 0; i + 1 < m.length; i++) {
      const [a, b] = [m[i]!, m[i + 1]!], flat = (s: Pt[]) => Math.abs(s[s.length - 1]![0] - s[0]![0]) > 5 * Math.abs(s[s.length - 1]![1] - s[0]![1]), mid = (s: Pt[]) => { const r = resample(s, 9); return r[4]! }
      if (!flat(a) || !flat(b) || Math.abs(mid(a)[0] - mid(b)[0]) > 60 || mid(a)[1] - mid(b)[1] < 40 || mid(a)[1] - mid(b)[1] > 200 || Math.abs(pathLength(a) / pathLength(b) - 1) > 0.25) continue
      n++; const first = matchStroke(b, { medians: m }, i, m.slice(0, i)), second = matchStroke(a, { medians: m }, i + 1, [...m.slice(0, i), b]); if (!first.ok || !second.ok || second.late) seen++
    }
    expect(n).toBeGreaterThan(20); expect(seen / n).toBeGreaterThan(0.97)
  })
  it('a touch of the hand away from where the character begins', () => {
    for (const at of [[820, 60], [150, 80], [512, 20], [900, 700]] as Pt[]) for (const m of CHARS) { const s = m[0]![0]!; if (Math.hypot(at[0] - s[0], at[1] - s[1]) > 330) expect(matchStroke([at, [at[0] + 4, at[1] - 3]], { medians: m }, 0).ok).toBe(false) }
  })
  it('a dot for a long stroke, and a scribble', () => {
    for (const m of CHARS) m.forEach((s, i) => { if (pathLength(s) > 300) expect(matchStroke([s[0]!], { medians: m }, i, m.slice(0, i)).ok).toBe(false) })
    const r = rng(1); let ok = 0
    for (const m of CHARS) if (matchStroke(Array.from({ length: 30 }, () => [200 + 600 * r.u(), 100 + 600 * r.u()] as Pt), { medians: m }, 0).ok) ok++
    expect(ok).toBe(0)
  })
})

describe('tolerance', () => {
  it('a higher setting accepts more, a lower one less', { timeout: 30_000 }, () => {
    const misses = (tol: number) => CHARS.reduce((t, m, i) => { const r = rng(i), done: Pt[][] = []; m.forEach((s, k) => { const d = hand(s, r, 45); if (!matchStroke(d, { medians: m }, k, done, tol).ok) t++; done.push(d) }); return t }, 0)
    const [strict, usual, lenient] = [misses(0.6), misses(1), misses(1.6)]
    expect(strict).toBeGreaterThan(usual); expect(usual).toBeGreaterThan(lenient)
  })
})
