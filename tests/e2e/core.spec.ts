import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { STRINGS } from '../../src/strings'
import { FakeGitHub, openApp } from './helpers'

const PORT = Number(process.env.E2E_PORT ?? 4173)
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const form = async (page: Page, token: string) => {
  await page.getByLabel(STRINGS['setup.owner']).fill('someone'); await page.getByLabel(STRINGS['setup.token']).fill(token)
  await page.getByRole('button', { name: STRINGS['setup.connect'] }).click()
}
/** Every address asked for, and every message that says something broke or was blocked by the security policy. */
function watch(context: BrowserContext) {
  const hosts = new Set<string>(), problems: string[] = []
  context.on('request', (r) => { const u = new URL(r.url()); if (/^(https?|wss?):$/.test(u.protocol)) hosts.add(u.host) })
  context.on('page', (p) => {
    p.on('pageerror', (e) => problems.push(String(e)))
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(m.text()) })
  })
  return { hosts, problems }
}
/** The app's own database, read from outside. */
const stored = (page: Page, store: string) => page.evaluate(async (name) => {
  const [{ name: db }] = await indexedDB.databases() as [{ name: string }]
  const d = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open(db); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
  try { return await new Promise<unknown[]>((ok, no) => { const r = d.transaction(name).objectStore(name).getAll(); r.onsuccess = () => ok(r.result as unknown[]); r.onerror = () => no(r.error) }) } finally { d.close() }
}, store)
const ids = async (page: Page) => (await stored(page, 'log') as { id: string }[]).map((e) => e.id).sort()
const SCREENS = ['today', 'lessons', 'lesson/1/1', 'practice', 'progress', 'settings', 'session', 'tones', 'zhuyin', 'dictation', 'lookalikes', 'shadow', 'rework']
/** Answers a few cards. The wait is for the guard against double taps. */
async function study(page: Page, taps: number) {
  await page.goto('./#/session')
  const next = page.getByRole('button', { name: STRINGS['session.next'], exact: true }), show = page.getByRole('button', { name: STRINGS['session.show'] }), good = page.getByRole('button', { name: STRINGS['session.knew'] })
  for (let i = 0; i < taps; i++) { await expect(next.or(show)).toBeVisible(); if (await show.isVisible()) { await show.click(); await page.waitForTimeout(350); await good.click() } else await next.click(); await page.waitForTimeout(330) }
}

test('connects with a valid token, unlocks a lesson and asks nobody but GitHub', async ({ page, context }) => {
  const w = watch(context), gh = new FakeGitHub()
  await openApp(page, gh, { unlock: [] })
  await page.goto('./#/lessons')
  const lesson = page.getByRole('switch', { name: 'Lesson 1', exact: true })
  await expect(lesson).not.toBeChecked(); await lesson.check()
  await page.reload(); await expect(lesson).toBeChecked()
  await study(page, 6)
  for (const r of [...SCREENS, 'nowhere']) { await page.goto(`./#/${r}`); await expect(page.locator('#app')).not.toBeEmpty(); await page.waitForTimeout(150) }
  expect([...w.hosts].sort()).toEqual(['api.github.com', `localhost:${PORT}`]); expect(w.problems).toEqual([])
})

test('a wrong token is refused, kept nowhere, and can be corrected', async ({ page }) => {
  const gh = new FakeGitHub()
  await page.route('https://api.github.com/**', gh.handle); await page.goto('./')
  await form(page, 'wrong-token')
  await expect(page.getByRole('alert')).toContainText(STRINGS['error.auth'])
  expect(JSON.stringify([await stored(page, 'meta'), await page.evaluate(() => ({ ...localStorage }))])).not.toContain('wrong-token')
  await page.reload(); await expect(page.getByLabel(STRINGS['setup.token'])).toHaveValue('')
  await form(page, gh.token); await expect(heading(page, STRINGS['today.title'])).toBeVisible()
  expect(page.url()).not.toContain(gh.token); expect(gh.writes.map((w) => w.path.split('/').pop())).toEqual(['setup.txt'])
})

test('a wiped iPad gets the whole history back from the repository', async ({ page, browser, baseURL }) => {
  const gh = new FakeGitHub()
  await openApp(page, gh); await study(page, 20)
  await page.goto('./#/settings'); await page.getByRole('button', { name: STRINGS['settings.backupNow'] }).click()
  const before = await ids(page); expect(before.length).toBeGreaterThan(8)
  const saved = () => [...gh.files].filter(([p]) => p.endsWith('.jsonl')).flatMap(([, b]) => b.toString().trim().split('\n').map((l) => (JSON.parse(l) as { id: string }).id)).sort()
  await expect.poll(saved).toEqual(before)
  expect(gh.writes.every((x) => x.path.startsWith('progress/'))).toBe(true)

  const context = await browser.newContext({ baseURL, viewport: { width: 1180, height: 820 } }), fresh = await context.newPage()
  await openApp(fresh, gh, { unlock: [] })
  const after = await ids(fresh); expect(after.filter((x) => before.includes(x))).toEqual(before)
  await fresh.goto('./#/lessons'); await expect(fresh.getByRole('switch', { name: 'Lesson 1', exact: true })).toBeChecked()
  await context.close()

  // The same device, storage lost.
  await page.goto('./icon.svg'); await page.evaluate(async () => { for (const d of await indexedDB.databases()) await new Promise((ok) => { indexedDB.deleteDatabase(d.name!).onsuccess = ok }); localStorage.clear() })
  await openApp(page, gh, { unlock: [] }); expect((await ids(page)).filter((x) => before.includes(x))).toEqual(before)
})

for (const [where, home] of [['at the root', `http://localhost:${PORT}/`], ['in a folder, as on GitHub Pages', `http://localhost:${PORT + 1}/CN-app/`]] as const) {
  test(`starts and works without a network after the first visit, ${where}`, { tag: '@offline' }, async ({ page, context }) => {
    const w = watch(context), gh = new FakeGitHub()
    await page.route('https://api.github.com/**', gh.handle); await page.goto(home); await form(page, gh.token)
    await heading(page, STRINGS['today.title']).waitFor()
    await page.goto(`${home}#/lessons`); await page.getByRole('switch', { name: 'Lesson 1', exact: true }).check()
    await page.evaluate(() => navigator.serviceWorker.ready); await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
    await page.unroute('https://api.github.com/**'); await context.setOffline(true)
    const again = await context.newPage(); await page.close()
    await again.goto(home); await expect(heading(again, STRINGS['today.title'])).toBeVisible()
    await again.goto(`${home}#/session`); await expect(again.getByRole('button', { name: STRINGS['session.next'], exact: true })).toBeVisible()
    await again.getByRole('button', { name: STRINGS['common.play'] }).first().click()
    expect(await again.evaluate(async () => (await fetch('./recorder-worklet.js')).ok)).toBe(true)
    expect(await again.evaluate(async () => (await caches.keys()).length)).toBe(1)
    const cached = await again.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)))).flat())
    expect(cached.every((u) => u.startsWith(home))).toBe(true)
    expect(w.problems).toEqual([])
  })
}

test('sound, microphone and export work under the policy', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium has a simulated microphone')
  const w = watch(context)
  await openApp(page, new FakeGitHub(), { hash: '#/shadow' })
  await page.getByRole('main').or(page.locator('.body')).getByRole('link').first().click()
  const model = page.getByRole('button', { name: STRINGS['shadow.model'], exact: true }), own = page.getByRole('button', { name: STRINGS['shadow.own'], exact: true })
  await model.click(); await expect(model).toHaveAttribute('aria-pressed', 'true'); await expect(model).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: STRINGS['shadow.record'], exact: true }).click(); await page.waitForTimeout(1200); await page.getByRole('button', { name: STRINGS['common.stop'], exact: true }).click()
  await expect(own).toBeEnabled(); await own.click(); await expect(own).toHaveAttribute('aria-pressed', 'true')
  await page.goto('./#/settings')
  const file = page.waitForEvent('download'); await page.getByRole('button', { name: STRINGS['settings.exportLog'] }).click()
  expect((await file).suggestedFilename()).toMatch(/^mandarin-log-.*\.jsonl$/)
  expect(w.problems).toEqual([])
})

test('the policy blocks other hosts and inline script', async ({ page, context }) => {
  await context.route('https://example.com/**', (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: 'x' }))
  await page.goto('./')
  expect(await page.evaluate(() => fetch('https://example.com/a').then(() => 'allowed', () => 'blocked'))).toBe('blocked')
  expect(await page.evaluate(() => { const s = document.createElement('script'); s.textContent = 'window.planted = 1'; document.head.append(s); return 'planted' in window })).toBe(false)
})

test.describe('without the optional texts', () => {
  test.use({ serviceWorkers: 'block' })
  test('every screen is complete when all help strings are empty', async ({ page, context }) => {
    const w = watch(context), gh = new FakeGitHub()
    const emptied = new Set<string>()
    await page.route('**/assets/*.js', async (r) => {
      const res = await r.fetch(), js = (await res.text()).replace(/(["'`])(help\.[\w.-]+)\1:(["'`])(?:\\.|(?!\3)[^\\])*\3/g, (_, _q, k: string) => { emptied.add(k); return `"${k}":""` })
      await r.fulfill({ response: res, body: js })
    })
    const whole = async (where: string) => {
      await page.waitForTimeout(150)
      expect(await page.locator('.help').filter({ hasNotText: /./ }).count(), `${where}: gap left by an empty text`).toBe(0)
      expect(await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible' && !e.classList.contains('sr')).map((e) => e.className)), `${where}: wider than its place`).toEqual([])
      await expect(page.locator('#app')).toContainText(/\p{L}/u)
    }
    await page.route('https://api.github.com/**', gh.handle); await page.goto('./'); await whole('setup'); await form(page, 'wrong'); await whole('setup with an error')
    await openApp(page, gh)
    for (const r of SCREENS) { await page.goto(`./#/${r}`); await whole(r) }
    expect([...emptied].sort()).toEqual(Object.keys(STRINGS).filter((k) => k.startsWith('help.')).sort()); expect(w.problems).toEqual([])
  })
})
