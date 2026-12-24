import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { play, playAll, stop } from '../core/audio'
import { hasClip, library } from '../core/content'
import { append } from '../core/log'
import { newSession, noteShown, pick, twins, writeGrade, type Pick } from '../core/queue'
import { clozeFor, deck, go, settings, state, strokesOf, Timer } from '../core/store'
import { today } from '../core/state'
import { tzOffset } from '../core/time'
import type { Grade, Word } from '../core/types'
import { t } from '../strings'
import '../styles/session.css'
import { Actions, Button, FullScreen, Glyphs, Help, PlayButton, Stack, Text, Zh } from '../ui/kit'
import { settle } from '../ui/settle'
import { LearnChar } from '../write/LearnChar'
import { WordWriter, type WordResult } from '../write/WordWriter'
import { Ink } from '../write/WritePad'
import { choices } from '../core/cloze'

const sentence = (id: string | undefined) => (id ? library.value?.sentences.get(id) : undefined)
/** Minutes added by "more minutes". */
const MORE = 10
const autoplay = (id: string) => { if (settings.value.autoplay) void play(id) }

export function Session() {
  const memo = useMemo(newSession, [])
  const timer = useRef<Timer | null>(null)
  const [turn, setTurn] = useState(0)
  /** The card on screen is chosen once per turn; later log changes must not swap it under her hands. */
  const p = useMemo<Pick>(() => { const x = pick(state.value, deck.value, memo, Date.now(), tzOffset()); noteShown(memo, x, Date.now()); return x }, [turn])
  const shownAt = useRef(0)
  // Layout effect: its cleanup silences the last card before the new card starts its own sound.
  useLayoutEffect(() => { shownAt.current = Date.now(); if (turn) settle(); return stop }, [turn])
  const finished = p.kind === 'done'
  useEffect(() => {
    if (finished) return
    const x = (timer.current = new Timer('cards'))
    return () => { x.stop(); timer.current = null }
  }, [finished])

  const next = () => { timer.current?.flush(); setTurn((n) => n + 1) }
  const grade = (g: Grade, extra: { miss?: number; hint?: boolean; reveal?: boolean } = {}) => {
    if (p.kind !== 'ask') return
    void append({ k: 'review', card: p.card, g, ms: Date.now() - shownAt.current, ...extra })
    next()
  }

  /** Ten minutes from now, also when more than the daily limit was used before. */
  const more = () => {
    const d = today(state.value, Date.now(), tzOffset()), over = (state.value.days.get(d)?.ms.cards ?? 0) - settings.value.cardMinutes * 60_000
    memo.overtime = { day: d, ms: Math.max(memo.overtime?.day === d ? memo.overtime.ms : 0, over) + MORE * 60_000 }
    next()
  }

  const title = p.kind === 'done' ? null : <span class="muted">{t(`skill.${p.skill}`)}{p.kind === 'intro' && p.newWord ? ` · ${t('session.new')}` : ''}</span>
  return (
    <FullScreen title={title} onClose={() => go('today')}>
      <div class={settings.value.leftHanded ? 'fill left' : 'fill'}>
        {p.kind === 'done' && <Done why={p.why} onMore={more} />}
        {p.kind === 'intro' && (p.skill === 'W' ? <WriteIntro key={turn} word={p.word} onDone={next} /> : <Intro key={turn} word={p.word} onDone={next} />)}
        {p.kind === 'ask' && p.skill === 'R' && <Recall key={turn} word={p.word} audioFirst={false} onGrade={grade} />}
        {p.kind === 'ask' && p.skill === 'L' && <Recall key={turn} word={p.word} audioFirst onGrade={grade} />}
        {p.kind === 'ask' && p.skill === 'W' && <Write key={turn} word={p.word} onGrade={grade} />}
        {p.kind === 'ask' && p.skill === 'C' && <FillIn key={turn} word={p.word} onGrade={grade} onSkip={next} />}
      </div>
    </FullScreen>
  )
}

/* ---------- parts ---------- */
/** Reading, meaning and one example: the back of every card. */
function Answer({ word, glyphs }: { word: Word; glyphs?: boolean }) {
  const ex = sentence(word.ex[0])
  // The reading is part of the answer, also when readings are switched off elsewhere.
  const bare = !settings.value.showZhuyin && !settings.value.showPinyin
  return (
    <Stack>
      {glyphs && <Glyphs text={word.zh} size="l" />}
      <div class="cluster middle"><Zh toks={word.forms[0]!.toks} size="l" {...(bare && { pinyin: true })} /><PlayButton id={word.id} /></div>
      {word.forms.length > 1 && <div class="cluster middle"><Text small muted>{t('lesson.also')}</Text>{word.forms.slice(1).map((f) => <Zh key={f.zh} toks={f.toks} size="s" />)}</div>}
      <p class="gloss">{word.pos && <span class="muted">{word.pos} </span>}{word.en}</p>
      {ex && <div class="example"><div class="cluster middle"><Zh toks={ex.toks} size="s" /><PlayButton id={ex.id} /></div>{ex.en && <Text small muted center>{ex.en}</Text>}</div>}
    </Stack>
  )
}

function Intro({ word, onDone }: { word: Word; onDone: () => void }) {
  useEffect(() => { autoplay(word.id) }, [])
  return <div class="card"><div class="face"><Answer word={word} glyphs /></div><Actions><Button big kind="primary" onClick={onDone}>{t('session.next')}</Button></Actions></div>
}

function WriteIntro({ word, onDone }: { word: Word; onDone: () => void }) {
  const chars = useMemo(() => [...new Set(word.zh)].filter((c) => strokesOf(c)), [])
  const [i, setI] = useState(0)
  useEffect(() => { if (!chars.length) onDone(); else autoplay(word.id) }, [])
  const data = chars[i] ? strokesOf(chars[i]!) : null
  if (!data) return null
  const last = i === chars.length - 1
  return <div class="card"><Prompt word={word} reading /><LearnChar key={i} data={data} doneLabel={last ? t('write.done') : t('common.next')} onDone={() => (last ? onDone() : setI(i + 1))} /></div>
}

/** Read and Listen: recall, uncover, grade with two buttons. */
function Recall({ word, audioFirst, onGrade }: { word: Word; audioFirst: boolean; onGrade: (g: Grade) => void }) {
  const [open, setOpen] = useState(false)
  useEffect(() => { if (audioFirst) autoplay(word.id) }, [])
  const show = () => { setOpen(true); settle(); if (!audioFirst) autoplay(word.id) }
  return (
    <div class="card">
      <div class="face">
        {audioFirst
          ? open ? <Answer word={word} glyphs /> : <><div class="cluster middle"><PlayButton id={word.id} big /><Button big onClick={() => void play(word.id, settings.value.slowRate)}>{t('common.rate', { n: settings.value.slowRate })}</Button></div><Which word={word} /></>
          : <><Glyphs text={word.zh} size="xl" />{open ? <Answer word={word} /> : <Which word={word} />}</>}
      </div>
      <Actions>
        {open
          ? <><Button big kind="bad" onClick={() => onGrade(1)}>{t('session.forgot')}</Button><Button big kind="good" onClick={() => onGrade(3)}>{t('session.knew')}</Button></>
          : <Button big kind="primary" onClick={show}>{t('session.show')}</Button>}
      </Actions>
    </div>
  )
}

/** Some words are listed again with another meaning. Then the question says which entry is meant. */
function Which({ word }: { word: Word }) {
  const [others] = useState(() => twins(word, state.value, deck.value))
  return others.length > 0 && <Text muted>{[word.pos, t('common.lesson', { n: word.lesson })].filter(Boolean).join(' · ')}</Text>
}

/** Meaning and sound: what is known before writing. Without a recording the reading stands in for the sound. */
function Prompt({ word, reading }: { word: Word; reading?: boolean }) {
  return <div class="cluster middle"><PlayButton id={word.id} />{(reading || !hasClip(word.id)) && <Reading word={word} />}<p class="gloss">{word.pos && <span class="muted">{word.pos} </span>}{reading ? word.en : masked(word)}</p></div>
}
/** Some meanings mention a character of the word, as in a measure word. */
const masked = (w: Word) => [...w.en].map((c) => (c > '\u3400' && w.zh.includes(c) ? '□' : c)).join('')
const Reading = ({ word }: { word: Word }) => <Zh toks={word.forms[0]!.toks.map((k) => (typeof k === 'string' ? k : ['', k[1], k[2]]))} size="m" pinyin />

function Write({ word, onGrade }: { word: Word; onGrade: (g: Grade, x: { miss: number; hint: boolean; reveal: boolean }) => void }) {
  const [r, setR] = useState<WordResult | null>(null)
  useEffect(() => { if (hasClip(word.id)) autoplay(word.id) }, [])
  if (!r) return <div class="card"><Prompt word={word} /><WordWriter word={word.zh} onDone={setR} /></div>
  const g = writeGrade(r, settings.value.hardMaxMisses)
  const x = { miss: r.misses, hint: r.hint, reveal: r.reveal }
  // For strokes the app rejected wrongly. Help she asked for is not a misreading, and many misses stay at least Hard.
  const misread = !r.reveal && !r.asked && r.misses > 0
  const outcome = [r.reveal && t('session.revealed'), r.misses > 0 && t('session.misses', { n: r.misses }), !r.reveal && r.hint && t('session.hinted')].filter(Boolean).join(' · ') || t('session.clean')
  return (
    <div class="card">
      <div class="face">
        <Stack>
          <p class={`outcome g${g}`} role="status">{outcome}</p>
          <div class="cluster middle">
            <figure><figcaption class="help">{t('session.yours')}</figcaption><span class="glyphs">{[...word.zh].map((_, i) => r.inks[i] && <Ink key={i} ink={r.inks[i]!} size="l" />)}</span></figure>
            <figure><figcaption class="help">{t('session.model')}</figcaption><Glyphs text={word.zh} size="l" /></figure>
          </div>
          <Answer word={word} />
          {misread && <Help k="help.session.misread" />}
        </Stack>
      </div>
      <Actions>
        {/* Recorded with its misses, so rejected good strokes can be counted when tuning the tolerance. */}
        {misread && <Button big onClick={() => onGrade(g === 1 ? 2 : 3, x)}>{t('session.misread')}</Button>}
        <Button big kind="primary" onClick={() => onGrade(g, x)}>{t('session.next')}</Button>
      </Actions>
    </div>
  )
}

/** A book sentence with one word missing; graded by the choice made. */
function FillIn({ word, onGrade, onSkip }: { word: Word; onGrade: (g: Grade) => void; onSkip: () => void }) {
  const c = useMemo(() => clozeFor(word), [])
  const opts = useMemo(() => choices(word, c?.form ?? word.zh, deck.value.words, state.value), [])
  const [got, setGot] = useState<string | null>(null)
  const s = sentence(c?.sentence)
  useEffect(() => { if (!s) onSkip() }, [])
  if (!s || !c) return null
  const at = s.zh.indexOf(c.form)
  let pos = 0
  const parts = s.toks.map((k) => { const text = typeof k === 'string' ? k : k[0], from = pos; pos += text.length; return { k, hidden: from >= at && from < at + c.form.length } })
  const before = parts.slice(0, parts.findIndex((x) => x.hidden)).map((x) => x.k), after = parts.slice(parts.findLastIndex((x) => x.hidden) + 1).map((x) => x.k)
  const answer = () => void playAll([s.id])
  return (
    <div class="card">
      <div class="face">
        <Stack>
          <div class="cluster middle">{got === null ? <><Zh toks={before} size="m" /><span class="blank" role="img" aria-label={t('session.blank')} /><Zh toks={after} size="m" /></> : <><Zh toks={s.toks} size="m" /><PlayButton id={s.id} /></>}</div>
          <Text center muted>{s.en ?? word.en}</Text>
          <div class="choices">{opts.map((o) => <Button key={o} big kind={got === null ? undefined : o === c.form ? 'good' : o === got ? 'bad' : undefined} disabled={got !== null && o !== c.form && o !== got} onClick={() => { if (got === null) { setGot(o); if (settings.value.autoplay) answer() } }}><span lang="zh-Hant-TW">{o}</span></Button>)}</div>
          {got !== null && <p class="gloss" role="status"><span class="muted">{got === c.form ? t('session.right') : t('session.wrong')} · </span>{word.en}</p>}
        </Stack>
      </div>
      <Actions>{got !== null && <Button big kind="primary" onClick={() => onGrade(got === c.form ? 3 : 1)}>{t('session.next')}</Button>}</Actions>
    </div>
  )
}

function Done({ why, onMore }: { why: 'time' | 'empty' | 'locked'; onMore: () => void }) {
  return (
    <div class="card">
      <div class="face"><h1>{why === 'time' ? t('session.timeUp') : why === 'empty' ? t('session.empty') : t('session.locked')}</h1></div>
      <Actions>
        {why === 'time' && <Button big onClick={onMore}>{t('session.more', { n: MORE })}</Button>}
        <Button big kind="primary" onClick={() => go(why === 'locked' ? 'lessons' : 'today')}>{why === 'locked' ? t('today.unlock') : t('session.finish')}</Button>
      </Actions>
    </div>
  )
}
