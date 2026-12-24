import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventBody, LogEvent } from '../../src/core/types'

/** The parts of GitHub's REST API the app uses, with its documented answers (docs.github.com: contents, git trees, git blobs). */
class GitHub {
  files = new Map<string, Buffer>()
  puts: { path: string; status: number; message: string }[] = []
  requests: string[] = []
  online = true
  token = 'good'
  /** runs before a PUT is handled, e.g. to let another device write first */
  beforePut: ((path: string) => void) | null = null
  /** answer the next PUTs with these statuses instead of handling them */
  fail: number[] = []
  sha = (b: Buffer) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex')
  text = (p: string) => this.files.get(p)!.toString('utf8')
  events = () => [...this.files].filter(([p]) => p.startsWith('progress/')).flatMap(([, b]) => b.toString('utf8').trim().split('\n').map((l) => JSON.parse(l) as LogEvent))
  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    if (!this.online) throw new TypeError('Load failed')
    const url = new URL(String(input)), h = new Headers(init.headers), method = init.method ?? 'GET'
    this.requests.push(`${method} ${url.pathname}`)
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
    if (h.get('authorization') !== `Bearer ${this.token}`) return json(401, { message: 'Bad credentials' })
    const path = decodeURIComponent(url.pathname).replace(/^\/repos\/me\/materials\//, '')
    if (path.startsWith('contents/')) {
      const p = path.slice(9)
      if (method === 'PUT') {
        this.beforePut?.(p)
        const b = JSON.parse(String(init.body)) as { content: string; sha?: string; message: string }, old = this.files.get(p)
        const status = this.fail.shift() ?? (!old ? 201 : b.sha === undefined ? 422 : b.sha === this.sha(old) ? 200 : 409)
        this.puts.push({ path: p, status, message: b.message })
        if (status >= 400) return json(status, { message: 'no' })
        this.files.set(p, Buffer.from(b.content, 'base64'))
        return json(status, { content: { sha: this.sha(this.files.get(p)!) } })
      }
      const f = this.files.get(p)
      if (!f) return json(404, { message: 'Not Found' })
      return h.get('accept')?.includes('raw') ? new Response(new Uint8Array(f)) : json(200, { sha: this.sha(f) })
    }
    if (path.startsWith('git/blobs/')) { const f = [...this.files.values()].find((b) => this.sha(b) === path.slice(10)); return f ? new Response(new Uint8Array(f)) : json(404, {}) }
    if (path.startsWith('git/trees/')) {
      const at = path.slice(10), dir = at === 'HEAD' ? '' : at.slice(5) + '/'
      const below = [...this.files].filter(([p]) => p.startsWith(dir)).map(([p, b]) => ({ path: p.slice(dir.length), type: 'blob', sha: this.sha(b), size: b.length }))
      const dirs = [...new Set(below.filter((f) => f.path.includes('/')).map((f) => f.path.split('/')[0]!))].map((d) => ({ path: d, type: 'tree', sha: `tree-${dir}${d}`.replace('tree-', 'tree:'), size: 0 }))
      return json(200, { truncated: false, tree: url.searchParams.has('recursive') ? [...below, ...dirs] : [...below.filter((f) => !f.path.includes('/')), ...dirs] })
    }
    return json(404, {})
  }
}

const REPO = { owner: 'me', repo: 'materials', token: 'good' }
/** The app's modules on one database; call again with the same database for a restart. */
async function device(idb = new IDBFactory()) {
  vi.resetModules()
  globalThis.indexedDB = idb
  const db = await import('../../src/core/db'), log = await import('../../src/core/log'), backup = await import('../../src/core/backup'), github = await import('../../src/core/github')
  await Promise.all([log.loadLog(), backup.loadRestoredIds()])
  return { idb, db, log, ...backup, github, id: await log.deviceId() }
}
type Device = Awaited<ReturnType<typeof device>>
const answers = (n: number, from = 0): EventBody[] => Array.from({ length: n }, (_, i) => ({ k: 'review', card: `R:1.01.1.犀牛${from + i}`, g: 3, ms: 1000 + i }))
const study = async (d: Device, t: number, n = 3) => { for (const b of answers(n, t % 1000)) { vi.setSystemTime(t); t += 30_000; await d.log.append(b) } }

const T0 = Date.parse('2026-03-02T11:00:00Z'), DAY = 86_400_000
let gh: GitHub
beforeEach(() => { gh = new GitHub(); vi.stubGlobal('fetch', gh.fetch); vi.useFakeTimers({ toFake: ['Date'], now: T0 }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const ids = (e: LogEvent[]) => e.map((x) => x.id).sort()

describe('backup', () => {
  it('writes one file per device and UTC day, one event per line, and nothing outside progress/', async () => {
    const a = await device()
    await study(a, T0); await study(a, T0 + DAY, 2)
    await a.backupNow(REPO)
    expect([...gh.files.keys()].sort()).toEqual([`progress/${a.id}/2026-03-02.jsonl`, `progress/${a.id}/2026-03-03.jsonl`])
    expect(gh.text(`progress/${a.id}/2026-03-02.jsonl`).split('\n')).toHaveLength(4) // three lines and the end of the last
    expect(gh.events()).toEqual(a.log.events.value)
    expect(a.backupState.value).toMatchObject({ status: 'idle', pending: 0, error: null, last: Date.now() })
    expect(gh.puts.map((p) => p.message).join()).not.toMatch(/\p{Script=Han}/u)
  })

  it('writes only the files that changed, also after a restart', async () => {
    let a = await device()
    await study(a, T0); await study(a, T0 + DAY); await a.backupNow(REPO); gh.puts = []
    await a.backupNow(REPO); expect(gh.puts).toEqual([])
    a = await device(a.idb); await a.backupNow(REPO); expect(gh.puts).toEqual([])
    await study(a, T0 + DAY + 3_600_000, 1); await a.backupNow(REPO)
    expect(gh.puts.map((p) => [p.path, p.status])).toEqual([[`progress/${a.id}/2026-03-03.jsonl`, 200]])
    expect(gh.events()).toEqual(a.log.events.value)
  })

  it('answers given while a backup runs are backed up by the time it ends', async () => {
    const a = await device(); await study(a, T0)
    let once = true
    gh.beforePut = () => { if (once) { once = false; void a.log.append(...answers(2, 50)); void a.backupNow(REPO) } }
    await a.backupNow(REPO)
    expect(ids(gh.events())).toEqual(ids(a.log.events.value)); expect(gh.events()).toHaveLength(5)
  })

  it('keeps every character: Chinese beyond the basic plane, combining marks, line separators, half a surrogate pair', async () => {
    const a = await device(), odd = ['𠮷野家', 'xi\u0304 niu\u0301', 'a\u2028b\u2029c\nd\r\te', '\ud842', 'ㄒㄧ\u3000「」😀', '\\"\'']
    await a.log.append(...odd.map((got) => ({ k: 'drill', act: 'dictation', item: '1.01.1.犀牛', ok: false, got }) as const))
    await a.backupNow(REPO)
    const b = await device(); await b.restore(REPO)
    expect(b.log.events.value.map((e) => (e as unknown as { got: string }).got)).toEqual(odd)
  })

  it('handles a day of 40000 events, more than fits into one call of String.fromCharCode', async () => {
    const a = await device(); await a.log.append(...answers(40_000)); await a.backupNow(REPO)
    expect(gh.events()).toEqual(a.log.events.value)
  }, 30_000)
})

describe('when a write is refused', () => {
  it('409: adds to what someone else wrote meanwhile instead of replacing it', async () => {
    const a = await device(); await study(a, T0); await a.backupNow(REPO)
    const path = `progress/${a.id}/2026-03-02.jsonl`, foreign = { ...a.log.events.value[0]!, id: '1zzzzzzzzzzzzzzz1', t: T0 + 9 }
    let once = true
    gh.beforePut = (p) => { if (once) { once = false; gh.files.set(p, Buffer.concat([gh.files.get(p)!, Buffer.from(JSON.stringify(foreign) + '\n')])) } }
    await study(a, T0 + 3_600_000, 2); gh.puts = []; await a.backupNow(REPO)
    expect(gh.puts[0]!.status).toBe(409); expect(gh.puts.at(-1)!.status).toBe(200)
    expect(a.log.events.value.some((e) => e.id === foreign.id)).toBe(true)
    expect(ids(gh.events())).toEqual(ids(a.log.events.value)); expect(gh.text(path).trim().split('\n')).toHaveLength(6)
    expect(a.backupState.value).toMatchObject({ status: 'idle', pending: 0, error: null })
  })

  it('422: a file that exists although this device does not know of it is merged, not overwritten', async () => {
    const a = await device(); await study(a, T0); await a.backupNow(REPO)
    await a.db.delMeta('backup-cursor')
    const b = await device(a.idb); await study(b, T0 + 3_600_000, 1); gh.puts = []; await b.backupNow(REPO)
    expect(gh.puts[0]!.status).toBe(422); expect(ids(gh.events())).toEqual(ids(b.log.events.value)); expect(gh.events()).toHaveLength(4)
  })

  it('a conflict with nothing new on the other side is simply retried', async () => {
    const a = await device(); await study(a, T0); gh.fail = [409]; await a.backupNow(REPO)
    expect(gh.puts.map((p) => p.status)).toEqual([409, 201]); expect(a.backupState.value.status).toBe('idle')
  })

  it('401: stops at once, says so, and goes on where it stopped when there is a new token', async () => {
    const a = await device(); await study(a, T0); await study(a, T0 + DAY); gh.token = 'renewed'
    await a.backupNow(REPO)
    expect(gh.requests).toHaveLength(1)
    expect(a.backupState.value).toMatchObject({ status: 'error', pending: 6, error: 'Token rejected' })
    await a.backupNow({ ...REPO, token: 'renewed' })
    expect(a.backupState.value).toMatchObject({ status: 'idle', pending: 0, error: null }); expect(gh.events()).toHaveLength(6)
  })

  it('offline: keeps everything, reports it, and catches up later without doubling anything', async () => {
    let a = await device(); await study(a, T0); gh.online = false; await a.backupNow(REPO)
    expect(a.backupState.value).toMatchObject({ status: 'error', pending: 3, error: 'Offline' })
    a = await device(a.idb); await study(a, T0 + 600_000, 2); gh.online = true; await a.backupNow(REPO)
    expect(gh.events()).toEqual(a.log.events.value); expect(gh.events()).toHaveLength(5)
  })

  it('does nothing without a repository', async () => { const a = await device(); await study(a, T0); await a.backupNow(null); expect(gh.requests).toEqual([]) })
})

describe('a device that lost part of its log', () => {
  it('gets it back from its own backup and never makes the backup smaller', async () => {
    const a = await device(); await study(a, T0, 5); await a.backupNow(REPO)
    const all = a.log.events.value, store = await a.db.db()
    for (const e of all.slice(2, 4)) await store.delete('log', e.id)
    for (const extra of [0, 2]) { // two lost and two new events make the same number again
      const b = await device(a.idb); if (extra) await study(b, T0 + 3_600_000, extra)
      await b.backupNow(REPO)
      expect(ids(gh.events())).toEqual(ids(b.log.events.value)); for (const e of all) expect(ids(gh.events())).toContain(e.id)
      if (!extra) for (const e of all.slice(2, 4)) await (await b.db.db()).delete('log', e.id)
    }
  })
})

describe('restore', () => {
  it('also brings back what this device wrote itself and has lost, and leaves it in the backup', async () => {
    const a = await device(); await study(a, T0, 3); await study(a, T0 + DAY, 3); await a.backupNow(REPO)
    const all = a.log.events.value, store = await a.db.db()
    for (const e of all.slice(1)) await store.delete('log', e.id) // the end of one day and all of the next
    const b = await device(a.idb); expect(await b.restore(REPO)).toBe(5); expect(b.log.events.value).toEqual(all)
    await study(b, T0 + DAY + 3_600_000, 1); await b.backupNow(REPO)
    expect(ids(gh.events())).toEqual(ids(b.log.events.value))
    gh.requests = []; await b.restore(REPO); expect(gh.requests.filter((r) => r.includes('blobs')), 'nothing is missing, so nothing is fetched').toEqual([])
  })

  it('gives a wiped iPad the identical history', async () => {
    const a = await device(); for (let d = 0; d < 9; d++) await study(a, T0 + d * DAY, 7)
    await a.backupNow(REPO)
    const b = await device(), seen: [number, number][] = []
    expect(await b.restore(REPO, (done, total) => seen.push([done, total]))).toBe(63)
    expect(b.log.events.value).toEqual(a.log.events.value); expect(b.id).not.toBe(a.id)
    expect(seen.at(-1)).toEqual([9, 9])
    expect((await device(b.idb)).log.events.value).toEqual(a.log.events.value)
  })

  it('does not write the restored history a second time, but does write what follows', async () => {
    const a = await device(); await study(a, T0); await a.backupNow(REPO)
    let b = await device(); await b.restore(REPO); gh.puts = []; await b.backupNow(REPO); expect(gh.puts).toEqual([])
    b = await device(b.idb); await b.backupNow(REPO); expect(gh.puts).toEqual([])
    await study(b, T0 + DAY, 2); await b.backupNow(REPO)
    expect(gh.puts.map((p) => p.path)).toEqual([`progress/${b.id}/2026-03-03.jsonl`]); expect(ids(gh.events())).toEqual(ids(b.log.events.value))
  })

  it('makes two devices agree, and fetches only what changed', async () => {
    const a = await device(), b = await device()
    await study(a, T0); await study(b, T0 + 15_000); await a.backupNow(REPO); await b.backupNow(REPO)
    await a.restore(REPO); await b.restore(REPO)
    expect(a.log.events.value).toEqual(b.log.events.value); expect(a.log.events.value).toHaveLength(6)
    gh.requests = []; expect(await a.restore(REPO)).toBe(0); expect(gh.requests.filter((r) => r.includes('blobs'))).toEqual([])
  })

  it('skips a damaged or cut-off line and keeps all others', async () => {
    const a = await device(); await study(a, T0, 6); await a.backupNow(REPO)
    const p = `progress/${a.id}/2026-03-02.jsonl`, lines = gh.text(p).trim().split('\n')
    lines[1] = lines[1]!.slice(0, 40); lines[3] = 'null'; lines[4] = '{"id":"x"}'; lines[5] = lines[5]!.replace('}', '}\r')
    gh.files.set(p, Buffer.from('\ufeff\n\n' + lines.join('\n'))) // no final line break either
    const b = await device(); expect(await b.restore(REPO)).toBe(3)
    expect(b.log.events.value).toEqual([0, 2, 5].map((i) => a.log.events.value[i]))
  })

  it('an interrupted restore can be repeated', async () => {
    const a = await device(); for (let d = 0; d < 12; d++) await study(a, T0 + d * DAY, 2)
    await a.backupNow(REPO)
    const b = await device(); let n = 0
    vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => { if (u.includes('blobs') && ++n > 5) throw new TypeError('Load failed'); return gh.fetch(u, i) })
    await expect(b.restore(REPO)).rejects.toThrow()
    await new Promise((r) => setTimeout(r, 20))
    vi.stubGlobal('fetch', gh.fetch)
    const c = await device(b.idb); await c.restore(REPO)
    expect(c.log.events.value).toEqual(a.log.events.value)
    gh.puts = []; await c.backupNow(REPO)
    expect(new Set(ids(gh.events()))).toEqual(new Set(ids(a.log.events.value)))
  })

  it('two devices that each hold the other\'s events never both drop them from the repository', async () => {
    // B restored from A and was closed before it could note where the events came from, so B's folder repeats them.
    const a = await device(); await study(a, T0); await a.backupNow(REPO)
    let b = await device(); await b.restore(REPO); await b.db.delMeta('restored'); await b.db.delMeta('restored-files')
    b = await device(b.idb); await b.backupNow(REPO)
    await a.restore(REPO); await b.restore(REPO)
    await study(a, T0 + 1_000_000, 1); await study(b, T0 + 2_000_000, 1); await a.backupNow(REPO); await b.backupNow(REPO)
    const c = await device(); await c.restore(REPO)
    expect(c.log.events.value).toHaveLength(5)
  })

  it('finds nothing in a repository without backups', async () => { gh.files.set('content/manifest.json', Buffer.from('{}')); expect(await (await device()).restore(REPO)).toBe(0) })
})

/** Carries on until GitHub has accepted one write; the app is closed before the answer arrives. */
const closedAfterOneWrite = async (d: Device) => {
  let written = false
  vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => { if (written) return new Promise(() => {}); const r = await gh.fetch(u, i); if (i?.method === 'PUT' && r.ok) { written = true; return new Promise(() => {}) } return r })
  void d.backupNow(REPO); await vi.waitFor(() => expect(written).toBe(true), 5000)
  vi.stubGlobal('fetch', gh.fetch)
}
const wiped = async () => { const w = await device(); await w.restore(REPO); return ids(w.log.events.value) }

describe('a repository that does not hold what was backed up', () => {
  it('new or emptied, then connected again: gets the whole history', async () => {
    const a = await device(); await study(a, T0, 5); await study(a, T0 + DAY, 4); await a.backupNow(REPO); gh.files.clear()
    const b = await device(a.idb); await b.restore(REPO); await study(b, T0 + 2 * DAY, 2); await b.backupNow(REPO)
    expect(b.backupState.value).toMatchObject({ status: 'idle', pending: 0 }); expect(b.log.events.value).toHaveLength(11); expect(await wiped()).toEqual(ids(b.log.events.value))
  })

  it('emptied while the iPad stays connected: is filled again at the next launch, without new answers', async () => {
    const a = await device(); await study(a, T0, 5); await study(a, T0 + DAY, 4); await a.backupNow(REPO); gh.files.clear()
    const b = await device(a.idb); await b.backupNow(REPO); expect(await wiped()).toEqual(ids(a.log.events.value))
  })

  it('another one within the same launch: gets the whole history, and the first keeps its own', async () => {
    const a = await device(), other = new GitHub(); await study(a, T0, 5); await a.backupNow(REPO)
    vi.stubGlobal('fetch', (u: string, i?: RequestInit) => (u.includes('/me/other/') ? other.fetch(u.replace('/me/other/', '/me/materials/'), i) : gh.fetch(u, i)))
    await a.backupNow({ ...REPO, repo: 'other' }); expect(other.events()).toEqual(a.log.events.value); expect(gh.events()).toEqual(a.log.events.value)
  })

  it('emptied, with history that came from another device: that is written too', async () => {
    const a = await device(); await study(a, T0, 5); await a.backupNow(REPO)
    const b = await device(); await b.restore(REPO); await study(b, T0 + DAY, 2); await b.backupNow(REPO); gh.files.clear()
    const c = await device(b.idb); await c.restore(REPO); await study(c, T0 + 2 * DAY, 1); await c.backupNow(REPO)
    expect(c.log.events.value).toHaveLength(8); expect(await wiped()).toEqual(ids(c.log.events.value))
  })

  it('set back to an older state: gets what is missing', async () => {
    const a = await device(); await study(a, T0, 3); await a.backupNow(REPO); const old = new Map(gh.files)
    await study(a, T0 + 3_600_000, 4); await a.backupNow(REPO); gh.files = old
    const b = await device(a.idb); await b.backupNow(REPO); expect(await wiped()).toEqual(ids(a.log.events.value))
  })

  it('set back, with history that came from another device: that is written too', async () => {
    const a = await device(); await study(a, T0, 3); await a.backupNow(REPO); const old = new Map(gh.files)
    await study(a, T0 + 3_600_000, 2); await a.backupNow(REPO)
    let b = await device(); await b.restore(REPO); await study(b, T0 + DAY, 1); await b.backupNow(REPO); gh.files = old
    b = await device(b.idb); await b.backupNow(REPO); expect(b.log.events.value).toHaveLength(6)
    expect(b.backupState.value).toMatchObject({ status: 'idle', pending: 0 }); expect(await wiped()).toEqual(ids(b.log.events.value))
    expect(gh.events(), 'nothing is written twice').toHaveLength(6)
    gh.puts = []; b = await device(b.idb); await b.backupNow(REPO); await b.restore(REPO); await b.backupNow(REPO); expect(gh.puts).toEqual([])
  })

  it('set back, and the other device goes on from there', async () => {
    const a = await device(); await study(a, T0, 3); await a.backupNow(REPO); const old = new Map(gh.files)
    await study(a, T0 + 3_600_000, 2); await a.backupNow(REPO)
    const b = await device(); await b.restore(REPO); gh.files = old
    const lost = await a.db.db(); for (const e of a.log.events.value.slice(3)) await lost.delete('log', e.id)
    const a2 = await device(a.idb); await study(a2, T0 + 7_200_000, 4); await a2.backupNow(REPO) // more events than before, but not the same
    const c = await device(b.idb); await c.backupNow(REPO); expect(await wiped()).toHaveLength(9); expect(gh.events()).toHaveLength(9)
  })

  it('other devices that simply go on studying cause no rewriting, and few requests', async () => {
    const x = await device(), a = await device(), dir = (d: Device) => gh.puts.filter((p) => p.path.includes(`/${d.id}/`))
    for (let d = 0; d < 5; d++) { await study(a, T0 + d * DAY, 3); await study(x, T0 + d * DAY + 7_200_000, 2) }
    await a.backupNow(REPO); await x.backupNow(REPO)
    let b = await device(); await b.restore(REPO); await study(b, T0 + 4 * DAY + 10_000_000, 1); await b.backupNow(REPO)
    await study(a, T0 + 4 * DAY + 11_000_000, 30); await study(a, T0 + 5 * DAY, 3); await a.backupNow(REPO) // the last day goes on, and a new one
    for (let launch = 0; launch < 3; launch++) {
      b = await device(b.idb); gh.puts = []; gh.requests = []; await b.backupNow(REPO); expect(dir(b)).toEqual([])
      expect(gh.requests.filter((r) => r.includes('blobs')).length).toBeLessThanOrEqual(2)
    }
    await study(b, T0 + 5 * DAY + 1_000_000, 2); await b.backupNow(REPO); expect(dir(b)).toHaveLength(1)
    expect(new Set(ids(gh.events())).size, 'no event is in two folders').toBe(gh.events().length)
    await b.restore(REPO); expect(ids(b.log.events.value)).toEqual(ids(gh.events()))
  })

  it('is looked at once per launch, not with every backup', async () => {
    const a = await device(); await study(a, T0); await a.backupNow(REPO); gh.requests = []
    await a.backupNow(REPO); expect(gh.requests).toEqual([])
    await study(a, T0 + 3_600_000, 1); await a.backupNow(REPO); expect(gh.requests.filter((r) => r.includes('trees'))).toEqual([])
  })

  it('cannot be looked at offline, which is no failure while nothing waits', async () => {
    const a = await device(); await study(a, T0); await a.backupNow(REPO)
    const b = await device(a.idb); gh.online = false; await b.backupNow(REPO); expect(b.backupState.value).toMatchObject({ status: 'idle', pending: 0, error: null })
    gh.online = true; gh.files.clear(); await b.backupNow(REPO); expect(gh.events()).toHaveLength(3)
  })
})

describe('closed between two writes of one conflict', () => {
  it('two tabs: the second never makes the file of the first smaller', async () => {
    const idb = new IDBFactory(), a = await device(idb), b = await device(idb)
    await study(b, T0, 1); await study(a, T0 + 600_000, 5); await a.backupNow(REPO)
    await closedAfterOneWrite(b); expect(new Set(ids(gh.events())).size).toBe(6); expect(await wiped()).toHaveLength(6)
  })

  it('events that were lost here and came back are still in the file', async () => {
    const a = await device(); await study(a, T0, 5); await a.backupNow(REPO); const all = ids(a.log.events.value)
    for (const e of a.log.events.value.slice(1, 3)) await (await a.db.db()).delete('log', e.id)
    const b = await device(a.idb); await closedAfterOneWrite(b); expect(ids(gh.events())).toEqual(all)
    const c = await device(a.idb); await c.backupNow(REPO); expect(ids(gh.events())).toEqual(all); expect(c.log.events.value).toHaveLength(5)
  })

  it('an own event that another folder holds too does not make the backup run for ever', async () => {
    const a = await device(); await study(a, T0, 3); await a.backupNow(REPO)
    let b = await device(); await b.restore(REPO); await b.db.delMeta('restored'); await b.db.delMeta('restored-files')
    b = await device(b.idb); await study(b, T0 + 600_000, 1); await b.backupNow(REPO) // writes A's three events into its own folder too
    await (await a.db.db()).delete('log', a.log.events.value[1]!.id)
    const c = await device(a.idb); await c.restore(REPO)
    const d = await device(c.idb); await study(d, T0 + 3_600_000, 1); gh.puts = []; await d.backupNow(REPO)
    expect(gh.puts.length).toBeLessThanOrEqual(3); gh.puts = []; await d.backupNow(REPO); expect(gh.puts).toEqual([])
    expect(await wiped()).toEqual(ids(d.log.events.value)); expect(d.log.events.value).toHaveLength(5)
  })
})

describe('one file fails during a restore', () => {
  it('no progress is reported after the failure, and what arrived is not fetched again', async () => {
    const a = await device(); for (let d = 0; d < 12; d++) await study(a, T0 + d * DAY, 2)
    await a.backupNow(REPO)
    const b = await device(), seen: string[] = []; let n = 0
    vi.stubGlobal('fetch', async (u: string, i?: RequestInit) => {
      if (u.includes('blobs')) { const k = ++n; if (k === 9) return new Response('{}', { status: 502 }); await new Promise((r) => setTimeout(r, 4 * k)) }
      return gh.fetch(u, i)
    })
    await b.restore(REPO, (done, total) => seen.push(`${done}/${total}`)).catch((e: unknown) => seen.push(String(e)))
    await new Promise((r) => setTimeout(r, 200))
    expect(seen.at(-1)).toMatch(/502/); expect(seen.filter((x) => x.includes('502'))).toHaveLength(1); expect(n).toBeLessThan(12)
    const got = b.log.events.value.length / 2; vi.stubGlobal('fetch', gh.fetch); gh.requests = []
    await b.restore(REPO); expect(gh.requests.filter((r) => r.includes('blobs'))).toHaveLength(12 - got); expect(b.log.events.value).toEqual(a.log.events.value)
  })
})

describe('a token', () => {
  it('that can only read is found out by a small file of this device, which no restore reads', async () => {
    const a = await device(); await a.checkWrite(REPO)
    expect([...gh.files.keys()]).toEqual([`progress/${a.id}/setup.txt`]); await a.checkWrite(REPO) // the file is there already: 422
    expect(await wiped()).toEqual([]); gh.fail = [409]; await a.checkWrite(REPO)
    gh.fail = [403]; await expect(a.checkWrite(REPO)).rejects.toMatchObject({ code: 'denied', status: 403 })
    gh.files.clear(); gh.fail = [409]; await expect(a.checkWrite(REPO), 'refused for another reason').rejects.toMatchObject({ status: 409 })
  })

  it('without permission to write is not reported as a wrong token', async () => {
    const a = await device(); await study(a, T0); gh.fail = [403]; await a.backupNow(REPO)
    expect(a.backupState.value).toMatchObject({ status: 'error', pending: 3, error: 'Token lacks write access' })
  })

  it('entered while a backup with the old one is running is the one that goes on', async () => {
    const a = await device(); await study(a, T0); gh.token = 'renewed'
    const old = a.backupNow(REPO), now = a.backupNow({ ...REPO, token: 'renewed' }); await Promise.all([old, now])
    expect(a.backupState.value).toMatchObject({ status: 'idle', pending: 0, error: null }); expect(gh.events()).toHaveLength(3)
  })

  it('removed: no backup, no error left on the screen, and the count goes on', async () => {
    const a = await device(); await study(a, T0); gh.token = 'other'; await a.backupNow(REPO); expect(a.backupState.value.status).toBe('error')
    await a.backupNow(null); expect(a.backupState.value).toMatchObject({ status: 'off', pending: 3, error: null })
    gh.token = 'good'; await a.backupNow(REPO); const last = a.backupState.value.last; await study(a, T0 + 3_600_000, 2)
    const b = await device(a.idb); await b.backupNow(null); expect(b.backupState.value, 'after a restart').toEqual({ status: 'off', pending: 2, last, error: null })
  })
})

describe('automatic backup', () => {
  it('runs after 25 events, when the app is hidden, and when the network returns', async () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' }), win = new EventTarget()
    vi.stubGlobal('document', doc); vi.stubGlobal('window', win)
    const a = await device(), stop = a.autoBackup(() => REPO)
    const settled = () => vi.waitFor(() => { expect(gh.files.size && gh.events().length).toBe(a.log.events.value.length); expect(a.backupState.value.status).toBe('idle') }, 3000)
    await study(a, T0, 24); expect(gh.requests).toEqual([]); expect(a.backupState.value.pending).toBe(24)
    await study(a, T0 + 3_600_000, 1); await settled()
    await study(a, T0 + 3_700_000, 1); doc.visibilityState = 'hidden'; doc.dispatchEvent(new Event('visibilitychange')); await settled()
    gh.online = false; await study(a, T0 + 3_800_000, 1); doc.dispatchEvent(new Event('visibilitychange')); await vi.waitFor(() => expect(a.backupState.value.status).toBe('error'))
    gh.online = true; win.dispatchEvent(new Event('online')); await settled()
    stop(); gh.requests = []; await study(a, T0 + 3_900_000, 1); win.dispatchEvent(new Event('online')); expect(gh.requests).toEqual([])
  })
})
