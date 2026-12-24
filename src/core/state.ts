import { interval, retrievability, step, type Memory } from './fsrs'
import { applySetting, DEFAULTS, type Settings } from './settings'
import { DAY, dayStart, studyDay } from './time'
import type { Activity, CardId, LogEvent, Skill } from './types'

export interface CardState {
  id: CardId
  skill: Skill
  word: string
  mem: Memory
  /** last graded review */
  last: number
  /** study day on which it is next due */
  dueDay: number
  reps: number
  /** forgotten after having been learned: first grade of a later day was Again */
  lapses: number
  /** last grade given; 1 means it is still owed a correct answer today */
  lastGrade: number
  firstDay: number
  lastDay: number
  setAside: boolean
}

export interface DayStat { ms: Partial<Record<Activity, number>>; reviews: number; newWords: number; firstTry: number; firstTryOk: number }

export interface State {
  settings: Settings
  /** "vol.lesson" */
  unlocked: Set<string>
  cards: Map<CardId, CardState>
  /** word id -> study day its first card was introduced */
  wordDay: Map<string, number>
  days: Map<number, DayStat>
  tones: Map<string, { n: number; ok: number }>
  zhuyin: Map<string, { n: number; ok: number }>
  /** word id -> when it was last practised in "Learn to write" */
  practised: Map<string, number>
  /** recent answer times per skill, for the time budget */
  pace: Record<Skill, number[]>
}

export const lessonKey = (vol: number, lesson: number) => `${vol}.${lesson}`

const emptyDay = (): DayStat => ({ ms: {}, reviews: 0, newWords: 0, firstTry: 0, firstTryOk: 0 })

/** Rebuild everything from the log. Pure: same events, same state. */
export function replay(events: LogEvent[]): State {
  // Settings first: retention and day start apply to the whole history, so a change reschedules everything.
  let settings = DEFAULTS
  for (const e of events) if (e.k === 'set') settings = applySetting(settings, e.key, e.value)

  const s: State = { settings, unlocked: new Set(), cards: new Map(), wordDay: new Map(), days: new Map(), tones: new Map(), zhuyin: new Map(), practised: new Map(), pace: { R: [], L: [], W: [], C: [] } }
  const day = (d: number) => { let x = s.days.get(d); if (!x) s.days.set(d, (x = emptyDay())); return x }

  for (const e of events) {
    if (!usable(e)) continue
    const d = studyDay(e.t, e.tz, settings.dayStartHour)
    switch (e.k) {
      case 'unlock': {
        const k = lessonKey(e.vol, e.lesson)
        if (e.on) s.unlocked.add(k); else s.unlocked.delete(k)
        break
      }
      case 'review': review(s, e, d, day(d)); break
      case 'leech': {
        const c = s.cards.get(e.card)
        if (c) { c.setAside = false; c.lapses = 0; c.dueDay = d }
        break
      }
      case 'time': { const x = day(d); x.ms[e.act] = (x.ms[e.act] ?? 0) + e.ms; break }
      case 'tone': { bump(s.tones, e.want, e.want === e.got); break }
      case 'zhuyin': { bump(s.zhuyin, e.item, e.ok); break }
      case 'drill': { if (e.act === 'learn') s.practised.set(e.item, e.t); break }
      case 'set': break
    }
  }
  return s
}

/** A damaged line, or an event from a later version of the app, must not stop this one. */
export function usable(e: LogEvent): boolean {
  if (!Number.isFinite(e.t) || !Number.isFinite(e.tz)) return false
  if (e.k === 'review') return /^[RLWC]:./.test(e.card) && [1, 2, 3, 4].includes(e.g) && Number.isFinite(e.ms)
  return e.k !== 'time' || Number.isFinite(e.ms)
}

function bump(m: Map<string, { n: number; ok: number }>, k: string, ok: boolean) {
  const x = m.get(k) ?? { n: 0, ok: 0 }
  m.set(k, { n: x.n + 1, ok: x.ok + (ok ? 1 : 0) })
}

function review(s: State, e: Extract<LogEvent, { k: 'review' }>, d: number, stat: DayStat) {
  const skill = e.card[0] as Skill
  const word = e.card.slice(2)
  const old = s.cards.get(e.card)
  const firstToday = !old || old.lastDay !== d
  const mem = step(old?.mem ?? null, e.g, old ? Math.max(0, d - old.lastDay) : 0)
  const lapse = !!old && firstToday && e.g === 1
  const lapses = (old?.lapses ?? 0) + (lapse ? 1 : 0)
  const c: CardState = {
    id: e.card, skill, word, mem, last: e.t, lastDay: d, lastGrade: e.g,
    dueDay: e.g === 1 ? d : d + interval(mem, s.settings.retention),
    reps: (old?.reps ?? 0) + 1, lapses, firstDay: old?.firstDay ?? d,
    setAside: (old?.setAside ?? false) || (lapse && lapses >= s.settings.leechLapses),
  }
  s.cards.set(e.card, c)
  stat.reviews++
  if (!s.wordDay.has(word)) { s.wordDay.set(word, d); stat.newWords++ }
  if (firstToday && old) { stat.firstTry++; if (e.g > 1) stat.firstTryOk++ }
  const p = s.pace[skill]
  p.push(Math.min(e.ms, 120_000)); if (p.length > 40) p.shift()
}

/** Recall probability now. */
export function recall(c: CardState, now: number): number {
  return retrievability(c.mem, (now - c.last) / DAY)
}

export const today = (s: State, now: number, tz: number) => studyDay(now, tz, s.settings.dayStartHour)
export const nextDayStart = (s: State, now: number, tz: number) => dayStart(today(s, now, tz) + 1, tz, s.settings.dayStartHour)

const PRIOR: Record<Skill, number> = { R: 8_000, L: 9_000, W: 25_000, C: 15_000 }
/** Expected ms per answer: median of recent answers, shrunk to a prior while there are few. */
export function pace(s: State, k: Skill): number {
  const a = [...s.pace[k], ...Array.from({ length: Math.max(0, 9 - s.pace[k].length) }, () => PRIOR[k])].sort((x, y) => x - y)
  return a[a.length >> 1]!
}
