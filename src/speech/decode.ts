import { clipBytes } from '../core/content'
import { contourOf, type Contour } from './pitch'

/** Decode a clip to mono samples for analysis. An offline context needs no tap and opens no audio device. */
export async function decodeMono(bytes: ArrayBuffer): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const ctx = new OfflineAudioContext(1, 1, 44100)
  const buf = await ctx.decodeAudioData(bytes.slice(0)) // Safari detaches the buffer it is given
  const pcm = new Float32Array(buf.length)
  for (let c = 0; c < buf.numberOfChannels; c++) buf.getChannelData(c).forEach((v, i) => { pcm[i]! += v / buf.numberOfChannels })
  return { pcm, sampleRate: buf.sampleRate }
}

/** Contour of a model clip; null when there is no clip or no voice in it. */
export async function clipContour(id: string): Promise<Contour | null> {
  const c = await clipBytes(id)
  if (!c) return null
  const { pcm, sampleRate } = await decodeMono(c.bytes)
  return contourOf(pcm, sampleRate)
}
