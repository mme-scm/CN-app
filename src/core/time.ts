export const DAY = 86_400_000

/** Offset in minutes such that local = utc + offset. */
export const tzOffset = (t = Date.now()) => 0 - new Date(t).getTimezoneOffset()

/** Study-day number: local days since 1970, with the day starting at `startHour`. */
export function studyDay(t: number, tz: number, startHour: number): number {
  return Math.floor((t + tz * 60_000 - startHour * 3_600_000) / DAY)
}

/** Epoch ms when study day `day` starts, for an observer at offset `tz`. */
export function dayStart(day: number, tz: number, startHour: number): number {
  return day * DAY + startHour * 3_600_000 - tz * 60_000
}

export function dayLabel(day: number): string {
  return new Date(day * DAY).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export function minutes(ms: number): string {
  const m = ms / 60_000
  return m < 1 ? (ms > 0 ? '<1' : '0') : String(Math.round(m))
}
