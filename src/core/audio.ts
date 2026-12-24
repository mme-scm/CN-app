import { signal } from '@preact/signals'
import { clipBytes } from './content'

/**
 * Model audio plays through one <audio> element with blob URLs: playbackRate there keeps the pitch
 * (AudioBufferSourceNode would shift it and ruin the tones), and the silent switch does not mute it.
 */
type AudioSessionLike = { type: string }
export function audioMode(mode: 'playback' | 'play-and-record') {
  const s = (navigator as unknown as { audioSession?: AudioSessionLike }).audioSession
  if (s) try { s.type = mode } catch { /* not supported */ }
}

export const playing = signal<string | null>(null)
export const audioBlocked = signal(false)

let el: HTMLAudioElement | null = null
let url: string | null = null
let token = 0
/** Settles the promise of the clip now playing. Its own pause event comes too late once the next clip has taken over the element. */
let interrupt: (() => void) | null = null

function element(): HTMLAudioElement {
  if (!el) { el = new Audio(); el.preload = 'auto'; (el as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true }
  return el
}

/** Play one clip. Resolves true when it finished, false when it was stopped, missing or blocked. */
export async function play(id: string, rate = 1): Promise<boolean> {
  const mine = ++token
  const c = await clipBytes(id)
  if (!c || mine !== token) return false
  return playBlob(new Blob([c.bytes], { type: c.mime }), rate, id, mine)
}

export function playBlob(blob: Blob, rate = 1, id = 'blob', mine = ++token): Promise<boolean> {
  const a = element()
  interrupt?.()
  a.pause()
  if (url) URL.revokeObjectURL(url)
  url = URL.createObjectURL(blob)
  a.src = url
  a.playbackRate = a.defaultPlaybackRate = rate
  playing.value = id
  return new Promise((resolve) => {
    const end = (ok: boolean) => { if (interrupt !== cut) return; interrupt = a.onended = a.onerror = a.onpause = null; if (mine === token) playing.value = null; resolve(ok) }
    const cut = () => end(false)
    interrupt = cut
    a.onended = () => end(true)
    a.onerror = () => end(false)
    a.onpause = () => { if (!a.ended) end(false) }
    a.play().then(() => { audioBlocked.value = false }, (e: unknown) => { if (e instanceof DOMException && e.name === 'NotAllowedError') audioBlocked.value = true; end(false) })
  })
}

export function stop() { token++; interrupt?.(); el?.pause(); playing.value = null }

/** Play several clips in a row; stops when interrupted. */
export async function playAll(ids: string[], rate = 1, onEach?: (id: string) => void): Promise<boolean> {
  for (const id of ids) { onEach?.(id); if (!(await play(id, rate))) return false }
  return true
}
