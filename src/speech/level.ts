/** Loudness of a recording: when the speaker has finished, where the speech lies, and a WAV file. Pure functions. */

/** Loudness is judged per block of 20 ms, the size the worklet sends. */
export const BLOCK = 0.02
/** Long enough for a beginner to look for the next word; the Stop button is there for everyone faster. */
const END_SILENCE = 2.5
const ENOUGH = Math.round(0.16 / BLOCK)

/** Longest take in seconds: time for a slow reading of this many syllables, or for three times the model where there is one. */
export const recordingLimit = (syllables: number, modelSeconds: number | null) => Math.max(20, 5 + syllables, 5 + 3 * (modelSeconds ?? 0))

export function rms(x: Float32Array): number {
  let s = 0
  for (const v of x) s += v * v
  return Math.sqrt(s / Math.max(1, x.length))
}
export const decibels = (v: number) => 20 * Math.log10(Math.max(v, 1e-6))

/** Each block averaged with its neighbours. */
const smooth = (levels: number[]) => levels.map((v, i) => Math.sqrt(((levels[i - 1] ?? v) ** 2 + v * v + (levels[i + 1] ?? v) ** 2) / 3))

/** Level that separates this speaker from this room, or null while nothing stands out from the background. */
function threshold(level: number[]): number | null {
  // Exact zeros come from a microphone that is still starting; they say nothing about the room.
  const s = level.filter((v) => v > 0).sort((a, b) => a - b)
  if (s.length < ENOUGH) return null
  const floor = s[Math.floor(s.length * 0.1)]!
  // Loudness reached for at least 160 ms: a knock on the table is louder, but too short to count.
  const loud = s[s.length - ENOUGH]!
  if (loud < 0.003 || loud < floor * 4) return null
  return Math.min(loud * 0.2, Math.max(floor * 3, loud * 0.05, 0.0015))
}

/** Feed one level per block; true once speech was heard and then 2.5 s of quiet followed. Looks ten times a second. */
export class EndDetector {
  private levels: number[] = []
  push(level: number): boolean {
    this.levels.push(level)
    const quiet = Math.round(END_SILENCE / BLOCK)
    if (this.levels.length < quiet + ENOUGH || this.levels.length % 5) return false
    const s = smooth(this.levels), limit = threshold(s)
    if (limit === null || s.slice(-quiet).some((v) => v > limit)) return false
    return s.filter((v) => v > limit).length >= ENOUGH
  }
}

/** Cut the silence before and after the speech, leaving a little room so that no consonant is lost. */
export function trimSilence(pcm: Float32Array, rate: number): Float32Array {
  const n = Math.round(rate * BLOCK), levels: number[] = []
  for (let i = 0; i + n <= pcm.length; i += n) levels.push(rms(pcm.subarray(i, i + n)))
  const s = smooth(levels), limit = threshold(s)
  if (limit === null) return pcm
  const on = (i: number) => s[i]! > limit && (s[i + 1] ?? 0) > limit && (s[i + 2] ?? 0) > limit
  let a = 0, b = s.length - 1
  while (a < b && !on(a)) a++
  while (b > a && !on(b)) b--
  return pcm.slice(Math.max(0, a * n - Math.round(rate * 0.15)), Math.min(pcm.length, (b + 3) * n + Math.round(rate * 0.25)))
}

/**
 * 16-bit mono WAV. The microphone is recorded without automatic gain, so one fixed gain for the clip makes it as loud
 * as the model. The gain follows the fourth-loudest block, not the highest sample: the tap on Stop is short and can be
 * far louder than her voice. What then goes beyond full scale is that tap, and it is held at the limit.
 */
export function encodeWav(pcm: Float32Array, rate: number): Blob {
  const n = Math.round(rate * BLOCK), peaks: number[] = []
  for (let i = 0; i < pcm.length; i += n) peaks.push(pcm.subarray(i, i + n).reduce((m, v) => Math.max(m, Math.abs(v)), 0))
  peaks.sort((a, b) => b - a)
  const gain = Math.min(20, 0.8 / Math.max(peaks[Math.min(3, peaks.length - 1)] ?? 0, 1e-6))
  const b = new DataView(new ArrayBuffer(44 + pcm.length * 2))
  const text = (at: number, s: string) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); b.setUint32(4, 36 + pcm.length * 2, true); text(8, 'WAVEfmt ')
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true)
  b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true)
  text(36, 'data'); b.setUint32(40, pcm.length * 2, true)
  pcm.forEach((v, i) => b.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, v * gain)) * 32767), true))
  return new Blob([b.buffer as ArrayBuffer], { type: 'audio/wav' })
}
