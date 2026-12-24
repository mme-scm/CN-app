import { audioMode } from '../core/audio'
import { decibels, encodeWav, EndDetector, rms, trimSilence } from './level'

export type RecordFailure = 'denied' | 'noDevice' | 'busy' | 'unsupported' | 'interrupted'
export class RecordError extends Error {
  constructor(readonly reason: RecordFailure) { super(reason) }
}
export interface Take {
  pcm: Float32Array
  sampleRate: number
  /** for playBlob() */
  wav: Blob
  /** The time limit ended it, so the end of what she said may be missing. */
  cut: boolean
}
export interface Recording {
  /** Finish and keep. */
  stop: () => void
  /** Finish and throw away. */
  cancel: () => void
  /** The take, or null when cancelled. Rejects with RecordError. The microphone is closed by the time it settles. */
  result: Promise<Take | null>
}

/**
 * Everything raw. Echo cancellation has nothing to cancel, because the model never plays while the microphone is open,
 * and on iPadOS it routes the voice through the telephony unit. Noise suppression and automatic gain fade out just the
 * quiet, creaky bottom of a third tone that the contour should show. Plain values, not `exact`: a browser that lacks a
 * switch still records.
 */
const AUDIO: MediaTrackConstraints = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }

function failure(e: unknown): RecordError {
  if (e instanceof RecordError) return e
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return new RecordError('denied')
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new RecordError('noDevice')
  if (name === 'NotSupportedError' || name === 'TypeError') return new RecordError('unsupported')
  return new RecordError('busy')
}

/**
 * Record one utterance. Call from a tap. Stops by itself after a pause that follows speech, and at the latest after
 * `maxSeconds` (recordingLimit()), which the take then reports as `cut`.
 * `onOpen`: the microphone is live. `onLevel`: loudness from 0 to 1, fifty times a second.
 */
export function startRecording({ maxSeconds, onOpen, onLevel }: { maxSeconds: number; onOpen?: () => void; onLevel?: (v: number) => void }): Recording {
  let finish: (how: 'keep' | 'limit' | 'drop') => void = () => {}
  let fail: (e: RecordError) => void = () => {}
  const ended = new Promise<'keep' | 'limit' | 'drop'>((res, rej) => { finish = res; fail = rej })
  ended.catch(() => {}) // may reject before run() looks at it
  let cancelled = false

  async function run(): Promise<Take | null> {
    let stream: MediaStream | null = null, ctx: AudioContext | null = null
    const interrupted = () => fail(new RecordError('interrupted'))
    const hidden = () => { if (document.visibilityState === 'hidden') interrupted() }
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) throw new RecordError('unsupported')
      audioMode('play-and-record')
      stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO })
      if (cancelled) return null
      // Created only now, for this recording only: its sample rate is that of the microphone route in use.
      ctx = new AudioContext()
      await ctx.audioWorklet.addModule(new URL('recorder-worklet.js', document.baseURI).href)
      if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((_, no) => setTimeout(() => no(new RecordError('busy')), 2000))])
      if (cancelled) return null

      const rate = ctx.sampleRate, blocks: Float32Array[] = [], end = new EndDetector()
      const node = new AudioWorkletNode(ctx, 'recorder', { numberOfInputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' })
      const source = ctx.createMediaStreamSource(stream)
      let samples = 0
      node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        blocks.push(data); samples += data.length
        const level = rms(data)
        onLevel?.(Math.max(0, Math.min(1, (decibels(level) + 60) / 50)))
        if (end.push(level)) finish('keep')
        else if (samples >= maxSeconds * rate) finish('limit')
      }
      for (const track of stream.getTracks()) { track.addEventListener('ended', interrupted); track.addEventListener('mute', interrupted) }
      document.addEventListener('visibilitychange', hidden)
      hidden()
      // The worklet writes nothing to its output; the connection only keeps it running.
      source.connect(node).connect(ctx.destination)
      onOpen?.()

      const how = await ended
      node.port.postMessage('stop')
      source.disconnect(); node.disconnect()
      if (how === 'drop') return null
      const all = new Float32Array(samples)
      let at = 0
      for (const b of blocks) { all.set(b, at); at += b.length }
      const pcm = trimSilence(all, rate)
      return { pcm, sampleRate: rate, wav: encodeWav(pcm, rate), cut: how === 'limit' }
    } catch (e) {
      throw failure(e)
    } finally {
      document.removeEventListener('visibilitychange', hidden)
      for (const track of stream?.getTracks() ?? []) { track.removeEventListener('ended', interrupted); track.removeEventListener('mute', interrupted); track.stop() }
      if (ctx) await Promise.race([ctx.close().catch(() => {}), new Promise((r) => setTimeout(r, 500))])
      audioMode('playback')
    }
  }
  return { result: run(), stop: () => finish('keep'), cancel: () => { cancelled = true; finish('drop') } }
}
