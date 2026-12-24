import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError, errorText } from '../../src/core/errors'
import { fileSha, GitHubError, listTree, readBlob, readFile, readText, toRepo, writeProgress } from '../../src/core/github'
import type { AudioIndex, Lesson, Manifest, ManifestFile } from '../../src/core/types'
import { makeLibrary } from '../fixtures/library'

const REPO = { owner: 'me', repo: 'materials', token: 'secret-token' }
type Call = { url: string; init: RequestInit }
let calls: Call[] = []
const answer = (f: (url: string, init: RequestInit) => Response | Promise<Response>) => vi.stubGlobal('fetch', async (u: string, init: RequestInit = {}) => { calls.push({ url: String(u), init }); return f(String(u), init) })
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers })
beforeEach(() => { calls = [] })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
const failure = async (p: Promise<unknown>) => p.then(() => { throw new Error('did not fail') }, (e: unknown) => e as GitHubError)

describe('writeProgress', () => {
  it('refuses every path that is not plainly below progress/, before any request', async () => {
    answer(() => json({ content: { sha: 'x' } }))
    for (const path of ['content/manifest.json', '', '/', 'progress', 'progress/', '/progress/a', 'progressive/a', 'Progress/a', 'x/progress/a', 'progress/../content/a', 'progress/..', 'progress/a/../../content/a', 'progress/%2e%2e/content/a', 'progress/%2E%2E%2Fa', 'progress/..%2fa', 'progress/..;/a', 'progress\\..\\a', 'progress/\\..\\a', 'progress/a?ref=main', 'progress/a#b', 'progress/a b', 'progress/a\n', 'progress/a\u0000', 'progress/\uff0e\uff0e/a', 'progress/犀牛', ' progress/a', 'progress/a/....//b']) {
      const e = await failure(writeProgress(REPO, path, 'x', null, 'm'))
      expect(e.message, JSON.stringify(path)).toMatch(/refusing/)
    }
    expect(calls).toEqual([])
  })

  it('sends UTF-8 as base64, the old sha only when there is one, and returns the new one', async () => {
    answer(() => json({ content: { sha: 'new' } }))
    const text = '犀牛 𠮷 ㄒㄧ xī\u0304\u2028\n' + '竹'.repeat(50_000)
    expect(await writeProgress(REPO, 'progress/ab1cd/2026-03-02.jsonl', text, 'old', 'progress')).toBe('new')
    await writeProgress(REPO, 'progress/ab1cd/2026-03-02.jsonl', '', null, 'progress')
    const [a, b] = calls.map((c) => JSON.parse(c.init.body as string) as Record<string, string>)
    expect(calls[0]!.url).toBe('https://api.github.com/repos/me/materials/contents/progress/ab1cd/2026-03-02.jsonl'); expect(calls[0]!.init.method).toBe('PUT')
    expect(Buffer.from(a!['content']!, 'base64').toString('utf8')).toBe(text)
    expect(a).toMatchObject({ sha: 'old', message: 'progress' }); expect(b).not.toHaveProperty('sha')
  })
})

describe('requests', () => {
  it('go to api.github.com only, with the token in the header and never in the address, and are never cached', async () => {
    answer((u) => (u.includes('trees') ? json({ tree: [], truncated: false }) : u.includes('raw') ? new Response('x') : json({ sha: 's' })))
    await readFile(REPO, 'content/a b/犀牛.json'); await readText(REPO, 'x'); await listTree(REPO, 'progress'); await readBlob(REPO, 'abc'); await fileSha(REPO, 'progress/x')
    for (const c of calls) {
      expect(new URL(c.url).origin).toBe('https://api.github.com'); expect(c.url).not.toContain('secret')
      expect(new Headers(c.init.headers).get('authorization')).toBe('Bearer secret-token'); expect(c.init.cache).toBe('no-store')
    }
    expect(calls[0]!.url).toContain('content/a%20b/%E7%8A%80%E7%89%9B.json')
  })

  it('tell the reasons for failure apart, in words from strings.ts, without the token', async () => {
    const cases: [Response | Error, string, string][] = [
      [new TypeError('Load failed'), 'offline', 'Offline'], [json({}, 401), 'auth', 'Token rejected'], [json({}, 403), 'denied', 'Token lacks write access'],
      [json({}, 403, { 'x-ratelimit-remaining': '0' }), 'rate', 'GitHub limit reached'], [json({}, 403, { 'retry-after': '60' }), 'rate', 'GitHub limit reached'], [json({}, 429), 'rate', 'GitHub limit reached'],
      [json({}, 404), 'notFound', 'Repository or file not found'], [json({}, 500), 'other', 'Error: GitHub 500'], [json({}, 409), 'other', 'Error: GitHub 409'],
    ]
    for (const [r, code, text] of cases) {
      answer(() => { if (r instanceof Error) throw r; return r })
      const e = await failure(readFile(REPO, 'x'))
      expect(e).toBeInstanceOf(GitHubError); expect(e.code).toBe(code); expect(errorText(e)).toBe(text); expect(JSON.stringify(e) + e.stack).not.toContain('secret-token')
    }
    expect(errorText(new AppError('appTooOld'))).toBe('Update needed')
    expect(errorText(new Error('x'))).toBe('Error: x'); expect(errorText('x')).toBe('Error: x')
  })

  it('that break off halfway count as offline', async () => {
    answer(() => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); setTimeout(() => c.error(new TypeError('Load failed')), 5) } })))
    expect((await failure(readFile(REPO, 'content/audio/L01.bin'))).code).toBe('offline')
  })

  describe('on a connection that stalls', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
    afterEach(() => { expect(vi.getTimerCount(), 'no timer is left').toBe(0); vi.useRealTimers() })
    const SECOND = 1000
    /** The state of a request after some time. */
    const watch = (p: Promise<unknown>) => { const w = { is: 'open', p }; p.then(() => { w.is = 'done' }, (e: unknown) => { w.is = (e as GitHubError).code }); return w }

    it('end after a minute without an answer, whatever they ask for', async () => {
      answer((_, init) => new Promise((_ok, no) => { init.signal!.addEventListener('abort', () => no(new DOMException('', 'AbortError'))) }))
      for (const f of [() => readFile(REPO, 'x'), () => listTree(REPO, 'progress'), () => readBlob(REPO, 'x'), () => fileSha(REPO, 'progress/x'), () => writeProgress(REPO, 'progress/x', '', null, 'm')]) {
        const w = watch(f()); await vi.advanceTimersByTimeAsync(55 * SECOND); expect(w.is).toBe('open'); await vi.advanceTimersByTimeAsync(10 * SECOND); expect(w.is).toBe('offline')
      }
    })

    it('end a minute after the last piece of a file, and give the connection back', async () => {
      let cancelled = false
      answer(() => new Response(new ReadableStream({ start(c) { for (const s of [0, 40, 80]) setTimeout(() => c.enqueue(new Uint8Array(1000)), s * SECOND) }, cancel() { cancelled = true } })))
      const w = watch(readFile(REPO, 'x')); await vi.advanceTimersByTimeAsync(135 * SECOND); expect(w.is).toBe('open'); await vi.advanceTimersByTimeAsync(10 * SECOND); expect(w.is).toBe('offline'); expect(cancelled).toBe(true)
    })

    it('go on as long as pieces arrive, however slowly, and give the exact bytes', async () => {
      const parts = Array.from({ length: 20 }, (_, i) => new Uint8Array(700 + i).fill(i))
      answer(() => new Response(new ReadableStream({ start(c) { parts.forEach((p, i) => setTimeout(() => c.enqueue(p), i * 50 * SECOND)); setTimeout(() => c.close(), 1000 * SECOND) } })))
      const p = readFile(REPO, 'x'); await vi.advanceTimersByTimeAsync(1001 * SECOND); expect(Buffer.from(await p)).toEqual(Buffer.concat(parts))
    })

    it('are read whole where the browser gives no pieces', async () => {
      const plain = (data: Promise<ArrayBuffer>) => ({ ok: true, status: 200, headers: new Headers(), body: null, arrayBuffer: () => data }) as unknown as Response
      answer(() => plain(Promise.resolve(new Uint8Array([1, 2, 3]).buffer))); expect(new Uint8Array(await readFile(REPO, 'x'))).toEqual(new Uint8Array([1, 2, 3]))
      answer(() => plain(new Promise((ok) => setTimeout(() => ok(new ArrayBuffer(5)), 300 * SECOND)))); const w = watch(readFile(REPO, 'x')); await vi.advanceTimersByTimeAsync(301 * SECOND); expect(w.is).toBe('done')
    })
  })

  it('that stall are really closed: a server that stops in the middle of a file', async () => {
    const { createServer } = await import('node:http')
    let closed = false; const server = createServer((_, res) => { res.writeHead(200, { 'content-length': 100_000 }); res.write(Buffer.alloc(40_000)); res.on('close', () => { closed = true }) })
    await new Promise<void>((ok) => { server.listen(0, '127.0.0.1', ok) }); const port = (server.address() as { port: number }).port
    const { fetch: net, setTimeout: wait } = globalThis; let limits = 0
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => net(`http://127.0.0.1:${port}/`, init))
    vi.stubGlobal('setTimeout', (f: () => void, ms: number, ...rest: []) => { if (ms === 60_000) limits++; return wait(f, ms === 60_000 ? 100 : ms, ...rest) }) // a minute is long
    expect((await failure(readFile(REPO, 'x'))).code).toBe('offline'); expect(limits).toBeGreaterThan(1)
    await vi.waitFor(() => expect(closed).toBe(true)); server.closeAllConnections(); await new Promise((ok) => server.close(ok))
  })

  it('are possible with what people paste into the form', () => {
    const want = { owner: 'me', repo: 'CN-materials', token: 'github_pat_1-a' }
    expect(toRepo(' me ', 'CN-materials', '\ufeffgithub_\u200bpat_1\n-a ')).toEqual(want); expect(toRepo('https://github.com/me/CN-materials.git', 'CN-materials', 'github_pat_1-a')).toEqual(want)
    expect(toRepo('me\u200b', 'me/CN-materials\u00a0', '\u201cgithub_pat_1-a\u201d')).toEqual(want); expect(toRepo('me', 'x', '\u200b \n').token).toBe('')
    expect(() => new Headers({ Authorization: `Bearer ${toRepo('a', 'b', 't\u200b\u{1f600}\r\nx').token}` })).not.toThrow()
  })

  it('an absent file or folder is an answer, not a failure; a missing repository or a bad token is a failure', async () => {
    answer(() => json({}, 404)); expect(await fileSha(REPO, 'progress/x')).toBeNull()
    answer(() => json({}, 401)); expect((await failure(fileSha(REPO, 'progress/x'))).code).toBe('auth')
    answer(() => json({ tree: [{ path: 'content', type: 'tree', sha: 'c' }, { path: 'progress', type: 'blob', sha: 'b' }], truncated: false })); expect(await listTree(REPO, 'progress')).toEqual([])
    answer(() => json({}, 404)); expect((await failure(listTree(REPO, 'progress'))).code).toBe('notFound')
  })

  it('lists files below a folder with full paths and refuses a cut-off list', async () => {
    const trees: Record<string, unknown> = { HEAD: { tree: [{ path: 'progress', type: 'tree', sha: 'p' }], truncated: false }, p: { tree: [{ path: 'ab', type: 'tree', sha: 'q' }, { path: 'ab/1.jsonl', type: 'blob', sha: '1', size: 3 }], truncated: false } }
    answer((u) => json(trees[u.split('/').pop()!.split('?')[0]!]))
    expect(await listTree(REPO, 'progress')).toEqual([{ path: 'progress/ab/1.jsonl', type: 'blob', sha: '1', size: 3 }])
    trees['p'] = { tree: [], truncated: true }
    expect(await failure(listTree(REPO, 'progress'))).toBeInstanceOf(AppError)
  })
})

describe('study material', () => {
  /** The content module on one database; call again with the same one for a restart. */
  async function boot(idb: IDBFactory) { vi.resetModules(); globalThis.indexedDB = idb; const c = await import('../../src/core/content'); await c.loadLibrary(); return c }
  const serve = (files: Map<string, Buffer>, stop: (path: string) => boolean = () => false) => answer((u) => {
    const p = decodeURIComponent(new URL(u).pathname).replace('/repos/me/materials/contents/', '')
    if (stop(p)) throw new TypeError('Load failed')
    const f = files.get(p); return f ? new Response(new Uint8Array(f)) : json({}, 404)
  })
  const ID = '1.01.1.竹子'

  it('is stored, verified and there after a restart without a network', async () => {
    const idb = new IDBFactory(), files = makeLibrary(); serve(files)
    const a = await boot(idb); expect(await a.syncContent(REPO)).toBe(true); expect(a.syncState.value).toMatchObject({ status: 'idle', error: null })
    calls = []; serve(files, () => true)
    const b = await boot(idb); expect(b.library.value!.lessons).toHaveLength(2); expect((await b.clipBytes(ID))!.bytes.byteLength).toBeGreaterThan(1000)
    expect(await b.syncContent(REPO)).toBe(false); expect(b.syncState.value).toMatchObject({ status: 'error', error: 'Offline' }); expect(b.library.value!.lessons).toHaveLength(2)
  })

  it('a damaged file is refused and nothing of the old material is lost', async () => {
    const idb = new IDBFactory(), files = makeLibrary(); serve(files)
    const a = await boot(idb); await a.syncContent(REPO)
    const next = new Map(files), m = JSON.parse(next.get('content/manifest.json')!.toString()) as Manifest
    m.version = 'fixture-2'; m.lessons[0]!.data.sha256 = '0'.repeat(64); next.set('content/manifest.json', Buffer.from(JSON.stringify(m))); serve(next)
    await a.syncContent(REPO); expect(a.syncState.value).toMatchObject({ status: 'error', error: 'Damaged download' })
    expect((await boot(idb)).library.value!.manifest.version).toBe('fixture-1')
  })

  it('never plays the wrong word while new recordings are only half downloaded', async () => {
    const idb = new IDBFactory(), old = makeLibrary(); serve(old)
    const a = await boot(idb); await a.syncContent(REPO)
    const right = Buffer.from((await a.clipBytes(ID))!.bytes)
    // New version: one clip longer in front, so every later clip moves.
    const { createHash } = await import('node:crypto'), next = new Map(old), m = JSON.parse(old.get('content/manifest.json')!.toString()) as Manifest, l = m.lessons[0]!
    const index = JSON.parse(old.get(l.audioIndex!.path)!.toString()) as { clips: Record<string, { o: number }> }
    for (const c of Object.values(index.clips)) c.o += 5000
    const put = (f: { path: string; sha256: string; bytes: number }, b: Buffer) => { next.set(f.path, b); f.sha256 = createHash('sha256').update(b).digest('hex'); f.bytes = b.length }
    put(l.audioIndex!, Buffer.from(JSON.stringify(index))); put(l.audio!, Buffer.concat([Buffer.alloc(5000, 7), old.get(l.audio!.path)!])); m.version = 'fixture-2'
    next.set('content/manifest.json', Buffer.from(JSON.stringify(m)))
    const same = async (c: typeof a) => { const x = await c.clipBytes(ID); return x === null || Buffer.from(x.bytes).equals(right) }

    serve(next, (p) => p === l.audio!.path); await a.syncContent(REPO) // the index arrives, the recordings do not
    expect(a.syncState.value.status).toBe('error'); expect(await same(a), 'in the running app').toBe(true)
    const b = await boot(idb); expect(await same(b), 'after a restart').toBe(true)
    serve(next); const p = b.syncContent(REPO); while (b.syncState.value.status === 'busy') { expect(await same(b), 'while the rest arrives').toBe(true); await new Promise((r) => setTimeout(r, 0)) }
    await p; expect(Buffer.from((await b.clipBytes(ID))!.bytes)).toEqual(right)
  })

  /** A next version: in lesson 1 a sentence is added in front of the dialogue, so that the ids of the others move on by one. */
  async function nextVersion(old: Map<string, Buffer>) {
    const { createHash } = await import('node:crypto'), next = new Map(old), m = JSON.parse(old.get('content/manifest.json')!.toString()) as Manifest, l = m.lessons[0]!
    const lesson = JSON.parse(old.get(l.data.path)!.toString()) as Lesson, index = JSON.parse(old.get(l.audioIndex!.path)!.toString()) as AudioIndex, pack = old.get(l.audio!.path)!
    const line = /\.d\d$/, lines = lesson.sentences.filter((s) => line.test(s.id)), clips = { ...index.clips }, extra = Buffer.alloc(3000, 7)
    lesson.sentences = [...lesson.sentences.filter((s) => !line.test(s.id)), { ...lines[0]!, zh: '早安。' }, ...lines.map((s, i) => ({ ...s, id: `1.01.1.d${i + 2}` }))]
    lines.forEach((s, i) => { clips[`1.01.1.d${i + 2}`] = index.clips[s.id]! }); clips['1.01.1.d1'] = { ...clips['1.01.1.d1']!, o: pack.length, n: extra.length }
    const put = (f: ManifestFile, b: Buffer) => { next.set(f.path, b); f.sha256 = createHash('sha256').update(b).digest('hex'); f.bytes = b.length }
    put(l.data, Buffer.from(JSON.stringify(lesson))); put(l.audioIndex!, Buffer.from(JSON.stringify({ ...index, clips }))); put(l.audio!, Buffer.concat([pack, extra]))
    put(m.lessons[1]!.audio!, Buffer.concat([old.get(m.lessons[1]!.audio!.path)!, Buffer.alloc(2_000_000)])) // and a large pack that comes last
    m.version = 'fixture-2'; next.set('content/manifest.json', Buffer.from(JSON.stringify(m)))
    return next
  }
  /** What is shown and what is heard, for every sentence and word of lesson 1. */
  async function shownAndHeard(c: Awaited<ReturnType<typeof boot>>) {
    const L = c.library.value!, l = L.lessons[0]!, out: [string, string, string | null][] = []
    for (const x of [...l.words, ...l.sentences]) { const b = await c.clipBytes(x.id); out.push([x.id, x.zh, b && Buffer.from(b.bytes).toString('base64')]) }
    expect(out.every(([id, , b]) => (b !== null) === c.hasClip(id)), 'a button that says Play plays').toBe(true)
    return out
  }
  const keys = async () => (await import('../../src/core/db')).fileKeys()

  it('stays complete, text and recordings, until every file of a new version is there; also after a restart', async () => {
    const old = makeLibrary(), next = await nextVersion(old), m = JSON.parse(next.get('content/manifest.json')!.toString()) as Manifest
    let idb!: IDBFactory, a!: Awaited<ReturnType<typeof boot>>, before!: Awaited<ReturnType<typeof shownAndHeard>>
    for (const f of [m.lessons[0]!.audio!, m.lessons[0]!.audioIndex!, m.lessons[0]!.data, m.lessons[1]!.audio!]) {
      idb = new IDBFactory(); serve(old); a = await boot(idb); await a.syncContent(REPO); before = await shownAndHeard(a)
      serve(next, (p) => p === f.path); await a.syncContent(REPO); expect(a.syncState.value).toMatchObject({ status: 'error', error: 'Offline' })
      expect(await shownAndHeard(a), `without ${f.path}`).toEqual(before)
      a = await boot(idb); expect(await shownAndHeard(a), `without ${f.path}, restarted`).toEqual(before); expect(a.library.value!.manifest.version).toBe('fixture-1')
    }
    let states = 0; serve(next); const run = a.syncContent(REPO)
    while (a.syncState.value.status === 'busy') { const v = a.library.value!.manifest.version, now = await shownAndHeard(a); if (v === 'fixture-1' && v === a.library.value!.manifest.version) { expect(now).toEqual(before); states++ }; await new Promise((r) => setTimeout(r, 0)) }
    await run; expect(states).toBeGreaterThan(0); expect(a.library.value!.manifest.version).toBe('fixture-2')
    const after = await shownAndHeard(a); expect(after).not.toEqual(before); expect(after.every((x) => x[2] !== null)).toBe(true)
    expect(await shownAndHeard(await boot(idb))).toEqual(after); expect(await keys()).toHaveLength([...next].length - 1) // the old files are gone
  })

  it('stored by the first app version is found without a network, and replaced by the next material', async () => {
    const idb = new IDBFactory(), old = makeLibrary(); serve(old, () => true)
    let a = await boot(idb); const db = await import('../../src/core/db'), m = JSON.parse(old.get('content/manifest.json')!.toString()) as Manifest
    for (const l of m.lessons) for (const f of [l.data, l.strokes, l.audioIndex!, l.audio!]) await db.putFile(f.path, { sha256: f.sha256, data: new Uint8Array(old.get(f.path)!).buffer as ArrayBuffer })
    await db.putFile(m.lookalikes!.path, { sha256: 'an older one', data: new ArrayBuffer(3) }); await db.setMeta('manifest', m)
    a = await boot(idb); expect(a.library.value!.lessons).toHaveLength(2); expect(a.library.value!.lookalikes).toEqual([]); expect((await shownAndHeard(a)).every((x) => x[2] !== null)).toBe(true)
    serve(old); await a.syncContent(REPO); expect(calls.filter((c) => c.url.includes('/contents/')).map((c) => c.url.split('/').pop())).toEqual(['manifest.json', 'lookalikes.json']); expect(a.library.value!.lookalikes).toHaveLength(2)
    serve(await nextVersion(old)); await a.syncContent(REPO); expect(a.syncState.value.status).toBe('idle')
    const left = await keys(); expect(left.filter((k) => k.includes('L01') && k.includes('audio') && !k.includes('#'))).toEqual([]); expect(left).toHaveLength(9)
  })

  it('a full device keeps the version it has, says so, and gives back what the attempt took', async () => {
    const idb = new IDBFactory(), old = makeLibrary(); serve(old)
    const a = await boot(idb); await a.syncContent(REPO); const before = await shownAndHeard(a), had = await keys()
    serve(await nextVersion(old)); const real = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, v: unknown, k?: IDBValidKey) { if (this.name === 'files' && (v as { data: ArrayBuffer }).data.byteLength > 1e6) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, v, k) })
    await a.syncContent(REPO); expect(a.syncState.value).toMatchObject({ status: 'error', error: 'Storage full' })
    expect(await shownAndHeard(a)).toEqual(before); expect(await keys()).toEqual(had)
    vi.restoreAllMocks(); const b = await boot(idb); expect(await shownAndHeard(b), 'restarted').toEqual(before)
    await b.syncContent(REPO); expect(b.library.value!.manifest.version).toBe('fixture-2')
  })

  it('holds one large file at a time in memory, and nothing left over from versions never used', async () => {
    const idb = new IDBFactory(), old = makeLibrary(), next = await nextVersion(old), m = JSON.parse(next.get('content/manifest.json')!.toString()) as Manifest, { createHash } = await import('node:crypto')
    for (const l of m.lessons) { const b = Buffer.concat([next.get(l.audio!.path)!, Buffer.alloc(1_500_000, l.lesson)]); next.set(l.audio!.path, b); Object.assign(l.audio!, { bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }) }
    next.set('content/manifest.json', Buffer.from(JSON.stringify(m)))
    let open = 0, most = 0
    answer(async (u) => {
      const f = next.get(decodeURIComponent(new URL(u).pathname).replace('/repos/me/materials/contents/', ''))!, large = f.length > 1e6
      if (large) most = Math.max(most, ++open); await new Promise((r) => setTimeout(r, 20)); if (large) open--
      return new Response(new Uint8Array(f))
    })
    const a = await boot(idb); await a.syncContent(REPO); expect(a.syncState.value.status).toBe('idle'); expect(most).toBe(1)
    const third = await nextVersion(old); serve(third, (p) => p.endsWith('L02.bin')); await a.syncContent(REPO); const between = (await keys()).length; expect(between).toBeGreaterThan(9)
    serve(next); await a.syncContent(REPO); expect(await keys()).toHaveLength(9) // version 3 was withdrawn
  })

  it('whose download stalls ends as offline; what has arrived is kept, and only the rest is fetched again', async () => {
    const idb = new IDBFactory(), files = makeLibrary(), all = files.size; let stall = true
    answer((u) => {
      const p = decodeURIComponent(new URL(u).pathname).replace('/repos/me/materials/contents/', ''), f = new Uint8Array(files.get(p)!)
      return stall && p === 'content/audio/L01.bin' ? new Response(new ReadableStream({ start(c) { c.enqueue(f.slice(0, 5000)) } })) : new Response(f)
    })
    const a = await boot(idb); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const run = a.syncContent(REPO); for (let i = 0; i < 200 && (await keys()).length < all - 2; i++) await vi.advanceTimersByTimeAsync(1)
      expect(a.syncState.value.status).toBe('busy'); await vi.advanceTimersByTimeAsync(61_000); await run
    } finally { vi.useRealTimers() }
    expect(a.syncState.value).toMatchObject({ status: 'error', error: 'Offline' }); expect(await keys()).toHaveLength(all - 2) // all but the manifest and this one
    stall = false; calls = []; const b = await boot(idb); await b.syncContent(REPO)
    expect(calls.map((c) => c.url.split('/').pop())).toEqual(['manifest.json', 'L01.bin']); expect(b.library.value!.lessons).toHaveLength(2)
  })

  it('that cannot be read never replaces what works, even if it is what was published', async () => {
    const idb = new IDBFactory(), old = makeLibrary(); serve(old); const a = await boot(idb); await a.syncContent(REPO)
    const { createHash } = await import('node:crypto'), next = new Map(old), m = JSON.parse(old.get('content/manifest.json')!.toString()) as Manifest, b = Buffer.from('{"vol":1,')
    Object.assign(m.lessons[0]!.data, { bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }); next.set(m.lessons[0]!.data.path, b); m.version = 'fixture-2'; next.set('content/manifest.json', Buffer.from(JSON.stringify(m)))
    serve(next); await a.syncContent(REPO); expect(a.syncState.value).toMatchObject({ status: 'error', error: 'Damaged download' })
    expect(a.library.value!.manifest.version).toBe('fixture-1'); expect((await boot(idb)).library.value!.lessons).toHaveLength(2)
  })
})
