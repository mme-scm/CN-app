/**
 * Keeps looks in src/styles/theme.css and words in src/strings.ts, so that both can be changed in one place.
 * The rules are described in docs/ARCHITECTURE.md, "Look and text".
 *
 *   npm run style-check
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseSync } from 'vite'

const at = process.argv.indexOf('--root')
const root = at < 0 ? resolve(import.meta.dirname, '..') : resolve(process.argv[at + 1])
const THEME = 'src/styles/theme.css', TEXTS = 'src/strings.ts', KIT = 'src/ui/kit.tsx'

/** Exceptions, each with its reason. `match` is the exact source text; in style sheets the selector with its at-rules. */
const ALLOWED = [
  { file: 'src/styles/app.css', rule: 'css', match: '.sr', why: 'hidden text for screen readers: the usual 1px box, never visible' },
  { file: 'src/styles/app.css', rule: 'css', match: '@media (prefers-reduced-motion: reduce) *', why: 'switches motion off, whatever the theme says' },
]

const findings = []
function report(file, line, rule, message, match) {
  if (!ALLOWED.some((a) => a.file === file && a.rule === rule && a.match === match)) findings.push(`${file}:${line}  ${message}`)
}
const files = readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(root.length + 1)).sort()
const read = (f) => readFileSync(join(root, f), 'utf8')
const letters = /\p{L}/u

/* ================= program text ================= */
const parsed = files.filter((f) => /\.tsx?$/.test(f)).map((file) => {
  const code = read(file), { program, errors } = parseSync(file, code)
  if (errors.length) { console.error(`${file}: ${errors[0].message}`); process.exit(2) }
  return { file, code, program, line: (n) => code.slice(0, n.start).split('\n').length }
})
const children = (n) => Object.entries(n).flatMap(([k, v]) => (k === 'type' ? [] : Array.isArray(v) ? v : [v])).filter((v) => v && typeof v === 'object' && typeof v.type === 'string')
/** Types and imports are not values. */
const SKIP = /^(TS(?!AsExpression|NonNullExpression|SatisfiesExpression)|Import)/
function walk(n, f, up = []) { if (SKIP.test(n.type)) return; f(n, up); for (const c of children(n)) walk(c, f, [n, ...up]) }
const inside = (n) => (/^(TS(As|NonNull|Satisfies)Expression|ParenthesizedExpression)$/.test(n?.type) ? inside(n.expression) : n)
/** What an expression can evaluate to, as far as it is written out: strings and templates, not the arguments of calls. */
function results(n) {
  n = inside(n)
  if (!n) return []
  if (n.type === 'JSXExpressionContainer') return results(n.expression)
  if (n.type === 'ConditionalExpression') return [...results(n.consequent), ...results(n.alternate)]
  if (n.type === 'LogicalExpression') return [...(n.operator === '&&' ? [] : results(n.left)), ...results(n.right)]
  if (n.type === 'BinaryExpression' && n.operator === '+') return [...results(n.left), ...results(n.right)]
  if (n.type === 'ArrayExpression') return n.elements.flatMap(results)
  if (n.type === 'TemplateLiteral' || (n.type === 'Literal' && typeof n.value === 'string')) return [n]
  return []
}
const literal = (n) => (n.type === 'TemplateLiteral' ? n.quasis.map((q) => q.value.cooked).join('…') : n.value)
const name = (n) => (n?.type === 'JSXNamespacedName' ? `${n.namespace.name}:${n.name.name}` : n?.name)
const prop = (n) => (n?.type === 'MemberExpression' ? (n.computed ? n.property.value : n.property.name) : undefined)
const callee = (n) => (n.type === 'CallExpression' ? (n.callee.type === 'Identifier' ? n.callee.name : prop(n.callee)) : undefined)

const SPOKEN = new Set(['aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext', 'aria-placeholder', 'label', 'title', 'placeholder', 'alt'])
const COLOUR = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i
const SENTENCE = /^\p{Lu}\p{Ll}*[ ,:.]+\p{L}+/u

/* ---------- strings.ts ---------- */
const strings = new Map()
{
  const s = parsed.find((x) => x.file === TEXTS)
  walk(s.program, (n) => {
    if (n.type !== 'VariableDeclarator' || n.id.name !== 'STRINGS') return
    for (const p of inside(n.init).properties) {
      const key = p.key?.value ?? p.key?.name, v = inside(p.value)
      if (v?.type !== 'Literal' || typeof v.value !== 'string') { report(TEXTS, s.line(p), 'text', `${key}: must be a plain string`); continue }
      if (strings.has(key)) report(TEXTS, s.line(p), 'text', `${key}: defined twice`)
      strings.set(key, { value: v.value, line: s.line(p) })
      if (/[!！]/.test(v.value)) report(TEXTS, s.line(p), 'text', `${key}: exclamation mark`)
      if (!v.value.trim() && !key.startsWith('help.')) report(TEXTS, s.line(p), 'text', `${key}: empty; only help.* may be empty`)
    }
  })
  if (!strings.size) { console.error(`${TEXTS}: STRINGS not found`); process.exit(2) }
}

/* ---------- components and other code ---------- */
const used = new Set(), cssNamesInCode = new Set()
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const matching = (n) => { const r = new RegExp(`^${n.quasis.map((q) => escape(q.value.cooked)).join('.+')}$`); return [...strings.keys()].filter((k) => r.test(k)) }
const keyish = (n) => /^[a-zA-Z]\w*\.[\w.-]*$/.test(n.quasis[0].value.cooked)

for (const { file, code, program, line } of parsed) {
  if (file === TEXTS) continue
  const bad = (n, message, match = code.slice(n.start, n.end)) => report(file, line(n), 'code', message, match)
  walk(program, (n, up) => {
    /* (a) no looks in code */
    if (n.type === 'JSXAttribute' && name(n.name) === 'style') bad(n, 'style attribute: use a class from the style sheets')
    if (n.type === 'AssignmentExpression' && (prop(n.left) === 'style' || prop(n.left?.object) === 'style' || prop(n.left) === 'cssText')) bad(n, 'sets a style from code: use a class or an SVG attribute')
    if (/^(setProperty|removeProperty)$/.test(callee(n) ?? '') && prop(n.callee.object) === 'style') bad(n, 'sets a style from code: use a class or an SVG attribute')
    if (callee(n) === 'setAttribute' && n.arguments[0]?.value === 'style') bad(n, 'sets a style from code: use a class or an SVG attribute')
    if (callee(n) === 'assign' && prop(n.arguments[0]) === 'style') bad(n, 'sets a style from code: use a class or an SVG attribute')
    const s = n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'TemplateLiteral' ? literal(n) : null
    if (s !== null) {
      if (COLOUR.test(s)) bad(n, `colour in code: ${s.slice(0, 40)}`)
      if (/(^|[\s(])-?\d*\.?\d+(px|rem)\b/.test(s)) bad(n, `size in code: ${s.slice(0, 40)}`)
      for (const [v] of s.matchAll(/--[a-z][\w-]*/g)) cssNamesInCode.add(v)
      if (strings.has(s)) used.add(s)
      if (n.type === 'TemplateLiteral' && keyish(n)) for (const k of matching(n)) used.add(k)
      /* (b) no words in code: messages in thrown errors are for the developer */
      const thrown = up.some((x) => x.type === 'NewExpression' && /Error$/.test(x.callee.name ?? ''))
      if (!thrown && !up[0]?.type.startsWith('JSXAttribute') && SENTENCE.test(s)) bad(n, `text in code, belongs in strings.ts: ${s.slice(0, 40)}`)
    }
    /* (b) no words in components */
    const words = (list) => { for (const x of list) if (letters.test(x.type === 'TemplateLiteral' ? x.quasis.map((q) => q.value.cooked).join('') : x.value)) bad(x, `text in a component, belongs in strings.ts: ${literal(x).slice(0, 40)}`) }
    if (n.type === 'JSXText' && letters.test(n.value)) bad(n, `text in a component, belongs in strings.ts: ${n.value.trim().slice(0, 40)}`)
    if (n.type === 'JSXExpressionContainer' && /^JSX(Element|Fragment)$/.test(up[0]?.type)) words(results(n))
    if (n.type === 'JSXAttribute' && SPOKEN.has(name(n.name))) words(results(n.value))
    if (n.type === 'JSXAttribute' && /^(options|head|rows)$/.test(name(n.name))) {
      const list = inside(n.value?.expression)
      if (list?.type === 'ArrayExpression') words(name(n.name) === 'options' ? list.elements.flatMap((o) => (inside(o)?.type === 'ArrayExpression' ? results(inside(o).elements[1]) : [])) : results(list))
    }
    if (n.type === 'Property' && SPOKEN.has(n.key?.name ?? n.key?.value) && up[0]?.type === 'ObjectExpression') words(results(n.value))
    if (n.type === 'AssignmentExpression' && /^(textContent|innerText|innerHTML|title|placeholder|ariaLabel)$/.test(prop(n.left) ?? '')) words(results(n.right))

    /* (e) keys */
    const checkKeys = (arg, vars) => {
      for (const x of results(arg)) {
        const keys = x.type === 'TemplateLiteral' ? matching(x) : strings.has(x.value) ? [x.value] : []
        if (!keys.length) bad(x, `no such string: ${literal(x)}`)
        for (const k of keys) used.add(k)
        if (x.type === 'Literal' && keys.length) {
          const given = vars?.type === 'ObjectExpression' ? (vars.properties.some((p) => p.type === 'SpreadElement') ? null : vars.properties.map((p) => p.key.name ?? p.key.value)) : vars ? null : []
          for (const [, v] of strings.get(x.value).value.matchAll(/\{(\w+)\}/g)) if (given && !given.includes(v)) bad(x, `${x.value} contains {${v}}, which is not filled in here`)
        }
        if (!k0(file) && literal(x).startsWith('help.') && callee(n) === 't') bad(x, `${literal(x)}: help texts are shown with <Help k="…" />, never with t()`)
      }
    }
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === 't') checkKeys(n.arguments[0], n.arguments[1])
    if (n.type === 'JSXOpeningElement' && name(n.name) === 'Help') {
      const get = (a) => n.attributes.find((x) => name(x.name) === a)?.value
      checkKeys(get('k'), get('vars')?.expression)
    }
  })
  if (file !== KIT) for (const n of program.body) if (n.type === 'ImportDeclaration' && /\/strings$/.test(n.source.value)) for (const x of n.specifiers) if (/^(STRINGS|SHOW_HELP)$/.test(x.imported?.name ?? '')) bad(n, `${x.imported.name}: only strings.ts and the kit use it; use t() or <Help>`)
}
/** The kit's own Help component is the one place that calls t() with help keys. */
function k0(file) { return file === KIT }
for (const f of existsSync(join(root, 'scripts')) ? readdirSync(join(root, 'scripts')) : []) for (const [, k] of f === 'style-check.mjs' ? [] : read(`scripts/${f}`).matchAll(/STRINGS\['([\w.-]+)'\]/g)) used.add(k)
for (const [k, s] of strings) if (!used.has(k)) report(TEXTS, s.line, 'text', `${k}: not used anywhere`)

/* ---------- (g) agent-written content is marked ---------- */
for (const f of files.filter((x) => /^src\/data\/.*\.ts$/.test(x))) {
  const m = await import(pathToFileURL(join(root, f)).href)
  for (const [id, v] of Object.entries(m)) {
    if (typeof v === 'function') continue
    const items = v instanceof Map ? [...v.values()] : Array.isArray(v) ? v : v && typeof v === 'object' && !('source' in v) ? Object.values(v) : [v]
    const missing = items.filter((x) => typeof x?.source !== 'string' || !x.source).length
    if (missing) report(f, 1, 'data', `${id}: ${missing} of ${items.length} items have no source`)
  }
}

/* ================= style sheets ================= */
const NAMED = new Set('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen canvas canvastext linktext buttonface buttontext graytext highlight highlighttext'.split(' '))
const UNITS = new Set(['%', 'fr', 'em', 'dvh', 'dvw', 'cqw', 'cqh', 'deg', 'turn'])

/** Declarations with the selectors and at-rules around them. Comments are blanked, so that line numbers stay right. */
function declarations(css) {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const out = [], stack = []
  let start = 0, quote = '', depth = 0
  const end = (i) => {
    const part = s.slice(start, i), m = part.match(/^\s*(--[\w-]+|-?[a-zA-Z][\w-]*)\s*:([\s\S]*)$/)
    if (m && stack.length) out.push({ prop: m[1].startsWith('--') ? m[1] : m[1].toLowerCase(), value: m[2].trim(), rule: stack[stack.length - 1], around: stack.map((x) => x.name), line: s.slice(0, start + part.search(/\S/)).split('\n').length })
    start = i + 1
  }
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue }
    if (c === '"' || c === "'") quote = c
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if (depth) continue
    else if (c === '{') { stack.push({ name: s.slice(start, i).trim().replace(/\s+/g, ' ') }); start = i + 1 }
    else if (c === ';') end(i)
    else if (c === '}') { end(i); stack.pop() }
  }
  return out
}
const refs = (value) => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1])
const theme = declarations(read(THEME))
const isBase = (d) => !d.around.some((x) => x.startsWith('@'))
const base = new Set(theme.filter((d) => d.prop.startsWith('--') && isBase(d)).map((d) => d.prop))
const usedVars = new Set(cssNamesInCode)
for (const d of theme) {
  if (d.prop.startsWith('--') && !base.has(d.prop)) report(THEME, d.line, 'css', `${d.prop}: only defined inside ${d.around[0]}; it needs a value in :root too`)
  for (const v of refs(d.value)) { usedVars.add(v); if (!base.has(v)) report(THEME, d.line, 'css', `${v}: not defined`) }
}
for (const file of files.filter((f) => f.endsWith('.css') && f !== THEME)) {
  const list = declarations(read(file))
  for (const d of list) {
    const bad = (message) => report(file, d.line, 'css', `${d.prop}: ${message}`, d.around.join(' '))
    for (const v of refs(d.value)) { usedVars.add(v); if (!base.has(v) && !list.some((x) => x.prop === v)) bad(`${v} is defined neither in theme.css nor in this file`) }
    const text = d.value.replace(/url\([^)]*\)/g, ' ').replace(/\\./g, ' ')
    const plain = text.replace(/"[^"]*"|'[^']*'/g, ' ').replace(/--[\w-]+/g, ' ')
    if (COLOUR.test(plain) || /\bcolor\(/.test(plain)) bad(`colour outside theme.css (${(plain.match(COLOUR) ?? plain.match(/color\(/))[0]})`)
    if (!/^(grid-area|grid-template-areas|animation(-name)?|counter-.*|container(-name)?|view-transition-name)$/.test(d.prop)) for (const w of plain.toLowerCase().match(/(?<![\w-])[a-z]+(?![\w(-])/g) ?? []) if (NAMED.has(w)) bad(`colour outside theme.css (${w})`)
    for (const [, num, unit] of plain.matchAll(/(?<![\w#.-])[+-]?(\d*\.?\d+)([a-z]+|%)?/gi)) {
      if (unit && Number(num) !== 0 && !UNITS.has(unit.toLowerCase())) bad(`${num}${unit}: name this value in theme.css`)
      if (!unit && Number(num) !== 0 && /^font(-weight)?$/.test(d.prop) && Number(num) >= 100) bad(`${num}: name this weight in theme.css`)
    }
    if (/^font(-family)?$/.test(d.prop)) {
      const rest = plain.replace(/[\d.]+[a-z%]*/gi, ' ').match(/-?[a-z][\w-]*/gi)?.filter((w) => !/^(var|calc|inherit|initial|unset|normal|italic|small-caps)$/i.test(w)) ?? []
      if (/["']/.test(text) || rest.length) bad(`font outside theme.css (${(text.match(/["'][^"']*["']/)?.[0] ?? rest[0])})`)
    }
    if (d.prop === 'font-weight' && /\b(bold|bolder|lighter)\b/.test(plain)) bad('name this weight in theme.css')
    if (d.prop === 'content' && letters.test(d.value.replace(/\b(attr|counters?|var|url)\([^)]*\)|\\[0-9a-f]+|\b(none|normal|open-quote|close-quote)\b/gi, ''))) bad('text in a style sheet, belongs in strings.ts')
  }
}
for (const d of theme) if (d.prop.startsWith('--') && isBase(d) && !usedVars.has(d.prop)) report(THEME, d.line, 'css', `${d.prop}: not used anywhere`)

/* ================= result ================= */
for (const a of ALLOWED) if (!existsSync(join(root, a.file))) findings.push(`scripts/style-check.mjs  exception for a file that is gone: ${a.file}`)
if (findings.length) { console.error(`${[...new Set(findings)].join('\n')}\n\nstyle-check: ${new Set(findings).size} to fix (docs/ARCHITECTURE.md, "Look and text")`); process.exit(1) }
console.log(`style-check: ${parsed.length} source files, ${strings.size} strings, ${base.size} theme values, nothing to fix`)
