import { signal } from '@preact/signals'
import { getMeta, setMeta } from './db'
import { errorText } from './errors'
import { fileSha, GitHubError, listTree, readBlob, writeProgress, type Repo } from './github'
import { deviceId, events, isEvent, merge, onAppend } from './log'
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

let running: Promise<void> | null = null
let again = false

/** Write everything not yet backed up. Safe to call at any time; calls are serialised. */
export function backupNow(repo: Repo | null): Promise<void> {
  if (!repo) return Promise.resolve()
  if (running) { again = true; return running }
  running = (async () => {
    do { again = false; await run(repo) } while (again)
  })().finally(() => { running = null })
  return running
}

async function run(repo: Repo) {
  const dev = await deviceId()
  const cur = (await getMeta<Cursor>(KEY)) ?? { files: {}, last: null }
  const own = group(events.value.filter((e) => !restoredIds.has(e.id)), dev)
  const todo = [...own].filter(([p, e]) => cur.files[p]?.n !== e.length || !intact(cur, p, e))
  const pending = () => todo.reduce((t, [p, e]) => t + Math.max(0, e.length - (cur.files[p]?.n ?? 0)), 0)
  backupState.value = { status: todo.length ? 'busy' : 'idle', pending: pending(), last: cur.last, error: null }
  try {
    for (const [path, ev] of todo) {
      const text = toLines(ev)
      let sha = intact(cur, path, ev) ? cur.files[path]?.sha ?? null : null // null makes GitHub refuse, so the two are merged below
      for (let attempt = 0; ; attempt++) {
        try { sha = await writeProgress(repo, path, text, sha, `progress ${path.slice(9)} (${ev.length})`); break } catch (e) {
          if (!(e instanceof GitHubError) || ![409, 422].includes(e.status) || attempt >= 4) throw e
          await new Promise((r) => setTimeout(r, 300 * 2 ** attempt))
          // Someone else moved the branch, or our sha is stale: never drop what is already there.
          const remote = await fileSha(repo, path)
          if (remote && remote !== sha) {
            const theirs = fromLines(await readBlob(repo, remote))
            const have = new Set(ev.map((x) => x.id))
            const extra = theirs.filter((x) => !have.has(x.id))
            if (extra.length) { await merge(extra); again = true }
          }
          sha = remote
        }
      }
      cur.files[path] = { n: ev.length, end: ev[ev.length - 1]!.id, sha }
      cur.last = Date.now()
      await setMeta(KEY, cur)
    }
    backupState.value = { status: 'idle', pending: 0, last: cur.last, error: null }
  } catch (e) {
    backupState.value = { status: 'error', pending: pending(), last: cur.last, error: errorText(e) }
  }
}

/** Ids that came from another device's folder; that folder already holds them. */
const restoredIds = new Set<string>()
export async function loadRestoredIds() { for (const id of (await getMeta<string[]>('restored')) ?? []) restoredIds.add(id) }

/** Fetch every backup in the repository and merge it. Returns the number of events added. */
export async function restore(repo: Repo, onProgress?: (done: number, total: number) => void): Promise<number> {
  const dev = await deviceId()
  const seen = (await getMeta<Record<string, string>>('restored-files')) ?? {}
  const cur = (await getMeta<Cursor>(KEY)) ?? { files: {}, last: null }
  const own = group(events.value.filter((e) => !restoredIds.has(e.id)), dev)
  const isOwn = (path: string) => path.startsWith(`progress/${dev}/`)
  const files = (await listTree(repo, 'progress')).filter((f) => f.path.endsWith('.jsonl') && !(isOwn(f.path) ? cur.files[f.path]?.sha === f.sha && intact(cur, f.path, own.get(f.path)) : seen[f.path] === f.sha))
  let added = 0, done = 0
  const next = files.values()
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (const f of next) {
      const ev = fromLines(await readBlob(repo, f.sha))
      // Not what this device backs up itself: if two devices each left an event to the other's folder, it would be gone.
      const mine = new Set(events.value.map((e) => e.id))
      if (!isOwn(f.path)) for (const e of ev) if (!mine.has(e.id)) restoredIds.add(e.id)
      const n = await merge(ev)
      added += n
      seen[f.path] = f.sha
      onProgress?.(++done, files.length)
    }
  }))
  // If the app dies before this line, the worst case is that some events are backed up twice; merging is by id.
  if (files.length) { await setMeta('restored', [...restoredIds]); await setMeta('restored-files', seen) }
  return added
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
