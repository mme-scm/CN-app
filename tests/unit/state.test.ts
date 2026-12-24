import { describe, expect, it } from 'vitest'
import { interval, step } from '../../src/core/fsrs'
import { applySetting, DEFAULTS, SETTING_SPECS, type Settings } from '../../src/core/settings'
import { nextDayStart, pace, recall, replay, today } from '../../src/core/state'
import type { CardId, EventBody, Grade, LogEvent } from '../../src/core/types'

const H = 3_600_000, D = 24 * H
/** 19:00 in Taipei on 2 March 2026. */
const T0 = Date.parse('2026-03-02T19:00:00+08:00')
const day = (iso: string) => Date.parse(iso + 'T00:00:00Z') / D
let n = 0
const ev = (t: number, body: EventBody, tz = 480): LogEvent => ({ ...body, id: `e${String(++n).padStart(16, '0')}`, t, tz })
const rev = (t: number, card: CardId, g: Grade, tz = 480, ms = 5000) => ev(t, { k: 'review', card, g, ms }, tz)

describe('replay of reviews', () => {
  it('schedules by study day and counts reviews, new words and first answers', () => {
    const s = replay([rev(T0, 'R:a', 1), rev(T0 + 60_000, 'R:a', 3), rev(T0 + 120_000, 'R:b', 3), rev(T0 + D, 'R:a', 3), rev(T0 + D, 'L:b', 3)])
    const d0 = day('2026-03-02')
    expect(s.wordDay).toEqual(new Map([['a', d0], ['b', d0]]))
    expect(s.days.get(d0)).toEqual({ ms: {}, reviews: 3, newWords: 2, firstTry: 0, firstTryOk: 0 })
    expect(s.days.get(d0 + 1)).toEqual({ ms: {}, reviews: 2, newWords: 0, firstTry: 1, firstTryOk: 1 })
    expect(s.cards.get('R:b')).toMatchObject({ firstDay: d0, lastDay: d0, dueDay: d0 + 2, reps: 1, lapses: 0, setAside: false }) // stability 2.3 -> 2 days
  })

  it('counts a review on the next study day as one day, whether 14 or 25 hours have passed', () => {
    // FSRS-6 works with whole days between reviews (awesome-fsrs wiki: "designed to work with integer interval lengths").
    const evening = Date.parse('2026-03-02T21:00:00+08:00'), first = step(step(null, 1, 0), 3, 0)
    expect(interval(first, 0.9)).toBe(1) // so the card is due the next day
    for (const hours of [11, 14, 23, 24, 25, 28]) {
      const s = replay([rev(evening, 'R:a', 1), rev(evening + 60_000, 'R:a', 3), rev(evening + 60_000 + hours * H, 'R:a', 3)])
      expect(s.cards.get('R:a')!.mem, `${hours} hours later`).toEqual(step(first, 3, 1))
    }
    // 40 hours that reach the day after next are two days, 40 hours that do not are one.
    const morning = Date.parse('2026-03-02T05:00:00+08:00')
    const two = (t0: number) => replay([rev(t0, 'R:a', 3), rev(t0 + 40 * H, 'R:a', 3)]).cards.get('R:a')!.mem
    expect(two(evening)).toEqual(step(step(null, 3, 0), 3, 2))
    expect(two(morning)).toEqual(step(step(null, 3, 0), 3, 1))
  })

  it('treats a repeat after midnight but before 04:00 as the same day', () => {
    const late = Date.parse('2026-03-02T23:50:00+08:00')
    const s = replay([rev(late, 'R:a', 1), rev(late + H, 'R:a', 3)])
    expect(s.cards.get('R:a')!.mem).toEqual(step(step(null, 1, 0), 3, 0))
    expect([...s.days.keys()]).toEqual([day('2026-03-02')])
  })

  it('counts a lapse only for the first answer of a later day', () => {
    const e = [rev(T0, 'R:a', 1), rev(T0 + 1000, 'R:a', 1), rev(T0 + 2000, 'R:a', 3)]
    expect(replay(e).cards.get('R:a')!.lapses).toBe(0)
    e.push(rev(T0 + D, 'R:a', 1), rev(T0 + D + 1000, 'R:a', 1), rev(T0 + D + 2000, 'R:a', 3), rev(T0 + 3 * D, 'R:a', 3), rev(T0 + 9 * D, 'R:a', 1))
    expect(replay(e).cards.get('R:a')!.lapses).toBe(2)
  })

  it('sets a card aside after the chosen number of lapses, and only that card, until she brings it back', () => {
    for (const limit of [3, 7]) {
      const e = [ev(T0, { k: 'set', key: 'leechLapses', value: limit }), rev(T0, 'W:a', 3), rev(T0, 'R:a', 3)]
      for (let i = 1; i <= limit; i++) {
        e.push(rev(T0 + i * D, 'W:a', 1), rev(T0 + i * D + 60_000, 'W:a', 3))
        expect(replay(e).cards.get('W:a')!.setAside, `after ${i} of ${limit}`).toBe(i === limit)
      }
      expect(replay(e).cards.get('R:a')!.setAside).toBe(false)
      const back = T0 + (limit + 4) * D
      e.push(ev(back, { k: 'leech', word: 'a', card: 'W:a', back: true }))
      expect(replay(e).cards.get('W:a')).toMatchObject({ setAside: false, lapses: 0, dueDay: day('2026-03-02') + limit + 4 })
      e.push(rev(back + 1000, 'W:a', 3), rev(back + 2 * D, 'W:a', 1))
      expect(replay(e).cards.get('W:a')).toMatchObject({ setAside: false, lapses: 1 })
    }
  })

  it('stays finite when the clock runs backwards, forwards by years, or stands still', () => {
    const jumps = [0, -3 * D, 0, 400 * D, 1000, -400 * D, 0, 0, -1]
    let t = T0
    const e = jumps.map((j, i) => rev((t += j), 'R:a', ((i % 4) + 1) as Grade))
    const c = replay(e).cards.get('R:a')!
    for (const v of [c.mem.stability, c.mem.difficulty, c.dueDay, c.lapses]) expect(Number.isFinite(v)).toBe(true)
    expect(c.reps).toBe(jumps.length); expect(c.mem.stability).toBeGreaterThan(0)
  })

  it('does not let an event it cannot understand stop the app', () => {
    const good = [rev(T0, 'R:a', 3), ev(T0 + 1, { k: 'time', act: 'cards', ms: 4000 }), rev(T0 + D, 'R:b', 3)]
    const odd = [
      { k: 'review', card: 'X:a', g: 3, ms: 1 }, { k: 'review', card: 'R:a', g: 7, ms: 1 }, { k: 'review', card: 'R:a', g: 0, ms: 1 }, { k: 'review', g: 3, ms: 1 },
      { k: 'review', card: 'R:a', ms: 5 }, { k: 'from-a-later-version', x: 1 }, { k: 'time', act: 'cards' }, { k: 'set', key: 'newPerDay' },
    ].map((b, i) => ({ ...b, id: `x${i}`, t: T0 + 500, tz: 480 }) as unknown as LogEvent)
    const strip = (e: LogEvent[]) => { const s = replay(e); return { cards: s.cards, days: s.days, wordDay: s.wordDay, pace: s.pace, settings: s.settings } }
    expect(strip([good[0]!, ...odd, ...good.slice(1)])).toEqual(strip(good))
  })

  it('has the same result every time and does not change its input', () => {
    const e = [rev(T0, 'R:a', 3), ev(T0, { k: 'unlock', vol: 1, lesson: 1, on: true }), rev(T0 + 5 * D, 'R:a', 1), ev(T0, { k: 'zhuyin', item: 'x', ok: true }), ev(T0, { k: 'tone', clip: 'c', want: '2-4', got: '2-3' })]
    const before = JSON.stringify(e)
    expect(replay(e)).toEqual(replay(e)); expect(JSON.stringify(e)).toBe(before)
    expect(replay(e).tones.get('2-4')).toEqual({ n: 1, ok: 0 }); expect(replay(e).zhuyin.get('x')).toEqual({ n: 1, ok: 1 })
  })
})

describe('days and time zones', () => {
  it('flying to another time zone neither loses nor doubles a day', () => {
    // Studies in Taipei on 2 March at 19:00, flies east, studies on 2 March at 19:00 in Los Angeles (16 h later), then on 3 March.
    const la = Date.parse('2026-03-02T19:00:00-08:00')
    const s = replay([rev(T0, 'R:a', 3), rev(la, 'R:b', 3, -480), rev(la + D, 'R:c', 3, -480)])
    expect([...s.days.keys()]).toEqual([day('2026-03-02'), day('2026-03-03')])
    expect(s.days.get(day('2026-03-02'))!.newWords).toBe(2)
    expect(today(s, la, -480)).toBe(day('2026-03-02'))
  })

  it('knows when the next day starts', () => {
    const s = replay([])
    expect(nextDayStart(s, T0, 480)).toBe(Date.parse('2026-03-03T04:00:00+08:00'))
    expect(nextDayStart(s, Date.parse('2026-03-03T03:00:00+08:00'), 480)).toBe(Date.parse('2026-03-03T04:00:00+08:00'))
  })

  it('moving the start of the day regroups the whole history', () => {
    const e = [rev(Date.parse('2026-03-03T01:00:00+08:00'), 'R:a', 3)]
    expect([...replay(e).days.keys()]).toEqual([day('2026-03-02')])
    e.push(ev(T0 + 9 * D, { k: 'set', key: 'dayStartHour', value: 0 }))
    expect([...replay(e).days.keys()]).toEqual([day('2026-03-03')])
  })
})

describe('settings', () => {
  it('have a described range for every number, and defaults inside it', () => {
    for (const [k, v] of Object.entries(DEFAULTS)) {
      const spec = SETTING_SPECS.find((s) => s.key === k)
      if (!spec) throw new Error(`${k} is not described`)
      if (spec.type === 'number') { expect(v).toBeGreaterThanOrEqual(spec.min); expect(v).toBeLessThanOrEqual(spec.max) } else expect(typeof v).toBe('boolean')
    }
  })

  it('clamp numbers and ignore everything else that does not fit', () => {
    const set = (k: string, v: unknown): Settings => applySetting(DEFAULTS, k, v)
    expect(set('newPerDay', -5).newPerDay).toBe(0); expect(set('newPerDay', 1e9).newPerDay).toBe(60)
    expect(set('retention', 1).retention).toBe(0.97); expect(set('retention', 0).retention).toBe(0.75)
    expect(set('cardMinutes', 0).cardMinutes).toBe(5); expect(set('leechLapses', 1).leechLapses).toBe(3)
    for (const [k, v] of [['newPerDay', '20'], ['newPerDay', NaN], ['newPerDay', Infinity], ['newPerDay', null], ['newPerDay', undefined], ['cloze', 1], ['cloze', 'false'], ['nonsense', 1], ['__proto__', {}], ['__proto__', null], ['toString', 1]] as [string, unknown][]) {
      const s = set(k, v)
      expect(s, `${k} = ${String(v)}`).toEqual(DEFAULTS); expect(Object.keys(s)).toEqual(Object.keys(DEFAULTS))
    }
  })

  it('the last change wins, and a changed target reschedules the past', () => {
    const e = [rev(T0, 'R:a', 3), rev(T0 + 2 * D, 'R:a', 3)]
    const due = replay(e).cards.get('R:a')!.dueDay
    e.push(ev(T0 + 3 * D, { k: 'set', key: 'retention', value: 0.8 }), ev(T0 + 3 * D, { k: 'set', key: 'retention', value: 0.95 }))
    expect(replay(e).settings.retention).toBe(0.95); expect(replay(e).cards.get('R:a')!.dueDay).toBeLessThan(due)
  })
})

describe('estimates', () => {
  it('pace starts from a prior, follows recent answers, and one very long pause does not move it', () => {
    expect(pace(replay([]), 'W')).toBe(25_000)
    const e = Array.from({ length: 30 }, (_, i) => rev(T0 + i, `W:${i}`, 3, 480, i === 7 ? 9 * H : 12_000))
    expect(pace(replay(e), 'W')).toBe(12_000); expect(pace(replay(e), 'R')).toBe(8_000)
  })
  it('recall falls with time and is 1 at the moment of the review', () => {
    const c = replay([rev(T0, 'R:a', 3)]).cards.get('R:a')!
    expect(recall(c, T0)).toBe(1); expect(recall(c, T0 - H)).toBe(1); expect(recall(c, T0 + 2.3065 * D)).toBeCloseTo(0.9, 4); expect(recall(c, T0 + 30 * D)).toBeLessThan(recall(c, T0 + 10 * D))
  })
})
