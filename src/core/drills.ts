import { comparePinyin, markTone, splitTone, SYLLABLES, zhuyinTone, type Tone } from './phonetics'
import { ZHUYIN_SYMBOLS, type ZhuyinGroup } from '../data/zhuyin'
import type { Lesson, LogEvent, LookalikeSet, Tok, Word, WordForm } from './types'

/** Pure selection logic of the drills. Every random choice takes `rand`, so that tests can seed it. */
export type Rand = () => number
export interface Tally { n: number; ok: number }
export type Tallies = ReadonlyMap<string, Tally>

/** Small seedable generator (mulberry32). */
export function seeded(seed: number): Rand {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Keeps well-known items in rotation. */
const FLOOR = 0.1
/** How much an item needs practice: smoothed error rate (Beta(1, 1) prior, so 0.5 while nothing is known) plus a floor. */
export const need = (t?: Tally) => FLOOR + ((t?.n ?? 0) - (t?.ok ?? 0) + 1) / ((t?.n ?? 0) + 2)

export function pickWeighted<T>(items: readonly T[], weight: (x: T) => number, rand: Rand): T {
  const w = items.map(weight)
  let r = rand() * w.reduce((a, b) => a + b, 0)
  for (let i = 0; i < items.length; i++) if ((r -= w[i]!) < 0) return items[i]!
  return items[items.length - 1]!
}
/** Weighted, without replacement. */
export function sample<T>(items: readonly T[], k: number, weight: (x: T) => number, rand: Rand): T[] {
  const left = [...items], out: T[] = []
  while (out.length < k && left.length) { const x = pickWeighted(left, weight, rand); left.splice(left.indexOf(x), 1); out.push(x) }
  return out
}
export const shuffle = <T>(items: readonly T[], rand: Rand) => sample(items, items.length, () => 1, rand)

/** Results of one drill so far, per item. */
export function drillTally(events: readonly LogEvent[], act: 'dictation' | 'lookalike'): Map<string, Tally> {
  const m = new Map<string, Tally>()
  for (const e of events) if (e.k === 'drill' && e.act === act) { const t = m.get(e.item) ?? { n: 0, ok: 0 }; m.set(e.item, { n: t.n + 1, ok: t.ok + (e.ok ? 1 : 0) }) }
  return m
}

export interface Syl { ch: string; py: string; zy: string }
/**
 * The syllables of a text as they are heard. A suffixed 兒 (Pinyin "r") is part of the syllable before it, and a token
 * with one Pinyin word but several Zhuyin syllables, such as a number, counts as that many.
 */
export function syllables(toks: readonly Tok[]): Syl[] {
  const out: Syl[] = []
  for (const t of toks) {
    if (typeof t === 'string' || !t[1].trim()) continue
    const zy = t[2].trim().split(/\s+/), last = out[out.length - 1]
    let py = t[1].trim().split(/\s+/)
    if (py[0] === 'r' && py.length === 1 && last) { out[out.length - 1] = { ch: last.ch + t[0], py: last.py + 'r', zy: last.zy + t[2].trim() }; continue }
    if (py.length === 1 && zy.length > 1) { const read = zy.map(zhuyinToPinyin); if (read.every((p) => p !== null)) py = read }
    if (py.length === 1) out.push({ ch: t[0], py: py[0]!, zy: t[2].trim() })
    else py.forEach((p, i) => out.push({ ch: i ? '' : t[0], py: p, zy: zy[i] ?? '' }))
  }
  return out
}

/* ---------- tone pairs ---------- */
/** `pattern` as written, e.g. "2-3"; 5 is the neutral tone. */
export interface ToneItem { id: string; zh: string; pattern: string }

/** A form with a slot or Latin letters is a pattern, not a word one can hear. */
const spoken = (toks: readonly Tok[]) => !toks.some((t) => typeof t === 'string' && /[^\s\p{P}]|…/u.test(t))

/** Tone pattern of a two-syllable word; null when it is anything else, or when its printed variants differ. */
export function tonePattern(w: Word): string | null {
  const all = new Set(w.forms.map((f) => {
    if (!spoken(f.toks)) return ''
    const s = syllables(f.toks)
    return s.length === 2 ? s.map((x) => splitTone(x.py)[1]).join('-') : ''
  }))
  const [p] = all
  return all.size === 1 && p && /^[1-4]-[1-5]$/.test(p) ? p : null
}
export function toneItems(words: Iterable<Word>, hasAudio: (id: string) => boolean): ToneItem[] {
  return [...words].flatMap((w) => { const pattern = hasAudio(w.id) ? tonePattern(w) : null; return pattern ? [{ id: w.id, zh: w.zh, pattern }] : [] })
}

/** What the ear gets: before another 3rd tone, a 3rd tone is pronounced like a 2nd. */
export const heard = (pattern: string) => (pattern === '3-3' ? '2-3' : pattern)
/** 3-3 and 2-3 cannot be told apart by ear, so either answer is right for both. */
export const samePattern = (a: string, b: string) => heard(a) === heard(b)

/**
 * Next word. First the tone pair: weighted towards pairs with little data or low accuracy, and away from pairs that
 * already came up in this session, so that every pair in the material stays in rotation. Then a word not yet asked;
 * once all have been asked, one of those asked least often and longest ago.
 */
export function nextTone(items: readonly ToneItem[], tally: Tallies, asked: readonly ToneItem[], rand: Rand): ToneItem {
  const times = new Map<string, number>()
  for (const a of asked) times.set(a.zh, (times.get(a.zh) ?? 0) + 1)
  const least = Math.min(...items.map((i) => times.get(i.zh) ?? 0))
  let pool = items.filter((i) => (times.get(i.zh) ?? 0) === least)
  if (least > 0 && pool.length > 1) {
    const last = (i: ToneItem) => asked.findLastIndex((a) => a.zh === i.zh)
    pool = pool.sort((a, b) => last(a) - last(b)).slice(0, Math.ceil(pool.length / 2))
  }
  const pairs = [...new Set(pool.map((i) => i.pattern))]
  const inSession = (p: string) => asked.filter((a) => a.pattern === p).length
  const pair = pickWeighted(pairs, (p) => need(tally.get(p)) / (1 + inSession(p)), rand)
  return pickWeighted(pool.filter((i) => i.pattern === pair), () => 1, rand)
}

/** Another word that has the pattern she chose, to hear the difference. */
export function contrastWord(items: readonly ToneItem[], got: string, not: ToneItem, rand: Rand): ToneItem | null {
  if (samePattern(got, not.pattern)) return null
  const others = items.filter((i) => i.zh !== not.zh)
  const same = others.filter((i) => i.pattern === got)
  const pool = same.length ? same : others.filter((i) => samePattern(i.pattern, got))
  return pool.length ? pickWeighted(pool, () => 1, rand) : null
}

/* ---------- Zhuyin ---------- */
/** Pinyin value of each symbol, all different. */
export const Z_PINYIN: Readonly<Record<string, string>> = Object.fromEntries(ZHUYIN_SYMBOLS.map((x) => [x.z, x.pinyin]))

/** Symbols mixed up by sound (first) or by shape. ㄜ and ㄝ are never offered together: both are "e" in Pinyin. */
const CONFUSABLE: Record<string, string> = {
  ㄅ: 'ㄆㄋㄎㄉ', ㄆ: 'ㄅㄡㄈㄨ', ㄇ: 'ㄈㄋㄩㄏ', ㄈ: 'ㄇㄏㄆㄩ', ㄉ: 'ㄊㄌㄅㄎ', ㄊ: 'ㄉㄘㄙㄎ', ㄋ: 'ㄌㄖㄎㄅㄣ', ㄌ: 'ㄋㄖㄉㄎ', ㄍ: 'ㄎㄑㄏㄐ', ㄎ: 'ㄍㄋㄌㄘㄏ', ㄏ: 'ㄈㄎㄍㄒ',
  ㄐ: 'ㄑㄓㄗㄒ', ㄑ: 'ㄐㄒㄔㄘㄍ', ㄒ: 'ㄕㄙㄑㄐ', ㄓ: 'ㄗㄔㄐㄕ', ㄔ: 'ㄘㄓㄑㄕ', ㄕ: 'ㄙㄒㄖㄗ', ㄖ: 'ㄌㄋㄕㄓ', ㄗ: 'ㄓㄘㄐㄕ', ㄘ: 'ㄔㄗㄎㄊㄑ', ㄙ: 'ㄕㄒㄗㄊㄥ',
  ㄧ: 'ㄩㄨㄟㄝ', ㄨ: 'ㄩㄡㄛㄧ', ㄩ: 'ㄧㄨㄇㄡ', ㄚ: 'ㄝㄜㄛㄩ', ㄛ: 'ㄜㄡㄨㄠ', ㄜ: 'ㄛㄦㄚㄟ', ㄝ: 'ㄚㄟㄧㄩ', ㄞ: 'ㄟㄢㄠㄤ', ㄟ: 'ㄞㄝㄡㄧ', ㄠ: 'ㄡㄙㄞㄚ', ㄡ: 'ㄠㄨㄛㄆ',
  ㄢ: 'ㄤㄣㄞㄦ', ㄣ: 'ㄥㄢㄋㄦ', ㄤ: 'ㄢㄥㄞㄦ', ㄥ: 'ㄣㄤㄙㄦ', ㄦ: 'ㄜㄤㄢㄥ',
}
export const confusable = (z: string) => [...(CONFUSABLE[z] ?? '')]
/** Symbols that sound alike when read aloud, the closest first. Shapes play no part here. */
const SOUNDS_LIKE: Record<string, string> = {
  ㄅ: 'ㄆㄉㄈㄇ', ㄆ: 'ㄅㄊㄈㄇ', ㄇ: 'ㄈㄋㄅㄆ', ㄈ: 'ㄏㄇㄆㄅ', ㄉ: 'ㄊㄍㄌㄅ', ㄊ: 'ㄉㄎㄆㄘ', ㄋ: 'ㄌㄖㄇㄉ', ㄌ: 'ㄖㄋㄉㄜ', ㄍ: 'ㄎㄉㄏㄜ', ㄎ: 'ㄍㄊㄏㄜ', ㄏ: 'ㄈㄎㄍㄜ',
  ㄐ: 'ㄑㄒㄓㄗ', ㄑ: 'ㄐㄒㄔㄘ', ㄒ: 'ㄕㄑㄙㄐ', ㄓ: 'ㄗㄔㄐㄖ', ㄔ: 'ㄘㄓㄑㄕ', ㄕ: 'ㄙㄒㄔㄖ', ㄖ: 'ㄌㄓㄕㄋ', ㄗ: 'ㄓㄘㄐㄙ', ㄘ: 'ㄔㄗㄑㄙ', ㄙ: 'ㄕㄘㄒㄗ',
  ㄧ: 'ㄩㄟㄝㄐ', ㄨ: 'ㄛㄡㄩㄈ', ㄩ: 'ㄧㄨㄟㄑ', ㄚ: 'ㄤㄢㄠㄞ', ㄛ: 'ㄡㄨㄜㄠ', ㄜ: 'ㄦㄛㄥㄡ', ㄝ: 'ㄟㄞㄧㄚ', ㄞ: 'ㄟㄢㄝㄚ', ㄟ: 'ㄝㄞㄧㄣ', ㄠ: 'ㄡㄤㄚㄛ', ㄡ: 'ㄛㄠㄨㄥ',
  ㄢ: 'ㄤㄣㄞㄚ', ㄣ: 'ㄥㄢㄟㄦ', ㄤ: 'ㄢㄥㄠㄚ', ㄥ: 'ㄣㄤㄡㄦ', ㄦ: 'ㄜㄥㄣㄚ',
}
export const soundsLike = (z: string) => [...(SOUNDS_LIKE[z] ?? '')]

/** Syllables of standard Mandarin (Ministry of Education dictionaries), so that no impossible one is ever offered. */
const REAL = new Set(('a ai an ang ao ba bai ban bang bao bei ben beng bi bian biao bie bin bing bo bu ca cai can cang cao ce cen ceng cha chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo ' +
  'da dai dan dang dao de dei deng di dian diao die ding diu dong dou du duan dui dun duo e ei en er fa fan fang fei fen feng fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he hei hen heng hong hou hu hua huai huan huang hui hun huo ' +
  'ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke ken keng kong kou ku kua kuai kuan kuang kui kun kuo la lai lan lang lao le lei leng li lia lian liang liao lie lin ling liu lo long lou lu luan lun luo lü lüe ' +
  'ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei nen neng ni nian niang niao nie nin ning niu nong nou nu nuan nuo nü nüe o ou pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu ' +
  'qi qia qian qiang qiao qie qin qing qiong qiu qu quan que qun ran rang rao re ren reng ri rong rou ru ruan rui run ruo sa sai san sang sao se sen seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su suan sui sun suo ' +
  'ta tai tan tang tao te teng ti tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen weng wo wu xi xia xian xiang xiao xie xin xing xiong xiu xu xuan xue xun ya yai yan yang yao ye yi yin ying yo yong you yu yuan yue yun ' +
  'za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun zuo').split(' '))
const FROM_ZHUYIN = new Map([...SYLLABLES].filter(([p]) => REAL.has(p)).map(([p, z]) => [z, p]))
export const isSyllable = (pinyin: string) => REAL.has(pinyin)

export const TONE_MARK: Record<Tone, string> = { 1: 'ˉ', 2: 'ˊ', 3: 'ˇ', 4: 'ˋ', 5: '˙' }
const MARK_TONE: Record<string, Tone> = { 'ˉ': 1, 'ˊ': 2, 'ˇ': 3, 'ˋ': 4, '˙': 5 }
/** "ㄒㄩㄝˊ" -> ["ㄒㄩㄝ", 2] */
export const splitZhuyin = (z: string): [string, Tone] => [z.replace(/[ˉˊˇˋ˙\s]/g, ''), zhuyinTone(z)]
export const joinZhuyin = (base: string, tone: Tone) => (tone === 5 ? '˙' + base : tone === 1 ? base : base + TONE_MARK[tone])
export function zhuyinToPinyin(z: string): string | null {
  const [b, t] = splitZhuyin(z), p = FROM_ZHUYIN.get(b)
  return p ? markTone(p, t) : null
}

/** What a logged answer was about: a syllable comes with its Pinyin, since some look like a single symbol (ㄔ). */
export function zhuyinItem(key: string): { z: string; pinyin?: string } | { tone: Tone } {
  if (key.startsWith('tone:')) return { tone: MARK_TONE[key.slice(5)] ?? 1 }
  if (!key.startsWith('syl:')) return { z: key }
  const z = key.slice(4), pinyin = zhuyinToPinyin(z)
  return pinyin ? { z, pinyin } : { z }
}

/** Distinct syllables of the words, each with one word it occurs in. Syllables with a suffixed ㄦ are left out. */
export function zhuyinSyllables(words: Iterable<Word>): Map<string, { word: Word; at: number }> {
  const m = new Map<string, { word: Word; at: number }>()
  for (const w of words) syllables(w.forms[0]?.toks ?? []).forEach((s, at) => { if (!m.has(s.zy) && zhuyinToPinyin(s.zy) === s.py.toLowerCase().normalize('NFC')) m.set(s.zy, { word: w, at }) })
  return m
}

/** Three other symbols: the closest one always, symbols she has met before the rest. */
export function symbolDistractors(z: string, met: ReadonlySet<string>, rand: Rand, k = 3, near = confusable(z)): string[] {
  const [first, ...rest] = near
  return first ? [first, ...sample(rest, k - 1, (x) => (met.has(x) ? 5 : 1), rand)] : []
}

/** Other existing syllables that differ in one symbol she could mix up, or only in tone. Never homophones of `z`. */
export function syllableDistractors(z: string, rand: Rand, k = 3): string[] {
  const [b, t] = splitZhuyin(z), sym = [...b]
  const near = sym.flatMap((s, i) => confusable(s).map((c, rank) => ({ base: sym.with(i, c).join(''), w: 1 / (1 + rank) }))).filter((x) => FROM_ZHUYIN.has(x.base) && x.base !== b)
  const other = shuffle(([1, 2, 3, 4, 5] as Tone[]).filter((x) => x !== t && (x !== 5 || t === 5)), rand).map((x) => joinZhuyin(b, x))
  const out = sample([...new Map(near.map((x) => [x.base, x])).values()], k - 1, (x) => x.w, rand).map((x) => joinZhuyin(x.base, t))
  return shuffle([...out, ...other.slice(0, k - out.length)], rand)
}

/** Ways to write one syllable with its tone, exactly one of them right: wrong mark, no mark, mark in the wrong place. */
export function markOptions(z: string, rand: Rand): string[] {
  const [b, t] = splitZhuyin(z), m = TONE_MARK[t]
  const others = shuffle(([2, 3, 4] as Tone[]).filter((x) => x !== t), rand).map((x) => joinZhuyin(b, x))
  const wrong = t === 5 ? [b + '˙', b, others[0]!] : t === 1 ? [b + 'ˉ', '˙' + b, others[0]!] : [m + b, b, others[0]!]
  return shuffle([z, ...wrong], rand)
}

export type ZKind = 'read' | 'find' | 'hear' | 'syllable' | 'build' | 'tone' | 'mark'
/** `item` is the key under which the answer is logged; `z` what the question is about. */
export interface ZQuestion { kind: ZKind; item: string; z: string; options: string[] }
export type ZMode = 'mixed' | 'symbols' | 'hear' | 'syllables' | 'build' | 'tones'

/** Syllables whose symbols, and tone mark, she has all met. */
export function readable(sylls: Iterable<string>, met: ReadonlySet<string>): string[] {
  return [...sylls].filter((z) => { const [b, t] = splitZhuyin(z); return [...b].every((s) => met.has(s)) && (t === 1 || met.has('tone:' + TONE_MARK[t])) })
}
export const metItems = (tally: Tallies) => new Set([...tally].filter(([k, t]) => t.n > 0 && !k.startsWith('syl:')).map(([k]) => k))

const TONE_BASES = ['ㄇㄚ', 'ㄅㄨ', 'ㄊㄨ', 'ㄓ', 'ㄒㄧ', 'ㄍㄜ', 'ㄅㄧㄢ', 'ㄒㄩㄝ']
function question(kind: ZKind, item: string, met: ReadonlySet<string>, sylls: readonly string[], rand: Rand): ZQuestion {
  if (kind === 'read' || kind === 'find') return { kind, item, z: item, options: shuffle([item, ...symbolDistractors(item, met, rand)], rand) }
  if (kind === 'hear') return { kind, item, z: item, options: shuffle([item, ...symbolDistractors(item, met, rand, 3, soundsLike(item))], rand) }
  if (kind === 'syllable' || kind === 'build') { const z = item.slice(4); return { kind, item, z, options: kind === 'build' ? [] : shuffle([z, ...syllableDistractors(z, rand)], rand) } }
  const t = MARK_TONE[item.slice(5)]!
  const own = readable(sylls, met).filter((z) => splitZhuyin(z)[1] === t)
  const z = pickWeighted(own.length ? own : TONE_BASES.map((b) => joinZhuyin(b, t)), () => 1, rand)
  return { kind, item, z, options: kind === 'mark' ? markOptions(z, rand) : [] }
}

/** First practice of a new group: every item in both directions, then a few older ones. */
export function learnQuestions(group: ZhuyinGroup, tally: Tallies, sylls: readonly string[], rand: Rand): ZQuestion[] {
  const met = new Set([...metItems(tally), ...group.items])
  const kinds: [ZKind, ZKind] = group.items[0]!.startsWith('tone:') ? ['tone', 'mark'] : ['read', 'find']
  const old = sample([...metItems(tally)].filter((i) => !group.items.includes(i) && !i.startsWith('tone:')), 4, (i) => need(tally.get(i)), rand)
  const q = (k: ZKind, i: string) => question(k, i, met, sylls, rand)
  return [...shuffle(group.items, rand).map((i) => q(kinds[0], i)), ...shuffle([...group.items.map((i) => q(kinds[1], i)), ...old.map((i) => q(rand() < 0.5 ? 'read' : 'find', i))], rand)]
}

const silent = () => false
/** Which practice makes sense with what she has met so far. `hasSound`: is there a recording of this symbol? */
export function zhuyinReady(tally: Tallies, sylls: readonly string[], hasSound: (z: string) => boolean = silent): Record<ZMode, boolean> {
  const met = metItems(tally), symbols = [...met].filter((i) => !i.startsWith('tone:')).length, read = readable(sylls, met).length
  return { mixed: symbols >= 4, symbols: symbols >= 4, hear: [...met].filter(hasSound).length >= 4, syllables: read >= 4, build: read >= 4, tones: met.size > symbols }
}

/** A practice round over everything she has met, weighted by accuracy; no item twice unless there are too few. */
export function zhuyinQuestions(mode: ZMode, tally: Tallies, sylls: readonly string[], size: number, rand: Rand, hasSound: (z: string) => boolean = silent): ZQuestion[] {
  const met = metItems(tally), ready = zhuyinReady(tally, sylls)
  const symbols = [...met].filter((i) => !i.startsWith('tone:') && (mode !== 'hear' || hasSound(i))), tones = [...met].filter((i) => i.startsWith('tone:'))
  const syl = readable(sylls, met).map((z) => 'syl:' + z)
  // A syllable is as hard as its weakest symbol.
  const sylNeed = (i: string) => need(tally.get(i)) * Math.max(...[...splitZhuyin(i.slice(4))[0]].map((s) => need(tally.get(s))))
  const want = { symbols: 0, syl: 0, tones: 0 }
  size = Math.min(size, 2 * (mode === 'mixed' ? met.size + syl.length : mode === 'symbols' || mode === 'hear' ? symbols.length : mode === 'tones' ? tones.length : syl.length))
  if (mode === 'mixed') {
    want.tones = ready.tones ? Math.round(size / 6) : 0
    want.syl = ready.syllables ? Math.min(syl.length, Math.round((size - want.tones) * 0.55)) : 0
    want.symbols = size - want.tones - want.syl
  } else want[mode === 'symbols' || mode === 'hear' ? 'symbols' : mode === 'tones' ? 'tones' : 'syl'] = size
  const draw = (items: string[], k: number, w: (i: string) => number): string[] => {
    const out: string[] = []
    while (out.length < k && items.length) out.push(...sample(items, k - out.length, w, rand))
    return out
  }
  // Alternate between two kinds; an item that comes up twice gets the other kind the second time.
  const used = new Map<string, ZKind>()
  const kindOf = (a: ZKind, b: ZKind) => (item: string, i: number): ZKind => { const k = used.has(item) ? (used.get(item) === a ? b : a) : i % 2 ? a : b; used.set(item, k); return k }
  const w = (i: string) => need(tally.get(i))
  const make = (items: string[], kind: (i: string, n: number) => ZKind) => items.map((i, n) => question(kind(i, n), i, met, sylls, rand))
  const sylKind = mode === 'syllables' ? () => 'syllable' as const : mode === 'build' ? () => 'build' as const : kindOf('build', 'syllable')
  const all = shuffle([
    ...make(draw(symbols, want.symbols, w), mode === 'hear' ? () => 'hear' : kindOf('find', 'read')),
    ...make(draw(syl, want.syl, sylNeed), sylKind),
    ...make(draw(tones, want.tones, w), kindOf('mark', 'tone')),
  ], rand)
  return spread(all, (a, b) => a.item === b.item)
}
/** Move neighbours that clash apart where possible. */
function spread<T>(a: T[], clash: (x: T, y: T) => boolean): T[] {
  for (let i = 1; i < a.length; i++) if (clash(a[i - 1]!, a[i]!)) {
    const j = a.findIndex((x, k) => k > i && !clash(a[i - 1]!, x))
    if (j > 0) [a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

/** Add one key to what has been typed: a new tone mark replaces the old one. */
export function typeZhuyin(cur: string, key: string): string {
  const [b, t] = splitZhuyin(cur)
  if (key in MARK_TONE) { const k = MARK_TONE[key]!; return b ? joinZhuyin(b, k === t ? 1 : k) : cur }
  return b.length >= 4 ? cur : joinZhuyin(b + key, t)
}
export function eraseZhuyin(cur: string): string {
  const [b, t] = splitZhuyin(cur)
  return t !== 1 ? b : b.slice(0, -1)
}

/* ---------- dictation ---------- */
export interface DictationItem { id: string; kind: 'word' | 'sentence'; lesson: string; toks: Tok[]; en: string | null }
const MAX_SYLLABLES = 18

/**
 * Words and sentences she may hear: from unlocked lessons, with a recording, each text once. Words with several
 * readings are left out, whether as printed variants or as "a/b": the recording may say all of them.
 */
export function dictationItems(lessons: readonly Lesson[], words: ReadonlyMap<string, Word>, unlocked: ReadonlySet<string>, hasAudio: (id: string) => boolean): DictationItem[] {
  const out = new Map<string, DictationItem>()
  const add = (x: DictationItem) => { const s = syllables(x.toks), k = s.map((y) => y.ch).join(''); if (s.length && s.length <= MAX_SYLLABLES && spoken(x.toks) && hasAudio(x.id) && !out.has(k)) out.set(k, x) }
  for (const l of lessons) {
    const lesson = `${l.vol}.${l.lesson}`
    if (!unlocked.has(lesson)) continue
    for (const w of l.words) if (words.has(w.id) && !w.py.includes('/') && new Set(w.forms.map((f) => syllables(f.toks).map((s) => s.py).join(' '))).size === 1) add({ id: w.id, kind: 'word', lesson, toks: w.forms[0]!.toks, en: w.en })
    for (const s of l.sentences) add({ id: s.id, kind: 'sentence', lesson, toks: s.toks, en: s.en })
  }
  return [...out.values()]
}

/** `sandhi`: right, but in another tone than the one written. */
export interface SylCheck { ch: string; want: string; typed: string; result: 'exact' | 'tones' | 'no'; sandhi: boolean }

/** Second readings in use in Taiwan that the material lists too; texts carry only the first. Character and base -> reading. */
const ALSO: Readonly<Record<string, string>> = { 和he: 'hàn', 這zhe: 'zhèi', 那na: 'nèi', 哪na: 'něi' }
/**
 * Readings that are right for a syllable in its place, the written one first. 不 and 一 are written with their changed
 * tone, but the tone listed in dictionaries is no mistake; a 3rd tone before another one is written 3rd and heard as 2nd.
 */
export function acceptedReadings(s: readonly Syl[], i: number): string[] {
  const x = s[i]!, [b, t] = splitTone(x.py), next = s[i + 1] && splitTone(s[i + 1]!.py)[1]
  if (x.ch === '不' && b === 'bu') return [x.py, 'bù']
  if (x.ch === '一' && b === 'yi') return [x.py, 'yī']
  const also = ALSO[x.ch + b], all = also ? [x.py, also] : [x.py]
  return t === 3 && next === 3 ? [...all, ...all.map((p) => markTone(splitTone(p)[0], 2))] : all
}

/** Split what she typed among the syllables so that as much as possible matches, and judge each one. */
export function checkPinyin(target: readonly Syl[], typed: string): { syls: SylCheck[]; extra: string; ok: boolean } {
  const t = [...typed.normalize('NFC').toLowerCase().replace(/u:/g, 'ü').replace(/v/g, 'ü').replace(/0/g, '5').replace(/[^\p{L}1-5]/gu, '')]
  const n = target.length, m = t.length
  const judge = (i: number, seg: string) => {
    const typedSeg = seg.replace(/([1-5])r$/, 'r$1')
    const rs = acceptedReadings(target, i).map((r) => comparePinyin(typedSeg, [r]))
    const best = rs.includes('exact') ? 'exact' : rs.includes('tones') ? 'tones' : 'no'
    return { result: best as SylCheck['result'], sandhi: best === 'exact' && rs[0] === 'tones' }
  }
  // cost[i][j]: cheapest way to explain the first j letters with the first i syllables
  const cost = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(Infinity)), from = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0))
  cost[0]![0] = 0
  for (let i = 1; i <= n; i++) for (let j = 0; j <= m; j++) for (let k = Math.max(0, j - 8); k <= j; k++) {
    const before = cost[i - 1]![k]!
    if (before === Infinity) continue
    const seg = t.slice(k, j).join(''), r = seg ? judge(i - 1, seg).result : 'no'
    const c = before + (r === 'exact' ? 0 : r === 'tones' ? 1 : 4 + distance(splitTone(target[i - 1]!.py)[0], splitTone(seg.replace(/[1-5]/g, ''))[0]) + (/[1-5]./.test(seg) ? 3 : 0))
    if (c < cost[i]![j]!) { cost[i]![j] = c; from[i]![j] = k }
  }
  let end = m
  for (let j = 0; j <= m; j++) if (cost[n]![j]! + (m - j) * 1.5 < cost[n]![end]! + (m - end) * 1.5) end = j
  const syls: SylCheck[] = []
  for (let i = n, j = end; i > 0; i--) {
    const k = from[i]![j]!, seg = t.slice(k, j).join('')
    syls.unshift({ ch: target[i - 1]!.ch, want: target[i - 1]!.py, typed: seg, ...(seg ? judge(i - 1, seg) : { result: 'no' as const, sandhi: false }) })
    j = k
  }
  const extra = t.slice(end).join('')
  return { syls, extra, ok: n > 0 && !extra && syls.every((s) => s.result === 'exact') }
}
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next }
  return row[b.length]!
}

/** "xue2 sheng1" -> "xué shēng", shown while she types. */
export const pinyinPreview = (typed: string) => typed.replace(/u:|v/gi, 'ü').replace(/([a-zêü]+)([1-5])/gi, (all, b: string, d: string) => ([b, b.replace(/(.)r$/i, '$1')].some((x) => SYLLABLES.has(x.toLowerCase())) ? markTone(b.toLowerCase(), +d as Tone) : all))

/* ---------- look-alike characters ---------- */
/** A word in the form that contains the character. */
export interface LookWord { word: Word; form: WordForm }
export interface LookSet { id: string; chars: string[]; words: Map<string, LookWord[]> }
export interface LookQuestion extends LookWord { set: LookSet; ch: string; options: string[] }

const BLANK = '□'
/** A text without the character asked for: glosses can contain it. */
export const blankText = (s: string, ch: string) => s.replaceAll(ch, BLANK)
/** The word with its readings and one character left out. */
export const blankToks = (f: WordForm, ch: string): Tok[] => f.toks.map((k) => (typeof k === 'string' ? blankText(k, ch) : [blankText(k[0], ch), k[1], k[2]]))

/** The characters to choose from: not one that would make another form of the same word, since both would be right. */
const choices = (set: readonly string[], ch: string, { word, form }: LookWord) => set.filter((o) => o === ch || !word.forms.some((f) => f.zh === form.zh.replaceAll(ch, o)))
/** Sets whose characters all occur in the given (unlocked) words, in any of their forms. */
export function lookalikeSets(sets: readonly LookalikeSet[], words: Iterable<Word>): LookSet[] {
  const by = new Map<string, LookWord[]>()
  for (const word of words) for (const form of word.forms) for (const c of new Set(form.zh)) by.set(c, [...(by.get(c) ?? []), { word, form }])
  const out = new Map<string, LookSet>()
  for (const s of sets) {
    const cs = [...new Set(s.chars)]
    // Words that show the answer elsewhere, or a second character of the set, give too much away; use them only if nothing else exists.
    const best = (c: string) => { const all = (by.get(c) ?? []).filter((w) => choices(cs, c, w).length > 1), clean = all.filter((w) => [...w.form.zh].filter((x) => cs.includes(x)).length === 1); return clean.length ? clean : all }
    const found = new Map(cs.map((c) => [c, best(c)])), id = [...cs].sort().join('')
    if (cs.length > 1 && cs.every((c) => found.get(c)!.length)) out.set(id, { id, chars: cs, words: found })
  }
  return [...out.values()]
}

/** Never the same set twice in a row while there is another one; weak characters more often. */
export function nextLookalike(sets: readonly LookSet[], tally: Tallies, asked: readonly LookQuestion[], rand: Rand): LookQuestion {
  const last = asked[asked.length - 1]
  const open = sets.length > 1 ? sets.filter((s) => s.id !== last?.set.id && !(sets.length > 2 && s.id === asked[asked.length - 2]?.set.id)) : [...sets]
  const count = (f: (q: LookQuestion) => boolean) => asked.filter(f).length
  // With a single set the answer may repeat; otherwise it would simply alternate.
  const all = open.flatMap((set) => set.chars.map((ch) => ({ set, ch }))).filter((x) => sets.length === 1 || x.ch !== last?.ch)
  const { set, ch } = pickWeighted(all, (x) => need(tally.get(x.ch)) / x.set.chars.length / (1 + count((q) => q.set.id === x.set.id)) / (1 + 2 * count((q) => q.ch === x.ch)), rand)
  const w = pickWeighted(set.words.get(ch)!, (x) => 1 / (1 + 4 * count((q) => q.word.id === x.word.id)), rand)
  return { ...w, set, ch, options: shuffle(choices(set.chars, ch, w), rand) }
}
