import { signal } from '@preact/signals'
import { allEvents, getMeta, putEvents, setMeta } from './db'
import { errorText } from './errors'
import { tzOffset } from './time'
import type { EventBody, LogEvent } from './types'

const B32 = '0123456789abcdefghjkmnpqrstvwxyz'
let lastMs = 0
let seq = 0

/** Time-sortable id: 9 chars of ms, 2 of sequence, 6 random. */
export function eventId(now: number): string {
  if (now <= lastMs) { now = lastMs; seq++ } else { lastMs = now; seq = 0 }
  if (seq >= 1024) { lastMs = now += 1; seq = 0 }
  let s = ''
  for (let n = now, i = 0; i < 9; i++) { s = B32[n % 32]! + s; n = Math.floor(n / 32) }
  s += B32[seq >> 5]! + B32[seq & 31]!
  for (const b of crypto.getRandomValues(new Uint8Array(6))) s += B32[b & 31]!
  return s
}

/** New ids sort after every stored one, also when the clock was ahead once: the last setting must win. */
function keepOrder() {
  const last = events.value[events.value.length - 1]?.id.slice(0, 9)
  if (!last) return
  let ms = 0
  for (const c of last) ms = ms * 32 + [...B32].filter((x) => x < c).length // a letter that ids do not use counts as the next one
  if (ms >= lastMs && ms < 32 ** 9 - 1e6) { lastMs = ms + 1; seq = 0 } // a damaged id at the very end leaves no room after it
}

/** The whole history, ordered by id. Replaced (never mutated) on change. */
export const events = signal<LogEvent[]>([])
export const writeError = signal<string | null>(null)

export async function loadLog(): Promise<void> {
  events.value = sortEvents(await allEvents())
  keepOrder()
}

export const sortEvents = (e: LogEvent[]) => [...e].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

type Listener = (e: LogEvent[]) => void
const listeners = new Set<Listener>()
export const onAppend = (f: Listener) => { listeners.add(f); return () => { listeners.delete(f) } }

/** Not on disk yet. A failed write is repeated with the next events, so that a full disk or a lost connection costs nothing. */
let unsaved: LogEvent[] = []

/** Append events. State updates at once; the returned promise settles when they are safely on disk. */
export function append(...bodies: EventBody[]): Promise<void> {
  const made = bodies.map((b) => { const t = Date.now(); return { ...b, id: eventId(t), t, tz: tzOffset(t) } as LogEvent })
  events.value = sortedAppend(events.value, made)
  unsaved.push(...made)
  const batch = [...unsaved]
  const p = putEvents(batch).then(() => { const done = new Set(batch); unsaved = unsaved.filter((e) => !done.has(e)); if (!unsaved.length) writeError.value = null })
  p.catch((e) => { writeError.value = errorText(e) })
  for (const f of listeners) f(made)
  return p
}

function sortedAppend(old: LogEvent[], add: LogEvent[]): LogEvent[] {
  const last = old[old.length - 1]
  return !last || last.id < add[0]!.id ? old.concat(add) : sortEvents(old.concat(add))
}

/** Union with events from a backup or another device. Returns how many were new. */
export async function merge(incoming: LogEvent[]): Promise<number> {
  const have = new Set(events.value.map((e) => e.id))
  const fresh = new Map(incoming.filter((e) => isEvent(e) && !have.has(e.id)).map((e) => [e.id, e]))
  if (fresh.size === 0) return 0
  await putEvents([...fresh.values()])
  for (const e of events.value) fresh.delete(e.id) // merged by another call meanwhile
  events.value = sortEvents(events.value.concat([...fresh.values()]))
  keepOrder()
  return fresh.size
}

/** Shape only: kinds this version does not know are kept for later versions. The limit on `t` is that of Date. */
export function isEvent(e: unknown): e is LogEvent {
  const x = e as LogEvent
  return !!x && typeof x === 'object' && typeof x.id === 'string' && /^[0-9a-z]{17}$/.test(x.id) && Math.abs(x.t) < 8.64e15 && Number.isFinite(x.tz) && typeof x.k === 'string'
}

export async function deviceId(): Promise<string> {
  let id = await getMeta<string>('device')
  if (!id) {
    id = [...crypto.getRandomValues(new Uint8Array(5))].map((b) => B32[b & 31]).join('')
    await setMeta('device', id)
  }
  return id
}
