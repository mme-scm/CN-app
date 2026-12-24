/**
 * Synthetic material for tests and development. None of it comes from a textbook: animal and nature words,
 * invented sentences, and generated tones instead of speech. Strokes come from the taiwan-strokes package
 * (Ministry of Education, R.O.C., CC BY-NC-ND 3.0 TW), read from node_modules and never committed.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { splitTone, toZhuyin } from '../../src/core/phonetics'
import { ZHUYIN_FINALS, ZHUYIN_SYMBOLS } from '../../src/data/zhuyin'
import type { AudioIndex, Lesson, Manifest, ManifestFile, Sentence, StrokePack, Tok, Word } from '../../src/core/types'

const W: [number, number, string, string, string, string, boolean][] = [
  // lesson, part, word, pinyin, pos, gloss, write
  [1, 1, '犀牛', 'xī niú', 'N', 'rhinoceros', false], [1, 1, '竹子', 'zhú zi', 'N', 'bamboo', true], [1, 1, '沙漠', 'shā mò', 'N', 'desert', true],
  [1, 1, '山羊', 'shān yáng', 'N', 'goat', true], [1, 2, '海豚', 'hǎi tún', 'N', 'dolphin', false], [1, 2, '石頭', 'shí tóu', 'N', 'stone', true],
  [1, 2, '田', 'tián', 'N', 'field (rice paddy)', true], [1, 2, '松鼠', 'sōng shǔ', 'N', 'squirrel', false], [1, 3, '影子', 'yǐng zi', 'N', 'shadow', false],
  [1, 3, '土', 'tǔ', 'N', 'soil', true], [1, 3, '螞蟻', 'mǎ yǐ', 'N', 'ant', false], [1, 3, '瀑布', 'pù bù', 'N', 'waterfall', false],
  [2, 1, '士兵', 'shì bīng', 'N', 'soldier', true], [2, 1, '貝殼', 'bèi ké', 'N', 'seashell', false], [2, 1, '蜻蜓', 'qīng tíng', 'N', 'dragonfly', false], [2, 2, '末', 'mò', 'N', 'tip; end', true], [2, 2, '未', 'wèi', 'Adv', 'not yet (literary)', true],
]
const S: [number, number, string, string, string, string][] = [
  // lesson, part, word it illustrates, sentence, pinyin per syllable, English
  [1, 1, '犀牛', '犀牛躲在竹子後面。', 'xī niú duǒ zài zhú zi hòu miàn', 'The rhinoceros hides behind the bamboo.'],
  [1, 1, '沙漠', '沙漠裡沒有海豚。', 'shā mò lǐ méi yǒu hǎi tún', 'There are no dolphins in the desert.'],
  [1, 2, '石頭', '山羊站在石頭上。', 'shān yáng zhàn zài shí tóu shàng', 'The goat stands on a stone.'],
  [1, 3, '影子', '松鼠怕自己的影子。', 'sōng shǔ pà zì jǐ de yǐng zi', 'The squirrel is afraid of its own shadow.'],
  [2, 1, '貝殼', '士兵撿到一個貝殼。', 'shì bīng jiǎn dào yí ge bèi ké', 'The soldier found a seashell.'],
]
const D: [string, string, string, string][] = [
  ['犀牛', 'Xīniú', '你看，那隻松鼠在搬石頭！', 'nǐ kàn nà zhī sōng shǔ zài bān shí tóu'], ['山羊', 'Shānyáng', '石頭比牠還重呢。', 'shí tóu bǐ tā hái zhòng ne'],
  ['犀牛', 'Xīniú', '牠要蓋一座瀑布嗎？', 'tā yào gài yí zuò pù bù ma'], ['山羊', 'Shānyáng', '不，牠在蓋影子的家。', 'bù tā zài gài yǐng zi de jiā'],
]
const DE = ['Look, that squirrel is moving stones!', 'The stone is heavier than it is.', 'Is it building a waterfall?', 'No, it is building a home for shadows.']

const han = /[\u3400-\u9fff]/
export function toks(zh: string, py: string): Tok[] {
  const syl = py.split(/\s+/); let i = 0; const out: Tok[] = []
  for (const c of zh) { if (han.test(c)) { const p = syl[i++]!; out.push([c, p, toZhuyin(p)!]) } else out.push(c) }
  if (i !== syl.length) throw new Error(`fixture: ${zh}`)
  return out
}

/** Mono 16-bit WAV whose pitch follows the tones, so tone training and pitch tracking have something real to chew on. */
export function toneWav(syllables: string[], base = 200, rate = 16000): { bytes: Buffer; ms: number } {
  const dur = 0.32, gap = 0.04, n = Math.round((dur + gap) * rate), pcm = new Float64Array(n * syllables.length + 1600)
  const shape: Record<number, (x: number) => number> = { 1: () => 1.35, 2: (x) => 0.95 + 0.4 * x, 3: (x) => 0.9 - 0.35 * Math.sin(Math.PI * Math.min(1, x * 1.15)), 4: (x) => 1.4 - 0.65 * x, 5: () => 0.9 }
  syllables.forEach((s, k) => {
    const f = shape[splitTone(s)[1]]!; let ph = 0
    for (let i = 0; i < dur * rate; i++) {
      const x = i / (dur * rate); ph += (2 * Math.PI * base * f(x)) / rate
      const env = Math.min(1, x * 12, (1 - x) * 12)
      pcm[800 + k * n + i] = env * 0.35 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.3 * Math.sin(3 * ph))
    }
  })
  const b = Buffer.alloc(44 + pcm.length * 2)
  b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(pcm.length * 2, 40)
  pcm.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32000), 44 + i * 2))
  return { bytes: b, ms: Math.round((pcm.length / rate) * 1000) }
}

const strokes = (c: string) => JSON.parse(readFileSync(join(import.meta.dirname, '../../node_modules/taiwan-strokes/data', `${c}.json`), 'utf8'))

/** path in the materials repository -> bytes */
export function makeLibrary({ audio = true } = {}): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  const put = (path: string, data: Buffer | object): ManifestFile => {
    const b = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data)); files.set(path, b)
    return { path, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }
  }
  const manifest: Manifest = { schema: 1, version: 'fixture-1', lessons: [], lookalikes: put('content/lookalikes.json', [{ chars: ['土', '士'], lesson: 2 }, { chars: ['未', '末'], lesson: 2 }]) }
  for (const n of [1, 2]) {
    const sentences: Sentence[] = [], words: Word[] = [], clips: [string, string][] = []
    const id = (part: number, zh: string) => `1.0${n}.${part}.${zh}`
    for (const [, part, w, zh, py, en] of S.filter((s) => s[0] === n)) { sentences.push({ id: `${id(part, w)}.x1`, zh, toks: toks(zh, py), py, pyGen: false, en, spk: null }); clips.push([`${id(part, w)}.x1`, py]) }
    W.filter((w) => w[0] === n).forEach(([, part, zh, py, pos, en, write], i) => {
      words.push({ id: id(part, zh), vol: 1, lesson: n, part, order: i + 1, group: 'main', write, zh, forms: [{ zh, toks: toks(zh, py) }], py: py.replace(/ /g, ''), pos, en, ex: sentences.filter((s) => s.id === `${id(part, zh)}.x1`).map((s) => s.id), verified: true })
      clips.push([id(part, zh), py])
    })
    const texts: Lesson['texts'] = []
    if (n === 1) {
      D.forEach(([spk, spkPy, zh, py], i) => { sentences.push({ id: `1.01.1.d${i + 1}`, zh, toks: toks(zh, py), py, pyGen: false, en: null, spk, spkPy }); clips.push([`1.01.1.d${i + 1}`, py]) })
      texts.push({ id: '1.01.1.d', kind: 'dialogue', part: 1, track: '01-1-1', title: null, scene: { zh: '在河邊', en: 'At the river' }, turns: D.map(([spk], i) => ({ spk, sents: [`1.01.1.d${i + 1}`], en: DE[i]! })) })
    }
    const lesson: Lesson = {
      vol: 1, lesson: n, title: n === 1 ? { zh: '河邊的動物', en: 'Animals by the River', toks: toks('河邊的動物', 'hé biān de dòng wù') } : { zh: '海邊', en: 'The Seaside', toks: toks('海邊', 'hǎi biān') }, complete: n === 1, words, sentences, texts,
      grammar: n === 1 ? [{ id: '1.01.1.g1', part: 1, num: 'I', title: 'Location with 在', expl: 'A place word follows the verb.', sections: [{ num: null, title: null, expl: null, tables: [[['S', '在', 'Place'], ['犀牛', '在', '河邊。'], ['en:', 'The rhinoceros is by the river.']]], examples: [{ n: 1, sents: ['1.01.2.石頭.x1'] }] }] }] : [],
    }
    // Lesson 1 also carries one clip per Zhuyin symbol (zy.) and per compound final (fin.).
    if (n === 1) for (const z of [...ZHUYIN_SYMBOLS.map((x) => x.z), ...ZHUYIN_FINALS.map((x) => x.z).filter((x) => x.length > 1)]) clips.push([`${z.length > 1 ? 'fin' : 'zy'}.${z}`, 'ā'])
    const pack: StrokePack = {}
    for (const w of words) for (const c of w.zh) pack[c] = strokes(c)
    let o = 0; const parts: Buffer[] = [], index: AudioIndex = { lesson: n, mime: 'audio/wav', clips: {} }
    for (const [cid, py] of clips) { const { bytes, ms } = toneWav(py.split(' ')); index.clips[cid] = { o, n: bytes.length, ms, src: 'synthetic' }; o += bytes.length; parts.push(bytes) }
    const nn = `L0${n}`
    manifest.lessons.push({ vol: 1, lesson: n, title: lesson.title.zh, titleEn: lesson.title.en, complete: lesson.complete, words: words.length, data: put(`content/lessons/${nn}.json`, lesson), strokes: put(`content/strokes/${nn}.json`, pack), audioIndex: audio ? put(`content/audio/${nn}.json`, index) : null, audio: audio ? put(`content/audio/${nn}.bin`, Buffer.concat(parts)) : null })
  }
  files.set('content/manifest.json', Buffer.from(JSON.stringify(manifest)))
  return files
}
