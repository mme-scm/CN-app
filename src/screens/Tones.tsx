import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { play, stop } from '../core/audio'
import { library } from '../core/content'
import { contrastWord, heard, nextTone, samePattern, toneItems, type Tallies, type ToneItem } from '../core/drills'
import { append } from '../core/log'
import type { Tone } from '../core/phonetics'
import { eligible } from '../core/queue'
import { deck, go, settings, state, Timer } from '../core/store'
import type { Activity } from '../core/types'
import { t } from '../strings'
import '../styles/drills.css'
import { Actions, Button, FullScreen, Help, Notice, Page, PlayButton, Row, Rows, Section, Seg, Stack, Table, Text, Zh } from '../ui/kit'

/* ---------- shared by the four drills ---------- */
export const leave = () => { if (history.length > 1) history.back(); else go('practice') }
export const AUTO_NEXT_MS = 900

/** One question: what is asked, how it is answered, and the action row, each in a fixed place. */
export function Drill({ title, i, n, top, stage, answers, hold, onClose = leave, children }: {
  title: string; i: number; n: number; stage: ComponentChildren; answers?: ComponentChildren; children: ComponentChildren
  /** start at the top: what is there keeps its place when more appears, and stays clear of the on-screen keyboard */ top?: boolean
  /** any tap on the stage: she is looking at something, so do not go on by itself */ hold: () => void
  onClose?: () => void
}) {
  return (
    <FullScreen title={title} onClose={onClose} right={<Text num muted>{t('drill.count', { i, n })}</Text>}>
      <div class="drill"><div class={top ? 'stage top' : 'stage'} onClickCapture={hold}>{stage}</div><div>{answers}</div><Actions>{children}</Actions></div>
    </FullScreen>
  )
}
/** Log the active time while `on`. */
export function useTimer(act: Activity, on: boolean) {
  useEffect(() => {
    if (!on) return
    const timer = new Timer(act)
    window.addEventListener('keydown', timer.touch, true)
    return () => { window.removeEventListener('keydown', timer.touch, true); timer.stop() }
  }, [on])
}
/** Keyboard control, except while typing in a field. The handler returns true when it used the key. */
export function useKeys(handler: (e: KeyboardEvent) => boolean | void) {
  const f = useRef(handler)
  f.current = handler
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      // Enter and Space on a focused control outside the question belong to that control.
      const at = e.target as Element, own = at instanceof HTMLInputElement || ((e.key === 'Enter' || e.key === ' ') && !!at.closest?.('.topbar button, .page button, a'))
      if (!own && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && f.current(e)) e.preventDefault()
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [])
}
/** Going on to the next question: by itself after a right answer, unless she does something with it first. */
export function useAdvance(next: () => void) {
  const f = useRef(next), id = useRef(0)
  f.current = next
  const cancel = () => clearTimeout(id.current)
  useEffect(() => cancel, [])
  return { soon: () => { cancel(); id.current = window.setTimeout(() => f.current(), AUTO_NEXT_MS) }, cancel, now: () => { cancel(); f.current() } }
}

/** Contours of the tones: level, rising, dipping, falling; a dot for the neutral tone. */
const CONTOUR: Record<Tone, string> = { 1: 'M4 6h16', 2: 'M6 10.5L18 1.5', 3: 'M5 3l7 6.5L19 3', 4: 'M6 1.5l12 9', 5: 'M12 6h.01' }
export const ToneMark = ({ k }: { k: Tone }) => <svg class={k === 5 ? 'tonemark dot' : 'tonemark'} viewBox="0 0 24 12" aria-hidden="true"><path d={CONTOUR[k]} /></svg>

/* ---------- tone pairs ---------- */
const MIN_WORDS = 8
const IDLE_MS = 60_000
const FIRST = [1, 2, 3, 4] as const, SECOND = [1, 2, 3, 4, 5] as const
const toneName = (n: Tone) => (n === 5 ? t('tones.neutral') : t('tones.tone', { n }))
const patternText = (p: string) => (p === heard(p) ? p : t('tones.sandhi', { written: p, heard: heard(p) }))
interface Result { item: ToneItem; got: string; ok: boolean }

export function Tones() {
  const [items] = useState(() => toneItems(eligible(state.value, deck.value).values(), deck.value.hasAudio))
  const [phase, setPhase] = useState<'start' | 'run' | 'end'>('start')
  const [asked, setAsked] = useState<ToneItem[]>([])
  const [results, setResults] = useState<Result[]>([])
  const [first, setFirst] = useState<Tone | null>(null)
  const spent = useRef({ ms: 0, since: 0 })
  useTimer('tones', phase === 'run')
  useEffect(() => stop, [])

  const item = asked[asked.length - 1]
  const result = results.length === asked.length ? results[results.length - 1] : undefined
  const n = settings.value.toneSessionSize

  const ask = (before: ToneItem[]) => {
    const x = nextTone(items, state.value.tones, before, Math.random)
    setAsked([...before, x]); setFirst(null)
    void play(x.id)
  }
  const start = () => { spent.current = { ms: 0, since: Date.now() }; setResults([]); setPhase('run'); ask([]) }
  const advance = useAdvance(() => {
    if (!result) return
    if (asked.length >= n || spent.current.ms >= settings.value.toneMinutes * 60_000) { stop(); setPhase('end') } else ask(asked)
  })
  const answer = (second: Tone) => {
    if (!item || !first || result) return
    const got = `${first}-${second}`, ok = samePattern(got, item.pattern)
    // An answer that sounds the same is right, so it is logged as the pattern of the word.
    void append({ k: 'tone', clip: item.id, want: item.pattern, got: ok ? item.pattern : got })
    const now = Date.now()
    spent.current = { ms: spent.current.ms + Math.min(IDLE_MS, now - spent.current.since), since: now }
    setResults([...results, { item, got, ok }])
    if (ok) advance.soon(); else void play(item.id)
  }
  useKeys((e) => {
    if (phase !== 'run') { if (e.key === 'Enter' && items.length >= MIN_WORDS) { start(); return true } return }
    if (e.key === ' ') { advance.cancel(); if (item) void play(item.id); return true }
    if (result) { if (e.key === 'Enter') { advance.now(); return true } return }
    if (e.key === 'Backspace') { setFirst(null); return true }
    const k = (e.key === '0' ? 5 : Number(e.key)) as Tone
    if (first && SECOND.includes(k)) { answer(k); return true }
    if (!first && k !== 5 && FIRST.includes(k)) { setFirst(k); return true }
  })

  if (items.length < MIN_WORDS) return <FullScreen onClose={leave}><Page title={t('act.tones')}><Notice>{t('tones.needAudio')}<Help k="help.tones.audio" /></Notice></Page></FullScreen>
  if (phase === 'start') {
    return (
      <FullScreen onClose={leave}>
        <Page title={t('act.tones')}>
          <Help k="help.tones.start" />
          <Actions><Button kind="primary" big onClick={start}>{t('drill.start')}</Button></Actions>
          {state.value.tones.size > 0 && <Section title={t('tones.pairs')}><Grid items={items} tally={state.value.tones} /></Section>}
        </Page>
      </FullScreen>
    )
  }
  if (phase === 'end' || !item) return <End items={items} results={results} again={start} />

  const word = library.value!.words.get(item.id)!
  const other = result && !result.ok ? contrastFor(items, result) : null
  const chosen = result ? result.got.split('-').map(Number) : [first]
  const right = [item.pattern, heard(item.pattern), ...(result?.ok ? [result.got] : [])].map((p) => p.split('-').map(Number))
  const button = (place: 0 | 1, k: Tone) => {
    const good = !!result && right.some((p) => p[place] === k), mine = chosen[place] === k
    return (
      <Button key={`${place}${k}`} label={`${t('tones.syllable', { n: place + 1 })}, ${toneName(k)}`} kind={good ? 'good' : result && mine ? 'bad' : undefined} icon={good && mine ? 'check' : result && mine ? 'close' : undefined}
        pressed={!result && mine} onClick={() => { if (!result) { if (place === 0) setFirst(k); else answer(k) } }} disabled={!result && place === 1 && !first}>
        <ToneMark k={k} /><span>{k}</span>
      </Button>
    )
  }
  return (
    <Drill title={t('act.tones')} i={asked.length} n={n} hold={advance.cancel} top
      stage={
        <>
          <PlayButton id={item.id} big />
          {result && <Zh toks={word.forms[0]!.toks} size="l" zhuyin pinyin />}
          {result && <Text muted>{word.en}</Text>}
          {result && (
            <Stack gap="tight">
              <Text num><strong>{t('drill.answer')} {patternText(item.pattern)}</strong></Text>
              {result.got !== item.pattern && <Text num>{t('drill.yours')} {patternText(result.got)}</Text>}
            </Stack>
          )}
          {result?.ok && result.got !== item.pattern && <Help k="help.tones.sandhi" />}
          {result && other && <Rows><Row start={<PlayButton id={other.id} />} end={<Text num muted>{patternText(other.pattern)}</Text>}><Zh toks={library.value!.words.get(other.id)!.forms[0]!.toks} size="s" zhuyin pinyin /></Row></Rows>}
        </>
      }
      answers={
        <div class="tonepad">
          <Text small muted>{t('tones.syllable', { n: 1 })}</Text>{FIRST.map((k) => button(0, k))}<span />
          <Text small muted>{t('tones.syllable', { n: 2 })}</Text>{SECOND.map((k) => button(1, k))}
        </div>
      }
    >
      <Button kind="primary" big disabled={!result} onClick={advance.now}>{t('common.next')}</Button>
    </Drill>
  )
}

/** Stable for one answer, although the screen renders again. */
const chosenContrast = new WeakMap<Result, ToneItem | null>()
function contrastFor(items: ToneItem[], r: Result): ToneItem | null {
  if (!chosenContrast.has(r)) chosenContrast.set(r, contrastWord(items, r.got, r.item, Math.random))
  return chosenContrast.get(r)!
}

function End({ items, results, again }: { items: ToneItem[]; results: Result[]; again: () => void }) {
  const [scope, setScope] = useState<'session' | 'total'>('session')
  const session = new Map<string, { n: number; ok: number }>()
  for (const r of results) { const x = session.get(r.item.pattern) ?? { n: 0, ok: 0 }; session.set(r.item.pattern, { n: x.n + 1, ok: x.ok + (r.ok ? 1 : 0) }) }
  const missed = [...new Map(results.filter((r) => !r.ok).map((r) => [r.item.zh, r])).values()]
  return (
    <FullScreen onClose={leave}>
      <Page title={t('act.tones')} aside={<Text num>{t('drill.score', { ok: results.filter((r) => r.ok).length, n: results.length })}</Text>}>
        <Section title={t('tones.pairs')} aside={<Seg label={t('tones.pairs')} value={scope} options={[['session', t('tones.session')], ['total', t('tones.total')]]} onChange={setScope} />}>
          <Grid items={items} tally={scope === 'session' ? session : state.value.tones} />
        </Section>
        {missed.length > 0 && (
          <Section title={t('drill.missed')}>
            <Rows>{missed.map((r) => { const w = library.value!.words.get(r.item.id)!; return <Row key={r.item.id} start={<PlayButton id={w.id} />} end={<Text num muted>{patternText(r.item.pattern)}</Text>}><Stack gap="tight"><Zh toks={w.forms[0]!.toks} zhuyin pinyin /><Text small muted>{w.en}</Text></Stack></Row> })}</Rows>
          </Section>
        )}
        <Actions><Button big onClick={again}>{t('drill.again')}</Button><Button kind="primary" big onClick={leave}>{t('common.close')}</Button></Actions>
      </Page>
    </FullScreen>
  )
}

/** Right answers and number of answers for every pair of tones. */
function Grid({ items, tally }: { items: ToneItem[]; tally: Tallies }) {
  const exists = new Set(items.map((i) => i.pattern))
  const head = (k: Tone) => <span class="tonehead"><ToneMark k={k} />{k}</span>
  return (
    <Stack gap="tight">
      <Table label={t('tones.pairs')} head={['', ...SECOND.map(head)]} rows={FIRST.map((a) => [head(a), ...SECOND.map((b) => {
        const x = tally.get(`${a}-${b}`)
        return <span class="num">{x ? t('drill.count', { i: x.ok, n: x.n }) : exists.has(`${a}-${b}`) ? t('drill.none') : ''}</span>
      })])} />
      <Help k="help.tones.pairs" />
    </Stack>
  )
}
