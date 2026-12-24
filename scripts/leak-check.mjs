/**
 * Fails when study material or a secret could be published with this repository.
 *
 *   npm run leak-check                                   heuristics only (what CI can do)
 *   npm run leak-check -- --materials ../CN-materials    also compares with the real material; run this before pushing
 *
 * Looks at tracked, staged and untracked (not ignored) files, at every version of every file on all branches, at commit
 * messages, and at dist/. Findings never quote the material: CI logs of a public repository are public.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const option = (name) => { const i = args.indexOf(name); if (i < 0) return null; if (!args[i + 1]) die(`${name} needs a path`); return resolve(args[i + 1]) }
const root = option('--root') ?? resolve(import.meta.dirname, '..')
const materials = option('--materials')

const MAX_BYTES = 400_000
const MAX_IMAGE_BYTES = 40_000
const FORBIDDEN = /\.(pdf|epub|djvu|docx?|pptx?|xlsx?|odt|apkg|colpkg|anki2\w*|db|sqlite3?|mp3|m4a|m4b|aac|wav|ogg|oga|opus|flac|aiff?|wma|mp4|m4v|mov|webm|mkv|zip|7z|rar|tar|t?gz|bz2|xz|zst|tiff?|bmp|heic|psd|bin|jsonl)$/i
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|ico)$/i
/** Renamed files give themselves away by their first bytes. */
const MP3 = ['\xff\xfb', '\xff\xfa', '\xff\xf3', '\xff\xf2'], AAC = ['\xff\xf1', '\xff\xf9']
const MAGIC = [...[...MP3, ...AAC].map((m) => [m, 0]), ['%PDF-', 0], ['ID3', 0], ['OggS', 0], ['fLaC', 0], ['WAVE', 8], ['ftyp', 4], ['SQLite format 3', 0], ['PK\x03\x04', 0], ['Rar!', 0], ['7z\xbc\xaf', 0], ['\x1f\x8b', 0]]
const SECRETS = [/github_pat_[A-Za-z0-9_]{16,}/, /gh[pousr]_[A-Za-z0-9]{16,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /AKIA[0-9A-Z]{16}/]

/** Data written as base64 (or hexadecimal) inside a text file may not be larger than this. */
const MAX_PACKED_BYTES = 4_000

/** More Chinese characters than this in one file need a reason below. Zhuyin symbols do not count: they are not Han characters. */
const HAN_LIMIT = 60
const HAN_ALLOWED = [
  { path: /^tests\/fixtures\/library\.ts$/, max: 250, why: 'invented words and sentences for tests' },
  { path: /^tests\/(unit|e2e)\/[\w.-]+\.ts$/, max: 150, why: 'words of the invented fixtures and single characters' },
  { path: /^src\/data\/\w+\.ts$/, max: 100, why: 'reference content written for the app (marked source: agent)' },
  { path: /^dist\/assets\/[\w.-]+\.js$/, max: 200, why: 'the same, built' },
]

const findings = []
const report = (where, what) => { const line = `${where}: ${what}`; if (!findings.includes(line)) findings.push(line) }
function die(message) { console.error(`leak-check: ${message}`); process.exit(2) }
const git = (...a) => execFileSync('git', ['-C', root, ...a], { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] })
const list = (b) => b.toString('utf8').split('\0').filter(Boolean)

/* ---------- readings ---------- */
/** Letters without tones and case, everything else as it is. Keeps the length, so that positions stay right. */
const flat = (s) => s.replace(/[\u00c0-\u024f\u1e00-\u1eff]/g, (c) => c.normalize('NFD')[0]).replace(/[\uff21-\uff3a\uff41-\uff5a]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\u0251/g, 'a').replace(/\u0261/g, 'g').replace(/[A-Z]/g, (c) => c.toLowerCase())
const LATIN = /[a-z]+/g, ZHUYIN = /[\u3105-\u312f\u31a0-\u31bf]+/g
/** ü is written as v in many places. */
const latin = (s) => flat(s).match(LATIN)?.join('').replaceAll('v', 'u') ?? '', zhuyin = (s) => s.match(ZHUYIN)?.join('') ?? ''

/* ---------- what the material contains ---------- */
const han = /\p{Script=Han}/u, runs = /\p{Script=Han}{6,}/gu
const plain = (s) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()
/** Chinese characters, English letters, letters of a reading (four or five syllables). */
const N = 6, GLOSS = 25, READING = 12
/** Longest text that is looked up as a word, and the shortest that counts alone if it is a whole sentence. */
const WORD = 5, SENTENCE = 4
/**
 * So many words together with their meaning or reading are a word list of the book; fewer are everyday words. A single
 * character with only its reading, or only its meaning, is a fact from any dictionary and counts for a quarter.
 * So many words of two or more characters are a list even without anything else.
 */
const WORDS = 5, BARE_WORDS = 10
/** Too common in program text to say anything about a word. */
const COMMON = new Set('the and for with that this from not one are was has its into out off who what when where which how can will you your her his him she they them our all any some use used also very more most only like than then there here new old day time name number word read write listen show say see look get put make let set way have had been being about someone something'.split(' '))

const chinese = new Set(), glosses = new Map(), readings = new Set(), sentences = new Set()
/** word -> its readings and the words that explain it; reading -> the same entries */
const words = new Map(), byReading = new Map()
const syllables = new Set(), maybeReadings = new Set()

function learn(value) {
  if (typeof value === 'string') {
    for (const [run] of value.matchAll(runs)) { const c = [...run]; for (let i = 0; i + N <= c.length; i++) chinese.add(c.slice(i, i + N).join('')) }
    const s = plain(value)
    if (s.length >= GLOSS && s.includes(' ') && /[a-z]{3}/.test(s)) { const k = s.slice(0, GLOSS); glosses.set(k, [...(glosses.get(k) ?? []), s]) }
    if (!han.test(value) && value.length >= READING) maybeReadings.add(value)
  } else if (Array.isArray(value)) {
    value.forEach(learn)
    const t = readingsOf(value)
    if (t) { maybeReadings.add(t.latin.join(' ')); maybeReadings.add(t.zhuyin.join(' ')); for (const x of t.latin) syllables.add(latin(x)) }
  } else if (value && typeof value === 'object') { for (const [k, v] of Object.entries(value)) { learn(k); learn(v) } learnWord(value) }
}
/** A list of [character, Pinyin, Zhuyin] with punctuation between them, as the lessons store it. */
function readingsOf(list) {
  const t = Array.isArray(list) ? list.filter((x) => typeof x !== 'string') : []
  return t.some((x) => han.test(x?.[0])) && t.every((x) => Array.isArray(x) && x.length === 3 && x.every((y) => typeof y === 'string')) ? { latin: t.map((x) => x[1]), zhuyin: t.map((x) => x[2]) } : null
}
function learnWord(o) {
  if (typeof o.zh !== 'string') return
  const zh = [...o.zh].filter((c) => han.test(c)).join(''), n = [...zh].length, toks = readingsOf(o.toks ?? o.forms?.[0]?.toks)
  if (!n || n > WORD) return
  // Anything said by a person or shown with its translation is a sentence; words have a part of speech.
  if (n >= SENTENCE && !('pos' in o) && /[。！？!?]/.test(o.zh)) sentences.add(zh)
  const e = words.get(zh) ?? { zh, n, read: new Set(), mean: new Set() }
  words.set(zh, e)
  for (const x of [typeof o.py === 'string' ? latin(o.py) : '', toks ? latin(toks.latin.join('')) : '', toks ? zhuyin(toks.zhuyin.join('')) : '']) if (x) e.read.add(x)
  if (typeof o.en === 'string') for (const w of flat(o.en).match(LATIN) ?? []) if (w.length > 2 && !COMMON.has(w)) e.mean.add(w)
}
/** After everything is known: what is made of syllables only is a reading, all other Latin text is English. */
function learnReadings() {
  const only = new RegExp(`^(?:(?:${[...syllables].filter(Boolean).sort((a, b) => b.length - a.length).join('|')})+r?)$`)
  for (const s of maybeReadings) {
    const z = zhuyin(s), l = /[a-z]/i.test(s) && (flat(s).match(LATIN) ?? []).every((w) => only.test(w.replaceAll('v', 'u'))) ? latin(s) : ''
    for (const x of [z, l]) for (let i = 0; i + READING <= x.length; i++) readings.add(x.slice(i, i + READING))
  }
  for (const e of words.values()) for (const x of e.read) byReading.set(x, [...(byReading.get(x) ?? []), e])
}
if (materials) {
  let n = 0
  for (const dir of ['content', 'raw']) {
    if (!existsSync(join(materials, dir))) continue
    for (const f of readdirSync(join(materials, dir), { recursive: true, withFileTypes: true })) if (f.isFile() && f.name.endsWith('.json')) { learn(JSON.parse(readFileSync(join(f.parentPath, f.name), 'utf8'))); n++ }
  }
  if (!n || !chinese.size) die(`no material found in ${materials} (expected content/ or raw/ with JSON files)`)
  learnReadings()
  console.log(`Material: ${n} files, ${chinese.size} runs of ${N} characters, ${[...glosses.values()].flat().length} longer texts, ${words.size} words and short texts, ${readings.size} pieces of readings`)
}

/* ---------- checks ---------- */
/** The text of a file, with the usual ways of writing characters differently undone. */
function text(b) {
  const s = b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b[0] === 0xfe && b[1] === 0xff ? Buffer.from(b.subarray(0, b.length & ~1)).swap16().toString('utf16le') : b.toString('utf8')
  const point = (h, radix = 16) => { const n = parseInt(h, radix); return n <= 0x10ffff ? String.fromCodePoint(n) : '' }
  const out = s.replace(/\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|&#x([0-9a-f]{1,6});|&#(\d{1,7});/gi, (_, a, b4, c, d) => (d ? point(d, 10) : point(a ?? b4 ?? c)))
    .replace(/(?:%[0-9a-f]{2}){3,}/gi, (m) => { try { return decodeURIComponent(m) } catch { return m } })
  return [out, ...packed(out).map((x) => x.toString('utf8')).filter((x) => !x.includes('\ufffd'))].join('\n').normalize('NFC')
}
/** What is written as base64, also when it is broken into lines or joined from several strings. Hexadecimal comes out as nonsense, but in full size. */
function packed(s) {
  const parts = []
  for (const m of s.matchAll(/[A-Za-z0-9+/_-]{40,}/g)) {
    const last = parts.at(-1), between = last && m.index - last.end <= 24 ? s.slice(last.end, m.index) : null
    if (between !== null && /^[^A-Za-z0-9=]*$/.test(between)) { last.text += m[0]; last.end = m.index + m[0].length } else parts.push({ text: m[0], end: m.index + m[0].length })
  }
  for (const p of parts) p.text += s.slice(p.end).match(/^[^A-Za-z0-9=]{0,24}([A-Za-z0-9+/_-]{1,39})(?==|["'`])/)?.[1] ?? '' // the last, shorter line
  return parts.filter((p) => p.text.length >= 64 && !/^[-_]+$/.test(p.text)).map((p) => Buffer.from(p.text.replaceAll('-', '+').replaceAll('_', '/'), 'base64'))
}
const known = (b) => { const head = b.subarray(0, 16).toString('latin1'); return MAGIC.some(([m, o]) => head.startsWith(m, o)) }
const hidden = (gram) => `${[...gram][0]}…` // enough to find the place, not enough to publish it

function checkText(where, s) {
  for (const p of SECRETS) if (p.test(s)) report(where, 'looks like an access token or key')
  if (!materials) return
  const lineAt = (i) => s.slice(0, i).split('\n').length
  // Characters in a row, and also with readings, quotes or line breaks between them, as in a list of tokens.
  const chars = [], at = []
  let i = 0
  for (const c of s) { if (han.test(c)) { if (at.length && i - at[at.length - 1] > 60) { chars.push(' '); at.push(i) } chars.push(c); at.push(i) } i += c.length }
  for (let k = 0; k + N <= chars.length; k++) { const g = chars.slice(k, k + N).join(''); if (chinese.has(g)) { report(where, `line ${lineAt(at[k])}: Chinese text that also occurs in the material (${hidden(g)})`); break } }
  checkReadings(where, s, lineAt)
  checkWords(where, s, lineAt)
  const p = plain(s)
  for (let k = 0; k + GLOSS <= p.length; k++) { const hit = glosses.get(p.slice(k, k + GLOSS))?.find((x) => p.startsWith(x, k)); if (hit) { report(where, `a text of ${hit.length} letters that also occurs in the material (${hit.slice(0, 6)}…)`); break } }
}
/** Sentences written only in Pinyin (with, without or with numbered tones) or Zhuyin, however they are divided. */
function checkReadings(where, s, lineAt) {
  const f = flat(s)
  for (const [kind, pattern] of [['Pinyin', LATIN], ['Zhuyin', ZHUYIN]]) {
    const at = []; let all = ''
    for (const m of f.matchAll(pattern)) { at.push([all.length, m.index]); all += m[0] }
    all = all.replaceAll('v', 'u')
    for (let k = 0; k + READING <= all.length; k++) if (readings.has(all.slice(k, k + READING))) { report(where, `line ${lineAt(at.findLast((x) => x[0] <= k)[1])}: a sentence of the material in ${kind} (${all.slice(k, k + 3)}…)`); break }
  }
}
/** Words of the material next to their meaning or reading. Short whole sentences count alone. */
function checkWords(where, s, lineAt) {
  const f = flat(s), found = new Map(), bare = new Set()
  const tokens = (pattern) => [...f.matchAll(pattern)].map((m) => ({ text: m[0].replaceAll('v', 'u'), raw: m[0], at: m.index, end: m.index + m[0].length }))
  const read = [...tokens(LATIN), ...tokens(ZHUYIN)].sort((a, b) => a.at - b.at)
  const firstAt = (pos) => { let lo = 0, hi = read.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (read[mid].at < pos) lo = mid + 1; else hi = mid } return lo }
  const near = (from, to) => read.slice(firstAt(from - 60), firstAt(to + 150))
  const explained = (e, list) => list.some((x) => e.mean.has(x.raw))
  /** Consecutive pieces that together are one of the readings: ni3 hao3, ["nǐ","ㄋㄧˇ"],["hǎo","ㄏㄠˇ"] */
  const pronounced = (e, list) => [LATIN, ZHUYIN].some((kind) => {
    const l = list.filter((x) => (kind === LATIN) === /[a-z]/.test(x.text))
    return l.some((_, i) => { let r = ''; for (let k = i; k < Math.min(l.length, i + WORD); k++) { if (k > i && l[k].at - l[k - 1].end > 24) return false; r += l[k].text; if (e.read.has(r)) return true } return false })
  })
  // Only what stands by itself, as in a list: common words are also part of any invented sentence.
  for (const m of s.matchAll(/\p{Script=Han}+/gu)) {
    if (sentences.has(m[0])) report(where, `line ${lineAt(m.index)}: a short sentence of the material (${hidden(m[0])})`)
    const e = words.get(m[0]), list = e ? near(m.index, m.index + m[0].length) : []
    if (!e || found.get(e)?.points === 1) continue
    if (e.n > 1) bare.add(e)
    const signs = Number(explained(e, list)) + Number(pronounced(e, list))
    if (signs) found.set(e, { at: m.index, points: e.n > 1 || signs > 1 ? 1 : .25 })
  }
  // Without characters: a reading of two or more syllables next to its meaning.
  for (let i = 0; i < read.length; i++) for (let k = i, r = ''; k < Math.min(read.length, i + WORD); k++) {
    if (k > i && !/^[1-5ˊˇˋ˙\s'’·-]{0,3}$/.test(s.slice(read[k - 1].end, read[k].at))) break
    r += read[k].text
    for (const e of byReading.get(r) ?? []) if (e.n > 1 && !found.has(e) && explained(e, near(read[i].at, read[k].end).filter((x) => x.at < read[i].at || x.at >= read[k].end))) found.set(e, { at: read[i].at, points: 1 })
  }
  const all = [...found.values()]
  if (all.reduce((t, x) => t + x.points, 0) >= WORDS) report(where, `line ${lineAt(Math.min(...all.map((x) => x.at)))}: ${found.size} words of the material together with their meaning or reading (${hidden([...found.keys()][0].zh)})`)
  if (bare.size >= BARE_WORDS) report(where, `${bare.size} words of the material (${hidden([...bare][0].zh)})`)
}
function checkName(where, path) { if (FORBIDDEN.test(path)) report(where, 'this kind of file does not belong here') }
function checkFile(where, path, b) {
  checkName(where, path)
  if (b.length > MAX_BYTES) report(where, `${Math.round(b.length / 1000)} kB; the limit is ${MAX_BYTES / 1000} kB`)
  if (IMAGE.test(path) && b.length > MAX_IMAGE_BYTES) report(where, `image of ${Math.round(b.length / 1000)} kB; the limit is ${MAX_IMAGE_BYTES / 1000} kB`)
  if (known(b)) report(where, 'contains a document, recording or archive')
  const s = text(b)
  for (const x of packed(s)) {
    if (known(x)) report(where, 'contains a document, recording or archive as base64')
    else if (x.length > MAX_PACKED_BYTES) report(where, `${Math.round(x.length / 1000)} kB of data written as text; the limit is ${MAX_PACKED_BYTES / 1000} kB`)
  }
  const count = [...s.matchAll(/\p{Script=Han}/gu)].length
  const allowed = HAN_ALLOWED.find((a) => a.path.test(path))
  if (count > (allowed?.max ?? HAN_LIMIT)) report(where, `${count} Chinese characters; ${allowed ? `the limit for this file is ${allowed.max}` : `more than ${HAN_LIMIT} need an entry with a reason in scripts/leak-check.mjs`}`)
  checkText(where, s)
}

/* ---------- where to look ---------- */
let files = 0, blobs = 0, commits = 0
for (const path of new Set(list(git('ls-files', '-z', '--cached', '--others', '--exclude-standard')))) {
  const full = join(root, path)
  const st = lstatSync(full, { throwIfNoEntry: false })
  checkName(path, path)
  if (st?.isFile()) { checkFile(path, path, readFileSync(full)); files++ }
}
const seen = new Set()
function checkBlobs(entries) {
  const todo = entries.filter(([id]) => !seen.has(id) && seen.add(id))
  for (const [id, path, where] of todo) { checkFile(where, path, git('cat-file', 'blob', id)); blobs++ }
}
checkBlobs(list(git('ls-files', '-z', '--stage')).flatMap((l) => { const [, mode, id, path] = l.match(/^(\d+) (\w+) \d\t([\s\S]*)$/); return mode === '160000' ? [] : [[id, path, `${path} (staged)`]] }))

const refs = git('for-each-ref', '--format=%(refname)').toString().trim()
if (refs) {
  if (git('rev-parse', '--is-shallow-repository').toString().trim() === 'true') die('the history is cut off, so it cannot be checked. Fetch all of it (actions/checkout: fetch-depth: 0).')
  const objects = git('rev-list', '--objects', '--all').toString('utf8').trim().split('\n').map((l) => [l.slice(0, 40), l.slice(41)])
  const kinds = execFileSync('git', ['-C', root, 'cat-file', '--batch-check=%(objecttype)'], { input: objects.map(([id]) => id).join('\n') + '\n', maxBuffer: 1 << 30 }).toString().trim().split('\n')
  checkBlobs(objects.flatMap(([id, path], i) => (kinds[i] === 'blob' ? [[id, path, `${path} (history, ${id.slice(0, 10)})`]] : [])))
  // The same content may have had other names, and a merge can hide a file: list every name on every side.
  for (const path of new Set(list(git('log', '--all', '-m', '-z', '--name-only', '--format=')).map((x) => x.replace(/^\n/, '')))) checkName(`${path} (history)`, path)
  for (const m of list(git('log', '--all', '-z', '--format=%h%n%B'))) {
    const [id, ...body] = m.split('\n'), s = text(Buffer.from(body.join('\n')))
    if ([...s.matchAll(/\p{Script=Han}/gu)].length > 12) report(`commit ${id}`, 'Chinese text in the message')
    checkText(`commit ${id} (message)`, s); commits++
  }
}
if (existsSync(join(root, 'dist'))) for (const f of readdirSync(join(root, 'dist'), { recursive: true, withFileTypes: true })) {
  const full = join(f.parentPath, f.name), path = full.slice(root.length + 1)
  if (f.isSymbolicLink()) report(path, 'a link; its target would be published')
  else if (f.isFile()) { checkFile(path, path, readFileSync(full)); files++ }
}

if (findings.length) {
  console.error(`\nleak-check: ${findings.length} finding${findings.length > 1 ? 's' : ''}\n${findings.map((f) => `  ${f}`).join('\n')}\n\nNothing with these findings may be pushed. What was committed stays in the history: rewrite it, do not just delete the file.`)
  process.exit(1)
}
console.log(`leak-check: nothing found (${files} files, ${blobs} stored versions, ${commits} commits${materials ? '' : '; heuristics only, no material to compare with'})`)
