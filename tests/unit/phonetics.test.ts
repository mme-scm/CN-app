import { describe, expect, it } from 'vitest'
import { comparePinyin, markTone, splitTone, SYLLABLES, toZhuyin, zhuyinTone, type Tone } from '../../src/core/phonetics'
import { MOE_SYLLABLES } from '../fixtures/syllables'

/**
 * Expected values: the syllable table comes from the dictionary data of the Ministry of Education (see the fixture).
 * The tone rules below are written out a second time from the Hanyu Pinyin orthography, in another form than in the code.
 */
const TONES: Tone[] = [1, 2, 3, 4, 5]
const VOWELS: Record<string, string> = { a: 'āáǎàa', e: 'ēéěèe', i: 'īíǐìi', o: 'ōóǒòo', u: 'ūúǔùu', ü: 'ǖǘǚǜü' }
const E_HAT = ['e\u0302\u0304', '\u1ebf', 'e\u0302\u030c', '\u1ec1', 'ê'].map((x) => x.normalize('NFC'))
/** a and e always take the mark, then o; otherwise (only i, u, ü left) the last vowel. */
function pinyin(base: string, tone: Tone): string {
  if (base === 'ê') return E_HAT[tone - 1]!
  const v = ['a', 'e', 'o'].find((x) => base.includes(x)) ?? [...base].filter((x) => 'iuü'.includes(x)).pop()!
  const i = base.lastIndexOf(v)
  return base.slice(0, i) + VOWELS[v]![tone - 1] + base.slice(i + 1)
}
const zhuyin = (base: string, tone: Tone) => ({ 1: base, 2: `${base}ˊ`, 3: `${base}ˇ`, 4: `${base}ˋ`, 5: `˙${base}` })[tone]

describe('every syllable of the Ministry dictionaries', () => {
  it('has a plausible table: 413 syllables, both columns without duplicates', () => {
    expect(MOE_SYLLABLES).toHaveLength(413)
    expect(new Set(MOE_SYLLABLES.map(([z]) => z)).size).toBe(413)
    expect(new Set(MOE_SYLLABLES.map(([, p]) => p)).size).toBe(413)
  })
  it('converts to Zhuyin in all five tones', () => {
    const wrong = MOE_SYLLABLES.flatMap(([z, p]) => TONES.map((n) => [pinyin(p, n), toZhuyin(pinyin(p, n)), zhuyin(z, n)] as const)).filter(([, got, want]) => got !== want)
    expect(wrong).toEqual([])
  })
  it('converts back: no other Pinyin syllable shares its Zhuyin', () => {
    const back = new Map<string, string[]>()
    for (const [p, z] of SYLLABLES) back.set(z, [...(back.get(z) ?? []), p])
    expect(MOE_SYLLABLES.filter(([z, p]) => back.get(z)?.join() !== p)).toEqual([])
  })
  it('takes the tone mark on the right letter, and gives it back', () => {
    const wrong = MOE_SYLLABLES.flatMap(([, p]) => TONES.flatMap((n) => {
      const s = markTone(p, n), [b, k] = splitTone(s)
      return s === pinyin(p, n) && b === p && k === n ? [] : [[p, n, s, b, k]]
    }))
    expect(wrong).toEqual([])
  })
  it('reads the tone from Zhuyin', () => {
    expect(MOE_SYLLABLES.flatMap(([z]) => TONES.filter((n) => zhuyinTone(zhuyin(z, n)) !== n).map((n) => zhuyin(z, n)))).toEqual([])
  })
})

describe('edge cases, readings as the Ministry writes them', () => {
  it.each([
    ['nǚ', 'ㄋㄩˇ'], ['lǜ', 'ㄌㄩˋ'], ['lüè', 'ㄌㄩㄝˋ'], ['nüè', 'ㄋㄩㄝˋ'], ['jú', 'ㄐㄩˊ'], ['què', 'ㄑㄩㄝˋ'], ['xùn', 'ㄒㄩㄣˋ'], ['quán', 'ㄑㄩㄢˊ'], ['yuán', 'ㄩㄢˊ'], ['yún', 'ㄩㄣˊ'], ['lù', 'ㄌㄨˋ'], ['nù', 'ㄋㄨˋ'], ['zhù', 'ㄓㄨˋ'],
  ])('ü: %s = %s', (p, z) => expect(toZhuyin(p)).toBe(z))
  it.each([
    ['yō', 'ㄧㄛ'], ['yái', 'ㄧㄞˊ'], ['lo', '˙ㄌㄛ'], ['ó', 'ㄛˊ'], ['éi', 'ㄟˊ'], ['ề', 'ㄝˋ'], ['ér', 'ㄦˊ'], ['wēng', 'ㄨㄥ'], ['zhōng', 'ㄓㄨㄥ'], ['yòng', 'ㄩㄥˋ'], ['xióng', 'ㄒㄩㄥˊ'], ['bō', 'ㄅㄛ'], ['duō', 'ㄉㄨㄛ'], ['shì', 'ㄕˋ'], ['zǐ', 'ㄗˇ'], ['rì', 'ㄖˋ'],
  ])('rare and whole syllables: %s = %s', (p, z) => expect(toZhuyin(p)).toBe(z))
  it.each([['de', '˙ㄉㄜ'], ['zi', '˙ㄗ'], ['men', '˙ㄇㄣ'], ['me', '˙ㄇㄜ']])('neutral tone: the dot stands first, %s = %s', (p, z) => { expect(toZhuyin(p)).toBe(z); expect(zhuyinTone(z)).toBe(5) })
  it.each([['huār', 'ㄏㄨㄚㄦ'], ['wánr', 'ㄨㄢˊㄦ'], ['diǎnr', 'ㄉㄧㄢˇㄦ'], ['zhèr', 'ㄓㄜˋㄦ'], ['nǎr', 'ㄋㄚˇㄦ'], ['zìr', 'ㄗˋㄦ']])('erhua: ㄦ follows the tone mark, %s = %s', (p, z) => expect(toZhuyin(p)).toBe(z))
  it.each([
    ['liu', 2, 'liú'], ['jiu', 3, 'jiǔ'], ['gui', 4, 'guì'], ['shui', 3, 'shuǐ'], ['dou', 1, 'dōu'], ['hao', 3, 'hǎo'], ['lüe', 4, 'lüè'], ['xue', 2, 'xué'], ['duo', 1, 'duō'], ['xiong', 2, 'xióng'], ['zhuang', 1, 'zhuāng'], ['kuai', 4, 'kuài'], ['nü', 3, 'nǚ'], ['yi', 1, 'yī'], ['er', 2, 'ér'], ['zi', 5, 'zi'],
  ] as [string, Tone, string][])('tone mark placement: %s + %i = %s', (b, n, p) => expect(markTone(b, n)).toBe(p))
  it('accepts capitals and decomposed accents', () => { expect(toZhuyin('Xué')).toBe('ㄒㄩㄝˊ'); expect(toZhuyin('nü\u030c')).toBe('ㄋㄩˇ') })
  it('refuses what is not Pinyin', () => { for (const x of ['', 'xx', 'q', 'hello', 'vu']) expect(toZhuyin(x)).toBeNull() })
})

describe('comparePinyin', () => {
  const word = ['xuě', 'huā'], neutral = ['yǐ', 'zi'], umlaut = ['nǚ', 'lüè']
  it.each([
    ['xuě huā', word, 'exact'], ['xuěhuā', word, 'exact'], ['xue3hua1', word, 'exact'], ['Xue3 Hua1', word, 'exact'], ['xuehua', word, 'tones'], ['xue2 hua1', word, 'tones'], ['xue3 hua', word, 'tones'], ['xie3 hua1', word, 'no'], ['xue3', word, 'no'], ['', word, 'no'],
    ['yi3zi', neutral, 'exact'], ['yi3 zi5', neutral, 'exact'], ['yi3 zi3', neutral, 'tones'], ['nv3 lve4', umlaut, 'exact'], ['nu:3 lu:e4', umlaut, 'exact'], ['nü3lüe4', umlaut, 'exact'], ['nu3 lue4', umlaut, 'no'], ["xi1'an1", ['xī', 'ān'], 'exact'], ['xian1', ['xī', 'ān'], 'tones'],
  ] as [string, string[], string][])('%s against %j: %s', (typed, target, want) => expect(comparePinyin(typed, target)).toBe(want))
})
