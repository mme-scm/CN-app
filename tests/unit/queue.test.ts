/** The daily plan, checked by simulated learners against rules restated here from docs/ARCHITECTURE.md and the brief. */
import { describe, expect, it } from 'vitest'
import { makePlan, newSession, noteShown, pick, setAside, skillsOf, toWrite, twins, writeGrade, type Deck, type SessionMemo } from '../../src/core/queue'
import type { Settings } from '../../src/core/settings'
import { recall, replay, type State } from '../../src/core/state'
import { studyDay } from '../../src/core/time'
import type { CardId, EventBody, Grade, LogEvent, Skill, Word } from '../../src/core/types'

const MIN = 60_000, H = 60 * MIN, DAY = 24 * H
/** Small seeded generator, so that a failure can be repeated. */
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }
type Rand = () => number
const int = (r: Rand, a: number, b: number) => a + Math.floor(r() * (b - a + 1))
const word = (lesson: number, order: number, o: Partial<Word> = {}): Word => ({ id: `1.${lesson}.${o.part ?? 1}.w${order}`, vol: 1, lesson, part: 1, order, group: 'main', write: false, zh: `w${lesson}.${order}`, forms: [], py: '', pos: null, en: '', ex: [], verified: true, ...o })
const course = (lessons: number, per: number, o: (i: number) => Partial<Word> = (i) => ({ write: i % 5 < 3 })) => Array.from({ length: lessons }, (_, l) => Array.from({ length: per }, (_, i) => word(l + 1, i + 1, { part: 1 + Math.floor((3 * i) / per), ...o(i) }))).flat()

/* ---------- simulated learner ---------- */
interface Sim {
  seed: number; days: number; words: Word[]; audio?: (id: string) => boolean; cloze?: (id: string) => boolean
  settings?: Partial<Settings>
  /** lessons to unlock on each day */
  unlock: (day: number) => number[]
  /** days without study */
  away?: (day: number) => boolean
  /** hours after 04:00 local, and offset from UTC in minutes */
  hour?: (day: number, r: Rand) => number; tz?: (day: number) => number
  /** chance of recall of a card (default: what the memory model predicts) */
  knows?: (s: State, id: CardId, now: number) => number
  /** how often a session is cut off after a card, as when the app is closed */
  cut?: number
  /** ms per answer and per introduction */
  time?: (r: Rand, skill: Skill, intro: boolean) => number
  onDay?: (d: DayLog, s: State) => void
}
interface DayLog { day: number; ms: number; reviews: number; newWords: number; intro: Record<Skill, number>; deferred: number; end: string }
const usual = (r: Rand, skill: Skill, intro: boolean) => (intro ? 20_000 : { R: 7000, L: 8000, W: 22_000, C: 12_000 }[skill]) * (0.6 + 0.8 * r())
const START = 20_514 // study day of 2 March 2026
const emptyStat = () => ({ ms: {} as Record<string, number>, reviews: 0, newWords: 0, firstTry: 0, firstTryOk: 0 })

/** Plays the app's own loop (pick, show, answer, log) and checks every rule at every step. */
function simulate(o: Sim): { log: LogEvent[]; days: DayLog[]; state: State } {
  const r = rng(o.seed), log: LogEvent[] = [], base: LogEvent[] = [], byCard = new Map<CardId, LogEvent[]>(), out: DayLog[] = []
  const deck: Deck = { words: o.words, hasAudio: o.audio ?? (() => true), hasCloze: o.cloze ?? (() => false) }
  const byId = new Map(o.words.map((w) => [w.id, w]))
  let n = 0, state = replay([])
  const add = (t: number, tz: number, body: EventBody) => { const e = { ...body, id: String(++n).padStart(17, '0'), t, tz } as LogEvent; log.push(e); return e }
  for (const [key, value] of Object.entries(o.settings ?? {})) base.push(add(0, 0, { k: 'set', key, value }))

  for (let i = 0; i < o.days; i++) {
    const d = START + i, tz = o.tz?.(i) ?? 480
    let now = d * DAY + 4 * H - tz * MIN + (o.hour?.(i, r) ?? 15) * H
    for (const lesson of o.unlock(i)) add(now, tz, { k: 'unlock', vol: 1, lesson, on: true })
    state = replay(log)
    const lim = state.settings
    const L: DayLog = { day: i, ms: 0, reviews: 0, newWords: 0, intro: { R: 0, L: 0, W: 0, C: 0 }, deferred: 0, end: 'away' }
    if (!o.away?.(i)) {
      let memo: SessionMemo = newSession()
      const today = new Map<string, { card: CardId; ok: boolean }>(), alike = new Map<string, string>(), started = new Set<string>()
      for (let step = 0; ; step++) {
        const rule = (ok: unknown, what: string) => { if (!ok) throw new Error(`seed ${o.seed} day ${i} step ${step}: ${what}`) }
        rule(step < 3000, 'the session does not end')
        const p = pick(state, deck, memo, now, tz)
        if (p.kind === 'done') { L.end = p.why; rule(Object.keys(p).length === 2, 'says more than why it ended'); break }
        const w = byId.get(p.word.id)!, before = today.get(w.id), old = state.cards.get(p.card)
        // What may be shown at all.
        rule(state.unlocked.has(`1.${w.lesson}`), 'locked lesson')
        rule(w.verified || lim.unverified, 'unchecked word')
        rule(p.skill !== 'W' || w.write === true, 'writing a word not marked for writing')
        rule(p.skill !== 'L' || deck.hasAudio(w.id), 'Listen without audio')
        rule(p.skill !== 'C' || (deck.hasCloze(w.id) && lim.cloze), 'Fill in without a sentence')
        rule(!old?.setAside, 'card was set aside')
        // One card per word per day; only a wrong answer brings the same card back.
        if (before) rule(p.kind === 'ask' && p.card === before.card && !before.ok, 'one card per word per day')
        else rule((alike.get(w.zh) ?? w.id) === w.id, 'two entries written alike on one day')
        alike.set(w.zh, w.id)
        if (before) { /* checked above */ } else if (p.kind === 'intro') rule(!old, 'introduced although known')
        else if (!p.fresh) rule(old!.dueDay <= d, 'not due yet')
        // The time limit may be passed only to finish what was begun.
        rule(L.ms < lim.cardMinutes * MIN || (p.kind === 'ask' && (p.fresh || before?.ok === false)), 'started something after the time limit')

        noteShown(memo, p, now)
        const ms = Math.round((o.time ?? usual)(r, p.skill, p.kind === 'intro'))
        now += ms; L.ms += ms
        if (p.kind === 'intro') {
          rule(p.newWord === !state.wordDay.has(w.id), 'new word or not')
          if (p.newWord) started.add(w.id)
          L.intro[p.skill]++
          rule(started.size <= lim.newPerDay, 'more new words than the daily limit')
        } else {
          const chance = p.fresh ? 0.85 : before ? 0.95 : o.knows ? o.knows(state, p.card, now) : recall(old!, now)
          const g: Grade = r() < chance ? (p.skill === 'W' && r() < 0.25 ? 2 : 3) : 1
          if (!p.fresh && !before) L.reviews++
          today.set(w.id, { card: p.card, ok: g > 1 })
          const own = [...(byCard.get(p.card) ?? []), add(now, tz, { k: 'review', card: p.card, g, ms })]
          byCard.set(p.card, own)
          // The state of one card depends on its own events only; the full replay below checks this shortcut.
          state.cards.set(p.card, replay([...base, ...own]).cards.get(p.card)!)
          const stat = state.days.get(d) ?? emptyStat()
          stat.reviews++; if (!state.wordDay.has(w.id)) { state.wordDay.set(w.id, d); stat.newWords++; L.newWords++ }
          if (!before && old) { stat.firstTry++; if (g > 1) stat.firstTryOk++ }
          state.days.set(d, stat); state.pace[p.skill].push(ms); if (state.pace[p.skill].length > 40) state.pace[p.skill].shift()
        }
        add(now, tz, { k: 'time', act: 'cards', ms })
        const stat = state.days.get(d) ?? emptyStat()
        stat.ms.cards = (stat.ms.cards ?? 0) + ms; state.days.set(d, stat)
        if (r() < (o.cut ?? 0)) memo = newSession()
      }
      if (i % 6 === 5 || i === o.days - 1) {
        const full = replay(log)
        expect(full.cards, `seed ${o.seed} day ${i}`).toEqual(state.cards); expect(full.days).toEqual(state.days); expect(full.wordDay).toEqual(state.wordDay); expect(full.pace).toEqual(state.pace)
      }
      L.deferred = makePlan(state, deck, now, tz).deferred
    }
    out.push(L); o.onDay?.(L, state)
  }
  return { log, days: out, state }
}
/* ---------- end of simulated learner ---------- */

const studied = (d: DayLog) => d.ms / MIN
const introduced = (d: DayLog) => d.intro.R + d.intro.L + d.intro.W + d.intro.C
/** Answer times as people have them: many short, some long; the mean is 13 % above the median. */
const uneven = (r: Rand, skill: Skill, intro: boolean) => Math.min(120_000, (intro ? 22_000 : { R: 8000, L: 9000, W: 25_000, C: 15_000 }[skill]) * Math.exp(0.5 * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())))

describe('simulated learners', () => {
  it('keeps every rule over 120 days of a normal course', { timeout: 60_000 }, () => {
    const { days, state } = simulate({ seed: 1, days: 120, words: course(16, 36), cloze: (id) => id.endsWith('5'), unlock: (d) => (d % 5 === 0 && d < 80 ? [d / 5 + 1] : []), hour: (_, r) => 13 + 4 * r(), cut: 0.01 })
    expect(Math.max(...days.map(studied))).toBeLessThan(35 + 3)
    expect(Math.max(...days.map((d) => d.newWords))).toBeLessThanOrEqual(15)
    expect(state.wordDay.size).toBeGreaterThan(400)
  })

  it('keeps every rule for 40 random learners, decks and settings', { timeout: 60_000 }, () => {
    for (let seed = 100; seed < 140; seed++) {
      const r = rng(seed), lessons = int(r, 1, 6), every = int(r, 1, 8), skip = r() * 0.5, zones = [480, 540, -480, 60, 0]
      const words = course(lessons, int(r, 1, 40), () => ({ write: ([true, false, null] as const)[int(r, 0, 2)]!, verified: r() < 0.8 }))
      const audio = new Set(words.filter(() => r() < 0.7).map((w) => w.id)), cloze = new Set(words.filter(() => r() < 0.4).map((w) => w.id)), forgets = r() * 0.6
      simulate({
        seed, days: 30, words, audio: (id) => audio.has(id), cloze: (id) => cloze.has(id), cut: r() * 0.1,
        settings: { newPerDay: int(r, 0, 30), cardMinutes: int(r, 5, 60), reviewsPerDay: int(r, 10, 150), leechLapses: int(r, 3, 8), unverified: r() < 0.3, cloze: r() < 0.8 },
        unlock: (d) => (d % every === 0 && d / every < lessons ? [d / every + 1] : []), away: () => r() < skip,
        hour: (_, q) => 1 + q() * 20, tz: (d) => (seed % 2 ? 480 : zones[Math.floor(d / 7) % 5]!), knows: () => 1 - forgets,
      })
    }
  })

  it('comes back from 14 missed days without a wall, without new material, and works the rest off', { timeout: 60_000 }, () => {
    const { days } = simulate({ seed: 5, days: 74, words: course(16, 50), unlock: (d) => (d % 5 === 0 && d < 80 ? [d / 5 + 1] : []), away: (d) => d >= 40 && d < 54 })
    const before = days.slice(30, 40), after = days.slice(54)
    expect(before.some((d) => d.newWords > 0)).toBe(true)
    expect(Math.max(...after.map(studied))).toBeLessThan(35 + 3)
    expect(Math.max(...after.map((d) => d.reviews))).toBeLessThanOrEqual(120)
    const caught = after.findIndex((d) => d.deferred === 0)
    expect(after[0]!.deferred).toBeGreaterThan(50)
    expect(caught, 'days until everything due fits into the day again').toBeLessThanOrEqual(10); expect(caught).toBeGreaterThan(2)
    for (const d of after) if (d.deferred > 10) expect(introduced(d), `day ${d.day}, ${d.deferred} left`).toBe(0)
    expect(after.slice(caught, caught + 5).some((d) => d.newWords > 0)).toBe(true)
  })

  it('no card is put off again and again when every day is full', { timeout: 60_000 }, () => {
    for (const seed of [11, 12, 13]) {
      const { days, state } = simulate({ seed, days: 60, words: course(12, 30), settings: { cardMinutes: 20 }, unlock: (d) => (d % 5 === 0 ? [d / 5 + 1] : []), time: uneven })
      const late = [...state.cards.values()].filter((c) => !c.setAside).map((c) => START + 59 - c.dueDay)
      expect(days.slice(30).filter((d) => d.end === 'time').length, 'the days are full').toBeGreaterThan(15)
      expect(Math.max(...late), `seed ${seed}: days overdue`).toBeLessThanOrEqual(5)
      // New material is added only when the reviews fit: on days with new cards hardly anything is left over.
      const over = days.filter((d) => introduced(d) > 0).map((d) => d.deferred)
      expect(over.reduce((a, b) => a + b, 0) / over.length, `seed ${seed}: reviews left on days with new cards`).toBeLessThan(2)
    }
  })

  it('respects a daily number of reviews as well as the minutes', () => {
    const { days } = simulate({ seed: 9, days: 60, words: course(4, 40), settings: { reviewsPerDay: 20, cardMinutes: 120, newPerDay: 40 }, unlock: (d) => (d < 4 ? [d + 1] : []) })
    expect(Math.max(...days.map((d) => d.reviews))).toBe(20)
  })
})

/* ---------- single cases ---------- */
const T0 = START * DAY + 4 * H - 480 * MIN + 15 * H // 19:00 in Taipei
let n = 0
const ev = (t: number, body: EventBody, tz = 480) => ({ ...body, id: String(++n).padStart(17, '0'), t, tz }) as LogEvent
const open = (...l: number[]) => l.map((lesson) => ev(T0 - DAY, { k: 'unlock', vol: 1, lesson, on: true }))
const rev = (t: number, card: CardId, g: Grade, ms = 5000) => ev(t, { k: 'review', card, g, ms })
const deckOf = (words: Word[], o: Partial<Deck> = {}): Deck => ({ words, hasAudio: () => true, hasCloze: () => false, ...o })
const ask = (e: LogEvent[], d: Deck, now: number, memo = newSession(), tz = 480) => pick(replay(e), d, memo, now, tz)

describe('which cards a word has', () => {
  const s = replay([])
  it('Write only when the book marks the word for writing, Listen only with audio, Fill in only with a sentence', () => {
    const d = deckOf([], { hasCloze: () => true })
    expect(skillsOf(word(1, 1, { write: true }), s, d)).toEqual(['R', 'L', 'W', 'C'])
    expect(skillsOf(word(1, 1, { write: false }), s, d)).toEqual(['R', 'L', 'C'])
    expect(skillsOf(word(1, 1, { write: null }), s, d)).toEqual(['R', 'L', 'C'])
    expect(skillsOf(word(1, 1, { write: true }), s, deckOf([], { hasAudio: () => false }))).toEqual(['R', 'W'])
    expect(skillsOf(word(1, 1), replay([ev(T0, { k: 'set', key: 'cloze', value: false })]), d)).toEqual(['R', 'L'])
  })
  it('unchecked words stay hidden until the setting is turned on, and hide again with their cards', () => {
    const d = deckOf([word(1, 1, { verified: false })])
    expect(ask(open(1), d, T0)).toEqual({ kind: 'done', why: 'locked' })
    const on = [...open(1), ev(T0, { k: 'set', key: 'unverified', value: true })]
    expect(ask(on, d, T0)).toMatchObject({ kind: 'intro', skill: 'R', newWord: true })
    const seen = [...on, rev(T0, `R:${d.words[0]!.id}`, 3), ev(T0 + DAY, { k: 'set', key: 'unverified', value: false })]
    expect(ask(seen, d, T0 + 9 * DAY).kind).toBe('done')
  })
  it('a lesson that is locked again disappears, and comes back with its history', () => {
    const d = deckOf([word(1, 1), word(2, 1)]), a = d.words[0]!.id
    const e = [...open(1, 2), rev(T0, `R:${a}`, 3), ev(T0 + DAY, { k: 'unlock', vol: 1, lesson: 1, on: false })]
    expect(ask(e, d, T0 + 9 * DAY)).toMatchObject({ kind: 'intro', word: { lesson: 2 } })
    expect(ask([...e, ev(T0 + 2 * DAY, { k: 'unlock', vol: 1, lesson: 1, on: true })], d, T0 + 9 * DAY)).toMatchObject({ kind: 'ask', card: `R:${a}` })
  })
  it('Fill in waits until the word reads well', () => {
    const d = deckOf([word(1, 1)], { hasAudio: () => false, hasCloze: () => true }), a = `R:${d.words[0]!.id}` as CardId
    const e = [...open(1), rev(T0, a, 3)]
    expect(ask(e, d, T0 + DAY).kind).toBe('done')
    e.push(rev(T0 + 2 * DAY, a, 3), rev(T0 + 13 * DAY, a, 3)) // stability is now far beyond 10 days
    expect(ask(e, d, T0 + 14 * DAY)).toMatchObject({ kind: 'intro', skill: 'C', newWord: false })
  })
})

describe('order within a session', () => {
  it('shows a new card, then asks it after a few others, and again after a wrong answer', () => {
    const d = deckOf(course(1, 8)), e = open(1), memo = newSession(), seen: string[] = []
    let now = T0, wrong = false
    const first = `R:${d.words[0]!.id}`
    for (let i = 0; i < 60; i++) {
      const p = pick(replay(e), d, memo, now, 480)
      if (p.kind === 'done') break
      seen.push(`${p.kind}:${p.card}`); noteShown(memo, p, now); now += 5000
      if (p.kind === 'ask') { const miss: boolean = p.card === first && !wrong; wrong ||= miss; e.push(rev(now, p.card, miss ? 1 : 3)) }
    }
    expect(seen[0]).toBe(`intro:${first}`)
    const j = seen.indexOf(`ask:${first}`), k = seen.lastIndexOf(`ask:${first}`)
    expect(j, 'not right after its introduction').toBeGreaterThanOrEqual(3)
    expect(k, 'a wrong answer brings it back, not at once').toBeGreaterThan(j + 1)
    expect(seen.filter((x) => x.startsWith('intro'))).toHaveLength(8)
    expect([...replay(e).cards.values()].map((c) => c.lastGrade)).toEqual(Array(8).fill(3))
  })

  it('after a restart, a card answered wrongly today is still owed; one only introduced starts over', () => {
    const d = deckOf(course(1, 1)), a = `R:${d.words[0]!.id}` as CardId
    expect(ask([...open(1), rev(T0, a, 1)], d, T0 + MIN)).toMatchObject({ kind: 'ask', card: a, fresh: false })
    expect(ask(open(1), d, T0 + MIN)).toMatchObject({ kind: 'intro', card: a })
  })

  it('a session left open for days still asks what was learned in it', () => {
    const d = deckOf(course(1, 1), { hasAudio: () => false }), a = `R:${d.words[0]!.id}` as CardId, memo = newSession(), e = open(1)
    noteShown(memo, pick(replay(e), d, memo, T0, 480), T0)
    noteShown(memo, pick(replay(e), d, memo, T0 + 30_000, 480), T0 + 30_000)
    e.push(rev(T0 + 40_000, a, 3)) // stability 2.3 days: due on the second day after
    expect(pick(replay(e), d, memo, T0 + 2 * DAY, 480)).toMatchObject({ kind: 'ask', card: a, fresh: false })
  })

  it('asks the weaker skill when two cards of one word are due', () => {
    const d = deckOf([word(1, 1)]), id = d.words[0]!.id
    const e = [...open(1), rev(T0, `R:${id}`, 4), rev(T0 + DAY, `L:${id}`, 1), rev(T0 + DAY + MIN, `L:${id}`, 3)]
    expect(ask(e, d, T0 + 20 * DAY)).toMatchObject({ kind: 'ask', card: `L:${id}` })
    expect(ask([...e, rev(T0 + 20 * DAY, `L:${id}`, 3)], d, T0 + 20 * DAY + MIN).kind).toBe('done')
  })
})

describe('words the book lists more than once', () => {
  const first = word(1, 1, { zh: '好', write: true, pos: 'Vs' }), again = word(2, 1, { zh: '好', write: true, pos: 'Adv' }), other = word(2, 2, { zh: '門', write: true })
  const d = deckOf([first, again, other], { hasAudio: () => false })
  const both = [ev(T0, { k: 'unlock', vol: 1, lesson: 1, on: true }), ev(T0 + 1, { k: 'unlock', vol: 1, lesson: 2, on: true })]
  it('come up one at a time: one entry a day', () => {
    const s = replay(both), p = makePlan(s, d, T0 + H, 0)
    expect(p.fresh.map((f) => f.word.id)).toEqual([first.id, other.id])
    const t = replay([...both, ev(T0 + 2, { k: 'review', card: `R:${first.id}`, g: 3, ms: 5000 })])
    expect(makePlan(t, d, T0 + H, 0).fresh.map((f) => f.word.id)).toEqual([other.id])
    expect(makePlan(t, d, T0 + DAY, 0).fresh.map((f) => f.word.id)).toContain(again.id)
  })
  it('keep every rule in simulation', { timeout: 60_000 }, () => {
    const words = course(6, 40, (i) => ({ write: i % 5 < 3, zh: `w${i % 17}` }))
    simulate({ seed: 5, days: 40, words, unlock: (i) => (i % 5 === 0 && i < 30 ? [i / 5 + 1] : []) })
  })
  it('are written once: by the entry with a Write card, or else the first one that is unlocked', () => {
    const s = replay(both)
    expect(skillsOf(first, s, d)).toContain('W'); expect(skillsOf(again, s, d)).not.toContain('W')
    const second = replay([both[1]!])
    expect(skillsOf(again, second, d)).toContain('W')
    const begun = replay([...both, ev(T0 + 2, { k: 'review', card: `W:${again.id}`, g: 3, ms: 5000 })])
    expect(skillsOf(again, begun, d)).toContain('W'); expect(skillsOf(first, begun, d)).not.toContain('W')
  })
  it('are not shown with a Write card in a locked lesson when another entry has it', () => {
    const s = replay([both[0]!])
    expect(skillsOf(first, s, d)).toContain('W'); expect(skillsOf(again, s, d)).not.toContain('W')
  })
  it('are told apart only when the other one can be asked too', () => {
    expect(twins(first, replay(both), d).map((w) => w.id)).toEqual([again.id]); expect(twins(first, replay([both[0]!]), d)).toEqual([]); expect(twins(other, replay(both), d)).toEqual([])
  })
})

describe('new words and the other skills of older ones', () => {
  it('take turns also on a day full of reviews', () => {
    const old = Array.from({ length: 30 }, (_, i) => word(1, i + 1)), due = Array.from({ length: 90 }, (_, i) => word(1, 100 + i)), fresh = Array.from({ length: 30 }, (_, i) => word(2, i + 1))
    const d = deckOf([...old, ...due, ...fresh]), log = [ev(T0 - 60 * DAY, { k: 'unlock', vol: 1, lesson: 1, on: true }), ev(T0 - 60 * DAY, { k: 'unlock', vol: 1, lesson: 2, on: true }), ev(T0 - 60 * DAY, { k: 'set', key: 'cardMinutes', value: 90 })]
    for (const w of old) log.push(ev(T0 - DAY, { k: 'review', card: `R:${w.id}`, g: 3, ms: 5000 }))
    for (const w of due) for (const k of ['R', 'L'] as const) log.push(ev(T0 - 30 * DAY, { k: 'review', card: `${k}:${w.id}`, g: 3, ms: 5000 }))
    const memo = newSession(), shown: string[] = []
    let now = T0 + H
    for (let i = 0; i < 400; i++) {
      const p = pick(replay(log), d, memo, now, 0)
      if (p.kind === 'done') break
      noteShown(memo, p, now); now += 6000
      if (p.kind === 'intro') shown.push(p.newWord ? 'new' : 'older'); else log.push(ev(now, { k: 'review', card: p.card, g: 3, ms: 6000 }))
      if (shown.length === 16) break
    }
    expect(shown.length).toBe(16)
    for (let i = 2; i <= 16; i += 2) expect(Math.abs(shown.slice(0, i).filter((x) => x === 'new').length - i / 2)).toBeLessThanOrEqual(1)
  })
})

describe('Fill-in cards', () => {
  it('of an old lesson wait until the words of the current one can be heard and written', () => {
    const old = word(1, 1), now = word(5, 1, { write: true }), d = deckOf([old, now], { hasCloze: () => true }), log = [ev(T0 - 90 * DAY, { k: 'unlock', vol: 1, lesson: 1, on: true }), ev(T0 - 90 * DAY, { k: 'unlock', vol: 1, lesson: 5, on: true })]
    for (const ago of [60, 50, 30]) for (const k of ['R', 'L'] as const) log.push(ev(T0 - ago * DAY, { k: 'review', card: `${k}:${old.id}`, g: 3, ms: 5000 }))
    log.push(ev(T0 - DAY, { k: 'review', card: `R:${now.id}`, g: 3, ms: 5000 }))
    expect(makePlan(replay(log), d, T0, 480).fresh.map((f) => f.skill)).toEqual(['L', 'C'])
  })
})

describe('words for Learn to write', () => {
  it('starts with the newest lesson and what was never written, then what was written longest ago', () => {
    const a = word(1, 1, { write: true }), b = word(1, 2, { write: true }), c = word(2, 1, { write: true }), n = word(2, 2), d = deckOf([a, b, c, n])
    const log = [ev(T0, { k: 'unlock', vol: 1, lesson: 1, on: true }), ev(T0, { k: 'unlock', vol: 1, lesson: 2, on: true })]
    const ids = (x: Word[]) => x.map((w) => w.id)
    expect(ids(toWrite(replay(log), d).fresh)).toEqual(ids([c, a, b]))
    const t = toWrite(replay([...log, ev(T0 + 5, { k: 'drill', act: 'learn', item: c.id, ok: true }), ev(T0 + 9, { k: 'review', card: `W:${a.id}`, g: 3, ms: 1 })]), d)
    expect(ids(t.fresh)).toEqual([b.id]); expect(ids(t.again)).toEqual(ids([c, a]))
  })
})

describe('limits', () => {
  const words = course(1, 30, () => ({})), d = deckOf(words, { hasAudio: () => false })
  const spent = (ms: number, act: 'cards' | 'shadow' = 'cards') => ev(T0, { k: 'time', act, ms })
  const full = (min: number) => [...open(1), ev(T0 - DAY, { k: 'set', key: 'cardMinutes', value: min }), ...words.map((w) => rev(T0 - 9 * DAY, `R:${w.id}`, 3))]

  it('says that time is up when time is the reason, even with a few seconds left', () => {
    const e = [...full(5), spent(5 * MIN - 2000)] // no answer fits into 2 s
    expect(makePlan(replay(e), d, T0, 480).reviews).toEqual([])
    expect(ask(e, d, T0)).toEqual({ kind: 'done', why: 'time' })
    expect(ask([...full(5), spent(6 * MIN)], d, T0)).toEqual({ kind: 'done', why: 'time' })
  })
  it('says the same when only new material is left and does not fit', () => {
    const e = [...open(1), spent(35 * MIN - 2000)]
    expect(ask(e, d, T0)).toEqual({ kind: 'done', why: 'time' })
  })
  it('says that the day is done when nothing is left', () => {
    const e = [...open(1), ...words.map((w) => rev(T0, `R:${w.id}`, 3))]
    expect(ask(e, d, T0 + H)).toEqual({ kind: 'done', why: 'empty' })
    expect(ask([...e, spent(35 * MIN - 2000)], d, T0 + H)).toEqual({ kind: 'done', why: 'empty' })
    expect(ask([...e, spent(36 * MIN)], d, T0 + H), 'more minutes would not help').toEqual({ kind: 'done', why: 'empty' })
  })
  it('goes on when she chooses to, and only by the time she chose', () => {
    const e = [...full(5), spent(5 * MIN)], memo = newSession(); memo.overtime = { day: studyDay(T0, 480, 4), ms: 10 * MIN }
    expect(pick(replay(e), d, memo, T0, 480).kind).toBe('ask')
    expect(pick(replay([...e, spent(10 * MIN)]), d, memo, T0, 480)).toEqual({ kind: 'done', why: 'time' })
    memo.overtime.day-- // chosen yesterday, with the session left open overnight
    expect(pick(replay(e), d, memo, T0, 480)).toEqual({ kind: 'done', why: 'time' })
  })
  it('time spent on other activities does not use up the flashcard minutes', () => {
    expect(makePlan(replay([...full(5), spent(H, 'shadow')]), d, T0, 480).leftMs).toBe(5 * MIN)
  })
  it('introduces no new word when the daily number is 0, but goes on with the other skills', () => {
    const two = deckOf([word(1, 1), word(1, 2)]), e = [...open(1), ev(T0, { k: 'set', key: 'newPerDay', value: 0 }), rev(T0, `R:${two.words[0]!.id}`, 3)]
    expect(ask(e, two, T0 + DAY)).toMatchObject({ kind: 'intro', skill: 'L', newWord: false })
  })
})

describe('cards set aside', () => {
  it('leave the queue after the chosen number of lapses, return when she brings them back, and may be set aside again', () => {
    const d = deckOf([word(1, 1, { write: true })], { hasAudio: () => false }), W = `W:${d.words[0]!.id}` as CardId, R = `R:${d.words[0]!.id}` as CardId
    const e = [...open(1), ev(T0, { k: 'set', key: 'leechLapses', value: 3 }), rev(T0 - DAY, R, 4), rev(T0, W, 3)]
    for (let i = 1; i <= 3; i++) e.push(rev(T0 + i * DAY, W, 1), ...(i < 3 ? [rev(T0 + i * DAY + MIN, W, 3)] : []))
    expect(setAside(replay(e)).map((c) => c.id)).toEqual([W])
    expect(ask(e, d, T0 + 3 * DAY + MIN).kind, 'not even as a repeat today').toBe('done')
    expect(ask(e, d, T0 + 30 * DAY)).toMatchObject({ card: R })
    e.push(ev(T0 + 5 * DAY, { k: 'leech', word: d.words[0]!.id, card: W, back: true }))
    expect(ask(e, d, T0 + 5 * DAY)).toMatchObject({ kind: 'ask', card: W }); expect(setAside(replay(e))).toEqual([])
    for (let i = 6; i <= 8; i++) e.push(rev(T0 + i * DAY, W, 1), rev(T0 + i * DAY + MIN, W, 3))
    expect(setAside(replay(e))).toHaveLength(1)
  })
})

describe('travel and clocks', () => {
  it('does not ask a card twice in one day because the day got longer', () => {
    const d = deckOf([word(1, 1)], { hasAudio: () => false }), a = `R:${d.words[0]!.id}` as CardId, la = Date.parse('2026-03-02T19:00:00-08:00')
    const e = [...open(1), rev(Date.parse('2026-03-02T19:00:00+08:00'), a, 1), rev(Date.parse('2026-03-02T19:01:00+08:00'), a, 3)]
    expect(studyDay(la, -480, 4)).toBe(START)
    expect(ask(e, d, la, newSession(), -480).kind).toBe('done')
    expect(ask(e, d, la + DAY, newSession(), -480)).toMatchObject({ kind: 'ask', card: a })
  })
  it('gives a plan when the clock was set back below the last answer', () => {
    const d = deckOf(course(1, 3)), e = [...open(1), rev(T0, `R:${d.words[0]!.id}`, 3)], p = makePlan(replay(e), d, T0 - 3 * DAY, 480)
    expect(p.reviews).toEqual([]); expect(p.fresh.length).toBeGreaterThan(0)
  })
})

describe('grade for handwriting', () => {
  it('clean is Good, up to the limit or a hint is Hard, more misses or a reveal is Again', () => {
    const g = (misses: number, hint = false, reveal = false, max = 2) => writeGrade({ misses, hint, reveal }, max)
    expect([g(0), g(1), g(2), g(3), g(0, true), g(0, false, true), g(3, false, false, 3), g(2, true, true)]).toEqual([3, 2, 2, 1, 2, 1, 2, 1])
  })
})
