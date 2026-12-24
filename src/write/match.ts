import type { CharData } from '../core/types'

/**
 * Judges one handwritten stroke against the expected one. Order and direction are strict, shape is lenient:
 * a rejected good stroke costs more trust than an accepted ugly one. Coordinates: 1024 square, y upwards
 * (the frame of the stroke data).
 */
export type Pt = [number, number]
export type Miss = 'order' | 'direction' | 'shape' | 'position' | 'length'
export type Verdict = { ok: true } | { ok: false; why: Miss }

const N = 24
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const pathLength = (p: Pt[]) => p.reduce((t, q, i) => (i ? t + dist(p[i - 1]!, q) : 0), 0)

/** n points at equal arc length. */
export function resample(p: Pt[], n = N): Pt[] {
  const total = pathLength(p)
  if (p.length < 2 || total === 0) return Array.from({ length: n }, () => [...p[0]!] as Pt)
  const out: Pt[] = [[...p[0]!] as Pt]
  let i = 1, before = 0
  for (let k = 1; k < n; k++) {
    const at = (total * k) / (n - 1)
    while (i < p.length - 1 && before + dist(p[i - 1]!, p[i]!) < at) { before += dist(p[i - 1]!, p[i]!); i++ }
    const a = p[i - 1]!, b = p[i]!, f = Math.min(1, (at - before) / (dist(a, b) || 1))
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f])
  }
  return out
}

/** The Pencil often leaves a tiny tick where it lands or lifts; cut it so that it does not bend the shape. */
export function clean(p: Pt[]): Pt[] {
  const out: Pt[] = []
  for (const q of p) if (!out.length || dist(out[out.length - 1]!, q) >= 4) out.push(q)
  return out.length ? out : p.slice(0, 1)
}

const mean = (p: Pt[]): Pt => { let x = 0, y = 0; for (const q of p) { x += q[0]; y += q[1] } return [x / p.length, y / p.length] }
const avgDist = (a: Pt[], b: Pt[]) => a.reduce((t, q, i) => t + dist(q, b[i]!), 0) / a.length

/** How different the shapes are once position and size are taken out, as a share of the reference length. */
function shapeError(u: Pt[], r: Pt[], refLen: number): number {
  const cu = mean(u), cr = mean(r)
  let uu = 0, ur = 0
  u.forEach((q, i) => { const x = q[0] - cu[0], y = q[1] - cu[1], a = r[i]![0] - cr[0], b = r[i]![1] - cr[1]; uu += x * x + y * y; ur += x * a + y * b })
  const s = uu === 0 ? 0 : Math.max(0, ur / uu)
  return avgDist(u.map((q) => [(q[0] - cu[0]) * s + cr[0], (q[1] - cu[1]) * s + cr[1]]), r) / refLen
}

/** Mean cosine between corresponding pieces: 1 = same way, −1 = backwards. */
function direction(u: Pt[], r: Pt[]): number {
  let t = 0, w = 0
  for (let i = 3; i < u.length; i += 3) {
    const ax = u[i]![0] - u[i - 3]![0], ay = u[i]![1] - u[i - 3]![1], bx = r[i]![0] - r[i - 3]![0], by = r[i]![1] - r[i - 3]![1]
    const n = Math.hypot(ax, ay) * Math.hypot(bx, by)
    if (n > 0) { t += (ax * bx + ay * by) / n; w++ }
  }
  return w ? t / w : 1
}

interface Fit { off: number; shape: number; dir: number; ratio: number; tap: boolean }
function fit(user: Pt[], ref: Pt[]): Fit {
  const ul = pathLength(user), rl = pathLength(ref), u = resample(user), r = resample(ref)
  return { off: avgDist(u, r), shape: ul < 30 ? 0 : shapeError(u, r, Math.max(rl, 120)), dir: ul < 30 ? 1 : direction(u, r), ratio: (ul + 40) / (rl + 40), tap: ul < 30 }
}

export const LIMITS = { off: 170, shape: 0.17, dir: 0.35, minRatio: 0.42, maxRatio: 2.1, tapMaxRef: 260 }

function judge(f: Fit, refLen: number, tol: number, first: boolean): Verdict {
  if (f.dir < -0.2) return { ok: false, why: 'direction' }
  if (f.tap ? refLen > LIMITS.tapMaxRef : f.ratio < LIMITS.minRatio / tol || f.ratio > LIMITS.maxRatio * tol) return { ok: false, why: 'length' }
  if (f.shape > LIMITS.shape * tol || f.dir < LIMITS.dir / tol) return { ok: false, why: 'shape' }
  // Long strokes may sit further from the ideal than dots, and nothing yet says where the first stroke belongs.
  if (f.off > LIMITS.off * tol * Math.min(1, 0.62 + refLen / 1300) * (first ? 1.3 : 1)) return { ok: false, why: 'position' }
  return { ok: true }
}

/** Scale and shift that map her character so far onto the reference, pulled towards "no change". */
export interface Frame { s: number; x: number; y: number }
const SAME: Frame = { s: 1, x: 0, y: 0 }
export function frameOf(done: Pt[][], refs: Pt[][]): Frame {
  if (!done.length) return SAME
  const u: Pt[] = [], r: Pt[] = []
  done.forEach((p, i) => { u.push(...resample(p, 12)); r.push(...resample(refs[i]!, 12)) })
  // Ridge: eight imaginary points at the corners of the cell that already fit, so one stroke cannot swing the frame.
  for (const c of [[112, 0], [912, 0], [112, 800], [912, 800], [512, 0], [512, 800], [112, 400], [912, 400]] as Pt[]) { u.push(c); r.push(c) }
  const cu = mean(u), cr = mean(r)
  let uu = 0, ur = 0
  u.forEach((q, i) => { const x = q[0] - cu[0], y = q[1] - cu[1]; uu += x * x + y * y; ur += x * (r[i]![0] - cr[0]) + y * (r[i]![1] - cr[1]) })
  const s = Math.min(1.5, Math.max(0.7, ur / uu))
  return { s, x: cr[0] - s * cu[0], y: cr[1] - s * cu[1] }
}
const apply = (f: Frame, p: Pt[]): Pt[] => (f === SAME ? p : p.map((q) => [q[0] * f.s + f.x, q[1] * f.s + f.y]))

/**
 * @param stroke  what she drew
 * @param index   the stroke expected now
 * @param done    her accepted strokes so far (index of them), to allow for a small or shifted character
 */
export function matchStroke(stroke: Pt[], data: Pick<CharData, 'medians'>, index: number, done: Pt[][] = [], tol = 1): Verdict {
  const user = clean(stroke), frame = frameOf(done, data.medians), moved = apply(frame, user)
  const best = (j: number) => {
    const ref = data.medians[j]!, len = pathLength(ref)
    const a = fit(user, ref), b = frame === SAME ? a : fit(moved, ref)
    const va = judge(a, len, tol, index === 0), vb = judge(b, len, tol, index === 0)
    // The raw position counts too: the frame is only an estimate.
    return vb.ok || !va.ok ? { v: vb, off: b.off } : { v: va, off: a.off }
  }
  const want = best(index)
  let other = Infinity
  for (let j = index + 1; j < data.medians.length; j++) { const o = best(j); if (o.v.ok && o.off < other) other = o.off }
  // Clearly another stroke of the same character: she knows the shape but not the order.
  if (want.v.ok) return other < 60 && other < want.off * 0.5 && want.off - other > 60 ? { ok: false, why: 'order' } : want.v
  if (other < Infinity && want.v.why !== 'direction') return { ok: false, why: 'order' }
  return want.v
}
