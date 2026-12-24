import { expect, test, type Page } from '@playwright/test'
import { FakeGitHub, openApp } from './helpers'

const SYMBOLS = [...'ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙㄧㄨㄩㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦ'], TONES = ['tone:ˉ', 'tone:ˊ', 'tone:ˇ', 'tone:ˋ', 'tone:˙']

/** The log as it lies on the device. */
const readLog = (page: Page) => page.evaluate(() => new Promise<Record<string, unknown>[]>((done, fail) => {
  const open = indexedDB.open('cn-app')
  open.onerror = () => fail(open.error)
  open.onsuccess = () => { const all = open.result.transaction('log').objectStore('log').getAll(); all.onsuccess = () => { open.result.close(); done(all.result) } }
}))
/** Zhuyin practice of yesterday, written straight into the log; seen after a reload. */
async function addAnswers(page: Page, answers: { item: string; ok: boolean }[]) {
  const t = Date.now() - 86_400_000
  await page.evaluate((events) => new Promise<void>((done, fail) => {
    const open = indexedDB.open('cn-app')
    open.onerror = () => fail(open.error)
    open.onsuccess = () => { const tx = open.result.transaction('log', 'readwrite'); for (const e of events) tx.objectStore('log').put(e); tx.oncomplete = () => { open.result.close(); done() }; tx.onerror = () => fail(tx.error) }
  }), [{ k: 'time', act: 'zhuyin', ms: 60_000 }, ...answers.map((a) => ({ k: 'zhuyin', ...a }))].map((e, i) => ({ ...e, id: `0${String(i).padStart(16, '0')}`, t: t + i, tz: 0 })))
  await page.reload()
}

test('dictation on paper counts the time spent writing', async ({ page }) => {
  await page.clock.install()
  await openApp(page, new FakeGitHub(), { hash: '#/practice' })
  await page.goto('/#/dictation')
  await page.getByRole('button', { name: 'On paper' }).click()
  await page.getByRole('button', { name: 'Start' }).click()
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Show text' }).waitFor()
    await page.waitForTimeout(300) // the timer starts just after the screen has appeared
    await page.clock.fastForward(180_000)
    await page.getByRole('button', { name: 'Show text' }).click()
    await page.getByRole('button', { name: 'Next' }).click()
  }
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page).toHaveURL(/practice/)
  const spent = async () => (await readLog(page)).filter((e) => e.k === 'time' && e.act === 'dictation').reduce((sum, e) => sum + (e.ms as number), 0)
  await expect.poll(spent).toBeGreaterThan(355_000)
  expect(await spent()).toBeLessThan(400_000)
})

test('Zhuyin keyboard: keys are large enough to hit on a phone', async ({ page }) => {
  await openApp(page, new FakeGitHub(), { hash: '#/practice' })
  await addAnswers(page, [...SYMBOLS, ...TONES].map((item) => ({ item, ok: true })))
  await page.goto('/#/zhuyin')
  await page.getByRole('button', { name: 'Keyboard' }).click()
  const keys = page.locator('.zkeys .btn')
  await expect(keys).toHaveCount(42)
  const boxes = () => keys.evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, z: b.getAttribute('aria-label')! } }))
  // Wide: the standard keyboard, four rows; ㄅㄆㄇㄈ stand below each other.
  let b = await boxes()
  expect(new Set(b.map((k) => Math.round(k.y))).size).toBe(4)
  expect(new Set(b.filter((k) => 'ㄅㄆㄇㄈ'.includes(k.z)).map((k) => Math.round(k.x))).size).toBe(1)
  expect(b.filter((k) => k.y === b[0]!.y).sort((p, q) => p.x - q.x).map((k) => k.z).join('')).toBe('ㄅㄉˇˋㄓˊ˙ㄚㄞㄢㄦ')
  await page.setViewportSize({ width: 390, height: 844 })
  b = await boxes()
  for (const k of b) { expect(k.h).toBeGreaterThanOrEqual(40); expect(k.w).toBeGreaterThanOrEqual(40); expect(k.x + k.w).toBeLessThanOrEqual(390) }
  expect(b.sort((p, q) => p.y - q.y || p.x - q.x).slice(0, 37).map((k) => k.z)).toEqual(SYMBOLS)
  expect(await page.locator('.full > .body').evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight])).toEqual([0, 0])
})

test('progress names Zhuyin items as she knows them', async ({ page }) => {
  await openApp(page, new FakeGitHub(), { hash: '#/practice' })
  await addAnswers(page, ['syl:ㄔ', 'ㄔ', 'tone:ˇ', 'tone:˙'].flatMap((item, k) => Array.from({ length: 6 }, (_, i) => ({ item, ok: i < k + 1 }))))
  await page.goto('/#/progress')
  const rows = page.locator('section', { hasText: 'Zhuyin most mixed up' }).locator('.row')
  await expect(rows).toHaveText([/^ㄔ chī\s*1\/6$/, /^ㄔ\s*2\/6$/, /^Tone 3\s*3\/6$/, /^Neutral tone\s*4\/6$/i])
  await expect(page.getByRole('progressbar', { name: 'ㄔ chī' })).toBeVisible()
  await expect(page.locator('main')).not.toContainText(/syl:|tone:/)
})
