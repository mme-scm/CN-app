import { signal } from '@preact/signals'
import { delFile, fileKeys, getFile, getMeta, putFile, setMeta } from './db'
import { AppError, errorText } from './errors'
import { readFile, type Repo } from './github'
import type { AudioIndex, CharData, Lesson, LookalikeSet, Manifest, ManifestFile, Sentence, StrokePack, Word } from './types'

/** Everything loaded from the private repository. */
export interface Library {
  manifest: Manifest
  lessons: Lesson[]
  words: Map<string, Word>
  sentences: Map<string, Sentence>
  strokes: Map<string, CharData>
  /** clip id (= word or sentence id) -> where to find it; `file` is the key of the stored recordings */
  clips: Map<string, { file: string; o: number; n: number; ms: number; src: string; mime: string }>
  lookalikes: LookalikeSet[]
}

export const library = signal<Library | null>(null)
export const syncState = signal<{ status: 'idle' | 'busy' | 'error'; done: number; total: number; error: string | null }>({ status: 'idle', done: 0, total: 0, error: null })

const json = <T>(b: ArrayBuffer) => JSON.parse(new TextDecoder().decode(b)) as T
export async function sha256(b: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('')
}

const filesOf = (m: Manifest): ManifestFile[] => [...m.lessons.flatMap((l) => [l.data, l.strokes, l.audioIndex, l.audio]), m.lookalikes].filter((x): x is ManifestFile => !!x)

/**
 * Files are stored per version, under path#sha256: a new version arrives beside the one in use, which stays complete.
 * The first version of the app stored them under the path alone.
 */
const keyOf = (f: { path: string; sha256: string }) => `${f.path}#${f.sha256}`
/** version -> key it is stored under */
async function stored(): Promise<Map<string, string>> {
  const m = new Map<string, string>()
  for (const k of await fileKeys()) m.set(k.includes('#') ? k : `${k}#${(await getFile(k))?.sha256}`, k)
  return m
}
/** Delete every file that none of these versions uses. */
async function prune(...used: (Manifest | undefined)[]) {
  const keep = new Set(used.flatMap((m) => (m ? filesOf(m).map(keyOf) : [])))
  for (const [version, key] of await stored()) if (!keep.has(version)) await delFile(key)
}

async function build(manifest: Manifest): Promise<Library> {
  const have = await stored()
  const read = async <T>(f: ManifestFile | null | undefined) => { const k = f && have.get(keyOf(f)), x = k && (await getFile(k)); return x ? json<T>(x.data) : null }
  const lib: Library = { manifest, lessons: [], words: new Map(), sentences: new Map(), strokes: new Map(), clips: new Map(), lookalikes: (await read<LookalikeSet[]>(manifest.lookalikes)) ?? [] }
  for (const l of manifest.lessons) {
    const lesson = await read<Lesson>(l.data)
    if (!lesson) continue
    lib.lessons.push(lesson)
    for (const w of lesson.words) lib.words.set(w.id, w)
    for (const s of lesson.sentences) lib.sentences.set(s.id, s)
    for (const [c, d] of Object.entries((await read<StrokePack>(l.strokes)) ?? {})) lib.strokes.set(c, d)
    const file = l.audio && have.get(keyOf(l.audio)), index = file && (await read<AudioIndex>(l.audioIndex))
    if (index) for (const [id, c] of Object.entries(index.clips)) lib.clips.set(id, { ...c, file, mime: index.mime })
  }
  return lib
}

/** Load whatever is stored on the device. Works offline. */
export async function loadLibrary(): Promise<Library | null> {
  const manifest = await getMeta<Manifest>('manifest')
  return manifest ? (library.value = await build(manifest)) : null
}

const LARGE = 1_000_000

/** Fetch new or changed files, verify their hashes, then switch to the new version. Until then the old one stays as it is. */
export async function syncContent(repo: Repo): Promise<boolean> {
  if (syncState.value.status === 'busy') return false
  syncState.value = { status: 'busy', done: 0, total: 0, error: null }
  let old: Manifest | undefined
  try {
    old = await getMeta<Manifest>('manifest')
    const manifest = json<Manifest>(await readFile(repo, 'content/manifest.json'))
    if (manifest.schema !== 1) throw new AppError('appTooOld')
    await prune(manifest, old, library.value?.manifest) // what an interrupted update to yet another version left
    const have = await stored(), need = filesOf(manifest).filter((f) => !have.has(keyOf(f)))
    const total = need.reduce((t, f) => t + f.bytes, 0)
    let done = 0
    syncState.value = { status: 'busy', done, total, error: null }
    const failed: unknown[] = []
    const fetchAll = async (files: ManifestFile[], lanes: number) => {
      const next = files.values()
      await Promise.all(Array.from({ length: lanes }, async () => {
        for (const f of next) {
          try {
            const data = await readFile(repo, f.path)
            if ((await sha256(data)) !== f.sha256) throw new AppError('damaged', f.path)
            await putFile(keyOf(f), { sha256: f.sha256, data })
            done += f.bytes
          } catch (e) { failed.push(e) }
          if (failed.length) return
          syncState.value = { status: 'busy', done, total, error: null }
        }
      }))
    }
    // The small files side by side; recordings one at a time, so that never more than one pack is in memory.
    await fetchAll(need.filter((f) => f.bytes < LARGE), 4)
    if (!failed.length) await fetchAll(need.filter((f) => f.bytes >= LARGE), 1)
    if (failed.length) throw failed[0]
    if (need.length || !library.value || JSON.stringify(old) !== JSON.stringify(manifest)) {
      const lib = await build(manifest) // first, because a version that cannot be read must not replace one that works
      await setMeta('manifest', manifest)
      library.value = lib
    }
    await prune(manifest) // only now: until here the old files were in use
    syncState.value = { status: 'idle', done: total, total, error: null }
    return need.length > 0
  } catch (e) {
    // A full device needs the space for her answers. After any other failure the files that arrived are used next time.
    if (e instanceof DOMException && e.name === 'QuotaExceededError') await prune(old, library.value?.manifest).catch(() => {})
    syncState.value = { ...syncState.value, status: 'error', error: errorText(e) }
    return false
  }
}

/** Bytes of one clip. */
/** The recordings used last: one lesson is several megabytes, too much to read from storage for every clip. */
let pack: { file: string; data: ArrayBuffer } | null = null
export async function clipBytes(id: string): Promise<{ bytes: ArrayBuffer; mime: string } | null> {
  const c = library.value?.clips.get(id)
  if (!c) return null
  if (pack?.file !== c.file) { const f = await getFile(c.file); if (!f) return null; pack = { file: c.file, data: f.data } }
  return pack ? { bytes: pack.data.slice(c.o, c.o + c.n), mime: c.mime } : null
}
export const hasClip = (id: string) => library.value?.clips.has(id) ?? false
