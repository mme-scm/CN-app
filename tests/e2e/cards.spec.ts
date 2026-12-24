import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { drawChar, FakeGitHub, openApp } from './helpers'

const medians = (c: string) => (JSON.parse(readFileSync(`node_modules/taiwan-strokes/data/${c}.json`, 'utf8')) as { medians: [number, number][][] }).medians
const shot = process.env.SHOTS

test('introduces, asks, grades and brings a wrong card back', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await openApp(page, new FakeGitHub())
  await page.getByRole('link', { name: 'Start flashcards' }).click()
  await page.getByRole('button', { name: 'Next', exact: true }).waitFor()
  if (shot) await page.screenshot({ path: `${shot}/intro.png` })
  let forgot = 0, seen = 0
  for (let i = 0; i < 14; i++) {
    const next = page.getByRole('button', { name: 'Next', exact: true }), show = page.getByRole('button', { name: 'Show answer' })
    await expect(next.or(show)).toBeVisible()
    if (await show.isVisible()) {
      if (shot && !seen) await page.screenshot({ path: `${shot}/ask.png` })
      await show.click(); await page.waitForTimeout(350)
      if (shot && !seen) await page.screenshot({ path: `${shot}/answer.png` })
      seen++
      await page.getByRole('button', { name: forgot++ ? 'Remembered' : 'Forgot' }).click()
    } else await next.click()
    await page.waitForTimeout(330)
  }
  expect(seen).toBeGreaterThan(4)
  expect(errors).toEqual([])
})

test('learn mode: watch, trace, recall with the real strokes', async ({ page }) => {
  await openApp(page, new FakeGitHub(), { hash: `#/learn/${encodeURIComponent('1.01.3.土')}` })
  await page.waitForTimeout(700)
  if (shot) await page.screenshot({ path: `${shot}/watch.png` })
  await page.getByRole('button', { name: 'Trace', exact: true }).last().click()
  await drawChar(page, medians('土'), { only: [0] })
  if (shot) await page.screenshot({ path: `${shot}/trace.png` })
  await drawChar(page, medians('土'), { only: [1, 2] })
  await page.getByRole('button', { name: 'Recall' }).last().click()
  // wrong order: the vertical first
  await drawChar(page, medians('土'), { only: [1] })
  await expect(page.getByText('Stroke order')).toBeVisible()
  await drawChar(page, medians('土'), { only: [0, 1, 2] })
  if (shot) await page.screenshot({ path: `${shot}/recall.png` })
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible()
})

/** A repository whose backup says that Read and Listen were learned days ago, so that Write is next. */
function withHistory(gh: FakeGitHub, words: string[], days: number) {
  const at = Date.now() - days * 86_400_000
  const id = (n: number) => { let s = ''; for (let k = at + n * 1000, i = 0; i < 9; i++) { s = '0123456789abcdefghjkmnpqrstvwxyz'[k % 32] + s; k = Math.floor(k / 32) } return s + '00aaaaaa' }
  const lines = words.flatMap((w, i) => ['R', 'L'].map((k, j) => JSON.stringify({ k: 'review', card: `${k}:${w}`, g: 3, ms: 5000, id: id(i * 2 + j), t: at + (i * 2 + j) * 1000, tz: 0 })))
  gh.files.set(`progress/dev0/${new Date(at).toISOString().slice(0, 10)}.jsonl`, Buffer.from(lines.join('\n') + '\n'))
}

test('write card: intro, then graded from recall', async ({ page }) => {
  const gh = new FakeGitHub()
  withHistory(gh, ['1.01.3.土'], 1)
  await openApp(page, gh, { hash: '#/session' })
  // new words come first in turn; the writing introduction follows
  for (let i = 0; i < 12 && !(await page.getByRole('button', { name: 'Trace', exact: true }).first().isVisible()); i++) {
    const next = page.getByRole('button', { name: 'Next', exact: true }), show = page.getByRole('button', { name: 'Show answer' })
    if (await show.isVisible()) { await show.click(); await page.waitForTimeout(350); await page.getByRole('button', { name: 'Remembered' }).click() } else await next.click()
    await page.waitForTimeout(330)
  }
  await page.getByRole('button', { name: 'Trace', exact: true }).last().click()
  await drawChar(page, medians('土'))
  await page.getByRole('button', { name: 'Recall' }).last().click()
  await drawChar(page, medians('土'))
  await page.getByRole('button', { name: 'Done' }).click()
  const area = page.getByTestId('writepad')
  for (let i = 0; i < 12 && !(await area.isVisible()); i++) {
    const next = page.getByRole('button', { name: 'Next', exact: true }), show = page.getByRole('button', { name: 'Show answer' })
    if (await show.isVisible()) { await show.click(); await page.waitForTimeout(350); await page.getByRole('button', { name: 'Remembered' }).click() } else await next.click()
    await page.waitForTimeout(330)
  }
  if (shot) await page.screenshot({ path: `${shot}/write.png` })
  await drawChar(page, [[[200, 700], [800, 200]]]) // not a stroke of this character
  await drawChar(page, medians('土'))
  await expect(page.getByText('Misses: 1')).toBeVisible()
  if (shot) await page.screenshot({ path: `${shot}/written.png` })
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect.poll(async () => page.evaluate(() => new Promise((ok) => { const r = indexedDB.open('cn-app'); r.onsuccess = () => { const names = [...r.result.objectStoreNames]; const q = r.result.transaction('log').objectStore('log').getAll(); q.onsuccess = () => ok((q.result as { k: string; card?: string; g?: number; miss?: number }[]).filter((e) => e.card?.startsWith('W:')).map((e) => [e.g, e.miss, names.length])) } }))) .toEqual([[2, 1, 3]])
})

const link = (page: Page, name: string) => page.getByRole('link', { name })
const day = (n: number) => new Date(2027, 0, 4 + n, 19)
const minutesUsed = (gh: FakeGitHub, at: Date, ms: number) => {
  const t = at.getTime() - 3_600_000; let s = '', k = t
  for (let i = 0; i < 9; i++) { s = '0123456789abcdefghjkmnpqrstvwxyz'[k % 32] + s; k = Math.floor(k / 32) }
  gh.files.set(`progress/dev1/${at.toISOString().slice(0, 10)}.jsonl`, Buffer.from(JSON.stringify({ k: 'time', act: 'cards', ms, id: s + '00bbbbbb', t, tz: 480 }) + '\n'))
}

test('Today: goes on after the time limit, and shows the new day when the app wakes up the next morning', async ({ page }) => {
  await page.clock.install({ time: day(0) })
  const gh = new FakeGitHub(); minutesUsed(gh, day(0), 47 * 60_000)
  await openApp(page, gh)
  await expect(page.getByRole('heading', { name: 'Flashcards done' })).toBeVisible()
  await link(page, 'Continue flashcards').click()
  await expect(page.getByRole('heading', { name: 'Time is up' })).toBeVisible()
  await page.clock.runFor(400); await page.getByRole('button', { name: '10 more minutes' }).click()
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeVisible() // at the first tap, although 12 minutes over
  await page.goto('/#/today'); await expect(page.getByRole('heading', { name: 'Flashcards done' })).toBeVisible()
  await page.clock.setSystemTime(new Date(day(1).getTime() - 11 * 3_600_000)); await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(link(page, 'Start flashcards')).toBeVisible(); await expect(page.getByText('0 of 35 min')).toBeVisible()
})

test('a double tap does not skip the next new word', async ({ page }) => {
  await openApp(page, new FakeGitHub(), { hash: '#/session' })
  const next = page.getByRole('button', { name: 'Next', exact: true }), word = () => page.locator('.glyphs .glyph').evaluateAll((g) => g.map((x) => x.getAttribute('aria-label') ?? x.textContent).join(''))
  await next.waitFor(); await page.waitForTimeout(330)
  const seen = [await word()]
  await next.dblclick({ delay: 20 }); await page.waitForTimeout(400); seen.push(await word())
  await page.goto('/#/lesson/1/1'); const order = await page.locator('.zhs').evaluateAll((z) => z.map((x) => [...x.textContent!].filter((c) => /[\u4e00-\u9fff]/.test(c)).join('')))
  expect(seen[1]).not.toBe(''); expect(order.filter((x) => seen.includes(x)).slice(0, 2)).toEqual(seen); expect(order.indexOf(seen[1]!) - order.indexOf(seen[0]!)).toBe(1)
})

test('each card plays its sound when it appears', async ({ page }) => {
  await page.addInitScript(() => { const w = window as unknown as { plays: number }; w.plays = 0; const p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { w.plays++; return p.call(this) } })
  await openApp(page, new FakeGitHub({ audio: true }), { hash: '#/session' })
  const next = page.getByRole('button', { name: 'Next', exact: true }), plays = () => page.evaluate(() => (window as unknown as { plays: number }).plays)
  for (let i = 1; i <= 3; i++) { await expect.poll(plays).toBe(i); await page.waitForTimeout(330); await next.click() }
})

test('Learn to write leads through the words of the lesson and remembers them', async ({ page }) => {
  await openApp(page, new FakeGitHub())
  const row = page.getByRole('link', { name: /^Learn to write/ }), count = async () => Number(/(\d+) new/.exec((await row.textContent())!)?.[1])
  const before = await count(); expect(before).toBeGreaterThan(1)
  await row.click()
  const title = await page.locator('.zhs').first().textContent(); await page.waitForTimeout(330)
  for (let i = 0; i < 4 && (await page.locator('.zhs').first().textContent()) === title; i++) {
    const c = [...(title!.match(/[\u4e00-\u9fff]/g) ?? [])].filter((x, j, a) => a.indexOf(x) === j)[i]!
    await page.getByRole('button', { name: 'Trace', exact: true }).last().click(); await drawChar(page, medians(c))
    await page.getByRole('button', { name: 'Recall' }).last().click(); await drawChar(page, medians(c))
    await page.getByRole('button', { name: 'Next', exact: true }).click(); await page.waitForTimeout(330)
  }
  expect(await page.locator('.zhs').first().textContent()).not.toBe(title)
  await page.goto('/#/today'); await page.reload(); expect(await count()).toBe(before - 1)
})
