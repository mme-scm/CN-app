import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { play, playBlob, playing, stop } from '../core/audio'
import { hasClip, library } from '../core/content'
import { eligible } from '../core/queue'
import { lessonKey } from '../core/state'
import { deck, route, settings, state, Timer } from '../core/store'
import type { Lesson, TextUnit, Tok } from '../core/types'
import { Contours } from '../speech/Contours'
import { clipContour } from '../speech/decode'
import { contourOf, type Contour } from '../speech/pitch'
import { recordingLimit } from '../speech/level'
import { RecordError, startRecording, type RecordFailure, type Recording, type Take } from '../speech/recorder'
import { t } from '../strings'
import { Actions, Button, Cluster, FullScreen, Help, Icon, Mixed, Notice, Page, Panel, Row, Rows, Section, Seg, Stack, Text, Zh } from '../ui/kit'
import { kindOf } from './LessonView'
import { leave } from './TextPlayer'

/** Each step adds to the one before. */
type Mode = 'hidden' | 'zh' | 'zy' | 'py'
/** One thing to say: a sentence of a text, or a word. */
interface Item { id: string; toks: Tok[]; en: string | null; spk: string | null }

/** `shadow/words-<vol>.<lesson>` practises the words of a lesson instead of a text. */
const WORDS = 'words-'
const wordsOf = (l: Lesson) => [...eligible(state.value, deck.value).values()].filter((w) => w.vol === l.vol && w.lesson === l.lesson).sort((a, b) => a.part - b.part || a.order - b.order)
const titleOf = (x: TextUnit): Tok[] | null => x.title?.toks ?? (x.scene ? [x.scene.zh] : null)

function find(id: string): { title: Tok[] | null; kind: string; lesson: number; items: Item[] } | null {
  const lib = library.value!
  if (id.startsWith(WORDS)) {
    const l = lib.lessons.find((x) => lessonKey(x.vol, x.lesson) === id.slice(WORDS.length))
    if (!l) return null
    return { title: null, kind: t('shadow.words'), lesson: l.lesson, items: wordsOf(l).map((w) => ({ id: w.id, toks: w.forms.flatMap((f, i) => (i ? [' / ', ...f.toks] : f.toks)), en: w.en, spk: null })) }
  }
  for (const l of lib.lessons) {
    const x = l.texts.find((y) => y.id === id)
    if (!x) continue
    const items = x.turns.flatMap((turn) => turn.sents.flatMap((sid): Item[] => {
      const s = lib.sentences.get(sid)
      return s ? [{ id: s.id, toks: s.toks, en: s.en ?? (turn.sents.length === 1 ? turn.en : null), spk: turn.spk }] : []
    }))
    return { title: titleOf(x), kind: kindOf(x), lesson: l.lesson, items }
  }
  return null
}

export function Shadow() {
  const id = route.value[1]
  return id ? <Practise id={id} /> : <Choose />
}

/* ---------- choosing ---------- */
function Choose() {
  const open = library.value!.lessons.filter((l) => state.value.unlocked.has(lessonKey(l.vol, l.lesson)))
  return (
    <FullScreen onClose={() => leave('practice')}>
      <Page title={t('act.shadow')}>
        {open.length === 0 && <Cluster><Button kind="primary" href="#/lessons">{t('today.unlock')}</Button></Cluster>}
        {open.map((l) => {
          const words = wordsOf(l)
          return (
            <Section key={lessonKey(l.vol, l.lesson)} title={t('common.lesson', { n: l.lesson })}>
              <Rows>
                {l.texts.map((x) => {
                  const zh = titleOf(x), en = x.title?.en ?? x.scene?.en, ids = x.turns.flatMap((y) => y.sents)
                  return (
                    <Choice key={x.id} to={x.id} silent={!ids.some(hasClip)} detail={<><Text small muted>{kindOf(x)}</Text><Text small muted num>{t('lesson.sentences', { n: ids.length })}</Text></>}>
                      {zh || en ? <Cluster>{zh && <Zh toks={zh} />}{en && <Text>{en}</Text>}</Cluster> : kindOf(x)}
                    </Choice>
                  )
                })}
                {words.length > 0 && <Choice to={WORDS + lessonKey(l.vol, l.lesson)} silent={!words.some((w) => hasClip(w.id))} detail={<Text small muted num>{t('lessons.words', { n: words.length })}</Text>}>{t('shadow.words')}</Choice>}
              </Rows>
            </Section>
          )
        })}
      </Page>
    </FullScreen>
  )
}
function Choice({ to, silent, detail, children }: { to: string; silent: boolean; detail: ComponentChildren; children: ComponentChildren }) {
  return (
    <Row href={`#/shadow/${encodeURIComponent(to)}`} end={<Icon name="next" />}>
      <Stack gap="tight">
        {children}
        <Cluster>{detail}{silent && <Text small>{t('common.noAudio')}</Text>}</Cluster>
      </Stack>
    </Row>
  )
}

/* ---------- practising ---------- */
function Practise({ id }: { id: string }) {
  const [unit] = useState(() => find(id))
  const [i, setI] = useState(0)
  const [mode, setMode] = useState<Mode>(settings.value.showPinyin ? 'py' : settings.value.showZhuyin ? 'zy' : 'zh')
  const [rate, setRate] = useState(1)
  const [saidPrivacy, setSaidPrivacy] = useState(false)
  const timer = useRef<Timer | null>(null)
  useEffect(() => {
    const x = (timer.current = new Timer('shadow'))
    return () => x.stop()
  }, [])
  const close = () => leave('shadow')
  const item = unit?.items[i]
  if (!unit || !item) return <FullScreen onClose={close}><Notice>{t(unit ? 'shadow.nothing' : 'shadow.notFound')}</Notice></FullScreen>
  return (
    <One
      key={item.id} item={item} mode={mode} rate={rate} title={<Cluster><Text muted>{t('common.lesson', { n: unit.lesson })}</Text><Text muted>{unit.kind}</Text></Cluster>} count={t('shadow.count', { i: i + 1, n: unit.items.length })}
      onClose={close} onMode={setMode} onRate={setRate} onActive={() => timer.current?.touch()} showPrivacy={!saidPrivacy} onTake={() => setSaidPrivacy(true)}
      onPrevious={i > 0 ? () => setI(i - 1) : undefined} onNext={i < unit.items.length - 1 ? () => setI(i + 1) : undefined}
    />
  )
}

/** The sentence. When it does not fit it scrolls, and its lower edge fades as long as more follows: iPadOS shows no scroll bar. */
function Saying({ children }: { children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(false)
  const look = () => { const b = box.current!; setMore(b.scrollHeight - b.scrollTop - b.clientHeight > 4) }
  useEffect(() => {
    const seen = new ResizeObserver(look)
    seen.observe(box.current!); seen.observe(box.current!.firstElementChild!)
    return () => seen.disconnect()
  }, [])
  return <div ref={box} class={more ? 'saying more' : 'saying'} onScroll={look}>{children}</div>
}

/** Her own recording lives in this component's state only, and is gone when the next sentence replaces it. */
const OWN = 'own'
type Phase = 'idle' | 'opening' | 'recording'

function One({ item, mode, rate, title, count, onClose, onMode, onRate, onActive, showPrivacy, onTake, onPrevious, onNext }: {
  item: Item; mode: Mode; rate: number; title: ComponentChildren; count: string; showPrivacy: boolean
  onClose: () => void; onMode: (m: Mode) => void; onRate: (r: number) => void; onActive: () => void; onTake: () => void; onPrevious?: () => void; onNext?: () => void
}) {
  const [model, setModel] = useState<Contour | null>(null)
  const [own, setOwn] = useState<Contour | null>(null)
  const [take, setTake] = useState<Take | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [level, setLevel] = useState(0)
  const [failed, setFailed] = useState<RecordFailure | null>(null)
  const [both, setBoth] = useState(false)
  const recording = useRef<Recording | null>(null)
  const audio = hasClip(item.id), now = playing.value
  const limit = Math.round(recordingLimit(item.toks.filter((k) => typeof k !== 'string').length, model?.seconds ?? null))

  useEffect(() => {
    let here = true
    clipContour(item.id).then((c) => { if (here) setModel(c) }, () => { /* an unreadable clip has no line; it can still fail to play */ })
    const hide = () => { if (document.visibilityState === 'hidden') stop() }
    document.addEventListener('visibilitychange', hide)
    return () => { here = false; document.removeEventListener('visibilitychange', hide); recording.current?.cancel(); stop() }
  }, [])

  const record = async () => {
    if (recording.current) return recording.current.stop()
    stop(); setBoth(false); setFailed(null); setPhase('opening')
    const r = (recording.current = startRecording({ maxSeconds: limit, onOpen: () => { setTake(null); setOwn(null); setPhase('recording') }, onLevel: (v) => { setLevel(v); onActive() } }))
    try {
      const x = await r.result
      // A line is stretched over the whole model, which would be wrong for the first part of a sentence.
      if (x) { setTake(x); setOwn(x.cut ? null : contourOf(x.pcm, x.sampleRate, { room: true })); onTake() }
    } catch (e) { setFailed(e instanceof RecordError ? e.reason : 'busy') }
    recording.current = null
    setPhase('idle'); setLevel(0); onActive()
  }
  const hearModel = () => play(item.id, rate)
  const hearOwn = () => playBlob(take!.wav, 1, OWN)
  /** Play, or stop when it is what sounds already. */
  const toggle = (on: boolean, start: () => Promise<boolean>) => { setBoth(false); if (on) stop(); else void start().then(onActive) }
  const hearBoth = async () => {
    if (both) { setBoth(false); return stop() }
    setBoth(true)
    if (await hearModel()) await hearOwn()
    setBoth(false); onActive()
  }

  const busy = phase !== 'idle', single = both ? null : now
  const foot = (
    <Stack gap="tight">
      <Actions><svg class={phase === 'recording' ? 'meter live' : 'meter'} viewBox="0 0 100 1" preserveAspectRatio="none" aria-hidden="true"><rect width={level * 100} height="1" /></svg></Actions>
      <Actions>
        <Button icon="sound" disabled={busy || !audio} pressed={single === item.id} onClick={() => toggle(single === item.id, hearModel)}>{t('shadow.model')}</Button>
        <Button icon="sound" disabled={busy || !take} pressed={single === OWN} onClick={() => toggle(single === OWN, hearOwn)}>{t('shadow.own')}</Button>
        <Button icon="sound" disabled={busy || !take || !audio} pressed={both} onClick={() => void hearBoth()}>{t('shadow.both')}</Button>
      </Actions>
      <Actions>
        <Button big icon="back" label={t('common.previous')} disabled={busy || !onPrevious} onClick={onPrevious} />
        <Button big kind="primary" icon={phase === 'recording' ? 'stop' : 'mic'} disabled={phase === 'opening'} onClick={() => void record()}>{t(phase === 'recording' ? 'common.stop' : 'shadow.record')}</Button>
        <Button big icon="next" label={t('common.next')} disabled={busy || !onNext} onClick={onNext} />
      </Actions>
      <span class="sr" role="status">{phase === 'recording' && t('shadow.recording')}</span>
    </Stack>
  )
  const privacy = showPrivacy && <Help k="help.shadow.privacy" />
  const lengths = [['shadow.model', model], ['shadow.own', own]] as const
  return (
    <FullScreen title={title} right={<Text num muted>{count}</Text>} onClose={onClose} foot={foot}>
      <div class="shadowing">
        <Cluster align="spread">
          <Seg<Mode> label={t('common.transcript')} value={mode} onChange={onMode} options={[['hidden', t('common.hidden')], ['zh', t('common.characters')], ['zy', t('common.zhuyin')], ['py', t('common.pinyin')]]} />
          {audio && <Seg label={t('common.speed')} value={rate} onChange={onRate} options={[[settings.value.slowRate, t('common.rate', { n: settings.value.slowRate })], [1, t('common.rate', { n: 1 })]]} />}
        </Cluster>
        {failed && <Notice bad>{t(`shadow.error.${failed}`)}{failed === 'denied' && <Help k="help.shadow.denied" />}{failed === 'busy' && <Help k="help.shadow.busy" />}</Notice>}
        {take?.cut && <Notice>{t('shadow.cut')}<Help k="help.shadow.cut" vars={{ n: limit }} /></Notice>}
        {take && !take.cut && !own && <Notice>{t('shadow.noVoice')}<Help k="help.shadow.noVoice" /></Notice>}
        {!audio && <Notice>{t('common.noAudio')}<Help k="help.shadow.noModel" /></Notice>}
        {mode !== 'hidden' && (
          <Saying>
            <Stack gap="tight">
              {item.spk && <Text small muted><span lang="zh-Hant-TW">{item.spk}</span></Text>}
              <Zh toks={item.toks} size={item.toks.length > 14 ? 'm' : 'l'} zhuyin={mode === 'zy' || (mode === 'py' && settings.value.showZhuyin)} pinyin={mode === 'py'} />
              {item.en && <Text muted><Mixed text={item.en} /></Text>}
            </Stack>
          </Saying>
        )}
        {(audio || own) && (
          <Panel>
            <Stack>
              <Contours model={model} own={own} />
              <Cluster align="spread">
                {model && own ? <Help k="help.shadow.chart" /> : privacy}
                <Cluster>{lengths.map(([k, c]) => c && <Text key={k} small muted num>{t('shadow.length', { who: t(k), s: c.seconds.toFixed(1) })}</Text>)}</Cluster>
              </Cluster>
            </Stack>
          </Panel>
        )}
        {!audio && !own && privacy}
      </div>
    </FullScreen>
  )
}
