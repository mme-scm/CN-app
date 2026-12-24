/** Reads named colours from src/styles/theme.css, so that nothing else has to repeat them. */
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../src/styles/theme.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const darkAt = css.search(/@media[^{]*prefers-color-scheme:\s*dark/)
const end = (from) => { for (let i = css.indexOf('{', from), depth = 0; i < css.length; i++) { if (css[i] === '{') depth++; else if (css[i] === '}' && --depth === 0) return i } return css.length }
const names = (text) => Object.fromEntries([...text.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map((m) => [m[1], m[2].trim()]))
const light = names(css.slice(css.indexOf(':root'), end(css.indexOf(':root'))))
const dark = { ...light, ...(darkAt < 0 ? {} : names(css.slice(darkAt, end(darkAt)))) }

/** colour('--color-bg') -> { light: '#…', dark: '#…' } */
export function colour(name) {
  const value = (set, n, seen = []) => {
    const v = set[n]
    if (!v || seen.includes(n)) throw new Error(`theme.css does not define ${n}`)
    const ref = v.match(/^var\((--[\w-]+)\)$/)
    return ref ? value(set, ref[1], [...seen, n]) : v
  }
  const out = { light: value(light, name), dark: value(dark, name) }
  for (const v of Object.values(out)) if (!/^#[0-9a-f]{3,8}$/i.test(v)) throw new Error(`${name} in theme.css must be a hex colour here: ${v}`)
  return out
}
