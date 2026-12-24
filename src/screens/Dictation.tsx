import { useEffect, useRef, useState } from 'preact/hooks'
import { play, stop } from '../core/audio'
import { library } from '../core/content'
import { checkPinyin, dictationItems, drillTally, need, pinyinPreview, sample, syllables, type DictationItem, type SylCheck } from '../core/drills'
import { append, events } from '../core/log'
import { eligible } from '../core/queue'
import { deck, route, settings, state } from '../core/store'
import { t } from '../strings'
import { Drill, leave, useAdvance, useKeys, useTimer } from '../ui/drill'
import { Actions, Button, Cluster, Field, FullScreen, Help, Notice, Page, PlayButton, Row, Rows, Section, Seg, Stack, Text, Zh } from '../ui/kit'

type Mode = 'type' | 'paper'
type Material = 'both' | 'word' | 'sentence'
const ROUND = 10
/** Writing a sentence by hand takes minutes in which she does not touch the screen. */
const PAPER_IDLE_MS = 300_000
/** What she writes: characters, also those that are only part of a syllable (兒). */
const written = (item: DictationItem) => item.toks.filter((k): k is [string, string, string] => typeof k !== 'string' && !!k[1].trim())

/** dictation, dictation/3, dictation/1.3 or dictation/1/3 */
function lessonArg(unlocked: string[]): string | null {
  const a = route.value.slice(1)
  if (!a.length) return null
  const want = a.join('.')
  return unlocked.find((k) => k === want || (a.length === 1 && k.split('.')[1] === want)) ?? want
}

export function Dictation() {
  const [items] = useState(() => dictationItems(library.value!.lessons, eligible(state.value, deck.value), state.value.unlocked, deck.value.hasAudio))
  const lessons = [...new Set(items.map((i) => i.lesson))]
  const volumes = new Set(lessons.map((l) => l.split('.')[0]))
  const [lesson, setLesson] = useState(() => lessonArg([...state.value.unlocked]))
  const [mode, setMode] = useState<Mode>('type')
  const [material, setMaterial] = useState<Material>('both')
  const [round, setRound] = useState<DictationItem[]>([])
  const [results, setResults] = useState<boolean[]>([])
  const [at, setAt] = useState(0)
  const [typed, setTyped] = useState('')
  const [check, setCheck] = useState<ReturnType<typeof checkPinyin> | null>(null)
  const [shown, setShown] = useState(false)
  const [marked, setMarked] = useState<ReadonlySet<number>>(new Set())
  const form = useRef<HTMLFormElement>(null)
  const item = round[at]
  const running = !!item
  useTimer('dictation', running, mode === 'paper' ? PAPER_IDLE_MS : undefined)
  useEffect(() => stop, [])

  const pool = items.filter((i) => (!lesson || i.lesson === lesson) && (material === 'both' || i.kind === material))
  const show = (r: DictationItem[], i: number) => {
    setAt(i); setTyped(''); setCheck(null); setShown(false); setMarked(new Set())
    if (r[i]) void play(r[i].id); else stop()
  }
  const start = () => {
    const tally = drillTally(events.value, 'dictation')
    const r = sample(pool, ROUND, (i) => need(tally.get(i.id)), Math.random)
    setRound(r); setResults([]); show(r, 0)
  }
  const advance = useAdvance(() => show(round, at + 1))
  useEffect(() => { if (running && mode === 'type') form.current?.querySelector('input')?.focus() }, [at, running])

  const submit = () => {
    if (!item) return
    if (check) return advance.now()
    if (!typed.trim()) return
    const c = checkPinyin(syllables(item.toks), typed)
    void append({ k: 'drill', act: 'dictation', item: item.id, ok: c.ok, got: typed.trim() })
    setCheck(c); setResults([...results, c.ok])
    if (c.ok) advance.soon()
  }
  /** Her own marks: `got` lists the characters she got wrong. */
  const finishPaper = () => {
    if (!item) return
    const s = written(item), ok = marked.size === 0
    void append({ k: 'drill', act: 'dictation', item: item.id, ok, ...(ok ? {} : { got: `paper:${[...marked].sort((a, b) => a - b).map((i) => s[i]![0]).join('')}` }) })
    setResults([...results, ok]); show(round, at + 1)
  }
  useKeys((e) => {
    if (!item) { if (e.key === 'Enter' && pool.length) { start(); return true } return }
    if (e.key === ' ') { advance.cancel(); void play(item.id); return true }
    if (e.key === 'Enter') { if (mode === 'type') submit(); else if (shown) finishPaper(); else setShown(true); return true }
  })

  if (!round.length) {
    const locked = lesson !== null && !state.value.unlocked.has(lesson)
    return (
      <FullScreen onClose={leave}>
        <Page title={t('act.dictation')}>
          {!items.length ? <Notice>{t('common.noAudio')}<Help k="help.dictation.audio" /></Notice> : (
            <>
              <Section title={t('dictation.mode')}>
                <Cluster><Seg label={t('dictation.mode')} value={mode} options={[['type', t('dictation.type')], ['paper', t('dictation.paper')]]} onChange={setMode} /></Cluster>
                <Help k={mode === 'type' ? 'help.dictation.type' : 'help.dictation.paper'} />
              </Section>
              <Section title={t('dictation.material')}>
                <Cluster><Seg label={t('dictation.material')} value={material} options={[['both', t('dictation.both')], ['word', t('dictation.words')], ['sentence', t('dictation.sentences')]]} onChange={setMaterial} /></Cluster>
              </Section>
              {(lessons.length > 1 || lesson) && (
                <Section title={t('dictation.lessons')}>
                  <Cluster>
                    <Button pressed={!lesson} onClick={() => setLesson(null)}>{t('dictation.all')}</Button>
                    {lessons.map((l) => <Button key={l} pressed={l === lesson} onClick={() => setLesson(l)}>{t('common.lesson', { n: volumes.size > 1 ? l : l.split('.')[1]! })}</Button>)}
                  </Cluster>
                </Section>
              )}
              {!pool.length && <Notice>{locked ? t('dictation.locked') : t('common.noAudio')}</Notice>}
              <Actions><Button kind="primary" big disabled={!pool.length} onClick={start}>{t('drill.start')}</Button></Actions>
            </>
          )}
        </Page>
      </FullScreen>
    )
  }

  if (!item) {
    const list = (ok: boolean) => round.filter((_, i) => results[i] === ok)
    return (
      <FullScreen onClose={leave}>
        <Page title={t('act.dictation')} aside={<Text num>{t('drill.score', { ok: list(true).length, n: results.length })}</Text>}>
          {([false, true] as const).map((ok) => list(ok).length > 0 && (
            <Section key={String(ok)} title={ok ? t('drill.right') : t('drill.missed')}>
              <Rows>{list(ok).map((x) => <Row key={x.id} start={<PlayButton id={x.id} />}><Stack gap="tight"><Zh toks={x.toks} />{x.en && <Text small muted>{x.en}</Text>}</Stack></Row>)}</Rows>
            </Section>
          ))}
          <Actions><Button big onClick={() => { setRound([]) }}>{t('drill.again')}</Button><Button kind="primary" big onClick={leave}>{t('common.close')}</Button></Actions>
        </Page>
      </FullScreen>
    )
  }

  const syls = syllables(item.toks)
  const toggle = (i: number) => { const m = new Set(marked); if (!m.delete(i)) m.add(i); setMarked(m) }
  return (
    <Drill title={t('act.dictation')} i={at + 1} n={round.length} hold={advance.cancel} top
      stage={
        <>
          <Cluster align="middle"><PlayButton id={item.id} big /><Button big pressed={false} onClick={() => void play(item.id, settings.value.slowRate)}>{t('common.rate', { n: settings.value.slowRate })}</Button></Cluster>
          <Text small muted num>{t('dictation.syllables', { n: syls.length })}</Text>
          {mode === 'type' && <form ref={form} onSubmit={(e) => { e.preventDefault(); submit() }}><Field label={t('dictation.type')} value={typed} onInput={setTyped} /></form>}
          {mode === 'type' && !check && <Text muted>{pinyinPreview(typed) || '\u00a0'}</Text>}
          {check && <div class="syls">{check.syls.map((s, i) => <Checked key={i} s={s} zy={syls[i]!.zy} />)}</div>}
          {check?.extra && <Text small>{t('dictation.extra', { text: pinyinPreview(check.extra) })}</Text>}
          {check?.syls.some((s) => s.sandhi) && <Help k="help.dictation.sandhi" />}
          {shown && <div class="syls">{written(item).map((k, i) => <Button key={i} kind={marked.has(i) ? 'bad' : undefined} icon={marked.has(i) ? 'close' : undefined} pressed={marked.has(i)} onClick={() => toggle(i)}><Zh toks={[k]} size="l" zhuyin pinyin /></Button>)}</div>}
          {(check || shown) && item.en && <Text muted>{item.en}</Text>}
        </>
      }
    >
      {mode === 'type'
        ? <Button kind="primary" big disabled={!check && !typed.trim()} onClick={submit}>{check ? t('common.next') : t('drill.check')}</Button>
        : <Button kind="primary" big onClick={() => { if (shown) finishPaper(); else setShown(true) }}>{shown ? t('common.next') : t('dictation.show')}</Button>}
    </Drill>
  )
}

/** One syllable with its readings; below it what she typed, if that was different. */
function Checked({ s, zy }: { s: SylCheck; zy: string }) {
  return (
    <div class={`syl ${s.result}`}>
      <Zh toks={[[s.ch, s.want, zy]]} zhuyin pinyin />
      {s.result !== 'exact' && <Text small>{s.typed ? pinyinPreview(s.typed) : t('drill.none')}</Text>}
      {s.result !== 'exact' && <Text small><strong>{s.result === 'tones' ? t('dictation.tone') : s.typed ? t('dictation.wrong') : t('dictation.missing')}</strong></Text>}
    </div>
  )
}
