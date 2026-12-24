import { useEffect, useRef, useState } from 'preact/hooks'
import { audioBlocked, play, stop } from '../core/audio'
import { hasClip, library } from '../core/content'
import { go, route, settings, Timer } from '../core/store'
import type { Sentence } from '../core/types'
import { t } from '../strings'
import { Button, Cluster, FullScreen, Help, Icon, Mixed, Notice, Page, Row, Rows, Seg, Stack, Switch, Text, Zh } from '../ui/kit'
import { kindOf } from './LessonView'

/** Each step adds to the one before. */
type Mode = 'hidden' | 'zh' | 'zy' | 'py'
const MODES: Mode[] = ['hidden', 'zh', 'zy', 'py']
const MODE_KEY = 'player-mode'
/** Silence between two sentences of "play all". */
const GAP_MS = 250

function startMode(audio: boolean): Mode {
  let kept: string | null = null
  try { kept = localStorage.getItem(MODE_KEY) } catch { /* not available */ }
  const mode = MODES.find((m) => m === kept) ?? (settings.value.showPinyin ? 'py' : settings.value.showZhuyin ? 'zy' : 'zh')
  return mode === 'hidden' && !audio ? 'zh' : mode
}

let moved = false
window.addEventListener('hashchange', () => { moved = true })
/** Leave a full-screen view: back to where it was opened from, or to `fallback` when the app was opened on it. */
export function leave(...fallback: (string | number)[]) {
  if (!moved) return go(...fallback)
  const at = location.hash
  history.back()
  setTimeout(() => { if (location.hash === at) go(...fallback) }, 250) // there was nothing to go back to
}

export function TextPlayer() {
  const id = route.value[1] ?? ''
  const lesson = library.value!.lessons.find((l) => l.texts.some((x) => x.id === id))
  const text = lesson?.texts.find((x) => x.id === id)
  const rows = (text?.turns ?? []).flatMap((turn) => {
    const own = turn.sents.map((x) => library.value!.sentences.get(x)).filter((s): s is Sentence => !!s)
    // The translation may be printed per sentence or for the whole turn; the latter goes under its last sentence.
    return own.map((s, i) => ({ s, spk: i === 0 ? turn.spk : null, en: [s.en, i === own.length - 1 ? turn.en : null].filter((x): x is string => !!x) }))
  })
  const queue = rows.map((r) => r.s.id).filter(hasClip)
  const audio = queue.length > 0

  const [mode, setMode] = useState<Mode>(() => startMode(audio))
  const [english, setEnglish] = useState(false)
  const [rate, setRate] = useState(1)
  const [peeked, setPeeked] = useState<ReadonlySet<string>>(new Set())
  /** the sentence sounding, or the place where playing stopped */
  const [current, setCurrent] = useState<string | null>(null)
  const [running, setRunning] = useState<'all' | 'one' | null>(null)
  const run = useRef(0)
  const timer = useRef<Timer | null>(null)

  /** Stop the sound but keep the place. */
  const halt = () => { run.current++; stop(); setRunning(null) }
  useEffect(() => {
    const time = (timer.current = new Timer('dialogue'))
    const hide = () => { if (document.visibilityState === 'hidden') halt() }
    document.addEventListener('visibilitychange', hide)
    return () => { document.removeEventListener('visibilitychange', hide); run.current++; stop(); time.stop() }
  }, [])
  useEffect(() => {
    if (current) document.querySelector('.full [aria-current="true"]')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [current])

  const one = async (sid: string, r = rate) => {
    const mine = ++run.current
    setCurrent(sid); setRunning('one')
    await play(sid, r)
    if (mine !== run.current) return
    timer.current?.touch(); setRunning(null)
  }
  const all = async (from: number, r = rate) => {
    const mine = ++run.current
    setRunning('all')
    for (const sid of queue.slice(from)) {
      setCurrent(sid)
      const finished = await play(sid, r)
      if (mine !== run.current) return
      timer.current?.touch()
      if (!finished) return setRunning(null) // blocked or damaged: keep the place
      await new Promise((ok) => setTimeout(ok, GAP_MS))
      if (mine !== run.current) return
    }
    setRunning(null); setCurrent(null)
  }
  const place = current ? Math.max(0, queue.indexOf(current)) : 0
  const changeRate = (r: number) => {
    setRate(r)
    if (running === 'all') void all(place, r)
    else if (running === 'one' && current) void one(current, r)
  }
  const changeMode = (m: Mode) => { setMode(m); setPeeked(new Set()); try { localStorage.setItem(MODE_KEY, m) } catch { /* not kept */ } }
  const peek = (sid: string) => setPeeked((p) => { const q = new Set(p); if (!q.delete(sid)) q.add(sid); return q })

  if (!text || !lesson) return <FullScreen onClose={() => leave('lessons')}><Page title={t('player.notFound')} /></FullScreen>

  const controls = (
    <Cluster align="middle">
      {audio && (
        <>
          {running === 'all'
            ? <Button kind="primary" icon="pause" onClick={halt}>{t('player.pause')}</Button>
            : <Button kind="primary" icon="play" onClick={() => void all(place)}>{t(place > 0 ? 'player.continue' : 'player.playAll')}</Button>}
          <Button icon="redo" label={t('player.restart')} disabled={!current} onClick={() => { halt(); setCurrent(null) }} />
          <Seg label={t('common.speed')} value={rate} options={[[settings.value.slowRate, t('common.rate', { n: settings.value.slowRate })], [1, t('common.rate', { n: 1 })]]} onChange={changeRate} />
        </>
      )}
      <Seg<Mode> label={t('common.transcript')} value={mode} options={[['hidden', t('common.hidden')], ['zh', t('common.characters')], ['zy', t('common.zhuyin')], ['py', t('common.pinyin')]]} onChange={changeMode} />
      {rows.some((r) => r.en.length) && <Cluster><Switch label={t('common.translation')} checked={english} onChange={setEnglish} /><Text small>{t('common.translation')}</Text></Cluster>}
    </Cluster>
  )
  const zh = text.title?.toks ?? (text.scene ? [text.scene.zh] : null)
  return (
    <FullScreen onClose={() => leave('lesson', lesson.vol, lesson.lesson)} right={audio && <Button icon="mic" onClick={() => go('shadow', text.id)}>{t('player.shadow')}</Button>} foot={controls}>
      <Page title={kindOf(text)}>
        <Stack gap="tight">
          <Text small muted num>{t('common.lesson', { n: lesson.lesson })}</Text>
          {zh && <Zh toks={zh} />}
          {text.title?.en && <Text>{text.title.en}</Text>}
          {text.scene?.en && <Text muted>{text.scene.en}</Text>}
        </Stack>
        {!audio && <Notice><Text>{t('common.noAudio')}</Text><Help k="help.player.noAudio" /></Notice>}
        {audioBlocked.value && <Notice>{t('player.blocked')}<Help k="help.player.blocked" /></Notice>}
        <Rows>
          {rows.map(({ s, spk, en }, i) => {
            const clip = hasClip(s.id), hidden = mode === 'hidden' && !peeked.has(s.id), now = current === s.id
            return (
              <Row
                key={s.id} current={now} onClick={clip ? () => void one(s.id) : undefined}
                start={<Text small muted num>{i + 1}</Text>}
                end={clip ? <Icon name={now && running ? 'sound' : 'play'} label={t('common.play')} /> : audio && <Text small muted>{t('common.noAudio')}</Text>}
                aside={mode === 'hidden' && <Button kind="quiet" icon="eye" label={t('player.peek', { n: i + 1 })} pressed={!hidden} onClick={() => peek(s.id)} />}
              >
                {spk && <Text small muted><Mixed text={spk} /></Text>}
                {!hidden && <Zh toks={s.toks} {...(mode === 'hidden' ? {} : { zhuyin: mode === 'zy' || (mode === 'py' && settings.value.showZhuyin), pinyin: mode === 'py' })} />}
                {english && en.map((x, k) => <Text key={k} muted><Mixed text={x} /></Text>)}
              </Row>
            )
          })}
        </Rows>
        {mode === 'py' && rows.some((r) => r.s.pyGen) && <Text small muted>{t('player.generated')}</Text>}
      </Page>
    </FullScreen>
  )
}
