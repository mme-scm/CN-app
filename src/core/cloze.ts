import type { State } from './state'
import type { Word } from './types'

/**
 * Four choices for a blank: the right form and three other words she has already met, same part of speech and
 * length where possible. Words sharing a character sequence with the answer or its meaning are left out,
 * because both would fit.
 */
export function choices(word: Word, form: string, words: Word[], s: State, rnd = Math.random): string[] {
  const gloss = (w: Word) => w.en.toLowerCase().split(/[;,/]/).map((x) => x.trim()).filter(Boolean)
  const mine = new Set(gloss(word))
  const pool = words.filter((w) => w.id !== word.id && s.wordDay.has(w.id) && w.zh !== form && !w.zh.includes(form) && !form.includes(w.zh) && !gloss(w).some((g) => mine.has(g)))
  const score = (w: Word) => (w.pos === word.pos ? 2 : 0) + (w.zh.length === form.length ? 1 : 0) + rnd() * 0.9
  const out: string[] = []
  for (const { w } of pool.map((w) => ({ w, k: score(w) })).sort((a, b) => b.k - a.k)) if (!out.includes(w.zh) && out.push(w.zh) === 3) break
  out.splice(Math.floor(rnd() * (out.length + 1)), 0, form)
  return out
}
