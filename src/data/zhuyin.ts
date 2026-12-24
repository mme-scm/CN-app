/**
 * Zhuyin reference. Not from the textbook: written for the app, marked `source: 'agent'` on every item so that it can
 * be found and replaced. Facts only. Shown as data; interface words are in src/strings.ts.
 */
export interface FromAgent { source: 'agent' }
const agent = <T extends object>(items: T[]): (T & FromAgent)[] => items.map((x) => ({ ...x, source: 'agent' }))

/** The 37 symbols in dictionary order with their Pinyin value. The first 21 are the initials. */
export interface ZhuyinSymbol { z: string; pinyin: string }
export const ZHUYIN_SYMBOLS = agent<ZhuyinSymbol>([
  { z: 'ㄅ', pinyin: 'b' }, { z: 'ㄆ', pinyin: 'p' }, { z: 'ㄇ', pinyin: 'm' }, { z: 'ㄈ', pinyin: 'f' },
  { z: 'ㄉ', pinyin: 'd' }, { z: 'ㄊ', pinyin: 't' }, { z: 'ㄋ', pinyin: 'n' }, { z: 'ㄌ', pinyin: 'l' },
  { z: 'ㄍ', pinyin: 'g' }, { z: 'ㄎ', pinyin: 'k' }, { z: 'ㄏ', pinyin: 'h' },
  { z: 'ㄐ', pinyin: 'j' }, { z: 'ㄑ', pinyin: 'q' }, { z: 'ㄒ', pinyin: 'x' },
  { z: 'ㄓ', pinyin: 'zh' }, { z: 'ㄔ', pinyin: 'ch' }, { z: 'ㄕ', pinyin: 'sh' }, { z: 'ㄖ', pinyin: 'r' },
  { z: 'ㄗ', pinyin: 'z' }, { z: 'ㄘ', pinyin: 'c' }, { z: 'ㄙ', pinyin: 's' },
  { z: 'ㄧ', pinyin: 'i' }, { z: 'ㄨ', pinyin: 'u' }, { z: 'ㄩ', pinyin: 'ü' },
  { z: 'ㄚ', pinyin: 'a' }, { z: 'ㄛ', pinyin: 'o' }, { z: 'ㄜ', pinyin: 'e' }, { z: 'ㄝ', pinyin: 'ê' },
  { z: 'ㄞ', pinyin: 'ai' }, { z: 'ㄟ', pinyin: 'ei' }, { z: 'ㄠ', pinyin: 'ao' }, { z: 'ㄡ', pinyin: 'ou' },
  { z: 'ㄢ', pinyin: 'an' }, { z: 'ㄣ', pinyin: 'en' }, { z: 'ㄤ', pinyin: 'ang' }, { z: 'ㄥ', pinyin: 'eng' }, { z: 'ㄦ', pinyin: 'er' },
])

/** Teaching order for someone who reads Pinyin: initials by place of articulation, medials, tone marks, finals. */
export interface ZhuyinGroup { id: string; items: string[] }
export const ZHUYIN_GROUPS = agent<ZhuyinGroup>([
  { id: 'labial', items: ['ㄅ', 'ㄆ', 'ㄇ', 'ㄈ'] },
  { id: 'alveolar', items: ['ㄉ', 'ㄊ', 'ㄋ', 'ㄌ'] },
  { id: 'velar', items: ['ㄍ', 'ㄎ', 'ㄏ'] },
  { id: 'palatal', items: ['ㄐ', 'ㄑ', 'ㄒ'] },
  { id: 'retroflex', items: ['ㄓ', 'ㄔ', 'ㄕ', 'ㄖ'] },
  { id: 'dental', items: ['ㄗ', 'ㄘ', 'ㄙ'] },
  { id: 'medial', items: ['ㄧ', 'ㄨ', 'ㄩ'] },
  { id: 'tone', items: ['tone:ˉ', 'tone:ˊ', 'tone:ˇ', 'tone:ˋ', 'tone:˙'] },
  { id: 'vowel', items: ['ㄚ', 'ㄛ', 'ㄜ', 'ㄝ'] },
  { id: 'diphthong', items: ['ㄞ', 'ㄟ', 'ㄠ', 'ㄡ'] },
  { id: 'nasal', items: ['ㄢ', 'ㄣ', 'ㄤ', 'ㄥ', 'ㄦ'] },
])

/** Tone marks on one syllable. */
export interface ZhuyinTone { item: string; zhuyin: string; pinyin: string }
export const ZHUYIN_TONES = agent<ZhuyinTone>([
  { item: 'tone:ˉ', zhuyin: 'ㄇㄚ', pinyin: 'mā' }, { item: 'tone:ˊ', zhuyin: 'ㄇㄚˊ', pinyin: 'má' }, { item: 'tone:ˇ', zhuyin: 'ㄇㄚˇ', pinyin: 'mǎ' },
  { item: 'tone:ˋ', zhuyin: 'ㄇㄚˋ', pinyin: 'mà' }, { item: 'tone:˙', zhuyin: '˙ㄇㄚ', pinyin: 'ma' },
])

/** Finals whose Pinyin differs with and without an initial. */
export interface ZhuyinFinal { z: string; alone: string; after: string }
export const ZHUYIN_FINALS = agent<ZhuyinFinal>([
  { z: 'ㄧ', alone: 'yi', after: '-i' }, { z: 'ㄧㄝ', alone: 'ye', after: '-ie' }, { z: 'ㄧㄡ', alone: 'you', after: '-iu' }, { z: 'ㄧㄢ', alone: 'yan', after: '-ian' },
  { z: 'ㄧㄣ', alone: 'yin', after: '-in' }, { z: 'ㄧㄥ', alone: 'ying', after: '-ing' },
  { z: 'ㄨ', alone: 'wu', after: '-u' }, { z: 'ㄨㄛ', alone: 'wo', after: '-uo' }, { z: 'ㄨㄟ', alone: 'wei', after: '-ui' }, { z: 'ㄨㄣ', alone: 'wen', after: '-un' }, { z: 'ㄨㄥ', alone: 'weng', after: '-ong' },
  { z: 'ㄩ', alone: 'yu', after: '-ü' }, { z: 'ㄩㄝ', alone: 'yue', after: '-üe' }, { z: 'ㄩㄢ', alone: 'yuan', after: '-üan' }, { z: 'ㄩㄣ', alone: 'yun', after: '-ün' }, { z: 'ㄩㄥ', alone: 'yong', after: '-iong' },
])

/** Whole syllables whose spelling does not follow from the symbols. */
export interface ZhuyinSpelling { set: 'alone' | 'jqx' | 'bpmf'; z: string; pinyin: string }
export const ZHUYIN_SPELLINGS = agent<ZhuyinSpelling>([
  { set: 'alone', z: 'ㄓ', pinyin: 'zhi' }, { set: 'alone', z: 'ㄔ', pinyin: 'chi' }, { set: 'alone', z: 'ㄕ', pinyin: 'shi' }, { set: 'alone', z: 'ㄖ', pinyin: 'ri' },
  { set: 'alone', z: 'ㄗ', pinyin: 'zi' }, { set: 'alone', z: 'ㄘ', pinyin: 'ci' }, { set: 'alone', z: 'ㄙ', pinyin: 'si' },
  { set: 'jqx', z: 'ㄐㄩ', pinyin: 'ju' }, { set: 'jqx', z: 'ㄑㄩ', pinyin: 'qu' }, { set: 'jqx', z: 'ㄒㄩ', pinyin: 'xu' },
  { set: 'bpmf', z: 'ㄅㄛ', pinyin: 'bo' }, { set: 'bpmf', z: 'ㄆㄛ', pinyin: 'po' }, { set: 'bpmf', z: 'ㄇㄛ', pinyin: 'mo' }, { set: 'bpmf', z: 'ㄈㄛ', pinyin: 'fo' },
])

/** Standard Zhuyin keyboard of Taiwan, row by row, with the physical key. Its columns run ㄅㄆㄇㄈ, ㄉㄊㄋㄌ, … */
export interface ZhuyinKey { row: number; code: string; z: string }
const row = (n: number, keys: string): ZhuyinKey[] => keys.split(' ').map((k) => { const [code, z] = k.split('=') as [string, string]; return { row: n, code, z } })
export const ZHUYIN_KEYS = agent<ZhuyinKey>([
  ...row(0, 'Digit1=ㄅ Digit2=ㄉ Digit3=ˇ Digit4=ˋ Digit5=ㄓ Digit6=ˊ Digit7=˙ Digit8=ㄚ Digit9=ㄞ Digit0=ㄢ Minus=ㄦ'),
  ...row(1, 'KeyQ=ㄆ KeyW=ㄊ KeyE=ㄍ KeyR=ㄐ KeyT=ㄔ KeyY=ㄗ KeyU=ㄧ KeyI=ㄛ KeyO=ㄟ KeyP=ㄣ'),
  ...row(2, 'KeyA=ㄇ KeyS=ㄋ KeyD=ㄎ KeyF=ㄑ KeyG=ㄕ KeyH=ㄘ KeyJ=ㄨ KeyK=ㄜ KeyL=ㄠ Semicolon=ㄤ'),
  ...row(3, 'KeyZ=ㄈ KeyX=ㄌ KeyC=ㄏ KeyV=ㄒ KeyB=ㄖ KeyN=ㄙ KeyM=ㄩ Comma=ㄝ Period=ㄡ Slash=ㄥ'),
])
