/**
 * Last step of the build, on the finished dist folder (or the folder given as argument):
 *  1. index.html gets the content security policy and the theme colours, the manifest its colours (from theme.css); both get the names of the app (from strings.ts).
 *  2. sw.js is written: it keeps this version of the app itself for offline use. Study material is not its business.
 *
 * How a new version arrives: the browser installs it in the background next to the running one and lets it wait.
 * It takes over only when no window of the old version is open any more, that is, at the next launch. Nothing reloads
 * during a session, and an open session keeps finding all its files in its own cache.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STRINGS } from '../src/strings.ts'
import { colour } from './theme.mjs'

const dist = process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url))
const bg = colour('--color-bg'), title = STRINGS['app.name'], short = STRINGS['app.shortName'], esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", 'media-src blob:',
  "connect-src 'self' https://api.github.com", "worker-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ')

/* ---------- 1. index.html and manifest ---------- */
const page = join(dist, 'index.html')
const html = readFileSync(page, 'utf8').replace(/<meta (?:name="theme-color"|http-equiv="Content-Security-Policy")[^>]*>\n?/g, '')
const charset = '<meta charset="utf-8">'
for (const x of [charset, '<title>', 'apple-mobile-web-app-title']) if (!html.includes(x)) throw new Error(`index.html: ${x} not found`)
if (/<script(?![^>]*\ssrc=)[^>]*>|\son\w+=/i.test(html)) throw new Error('index.html contains inline script, which the policy would block')
writeFileSync(page, html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`).replace(/(name="apple-mobile-web-app-title" content=")[^"]*/, (_, a) => a + esc(short)).replace(charset, [
  charset,
  `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
  `<meta name="theme-color" content="${bg.light}" media="(prefers-color-scheme: light)">`,
  `<meta name="theme-color" content="${bg.dark}" media="(prefers-color-scheme: dark)">`,
].join('\n')))
const manifestFile = join(dist, 'manifest.webmanifest')
writeFileSync(manifestFile, JSON.stringify({ ...JSON.parse(readFileSync(manifestFile, 'utf8')), name: title, short_name: short, background_color: bg.light, theme_color: bg.light }, null, 2) + '\n')

/* ---------- 2. sw.js ---------- */
const files = {}
for (const f of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  const path = relative(dist, join(f.parentPath, f.name)).split(sep).join('/')
  if (f.isFile() && path !== 'sw.js') files[path] = `sha256-${createHash('sha256').update(readFileSync(join(dist, path))).digest('base64')}`
}
const list = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)))

/** Runs in the service worker. Only same-origin GET requests below its own folder are answered here. */
function worker(PREFIX, VERSION, FILES) {
  const at = (path) => new URL(path, self.registration.scope).href

  self.addEventListener('install', (e) => e.waitUntil((async () => {
    const cache = await caches.open(VERSION)
    try {
      // The hash makes sure that files of two versions are never mixed while a new one is being published.
      await Promise.all(Object.entries(FILES).map(async ([path, integrity]) => {
        const r = await fetch(at(path), { cache: 'reload', integrity })
        if (!r.ok) throw new Error(`${r.status} ${path}`)
        await cache.put(at(path), r)
      }))
    } catch (err) { await caches.delete(VERSION); throw err } // the old version stays; the browser tries again later
  })()))

  self.addEventListener('activate', (e) => e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== VERSION) await caches.delete(name)
    await self.clients.claim() // first visit: works offline without a reload
  })()))

  self.addEventListener('fetch', (e) => {
    const url = new URL(e.request.url)
    if (e.request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return
    e.respondWith((async () => {
      const cache = await caches.open(VERSION)
      const hit = (await cache.match(url.origin + url.pathname)) ?? (e.request.mode === 'navigate' ? await cache.match(at('index.html')) : undefined)
      return hit ?? fetch(e.request)
    })())
  })
}
const PREFIX = 'cn-app-'
const version = PREFIX + createHash('sha256').update(JSON.stringify(list) + worker).digest('hex').slice(0, 16)
writeFileSync(join(dist, 'sw.js'), `(${worker})(${JSON.stringify(PREFIX)}, ${JSON.stringify(version)}, ${JSON.stringify(list, null, 1)})\n`)
console.log(`sw.js: ${Object.keys(list).length} files, ${version}`)
