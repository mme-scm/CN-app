import { afterEach, describe, expect, it } from 'vitest'
import { DAY, dayLabel, dayStart, minutes, studyDay, tzOffset } from '../../src/core/time'

const at = (iso: string) => Date.parse(iso)
/** Days since 1970 of a calendar date, counted by Date.UTC alone. */
const cal = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d) / 86_400_000

describe('study day', () => {
  it('starts at 04:00 local time, not at midnight', () => {
    const tz = 480 // Taipei
    expect(studyDay(at('2026-03-10T03:59:59.999+08:00'), tz, 4)).toBe(cal(2026, 3, 9))
    expect(studyDay(at('2026-03-10T04:00:00+08:00'), tz, 4)).toBe(cal(2026, 3, 10))
    expect(studyDay(at('2026-03-10T23:59:59+08:00'), tz, 4)).toBe(cal(2026, 3, 10))
    expect(studyDay(at('2026-03-11T00:30:00+08:00'), tz, 4)).toBe(cal(2026, 3, 10))
  })

  it('works west of Greenwich, with half-hour offsets, and with a midnight start', () => {
    expect(studyDay(at('2026-01-01T03:30:00-08:00'), -480, 4)).toBe(cal(2025, 12, 31))
    expect(studyDay(at('2026-01-01T04:30:00-08:00'), -480, 4)).toBe(cal(2026, 1, 1))
    expect(studyDay(at('2026-06-01T04:00:00+05:45'), 345, 4)).toBe(cal(2026, 6, 1))
    expect(studyDay(at('2026-06-01T00:00:00+05:45'), 345, 0)).toBe(cal(2026, 6, 1))
  })

  it('keeps consecutive evenings on consecutive days across both changes of the clocks', () => {
    // Berlin, 2026: summer time from 29 March to 25 October.
    const evening: [string, number][] = [['2026-03-28T21:00:00+01:00', 60], ['2026-03-29T21:00:00+02:00', 120], ['2026-10-24T21:00:00+02:00', 120], ['2026-10-25T21:00:00+01:00', 60]]
    const [a, b, c, d] = evening.map(([t, tz]) => studyDay(at(t), tz, 4)) as [number, number, number, number]
    expect(b - a).toBe(1); expect(d - c).toBe(1)
    // 02:30 happens twice on 25 October; both belong to the evening before.
    expect(studyDay(at('2026-10-25T02:30:00+02:00'), 120, 4)).toBe(c)
    expect(studyDay(at('2026-10-25T02:30:00+01:00'), 60, 4)).toBe(c)
  })

  it('dayStart is the first moment of its day', () => {
    for (const tz of [-600, -480, 0, 345, 480, 840]) for (const h of [0, 4, 8]) for (const day of [0, 20_000, 20_531]) {
      const t = dayStart(day, tz, h)
      expect(studyDay(t, tz, h)).toBe(day)
      expect(studyDay(t - 1, tz, h)).toBe(day - 1)
      expect(studyDay(t + DAY - 1, tz, h)).toBe(day)
    }
  })
})

describe('offset of the device', () => {
  const before = process.env['TZ']
  afterEach(() => { if (before === undefined) delete process.env['TZ']; else process.env['TZ'] = before })
  it('is minutes east of Greenwich, follows summer time, and is a plain 0 in London in winter', () => {
    const at = (zone: string, iso: string) => { process.env['TZ'] = zone; return tzOffset(Date.parse(iso)) }
    expect(at('Asia/Taipei', '2026-03-02T00:00:00Z')).toBe(480)
    expect(at('America/Los_Angeles', '2026-01-02T00:00:00Z')).toBe(-480); expect(at('America/Los_Angeles', '2026-07-02T00:00:00Z')).toBe(-420)
    expect(at('Europe/London', '2026-01-02T00:00:00Z')).toBe(0) // not -0, which JSON turns into 0
  })
})

describe('labels', () => {
  it('names the calendar day whatever the time zone of the device', () => { expect(dayLabel(cal(2026, 12, 24))).toMatch(/^Thu,? 24 Dec$/) })
  it('rounds minutes and does not hide a short visit', () => {
    expect(minutes(0)).toBe('0'); expect(minutes(1)).toBe('<1'); expect(minutes(59_999)).toBe('<1')
    expect(minutes(60_000)).toBe('1'); expect(minutes(89_000)).toBe('1'); expect(minutes(91_000)).toBe('2'); expect(minutes(35 * 60_000)).toBe('35')
  })
})
