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
  /** clip id (= word or sentence id) -> where to find it; `sha256` is that of the audio file the offsets belong to */
  clips: Map<string, { path: string; sha256: string; o: number; n: number; ms: number; src: string; mime: string }>
  lookalikes: LookalikeSet[]
}

export const library = signal<Library | null>(null)
export const syncState = signal<{ status: 'idle' | 'busy' | 'error'; done: number; total: number; error: string | null }>({ status: 'idle', done: 0, total: 0, error: null })

const json = <T>(b: ArrayBuffer) => JSON.parse(new TextDecoder().decode(b)) as T
export async function sha256(b: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('')
}

const filesOf = (m: Manifest): ManifestFile[] => [...m.lessons.flatMap((l) => [l.data, l.strokes, l.audioIndex, l.audio]), m.lookalikes].filter((x): x is ManifestFile => !!x)

/** Load whatever is stored on the device. Works offline. */
export async function loadLibrary(): Promise<Library | null> {
  const manifest = await getMeta<Manifest>('manifest')
  if (!manifest) return null
  const lib: Library = { manifest, lessons: [], words: new Map(), sentences: new Map(), strokes: new Map(), clips: new Map(), lookalikes: [] }
  for (const l of manifest.lessons) {
    const data = await getFile(l.data.path)
    if (!data) continue
    const lesson = json<Lesson>(data.data)
    lib.lessons.push(lesson)
    for (const w of lesson.words) lib.words.set(w.id, w)
    for (const s of lesson.sentences) lib.sentences.set(s.id, s)
    const st = await getFile(l.strokes.path)
    if (st) for (const [c, d] of Object.entries(json<StrokePack>(st.data))) lib.strokes.set(c, d)
    if (l.audioIndex && l.audio && (await getFile(l.audio.path))) {
      const ix = await getFile(l.audioIndex.path)
      if (ix?.sha256 === l.audioIndex.sha256) { const a = json<AudioIndex>(ix.data); for (const [id, c] of Object.entries(a.clips)) lib.clips.set(id, { ...c, path: l.audio.path, sha256: l.audio.sha256, mime: a.mime }) }
    }
  }
  if (manifest.lookalikes) { const f = await getFile(manifest.lookalikes.path); if (f) lib.lookalikes = json<LookalikeSet[]>(f.data) }
  library.value = lib
  return lib
}

/** Fetch new or changed files, verify their hashes, then switch to the new version. */
export async function syncContent(repo: Repo): Promise<boolean> {
  if (syncState.value.status === 'busy') return false
  syncState.value = { status: 'busy', done: 0, total: 0, error: null }
  let failed = false // once one file fails, the parallel downloads must not report 'busy' again
  try {
    const manifest = json<Manifest>(await readFile(repo, 'content/manifest.json'))
    if (manifest.schema !== 1) throw new AppError('appTooOld')
    const old = await getMeta<Manifest>('manifest')
    const want = filesOf(manifest)
    const need: ManifestFile[] = []
    for (const f of want) { const have = await getFile(f.path); if (have?.sha256 !== f.sha256) need.push(f) }
    const total = need.reduce((t, f) => t + f.bytes, 0)
    let done = 0
    syncState.value = { status: 'busy', done, total, error: null }
    // Lesson text and strokes first, audio last, so that studying can begin early.
    need.sort((a, b) => a.bytes - b.bytes)
    const it = need.values()
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (const f of it) {
        const data = await readFile(repo, f.path)
        if ((await sha256(data)) !== f.sha256) throw new AppError('damaged', f.path)
        await putFile(f.path, { sha256: f.sha256, data })
        if (failed) return
        done += f.bytes
        syncState.value = { status: 'busy', done, total, error: null }
      }
    }))
    await setMeta('manifest', manifest)
    const keep = new Set(want.map((f) => f.path))
    for (const k of await fileKeys()) if (!keep.has(k)) await delFile(k)
    syncState.value = { status: 'idle', done: total, total, error: null }
    if (need.length || old?.version !== manifest.version || !library.value) await loadLibrary()
    return need.length > 0
  } catch (e) {
    failed = true
    syncState.value = { ...syncState.value, status: 'error', error: errorText(e) }
    return false
  }
}

/** Bytes of one clip. None while an update has replaced only half of index and recordings: silence, not the wrong word. */
export async function clipBytes(id: string): Promise<{ bytes: ArrayBuffer; mime: string } | null> {
  const c = library.value?.clips.get(id)
  if (!c) return null
  const f = await getFile(c.path)
  return f?.sha256 === c.sha256 ? { bytes: f.data.slice(c.o, c.o + c.n), mime: c.mime } : null
}
export const hasClip = (id: string) => library.value?.clips.has(id) ?? false
