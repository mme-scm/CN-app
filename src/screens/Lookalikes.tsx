import { useState } from 'preact/hooks'
import { library } from '../core/content'
import { blankText, blankToks, drillTally, lookalikeSets, nextLookalike, syllables, type LookQuestion, type LookWord } from '../core/drills'
import { append, events } from '../core/log'
import { eligible } from '../core/queue'
import { deck, state } from '../core/store'
import type { WordForm } from '../core/types'
import { t } from '../strings'
import { Drill, leave, useAdvance, useKeys, useTimer } from '../ui/drill'
import { Actions, Button, FullScreen, Glyph, Glyphs, Help, Mixed, Notice, Page, PlayButton, Row, Rows, Section, Stack, Text, Zh } from '../ui/kit'

const PER_CHAR = 3
const MAX_ROUND = 20

const reading = (f: WordForm) => syllables(f.toks).map((s) => s.py).join(' ')
/** The recording belongs to the first form; it is no help with a form that sounds different. */
const heardAs = ({ word, form }: LookWord) => reading(form) === reading(word.forms[0]!)

export function Lookalikes() {
  const [sets] = useState(() => lookalikeSets(library.value!.lookalikes, eligible(state.value, deck.value).values()))
  const [asked, setAsked] = useState<LookQuestion[]>([])
  const [got, setGot] = useState<string[]>([])
  const [ended, setEnded] = useState(false)
  const n = Math.min(MAX_ROUND, PER_CHAR * sets.reduce((k, s) => k + s.chars.length, 0))
  const q = asked[asked.length - 1]
  const mine = got.length === asked.length ? got[got.length - 1] : undefined
  useTimer('lookalike', !!q && !ended)

  const ask = (before: LookQuestion[]) => setAsked([...before, nextLookalike(sets, drillTally(events.value, 'lookalike'), before, Math.random)])
  const start = () => { setGot([]); setEnded(false); ask([]) }
  const advance = useAdvance(() => { if (mine) { if (asked.length >= n) setEnded(true); else ask(asked) } })
  const answer = (ch: string) => {
    if (!q || mine) return
    void append({ k: 'drill', act: 'lookalike', item: q.ch, ok: ch === q.ch, got: ch })
    setGot([...got, ch])
    if (ch === q.ch) advance.soon()
  }
  useKeys((e) => {
    if (!q || ended) { if (e.key === 'Enter' && sets.length) { start(); return true } return }
    if (mine) { if (e.key === 'Enter' || e.key === ' ') { advance.now(); return true } return }
    const o = q.options[Number(e.key) - 1]
    if (o) { answer(o); return true }
  })

  if (!sets.length) return <FullScreen onClose={leave}><Page title={t('act.lookalike')}><Notice>{t('look.none')}<Help k="help.look.none" /></Notice></Page></FullScreen>
  if (!q) {
    return (
      <FullScreen onClose={leave}>
        <Page title={t('act.lookalike')}>
          <Rows>{sets.map((s) => <Row key={s.id}><Glyphs text={s.chars.join('')} size="s" /></Row>)}</Rows>
          <Actions><Button kind="primary" big onClick={start}>{t('drill.start')}</Button></Actions>
        </Page>
      </FullScreen>
    )
  }
  if (ended) {
    const missed = asked.map((a, i) => ({ a, got: got[i]! })).filter((x) => x.a.ch !== x.got)
    return (
      <FullScreen onClose={leave}>
        <Page title={t('act.lookalike')} aside={<Text num>{t('drill.score', { ok: asked.length - missed.length, n: asked.length })}</Text>}>
          {missed.length > 0 && <Section title={t('drill.missed')}><Rows>{missed.map(({ a }, i) => <Row key={i} start={<Glyphs text={a.set.chars.join('')} size="s" />}><Stack gap="tight"><Zh toks={a.form.toks} /><Text small muted><Mixed text={a.word.en} /></Text></Stack></Row>)}</Rows></Section>}
          <Actions><Button big onClick={start}>{t('drill.again')}</Button><Button kind="primary" big onClick={leave}>{t('common.close')}</Button></Actions>
        </Page>
      </FullScreen>
    )
  }

  // One word per character of the set, shown once she has answered.
  const example = (ch: string): LookWord => (ch === q.ch ? q : q.set.words.get(ch)![0]!)
  return (
    <Drill title={t('act.lookalike')} i={asked.length} n={n} hold={advance.cancel}
      stage={<><Zh toks={mine ? q.form.toks : blankToks(q.form, q.ch)} size="l" zhuyin pinyin /><Text><Mixed text={mine ? q.word.en : blankText(q.word.en, q.ch)} /></Text>{heardAs(q) && <PlayButton id={q.word.id} />}</>}
      answers={
        <div class="looks" onClickCapture={mine ? advance.cancel : undefined}>
          {q.options.map((ch) => (
            <div class="look" key={ch}>
              <Button label={ch} big kind={mine && ch === q.ch ? 'good' : mine === ch ? 'bad' : undefined} onClick={() => answer(ch)}><Glyph ch={ch} size="l" /></Button>
              <div class="detail">
                {mine && <Text small muted>{ch === q.ch ? t('drill.answer') : ch === mine ? t('drill.yours') : '\u00a0'}</Text>}
                {mine && <><Zh toks={example(ch).form.toks} zhuyin pinyin /><Text small muted><Mixed text={example(ch).word.en} /></Text></>}
              </div>
            </div>
          ))}
        </div>
      }
    >
      <Button kind="primary" big disabled={!mine} onClick={advance.now}>{t('common.next')}</Button>
    </Drill>
  )
}
