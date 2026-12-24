import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError, errorText } from '../../src/core/errors'
import { fileSha, GitHubError, listTree, readBlob, readFile, readText, writeProgress } from '../../src/core/github'
import type { Manifest } from '../../src/core/types'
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
      [new TypeError('Load failed'), 'offline', 'Offline'], [json({}, 401), 'auth', 'Token rejected'], [json({}, 403), 'auth', 'Token rejected'],
      [json({}, 403, { 'x-ratelimit-remaining': '0' }), 'rate', 'GitHub limit reached'], [json({}, 403, { 'retry-after': '60' }), 'rate', 'GitHub limit reached'], [json({}, 429), 'rate', 'GitHub limit reached'],
      [json({}, 404), 'notFound', 'Repository or file not found'], [json({}, 500), 'other', 'Error: GitHub 500'], [json({}, 409), 'other', 'Error: GitHub 409'],
    ]
    for (const [r, code, text] of cases) {
      answer(() => { if (r instanceof Error) throw r; return r })
      const e = await failure(readFile(REPO, 'x'))
      expect(e).toBeInstanceOf(GitHubError); expect(e.code).toBe(code); expect(errorText(e)).toBe(text); expect(JSON.stringify(e) + e.stack).not.toContain('secret-token')
    }
    expect(errorText(new AppError('appTooOld'))).toBe('Update needed: reopen the app')
    expect(errorText(new Error('x'))).toBe('Error: x'); expect(errorText('x')).toBe('Error: x')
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
})
