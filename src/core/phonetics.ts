/** Pinyin and Zhuyin, Taiwan conventions. Tone 1 is unmarked in Zhuyin; the neutral dot stands in front. */
const INITIALS: [string, string][] = [['zh', 'ㄓ'], ['ch', 'ㄔ'], ['sh', 'ㄕ'], ['b', 'ㄅ'], ['p', 'ㄆ'], ['m', 'ㄇ'], ['f', 'ㄈ'], ['d', 'ㄉ'], ['t', 'ㄊ'], ['n', 'ㄋ'], ['l', 'ㄌ'], ['g', 'ㄍ'], ['k', 'ㄎ'], ['h', 'ㄏ'], ['j', 'ㄐ'], ['q', 'ㄑ'], ['x', 'ㄒ'], ['r', 'ㄖ'], ['z', 'ㄗ'], ['c', 'ㄘ'], ['s', 'ㄙ']]
const FINALS: Record<string, string> = { a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ', ou: 'ㄡ', an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ', i: 'ㄧ', ia: 'ㄧㄚ', ie: 'ㄧㄝ', iao: 'ㄧㄠ', iu: 'ㄧㄡ', ian: 'ㄧㄢ', in: 'ㄧㄣ', iang: 'ㄧㄤ', ing: 'ㄧㄥ', u: 'ㄨ', ua: 'ㄨㄚ', uo: 'ㄨㄛ', uai: 'ㄨㄞ', ui: 'ㄨㄟ', uan: 'ㄨㄢ', un: 'ㄨㄣ', uang: 'ㄨㄤ', ong: 'ㄨㄥ', ü: 'ㄩ', üe: 'ㄩㄝ', üan: 'ㄩㄢ', ün: 'ㄩㄣ', iong: 'ㄩㄥ' }
const WHOLE: Record<string, string> = { yi: 'ㄧ', ya: 'ㄧㄚ', yo: 'ㄧㄛ', ye: 'ㄧㄝ', yai: 'ㄧㄞ', yao: 'ㄧㄠ', you: 'ㄧㄡ', yan: 'ㄧㄢ', yin: 'ㄧㄣ', yang: 'ㄧㄤ', ying: 'ㄧㄥ', yong: 'ㄩㄥ', yu: 'ㄩ', yue: 'ㄩㄝ', yuan: 'ㄩㄢ', yun: 'ㄩㄣ', wu: 'ㄨ', wa: 'ㄨㄚ', wo: 'ㄨㄛ', wai: 'ㄨㄞ', wei: 'ㄨㄟ', wan: 'ㄨㄢ', wen: 'ㄨㄣ', wang: 'ㄨㄤ', weng: 'ㄨㄥ', zhi: 'ㄓ', chi: 'ㄔ', shi: 'ㄕ', ri: 'ㄖ', zi: 'ㄗ', ci: 'ㄘ', si: 'ㄙ', er: 'ㄦ', a: 'ㄚ', o: 'ㄛ', e: 'ㄜ', ê: 'ㄝ', ai: 'ㄞ', ei: 'ㄟ', ao: 'ㄠ', ou: 'ㄡ', an: 'ㄢ', en: 'ㄣ', ang: 'ㄤ', eng: 'ㄥ' }

/** Toneless pinyin -> zhuyin without tone mark. */
export const SYLLABLES: ReadonlyMap<string, string> = (() => {
  const t = new Map(Object.entries(WHOLE))
  for (const [i, z] of INITIALS) for (const [f, fz] of Object.entries(FINALS)) {
    if ('jqx'.includes(i)) {
      if (f[0] === 'i') t.set(i + f, z + fz)
      else if (f[0] === 'ü') t.set(i + 'u' + f.slice(1), z + fz)
      continue
    }
    if (['zh', 'ch', 'sh', 'r', 'z', 'c', 's'].includes(i) && 'iü'.includes(f[0]!)) continue
    if ('bpmf'.includes(i) && (f === 'uo' || f[0] === 'ü')) continue
    if (f[0] === 'ü' && i !== 'n' && i !== 'l') continue
    if (!t.has(i + f)) t.set(i + f, z + fz)
  }
  return t
})()

export type Tone = 1 | 2 | 3 | 4 | 5
const MARKS: Record<string, Tone> = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 }
const ZMARK: Record<Tone, string> = { 1: '', 2: 'ˊ', 3: 'ˇ', 4: 'ˋ', 5: '˙' }

/** "xué" -> ["xue", 2]; no mark -> neutral (5) */
export function splitTone(syl: string): [string, Tone] {
  let tone: Tone = 5, out = ''
  for (const c of syl.toLowerCase().normalize('NFD')) { const m = MARKS[c]; if (m) tone = m; else out += c }
  return [out.normalize('NFC'), tone]
}

export function toZhuyin(syl: string): string | null {
  const [b, t] = splitTone(syl)
  if (b.endsWith('r') && !SYLLABLES.has(b) && SYLLABLES.has(b.slice(0, -1))) return toZhuyin(syl.slice(0, -1)) + 'ㄦ'
  const z = SYLLABLES.get(b)
  return z === undefined ? null : t === 5 ? '˙' + z : z + ZMARK[t]
}

/** Tone of a zhuyin syllable as stored in the content. */
export function zhuyinTone(z: string): Tone {
  return z.startsWith('˙') ? 5 : z.includes('ˊ') ? 2 : z.includes('ˇ') ? 3 : z.includes('ˋ') ? 4 : 1
}

/** Add a tone mark: ("xue", 2) -> "xué". */
export function markTone(base: string, tone: Tone): string {
  if (tone === 5) return base
  const m = Object.entries(MARKS).find(([, t]) => t === tone)![0]
  const i = /[aeê]/.test(base) ? base.search(/[aeê]/) : base.includes('ou') ? base.indexOf('o') : Math.max(...['i', 'o', 'u', 'ü'].map((v) => base.lastIndexOf(v)))
  return (base.slice(0, i + 1) + m + base.slice(i + 1)).normalize('NFC')
}

/** Compare typed pinyin ("tong2xue2", "tóng xué", "tongxue") with syllables. Returns 'exact', 'tones' (only tones wrong or missing) or 'no'. */
export function comparePinyin(typed: string, target: string[]): 'exact' | 'tones' | 'no' {
  const clean = (s: string) => s.toLowerCase().normalize('NFC').replace(/v|u:/g, 'ü').replace(/[\s'’.,!?;:，。！？-]/g, '')
  const t = clean(typed)
  const base = target.map((s) => splitTone(s)[0]).join('')
  const strip = (s: string) => [...s.normalize('NFD')].filter((c) => !(c in MARKS)).join('').normalize('NFC').replace(/[1-5]/g, '')
  if (strip(t) !== base) return 'no'
  if (t === clean(target.join(''))) return 'exact'
  const digits = target.map((s) => { const [b, n] = splitTone(s); return n === 5 ? `${b}[5]?` : `${b}${n}` }).join('')
  return new RegExp(`^${digits}$`).test(t) ? 'exact' : 'tones'
}
