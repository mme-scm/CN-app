import { expect, test, type Page } from '@playwright/test'
import { FakeGitHub, openApp } from './helpers'

const SYMBOLS = [...'ㄅㄆㄇㄈㄉㄊㄋㄌㄍㄎㄏㄐㄑㄒㄓㄔㄕㄖㄗㄘㄙㄧㄨㄩㄚㄛㄜㄝㄞㄟㄠㄡㄢㄣㄤㄥㄦ'], TONES = ['tone:ˉ', 'tone:ˊ', 'tone:ˇ', 'tone:ˋ', 'tone:˙']

/** The log as it lies on the device. */
const readLog = (page: Page) => page.evaluate(() => new Promise<Record<string, unknown>[]>((done, fail) => {
  const open = indexedDB.open('cn-app')
  open.onerror = () => fail(open.error)
  open.onsuccess = () => { const all = open.result.transaction('log').objectStore('log').getAll(); all.onsuccess = () => { open.result.close(); done(all.result) } }
}))
const setting = (key: string, value: unknown) => ({ k: 'set', key, value })
/** Zhuyin practice of yesterday, written straight into the log; seen after a reload. */
async function addAnswers(page: Page, answers: { item: string; ok: boolean }[], more: object[] = []) {
  const t = Date.now() - 86_400_000
  await page.evaluate((events) => new Promise<void>((done, fail) => {
    const open = indexedDB.open('cn-app')
    open.onerror = () => fail(open.error)
    open.onsuccess = () => { const tx = open.result.transaction('log', 'readwrite'); for (const e of events) tx.objectStore('log').put(e); tx.oncomplete = () => { open.result.close(); done() }; tx.onerror = () => fail(tx.error) }
  }), [{ k: 'time', act: 'zhuyin', ms: 60_000 }, ...more, ...answers.map((a) => ({ k: 'zhuyin', ...a }))].map((e, i) => ({ ...e, id: `0${String(i).padStart(16, '0')}`, t: t + i, tz: 0 })))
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

test.describe('Zhuyin with recordings', () => {
  /** A tap right after something new has appeared is ignored (src/ui/settle.ts). */
  const settled = (page: Page) => page.waitForTimeout(350)
  const pressed = (page: Page, name: string) => page.getByRole('button', { name, exact: true, pressed: true })
  const answers = async (page: Page) => (await readLog(page)).filter((e) => e.k === 'zhuyin' && (e.t as number) > Date.now() - 3_600_000)
  /** Slower sound: a real clip lasts about a second, longer than the pause before the next question. Notes every clip that is cut off. */
  const slow = (page: Page) => page.addInitScript(() => {
    const { play, pause } = HTMLMediaElement.prototype, w = window as unknown as { cuts: number }
    w.cuts = 0
    HTMLMediaElement.prototype.play = function () { this.defaultPlaybackRate = this.playbackRate = 0.4; return play.call(this) }
    HTMLMediaElement.prototype.pause = function () { if (!this.paused && !this.ended && this.currentTime > 0) w.cuts++; pause.call(this) }
  })

  test('new symbols play one after the other, and each has a button', async ({ page }) => {
    await openApp(page, new FakeGitHub(), { hash: '#/practice' })
    await page.goto('/#/zhuyin')
    await page.getByRole('button', { name: 'New symbols' }).click()
    for (const z of 'ㄅㄆㄇㄈ') await pressed(page, `Play ${z}`).waitFor({ timeout: 5000 })
    await expect(page.getByRole('button', { pressed: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Play ㄆ' }).click()
    await pressed(page, 'Play ㄆ').waitFor()
    await page.getByRole('button', { name: 'Close' }).click()
    await settled(page)
    await page.getByRole('button', { name: 'Table' }).click()
    await expect(page.getByRole('button', { name: /^Play .$/ })).toHaveCount(37 + 3) // the medials again among the finals
    await expect(page.getByRole('button', { name: /^Play ..$/ })).toHaveCount(13)
    await expect(page.getByRole('button', { pressed: true, name: /^Play/ })).toHaveCount(0)
    await page.getByRole('button', { name: 'Play ㄩㄝ' }).click()
    await pressed(page, 'Play ㄩㄝ').waitFor()
  })

  test('the right symbol is heard after the answer, to its end', async ({ page }) => {
    await slow(page)
    await openApp(page, new FakeGitHub(), { hash: '#/practice' })
    await addAnswers(page, [...'ㄅㄆㄇㄈ'].map((item) => ({ item, ok: true })))
    await page.goto('/#/zhuyin')
    await page.getByRole('button', { name: 'Symbols', exact: true }).click()
    const NAMES: Record<string, string> = { ㄅ: 'b', ㄆ: 'p', ㄇ: 'm', ㄈ: 'f' }, choices = page.locator('.choices .btn'), cuts = () => page.evaluate(() => (window as unknown as { cuts: number }).cuts)
    for (const ok of [true, false]) {
      await expect(page.getByRole('button', { name: /^Play/ })).toHaveCount(0) // it would give the answer away
      await settled(page)
      const asked = (await page.locator('.stage').innerText()).trim(), z = Object.keys(NAMES).find((k) => asked.startsWith(k) || asked.startsWith(NAMES[k]!))!, texts = (await choices.allInnerTexts()).map((x) => x.trim())
      const at = texts.findIndex((x) => (x === z || x === NAMES[z]) === ok); expect(at, `${asked}: ${texts.join(' ')}`).toBeGreaterThanOrEqual(0)
      const before = await cuts(); await choices.nth(at).click()
      await pressed(page, `Play ${z}`).waitFor({ timeout: 3000 })
      await expect.poll(async () => (await answers(page)).at(-1)).toMatchObject({ item: z, ok })
      // Right: the next question waits for the end of the sound. Wrong: it waits for her.
      if (ok) { await expect(page.locator('.choices .btn.good')).toHaveCount(0, { timeout: 6000 }); expect(await cuts()).toBe(before) } else { await page.waitForTimeout(3500); await expect(page.locator('.choices .btn.bad')).toHaveCount(1) }
    }
  })

  test('by ear: hear a symbol, choose it; logged like the other rounds', async ({ page }) => {
    await openApp(page, new FakeGitHub(), { hash: '#/practice' })
    await addAnswers(page, SYMBOLS.map((item) => ({ item, ok: true })))
    await page.goto('/#/zhuyin')
    await page.getByRole('button', { name: 'By ear' }).click()
    for (let i = 1; i <= 3; i++) {
      await pressed(page, 'Play').waitFor({ timeout: 3000 }) // the name does not tell which symbol it is
      await expect(page.locator('.choices .btn')).toHaveCount(4)
      await expect(page.locator('.stage')).not.toContainText(/[ㄅ-ㄯ]/)
      await settled(page)
      const had = (await answers(page)).length
      await page.keyboard.press('1')
      const good = page.locator('.choices .btn.good')
      const z = (await good.getAttribute('aria-label'))!
      await expect(page.getByRole('button', { name: `Play ${z}` })).toBeVisible()
      await expect.poll(async () => (await answers(page)).length).toBe(had + 1)
      expect((await answers(page)).at(-1)).toMatchObject({ item: z, ok: (await page.locator('.choices .btn.bad').count()) === 0 })
      await page.keyboard.press('Enter')
      await expect(page.locator('.choices .btn.good')).toHaveCount(0)
    }
  })

  test('autoplay off: silent until she taps, except by ear', async ({ page }) => {
    await openApp(page, new FakeGitHub(), { hash: '#/practice' })
    await addAnswers(page, SYMBOLS.map((item) => ({ item, ok: true })), [setting('autoplay', false)])
    await page.goto('/#/zhuyin')
    await page.locator('button.row').first().click()
    await expect(page.getByRole('button', { name: /^Play .$/ })).toHaveCount(4)
    for (let i = 0; i < 8; i++) { await expect(page.getByRole('button', { pressed: true })).toHaveCount(0); await page.waitForTimeout(50) }
    await page.getByRole('button', { name: 'Close' }).click()
    await settled(page)
    await page.getByRole('button', { name: 'By ear' }).click()
    await pressed(page, 'Play').waitFor({ timeout: 3000 })
  })

  test('without recordings nothing of this shows', async ({ page }) => {
    await openApp(page, new FakeGitHub({ audio: false }), { hash: '#/practice' })
    await addAnswers(page, SYMBOLS.map((item) => ({ item, ok: true })))
    await page.goto('/#/zhuyin')
    await expect(page.getByRole('button', { name: 'Mixed' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'By ear' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Table' }).click()
    await expect(page.getByText('-iong')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Play/ })).toHaveCount(0)
    await page.getByRole('button', { name: 'Practice' }).click()
    await page.locator('button.row').first().click()
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Play/ })).toHaveCount(0)
    await settled(page)
    await page.getByRole('button', { name: 'Start' }).click()
    await settled(page)
    await page.locator('.choices .btn').first().click()
    await expect(page.locator('.choices .btn.good')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Play/ })).toHaveCount(0)
  })
})

test('a double tap on Close after the results stays on Practice', async ({ page }) => {
  await openApp(page, new FakeGitHub(), { hash: '#/practice' })
  await page.goto('/#/tones'); await page.getByRole('button', { name: 'Start' }).click()
  for (let i = 0; i < 60 && !(await page.getByRole('button', { name: 'Close' }).nth(1).isVisible()); i++) { await page.keyboard.press('1'); await page.waitForTimeout(60); const next = page.getByRole('button', { name: 'Next', exact: true }); if (await next.isVisible() && await next.isEnabled()) await next.click() }
  await page.getByRole('button', { name: 'Close' }).nth(1).scrollIntoViewIfNeeded(); await page.waitForTimeout(330)
  const box = (await page.getByRole('button', { name: 'Close' }).nth(1).boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.click(x, y); await page.waitForTimeout(130); await page.mouse.click(x, y); await page.waitForTimeout(400)
  await expect(page).toHaveURL(/#\/practice$/)
})
