import { computed, signal } from '@preact/signals'
import { library } from './content'
import { delMeta, getMeta, setMeta } from './db'
import { append, events } from './log'
import type { Repo } from './github'
import type { Deck } from './queue'
import { replay, today } from './state'
import { tzOffset } from './time'
import type { Activity, Sentence, Word } from './types'

/** Derived state; recomputed from the log whenever it changes. */
export const state = computed(() => replay(events.value))
export const settings = computed(() => state.value.settings)
/** Now, to the minute. iPadOS keeps the app in memory overnight: without this the screens would still show yesterday. */
const clock = signal(Date.now())
export const day = computed(() => today(state.value, clock.value, tzOffset(clock.value)))
export function startClock() {
  const tick = () => { clock.value = Date.now() }
  document.addEventListener('visibilitychange', tick); window.addEventListener('pageshow', tick); setInterval(tick, 60_000)
}
export const strokesOf = (ch: string) => library.value?.strokes.get(ch) ?? null

/** Null while the app is not connected. Material and history on the device work without it. */
export const repo = signal<Repo | null>(null)
/**
 * The connection being set up. It becomes the app's repository only once the history is back, so an interrupted
 * setup goes on at the next launch instead of letting her study on empty progress.
 */
export const PENDING = 'setup-repo'
/** The connection screen is open; it stays open until setup is complete, although the material arrives before the history. */
export const connecting = signal(false)
export async function loadRepo() { repo.value = (await getMeta<Repo>('repo')) ?? null; connecting.value = !repo.value && !!(await getMeta<Repo>(PENDING)) }
export async function saveRepo(r: Repo | null) { if (r) await setMeta('repo', r); else await delMeta('repo'); repo.value = r }

export const setSetting = (key: string, value: unknown) => append({ k: 'set', key, value })

export const deck = computed<Deck>(() => {
  const lib = library.value
  return {
    words: lib ? [...lib.words.values()] : [],
    hasAudio: (id) => lib?.clips.has(id) ?? false,
    hasCloze: (id) => !!clozeFor(lib?.words.get(id)),
  }
})

/** Sentences of each lesson, and the words that contain another word, for the search below. Rebuilt with the library. */
const index = computed(() => {
  const lib = library.value, zhs = lib ? [...lib.words.values()].map((w) => w.zh) : [], zh = [...new Set(lib ? [...lib.words.values()].flatMap((w) => w.forms.map((f) => f.zh)) : [])]
  return { lessons: new Map((lib?.lessons ?? []).map((l) => [`${l.vol}.${l.lesson}`, [...l.sentences].sort((a, b) => a.zh.length - b.zh.length)])), once: new Set(zhs.filter((x) => zhs.indexOf(x) === zhs.lastIndexOf(x))), longer: (f: string) => zh.filter((x) => x.length > f.length && x.includes(f)) }
})
const LONGEST = 30
const cache = new WeakMap<Word, { lib: unknown; found: Cloze | null }>()
interface Cloze { sentence: string; form: string }
/** The sentence contains the form exactly once, with something around it, and not as part of a longer word. */
function fits(s: Sentence, form: string, longer: string[]): boolean {
  return s.zh.split(form).length === 2 && s.zh.replace(/[^\u3400-\u9fff]/g, '').length > form.length + 1 && !longer.some((x) => s.zh.includes(x))
}
/** A sentence of the book usable as a blank: an example printed under the word, or else the shortest one of its lesson. */
export function clozeFor(w: Word | undefined): Cloze | null {
  const lib = library.value
  if (!w || !lib) return null
  const known = cache.get(w)
  if (known?.lib === lib) return known.found
  const forms = w.forms.map((f) => ({ zh: f.zh, longer: index.value.longer(f.zh) }))
  // Words listed twice have two meanings, and nothing says which one another sentence uses.
  const plain = w.cloze !== false && index.value.once.has(w.zh)
  const own = w.ex.map((id) => lib.sentences.get(id)).filter((s) => !!s), rest = (!plain ? [] : index.value.lessons.get(`${w.vol}.${w.lesson}`) ?? []).filter((s) => s.zh.length <= LONGEST)
  let found: Cloze | null = null
  search: for (const s of [...own, ...rest]) for (const f of forms) if (fits(s, f.zh, f.longer)) { found = { sentence: s.id, form: f.zh }; break search }
  cache.set(w, { lib, found })
  return found
}

/** Active time of one activity. Pauses while the app is hidden and ignores long idle gaps. */
export class Timer {
  private started: number | null = null
  private total = 0
  private lastTouch = 0
  constructor(private act: Activity, private idleMs = 60_000) {
    this.resume()
    document.addEventListener('visibilitychange', this.vis)
    window.addEventListener('pointerdown', this.touch, true)
  }
  private vis = () => { if (document.visibilityState === 'hidden') this.flush(); else this.resume() }
  /** Call on any sign of activity (a tap, audio finishing). */
  touch = () => { const n = Date.now(); if (this.started !== null && n - this.lastTouch > this.idleMs) { this.total += this.lastTouch + this.idleMs - this.started; this.started = n } this.lastTouch = n }
  private resume() { this.started = this.lastTouch = Date.now() }
  /** Milliseconds not yet written to the log. */
  get ms() { return this.total + (this.started === null ? 0 : Math.max(0, Math.min(Date.now(), this.lastTouch + this.idleMs) - this.started)) }
  /** Write the time so far to the log. */
  flush = () => { const ms = Math.round(this.ms); this.total = 0; this.started = document.visibilityState === 'hidden' ? null : Date.now(); this.lastTouch = Date.now(); if (ms >= 500) void append({ k: 'time', act: this.act, ms }) }
  stop() { this.flush(); this.started = null; document.removeEventListener('visibilitychange', this.vis); window.removeEventListener('pointerdown', this.touch, true) }
}

/* ---------- routing: #/screen/arg/arg ---------- */
export const route = signal<string[]>(['today'])
const read = () => { const p = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent); route.value = p.length ? p : ['today'] }
export function startRouter() { read(); window.addEventListener('hashchange', read) }
export const go = (...parts: (string | number)[]) => { location.hash = '#/' + parts.map((p) => encodeURIComponent(String(p))).join('/') }
