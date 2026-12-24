import { computed, signal } from '@preact/signals'
import { library } from './content'
import { delMeta, getMeta, setMeta } from './db'
import { append, events } from './log'
import type { Repo } from './github'
import type { Deck } from './queue'
import { replay } from './state'
import type { Activity, Word } from './types'

/** Derived state; recomputed from the log whenever it changes. */
export const state = computed(() => replay(events.value))
export const settings = computed(() => state.value.settings)
export const strokesOf = (ch: string) => library.value?.strokes.get(ch) ?? null

export const repo = signal<Repo | null>(null)
export async function loadRepo() { repo.value = (await getMeta<Repo>('repo')) ?? null }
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

/** Example sentence usable as a blank: contains one form of the word exactly once. */
export function clozeFor(w: Word | undefined): { sentence: string; form: string } | null {
  const lib = library.value
  if (!w || !lib) return null
  for (const id of w.ex) {
    const s = lib.sentences.get(id)
    if (!s) continue
    for (const f of w.forms) if (s.zh.split(f.zh).length === 2 && s.zh.replace(/[^\u3400-\u9fff]/g, '').length > f.zh.length + 1) return { sentence: id, form: f.zh }
  }
  return null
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
