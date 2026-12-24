/**
 * Pitch tracking for shadowing. Pure functions, no DOM.
 *
 * Method: low-pass and downsample to 8 kHz, normalised square difference function (McLeod) on windows centred
 * on the frame, several candidates per frame, then the best path through all candidates (Viterbi). Choosing the
 * path for the whole clip at once is what removes octave jumps; picking the best peak per frame does not.
 */

const RATE = 8000
/** One estimate every 10 ms. */
export const HOP = 0.01
/** The search starts below the 70 Hz we care about, so that the bottom of a low third tone is not reported an octave up. */
const F_MIN = 55
const F_MAX = 500
/** Longer smears a falling tone, shorter loses low voices. */
const WINDOW = 0.025
const CANDIDATES = 8
/** Strength (0–1) a periodic candidate must beat to count as voice. Random noise peaks at about 0.3 here. */
const VOICING = 0.5
/** A period and its double fit a steady voice equally well (the double even better when the voice creaks); per octave, prefer the shorter one by this much. */
const OCTAVE_COST = 0.03
/** Cost of moving one octave between neighbouring frames. A fast fourth tone moves about 0.07 octave per frame. */
const JUMP_COST = 0.6
/** Cost of starting or ending voice, so that single frames do not flicker. */
const SWITCH_COST = 0.12
/** Frames this far below the loud parts of the clip (as amplitude) no longer count as voice. 0.03 = -30 dB. */
const QUIET = 0.03
/** In her own takes voice must also be this many times louder than the room, */
const ABOVE_ROOM = 3
/** but nothing louder than this share of the loud parts is ever dropped. 0.15 = -16 dB. */
const ROOM_CAP = 0.15
/** Below this (-76 dBFS) a clip is silence, whatever its shape. */
const SILENCE = 1.6e-4

export interface PitchTrack {
  /** Seconds between frames; frame i is centred on i * hop. */
  hop: number
  /** Hz, 0 = no voice. */
  f0: Float32Array
}

/** Low-pass at 0.8 kHz and convert to 8 kHz. Windowed sinc, evaluated at the output instants, so any input rate works. */
export function downsample(x: Float32Array, rate: number): Float32Array {
  if (rate < RATE) throw new Error(`Sample rate too low: ${rate}`)
  // Low harmonics only: when the pitch glides, high ones fall out of step within one window. The transition is 1 kHz
  // wide, so the stop band starts near 1.3 kHz, far below the new Nyquist limit of 4 kHz.
  const cut = 800 / rate
  const half = Math.ceil((1.55 * rate) / 1000)
  const taps = 2 * half
  const PHASES = 64
  const bank = Array.from({ length: PHASES }, (_, p) => {
    const h = new Float32Array(taps)
    let sum = 0
    for (let k = 0; k < taps; k++) {
      const d = k - half + 1 - p / PHASES
      const s = d === 0 ? 2 * cut : Math.sin(2 * Math.PI * cut * d) / (Math.PI * d)
      h[k] = s * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)))
      sum += h[k]!
    }
    for (let k = 0; k < taps; k++) h[k]! /= sum
    return h
  })
  const step = rate / RATE
  const out = new Float32Array(Math.floor(x.length / step))
  for (let n = 0; n < out.length; n++) {
    const q = Math.round(n * step * PHASES)
    const at = Math.floor(q / PHASES) - half + 1
    const h = bank[q % PHASES]!
    const from = Math.max(0, -at), to = Math.min(taps, x.length - at)
    let s = 0
    for (let k = from; k < to; k++) s += h[k]! * x[at + k]!
    out[n] = s
  }
  return out
}

/** Second-order high-pass at 80 Hz: removes offset, handling noise and rumble. A lower voice is still tracked by its upper harmonics. */
function highpass(x: Float32Array): Float32Array {
  const w = (2 * Math.PI * 80) / RATE, a = Math.sin(w) / Math.SQRT2, c = Math.cos(w), a0 = 1 + a
  const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, a1 = (-2 * c) / a0, a2 = (1 - a) / a0
  const y = new Float32Array(x.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!, r = b0 * v + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2
    x2 = x1; x1 = v; y2 = y1; y1 = r; y[i] = r
  }
  return y
}

interface Frame { f: number[]; s: number[]; /** strength of "no voice" */ quiet: number; rms: number }

function candidates(x: Float32Array, room: boolean): Frame[] {
  const lo = Math.floor(RATE / F_MAX), hi = Math.ceil(RATE / F_MIN)
  const W = Math.round(WINDOW * RATE), H = Math.round(HOP * RATE)
  const n = Math.floor(x.length / H) + 1
  const pad = W + hi
  const p = new Float32Array(x.length + 2 * pad)
  p.set(x, pad)
  const power = new Float64Array(p.length + 1)
  for (let i = 0; i < p.length; i++) power[i + 1] = power[i]! + p[i]! * p[i]!
  const energy = (from: number) => power[from + W]! - power[from]!

  const rms = Array.from({ length: n }, (_, i) => Math.sqrt(energy(pad + i * H - (W >> 1)) / W))
  const byLoudness = [...rms].sort((a, b) => a - b), loud = byLoudness[Math.floor(n * 0.95)] ?? 0
  let limit = loud * QUIET
  // A fridge or fan has a pitch too. Its loudness is that of the quietest frames, provided the clip contains some room.
  if (room) limit = Math.max(limit, Math.min(ABOVE_ROOM * (byLoudness[Math.floor(n * 0.1)] ?? 0), loud * ROOM_CAP))
  const r = new Float32Array(hi + 2)
  return rms.map((level, i) => {
    const fr: Frame = { f: [], s: [], quiet: 1, rms: level }
    if (level < SILENCE || level < limit * 0.5) return fr
    // Fades from "loudness says nothing" to "too quiet to be voice" over 6 dB, so there is no hard edge.
    fr.quiet = VOICING + 0.5 * Math.min(1, Math.max(0, (limit - level) / (limit * 0.5)))
    const c = pad + i * H - (W >> 1)
    for (let t = lo - 1; t <= hi + 1; t++) {
      // Both windows move outwards from the frame centre, so a gliding tone is not read early or late.
      const a = c - (t >> 1), b = a + t
      let s = 0
      for (let k = 0; k < W; k++) s += p[a + k]! * p[b + k]!
      const e = energy(a) + energy(b)
      r[t] = e > 0 ? (2 * s) / e : 0
    }
    const found: [number, number][] = []
    for (let t = lo; t <= hi; t++) {
      const v = r[t]!, l = r[t - 1]!, g = r[t + 1]!
      if (v < 0.3 || v < l || v <= g) continue
      const curve = l - 2 * v + g, d = curve < 0 ? (0.5 * (l - g)) / curve : 0
      const lag = t + d
      found.push([RATE / lag, Math.min(1, v - 0.25 * (l - g) * d) + OCTAVE_COST * Math.log2(RATE / lag / 200)])
    }
    found.sort((a, b) => b[1] - a[1])
    for (const [f, s] of found.slice(0, CANDIDATES)) { fr.f.push(f); fr.s.push(s) }
    return fr
  })
}

/** Best path through the candidates. `centre` (Hz) makes pitches more than 0.8 octave away from it less likely. */
function bestPath(frames: Frame[], centre: number | null): Float32Array {
  const back: Int8Array[] = []
  let score: number[] = [], prev: number[] = []
  for (const fr of frames) {
    const n = fr.f.length + 1 // state 0 = no voice
    const from = new Int8Array(n), next = new Array<number>(n)
    const logs = [0, ...fr.f.map(Math.log2)]
    for (let j = 0; j < n; j++) {
      let own = j === 0 ? fr.quiet : fr.s[j - 1]!
      if (j > 0 && centre) own -= 0.4 * Math.max(0, Math.abs(logs[j]! - Math.log2(centre)) - 0.8)
      let best = score.length ? -Infinity : 0
      for (let i = 0; i < score.length; i++) {
        const move = i === 0 ? (j === 0 ? 0 : SWITCH_COST) : j === 0 ? SWITCH_COST : JUMP_COST * Math.abs(logs[j]! - prev[i]!)
        const v = score[i]! - move
        if (v > best) { best = v; from[j] = i }
      }
      next[j] = best + own
    }
    back.push(from); score = next; prev = logs
  }
  const out = new Float32Array(frames.length)
  let j = score.indexOf(Math.max(...score))
  for (let i = frames.length - 1; i >= 0; i--) { out[i] = j > 0 ? frames[i]!.f[j - 1]! : 0; j = back[i]![j]! }
  return out
}

const sorted = (a: number[]) => a.sort((x, y) => x - y)
const median = (a: number[]) => { const s = sorted([...a]), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2 }
const semis = (a: number, b: number) => 12 * Math.log2(a / b)

/** Stretches of voice as [first, last] frame. Also cuts where the pitch leaps more than 4 semitones in 10 ms: no voice does that. */
function runs(f0: Float32Array): [number, number][] {
  const out: [number, number][] = []
  let a = -1
  for (let i = 0; i <= f0.length; i++) {
    const on = i < f0.length && f0[i]! > 0
    if (a >= 0 && (!on || Math.abs(semis(f0[i]!, f0[i - 1]!)) > 4)) { out.push([a, i - 1]); a = -1 }
    if (a < 0 && on) a = i
  }
  return out
}

/**
 * `room`: for recordings that contain the room before and after the speech, that is, her own takes. A steady hum is
 * then told apart from her voice. Not for model clips: they are cut tightly, their quietest moments are speech.
 */
export interface TrackOptions { room?: boolean }

export function trackPitch(pcm: Float32Array, rate: number, { room = false }: TrackOptions = {}): PitchTrack {
  const frames = candidates(highpass(downsample(pcm, rate)), room)
  let f0 = bestPath(frames, null)
  // Second pass around this speaker's own middle: settles whole syllables that landed an octave off in the first.
  const voiced = [...f0].filter((f) => f > 0)
  if (voiced.length >= 10) f0 = bestPath(frames, median(voiced))

  // A dropout of one or two frames inside a syllable is closed, but only when the sound itself went on: same
  // loudness, same pitch on both sides. A consonant that stops the voice makes a dip in loudness and stays a gap.
  const r = runs(f0)
  for (let k = 1; k < r.length; k++) {
    const a = r[k - 1]![1], b = r[k]![0], fa = f0[a]!, fb = f0[b]!
    if (b - a > 3 || b - a < 2 || Math.abs(semis(fb, fa)) > 2) continue
    const level = Math.min(frames[a]!.rms, frames[b]!.rms)
    let steady = true
    for (let i = a + 1; i < b; i++) steady &&= frames[i]!.rms > level * 0.7
    if (steady) for (let i = a + 1; i < b; i++) f0[i] = fa * (fb / fa) ** ((i - a) / (b - a))
  }

  const out = new Float32Array(f0.length)
  for (let [a, b] of runs(f0)) {
    if (b - a + 1 < 4) continue // under 40 ms: a click or a chance match, not a vowel
    // The outermost frames look half into silence and report the pitch a little further in, a small false hook.
    if (b - a + 1 >= 10) { a++; b-- }
    for (let i = a; i <= b; i++) {
      // Five-point median, narrower towards the ends so that the start and end of a tone keep their value.
      const w = Math.min(2, i - a, b - i)
      out[i] = median([...f0.subarray(i - w, i + w + 1)])
    }
  }
  return { hop: HOP, f0: out }
}

export interface ContourPoint { /** 0 = first voiced moment, 1 = last */ x: number; /** semitones above or below the speaker's own median */ st: number }
export interface Contour {
  /** One entry per uninterrupted stretch of voice; the gaps between them are real. */
  parts: ContourPoint[][]
  /** Real time from the first to the last voiced moment. */
  seconds: number
  /** The speaker's median pitch, Hz. */
  median: number
}

/**
 * Track -> contour that can be laid over another speaker's.
 *
 * Height: semitones relative to the speaker's own median, so a high and a low voice share one scale.
 *
 * Time: both contours are stretched linearly so that first and last voiced moment coincide. Dynamic time warping
 * would fit the two lines better, and that is what is wrong with it: it moves every rise and fall to where the
 * model has one, hides a syllable held too long, and can make a wrong tone look nearly right. With a linear stretch
 * overall speed no longer matters, but rhythm inside the sentence stays visible as she spoke it.
 */
export function toContour(t: PitchTrack): Contour | null {
  let r = runs(t.f0)
  // A short sound far from everything else at either end (breath, chair, tap) must not set the time axis.
  const stray = (a: [number, number] | undefined, gap: number) => !!a && (a[1] - a[0] + 1) * t.hop < 0.08 && gap * t.hop > 0.35
  while (r.length > 1 && stray(r[0], r[1]![0] - r[0]![1])) r = r.slice(1)
  while (r.length > 1 && stray(r.at(-1), r.at(-1)![0] - r.at(-2)![1])) r = r.slice(0, -1)
  if (!r.length) return null
  const first = r[0]![0], last = r.at(-1)![1], span = last - first
  const all = r.flatMap(([a, b]) => [...t.f0.subarray(a, b + 1)])
  if (all.length < 8) return null
  const mid = median(all)
  return {
    parts: r.map(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => ({ x: (a + i - first) / span, st: semis(t.f0[a + i]!, mid) }))),
    seconds: span * t.hop,
    median: mid,
  }
}

export const contourOf = (pcm: Float32Array, rate: number, options?: TrackOptions) => toContour(trackPitch(pcm, rate, options))

export type Shape = 'level' | 'rise' | 'fall' | 'dip' | 'peak'
/** Direction of one stretch of voice, for the text alternative of the drawing. */
export function shapeOf(p: ContourPoint[]): Shape {
  const edge = Math.max(1, Math.round(p.length / 5)), T = 1.5
  const mean = (a: ContourPoint[]) => a.reduce((s, q) => s + q.st, 0) / a.length
  const start = mean(p.slice(0, edge)), end = mean(p.slice(-edge)), st = p.map((q) => q.st)
  if (Math.min(start, end) - Math.min(...st) > T) return 'dip'
  if (Math.max(...st) - Math.max(start, end) > T) return 'peak'
  return end - start > T ? 'rise' : start - end > T ? 'fall' : 'level'
}
