/** Serves dist the way GitHub Pages does: below /CN-app/, plain files, 404 for everything else. */
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'

const BASE = '/CN-app/', dist = new URL('../../dist/', import.meta.url).pathname
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' }
createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname))
  const file = path.startsWith(BASE) ? join(dist, path.slice(BASE.length) || 'index.html') : null
  Promise.resolve(file ? readFile(file) : Promise.reject(new Error('outside')))
    .then((b) => res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' }).end(b), () => res.writeHead(404).end())
}).listen(Number(process.argv[2] ?? 4174))
