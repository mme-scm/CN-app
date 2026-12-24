import { useState } from 'preact/hooks'
import { library } from '../core/content'
import { blankToks, drillTally, lookalikeSets, nextLookalike, type LookQuestion } from '../core/drills'
import { append, events } from '../core/log'
import { eligible } from '../core/queue'
import { deck, state } from '../core/store'
import { t } from '../strings'
import '../styles/drills.css'
import { Actions, Button, FullScreen, Glyph, Glyphs, Help, Notice, Page, PlayButton, Row, Rows, Section, Stack, Text, Zh } from '../ui/kit'
import { Drill, leave, useAdvance, useKeys, useTimer } from './Tones'

const PER_CHAR = 3
const MAX_ROUND = 20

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
          {missed.length > 0 && <Section title={t('drill.missed')}><Rows>{missed.map(({ a }, i) => <Row key={i} start={<Glyphs text={a.set.chars.join('')} size="s" />}><Stack gap="tight"><Zh toks={a.word.forms[0]!.toks} /><Text small muted>{a.word.en}</Text></Stack></Row>)}</Rows></Section>}
          <Actions><Button big onClick={start}>{t('drill.again')}</Button><Button kind="primary" big onClick={leave}>{t('common.close')}</Button></Actions>
        </Page>
      </FullScreen>
    )
  }

  // One word per character of the set, shown once she has answered.
  const example = (ch: string) => (ch === q.ch ? q.word : q.set.words.get(ch)![0]!)
  return (
    <Drill title={t('act.lookalike')} i={asked.length} n={n} hold={advance.cancel}
      stage={<><Zh toks={mine ? q.word.forms[0]!.toks : blankToks(q.word, q.ch)} size="l" zhuyin pinyin /><Text>{q.word.en}</Text><PlayButton id={q.word.id} /></>}
      answers={
        <div class="looks" onClickCapture={mine ? advance.cancel : undefined}>
          {q.options.map((ch) => (
            <div class="look" key={ch}>
              <Button label={ch} big kind={mine && ch === q.ch ? 'good' : mine === ch ? 'bad' : undefined} onClick={() => answer(ch)}><Glyph ch={ch} size="l" /></Button>
              <div class="detail">
                {mine && <Text small muted>{ch === q.ch ? t('drill.answer') : ch === mine ? t('drill.yours') : '\u00a0'}</Text>}
                {mine && <><Zh toks={example(ch).forms[0]!.toks} zhuyin pinyin /><Text small muted>{example(ch).en}</Text></>}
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
