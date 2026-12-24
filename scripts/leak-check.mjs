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
const MAGIC = [['%PDF-', 0], ['ID3', 0], ['OggS', 0], ['fLaC', 0], ['WAVE', 8], ['ftyp', 4], ['SQLite format 3', 0], ['PK\x03\x04', 0], ['Rar!', 0], ['7z\xbc\xaf', 0], ['\x1f\x8b', 0]]
const SECRETS = [/github_pat_[A-Za-z0-9_]{16,}/, /gh[pousr]_[A-Za-z0-9]{16,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /AKIA[0-9A-Z]{16}/]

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

/* ---------- what the material contains ---------- */
const han = /\p{Script=Han}/u, runs = /\p{Script=Han}{6,}/gu
const plain = (s) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()
const N = 6, GLOSS = 25
const chinese = new Set(), glosses = new Map()
function learn(value) {
  if (typeof value === 'string') {
    for (const [run] of value.matchAll(runs)) { const c = [...run]; for (let i = 0; i + N <= c.length; i++) chinese.add(c.slice(i, i + N).join('')) }
    const s = plain(value)
    if (s.length >= GLOSS && s.includes(' ') && /[a-z]{3}/.test(s)) { const k = s.slice(0, GLOSS); glosses.set(k, [...(glosses.get(k) ?? []), s]) }
  } else if (Array.isArray(value)) value.forEach(learn)
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { learn(k); learn(v) }
}
if (materials) {
  let n = 0
  for (const dir of ['content', 'raw']) {
    if (!existsSync(join(materials, dir))) continue
    for (const f of readdirSync(join(materials, dir), { recursive: true, withFileTypes: true })) if (f.isFile() && f.name.endsWith('.json')) { learn(JSON.parse(readFileSync(join(f.parentPath, f.name), 'utf8'))); n++ }
  }
  if (!n || !chinese.size) die(`no material found in ${materials} (expected content/ or raw/ with JSON files)`)
  console.log(`Material: ${n} files, ${chinese.size} runs of ${N} characters, ${[...glosses.values()].flat().length} longer texts`)
}

/* ---------- checks ---------- */
/** The text of a file, with the usual ways of writing characters differently undone. */
function text(b) {
  const s = b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b[0] === 0xfe && b[1] === 0xff ? Buffer.from(b.subarray(0, b.length & ~1)).swap16().toString('utf16le') : b.toString('utf8')
  const point = (h, radix = 16) => { const n = parseInt(h, radix); return n <= 0x10ffff ? String.fromCodePoint(n) : '' }
  const out = s.replace(/\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|&#x([0-9a-f]{1,6});|&#(\d{1,7});/gi, (_, a, b4, c, d) => (d ? point(d, 10) : point(a ?? b4 ?? c)))
    .replace(/(?:%[0-9a-f]{2}){3,}/gi, (m) => { try { return decodeURIComponent(m) } catch { return m } })
  const packed = [...out.matchAll(/[A-Za-z0-9+/]{64,}={0,2}/g)].map(([m]) => Buffer.from(m, 'base64').toString('utf8')).filter((x) => !x.includes('\ufffd'))
  return [out, ...packed].join('\n').normalize('NFC')
}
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
  const p = plain(s)
  for (let k = 0; k + GLOSS <= p.length; k++) { const hit = glosses.get(p.slice(k, k + GLOSS))?.find((x) => p.startsWith(x, k)); if (hit) { report(where, `a text of ${hit.length} letters that also occurs in the material (${hit.slice(0, 6)}…)`); break } }
}
function checkName(where, path) { if (FORBIDDEN.test(path)) report(where, 'this kind of file does not belong here') }
function checkFile(where, path, b) {
  checkName(where, path)
  if (b.length > MAX_BYTES) report(where, `${Math.round(b.length / 1000)} kB; the limit is ${MAX_BYTES / 1000} kB`)
  if (IMAGE.test(path) && b.length > MAX_IMAGE_BYTES) report(where, `image of ${Math.round(b.length / 1000)} kB; the limit is ${MAX_IMAGE_BYTES / 1000} kB`)
  const head = b.subarray(0, 16).toString('latin1')
  if (MAGIC.some(([m, o]) => head.startsWith(m, o))) report(where, 'contains a document, recording or archive')
  const s = text(b)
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
