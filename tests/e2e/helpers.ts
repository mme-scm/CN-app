import type { Page, Route } from '@playwright/test'
import { createHash } from 'node:crypto'
import { makeLibrary } from '../fixtures/library'

/** In-memory stand-in for the private repository behind api.github.com. */
export class FakeGitHub {
  files: Map<string, Buffer>
  writes: { path: string; status: number }[] = []
  token = 'test-token'
  failNextWrite: number | null = null
  constructor(opts: { audio?: boolean } = {}) { this.files = makeLibrary(opts) }
  sha = (b: Buffer) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex')
  handle = async (route: Route) => {
    const req = route.request(), url = new URL(req.url())
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    const send = (status: number, body: unknown) => route.fulfill({ status, headers: { ...cors, 'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) })
    if (req.method() === 'OPTIONS') return send(204, '')
    if (req.headers()['authorization'] !== `Bearer ${this.token}`) return send(401, { message: 'Bad credentials' })
    const p = decodeURIComponent(url.pathname).replace(/^\/repos\/[^/]+\/[^/]+\/?/, '')
    if (p === '') return send(200, { private: true })
    if (p.startsWith('contents/')) {
      const path = p.slice(9)
      if (req.method() === 'PUT') {
        const b = req.postDataJSON() as { content: string; sha?: string }
        const old = this.files.get(path)
        let status = old ? (b.sha === this.sha(old) ? 200 : b.sha ? 409 : 422) : 201
        if (this.failNextWrite) { status = this.failNextWrite; this.failNextWrite = null }
        this.writes.push({ path, status })
        if (status >= 400) return send(status, { message: 'conflict' })
        const data = Buffer.from(b.content, 'base64'); this.files.set(path, data)
        return send(status, { content: { sha: this.sha(data) } })
      }
      const f = this.files.get(path)
      if (!f) return send(404, { message: 'Not Found' })
      return req.headers()['accept']?.includes('raw') ? send(200, f) : send(200, { sha: this.sha(f), size: f.length })
    }
    if (p.startsWith('git/trees/')) {
      const at = p.slice(10), dir = at === 'HEAD' ? '' : at.replace(/^tree:/, '') + '/'
      const all = [...this.files].filter(([k]) => k.startsWith(dir)).map(([k, v]) => ({ path: k.slice(dir.length), type: 'blob', sha: this.sha(v), size: v.length }))
      const dirs = new Set(all.flatMap((f) => (f.path.includes('/') ? [f.path.split('/')[0]!] : [])))
      const tree = url.searchParams.has('recursive') ? all : [...all.filter((f) => !f.path.includes('/')), ...[...dirs].map((d) => ({ path: d, type: 'tree', sha: `tree:${dir}${d}`, size: 0 }))]
      return send(200, { tree, truncated: false })
    }
    if (p.startsWith('git/blobs/')) { const f = [...this.files.values()].find((v) => this.sha(v) === p.slice(10)); return f ? send(200, f) : send(404, {}) }
    return send(404, { message: 'Not Found' })
  }
}

/** Open the app connected to the fake repository, with the given lessons unlocked. */
export async function openApp(page: Page, gh: FakeGitHub, { unlock = [1], hash = '' }: { unlock?: number[]; hash?: string } = {}) {
  await page.route('https://api.github.com/**', gh.handle)
  await page.goto('/')
  await page.getByLabel('GitHub user').fill('someone')
  await page.getByLabel('Access token').fill(gh.token)
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('heading', { name: 'Today', exact: true }).waitFor({ timeout: 15_000 })
  for (const n of unlock) {
    await page.goto(`/#/lessons`)
    await page.getByRole('switch', { name: `Lesson ${n}`, exact: true }).check()
  }
  await page.goto('/' + (hash || '#/today'))
}

/** Draw a character's strokes on the writing pad with the mouse, from its reference centre lines. */
export async function drawChar(page: Page, medians: [number, number][][], { only }: { only?: number[] } = {}) {
  const box = (await page.getByTestId('writepad').boundingBox())!
  const X = (x: number) => box.x + (x / 1024) * box.width, Y = (y: number) => box.y + ((900 - y) / 1024) * box.height
  for (const [i, m] of medians.entries()) {
    if (only && !only.includes(i)) continue
    await page.mouse.move(X(m[0]![0]), Y(m[0]![1])); await page.mouse.down()
    for (const [x, y] of m.slice(1)) await page.mouse.move(X(x), Y(y), { steps: 3 })
    await page.mouse.up(); await page.waitForTimeout(60)
  }
}
