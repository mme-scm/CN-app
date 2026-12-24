import { lessonKey, pace, recall, today, type CardState, type State } from './state'
import type { CardId, Skill, Word } from './types'

/** What the scheduler may show. `hasAudio(wordId)` gates Listen cards; `hasCloze` gates Fill-in cards. */
export interface Deck {
  words: Word[]
  hasAudio: (wordId: string) => boolean
  hasCloze: (wordId: string) => boolean
}

/** Things only the running session knows. */
export interface SessionMemo {
  /** new cards presented but not yet answered: card -> time shown */
  introduced: Map<CardId, number>
  /** cards answered or presented since each card was last shown */
  sinceNew: number
  shown: CardId[]
  /** set when she chooses to go on past the daily time limit; counts for that study day only */
  overtime: { day: number; ms: number } | null
}
export const newSession = (): SessionMemo => ({ introduced: new Map(), sinceNew: 0, shown: [], overtime: null })

export type Pick =
  | { kind: 'ask'; card: CardId; word: Word; skill: Skill; fresh: boolean }
  | { kind: 'intro'; card: CardId; word: Word; skill: Skill; newWord: boolean }
  | { kind: 'done'; why: 'time' | 'empty' | 'locked' }

export interface Plan {
  /** reviews planned for today that are still open */
  reviews: CardState[]
  /** owed a correct answer today */
  owed: CardState[]
  fresh: { word: Word; skill: Skill; newWord: boolean }[]
  /** due reviews left for later days. Internal: the interface never shows it as a debt. */
  deferred: number
  /** something was left out for lack of minutes, so more minutes would help */
  short: boolean
  leftMs: number
}

const NEXT_SKILL: Skill[] = ['R', 'L', 'W', 'C']
const CLOZE_STABILITY = 10
const INTRO_MS = 25_000
/** Share of the estimated review time: wrong answers come back the same day, and the average answer is slower than the median. */
const RESERVE = 0.3
const GAP_CARDS = 3
const GAP_MS = 60_000

const open = (w: Word, s: State) => s.unlocked.has(lessonKey(w.vol, w.lesson)) && (w.verified || s.settings.unverified)

export function eligible(s: State, deck: Deck): Map<string, Word> {
  const m = new Map<string, Word>()
  for (const w of deck.words) if (open(w, s)) m.set(w.id, w)
  return m
}

const forms = new WeakMap<Deck, Map<string, Word[]>>()
/** Entries written alike: the book lists some words again when they take on another meaning. Includes the word itself. */
export function writtenAlike(w: Word, deck: Deck): Word[] {
  let m = forms.get(deck)
  if (!m) { forms.set(deck, (m = new Map())); for (const x of deck.words) m.set(x.zh, [...(m.get(x.zh) ?? []), x]) }
  return m.get(w.zh) ?? [w]
}
/** The other entries written alike that she can be asked: then the question must say which one is meant. */
export const twins = (w: Word, s: State, deck: Deck) => writtenAlike(w, deck).filter((x) => x.id !== w.id && open(x, s))

/** Writing the same characters is learned once: by the entry that has a Write card, or else the first in the book. */
function writes(w: Word, s: State, deck: Deck): boolean {
  if (w.write !== true) return false
  const all = writtenAlike(w, deck).filter((x) => x.write === true && open(x, s))
  return !all.length || (all.find((x) => s.cards.has(`W:${x.id}`)) ?? all[0]!).id === w.id
}

export function skillsOf(w: Word, s: State, deck: Deck): Skill[] {
  return NEXT_SKILL.filter((k) => (k === 'R' ? true : k === 'L' ? deck.hasAudio(w.id) : k === 'W' ? writes(w, s, deck) : s.settings.cloze && deck.hasCloze(w.id)))
}

export function makePlan(s: State, deck: Deck, now: number, tz: number, extraMs = 0): Plan {
  const d = today(s, now, tz)
  const words = eligible(s, deck)
  const stat = s.days.get(d)
  const leftMs = s.settings.cardMinutes * 60_000 + extraMs - (stat?.ms.cards ?? 0)

  // Siblings are all cards of one written form: seeing one gives away the others.
  const form = (id: string) => words.get(id)?.zh ?? id
  const touched = new Set<string>()
  let followed = 0
  for (const c of s.cards.values()) {
    if (c.lastDay === d) touched.add(form(c.word))
    if (c.firstDay === d && s.wordDay.get(c.word) !== d) followed++
  }

  const owed: CardState[] = []
  const bestDue = new Map<string, { c: CardState; r: number }>()
  let reviewedToday = 0
  for (const c of s.cards.values()) {
    const w = words.get(c.word)
    if (c.lastDay === d && c.firstDay < d) reviewedToday++
    if (!w || c.setAside || !skillsOf(w, s, deck).includes(c.skill)) continue
    if (c.lastDay === d) { if (c.lastGrade === 1) owed.push(c); continue }
    if (c.dueDay > d || touched.has(w.zh)) continue
    const r = recall(c, now)
    const b = bestDue.get(w.zh)
    if (!b || r < b.r) bestDue.set(w.zh, { c, r }) // one card per word per day: the weakest skill first
  }
  // Most likely still remembered first: when not everything fits, this saves the most knowledge per minute.
  const due = [...bestDue.values()].sort((a, b) => b.r - a.r || (a.c.id < b.c.id ? -1 : 1))

  let room = Math.max(0, s.settings.reviewsPerDay - reviewedToday)
  let ms = Math.max(0, leftMs) - owed.reduce((t, c) => t + pace(s, c.skill), 0)
  const reviews: CardState[] = []
  let short = false
  for (const { c } of due) {
    const cost = pace(s, c.skill)
    if (room <= 0) break
    if (ms < cost) { short = true; continue }
    reviews.push(c); room--; ms -= cost
  }
  const deferred = due.length - reviews.length
  // Everything fits: weakest first, so that a day cut short leaves the cards that can best wait, not the same weak ones again.
  if (deferred === 0) reviews.reverse()
  // Keep time for what the estimate leaves out, or new cards push out the weakest reviews, which come last, day after day.
  // The part not needed goes to new cards at the end of the session.
  ms -= RESERVE * reviews.reduce((t, c) => t + pace(s, c.skill), 0)

  // New material only when today's reviews all fit.
  const fresh: Plan['fresh'] = []
  if (deferred === 0) {
    const planned = new Set(reviews.map((c) => form(c.word)))
    let started = stat?.newWords ?? 0
    const follow: Plan['fresh'] = [], brandNew: Plan['fresh'] = []
    for (const w of words.values()) {
      if (touched.has(w.zh) || planned.has(w.zh)) continue
      const skills = skillsOf(w, s, deck)
      const have = skills.map((k) => s.cards.get(`${k}:${w.id}`))
      if (have.some((c) => c?.setAside)) continue
      const i = have.findIndex((c) => !c)
      if (i < 0) continue
      const skill = skills[i]!
      if (!s.wordDay.has(w.id)) { brandNew.push({ word: w, skill, newWord: true }); continue }
      if (skill === 'C' && (s.cards.get(`R:${w.id}`)?.mem.stability ?? 0) < CLOZE_STABILITY) continue
      follow.push({ word: w, skill, newWord: false })
    }
    const order = (a: { word: Word }, b: { word: Word }) => a.word.vol - b.word.vol || a.word.lesson - b.word.lesson || a.word.part - b.word.part || a.word.order - b.word.order
    // Fill-in cards come last: every word should first be heard and written.
    follow.sort((a, b) => +(a.skill === 'C') - +(b.skill === 'C') || order(a, b)); brandNew.sort(order)
    // Alternate, so that new words keep pace with class while older words gain their other skills. Counted over the day,
    // because the plan is made again after every answer and only its first entry is shown.
    while (follow.length || brandNew.length) {
      const useNew = brandNew.length > 0 && started < s.settings.newPerDay && (started <= followed || follow.length === 0)
      const f = useNew ? brandNew.shift()! : follow.shift()
      if (!f) break
      if (planned.has(f.word.zh)) continue
      planned.add(f.word.zh)
      const cost = INTRO_MS + pace(s, f.skill)
      if (ms < cost) { short = true; break }
      ms -= cost
      if (useNew) started++; else followed++
      fresh.push(f)
    }
  }
  return { reviews, owed, fresh, deferred, short, leftMs }
}

/** The next thing to show. Recomputed after every answer, so it always reflects the log. */
export function pick(s: State, deck: Deck, memo: SessionMemo, now: number, tz: number): Pick {
  const words = eligible(s, deck)
  if (words.size === 0) return { kind: 'done', why: 'locked' }
  const plan = makePlan(s, deck, now, tz, memo.overtime?.day === today(s, now, tz) ? memo.overtime.ms : 0)
  const since = (id: CardId) => { const i = memo.shown.lastIndexOf(id); return i < 0 ? Infinity : memo.shown.length - 1 - i }
  const ask = (id: CardId, fresh = false): Pick => ({ kind: 'ask', card: id, word: words.get(id.slice(2))!, skill: id[0] as Skill, fresh })

  // Cards waiting for a second look: just introduced, or answered wrongly today.
  const waiting = [
    ...[...memo.introduced].filter(([id]) => !s.cards.has(id) && words.has(id.slice(2))).map(([id, t]) => ({ id, t, fresh: true })),
    ...plan.owed.map((c) => ({ id: c.id, t: c.last, fresh: false })),
  ].sort((a, b) => a.t - b.t)
  const ripe = waiting.find((w) => since(w.id) >= GAP_CARDS || (now - w.t >= GAP_MS && since(w.id) >= 1))
  if (ripe) return ask(ripe.id, ripe.fresh)

  if (plan.leftMs > 0) {
    const busy = new Set([...memo.introduced.keys()].filter((id) => !s.cards.has(id)).map((id) => words.get(id.slice(2))?.zh))
    const reviews = plan.reviews.filter((c) => !busy.has(words.get(c.word)?.zh))
    const fresh = plan.fresh.filter((f) => !busy.has(f.word.zh))
    const spacing = Math.max(1, Math.min(4, Math.round(reviews.length / Math.max(1, fresh.length))))
    if (fresh.length && waiting.length < 4 && (memo.sinceNew >= spacing || reviews.length === 0)) {
      const f = fresh[0]!
      return { kind: 'intro', card: `${f.skill}:${f.word.id}`, word: f.word, skill: f.skill, newWord: f.newWord }
    }
    if (reviews.length) {
      // Within today's set the order is free: spread the skills instead of showing them in blocks.
      const lastSkill = memo.shown[memo.shown.length - 1]?.[0]
      return ask((reviews.find((c) => c.skill !== lastSkill) ?? reviews[0]!).id)
    }
  }
  if (waiting.length) return ask(waiting[0]!.id, waiting[0]!.fresh)
  return { kind: 'done', why: plan.short ? 'time' : 'empty' }
}

export function noteShown(memo: SessionMemo, p: Pick, now: number) {
  if (p.kind === 'done') return
  memo.shown.push(p.card)
  if (p.kind === 'intro') { memo.introduced.set(p.card, now); memo.sinceNew = 0 } else memo.sinceNew++
}

/** Words for "Learn to write": first those never written, newest lesson first, as in class; then the others, longest ago first. */
export function toWrite(s: State, deck: Deck): { fresh: Word[]; again: Word[] } {
  const all = [...eligible(s, deck).values()].filter((w) => writes(w, s, deck))
  const last = (w: Word) => Math.max(s.practised.get(w.id) ?? 0, s.cards.get(`W:${w.id}`)?.last ?? 0)
  return {
    fresh: all.filter((w) => !last(w)).sort((a, b) => b.vol - a.vol || b.lesson - a.lesson || a.part - b.part || a.order - b.order),
    again: all.filter(last).sort((a, b) => last(a) - last(b)),
  }
}

export function setAside(s: State): CardState[] {
  return [...s.cards.values()].filter((c) => c.setAside)
}

/** Automatic grade for handwriting. */
export function writeGrade(r: { misses: number; hint: boolean; reveal: boolean }, hardMaxMisses: number): 1 | 2 | 3 {
  if (r.reveal || r.misses > hardMaxMisses) return 1
  return r.misses > 0 || r.hint ? 2 : 3
}
