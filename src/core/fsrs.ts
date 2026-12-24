import { FSRS6Model, FSRS6_DEFAULT_WEIGHTS } from 'ts-fsrs/models/fsrs-6'
import type { Grade } from './types'

export interface Memory { stability: number; difficulty: number }

const model = FSRS6Model.create({ config: { weights: [...FSRS6_DEFAULT_WEIGHTS], enableShortTerm: true, numRelearningSteps: 0 } })

/**
 * Next memory state. `days` is the number of study days since the last review, as in the data FSRS-6 was fitted to:
 * 0 selects its same-day formula. Not real time: 23 and 25 hours later must both count as the next day.
 */
export function step(state: Memory | null, grade: Grade, days: number): Memory {
  const r = model.step({ memoryState: state, rating: grade, elapsedDays: state === null ? 0 : days })
  return { stability: r.stability, difficulty: r.difficulty }
}

/** Whole days until recall probability falls to `retention`; never below 1. */
export function interval(m: Memory, retention: number, maxDays = 365): number {
  return Math.min(maxDays, Math.max(1, Math.round(model.nextInterval(m, retention))))
}

export function retrievability(m: Memory, elapsedDays: number): number {
  return model.forgettingCurve(m, Math.max(0, elapsedDays))
}
