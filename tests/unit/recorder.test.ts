import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startRecording, type Take } from '../../src/speech/recorder'

/* A microphone that delivers its sound at once, so that long recordings take no time. */
const RATE = 16000, BLOCK = RATE / 50
let sound: (t: number) => number, log: string[], tracks: { state: string; stop: () => void }[]

beforeEach(() => {
  log = []; tracks = []
  const target = { addEventListener() {}, removeEventListener() {} }
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', { ...target, visibilityState: 'visible', baseURI: 'http://localhost/' })
  vi.stubGlobal('navigator', {
    audioSession: { set type(v: string) { log.push(`${v}, open: ${tracks.filter((x) => x.state === 'live').length}`) } },
    mediaDevices: { getUserMedia: async () => { const x = { ...target, state: 'live', stop() { this.state = 'ended' } }; tracks.push(x); return { getTracks: () => [x] } } },
  })
  vi.stubGlobal('AudioContext', class {
    state = 'running'; sampleRate = RATE; destination = {}
    audioWorklet = { addModule: async () => {} }
    createMediaStreamSource() { return { connect: (n: { start: () => void }) => { n.start(); return { connect() {} } }, disconnect() {} } }
    async close() { log.push('closed') }
  })
  vi.stubGlobal('AudioWorkletNode', class {
    port = { onmessage: null as ((e: { data: Float32Array }) => void) | null, postMessage: () => { this.on = false } }
    on = true; n = 0
    disconnect() { this.on = false }
    start() {
      const pump = () => {
        for (let k = 0; k < 50 && this.on; k++) { const at = this.n; this.n += BLOCK; this.port.onmessage?.({ data: Float32Array.from({ length: BLOCK }, (_, i) => sound((at + i) / RATE)) }) }
        if (this.on) setImmediate(pump)
      }
      setImmediate(pump)
    }
  })
})
afterEach(() => vi.unstubAllGlobals())

/** Speech-like sound during the given seconds, faint room noise otherwise. */
const speech = (...parts: [number, number][]) => (t: number) => 0.0004 * Math.sin(t * 9e4) + (parts.some(([a, b]) => t >= a && t < b) ? 0.1 * Math.sin(2 * Math.PI * 200 * t) : 0)
const seconds = (x: Take | null) => x!.pcm.length / x!.sampleRate

describe('recording', () => {
  it('ends by itself after the sentence, keeps both halves around a pause, and closes the microphone', async () => {
    sound = speech([0.5, 2], [3.4, 5])
    const x = await startRecording({ maxSeconds: 20 }).result
    expect(seconds(x)).toBeGreaterThan(4.5)
    expect(seconds(x)).toBeLessThan(5.2)
    expect(x!.cut).toBe(false)
    expect(tracks.map((y) => y.state)).toEqual(['ended'])
    expect(log).toEqual(['play-and-record, open: 0', 'closed', 'playback, open: 0'])
  })
  it('says so when the limit ended the take', async () => {
    sound = speech([0.5, 200])
    const x = await startRecording({ maxSeconds: 30 }).result
    expect(x!.cut).toBe(true)
    expect(seconds(x)).toBeGreaterThan(29)
    expect(seconds(x)).toBeLessThan(30.1)
  })
  it('is not cut when she stops it, and gives nothing when cancelled', async () => {
    sound = speech([0.5, 200])
    const stopped = startRecording({ maxSeconds: 60, onLevel: () => { if (++n === 200) stopped.stop() } }); let n = 0
    expect((await stopped.result)!.cut).toBe(false)
    const dropped = startRecording({ maxSeconds: 60, onOpen: () => dropped.cancel() })
    expect(await dropped.result).toBeNull()
    expect(tracks.every((y) => y.state === 'ended')).toBe(true)
  })
})
