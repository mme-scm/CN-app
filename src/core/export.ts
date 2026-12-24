import { interval, step, type Memory } from './fsrs'
import { replay, usable } from './state'
import { studyDay } from './time'
import type { LogEvent } from './types'

/**
 * Anki revlog rows: id (ms, unique), cid, usn, ease (button 1-4), ivl, lastIvl (days; negative = seconds),
 * factor (FSRS difficulty scaled to 100-1100), time (ms, capped at 60 s like Anki),
 * type (0 learn: every answer of the first day, 1 review, 2 relearn).
 * `card` and `cid` come with a mapping file, since Anki card ids do not exist outside a collection.
 */
export function ankiRevlog(events: LogEvent[]): { revlog: string; cards: string } {
  const { settings } = replay(events)
  const seen = new Map<string, { cid: number; mem: Memory; ivl: number; first: number; day: number }>()
  const rows = ['id,cid,usn,ease,ivl,lastIvl,factor,time,type']
  const cards = ['cid,skill,word']
  let lastId = 0
  for (const e of events) {
    if (e.k !== 'review' || !usable(e)) continue
    const day = studyDay(e.t, e.tz, settings.dayStartHour)
    const o = seen.get(e.card)
    const cid = o?.cid ?? 1_700_000_000_000 + seen.size
    if (!o) cards.push(`${cid},${e.card[0]},"${e.card.slice(2).replaceAll('"', '""')}"`)
    const mem = step(o?.mem ?? null, e.g, o ? Math.max(0, day - o.day) : 0)
    const ivl = e.g === 1 ? -600 : interval(mem, settings.retention)
    const id = Math.max(e.t, lastId + 1); lastId = id
    const type = !o || o.first === day ? 0 : o.day === day ? 2 : 1
    rows.push([id, cid, -1, e.g, ivl, o?.ivl ?? 0, Math.round(100 + ((mem.difficulty - 1) / 9) * 1000), Math.min(60_000, Math.round(e.ms)), type].join(','))
    seen.set(e.card, { cid, mem, ivl, first: o?.first ?? day, day })
  }
  return { revlog: rows.join('\n') + '\n', cards: cards.join('\n') + '\n' }
}
