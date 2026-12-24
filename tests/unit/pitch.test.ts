import { describe, expect, it } from 'vitest'
import { BLOCK, encodeWav, EndDetector, recordingLimit, rms, trimSilence } from '../../src/speech/level'
import { contourOf, HOP, shapeOf, toContour, trackPitch } from '../../src/speech/pitch'

/*
 * Ground truth: voices synthesised here from a pitch curve that is known exactly. A glottal pulse train (Rosenberg
 * pulse, optional period and loudness irregularity and breath noise) goes through four vowel resonances, so that the
 * strongest harmonic is often not the first, which is what makes trackers jump an octave.
 */
type Curve = (t: number) => number
function random(seed: number) {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
}
const normal = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r())

const VOWELS = {
  a: [[800, 80], [1200, 90], [2600, 120], [3500, 150]], i: [[290, 50], [2300, 100], [3000, 120], [3700, 150]], u: [[320, 50], [750, 70], [2400, 120], [3300, 150]],
  e: [[480, 60], [1300, 80], [2500, 120], [3500, 150]], ao: [[620, 70], [950, 80], [2500, 120], [3400, 150]],
} as const
type Vowel = keyof typeof VOWELS
const ALL = Object.keys(VOWELS) as Vowel[]
interface Voice { rate?: number; dur: number; f0: Curve; vowel?: Vowel; amp?: Curve; jitter?: Curve; shimmer?: number; breath?: number; open?: number; seed?: number }

function voice({ rate = 16000, dur, f0, vowel = 'a', amp = () => 1, jitter = () => 0, shimmer = 0, breath = 0, open = 0.6, seed = 1 }: Voice): Float32Array {
  const n = Math.round(rate * dur), r = random(seed), size = f0(dur / 2) > 160 ? 1.15 : 1
  let y = new Float64Array(n), phase = 1, scale = 1, loud = 1
  for (let i = 0; i < n; i++) {
    const t = i / rate, f = f0(t)
    if (!f) { phase = 1; continue }
    phase += (f * scale) / rate
    if (phase >= 1) { phase %= 1; scale = Math.max(0.5, 1 + jitter(t) * normal(r)); loud = Math.max(0.1, 1 + shimmer * normal(r)) }
    const p = phase / open, a = 0.67
    y[i] = loud * (p < a ? ((0.5 * Math.PI) / a) * Math.sin((Math.PI * p) / a) : p < 1 ? (-Math.PI / 2 / (1 - a)) * Math.sin((Math.PI * (p - a)) / (1 - a) / 2) : 0) + breath * normal(r)
  }
  for (const [freq, width] of VOWELS[vowel]) {
    const R = Math.exp((-Math.PI * width) / rate), c = 2 * R * Math.cos((2 * Math.PI * freq * size) / rate), d = -R * R, z = new Float64Array(n)
    for (let i = 0; i < n; i++) z[i] = (1 - c - d) * y[i]! + c * (z[i - 1] ?? 0) + d * (z[i - 2] ?? 0)
    y = z
  }
  const out = Float32Array.from(y, (v, i) => v * amp(i / rate))
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
  return out.map((v) => (v / peak) * 0.3)
}
function noise(n: number, colour: 'white' | 'pink' | 'brown', seed = 7): Float32Array {
  const r = random(seed); let b0 = 0, b1 = 0, b2 = 0, sum = 0
  return Float32Array.from({ length: n }, () => {
    const w = normal(r)
    if (colour === 'white') return w
    if (colour === 'brown') return (sum = 0.995 * sum + w)
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913
    return b0 + b1 + b2 + w * 0.1848
  })
}
const addNoise = (x: Float32Array, snr: number, colour: 'white' | 'pink' | 'brown' = 'white', seed = 7) => {
  const e = noise(x.length, colour, seed), k = rms(x) / rms(e) / 10 ** (snr / 20)
  return x.map((v, i) => v + e[i]! * k)
}

/** Tone contours in semitones around the speaker's middle, over the length of the syllable (0–1). */
const TONE: Record<number, Curve> = { 1: () => 4, 2: (x) => -2 + 6 * Math.max(0, (x - 0.2) / 0.8), 3: (x) => (x < 0.55 ? -1 - (6 * x) / 0.55 : -7 + (5 * (x - 0.55)) / 0.45), 4: (x) => 5 - 11 * x }
const PAD = 0.15
/** One syllable with silence around it. */
const syllable = (tone: number, base: number, dur = 0.3): Curve => (t) => (t < PAD || t >= PAD + dur ? 0 : base * 2 ** (TONE[tone]!((t - PAD) / dur) / 12))
const swell = (dur = 0.3): Curve => (t) => Math.max(0, Math.min(1, (t - PAD) / 0.03, (PAD + dur - t) / 0.06))

/** Compare with the truth. Frames within 20 ms of a change of voicing are left out of the voicing counts: there both answers are right. */
function measure(x: Float32Array, rate: number, truth: Curve) {
  const { f0 } = trackPitch(x, rate), cents: number[] = []
  let gross = 0, missed = 0, voiced = 0, invented = 0, silent = 0
  f0.forEach((f, i) => {
    const t = i * HOP, want = truth(t), sure = [-0.02, 0.02].every((d) => truth(t + d) > 0 === want > 0)
    if (sure && want > 0) { voiced++; if (!f) missed++ }
    if (sure && !want) { silent++; if (f) invented++ }
    if (f && want > 0) { cents.push(Math.abs(1200 * Math.log2(f / want))); if (Math.abs(f / want - 1) > 0.2) gross++ }
  })
  cents.sort((a, b) => a - b)
  return { median: cents[cents.length >> 1] ?? Infinity, p95: cents[Math.floor(cents.length * 0.95)] ?? Infinity, gross: gross / Math.max(1, cents.length), missed: missed / Math.max(1, voiced), invented: invented / Math.max(1, silent) }
}
const share = (f0: Float32Array) => f0.filter((f) => f > 0).length / f0.length

describe('pitch tracking against known curves', () => {
  for (const [who, base] of [['male', 110], ['female', 220]] as const) for (const tone of [1, 2, 3, 4]) {
    it(`tone ${tone}, ${who} voice, five vowels, clean and at 20 dB`, () => {
      const f0 = syllable(tone, base)
      for (const vowel of ALL) for (const snr of [null, 20]) {
        const x = voice({ dur: 0.6, f0, amp: swell(), vowel, jitter: () => 0.005, shimmer: 0.03, breath: 0.05 })
        const m = measure(snr ? addNoise(x, snr) : x, 16000, f0)
        expect(m.median, vowel).toBeLessThan(25)
        expect(m.p95, vowel).toBeLessThan(80)
        expect(m.gross, vowel).toBe(0)
        expect(m.missed, vowel).toBeLessThan(0.05)
        expect(m.invented, vowel).toBe(0)
      }
    })
  }

  it('gives the same answer at 16, 44.1 and 48 kHz', () => {
    for (const rate of [16000, 44100, 48000]) for (const tone of [1, 2, 3, 4]) {
      const f0 = syllable(tone, 200), m = measure(voice({ rate, dur: 0.6, f0, amp: swell() }), rate, f0)
      expect(m.median).toBeLessThan(20)
      expect(m.gross).toBe(0)
      expect(m.missed + m.invented).toBeLessThan(0.05)
    }
  })

  it('finds the pitch when the first harmonic is missing or weak', () => {
    for (const [base, first] of [[110, 0], [110, 0.05], [220, 0], [220, 0.05]] as const) for (const tone of [1, 2, 3, 4]) {
      const f0 = syllable(tone, base), rate = 16000, env = swell()
      let phase = 0
      const x = Float32Array.from({ length: 0.6 * rate }, (_, i) => {
        const f = f0(i / rate); phase += (2 * Math.PI * f) / rate
        let s = 0
        for (let k = 1; k * f < 4000 && f; k++) s += (k === 1 ? first : 1 / k) * Math.sin(k * phase)
        return 0.2 * s * env(i / rate)
      })
      const m = measure(x, rate, f0)
      expect(m.median).toBeLessThan(25)
      expect(m.gross).toBe(0)
      expect(m.missed).toBeLessThan(0.05)
    }
  })

  it('does not double the pitch when the second harmonic dominates', () => {
    // First resonance right on the second harmonic, pressed voice: the first harmonic holds a few per cent of the energy.
    for (const vowel of ['i', 'u'] as const) for (const f of [145, 160, 170, 190]) {
      const m = measure(voice({ dur: 0.6, f0: (t) => (t >= PAD && t < 0.45 ? f : 0), amp: swell(), vowel, open: 0.35 }), 16000, (t) => (t >= PAD && t < 0.45 ? f : 0))
      expect(m.gross).toBe(0)
      expect(m.median).toBeLessThan(15)
    }
  })

  it('stays on the right octave through a creaky low third tone', () => {
    // Down to 0.45 of the middle with periods varying by 12 % and loudness by 30 %. Gaps are allowed there, wrong heights are not.
    const D = 0.6, low = (t: number) => t > PAD + 0.33 * D && t < PAD + 0.67 * D
    for (const base of [110, 220]) {
      let modal = 0, found = 0, wrong = 0, all = 0
      for (let seed = 1; seed <= 20; seed++) {
        const f0: Curve = (t) => { const x = (t - PAD) / D; return x < 0 || x >= 1 ? 0 : base * 2 ** ((x < 0.35 ? -1 - (13 * x) / 0.35 : x < 0.65 ? -14 : -14 + (13 * (x - 0.65)) / 0.35) / 12) }
        const x = voice({ rate: 48000, dur: D + 2 * PAD, f0, seed, jitter: (t) => (low(t) ? 0.12 : 0.01), shimmer: 0.15, amp: (t) => swell(D)(t) * (low(t) ? 0.4 : 1) })
        trackPitch(x, 48000).f0.forEach((f, i) => {
          const t = i * HOP, want = f0(t)
          if (f && want) { all++; if (Math.abs(f / want - 1) > 0.35) wrong++ }
          if (want > 70 && t > PAD + 0.02 && t < PAD + D - 0.02 && !low(t - 0.02) && !low(t + 0.02)) { modal++; if (f) found++ }
        })
      }
      expect(wrong / all, `${base} Hz`).toBeLessThan(0.02)
      expect(found / modal, `${base} Hz`).toBeGreaterThan(0.9)
    }
  })

  it('leaves unvoiced consonants as gaps, silent or hissing', () => {
    for (const hiss of [0, 0.03]) for (const base of [110, 220]) for (const gap of [0.05, 0.08, 0.12]) {
      const a = 0.4, f0: Curve = (t) => (t >= PAD && t < a ? base * (1.2 - (t - PAD)) : t >= a + gap && t < a + gap + 0.25 ? base * (0.9 + (t - a - gap)) : 0)
      const x = voice({ rate: 48000, dur: 1, f0, amp: (t) => (f0(t) ? 1 : 0), vowel: 'e' }), r = random(3)
      if (hiss) for (let i = Math.round(a * 48000); i < (a + gap) * 48000; i++) x[i]! += hiss * normal(r)
      const m = measure(x, 48000, f0), { f0: got } = trackPitch(x, 48000)
      expect(m.median).toBeLessThan(20)
      expect(m.gross).toBe(0)
      expect(m.missed).toBeLessThan(0.05)
      expect(got.subarray(Math.ceil(a / HOP), Math.floor((a + gap) / HOP) + 1).some((f) => f === 0)).toBe(true)
      expect(contourOf(x, 48000)!.parts).toHaveLength(2)
    }
  })

  it('hears no voice in silence and noise', () => {
    expect(share(trackPitch(new Float32Array(48000), 48000).f0)).toBe(0)
    expect(trackPitch(new Float32Array(0), 48000).f0.length).toBeLessThan(2)
    for (const colour of ['white', 'pink', 'brown'] as const) for (const rate of [16000, 48000]) for (let seed = 1; seed <= 5; seed++) {
      expect(share(trackPitch(noise(rate * 2, colour, seed).map((v) => v * 0.02), rate).f0), `${colour} ${rate} ${seed}`).toBeLessThan(0.03)
    }
  })

  it('does not care about loudness or an offset', () => {
    const f0 = syllable(4, 180), x = voice({ dur: 0.6, f0, amp: swell() })
    for (const y of [x.map((v) => v * 0.02), x.map((v) => v * 3), x.map((v) => v + 0.2)]) {
      const m = measure(y, 16000, f0)
      expect(m.median).toBeLessThan(20)
      expect(m.gross + m.missed + m.invented).toBe(0)
    }
  })

  it('tracks a five second clip fast enough for a tablet', () => {
    const x = voice({ rate: 48000, dur: 5, f0: (t) => 200 + 50 * Math.sin(6 * t) })
    trackPitch(x, 48000)
    const t = performance.now()
    trackPitch(x, 48000)
    expect(performance.now() - t).toBeLessThan(200)
  })
})

/** Tones one after another, with 60 ms closures between them. */
function phrase(tones: number[], base: number, dur: number): Curve {
  const step = dur + 0.06
  return (t) => { const u = t - PAD, k = Math.floor(u / step), x = (u - k * step) / dur; return u < 0 || k >= tones.length || x >= 1 ? 0 : base * 2 ** (TONE[tones[k]!]!(x) / 12) }
}
const speak = (tones: number[], base: number, dur: number) => {
  const f0 = phrase(tones, base, dur)
  return voice({ rate: 48000, dur: 2 * PAD + tones.length * (dur + 0.06), f0, amp: (t) => (f0(t) ? 1 : 0) })
}

describe('contours', () => {
  const at = (c: NonNullable<ReturnType<typeof contourOf>>, x: number) => c.parts.flat().reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a))

  it('lays the same words of a slow low voice over those of a fast high one', () => {
    const tones = [1, 4, 2, 3], man = contourOf(speak(tones, 110, 0.36), 48000)!, woman = contourOf(speak(tones, 230, 0.24), 48000)!
    expect(man.seconds / woman.seconds).toBeGreaterThan(1.3)
    expect(man.parts).toHaveLength(4)
    expect(woman.parts).toHaveLength(4)
    const off = woman.parts.flat().map((p) => Math.abs(p.st - at(man, p.x).st)).sort((a, b) => a - b)
    expect(off[off.length >> 1]).toBeLessThan(0.5)
    expect(off[Math.floor(off.length * 0.9)]).toBeLessThan(1.5)
  })
  it('keeps a wrong tone and a lengthened syllable visible', () => {
    const right = contourOf(speak([1, 4], 200, 0.3), 48000)!, wrong = contourOf(speak([1, 2], 200, 0.3), 48000)!
    expect(right.parts.map(shapeOf)).toEqual(['level', 'fall'])
    expect(wrong.parts.map(shapeOf)).toEqual(['level', 'rise'])
    // First syllable twice as long as the second: the break moves from the middle to about two thirds.
    const f0: Curve = (t) => (t >= 0.1 && t < 0.7 ? 220 : t >= 0.76 && t < 1.06 ? 180 : 0)
    const long = contourOf(voice({ rate: 48000, dur: 1.2, f0, amp: (t) => (f0(t) ? 1 : 0) }), 48000)!
    expect(right.parts[1]![0]!.x).toBeCloseTo(0.545, 1)
    expect(long.parts[1]![0]!.x).toBeCloseTo(0.69, 1)
  })
  it('names the direction of the four tones', () => {
    expect([1, 2, 3, 4].map((n) => shapeOf(contourOf(speak([n], 200, 0.35), 48000)!.parts[0]!))).toEqual(['level', 'rise', 'dip', 'fall'])
  })
  it('does not let a stray sound set the time axis, and copes with nothing', () => {
    const f0 = new Float32Array(300)
    f0.fill(200, 2, 7); f0.fill(210, 100, 200); f0.fill(150, 290, 295)
    const c = toContour({ hop: HOP, f0 })!
    expect(c.parts).toHaveLength(1)
    expect(c.seconds).toBeCloseTo(0.99)
    expect(toContour({ hop: HOP, f0: new Float32Array(100) })).toBeNull()
    expect(contourOf(noise(48000, 'pink').map((v) => v * 0.02), 48000)).toBeNull()
  })
})

describe('a room that hums', () => {
  // Her take: room, three syllables with pauses, room. The hum has the first three harmonics of 120 Hz, as mains motors do.
  const rate = 48000, tones = [1, 4, 2], dur = 0.3, step = 0.5
  const f0: Curve = (t) => { const u = t - 0.8, k = Math.floor(u / step), x = (u - k * step) / dur; return u < 0 || k >= 3 || x >= 1 ? 0 : 210 * 2 ** (TONE[tones[k]!]!(x) / 12) }
  const take = (hum: number | null, hiss = -50) => {
    const v = voice({ rate, dur: 3.6, f0, vowel: 'e', amp: (t) => (f0(t) ? 1 : 0) }).map((x) => x * 0.3)
    const loud = rms(v.filter((_, i) => f0(i / rate) > 0)), n = noise(v.length, 'pink')
    const h = Float32Array.from(v, (_, i) => { const a = (2 * Math.PI * 120 * i) / rate; return Math.sin(a) + 0.5 * Math.sin(2 * a + 1) + 0.3 * Math.sin(3 * a + 2) })
    const kh = hum === null ? 0 : (loud * 10 ** (hum / 20)) / rms(h), kn = (loud * 10 ** (hiss / 20)) / rms(n)
    return trimSilence(v.map((x, i) => x + kh * h[i]! + kn * n[i]!), rate)
  }
  it('is not drawn as her voice', () => {
    const clean = contourOf(take(null), rate, { room: true })!
    expect(clean.parts).toHaveLength(3)
    for (const hum of [-40, -30, -25, -20]) {
      const c = contourOf(take(hum), rate, { room: true })!
      expect(c.parts, `${hum} dB`).toHaveLength(3)
      expect(Math.abs(c.seconds - clean.seconds), `${hum} dB`).toBeLessThan(0.06)
      expect(Math.abs(12 * Math.log2(c.median / clean.median)), `${hum} dB`).toBeLessThan(0.3)
      expect(c.parts.map(shapeOf), `${hum} dB`).toEqual(['level', 'fall', 'rise'])
    }
  })
  it('costs no voice in a take without hum', () => {
    const voiced = (c: ReturnType<typeof contourOf>) => c!.parts.flat().length
    for (const hiss of [-55, -45, -35]) { const x = take(null, hiss); expect(voiced(contourOf(x, rate, { room: true }))).toBe(voiced(contourOf(x, rate))) }
  })
  it('leaves tightly cut model clips alone: their quietest moments are speech', () => {
    // A loud syllable, then a soft one 24 dB lower, with nothing around them.
    const soft: Curve = (t) => (t < 0.4 ? 1 : 0.063), x = voice({ rate, dur: 0.8, f0: () => 200, amp: soft })
    expect(contourOf(x, rate)!.seconds).toBeGreaterThan(0.74)
  })
})

describe('loudness', () => {
  const rate = 16000
  /** Room noise at `room` dBFS, speech bursts at `loud` dBFS during the given seconds. */
  const scene = (dur: number, room: number, loud: number, speech: [number, number][], seed = 5) => {
    const x = noise(dur * rate, 'pink', seed), k = 10 ** (room / 20) / rms(x)
    const v = voice({ rate, dur, f0: () => 200 }), g = 10 ** (loud / 20) / rms(v)
    return x.map((n, i) => n * k + (speech.some(([a, b]) => i >= a * rate && i < b * rate) ? v[i]! * g : 0))
  }
  const stopsAt = (x: Float32Array) => {
    const d = new EndDetector(), n = rate * BLOCK
    for (let i = 0; i + n <= x.length; i += n) if (d.push(rms(x.subarray(i, i + n)))) return i / rate
    return null
  }
  it('stops 2.5 s after the speech, in a quiet and in a noisy room, loud or soft', () => {
    for (const [room, loud] of [[-70, -25], [-60, -42], [-42, -22], [-50, -30]] as const) {
      const t = stopsAt(scene(7, room, loud, [[0.8, 1.6], [2.2, 3]]))
      expect(t, `${room}/${loud}`).toBeGreaterThan(5.4)
      expect(t, `${room}/${loud}`).toBeLessThan(5.8)
    }
  })
  it('waits through a pause in the middle of a sentence', () => {
    for (const pause of [1.4, 2.2]) {
      const t = stopsAt(scene(9, -60, -28, [[1, 2.5], [2.5 + pause, 4 + pause]]))
      expect(t, `${pause} s`).toBeGreaterThan(6.4 + pause)
      expect(t, `${pause} s`).toBeLessThan(6.8 + pause)
    }
  })
  it('stops when she speaks at once', () => { const t = stopsAt(scene(6, -60, -28, [[0, 1.5]])); expect(t).toBeGreaterThan(3.9); expect(t).toBeLessThan(4.3) })
  it('gives time according to what is said', () => {
    // 1 s per syllable or three times the model, 5 s to begin and end, never under 20 s.
    expect(recordingLimit(2, 0.8)).toBe(20)
    expect(recordingLimit(74, null)).toBe(79)
    expect(recordingLimit(20, 12)).toBe(41)
    expect(recordingLimit(0, null)).toBe(20)
  })
  it('waits while nobody speaks, also after a knock', () => {
    expect(stopsAt(scene(8, -50, -25, []))).toBeNull()
    expect(stopsAt(scene(8, -60, -10, [[1, 1.06]]))).toBeNull()
  })
  it('is not misled by a microphone that starts with zeros or by a loud knock before soft speech', () => {
    const x = scene(7, -50, -30, [[1, 2.5]]); x.fill(0, 0, 0.4 * rate)
    expect(stopsAt(x)).toBeCloseTo(5, 0)
    const y = scene(7, -60, -35, [[1.5, 3]]), k = scene(7, -90, -8, [[0.3, 0.36]])
    expect(stopsAt(y.map((v, i) => v + k[i]!))).toBeGreaterThan(5.4)
  })
  it('trims to the speech with a little room', () => {
    const cut = trimSilence(scene(6, -60, -28, [[2, 3]]), rate)
    expect(cut.length / rate).toBeGreaterThan(1.1)
    expect(cut.length / rate).toBeLessThan(1.6)
    const quiet = scene(2, -60, -28, [])
    expect(trimSilence(quiet, rate)).toHaveLength(quiet.length)
  })
  it('writes a valid WAV, louder but not clipped', async () => {
    const x = Float32Array.from({ length: 1600 }, (_, i) => 0.05 * Math.sin(i / 5)), b = new DataView(await encodeWav(x, 48000).arrayBuffer())
    const text = (at: number, n: number) => String.fromCharCode(...new Uint8Array(b.buffer, at, n))
    expect([text(0, 4), text(8, 8), text(36, 4)]).toEqual(['RIFF', 'WAVEfmt ', 'data'])
    expect([b.byteLength, b.getUint32(4, true), b.getUint16(22, true), b.getUint32(24, true), b.getUint32(28, true), b.getUint32(40, true)]).toEqual([3244, 3236, 1, 48000, 96000, 3200])
    const s = Array.from({ length: 1600 }, (_, i) => b.getInt16(44 + i * 2, true))
    expect(Math.max(...s) / 32767).toBeCloseTo(0.8, 2)
  })
  it('does not let the tap on Stop make her voice quiet', async () => {
    // Speech with a peak of 0.08, then the knock of a finger on the glass 150 ms after it.
    const v = scene(1.4, -70, -30, [[0.2, 1]]), peak = v.reduce((m, x) => Math.max(m, Math.abs(x)), 0), speech = v.map((x) => (x / peak) * 0.08)
    const heard = async (knock: number) => {
      const x = speech.slice(), at = Math.round(1.15 * rate)
      for (let i = 0; i < 0.025 * rate; i++) x[at + i]! += knock * Math.exp(-i / (0.005 * rate)) * Math.sin((2 * Math.PI * 150 * i) / rate)
      const b = new DataView(await encodeWav(x, rate).arrayBuffer()), out = x.map((_, i) => b.getInt16(44 + i * 2, true) / 32767)
      // A sample above full scale must stay at the limit; wrapped around it would change its sign.
      x.forEach((q, i) => { if (Math.abs(out[i]!) > 0.01 && Math.sign(out[i]!) !== Math.sign(q)) throw new Error(`sample ${i} changed sign`) })
      return 20 * Math.log10(rms(out.subarray(0.2 * rate, 1 * rate)))
    }
    const plain = await heard(0)
    for (const knock of [0.2, 0.6, 1]) expect(Math.abs((await heard(knock)) - plain), `knock ${knock}`).toBeLessThan(1)
  })
})
