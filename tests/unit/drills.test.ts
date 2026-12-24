import { describe, expect, it } from 'vitest'
import {
  acceptedReadings, blankText, blankToks, checkPinyin, confusable, contrastWord, dictationItems, drillTally, eraseZhuyin, isSyllable, joinZhuyin, learnQuestions, lookalikeSets, markOptions, need, nextLookalike, nextTone, pinyinPreview, readable, sample, samePattern, seeded, soundsLike,
  splitZhuyin, syllableDistractors, syllables, symbolDistractors, toneItems, tonePattern, typeZhuyin, Z_PINYIN, zhuyinItem, zhuyinQuestions, zhuyinReady, zhuyinSyllables, zhuyinToPinyin, type LookQuestion, type Tally, type ToneItem,
} from '../../src/core/drills'
import { eventId } from '../../src/core/log'
import type { Lesson, LogEvent, Tok, Word } from '../../src/core/types'
import { ZHUYIN_FINALS, ZHUYIN_GROUPS, ZHUYIN_KEYS, ZHUYIN_SPELLINGS, ZHUYIN_SYMBOLS, ZHUYIN_TONES } from '../../src/data/zhuyin'
import { makeLibrary, toks } from '../fixtures/library'
import { MOE_SYLLABLES } from '../fixtures/syllables'

const lessons = [1, 2].map((n) => JSON.parse(makeLibrary().get(`content/lessons/L0${n}.json`)!.toString()) as Lesson)
const words = lessons.flatMap((l) => l.words)
const word = (zh: string, py: string, extra: Partial<Word> = {}): Word => ({ id: `t.${zh}`, vol: 1, lesson: 1, part: 1, order: 1, group: 'main', write: null, zh, forms: [{ zh, toks: toks(zh, py) }], py, pos: null, en: 'x', ex: [], verified: true, ...extra })
/** Synthetic tone material: `n` words for each pattern. */
const material = (n: number, patterns = [1, 2, 3, 4].flatMap((a) => [1, 2, 3, 4, 5].map((b) => `${a}-${b}`))): ToneItem[] => patterns.flatMap((pattern) => Array.from({ length: n }, (_, i) => ({ id: `${pattern}.${i}`, zh: `${pattern}.${i}`, pattern })))
const session = (items: ToneItem[], tally: Map<string, Tally>, n: number, rand: () => number) => { const asked: ToneItem[] = []; while (asked.length < n) asked.push(nextTone(items, tally, asked, rand)); return asked }
const moeBase = new Map(MOE_SYLLABLES)

describe('weights', () => {
  it('need: 0.6 without data; falls with right answers, rises with wrong ones, never reaches zero', () => {
    expect(need()).toBeCloseTo(0.6)
    expect(need({ n: 8, ok: 8 })).toBeCloseTo(0.2)
    expect(need({ n: 8, ok: 0 })).toBeCloseTo(1)
    expect(need({ n: 10_000, ok: 10_000 })).toBeGreaterThan(0.1)
  })
  it('sample draws without replacement', () => { const s = sample([1, 2, 3, 4, 5], 9, (x) => x, seeded(1)); expect([...s].sort()).toEqual([1, 2, 3, 4, 5]) })
  it('seeded is reproducible and roughly uniform', () => {
    const a = seeded(7), b = seeded(7), xs = Array.from({ length: 4000 }, a)
    expect(xs.slice(0, 5)).toEqual(Array.from({ length: 5 }, b))
    expect(xs.reduce((x, y) => x + y) / 4000).toBeCloseTo(0.5, 1)
  })
})

describe('tone pairs', () => {
  it('reads the pattern from the readings; neutral is 5', () => {
    expect(tonePattern(word('犀牛', 'xī niú'))).toBe('1-2')
    expect(tonePattern(word('竹子', 'zhú zi'))).toBe('2-5')
    expect(tonePattern(word('螞蟻', 'mǎ yǐ'))).toBe('3-3')
  })
  it('leaves out other lengths, slots, and variants that sound different', () => {
    expect(tonePattern(word('田', 'tián'))).toBeNull()
    expect(tonePattern(word('長頸鹿', 'cháng jǐng lù'))).toBeNull()
    expect(tonePattern(word('越…越', 'yuè yuè'))).toBeNull()
    const two = word('貝殼', 'bèi ké')
    expect(tonePattern({ ...two, forms: [...two.forms, { zh: '貝殼', toks: toks('貝殼', 'bèi qiào') }] })).toBeNull()
    expect(tonePattern({ ...two, forms: [...two.forms, ...two.forms] })).toBe('4-2')
  })
  it('uses only words with a recording', () => { expect(toneItems(words, () => false)).toEqual([]); expect(toneItems(words, () => true)).toHaveLength(13) })
  it('3-3 and 2-3 are one answer to the ear, nothing else is', () => {
    expect(samePattern('3-3', '2-3')).toBe(true); expect(samePattern('2-3', '3-3')).toBe(true); expect(samePattern('3-3', '3-3')).toBe(true)
    expect(samePattern('3-2', '2-2')).toBe(false); expect(samePattern('3-5', '2-5')).toBe(false); expect(samePattern('1-3', '2-3')).toBe(false)
  })
  it('never offers a contrast that sounds the same', () => {
    const items = material(2), r = seeded(3), three = items.find((i) => i.pattern === '3-3')!, two = items.find((i) => i.pattern === '2-3')!
    expect(contrastWord(items, '2-3', three, r)).toBeNull(); expect(contrastWord(items, '3-3', two, r)).toBeNull()
    expect(contrastWord(items, '2-4', two, r)!.pattern).toBe('2-4')
    expect(contrastWord(material(2, ['1-1', '2-3']), '3-3', material(1, ['1-1'])[0]!, r)!.pattern).toBe('2-3')
    expect(contrastWord(material(2, ['1-1', '2-3']), '4-4', two, r)).toBeNull()
  })
  it('does not repeat a word while there are others, and spaces repeats when there are not', () => {
    for (let seed = 0; seed < 30; seed++) {
      expect(new Set(session(material(2), new Map(), 40, seeded(seed)).map((i) => i.id)).size).toBe(40)
      const few = session(material(1, ['1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '4-1', '4-2']), new Map(), 24, seeded(seed)).map((i) => i.id)
      for (const id of few) expect(few.filter((x) => x === id)).toHaveLength(3)
      few.forEach((id, i) => { const before = few.lastIndexOf(id, i - 1); if (i > 0 && before >= 0) expect(i - before).toBeGreaterThanOrEqual(4) })
    }
  })
  it('the same word printed in two lessons counts as one', () => {
    const items = [...material(1, ['1-1', '1-2']), { id: 'other', zh: '1-1.0', pattern: '1-1' }]
    for (let seed = 0; seed < 20; seed++) expect(new Set(session(items, new Map(), 2, seeded(seed)).map((i) => i.zh)).size).toBe(2)
  })
  it('without data, all pairs come up about equally often', () => {
    const count = new Map<string, number>()
    for (let seed = 0; seed < 300; seed++) for (const i of session(material(5), new Map(), 20, seeded(seed))) count.set(i.pattern, (count.get(i.pattern) ?? 0) + 1)
    expect(count.size).toBe(20)
    for (const n of count.values()) { expect(n).toBeGreaterThan(300 * 0.8); expect(n).toBeLessThan(300 * 1.2) }
  })
  it('weak and little-known pairs come up more often; strong ones stay in rotation', () => {
    const all = material(30), tally = new Map<string, Tally>(all.map((i) => [i.pattern, { n: 40, ok: 40 }]))
    tally.set('3-2', { n: 40, ok: 12 }); tally.delete('2-5')
    const count = new Map<string, number>()
    for (let seed = 0; seed < 300; seed++) for (const i of session(all, tally, 20, seeded(seed))) count.set(i.pattern, (count.get(i.pattern) ?? 0) + 1)
    const strong = [...count].filter(([p]) => p !== '3-2' && p !== '2-5').map(([, n]) => n)
    expect(strong).toHaveLength(18)
    expect(Math.min(...strong)).toBeGreaterThan(150)
    expect(count.get('3-2')!).toBeGreaterThan(1.8 * Math.max(...strong)); expect(count.get('2-5')!).toBeGreaterThan(1.5 * Math.max(...strong))
  })
})

describe('Zhuyin reference data', () => {
  it('agrees with the Ministry table', () => {
    const initials = new Set(['ㄅ', 'ㄆ', 'ㄇ', 'ㄈ', 'ㄉ', 'ㄊ', 'ㄋ', 'ㄌ', 'ㄍ', 'ㄎ', 'ㄏ', 'ㄐ', 'ㄑ', 'ㄒ', 'ㄓ', 'ㄔ', 'ㄕ', 'ㄖ', 'ㄗ', 'ㄘ', 'ㄙ'])
    for (const { z, pinyin } of ZHUYIN_SYMBOLS) {
      if (initials.has(z)) for (const [sz, sp] of MOE_SYLLABLES) { if (sz[0] === z) expect(sp.startsWith(pinyin)).toBe(true) }
      else if (!'ㄧㄨㄩ'.includes(z)) expect(moeBase.get(z)).toBe(pinyin)
    }
    for (const f of ZHUYIN_FINALS) {
      expect(moeBase.get(f.z)).toBe(f.alone)
      const with_ = MOE_SYLLABLES.filter(([z]) => initials.has(z[0]!) && z.slice(1) === f.z)
      expect(with_.length).toBeGreaterThan(0)
      for (const [z, p] of with_) expect(p.endsWith(f.after.slice(1)) || ('ㄐㄑㄒ'.includes(z[0]!) && p.endsWith(f.after.slice(1).replace('ü', 'u')))).toBe(true)
    }
    for (const s of ZHUYIN_SPELLINGS) expect(moeBase.get(s.z)).toBe(s.pinyin)
    for (const x of ZHUYIN_TONES) expect(zhuyinToPinyin(x.zhuyin)).toBe(x.pinyin)
  })
  it('groups and keyboard contain each symbol once; every item is marked as written for the app', () => {
    const symbols = ZHUYIN_SYMBOLS.map((x) => x.z)
    expect(symbols).toHaveLength(37); expect(new Set(symbols).size).toBe(37)
    expect(ZHUYIN_GROUPS.flatMap((g) => g.items).filter((i) => !i.startsWith('tone:')).sort()).toEqual([...symbols].sort())
    expect(ZHUYIN_KEYS.map((k) => k.z).filter((z) => symbols.includes(z)).sort()).toEqual([...symbols].sort())
    expect(ZHUYIN_KEYS).toHaveLength(41); expect(new Set(ZHUYIN_KEYS.map((k) => k.code)).size).toBe(41)
    for (const x of [...ZHUYIN_SYMBOLS, ...ZHUYIN_GROUPS, ...ZHUYIN_TONES, ...ZHUYIN_FINALS, ...ZHUYIN_SPELLINGS, ...ZHUYIN_KEYS]) expect(x.source).toBe('agent')
  })
  it('knows only syllables the Ministry lists', () => {
    const moe = MOE_SYLLABLES.map(([, p]) => p)
    // Nonce and dialect syllables that occur once or twice in the dictionaries are not used as answers.
    expect(moe.filter((p) => !isSyllable(p)).sort()).toEqual(['den', 'eng', 'lüan', 'nun', 'pia', 'sei', 'zhei', 'ê'].sort())
    for (const [z, p] of MOE_SYLLABLES) if (isSyllable(p)) expect(zhuyinToPinyin(z)).not.toBeNull()
  })
})

describe('Zhuyin drills', () => {
  const met = new Set(Object.keys(Z_PINYIN))
  it('symbol options: three others, all different, never the answer or the same Pinyin; ㄜ and ㄝ never together', () => {
    for (const z of met) {
      expect(confusable(z).every((c) => met.has(c) && c !== z)).toBe(true)
      for (let seed = 0; seed < 20; seed++) {
        const d = symbolDistractors(z, new Set(), seeded(seed))
        expect(new Set([z, ...d].map((x) => Z_PINYIN[x])).size).toBe(4)
        if (z === 'ㄜ' || z === 'ㄝ') expect(d.some((x) => 'ㄜㄝ'.includes(x))).toBe(false)
      }
    }
  })
  it.each([['ㄅ', 'ㄆ'], ['ㄋ', 'ㄌ'], ['ㄓ', 'ㄗ'], ['ㄔ', 'ㄘ'], ['ㄕ', 'ㄙ'], ['ㄢ', 'ㄤ'], ['ㄣ', 'ㄥ'], ['ㄧ', 'ㄩ'], ['ㄛ', 'ㄜ'], ['ㄇ', 'ㄈ']])('%s always comes with %s, and the other way round', (a, b) => {
    for (let seed = 0; seed < 10; seed++) { expect(symbolDistractors(a, new Set(), seeded(seed))).toContain(b); expect(symbolDistractors(b, new Set(), seeded(seed))).toContain(a) }
  })
  it('syllable options: existing syllables, all different to eye and ear', () => {
    for (const [z, p] of MOE_SYLLABLES) if (isSyllable(p)) for (const n of [1, 2, 3, 4, 5] as const) {
      const full = joinZhuyin(z, n), d = syllableDistractors(full, seeded(n + z.length))
      expect(d).toHaveLength(3)
      expect(new Set([full, ...d]).size).toBe(4)
      const py = [full, ...d].map((x) => zhuyinToPinyin(x))
      expect(py).not.toContain(null); expect(new Set(py).size).toBe(4)
      for (const x of d) expect(moeBase.has(splitZhuyin(x)[0])).toBe(true)
    }
  })
  it('tone mark options: one right, no doubles', () => {
    for (const z of ['ㄒㄩㄝˊ', 'ㄇㄚ', '˙ㄗ', 'ㄓˋ', 'ㄅㄧㄢˇ']) for (let seed = 0; seed < 10; seed++) { const o = markOptions(z, seeded(seed)); expect(new Set(o).size).toBe(4); expect(o.filter((x) => x === z)).toHaveLength(1) }
  })
  it('syllables come from the words, without suffixed ㄦ', () => {
    const s = zhuyinSyllables([word('犀牛', 'xī niú'), word('花兒', 'huā ér'), { ...word('花兒', 'huā ér'), forms: [{ zh: '花兒', toks: [['花兒', 'huār', 'ㄏㄨㄚㄦ']] }] }])
    expect([...s.keys()]).toEqual(['ㄒㄧ', 'ㄋㄧㄡˊ', 'ㄏㄨㄚ', 'ㄦˊ'])
  })
  it('syllables wait until all symbols and the tone mark have been met', () => {
    expect(readable(['ㄒㄧ', 'ㄒㄧˊ', 'ㄋㄧㄡˊ'], new Set(['ㄒ', 'ㄧ']))).toEqual(['ㄒㄧ'])
    expect(readable(['ㄒㄧ', 'ㄒㄧˊ', 'ㄋㄧㄡˊ'], new Set(['ㄒ', 'ㄧ', 'tone:ˊ']))).toEqual(['ㄒㄧ', 'ㄒㄧˊ'])
  })
  it('a new group is asked in both directions, with older symbols mixed in', () => {
    const tally = new Map<string, Tally>(['ㄅ', 'ㄆ', 'ㄇ', 'ㄈ'].map((z) => [z, { n: 2, ok: 2 }]))
    const q = learnQuestions(ZHUYIN_GROUPS[1]!, tally, [], seeded(2))
    for (const z of ZHUYIN_GROUPS[1]!.items) expect(q.filter((x) => x.item === z).map((x) => x.kind).sort()).toEqual(['find', 'read'])
    expect(q.filter((x) => tally.has(x.item))).toHaveLength(4)
    for (const x of q) expect(x.options.filter((o) => o === x.z)).toHaveLength(1)
    expect(new Set(learnQuestions(ZHUYIN_GROUPS.find((g) => g.id === 'tone')!, tally, [], seeded(2)).slice(0, 5).map((x) => x.kind))).toEqual(new Set(['tone']))
  })
  it('mixed practice uses everything she has met, no item twice, weak items more often', () => {
    const syls = [...zhuyinSyllables(words).keys()]
    const tally = new Map<string, Tally>([...met, 'tone:ˉ', 'tone:ˊ', 'tone:ˇ', 'tone:ˋ', 'tone:˙'].map((z) => [z, { n: 20, ok: 20 }]))
    tally.set('ㄙ', { n: 20, ok: 4 })
    expect(Object.values(zhuyinReady(tally, syls, () => true)).every(Boolean)).toBe(true)
    let weak = 0, other = 0
    for (let seed = 0; seed < 200; seed++) {
      const q = zhuyinQuestions('mixed', tally, syls, 16, seeded(seed))
      expect(q).toHaveLength(16); expect(new Set(q.map((x) => x.item)).size).toBe(16)
      expect(new Set(q.map((x) => x.kind.replace('find', 'read').replace('mark', 'tone'))).size).toBeGreaterThanOrEqual(4)
      weak += q.filter((x) => x.item === 'ㄙ').length; other += q.filter((x) => x.item === 'ㄅ').length
    }
    expect(weak).toBeGreaterThan(2 * other); expect(other).toBeGreaterThan(5)
  })
  it('a small set is asked twice at most, the second time the other way round', () => {
    const tally = new Map<string, Tally>(['ㄅ', 'ㄆ', 'ㄇ', 'ㄈ'].map((z) => [z, { n: 1, ok: 1 }]))
    const q = zhuyinQuestions('symbols', tally, [], 16, seeded(5))
    expect(q).toHaveLength(8)
    for (const z of tally.keys()) expect(q.filter((x) => x.item === z).map((x) => x.kind).sort()).toEqual(['find', 'read'])
  })
  it('by ear: options that sound alike, the closest always, four different ones; ㄜ and ㄝ never together', () => {
    for (const z of met) expect(soundsLike(z).length >= 3 && soundsLike(z).every((c) => met.has(c) && c !== z)).toBe(true)
    for (const [a, b] of ['ㄓㄗ', 'ㄔㄘ', 'ㄕㄙ', 'ㄣㄥ', 'ㄢㄤ', 'ㄅㄆ', 'ㄉㄊ', 'ㄍㄎ', 'ㄐㄑ', 'ㄧㄩ']) { expect(soundsLike(a!)[0]).toBe(b); expect(soundsLike(b!)[0]).toBe(a) }
    expect(soundsLike('ㄖ')[0]).toBe('ㄌ'); expect(soundsLike('ㄌ')).toContain('ㄖ'); expect(soundsLike('ㄜ').includes('ㄝ') || soundsLike('ㄝ').includes('ㄜ')).toBe(false)
  })
  it('a round by ear asks symbols she has met and that have a recording, under the same log keys', () => {
    const tally = new Map<string, Tally>([...met, 'tone:ˊ'].map((z) => [z, { n: 20, ok: 20 }])), clip = (z: string) => z !== 'ㄦ'
    tally.set('ㄙ', { n: 20, ok: 4 })
    const count = new Map<string, number>()
    for (let seed = 0; seed < 200; seed++) {
      const q = zhuyinQuestions('hear', tally, [], 16, seeded(seed), clip)
      expect(q).toHaveLength(16); expect(new Set(q.map((x) => x.item)).size).toBe(16)
      for (const x of q) {
        expect(x.kind).toBe('hear'); expect(x.item).toBe(x.z); expect(x.z).not.toBe('ㄦ')
        expect(new Set(x.options).size).toBe(4); expect(x.options).toContain(x.z); expect(x.options).toContain(soundsLike(x.z)[0])
        count.set(x.z, (count.get(x.z) ?? 0) + 1)
      }
    }
    expect(count.get('ㄙ')!).toBeGreaterThan(1.8 * count.get('ㄅ')!); expect(count.size).toBe(36)
  })
  it('a round by ear is offered only with recordings of enough symbols she has met', () => {
    const tally = new Map<string, Tally>(['ㄅ', 'ㄆ', 'ㄇ', 'ㄈ'].map((z) => [z, { n: 1, ok: 1 }]))
    expect(zhuyinReady(tally, [], () => true).hear).toBe(true); expect(zhuyinReady(tally, []).hear).toBe(false); expect(zhuyinReady(tally, [], (z) => z !== 'ㄅ').hear).toBe(false)
    // The other rounds do not change with recordings.
    for (const mode of ['mixed', 'symbols'] as const) expect(zhuyinQuestions(mode, tally, [], 16, seeded(4), () => true)).toEqual(zhuyinQuestions(mode, tally, [], 16, seeded(4)))
  })
  it('names what a logged answer was about: symbol, syllable with its Pinyin, or tone', () => {
    expect(zhuyinItem('ㄔ')).toEqual({ z: 'ㄔ' })
    expect(zhuyinItem('syl:ㄔ')).toEqual({ z: 'ㄔ', pinyin: 'chī' }); expect(zhuyinItem('syl:˙ㄗ')).toEqual({ z: '˙ㄗ', pinyin: 'zi' })
    expect(['tone:ˉ', 'tone:ˊ', 'tone:ˇ', 'tone:ˋ', 'tone:˙'].map(zhuyinItem)).toEqual([1, 2, 3, 4, 5].map((tone) => ({ tone })))
    expect(zhuyinItem('syl:ㄅㄅ')).toEqual({ z: 'ㄅㄅ' })
  })
  it('on-screen keyboard: tone marks replace each other, the dot goes in front, erase takes the mark first', () => {
    const type = (keys: string) => [...keys].reduce(typeZhuyin, '')
    expect(type('ㄒㄩㄝˊ')).toBe('ㄒㄩㄝˊ'); expect(type('ㄒㄩˊㄝ')).toBe('ㄒㄩㄝˊ'); expect(type('ㄗ˙')).toBe('˙ㄗ'); expect(type('ㄗˊˇ')).toBe('ㄗˇ'); expect(type('ㄗˊˊ')).toBe('ㄗ'); expect(type('ˊ')).toBe('')
    expect(eraseZhuyin('ㄒㄩㄝˊ')).toBe('ㄒㄩㄝ'); expect(eraseZhuyin('ㄒㄩㄝ')).toBe('ㄒㄩ'); expect(eraseZhuyin('')).toBe('')
  })
})

describe('dictation', () => {
  const syl = (zh: string, py: string) => syllables(toks(zh, py))
  const results = (zh: string, py: string, typed: string) => checkPinyin(syl(zh, py), typed).syls.map((s) => s.result)
  it.each([
    ['xi1niu2 duo3 zai4', ['exact', 'exact', 'exact', 'exact']], ['xīniú duǒ zài', ['exact', 'exact', 'exact', 'exact']], ['xi1 niu3 duo3 zai4', ['exact', 'tones', 'exact', 'exact']], ['xiniuduozai', ['tones', 'tones', 'tones', 'tones']],
    ['xi1 liu2 duo3 zai4', ['exact', 'no', 'exact', 'exact']], ['xi1 duo3 zai4', ['exact', 'no', 'exact', 'exact']], ['', ['no', 'no', 'no', 'no']],
  ])('judges each syllable: %s', (typed, want) => expect(results('犀牛躲在', 'xī niú duǒ zài', typed)).toEqual(want))
  it('reports leftovers', () => { const c = checkPinyin(syl('沙漠', 'shā mò'), 'sha1 mo4 li3'); expect(c.syls.map((s) => s.result)).toEqual(['exact', 'exact']); expect(c.extra).toBe('li3'); expect(c.ok).toBe(false) })
  it('accepts a 3rd tone as heard before another 3rd tone, and only there', () => {
    const c = checkPinyin(syl('螞蟻', 'mǎ yǐ'), 'ma2 yi3')
    expect(c.ok).toBe(true); expect(c.syls.map((s) => s.sandhi)).toEqual([true, false])
    expect(checkPinyin(syl('螞蟻', 'mǎ yǐ'), 'ma3 yi3').ok).toBe(true)
    expect(checkPinyin(syl('螞蟻', 'mǎ yǐ'), 'ma3 yi2').ok).toBe(false)
    expect(checkPinyin(syl('海豚', 'hǎi tún'), 'hai2 tun2').ok).toBe(false)
  })
  it('accepts 不 and 一 with the changed and with the listed tone', () => {
    expect(acceptedReadings(syl('不在', 'bú zài'), 0)).toEqual(['bú', 'bù']); expect(acceptedReadings(syl('一個', 'yí ge'), 0)).toEqual(['yí', 'yī'])
    expect(checkPinyin(syl('一個', 'yí ge'), 'yi4 ge').ok).toBe(false)
  })
  it('takes v, u: and 0, and a tone number before the suffixed r', () => {
    expect(checkPinyin(syl('女', 'nǚ'), 'nv3').ok).toBe(true); expect(checkPinyin(syl('女', 'nǚ'), 'nu:3').ok).toBe(true); expect(checkPinyin(syl('竹子', 'zhú zi'), 'zhu2 zi0').ok).toBe(true)
    expect(checkPinyin([{ ch: '玩兒', py: 'wánr', zy: 'ㄨㄢˊㄦ' }], 'wan2r').ok).toBe(true)
  })
  it('a suffixed 兒 belongs to the syllable before it: one syllable, the tone number before or after the r', () => {
    const bird: Tok[] = [['鳥', 'niǎo', 'ㄋㄧㄠˇ'], ['兒', 'r', 'ㄦ'], ['飛', 'fēi', 'ㄈㄟ'], '。'], s = syllables(bird)
    expect(s).toEqual([{ ch: '鳥兒', py: 'niǎor', zy: 'ㄋㄧㄠˇㄦ' }, { ch: '飛', py: 'fēi', zy: 'ㄈㄟ' }])
    for (const typed of ['niaor3 fei1', 'niaor3fei1', 'niao3r fei1', 'niao3 r fei1', 'niǎor fēi', 'niǎorfēi']) expect([typed, checkPinyin(s, typed).ok]).toEqual([typed, true])
    expect(checkPinyin(s, 'niaor2 fei1').syls.map((x) => x.result)).toEqual(['tones', 'exact'])
    expect(checkPinyin(s, 'niao3 fei1').syls.map((x) => x.result)).toEqual(['no', 'exact'])
    // Its 3rd tone is heard as a 2nd before the next 3rd tone.
    expect(checkPinyin(syllables([bird[0]!, bird[1]!, ['水', 'shuǐ', 'ㄕㄨㄟˇ']]), 'niaor2 shui3').ok).toBe(true)
    // 兒 with a tone of its own stays a syllable, and nothing comes before a leading r.
    expect(syl('花兒', 'huā ér').map((x) => x.py)).toEqual(['huā', 'ér']); expect(checkPinyin(syl('蛾兒子', 'é ér zi'), 'eer2zi').syls.map((x) => x.result)).toEqual(['tones', 'exact', 'exact'])
    expect(syllables([['兒', 'r', 'ㄦ']])).toHaveLength(1)
    expect(pinyinPreview('niaor3 fei1')).toBe('niǎor fēi')
  })
  it('a number written as one token has as many syllables as its Zhuyin', () => {
    const s = syllables([['樹', 'shù', 'ㄕㄨˋ'], ['205', 'Èrlíngwǔ', 'ㄦˋ ㄌㄧㄥˊ ㄨˇ']])
    expect(s.map((x) => [x.ch, x.py, x.zy])).toEqual([['樹', 'shù', 'ㄕㄨˋ'], ['205', 'èr', 'ㄦˋ'], ['', 'líng', 'ㄌㄧㄥˊ'], ['', 'wǔ', 'ㄨˇ']])
    for (const typed of ['shu4 er4 ling2 wu3', 'shu4er4ling2wu3', 'shùèrlíngwǔ']) expect(checkPinyin(s, typed).ok).toBe(true)
    // Zhuyin that cannot be read back leaves the token as it is.
    expect(syllables([['X', 'xyz', 'ㄅ ㄅ']]).map((x) => x.py)).toEqual(['xyz'])
  })
  it.each([
    ['和', 'hé', 'han4'], ['這', 'zhè', 'zhei4'], ['那', 'nà', 'nei4'], ['哪', 'nǎ', 'nei3'],
  ])('accepts the second reading in Taiwan: %s as %s or %s', (zh, py, other) => {
    const c = checkPinyin(syl(zh, py), other)
    expect(c.ok).toBe(true); expect(c.syls.some((s) => s.sandhi)).toBe(false) // the help text about tones does not belong here
    expect(checkPinyin(syl(zh, py), py).ok).toBe(true)
  })
  it('the second reading needs its own tone', () => {
    expect(checkPinyin(syl('羊和牛', 'yáng hé niú'), 'yang2 han2 niu2').syls.map((s) => s.result)).toEqual(['exact', 'tones', 'exact'])
    expect(checkPinyin(syl('河', 'hé'), 'han4').ok).toBe(false)
    expect(checkPinyin(syl('哪裡', 'nǎ lǐ'), 'na2 li3').syls.map((s) => [s.result, s.sandhi])).toEqual([['exact', true], ['exact', false]])
  })
  it('leaves out words the list gives with two readings: the recording may say both', () => {
    const two = word('貝殼', 'bèi ké', { py: 'bèiké/bèiqiào' }), one = word('沙漠', 'shā mò'), lesson = { ...lessons[0]!, words: [two, one], sentences: [] }
    expect(dictationItems([lesson], new Map([two, one].map((w) => [w.id, w])), new Set(['1.1']), () => true).map((i) => i.id)).toEqual([one.id])
  })
  it('previews numbers as marks', () => { expect(pinyinPreview('xi1niu2 lv4')).toBe('xīniú lǜ'); expect(pinyinPreview('zi5 qq3')).toBe('zi qq3') })
  it('takes material from unlocked lessons only, with a recording, each text once', () => {
    const map = new Map(words.map((w) => [w.id, w]))
    expect(dictationItems(lessons, map, new Set(['1.1']), () => true).every((i) => i.lesson === '1.1')).toBe(true)
    expect(dictationItems(lessons, map, new Set(), () => true)).toEqual([]); expect(dictationItems(lessons, map, new Set(['1.1']), () => false)).toEqual([])
    const twice = dictationItems([...lessons, { ...lessons[0]!, lesson: 3 }], map, new Set(['1.1', '1.2', '1.3']), () => true)
    expect(twice).toHaveLength(dictationItems(lessons, map, new Set(['1.1', '1.2']), () => true).length)
  })
})

describe('look-alikes', () => {
  const sets = [{ chars: ['土', '士'], lesson: 2 }, { chars: ['未', '末'], lesson: 2 }]
  const run = (use: ReturnType<typeof lookalikeSets>, tally: Map<string, Tally>, n: number, seed: number) => { const r = seeded(seed), asked: LookQuestion[] = []; while (asked.length < n) asked.push(nextLookalike(use, tally, asked, r)); return asked }
  it('uses a set only when every character occurs in the given words', () => {
    expect(lookalikeSets(sets, lessons[0]!.words)).toEqual([])
    expect(lookalikeSets(sets, words).map((s) => s.chars)).toEqual([['土', '士'], ['未', '末']])
  })
  it('never asks the same set twice in a row; offers the whole set; the word contains the character', () => {
    const use = lookalikeSets(sets, words)
    for (let seed = 0; seed < 50; seed++) run(use, new Map(), 16, seed).forEach((q, i, a) => {
      if (i) expect(q.set.id).not.toBe(a[i - 1]!.set.id)
      expect([...q.options].sort()).toEqual([...q.set.chars].sort()); expect(q.word.zh).toContain(q.ch)
    })
  })
  it('asks weak characters more often, and all of them', () => {
    const use = lookalikeSets(sets, words), tally = new Map<string, Tally>([['土', { n: 20, ok: 20 }], ['士', { n: 20, ok: 5 }]]), count = new Map<string, number>()
    for (let seed = 0; seed < 100; seed++) for (const q of run(use, tally, 12, seed)) count.set(q.ch, (count.get(q.ch) ?? 0) + 1)
    expect(count.get('士')!).toBeGreaterThan(1.3 * count.get('土')!); expect(count.get('土')!).toBeGreaterThan(100)
  })
  it('blanks the character and keeps the readings', () => { expect(blankToks(word('士兵', 'shì bīng').forms[0]!, '士')).toEqual([['□', 'shì', 'ㄕˋ'], ['兵', 'bīng', 'ㄅㄧㄥ']]) })
  it('blanks the character in the gloss too', () => { expect(blankText('soldier (M: 名/士 shì)', '士')).toBe('soldier (M: 名/□ shì)') })

  const peak: Word = { ...word('山峰', 'shān fēng'), forms: [{ zh: '山峰', toks: toks('山峰', 'shān fēng') }, { zh: '山峯', toks: toks('山峯', 'shān fēng') }] }, bee = word('蜜蜂', 'mì fēng'), edge = word('刀鋒', 'dāo fēng')
  it('finds characters that occur only in a second form, and asks for them in that form', () => {
    const use = lookalikeSets([{ chars: ['峯', '蜂'], lesson: 1 }], [peak, bee])
    expect(use).toHaveLength(1)
    const q = run(use, new Map(), 12, 1).find((x) => x.ch === '峯')!
    expect(q.word.id).toBe(peak.id); expect(q.form.zh).toBe('山峯'); expect(blankToks(q.form, q.ch)[1]).toEqual(['□', 'fēng', 'ㄈㄥ'])
  })
  it('never offers two characters that both write the same word', () => {
    const use = lookalikeSets([{ chars: ['峰', '峯', '蜂', '鋒'], lesson: 1 }], [peak, bee, edge])
    const seen = new Set<string>()
    for (let seed = 0; seed < 30; seed++) for (const q of run(use, new Map(), 12, seed)) {
      seen.add(q.ch); expect(q.options).toContain(q.ch); expect(new Set(q.options).size).toBe(q.options.length)
      if (q.ch === '峰') expect([...q.options].sort()).toEqual(['峰', '蜂', '鋒'].sort())
      if (q.ch === '峯') expect([...q.options].sort()).toEqual(['峯', '蜂', '鋒'].sort())
      if (q.ch === '蜂') expect(q.options).toHaveLength(4)
    }
    expect(seen.size).toBe(4)
    // With nothing else to choose from there is no question.
    expect(lookalikeSets([{ chars: ['峰', '峯'], lesson: 1 }], [peak])).toEqual([])
  })
  it('counts results per activity', () => {
    const e = (act: 'dictation' | 'lookalike', item: string, ok: boolean) => ({ k: 'drill', act, item, ok, id: eventId(1), t: 1, tz: 0 }) as LogEvent
    expect([...drillTally([e('lookalike', '土', true), e('lookalike', '土', false), e('dictation', '土', true)], 'lookalike')]).toEqual([['土', { n: 2, ok: 1 }]])
  })
})
