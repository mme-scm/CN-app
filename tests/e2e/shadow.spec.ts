import { expect, test, type Page } from '@playwright/test'
import { FakeGitHub, openApp } from './helpers'

/** A microphone that delivers its sound at once: `speech` seconds of voice, then quiet. Long takes need no waiting. */
async function microphone(page: Page, speech: number) {
  await page.addInitScript((speech) => {
    const RATE = 16000, BLOCK = RATE / 50
    const sound = (t: number) => 0.0004 * Math.sin(t * 9e4) + (t > 0.4 && t < 0.4 + speech && t % 0.4 < 0.33 ? [1, 2, 3].reduce((s, k) => s + (0.05 / k) * Math.sin(2 * Math.PI * 180 * k * t), 0) : 0)
    class Context {
      state = 'running'; sampleRate = RATE; destination = {}
      audioWorklet = { addModule: async () => {} }
      createMediaStreamSource() { return { connect(n: { start: () => void }) { n.start(); return { connect() {} } }, disconnect() {} } }
      async close() {}
    }
    class Node {
      port = { onmessage: null as ((e: { data: Float32Array }) => void) | null, postMessage: () => { this.on = false } }
      on = true; n = 0
      disconnect() { this.on = false }
      start() {
        const pump = () => {
          for (let k = 0; k < 40 && this.on; k++) { const at = this.n; this.n += BLOCK; this.port.onmessage?.({ data: Float32Array.from({ length: BLOCK }, (_, i) => sound((at + i) / RATE)) }) }
          if (this.on) setTimeout(pump, 4)
        }
        setTimeout(pump, 4)
      }
    }
    Object.assign(window, { AudioContext: Context, AudioWorkletNode: Node })
    const track = { addEventListener() {}, removeEventListener() {}, stop() {} }
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [track] }) } })
  }, speech)
}
const TEXT = '#/shadow/1.01.1.d'
const model = (page: Page) => page.locator('.contours path.model').first()
const own = (page: Page) => page.locator('.contours path.own')
const record = async (page: Page) => {
  await page.getByRole('button', { name: 'Record' }).click()
  await expect(page.getByRole('button', { name: 'You', exact: true })).toBeEnabled({ timeout: 20_000 })
}

test('draws a complete take over the model', async ({ page }) => {
  await microphone(page, 4)
  await openApp(page, new FakeGitHub(), { hash: TEXT })
  await expect(model(page)).toBeAttached()
  await record(page)
  await expect(own(page).first()).toBeAttached()
  await expect(page.getByText('Time limit reached')).toHaveCount(0)
})

test('says when the time limit cut a take, and does not draw it', async ({ page }) => {
  await microphone(page, 600)
  await openApp(page, new FakeGitHub(), { hash: TEXT })
  await expect(model(page)).toBeAttached()
  await record(page)
  await expect(page.getByText('Time limit reached')).toBeVisible()
  await expect(own(page)).toHaveCount(0)
  await expect(model(page)).toBeAttached()
})

test('names the lines inside the chart, also with larger text', async ({ page }) => {
  await microphone(page, 4)
  await openApp(page, new FakeGitHub())
  for (const size of ['', '30px']) {
    await page.evaluate((v) => { document.documentElement.style.setProperty('--text-s', v); location.hash = '#/today' }, size)
    await page.evaluate((h) => { location.hash = h }, TEXT)
    await expect(model(page)).toBeAttached()
    await record(page)
    await expect(own(page).first()).toBeAttached()
    const over = await page.evaluate(() => {
      const chart = document.querySelector('.contours')!.getBoundingClientRect(), names = [...document.querySelectorAll('.contours g text')].map((x) => x.getBoundingClientRect())
      const lines = Math.max(...[...document.querySelectorAll('.contours > path')].map((x) => x.getBoundingClientRect().right))
      return { names: names.length, right: Math.max(...names.map((r) => r.right)) - chart.right, overlap: names.length === 2 ? Math.min(names[0]!.bottom, names[1]!.bottom) - Math.max(names[0]!.top, names[1]!.top) : 0, lines: lines - Math.min(...names.map((r) => r.left)) }
    })
    expect(over.names).toBe(2)
    expect(over.right, `text size ${size}`).toBeLessThanOrEqual(1)
    expect(over.overlap, `text size ${size}`).toBeLessThanOrEqual(1)
    expect(over.lines, `text size ${size}`).toBeLessThan(0)
  }
})

test('keeps chart and record button on a small screen, whatever the sentence', async ({ page }) => {
  await microphone(page, 4)
  await page.setViewportSize({ width: 390, height: 844 })
  await openApp(page, new FakeGitHub(), { hash: TEXT })
  await expect(model(page)).toBeAttached()
  const fits = () => page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect(), chart = box('.contours'), foot = box('.foot')
    return { chart: foot.top - chart.bottom, button: innerHeight - box('.foot .btn.primary').bottom, height: chart.height, wide: document.documentElement.scrollWidth - innerWidth }
  })
  for (const own of [false, true]) {
    if (own) await record(page)
    const f = await fits()
    expect(f.chart).toBeGreaterThanOrEqual(0)
    expect(f.button).toBeGreaterThanOrEqual(0)
    expect(f.height).toBeGreaterThan(120)
    expect(f.wide).toBeLessThanOrEqual(0)
  }
  // The rest of the sentence is reached by scrolling inside it. iPadOS shows no scroll bar, so the edge says that more follows.
  const saying = page.locator('.saying'), last = saying.getByText('頭')
  await expect(saying).toHaveClass(/more/)
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport()
  await saying.evaluate((x) => x.scrollTo(0, x.scrollHeight))
  await expect(saying).not.toHaveClass(/more/)
  await page.setViewportSize({ width: 820, height: 1180 })
  await expect(saying).not.toHaveClass(/more/)
  expect((await fits()).chart).toBeGreaterThanOrEqual(0)
})

test('shows Pinyin without Zhuyin when Zhuyin is switched off', async ({ page }) => {
  await openApp(page, new FakeGitHub(), { hash: '#/settings' })
  const zhuyin = page.getByRole('switch', { name: 'Zhuyin', exact: true })
  await zhuyin.uncheck()
  await page.goto('/' + TEXT)
  const readings = page.locator('.full .bpmf')
  await expect(page.getByRole('button', { name: '+ Pinyin' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.full .py').first()).toBeVisible()
  await expect(readings).toHaveCount(0)
  await page.getByRole('button', { name: '+ Zhuyin' }).click()
  await expect(readings.first()).toBeVisible()
  await page.goto('/#/settings'); await zhuyin.check(); await page.goto('/' + TEXT)
  await page.getByRole('button', { name: '+ Pinyin' }).click()
  await expect(readings.first()).toBeVisible()
})
