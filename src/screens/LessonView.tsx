import { useEffect, useState } from 'preact/hooks'
import { hasClip, library } from '../core/content'
import { skillsOf } from '../core/queue'
import { lessonKey, today, type CardState } from '../core/state'
import { deck, go, route, state } from '../core/store'
import { tzOffset } from '../core/time'
import type { GrammarPoint, GrammarSection, Lesson, Sentence, TextUnit, Word } from '../core/types'
import { t } from '../strings'
import { Button, Cluster, Glyphs, Help, Icon, Mixed, Page, Panel, PlayButton, Row, Rows, Section, Seg, Stack, Table, Text, Zh } from '../ui/kit'

type Tab = 'words' | 'texts' | 'grammar'
/** Where she was in the lesson last opened, so that coming back from a text or from writing practice lands there. */
let last: { key: string; tab: Tab; open: string | null } = { key: '', tab: 'words', open: null }

export function LessonView() {
  const vol = Number(route.value[1]), n = Number(route.value[2]), key = lessonKey(vol, n)
  const known = library.value!.manifest.lessons.some((l) => l.vol === vol && l.lesson === n)
  const lesson = library.value!.lessons.find((l) => l.vol === vol && l.lesson === n)
  if (last.key !== key) last = { key, tab: 'words', open: null }
  const [tab, setTab] = useState<Tab>(last.tab)
  const back = <Button kind="quiet" icon="back" href="#/lessons">{t('lessons.title')}</Button>
  if (!lesson) return <Page title={t(known ? 'lesson.notLoaded' : 'lesson.notFound')} aside={back} />
  const locked = !state.value.unlocked.has(key)
  return (
    <Page title={t('common.lesson', { n })} aside={back}>
      <Stack gap="tight">
        <Zh toks={lesson.title.toks} size="l" />
        <Text>{lesson.title.en}</Text>
      </Stack>
      {!lesson.complete && <Stack gap="tight"><Text small>{t('lessons.incomplete')}</Text><Help k="help.lessons.incomplete" /></Stack>}
      {locked && <Stack gap="tight"><Text small>{t('lesson.locked')}</Text><Help k="help.lesson.locked" /></Stack>}
      <Cluster><Seg<Tab> label={t('lesson.contents')} value={tab} onChange={(x) => { last.tab = x; setTab(x) }} options={[['words', t('lesson.words')], ['texts', t('lesson.texts')], ['grammar', t('lesson.grammar')]]} /></Cluster>
      {lesson[tab].length === 0 ? <Text muted>{t('lesson.none')}</Text> : tab === 'words' ? <Words lesson={lesson} /> : tab === 'texts' ? <TextRows lesson={lesson} /> : <Grammar lesson={lesson} />}
    </Page>
  )
}

const byPart = <T extends { part: number }>(a: T[]) => [...new Set(a.map((x) => x.part))].sort((x, y) => x - y).map((p) => [p, a.filter((x) => x.part === p)] as const)

/* ---------- words ---------- */

function Words({ lesson }: { lesson: Lesson }) {
  const [open, setOpen] = useState<string | null>(last.open)
  const toggle = (id: string) => setOpen((o) => (last.open = o === id ? null : id))
  useEffect(() => { if (last.open) requestAnimationFrame(() => document.querySelector('.rows [aria-expanded="true"]')?.scrollIntoView({ block: 'center' })) }, [])
  return (
    <>
      {!lesson.words.some((w) => hasClip(w.id)) && <Stack gap="tight"><Text small>{t('common.noAudio')}</Text><Help k="help.lesson.noAudio" /></Stack>}
      {byPart(lesson.words).map(([part, words]) => (
        <Section key={part} title={t('lesson.part', { n: part })}>
          <Rows>{[...words].sort((a, b) => a.order - b.order).map((w) => <WordRow key={w.id} w={w} open={open === w.id} onToggle={() => toggle(w.id)} />)}</Rows>
        </Section>
      ))}
    </>
  )
}

function WordRow({ w, open, onToggle }: { w: Word; open: boolean; onToggle: () => void }) {
  return (
    <>
      <Row
        onClick={onToggle} expanded={open}
        lead={<Zh toks={w.forms[0]?.toks ?? [w.zh]} />}
        end={w.write ? <Icon name="pen" label={t('lesson.write')} /> : <Text small muted>{t(w.write === false ? 'lesson.recognize' : 'lesson.unmarked')}</Text>}
        aside={hasClip(w.id) && <PlayButton id={w.id} label={t('lesson.playWord', { word: w.zh })} />}
      >
        <Gloss w={w} />
        {!w.verified && <Text small>{t('common.unverified')}</Text>}
      </Row>
      {open && <Panel><WordDetail w={w} /></Panel>}
    </>
  )
}

/** Meaning and part of speech, as in the material. */
export const Gloss = ({ w }: { w: Word }) => <><Text><Mixed text={w.en} /></Text>{w.pos && <Text small muted>{w.pos}</Text>}</>

/** Everything needed to look at a word again: large characters, other forms, example sentences. */
export function WordStudy({ w }: { w: Word }) {
  const ex = w.ex.map((id) => library.value?.sentences.get(id)).filter((s): s is Sentence => !!s)
  return (
    <>
      <BigWord zh={w.zh} />
      {w.forms.length > 1 && <Cluster><Text small muted>{t('lesson.also')}</Text>{w.forms.slice(1).map((f) => <Zh key={f.zh} toks={f.toks} size="s" />)}</Cluster>}
      {ex.length > 0 && <Stack gap="tight"><h3>{t('lesson.examples')}</h3>{ex.map((s) => <SentenceLine key={s.id} s={s} />)}</Stack>}
    </>
  )
}
export const BigWord = ({ zh }: { zh: string }) => <Cluster><Glyphs text={zh} size={[...zh].length > 4 ? 's' : [...zh].length > 2 ? 'm' : 'l'} /></Cluster>

function WordDetail({ w }: { w: Word }) {
  const s = state.value, now = Date.now(), d = today(s, now, tzOffset(now))
  return (
    <Stack>
      {!w.verified && <Help k="help.lesson.unverified" />}
      <WordStudy w={w} />
      {(w.verified || s.settings.unverified) && (
        <Stack gap="tight">
          <h3>{t('act.cards')}</h3>
          <Cluster>{skillsOf(w, s, deck.value).map((k) => <Text key={k} small num>{t('lesson.card', { skill: t(`skill.${k}`), when: cardLine(s.cards.get(`${k}:${w.id}`), d) })}</Text>)}</Cluster>
        </Stack>
      )}
      {w.write === true && <Cluster><Button icon="pen" onClick={() => go('learn', w.id)}>{t('lesson.practiseWriting')}</Button></Cluster>}
    </Stack>
  )
}

/** When a card comes next. A card whose day has passed simply comes next. */
function cardLine(c: CardState | undefined, day: number): string {
  if (!c) return t('lesson.cardNew')
  if (c.setAside) return t('lesson.cardAside')
  const n = c.dueDay - day
  return n <= 0 ? t('lesson.cardToday') : n === 1 ? t('lesson.cardTomorrow') : t('lesson.cardDays', { n })
}

export function SentenceLine({ s }: { s: Sentence }) {
  return (
    <Row flush end={<PlayButton id={s.id} label={t('lesson.playSentence')} />}>
      {s.spk && <Text small muted><Mixed text={s.spk} /></Text>}
      <Zh toks={s.toks} />
      {s.hint && <Text small muted><Mixed text={s.hint} /></Text>}
      {s.en && <Text muted><Mixed text={s.en} /></Text>}
    </Row>
  )
}

/* ---------- texts ---------- */

export const kindOf = (x: TextUnit) => t(x.kind === 'dialogue' ? 'lesson.dialogue' : 'lesson.reading')

export function TextRows({ lesson }: { lesson: Lesson }) {
  return (
    <Rows>
      {lesson.texts.map((x) => {
        const ids = x.turns.flatMap((y) => y.sents)
        const zh = x.title?.toks ?? (x.scene ? [x.scene.zh] : null)
        const en = x.title?.en ?? x.scene?.en
        return (
          <Row key={x.id} href={`#/text/${encodeURIComponent(x.id)}`} end={<Icon name="next" />}>
            <Stack gap="tight">
              {(zh || en) && <Cluster>{zh && <Zh toks={zh} />}{en && <Text>{en}</Text>}</Cluster>}
              <Cluster>
                <Text small muted>{kindOf(x)}</Text>
                <Text small muted num>{t('lesson.part', { n: x.part })}</Text>
                <Text small muted num>{t('lesson.sentences', { n: ids.length })}</Text>
                {!ids.some(hasClip) && <Text small>{t('common.noAudio')}</Text>}
              </Cluster>
            </Stack>
          </Row>
        )
      })}
    </Rows>
  )
}

/* ---------- grammar ---------- */

function Grammar({ lesson }: { lesson: Lesson }) {
  return <>{byPart(lesson.grammar).map(([part, points]) => <Section key={part} title={t('lesson.part', { n: part })}><Stack>{points.map((p) => <Point key={p.id} p={p} />)}</Stack></Section>)}</>
}

function Point({ p }: { p: GrammarPoint }) {
  return (
    <Panel>
      <Stack>
        <Heading level="h3" num={p.num} title={p.title} />
        <Lines text={p.expl} />
        {p.sections.map((x, i) => <PointSection key={i} x={x} />)}
      </Stack>
    </Panel>
  )
}

function PointSection({ x }: { x: GrammarSection }) {
  return (
    <Stack>
      {(x.num || x.title) && <Heading level="h4" num={x.num} title={x.title} />}
      <Lines text={x.expl} />
      {x.tables.map((rows, i) => <Pattern key={i} rows={rows} />)}
      {x.examples.map((e, i) => (
        <Row flush key={i} start={e.n !== null && <Text small muted num>{e.n}</Text>}>
          {e.sents.map((id) => { const s = library.value?.sentences.get(id); return s && <SentenceLine key={id} s={s} /> })}
        </Row>
      ))}
    </Stack>
  )
}

function Heading({ level: H, num, title }: { level: 'h3' | 'h4'; num: string | null; title: string | null }) {
  return <H><Cluster>{num && <span class="muted num">{num}</span>}{title && <span><Mixed text={title} /></span>}</Cluster></H>
}
const Lines = ({ text }: { text: string | null }) => <>{text?.split('\n').map((x, i) => <Text key={i}><Mixed text={x} /></Text>)}</>

/** A pattern as printed. A row that starts with "en:" translates the row above and spans the table. */
function Pattern({ rows }: { rows: string[][] }) {
  const isEn = (r: string[]) => !!r[0]?.trimStart().startsWith('en:')
  const cells = (r: string[]) => (isEn(r) ? [r[0]!.trimStart().slice(3).trim(), ...r.slice(1)].filter((c, i) => i > 0 || c) : r)
  const first = rows[0]
  // Patterns are printed with a line of slot names (S, V, Place) on top, or without one.
  const named = !!first && rows.length > 1 && !isEn(first) && first.some((c) => /[A-Za-z]/.test(c))
  return <Table label={t('lesson.pattern')} head={named ? first.map((c) => <Mixed text={c} />) : undefined} rows={rows.slice(named ? 1 : 0).map((r) => cells(r).map((c) => (isEn(r) ? <Text muted><Mixed text={c} /></Text> : <Mixed text={c} />)))} />
}
