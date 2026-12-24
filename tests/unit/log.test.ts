import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogEvent } from '../../src/core/types'

type Log = typeof import('../../src/core/log')
type Db = typeof import('../../src/core/db')
/** Start the app's log on a database: a new one, or the same one again as after a restart. */
async function boot(idb: IDBFactory): Promise<Log & { db: Db }> {
  vi.resetModules()
  globalThis.indexedDB = idb
  const db = await import('../../src/core/db'), log = await import('../../src/core/log')
  await log.loadLog()
  return { ...log, db }
}
const T0 = Date.parse('2026-03-02T19:00:00+08:00')
let idb: IDBFactory
beforeEach(() => { idb = new IDBFactory(); vi.useFakeTimers({ toFake: ['Date'], now: T0 }) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
const time = (ms: number) => ({ k: 'time', act: 'cards', ms }) as const
const sorted = (a: string[]) => [...a].sort()

describe('event ids', () => {
  it('sort by time, also across the carry of a digit, and never repeat', async () => {
    const { eventId } = await boot(idb), ids: string[] = []
    for (const t of [T0, T0, T0 + 1, T0 + 31, T0 + 32, T0 + 32 ** 3, T0 + 32 ** 6]) ids.push(eventId(t))
    for (let i = 0; i < 5000; i++) ids.push(eventId(T0 + 32 ** 6)) // more in one millisecond than the counter holds
    ids.push(eventId(T0 + 32 ** 6 + 100))
    expect(sorted(ids)).toEqual(ids); expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[0-9a-hjkmnp-tv-z]{17}$/)
  })
  it('keep their order when the clock goes back during a session', async () => {
    const { eventId } = await boot(idb)
    const ids = [T0, T0 - 5000, T0 - 86_400_000, T0 + 1].map(eventId)
    expect(sorted(ids)).toEqual(ids)
  })
  it('of two devices do not collide in the same millisecond', async () => {
    const a = await boot(new IDBFactory()), b = await boot(new IDBFactory()), all = new Set<string>()
    for (let i = 0; i < 2000; i++) { all.add(a.eventId(T0 + i)); all.add(b.eventId(T0 + i)) }
    expect(all.size).toBe(4000)
  })
})

describe('append', () => {
  it('is visible at once, on disk when it resolves, and there after a restart', async () => {
    const a = await boot(idb)
    const p = a.append(time(1000), { k: 'review', card: 'R:1.01.1.犀牛', g: 3, ms: 4000 })
    expect(a.events.value).toHaveLength(2)
    await p
    const again = await boot(idb)
    expect(again.events.value).toEqual(a.events.value)
    expect(again.events.value[1]).toMatchObject({ card: 'R:1.01.1.犀牛', t: T0, tz: 0 - new Date(T0).getTimezoneOffset() })
  })

  it('a clock set back by days, even across a restart, loses and changes nothing', async () => {
    const a = await boot(idb)
    await a.append(time(1)); await a.append(time(2))
    vi.setSystemTime(T0 - 3 * 86_400_000)
    await a.append(time(3))
    const b = await boot(idb)
    await b.append(time(4))
    vi.setSystemTime(T0 + 1000)
    await b.append(time(5))
    const all = (await boot(idb)).events.value
    expect(all.map((e) => (e as { ms: number }).ms).sort()).toEqual([1, 2, 3, 4, 5])
    expect(new Set(all.map((e) => e.id)).size).toBe(5)
  })

  it('a clock that was ahead once does not freeze settings after it was corrected', async () => {
    const { replay } = await import('../../src/core/state'), set = (value: number, on: boolean) => [{ k: 'set', key: 'newPerDay', value }, { k: 'unlock', vol: 1, lesson: 2, on }] as const
    vi.setSystemTime(T0 + 30 * 86_400_000); const a = await boot(idb); await a.append(...set(20, true))
    vi.setSystemTime(T0); const b = await boot(idb); await b.append(...set(5, false))
    const s = replay((await boot(idb)).events.value); expect(s.settings.newPerDay).toBe(5); expect([...s.unlocked]).toEqual([])
    expect(b.events.value.map((e) => e.t)).toEqual([T0 + 30 * 86_400_000, T0 + 30 * 86_400_000, T0, T0]) // the real clock is what is recorded
    // the same when the later ids come from a backup
    const c = await boot(new IDBFactory()); await c.merge(a.events.value); await c.append(...set(7, false)); expect(replay(c.events.value).settings.newPerDay).toBe(7)
  })

  it('no stored id, however odd, keeps new events from sorting last', async () => {
    const odd = (id: string) => ({ ...time(1), id, t: T0, tz: 0 }) as LogEvent
    for (const id of ['1uilo000000000000', '01jqzzzzzzzzzzzzz']) {
      const a = await boot(new IDBFactory()); await a.merge([odd(id)]); await a.append(time(2)); await a.append(time(3))
      expect(a.events.value.map((e) => (e as { ms: number }).ms), id).toEqual([1, 2, 3])
    }
    // The largest number has no successor: that one event stays last, the others keep their order.
    const a = await boot(new IDBFactory()); await a.merge([odd('zzzzzzzzzzzzzzzzz')]); await a.append(time(2)); await a.append(time(3))
    expect(a.events.value.map((e) => (e as { ms: number }).ms)).toEqual([2, 3, 1])
  })

  it('events that could not be saved are saved with the next ones, and the warning stays until then', async () => {
    const a = await boot(idb)
    await a.append(time(1))
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('disk full', 'QuotaExceededError') })
    await expect(a.append(time(2))).rejects.toThrow()
    expect(a.writeError.value).toBe('Storage full')
    expect(a.events.value).toHaveLength(2)
    put.mockRestore()
    await a.append(time(3))
    expect(a.writeError.value).toBeNull()
    expect((await boot(idb)).events.value.map((e) => (e as { ms: number }).ms)).toEqual([1, 2, 3])
  })

  it('tells the backup about every new event', async () => {
    const a = await boot(idb), seen: LogEvent[] = [], off = a.onAppend((e) => seen.push(...e))
    await a.append(time(1), time(2)); off(); await a.append(time(3))
    expect(seen).toEqual(a.events.value.slice(0, 2))
  })
})

describe('merge', () => {
  const make = async (from: number, n: number) => { const x = await boot(new IDBFactory()); for (let i = 0; i < n; i++) { vi.setSystemTime(from + i * 60_000); await x.append(time(i)) } return x.events.value }

  it('is a union: any order and any repetition give the same list, on disk too', async () => {
    const A = await make(T0, 8), B = await make(T0 + 30_000, 8), want = sorted([...A, ...B].map((e) => e.id))
    for (const parts of [[A, B], [B, A], [B, A, B, A], [[...B].reverse(), A.slice(3), A], [[...A, ...A, ...B]]]) {
      const store = new IDBFactory(), x = await boot(store)
      for (const p of parts) await x.merge(p)
      expect(x.events.value.map((e) => e.id)).toEqual(want)
      expect(await x.merge([...A, ...B])).toBe(0)
      expect((await boot(store)).events.value).toEqual(x.events.value)
    }
  })

  it('holds no event twice when overlapping files arrive at the same time', async () => {
    const A = await make(T0, 10), x = await boot(idb)
    const added = await Promise.all([x.merge(A), x.merge(A.slice(2)), x.merge(A.slice(0, 5))])
    expect(x.events.value).toEqual(A)
    expect(added.reduce((a, b) => a + b, 0)).toBe(10)
  })

  it('keeps answers given while a merge is running', async () => {
    const A = await make(T0, 5), x = await boot(idb)
    vi.setSystemTime(T0 + 3_600_000)
    const m = x.merge(A), p = x.append(time(99))
    await Promise.all([m, p])
    expect(x.events.value).toHaveLength(6); expect((await boot(idb)).events.value).toEqual(x.events.value)
  })

  it('refuses what is not an event', async () => {
    const [good] = await make(T0, 1), x = await boot(idb), g = good!
    const bad = [null, 1, 'x', [], {}, { ...g, id: 5 }, { ...g, id: 'short' }, { ...g, id: g.id + 'x' }, { ...g, id: g.id.toUpperCase() }, { ...g, t: 'now' }, { ...g, t: 1e300 }, { ...g, tz: undefined }, { ...g, k: 7 }]
    expect(await x.merge(bad as LogEvent[])).toBe(0)
    expect(await x.merge([...(bad as LogEvent[]), g])).toBe(1)
  })
})

describe('device name', () => {
  it('stays the same after a restart and differs between devices', async () => {
    const a = await (await boot(idb)).deviceId()
    expect(a).toMatch(/^[0-9a-z]{5}$/)
    expect(await (await boot(idb)).deviceId()).toBe(a); expect(await (await boot(new IDBFactory())).deviceId()).not.toBe(a)
  })
})
