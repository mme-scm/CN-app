import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EventBody, Sentence, Word } from '../../src/core/types'

const appended: EventBody[] = []
vi.mock('../../src/core/log', async (orig) => ({ ...(await orig<object>()), append: (...e: EventBody[]) => { appended.push(...e); return Promise.resolve() } }))

let doc: EventTarget & { visibilityState: string }, win: EventTarget
const show = (v: 'visible' | 'hidden') => { doc.visibilityState = v; doc.dispatchEvent(new Event('visibilitychange')) }
const tap = () => win.dispatchEvent(new Event('pointerdown'))
beforeEach(() => {
  appended.length = 0; vi.useFakeTimers({ now: 1_000_000 })
  doc = Object.assign(new EventTarget(), { visibilityState: 'visible' }); win = new EventTarget()
  vi.stubGlobal('document', doc); vi.stubGlobal('window', win); vi.stubGlobal('location', { hash: '' })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
const load = async () => ({ ...(await import('../../src/core/store')), ...(await import('../../src/core/content')) })
const wait = (s: number) => vi.advanceTimersByTime(s * 1000)
const total = () => appended.reduce((t, e) => t + (e.k === 'time' ? e.ms : 0), 0)

describe('time of an activity', () => {
  it('counts active time once, however often it is written', async () => {
    const { Timer } = await load(), x = new Timer('cards')
    wait(10); tap(); wait(20); expect(x.ms).toBe(30_000); x.flush(); expect(x.ms).toBe(0); wait(5); x.stop()
    expect(appended).toEqual([{ k: 'time', act: 'cards', ms: 30_000 }, { k: 'time', act: 'cards', ms: 5000 }])
  })
  it('stops when the app is hidden and goes on when it is shown', async () => {
    const { Timer } = await load(), x = new Timer('shadow')
    wait(10); show('hidden'); expect(total()).toBe(10_000); wait(3600); expect(x.ms).toBe(0); show('visible'); wait(7); x.stop(); expect(total()).toBe(17_000)
  })
  it('counts at most a minute of a pause without any touch', async () => {
    const { Timer } = await load(), x = new Timer('cards')
    wait(5); tap(); wait(600); expect(x.ms).toBe(65_000); tap(); wait(10); x.stop(); expect(total()).toBe(75_000)
  })
  it('writes nothing for a glance, and nothing after it was stopped', async () => {
    const { Timer } = await load(), x = new Timer('cards')
    vi.advanceTimersByTime(400); x.stop(); wait(100); show('hidden'); show('visible'); tap(); wait(100); show('hidden'); expect(appended).toEqual([])
  })
  it('a clock that jumps back never writes negative time', async () => {
    const { Timer } = await load(), x = new Timer('cards')
    wait(5); vi.setSystemTime(0); expect(x.ms).toBeGreaterThanOrEqual(0); x.stop(); for (const e of appended) expect((e as { ms: number }).ms).toBeGreaterThan(0)
  })
})

describe('sentence with a blank', () => {
  const sent = (id: string, zh: string): Sentence => ({ id, zh, toks: [], py: '', pyGen: false, en: null, spk: null })
  const word = (forms: string[], ex: string[]): Word => ({ id: 'w', vol: 1, lesson: 1, part: 1, order: 1, group: '', write: true, zh: forms[0]!, forms: forms.map((zh) => ({ zh, toks: [] })), py: '', pos: null, en: '', ex, verified: true })
  const setup = async (...s: Sentence[]) => { const m = await load(); m.library.value = { manifest: {} as never, lessons: [], words: new Map(), sentences: new Map(s.map((x) => [x.id, x])), strokes: new Map(), clips: new Map(), lookalikes: [] }; return m.clozeFor }
  it('is one that contains the word exactly once and leaves enough around it', async () => {
    const f = await setup(sent('a', '犀牛看犀牛。'), sent('b', '犀牛！'), sent('c', '犀牛很！'), sent('d', '山羊看見犀牛了。'), sent('e', '山羊來了。'))
    expect(f(word(['犀牛'], ['a', 'b', 'c', 'd']))).toEqual({ sentence: 'd', form: '犀牛' })
    expect(f(word(['犀牛'], ['a', 'b', 'c', 'e', 'gone']))).toBeNull(); expect(f(word(['犀牛'], []))).toBeNull(); expect(f(undefined)).toBeNull()
  })
  it('falls back to the shortest sentence of the lesson, but not where the word is part of a longer one', async () => {
    const m = await load(), w = word(['牛'], ['gone']), longer = { ...word(['犀牛'], []), id: 'v' }
    const s = [sent('a', '那隻犀牛在河邊。'), sent('b', '牛在河邊吃草呢。'), sent('c', '牛在吃草。'), sent('d', '牛！')]
    m.library.value = { manifest: {} as never, lessons: [{ vol: 1, lesson: 1, title: { zh: '', en: '', toks: [] }, complete: true, words: [w, longer], sentences: s, texts: [], grammar: [] }], words: new Map([[w.id, w], [longer.id, longer]]), sentences: new Map(s.map((x) => [x.id, x])), strokes: new Map(), clips: new Map(), lookalikes: [] }
    expect(m.clozeFor(w)).toEqual({ sentence: 'c', form: '牛' }); expect(m.clozeFor(longer)).toEqual({ sentence: 'a', form: '犀牛' })
    expect(m.clozeFor({ ...w, lesson: 2 })).toBeNull(); expect(m.clozeFor({ ...w, cloze: false })).toBeNull()
    // Listed twice: two meanings, so only the examples printed under each entry are safe.
    const twice = { ...w, id: 'w2' }; m.library.value = { ...m.library.value!, words: new Map([[w.id, w], [twice.id, twice], [longer.id, longer]]) }
    expect(m.clozeFor(twice)).toBeNull(); expect(m.clozeFor({ ...twice, ex: ['c'] })).toEqual({ sentence: 'c', form: '牛' })
  })
  it('accepts any written form of the word', async () => {
    const f = await setup(sent('a', '這塊石頭很重。'))
    expect(f(word(['石塊', '石頭'], ['a']))).toEqual({ sentence: 'a', form: '石頭' })
  })
})

describe('addresses', () => {
  it('carry ids with Chinese characters, dots and slashes there and back', async () => {
    const m = await load(); m.startRouter(); expect(m.route.value).toEqual(['today'])
    for (const parts of [['learn', '1.01.1.犀牛'], ['lesson', '1', '2'], ['text', 'a/b %#?']]) { m.go(...parts); win.dispatchEvent(new Event('hashchange')); expect(m.route.value).toEqual(parts) }
    location.hash = ''; win.dispatchEvent(new Event('hashchange')); expect(m.route.value).toEqual(['today'])
  })
})
