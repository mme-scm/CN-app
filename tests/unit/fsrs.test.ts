/**
 * The scheduler's memory model against a second, separately written FSRS-6.
 * Source of formulas and default parameters: "The Algorithm" in the awesome-fsrs wiki (sections FSRS-4.5, 5 and 6)
 * and py-fsrs 6 (`Scheduler`), read 24 Dec 2026. Nothing below comes from ts-fsrs, which src/core/fsrs.ts wraps.
 */
import { describe, expect, it } from 'vitest'
import { interval, retrievability, step, type Memory } from '../../src/core/fsrs'
import type { Grade } from '../../src/core/types'

const w = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542] as const
const E = Math.E
const clampD = (d: number) => Math.min(10, Math.max(1, d))
const clampS = (s: number) => Math.max(0.001, s)
const factor = 0.9 ** (-1 / w[20]) - 1
const refR = (t: number, s: number) => (1 + (factor * t) / s) ** -w[20]
const d0 = (g: number) => w[4] - E ** (w[5] * (g - 1)) + 1
function nextD(d: number, g: number) {
  const damped = d + (-w[6] * (g - 3) * (10 - d)) / 9
  return clampD(w[7] * d0(4) + (1 - w[7]) * damped)
}
function refStep(m: Memory | null, g: number, days: number): Memory {
  if (!m) return { stability: clampS(w[g - 1]!), difficulty: clampD(d0(g)) }
  const { stability: s, difficulty: d } = m
  let next: number
  if (days < 1) {
    const inc = E ** (w[17] * (g - 3 + w[18])) * s ** -w[19]
    next = s * (g >= 2 ? Math.max(1, inc) : inc)
  } else {
    const r = refR(days, s)
    next = g === 1
      ? Math.min(w[11] * d ** -w[12] * ((s + 1) ** w[13] - 1) * E ** ((1 - r) * w[14]), s / E ** (w[17] * w[18]))
      : s * (1 + E ** w[8] * (11 - d) * s ** -w[9] * (E ** ((1 - r) * w[10]) - 1) * (g === 2 ? w[15] : 1) * (g === 4 ? w[16] : 1))
  }
  return { stability: clampS(next), difficulty: nextD(d, g) }
}
const refInterval = (s: number, retention: number) => Math.min(365, Math.max(1, Math.round((s / factor) * (retention ** (-1 / w[20]) - 1))))

/** Small seeded generator, so that a failure can be repeated. */
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }
const near = (a: number, b: number, what: string) => expect(Math.abs(a - b) / Math.max(1e-3, Math.abs(b)), `${what}: ${a} vs ${b}`).toBeLessThan(1e-4)

describe('FSRS-6 against an independent implementation', () => {
  it('agrees over 2000 random histories with same-day repeats and gaps of up to three years', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const r = rng(seed)
      let mine: Memory | null = null, ref: Memory | null = null
      const n = 2 + Math.floor(r() * 25)
      for (let i = 0; i < n; i++) {
        const g = (1 + Math.floor(r() * 4)) as Grade
        const kind = r()
        const days = i === 0 || kind < 0.3 ? 0 : kind < 0.8 ? 1 + Math.floor(r() * 30) : 1 + Math.floor(r() * 1100)
        mine = step(mine, g, days); ref = refStep(ref, g, days)
        near(mine.stability, ref.stability, `seed ${seed} step ${i} stability`)
        near(mine.difficulty, ref.difficulty, `seed ${seed} step ${i} difficulty`)
        for (const q of [0.75, 0.85, 0.9, 0.97]) expect(Math.abs(interval(mine, q) - refInterval(ref.stability, q)), `seed ${seed} interval at ${q}`).toBeLessThanOrEqual(ref.stability > 1000 ? 1 : 0)
        for (const t of [0, 0.5, 1, 10, 400]) near(retrievability(mine, t), refR(t, ref.stability), 'retrievability')
      }
    }
  })

  it('reproduces values worked out by hand', () => {
    // First answers: stability is w0..w3; difficulty 1 + w4 - e^(w5 (G-1)).
    expect(step(null, 1, 0)).toMatchObject({ stability: 0.212 })
    expect(step(null, 3, 0).stability).toBe(2.3065)
    expect(step(null, 1, 0).difficulty).toBeCloseTo(6.4133, 6)
    expect(step(null, 3, 0).difficulty).toBeCloseTo(7.4133 - 5.2952, 4) // e^1.6668 = e^1.6 · e^0.0668 = 4.95303 · 1.06908
    // By definition recall is 90 % when the time since the review equals the stability.
    expect(retrievability({ stability: 40, difficulty: 5 }, 40)).toBeCloseTo(0.9, 6)
    expect(interval({ stability: 40, difficulty: 5 }, 0.9)).toBe(40)
  })

  it('never schedules sooner than a day or later than the limit, and a higher target never means a longer wait', () => {
    expect(interval({ stability: 0.001, difficulty: 10 }, 0.97)).toBe(1)
    expect(interval({ stability: 30_000, difficulty: 1 }, 0.9)).toBe(365)
    for (const s of [0.5, 3, 20, 200]) for (let q = 0.75; q < 0.97; q += 0.01) expect(interval({ stability: s, difficulty: 5 }, q + 0.01)).toBeLessThanOrEqual(interval({ stability: s, difficulty: 5 }, q))
  })

  it('a better grade never gives a lower stability', () => {
    const r = rng(7)
    for (let i = 0; i < 500; i++) {
      const m = { stability: 0.1 + r() * 200, difficulty: 1 + r() * 9 }, t = Math.floor(r() * 300)
      const s = ([1, 2, 3, 4] as Grade[]).map((g) => step(m, g, t).stability)
      expect(s[0]! <= s[1]! && s[1]! <= s[2]! && s[2]! <= s[3]!, JSON.stringify({ m, t, s })).toBe(true)
    }
  })
})
