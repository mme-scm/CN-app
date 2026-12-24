import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { play, playAll, stop } from '../core/audio'
import { hasClip } from '../core/content'
import { append } from '../core/log'
import { eraseZhuyin, learnQuestions, pinyinPreview, shuffle, splitZhuyin, TONE_MARK, typeZhuyin, Z_PINYIN, zhuyinQuestions, zhuyinReady, zhuyinSyllables, zhuyinToPinyin, type ZMode, type ZQuestion } from '../core/drills'
import { comparePinyin, type Tone } from '../core/phonetics'
import { eligible } from '../core/queue'
import { deck, settings, state } from '../core/store'
import { ZHUYIN_FINALS, ZHUYIN_GROUPS, ZHUYIN_KEYS, ZHUYIN_SPELLINGS, ZHUYIN_TONES, type ZhuyinGroup } from '../data/zhuyin'
import { t } from '../strings'
import { Drill, leave, ToneMark, useAdvance, useKeys, useTimer } from '../ui/drill'
import { Actions, Bpmf, Button, Cluster, Field, FullScreen, Help, Page, PlayButton, Row, Rows, Section, Seg, Stack, Table, Text, Zh } from '../ui/kit'
import { settle } from '../ui/settle'

const ROUND = 16
/** A missed question comes back after this many others. */
const RETRY_AFTER = 3
const TONES = [1, 2, 3, 4, 5] as const
const isTone = (item: string) => item.startsWith('tone:')
const ZHUYIN = { lang: 'zh-Hant-TW' } as const

/** Recording of a symbol or of a compound final. Lesson 1 may bring them; without them nothing here plays or shows. */
const clipOf = (z: string) => `${[...z].length > 1 ? 'fin' : 'zy'}.${z}`
const hasSound = (z: string) => hasClip(clipOf(z))
const Sound = ({ z }: { z: string }) => <PlayButton id={clipOf(z)} label={t('zhuyin.play', { symbol: z })} />

/** Zhuyin set as in print: symbols from top to bottom, tone mark at the side. */
const Zy = ({ z, xl }: { z: string; xl?: boolean }) => <span class={xl ? 'zy xl' : 'zy'} role="img" aria-label={z} {...ZHUYIN}><Bpmf z={z} /></span>
/** Zhuyin in one line. */
const Line = ({ z }: { z: string }) => <span class="zline" {...ZHUYIN}>{z}</span>
const Card = ({ z, py, xl, children }: { z: string; py: string; xl?: boolean; children?: ComponentChildren }) => <div class="symcard"><Zy z={z} xl={xl} /><Text>{py}</Text>{children}</div>
const cardOf = (item: string): { z: string; py: string } => {
  const tone = ZHUYIN_TONES.find((x) => x.item === item)
  if (tone) return { z: tone.zhuyin, py: tone.pinyin }
  const z = item.replace('syl:', '')
  return { z, py: Z_PINYIN[z] ?? zhuyinToPinyin(z) ?? '' }
}
const pinyinOf = (z: string) => zhuyinToPinyin(z) ?? ''

type Stage = { at: 'home' } | { at: 'learn'; group: ZhuyinGroup } | { at: 'round'; questions: ZQuestion[]; again: () => ZQuestion[]; key: number }

export function ZhuyinTrainer() {
  const [syls] = useState(() => zhuyinSyllables(eligible(state.value, deck.value).values()))
  const keys = [...syls.keys()]
  const [stage, setStage] = useState<Stage>({ at: 'home' })
  const [view, setView] = useState<'practice' | 'table'>('practice')
  const [typing, setTyping] = useState(false)
  useTimer('zhuyin', true)
  const tally = state.value.zhuyin
  const home = () => setStage({ at: 'home' })
  const run = (make: () => ZQuestion[]) => setStage({ at: 'round', questions: make(), again: make, key: Date.now() })

  if (stage.at === 'round') return <Round key={stage.key} questions={stage.questions} typing={typing} syls={syls} again={() => run(stage.again)} onClose={home} />
  if (stage.at === 'learn') return <Learn group={stage.group} syls={syls} start={() => run(() => learnQuestions(stage.group, state.value.zhuyin, keys, Math.random))} onClose={home} />

  const next = ZHUYIN_GROUPS.find((g) => !g.items.every((i) => tally.has(i)))
  const ready = zhuyinReady(tally, keys, hasSound)
  const modes: [ZMode, string][] = [['mixed', t('zhuyin.mixed')], ['symbols', t('zhuyin.symbols')], ...(Object.keys(Z_PINYIN).some(hasSound) ? [['hear', t('zhuyin.hear')] as [ZMode, string]] : []), ['syllables', t('zhuyin.syllables')], ['build', t('zhuyin.build')], ['tones', t('zhuyin.tones')]]
  return (
    <FullScreen onClose={leave}>
      <Page title={t('act.zhuyin')} aside={<Seg label={t('zhuyin.view')} value={view} options={[['practice', t('zhuyin.practice')], ['table', t('zhuyin.table')]]} onChange={setView} />}>
        {view === 'table' ? <Reference /> : (
          <>
            {next && <Actions><Button kind="primary" big onClick={() => setStage({ at: 'learn', group: next })}>{t('zhuyin.next')}</Button></Actions>}
            <Section title={t('zhuyin.practice')}>
              <Cluster>{modes.map(([m, label]) => <Button key={m} big disabled={!ready[m]} onClick={() => run(() => zhuyinQuestions(m, state.value.zhuyin, keys, ROUND, Math.random, hasSound))}>{label}</Button>)}</Cluster>
              {!ready.syllables && <Help k="help.zhuyin.syllables" />}
              {ready.syllables && <Cluster><Text small muted>{t('zhuyin.answerBy')}</Text><Seg label={t('zhuyin.answerBy')} value={typing ? 'type' : 'choose'} options={[['choose', t('zhuyin.choose')], ['type', t('zhuyin.type')]]} onChange={(v) => setTyping(v === 'type')} /></Cluster>}
            </Section>
            <Section title={t('zhuyin.symbols')}>
              <Rows>
                {ZHUYIN_GROUPS.map((g) => {
                  const seen = g.items.map((i) => tally.get(i)).filter((x) => !!x)
                  const sum = (f: 'n' | 'ok') => seen.reduce((a, x) => a + x[f], 0)
                  return (
                    <Row key={g.id} onClick={() => setStage({ at: 'learn', group: g })} end={seen.length > 0 && <Text small muted num>{t('drill.score', { ok: sum('ok'), n: sum('n') })}</Text>}>
                      <div class="symrow">{g.items.map((i) => <span key={i} class="symcard"><Line z={isTone(i) ? i.slice(5) : i} /><Text small muted>{isTone(i) ? cardOf(i).py : Z_PINYIN[i]}</Text></span>)}</div>
                    </Row>
                  )
                })}
              </Rows>
            </Section>
          </>
        )}
      </Page>
    </FullScreen>
  )
}

/** A few new symbols, heard one after the other, each with a word from the lessons. */
function Learn({ group: g, syls, start, onClose }: { group: ZhuyinGroup; syls: ReturnType<typeof zhuyinSyllables>; start: () => void; onClose: () => void }) {
  useLayoutEffect(settle, [])
  useEffect(() => { if (settings.value.autoplay) void playAll(g.items.filter(hasSound).map(clipOf)); return stop }, [])
  return (
    <FullScreen onClose={onClose}>
      <Page title={isTone(g.items[0]!) ? t('zhuyin.tones') : t('zhuyin.symbols')}>
        <div class="symcards">
          {g.items.map((i) => {
            const at = [...syls].find(([z]) => !isTone(i) && splitZhuyin(z)[0].includes(i))
            return <div class="symcard" key={i}><Card {...cardOf(i)} xl><Sound z={i} /></Card>{at && <Zh toks={at[1].word.forms[0]!.toks} zhuyin pinyin />}</div>
          })}
        </div>
        {isTone(g.items[0]!) && <Help k="help.zhuyin.tones" />}
        <Actions><Button kind="primary" big onClick={start}>{t('drill.start')}</Button></Actions>
      </Page>
    </FullScreen>
  )
}

function Reference() {
  const line = (z: string) => <Cluster><Line z={z} /><Sound z={z} /></Cluster>
  useEffect(() => stop, [])
  return (
    <>
      <Section title={t('zhuyin.symbols')}><Rows>{ZHUYIN_GROUPS.filter((g) => !isTone(g.items[0]!)).map((g) => <Row key={g.id}><div class="symrow">{g.items.map((i) => <Card key={i} {...cardOf(i)}><Sound z={i} /></Card>)}</div></Row>)}</Rows></Section>
      <Section title={t('zhuyin.tones')}><Rows><Row><div class="symrow">{ZHUYIN_TONES.map((x) => <Card key={x.item} z={x.zhuyin} py={x.pinyin} />)}</div></Row></Rows><Help k="help.zhuyin.tones" /></Section>
      <Section title={t('zhuyin.spelling')}><Rows>{(['alone', 'jqx', 'bpmf'] as const).map((set) => <Row key={set}><div class="symrow">{ZHUYIN_SPELLINGS.filter((x) => x.set === set).map((x) => <Card key={x.z} z={x.z} py={x.pinyin} />)}</div></Row>)}</Rows></Section>
      <Section title={t('zhuyin.finals')}><Table label={t('zhuyin.finals')} head={[t('zhuyin.bpmf'), t('zhuyin.alone'), t('zhuyin.after')]} rows={ZHUYIN_FINALS.map((f) => [line(f.z), f.alone, f.after])} /></Section>
    </>
  )
}

interface Answer { ok: boolean; got: string }

function Round({ questions, typing, syls, again, onClose }: { questions: ZQuestion[]; typing: boolean; syls: ReturnType<typeof zhuyinSyllables>; again: () => void; onClose: () => void }) {
  const [queue, setQueue] = useState(questions.map((q) => ({ q, retry: false })))
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [draft, setDraft] = useState('')
  const [missed, setMissed] = useState<ZQuestion[]>([])
  const form = useRef<HTMLFormElement>(null)
  const now = queue[0]
  const q = now?.q
  const typed = q?.kind === 'syllable' && typing
  const py = q ? pinyinOf(q.z) : ''
  const symbol = q?.kind === 'read' || q?.kind === 'find' || q?.kind === 'hear'

  const advance = useAdvance(() => {
    if (!answer || !now) return
    stop()
    const rest = queue.slice(1)
    if (!answer.ok) rest.splice(RETRY_AFTER, 0, { q: { ...now.q, options: shuffle(now.q.options, Math.random) }, retry: true })
    setQueue(rest); setAnswer(null); setDraft('')
  })
  const give = (got: string, ok: boolean) => {
    if (!q || answer) return
    // Only the first try says something about what she knows; the retry follows right after the answer was shown.
    if (!now.retry) { void append({ k: 'zhuyin', item: q.item, ok }); if (!ok) setMissed([...missed, q]) }
    setAnswer({ ok, got })
    const sound = symbol && hasSound(q.z) && (settings.value.autoplay || q.kind === 'hear') ? play(clipOf(q.z)) : undefined
    if (ok) advance.soon(sound)
  }
  const submit = () => {
    if (answer) return advance.now()
    if (!q || !draft.trim()) return
    if (q.kind === 'build') give(draft, draft === q.z)
    else give(draft.trim(), comparePinyin(draft, [py]) === 'exact')
  }
  const type = (key: string) => { if (!answer) setDraft((d) => typeZhuyin(d, key)) }
  useLayoutEffect(settle, [queue])
  useEffect(() => { if (typed) form.current?.querySelector('input')?.focus(); if (q?.kind === 'hear') void play(clipOf(q.z)) }, [queue])
  useEffect(() => stop, [])
  useKeys((e) => {
    if (!q) return
    if (e.key === ' ' && q.kind === 'hear') { advance.cancel(); void play(clipOf(q.z)); return true }
    if (e.key === 'Enter' || (e.key === ' ' && (answer || q.kind === 'build'))) { submit(); return true }
    if (answer) return
    if (q.kind === 'build') {
      if (e.key === 'Backspace') { setDraft(eraseZhuyin); return true }
      const k = ZHUYIN_KEYS.find((x) => x.code === e.code)
      if (k) { type(k.z); return true }
    } else if (q.kind === 'tone') {
      const k = (e.key === '0' ? 5 : Number(e.key)) as Tone
      if (TONES.includes(k)) { giveTone(k); return true }
    } else {
      const o = q.options[Number(e.key) - 1]
      if (o) { give(o, o === q.z); return true }
    }
  })

  if (!q) {
    const items = [...new Map(missed.map((x) => [x.item, x])).values()]
    return (
      <FullScreen onClose={onClose}>
        <Page title={t('act.zhuyin')} aside={<Text num>{t('drill.score', { ok: questions.length - missed.length, n: questions.length })}</Text>}>
          {items.length > 0 && <Section title={t('drill.missed')}><div class="symcards">{items.map((x) => <Card key={x.item} {...cardOf(x.item)} />)}</div></Section>}
          <Actions><Button big onClick={again}>{t('drill.again')}</Button><Button kind="primary" big onClick={onClose}>{t('common.close')}</Button></Actions>
        </Page>
      </FullScreen>
    )
  }

  const tone = splitZhuyin(q.z)[1]
  const giveTone = (k: Tone) => give(TONE_MARK[k], k === tone)
  const word = syls.get(q.z)?.word
  const example = answer && word && <Stack gap="tight"><Zh toks={word.forms[0]!.toks} zhuyin pinyin /><Text small muted>{word.en}</Text></Stack>
  const mark = (right: boolean, mine: boolean) => ({ kind: answer && right ? 'good' as const : answer && mine ? 'bad' as const : undefined, icon: mine && answer ? (right ? 'check' as const : 'close' as const) : undefined })
  const label = (o: string) => (symbol ? Z_PINYIN[o]! : pinyinOf(o))
  const open = queue.filter((x) => !x.retry).length

  return (
    <Drill title={t('act.zhuyin')} i={questions.length - open + (now.retry ? 0 : 1)} n={questions.length} hold={advance.cancel} onClose={onClose} top={typed || q.kind === 'hear'}
      stage={
        <>
          {/* Before the answer its name must not tell the symbol. */}
          {q.kind === 'hear' && <PlayButton id={clipOf(q.z)} label={answer ? t('zhuyin.play', { symbol: q.z }) : undefined} big />}
          {q.kind === 'read' || q.kind === 'syllable' || q.kind === 'tone' || (q.kind === 'hear' && answer) ? <Zy z={q.z} xl /> : q.kind !== 'build' && q.kind !== 'hear' && <p class="ask">{symbol ? Z_PINYIN[q.z] : py}</p>}
          {symbol && q.kind !== 'hear' && hasSound(q.z) && <div class={answer ? undefined : 'later'}><Sound z={q.z} /></div>}
          {typed && <form ref={form} onSubmit={(e) => { e.preventDefault(); submit() }}><Field label={t('zhuyin.pinyin')} value={draft} onInput={setDraft} /></form>}
          {q.kind === 'build' && (
            <div class="compose">
              <p class="ask">{py}</p>
              {answer && !answer.ok && <Card z={q.z} py={t('drill.answer')} xl />}
              {answer ? <Card z={answer.got} py={answer.ok ? t('drill.answer') : t('drill.yours')} xl /> : draft && <Zy z={draft} xl />}
              {example}
            </div>
          )}
          {typed && answer && <Stack gap="tight"><Text><strong>{t('drill.answer')} {py}</strong></Text>{!answer.ok && <Text>{t('drill.yours')} {pinyinPreview(answer.got)}</Text>}</Stack>}
          {answer && q.kind === 'tone' && <p class="ask">{py}</p>}
          {q.kind !== 'build' && example}
        </>
      }
      answers={
        q.kind === 'build' ? <Keyboard onKey={type} onErase={() => { if (!answer) setDraft(eraseZhuyin) }} />
          : q.kind === 'tone' ? (
            <div class="tonepad single">{TONES.map((k) => <Button key={k} label={k === 5 ? t('tones.neutral') : t('tones.tone', { n: k })} {...mark(k === tone, answer?.got === TONE_MARK[k])} onClick={() => giveTone(k)}><ToneMark k={k} /><span>{k}</span></Button>)}</div>
          ) : !typed && (
            <div class="choices">
              {q.options.map((o) => {
                const zh = q.kind === 'find' || q.kind === 'hear' || q.kind === 'mark'
                return (
                  <Button key={o} big label={zh ? o : label(o)} {...mark(o === q.z, answer?.got === o)} onClick={() => give(o, o === q.z)}>
                    {(zh || answer) && <Line z={o} />}{(!zh || (answer && symbol)) && <span>{label(o)}</span>}
                  </Button>
                )
              })}
            </div>
          )
      }
    >
      {(typed || q.kind === 'build') && !answer
        ? <Button kind="primary" big disabled={!draft.trim()} onClick={submit}>{t('drill.check')}</Button>
        : <Button kind="primary" big disabled={!answer} onClick={advance.now}>{t('common.next')}</Button>}
    </Drill>
  )
}

/** Keys column by column. The style sheet sets them as the standard keyboard, or on a narrow screen in dictionary order. */
const COLUMNS = Array.from({ length: 11 }, (_, c) => [0, 1, 2, 3].flatMap((r) => ZHUYIN_KEYS.filter((k) => k.row === r)[c] ?? [])).flat()
function Keyboard({ onKey, onErase }: { onKey: (z: string) => void; onErase: () => void }) {
  return (
    <Stack gap="tight">
      <div class="zkeys">
        {COLUMNS.map(({ z }) => <div key={z} class={Z_PINYIN[z] ? undefined : 'mark'}><Button label={z} onClick={() => onKey(z)}><span {...ZHUYIN}>{z}</span></Button></div>)}
        <div class="erase"><Button icon="back" label={t('zhuyin.erase')} onClick={onErase} /></div>
      </div>
      <Help k="help.zhuyin.keyboard" />
    </Stack>
  )
}
