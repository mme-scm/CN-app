import { expect, test, type Page, type Route } from '@playwright/test'
import { STRINGS } from '../../src/strings'
import { FakeGitHub, openApp } from './helpers'

const API = 'https://api.github.com/**'
const button = (page: Page, key: keyof typeof STRINGS) => page.getByRole('button', { name: STRINGS[key], exact: true })
const heading = (page: Page, key: keyof typeof STRINGS) => page.getByRole('heading', { name: STRINGS[key], exact: true })
const connect = async (page: Page, token: string) => { await page.getByLabel(STRINGS['setup.owner']).fill('someone'); await page.getByLabel(STRINGS['setup.token']).fill(token); await button(page, 'setup.connect').click() }
const refuse = (status: number) => (r: Route) => r.fulfill({ status, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, body: '{}' })
/** As with a token that has only Contents: read. */
const readOnly = (gh: FakeGitHub) => (r: Route) => (r.request().method() === 'PUT' ? refuse(403)(r) : gh.handle(r))
const saved = (gh: FakeGitHub) => [...gh.files].filter(([p]) => p.endsWith('.jsonl')).flatMap(([, b]) => b.toString().trim().split('\n'))

/** Backups of an earlier iPad, one per day. */
function history(gh: FakeGitHub, days: number) {
  const B32 = '0123456789abcdefghjkmnpqrstvwxyz'
  for (let d = 1; d <= days; d++) {
    const t = Date.now() - d * 86_400_000; let id = ''
    for (let n = t, i = 0; i < 9; i++) { id = B32[n % 32]! + id; n = Math.floor(n / 32) }
    gh.files.set(`progress/old01/${new Date(t).toISOString().slice(0, 10)}.jsonl`, Buffer.from(JSON.stringify({ k: 'time', act: 'cards', ms: 60_000, id: `${id}00${String(d).padStart(6, '0')}`, t, tz: 480 }) + '\n'))
  }
}
/** The third backup file fails, the others are still on their way. */
const failingOnce = (gh: FakeGitHub) => { let n = 0; return async (r: Route) => { if (r.request().url().includes('git/blobs')) { const k = ++n; if (k === 3) return refuse(502)(r); await new Promise((ok) => setTimeout(ok, 100 + 30 * k)) } return gh.handle(r) } }

test('setup: when one backup file fails, says so and can be repeated', async ({ page }) => {
  const gh = new FakeGitHub(); history(gh, 14); await page.route(API, failingOnce(gh)); await page.goto('./'); await connect(page, gh.token)
  await expect(heading(page, 'setup.restoreFailed')).toBeVisible(); await page.waitForTimeout(1500)
  await expect(heading(page, 'setup.restoreFailed')).toBeVisible(); await expect(button(page, 'setup.skip')).toBeVisible()
  await button(page, 'common.retry').click(); await expect(heading(page, 'today.title')).toBeVisible()
})

test('settings: when one backup file fails, the button works again', async ({ page }) => {
  const gh = new FakeGitHub(); await openApp(page, gh); history(gh, 14); await page.unroute(API); await page.route(API, failingOnce(gh))
  await page.goto('./#/settings'); await button(page, 'settings.restore').click()
  await expect(page.getByRole('alert')).toContainText('502'); await page.waitForTimeout(1500)
  await expect(page.getByRole('progressbar', { name: STRINGS['settings.restore'] })).toHaveCount(0)
  await button(page, 'settings.restore').click(); await expect(page.getByText(/^Restored: \d+$/)).toBeVisible()
})

test('setup: a download that stalls ends with a way to go on', async ({ page }) => {
  const gh = new FakeGitHub(); let stall = true
  await page.clock.install(); await page.route(API, (r) => (stall && r.request().url().includes('audio/L02.bin') ? new Promise(() => {}) : gh.handle(r)))
  await page.goto('./'); await connect(page, gh.token); await expect(heading(page, 'setup.download')).toBeVisible(); await page.waitForTimeout(700)
  await page.clock.runFor(61_000); await expect(heading(page, 'setup.downloadFailed')).toBeVisible(); await expect(page.getByRole('alert')).toContainText(STRINGS['error.offline'])
  stall = false; await button(page, 'common.retry').click(); await page.clock.runFor(2000); await expect(heading(page, 'today.title')).toBeVisible()
})

test('a token that can only read is refused in the form, before the download', async ({ page }) => {
  const gh = new FakeGitHub(); await page.route(API, readOnly(gh)); await page.goto('./'); await connect(page, gh.token)
  await expect(page.getByRole('alert')).toContainText(STRINGS['error.denied']); await expect(button(page, 'setup.connect')).toBeEnabled()
  await page.unroute(API); await page.route(API, gh.handle); await button(page, 'setup.connect').click(); await expect(heading(page, 'today.title')).toBeVisible()
  expect(gh.writes.map((w) => w.path.replace(/\/\w+\//, '/*/'))).toEqual(['progress/*/setup.txt'])
})

test('a token pasted with invisible characters works', async ({ page }) => {
  const gh = new FakeGitHub(); await page.route(API, gh.handle); await page.goto('./')
  await connect(page, ' \u200b '); await expect(page.getByRole('alert')).toContainText(STRINGS['setup.token'])
  await connect(page, `\ufeff${gh.token.slice(0, 4)}\u200b${gh.token.slice(4)}`); await expect(heading(page, 'today.title')).toBeVisible()
})

test('an expired token is replaced in settings; the old one stays until the new one works', async ({ page }) => {
  const gh = new FakeGitHub(); await openApp(page, gh); gh.token = 'second-token'
  await page.goto('./#/settings'); await button(page, 'settings.backupNow').click()
  await expect(page.getByRole('alert')).toContainText(STRINGS['error.auth'])
  await button(page, 'settings.newToken').click(); const field = page.getByLabel(STRINGS['setup.token'])
  await field.fill('nonsense'); await button(page, 'settings.saveToken').click(); await expect(page.getByRole('alert').filter({ hasText: STRINGS['error.auth'] })).toHaveCount(2)
  await page.reload(); await button(page, 'settings.newToken').click()
  await page.unroute(API); await page.route(API, readOnly(gh)); await field.fill(gh.token); await button(page, 'settings.saveToken').click()
  await expect(page.getByRole('alert').filter({ hasText: STRINGS['error.denied'] })).toBeVisible(); expect(saved(gh)).toHaveLength(0)
  await page.unroute(API); await page.route(API, gh.handle); await button(page, 'settings.saveToken').click()
  await expect(page.getByText(STRINGS['settings.tokenSaved'])).toBeVisible(); await expect(page.getByRole('alert')).toHaveCount(0)
  await expect.poll(() => saved(gh).length).toBeGreaterThan(0)
  await page.reload(); await expect(button(page, 'settings.newToken')).toBeVisible(); await expect(page.getByRole('alert')).toHaveCount(0)
})

test('without a connection the app stays usable, says so, and can be connected again', { tag: '@offline' }, async ({ page, context }) => {
  const gh = new FakeGitHub(); await openApp(page, gh); await page.goto('./#/settings')
  await button(page, 'settings.disconnect').click(); await button(page, 'settings.disconnect').click()
  await expect(button(page, 'settings.backupNow')).toBeDisabled(); await expect(button(page, 'settings.restore')).toBeDisabled()
  await page.evaluate(() => navigator.serviceWorker.ready); await context.setOffline(true); await page.goto('./#/today'); await page.reload()
  await expect(page.getByText(STRINGS['app.notConnected'])).toBeVisible(); await page.getByRole('link', { name: STRINGS['today.start'] }).click()
  await page.waitForTimeout(350); await button(page, 'session.next').click(); await context.setOffline(false); await page.waitForTimeout(350)

  await page.goto('./#/settings'); await button(page, 'setup.connect').click(); await expect(page.getByLabel(STRINGS['setup.owner'])).toHaveValue('someone')
  await button(page, 'setup.later').click(); await expect(heading(page, 'settings.title')).toBeVisible()
  // An update that is damaged where it is published does not stand in the way either.
  const path = [...gh.files.keys()].find((p) => p.includes('L02') && p.includes('lessons'))!, good = gh.files.get(path)!
  const m = JSON.parse(gh.files.get('content/manifest.json')!.toString()) as { version: string; lessons: { data: { sha256: string } }[] }, before = gh.files.get('content/manifest.json')!
  m.version = 'fixture-2'; m.lessons[1]!.data.sha256 = '0'.repeat(64); gh.files.set('content/manifest.json', Buffer.from(JSON.stringify(m)))
  await button(page, 'setup.connect').click(); await connect(page, gh.token)
  await expect(heading(page, 'setup.downloadFailed')).toBeVisible(); await button(page, 'setup.keep').click()
  await expect(heading(page, 'today.title')).toBeVisible(); await expect(page.getByText(STRINGS['app.notConnected'])).toHaveCount(0)
  await expect.poll(() => saved(gh).length).toBeGreaterThan(0)
  gh.files.set('content/manifest.json', before); gh.files.set(path, good); await page.reload(); await expect(heading(page, 'today.title')).toBeVisible()
})

test('a setup interrupted after the download goes on with the history at the next launch', async ({ page }) => {
  const gh = new FakeGitHub(); history(gh, 3); let block = true
  await page.route(API, (r) => (block && r.request().url().includes('git/') ? new Promise(() => {}) : gh.handle(r))); await page.goto('./'); await connect(page, gh.token)
  await expect(heading(page, 'setup.restore')).toBeVisible(); block = false; await page.reload(); await expect(heading(page, 'today.title')).toBeVisible()
  await page.goto('./#/progress'); await expect(page.getByText('Cards').or(page.getByText(STRINGS['act.cards'])).first()).toBeVisible()
})

for (const [name, size] of [['iPad', { width: 1180, height: 820 }], ['narrow', { width: 390, height: 780 }]] as const) test(`"not saved" is shown during flashcards, and nothing moves, ${name}`, async ({ page }) => {
  await page.setViewportSize(size); await openApp(page, new FakeGitHub()); await page.goto('./#/session')
  await page.evaluate(() => { const w = window as unknown as { full: boolean }, put = IDBObjectStore.prototype.put; w.full = false; IDBObjectStore.prototype.put = function (...a) { if (w.full && this.name === 'log') throw new DOMException('The disk is full', 'QuotaExceededError'); return put.apply(this, a) } })
  const next = button(page, 'session.next'), show = button(page, 'session.show'), good = button(page, 'session.knew'), alert = page.getByRole('alert')
  // The pauses are for the guard against double taps.
  const answer = async () => { await page.waitForTimeout(350); await show.click(); await page.waitForTimeout(350); const box = [await good.boundingBox(), await page.locator('.body').boundingBox()]; await good.click(); return box }
  const toQuestion = async () => { for (;;) { await expect(next.or(show)).toBeVisible(); if (await show.isVisible()) return; await next.click(); await page.waitForTimeout(350) } }
  await toQuestion(); const before = await answer(); await expect(alert).toBeEmpty()
  await page.evaluate(() => { (window as unknown as { full: boolean }).full = true }); await toQuestion(); await answer()
  await expect(alert).toHaveText(STRINGS['app.saveFailed'].replace('{error}', STRINGS['error.full'])); await toQuestion(); expect(await answer()).toEqual(before)
  const strip = (await alert.boundingBox())!, close = (await button(page, 'common.close').boundingBox())!; expect(strip.y).toBeGreaterThanOrEqual(close.y + close.height)
  await page.evaluate(() => { (window as unknown as { full: boolean }).full = false }); await toQuestion(); expect(await answer()).toEqual(before); await expect(alert).toBeEmpty()
})
