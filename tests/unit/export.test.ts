/**
 * Column meanings from the AnkiDroid wiki ("Database structure", table revlog) and rslib/src/revlog/mod.rs in ankitects/anki, read 24 Dec 2026:
 * id epoch ms, unique · cid · usn (-1 = not synced) · ease 1-4 · ivl/lastIvl days, negative = seconds ·
 * factor: with FSRS, difficulty scaled to 100-1100 · time ms, at most 60000 · type 0 learn, 1 review, 2 relearn.
 */
import { describe, expect, it } from 'vitest'
import { ankiRevlog } from '../../src/core/export'
import { replay } from '../../src/core/state'
import type { CardId, Grade, LogEvent } from '../../src/core/types'

const D = 86_400_000, T0 = Date.parse('2026-03-02T19:00:00+08:00')
let n = 0
const rev = (t: number, card: CardId, g: Grade, ms = 5000): LogEvent => ({ k: 'review', card, g, ms, id: `e${String(++n).padStart(16, '0')}`, t, tz: 480 })
function parse(csv: string) {
  const [head, ...lines] = csv.trimEnd().split('\n')
  return lines.map((l) => Object.fromEntries(l.split(',').map((v, i) => [head!.split(',')[i], v])))
}
const rows = (e: LogEvent[]) => parse(ankiRevlog(e).revlog).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Number(v)])))

describe('Anki review log', () => {
  it('writes one row per answer with the documented columns', () => {
    const e = [rev(T0, 'R:a', 1), rev(T0 + 60_000, 'R:a', 3), rev(T0 + D, 'R:a', 1, 90_000), rev(T0 + D + 60_000, 'R:a', 3), rev(T0 + 2 * D, 'R:a', 3, 1234.6)]
    const { revlog } = ankiRevlog([...e, { k: 'time', act: 'cards', ms: 1, id: 'z', t: T0, tz: 480 }])
    expect(revlog.split('\n')[0]).toBe('id,cid,usn,ease,ivl,lastIvl,factor,time,type')
    const r = rows(e)
    expect(r.map((x) => x['id'])).toEqual(e.map((x) => x.t))
    expect(r.map((x) => x['ease'])).toEqual([1, 3, 1, 3, 3])
    expect(r.map((x) => x['time'])).toEqual([5000, 5000, 60_000, 5000, 1235])
    // Learning until the first day is over, then review, relearning after a lapse.
    expect(r.map((x) => x['type'])).toEqual([0, 0, 1, 2, 1])
    expect(r.every((x) => x['usn'] === -1)).toBe(true)
  })

  it('gives intervals in days, or negative seconds while a card is still being repeated, and chains them', () => {
    const r = rows([rev(T0, 'R:a', 1), rev(T0 + 60_000, 'R:a', 3), rev(T0 + D, 'R:a', 3), rev(T0 + D, 'L:a', 3)])
    expect(r[0]!['ivl']).toBeLessThan(0); expect(r[1]!['ivl']).toBe(1); expect(r[2]!['ivl']).toBeGreaterThanOrEqual(1)
    expect(r.map((x) => x['lastIvl'])).toEqual([0, r[0]!['ivl'], r[1]!['ivl'], 0])
    for (const x of r) { expect(x['factor']).toBeGreaterThanOrEqual(100); expect(x['factor']).toBeLessThanOrEqual(1100); for (const v of Object.values(x)) expect(Number.isInteger(v)).toBe(true) }
  })

  it('agrees with the schedule the app itself uses', () => {
    const e = Array.from({ length: 60 }, (_, i) => rev(T0 + Math.floor(i * 1.7) * D + (i % 5) * 7_000_000, `R:${i % 4}`, ([3, 3, 1, 3, 2, 3, 4] as Grade[])[i % 7]!))
    const last = new Map<number, number>(), { cards } = ankiRevlog(e), byCid = new Map(parse(cards).map((c) => [Number(c['cid']), `${c['skill']}:${c['word']!.replaceAll('"', '')}` as CardId]))
    for (const x of rows(e)) last.set(x['cid']!, x['ivl']!)
    const s = replay(e)
    for (const [cid, ivl] of last) { const c = s.cards.get(byCid.get(cid)!)!; expect(ivl < 0 ? c.lastDay : c.lastDay + ivl).toBe(c.dueDay) }
  })

  it('keeps ids unique when two answers share a millisecond or the clock went back', () => {
    const r = rows([rev(T0, 'R:a', 3), rev(T0, 'R:b', 3), rev(T0 - 5000, 'R:c', 3), rev(T0 + 10, 'R:d', 3)]).map((x) => x['id']!)
    expect(new Set(r).size).toBe(4); expect([...r].sort((a, b) => a - b)).toEqual(r)
  })

  it('maps each card once and quotes the word', () => {
    const { cards } = ankiRevlog([rev(T0, 'R:1.01.1.犀牛,"x"', 3), rev(T0 + D, 'R:1.01.1.犀牛,"x"', 3), rev(T0 + D, 'W:1.01.1.犀牛', 3)])
    expect(cards).toBe('cid,skill,word\n1700000000000,R,"1.01.1.犀牛,""x"""\n1700000000001,W,"1.01.1.犀牛"\n')
  })
  it('leaves out a damaged answer instead of failing', () => {
    const e = [rev(T0, 'R:a', 3), { k: 'review', g: 3, ms: 1, id: 'x', t: T0 + 1, tz: 480 } as unknown as LogEvent, rev(T0 + D, 'R:a', 3)]
    expect(rows(e)).toHaveLength(2)
  })
  it('is well formed when nothing has been studied', () => { expect(ankiRevlog([])).toEqual({ revlog: 'id,cid,usn,ease,ivl,lastIvl,factor,time,type\n', cards: 'cid,skill,word\n' }) })
})
