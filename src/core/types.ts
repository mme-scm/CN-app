/** Content types mirror the JSON written by the private pipeline. The app itself ships no content. */

/** One display token: [character(s), pinyin, zhuyin], or plain punctuation. */
export type Tok = [string, string, string] | string

/** `write`: this variant is printed as a word to write. Some rows mix both kinds; the first form is the one asked for. */
export interface WordForm { zh: string; toks: Tok[]; write?: boolean }

export interface Word {
  /** Stable id, e.g. "1.01.1.<word>" (volume.lesson.part.word). Used in the review log: never renumbered. */
  id: string
  vol: number
  lesson: number
  part: number
  order: number
  group: string
  /** true: the book prints it as a word to write; false: recognition only; null: marking unknown. */
  write: boolean | null
  zh: string
  forms: WordForm[]
  py: string
  pos: string | null
  en: string
  /** false: only its own examples make a Fill-in card, because other sentences of the lesson use it in another sense */
  cloze?: false
  /** ids of example sentences printed under this word */
  ex: string[]
  /** false when the item comes from a page missing from the scan and is not checked against the book */
  verified: boolean
}

export interface Sentence {
  id: string
  zh: string
  toks: Tok[]
  py: string
  /** true when the book prints no Pinyin for this sentence and it was generated */
  pyGen: boolean
  en: string | null
  spk: string | null
  spkPy?: string | null
  hint?: string | null
}

export interface TextUnit {
  id: string
  kind: 'dialogue' | 'reading'
  part: number
  track: string | null
  title: { zh: string; en: string; toks: Tok[] } | null
  scene: { zh: string; en: string } | null
  /** sentence ids, grouped into turns/paragraphs */
  turns: { spk: string | null; sents: string[]; en: string | null }[]
}

export interface GrammarExample { n: number | null; sents: string[] }
export interface GrammarSection { num: string | null; title: string | null; expl: string | null; tables: string[][][]; examples: GrammarExample[] }
export interface GrammarPoint { id: string; part: number; num: string; title: string; expl: string | null; sections: GrammarSection[] }

export interface Lesson {
  vol: number
  lesson: number
  title: { zh: string; en: string; toks: Tok[] }
  complete: boolean
  words: Word[]
  sentences: Sentence[]
  texts: TextUnit[]
  grammar: GrammarPoint[]
}

export interface CharData { strokes: string[]; medians: [number, number][][] }
export type StrokePack = Record<string, CharData>

export interface ClipInfo { o: number; n: number; ms: number; src: string }
export interface AudioIndex { lesson: number; mime: string; clips: Record<string, ClipInfo> }

/** Sets of look-alike characters, chosen by the pipeline, not printed in the book. */
export interface LookalikeSet { chars: string[]; lesson: number; source?: 'agent' }

export interface ManifestFile { path: string; sha256: string; bytes: number }
export interface ManifestLesson { vol: number; lesson: number; title: string; titleEn: string; complete: boolean; words: number; data: ManifestFile; strokes: ManifestFile; audioIndex: ManifestFile | null; audio: ManifestFile | null }
export interface Manifest { schema: 1; version: string; lessons: ManifestLesson[]; lookalikes: ManifestFile | null }

/** Skills with their own memory state. */
export type Skill = 'R' | 'L' | 'W' | 'C'
/** `${skill}:${wordId}` */
export type CardId = `${Skill}:${string}`
export type Grade = 1 | 2 | 3 | 4

export type Activity = 'cards' | 'dialogue' | 'shadow' | 'tones' | 'zhuyin' | 'dictation' | 'lookalike' | 'learn'

/** Everything that changes state is an immutable event. State is always a replay of the log. */
export type EventBody =
  | { k: 'review'; card: CardId; g: Grade; ms: number; miss?: number; hint?: boolean; reveal?: boolean }
  | { k: 'unlock'; vol: number; lesson: number; on: boolean }
  | { k: 'set'; key: string; value: unknown }
  | { k: 'time'; act: Activity; ms: number; n?: number }
  | { k: 'tone'; clip: string; want: string; got: string }
  | { k: 'zhuyin'; item: string; ok: boolean }
  | { k: 'drill'; act: 'dictation' | 'lookalike' | 'learn'; item: string; ok: boolean; got?: string }
  | { k: 'leech'; word: string; card: CardId; back: true }

/** `id` sorts by time and is unique across devices. `t` is epoch ms, `tz` the UTC offset in minutes at that moment. */
export type LogEvent = EventBody & { id: string; t: number; tz: number }
