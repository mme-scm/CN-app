import { signal } from '@preact/signals'
import { getMeta, setMeta } from './db'
import { errorText } from './errors'
import { fileSha, GitHubError, listTree, readBlob, writeProgress, type Repo } from './github'
import { deviceId, events, isEvent, merge, onAppend, sortEvents } from './log'
import { DAY } from './time'
import type { LogEvent } from './types'

/**
 * Backup layout: progress/<device>/<yyyy-mm-dd>.jsonl, one event per line, grouped by UTC day of the event.
 * Only this device writes its own folder, so two iPads never collide. A day's file is rewritten as the day
 * goes on; every version also stays in the repository's git history.
 */
export const backupState = signal<{ status: 'off' | 'idle' | 'busy' | 'error'; pending: number; last: number | null; error: string | null }>({ status: 'off', pending: 0, last: null, error: null })

interface Cursor { /** file path -> what was last written: number of events, id of the last one, blob sha */ files: Record<string, { n: number; end: string; sha: string }>; last: number | null }
const KEY = 'backup-cursor'

export const toLines = (e: LogEvent[]) => e.map((x) => JSON.stringify(x)).join('\n') + '\n'
export function fromLines(text: string): LogEvent[] {
  const out: LogEvent[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try { const e: unknown = JSON.parse(line); if (isEvent(e)) out.push(e) } catch { /* a damaged line must not lose the rest */ }
  }
  return out
}

const utcDay = (t: number) => new Date(Math.floor(t / DAY) * DAY).toISOString().slice(0, 10)

/** Events this device created or restored, grouped by file. */
export function group(all: LogEvent[], device: string): Map<string, LogEvent[]> {
  const m = new Map<string, LogEvent[]>()
  for (const e of all) {
    const p = `progress/${device}/${utcDay(e.t)}.jsonl`
    const a = m.get(p); if (a) a.push(e); else m.set(p, [e])
  }
  return m
}

/** What was written must still be here, in front of what is new. If not, this device has lost events that the backup holds. */
const intact = (cur: Cursor, path: string, e: LogEvent[] = []) => { const c = cur.files[path]; return !c || e[c.n - 1]?.id === c.end }

const notes = async () => (await getMeta<Cursor>(KEY)) ?? { files: {}, last: null }

/** Backup and restore both use the notes above and below, so only one of them runs at a time. */
let lock: Promise<unknown> = Promise.resolve()
function alone<T>(f: () => Promise<T>): Promise<T> { const p = lock.then(f); lock = p.catch(() => {}); return p }

/** Ids that came from another device's folder; that folder already holds them. */
const restoredIds = new Set<string>()
export async function loadRestoredIds() { for (const id of (await getMeta<string[]>('restored')) ?? []) restoredIds.add(id) }
/** Folders of other devices as they were read: file path -> blob sha. */
const readFiles = async () => (await getMeta<Record<string, string>>('restored-files')) ?? {}

/** The repository whose content was compared with the notes in this launch. */
let compared = ''
const nameOf = (r: Repo) => `${r.owner}/${r.repo}`
/** Forget what is noted as backed up but is not in this repository: it is another one, or files were deleted or set back. */
async function compare(repo: Repo, dev: string, cur: Cursor, list: { path: string; sha: string }[]) {
  const there = new Map(list.map((f) => [f.path, f.sha]))
  for (const [p, c] of Object.entries(cur.files)) if (there.get(p) !== c.sha) delete cur.files[p]
  await setMeta(KEY, cur)
  const others = (p: string) => !p.startsWith(`progress/${dev}/`), day = (p: string) => p.slice(p.lastIndexOf('/') + 1)
  const read = Object.entries(await readFiles()).filter(([p]) => others(p))
  if (read.some(([p]) => !there.has(p))) {
    // A file is gone. Which events came from it is not known; written twice does no harm, because merging is by id.
    restoredIds.clear(); await setMeta('restored', []); await setMeta('restored-files', {})
  } else {
    // A file has changed. As a rule the other device just went on that day, but the file can also have been set back: look what is in it.
    // Another device can have events of the same day, so its file counts too.
    const days = new Set(read.filter(([p, sha]) => there.get(p) !== sha).map(([p]) => day(p))), held = new Set<string>()
    for (const f of list) if (others(f.path) && days.has(day(f.path))) for (const e of fromLines(await readBlob(repo, f.sha))) held.add(e.id)
    const lost = events.value.filter((e) => restoredIds.has(e.id) && days.has(`${utcDay(e.t)}.jsonl`) && !held.has(e.id))
    if (lost.length) { for (const e of lost) restoredIds.delete(e.id); await setMeta('restored', [...restoredIds]) }
  }
  compared = nameOf(repo)
}

/** Files that do not hold everything yet. */
const unwritten = (cur: Cursor, dev: string) => [...group(events.value.filter((e) => !restoredIds.has(e.id)), dev)].filter(([p, e]) => cur.files[p]?.n !== e.length || !intact(cur, p, e))
const show = (cur: Cursor, dev: string, status: 'off' | 'idle' | 'busy' | 'error', error: string | null = null) => {
  backupState.value = { status, pending: unwritten(cur, dev).reduce((t, [p, e]) => t + Math.max(0, e.length - (cur.files[p]?.n ?? 0)), 0), last: cur.last, error }
}

let running: Promise<void> | null = null
let again = false
let target: Repo | null = null

/** Write everything not yet backed up. Safe to call at any time; calls are serialised, and the last repository or token given counts. */
export function backupNow(repo: Repo | null): Promise<void> {
  target = repo
  if (running) { again = true; return running }
  running = alone(async () => {
    do { again = false; if (target) await run(target); else show(await notes(), await deviceId(), 'off') } while (again)
  }).finally(() => { running = null })
  return running
}

async function run(repo: Repo) {
  const dev = await deviceId(), cur = await notes()
  let todo = unwritten(cur, dev)
  show(cur, dev, todo.length ? 'busy' : 'idle')
  try {
    if (compared !== nameOf(repo)) { await compare(repo, dev, cur, await listTree(repo, 'progress')); todo = unwritten(cur, dev); show(cur, dev, todo.length ? 'busy' : 'idle') }
    for (const [path, own] of todo) {
      let ev = own
      let sha = intact(cur, path, ev) ? cur.files[path]?.sha ?? null : null // null makes GitHub refuse, so the two are merged below
      for (let attempt = 0; ; attempt++) {
        try { sha = await writeProgress(repo, path, toLines(ev), sha, `progress ${path.slice(9)} (${ev.length})`); break } catch (e) {
          if (!(e instanceof GitHubError) || ![409, 422].includes(e.status) || attempt >= 4) throw e
          await new Promise((r) => setTimeout(r, 300 * 2 ** attempt))
          // Someone else moved the branch, or our sha is stale: never drop what is already there, not even until the next write.
          const remote = await fileSha(repo, path)
          if (remote && remote !== sha) {
            const have = new Set(ev.map((x) => x.id)), extra = fromLines(await readBlob(repo, remote)).filter((x) => !have.has(x.id))
            if (extra.length) {
              await merge(extra)
              // They are in this device's own file, so it is the one that keeps them.
              for (const x of extra) restoredIds.delete(x.id)
              await setMeta('restored', [...restoredIds])
              ev = sortEvents(ev.concat(extra))
            }
          }
          sha = remote
        }
      }
      cur.files[path] = { n: ev.length, end: ev[ev.length - 1]!.id, sha }
      cur.last = Date.now()
      await setMeta(KEY, cur)
    }
    show(cur, dev, 'idle')
  } catch (e) {
    // Offline with nothing to write: the repository is looked at another time.
    if (!todo.length && e instanceof GitHubError && e.code === 'offline') return
    show(cur, dev, 'error', errorText(e))
  }
}

/** Fetch every backup in the repository and merge it. Returns the number of events added. */
export function restore(repo: Repo, onProgress?: (done: number, total: number) => void): Promise<number> {
  return alone(async () => {
    const dev = await deviceId(), cur = await notes(), list = await listTree(repo, 'progress')
    await compare(repo, dev, cur, list)
    const seen = await readFiles()
    const own = group(events.value.filter((e) => !restoredIds.has(e.id)), dev)
    const isOwn = (path: string) => path.startsWith(`progress/${dev}/`)
    const files = list.filter((f) => f.path.endsWith('.jsonl') && !(isOwn(f.path) ? cur.files[f.path]?.sha === f.sha && intact(cur, f.path, own.get(f.path)) : seen[f.path] === f.sha))
    let added = 0, done = 0
    const failed: unknown[] = [], next = files.values()
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (const f of next) {
        try {
          const ev = fromLines(await readBlob(repo, f.sha))
          // Not what this device backs up itself: if two devices each left an event to the other's folder, it would be gone.
          const mine = new Set(events.value.map((e) => e.id))
          if (!isOwn(f.path)) for (const e of ev) if (!mine.has(e.id)) restoredIds.add(e.id)
          const n = await merge(ev)
          added += n
          seen[f.path] = f.sha
          done++
        } catch (e) { failed.push(e) }
        if (failed.length) return // the others finish the file they have begun, and nothing reports progress any more
        onProgress?.(done, files.length)
      }
    }))
    // If the app dies before or between these lines, the worst case is that some events are backed up twice; merging is by id.
    if (done) { await setMeta('restored-files', seen); await setMeta('restored', [...restoredIds]) }
    if (failed.length) throw failed[0]
    return added
  })
}

/** A token that can only read would let everything work except the backup. Leaves one small file in this device's folder. */
export async function checkWrite(repo: Repo): Promise<void> {
  const path = `progress/${await deviceId()}/setup.txt`
  try { await writeProgress(repo, path, 'ok\n', null, 'progress: connection') } catch (e) {
    // Refused because the file is there from an earlier time, which means that writing is allowed.
    if (e instanceof GitHubError && [409, 422].includes(e.status) && (await fileSha(repo, path))) return
    // The caller has just read from this repository, so it exists: some tokens get 404 where others get 403.
    throw e instanceof GitHubError && e.status === 404 ? new GitHubError(404, path, 'denied') : e
  }
}

/** Back up shortly after activity, when the app goes to the background, and when the network returns. */
export function autoBackup(getRepo: () => Repo | null): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let count = 0
  const go = () => { count = 0; clearTimeout(timer); timer = undefined; void backupNow(getRepo()) }
  const off = onAppend((e) => {
    count += e.length
    backupState.value = { ...backupState.value, pending: backupState.value.pending + e.length }
    if (count >= 25) go(); else { clearTimeout(timer); timer = setTimeout(go, 60_000) }
  })
  const hide = () => { if (document.visibilityState === 'hidden') go() }
  document.addEventListener('visibilitychange', hide)
  window.addEventListener('online', go)
  return () => { off(); clearTimeout(timer); document.removeEventListener('visibilitychange', hide); window.removeEventListener('online', go) }
}
