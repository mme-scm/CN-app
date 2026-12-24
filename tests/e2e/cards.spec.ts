import { expect, test } from '@playwright/test'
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
    await page.waitForTimeout(80)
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
    await page.waitForTimeout(80)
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
