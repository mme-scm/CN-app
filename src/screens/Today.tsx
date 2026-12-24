import { useMemo } from 'preact/hooks'
import { backupState } from '../core/backup'
import { hasClip, library } from '../core/content'
import { makePlan, setAside, toWrite } from '../core/queue'
import { day, deck, state } from '../core/store'
import { pace } from '../core/state'
import { minutes, tzOffset } from '../core/time'
import type { Activity } from '../core/types'
import { t } from '../strings'
import { Bar, Button, Notice, Page, Panel, Row, Rows, Section, Stack, Text } from '../ui/kit'

const ORDER: Activity[] = ['cards', 'dialogue', 'shadow', 'tones', 'dictation', 'zhuyin', 'lookalike', 'learn']

export function Today() {
  const s = state.value, now = Date.now()
  const plan = useMemo(() => makePlan(s, deck.value, now, tzOffset()), [s, deck.value, day.value])
  const ms = s.days.get(day.value)?.ms ?? {}
  const cap = s.settings.cardMinutes * 60_000, spent = ms.cards ?? 0
  const work = [...plan.owed, ...plan.reviews].reduce((a, c) => a + pace(s, c.skill), 0) + plan.fresh.reduce((a, f) => a + 25_000 + pace(s, f.skill), 0)
  const locked = s.unlocked.size === 0
  // The latest unlocked lesson is the one in class now: offer its texts for listening and speaking.
  const lesson = library.value?.lessons.filter((l) => s.unlocked.has(`${l.vol}.${l.lesson}`)).at(-1)
  const rework = setAside(s).length
  const write = useMemo(() => toWrite(s, deck.value), [s, deck.value])
  const quiet = (ids: string[]) => !ids.some(hasClip)
  const spoken = lesson?.texts.find((x) => !quiet(x.turns.flatMap((q) => q.sents)))
  return (
    <Page title={t('today.title')}>
      {backupState.value.error && <Notice bad>{t('today.backupFailed', { error: backupState.value.error })}</Notice>}
      <Panel>
        <Stack>
          {locked
            ? <Button big kind="primary" href="#/lessons">{t('today.unlock')}</Button>
            : work === 0 || plan.leftMs <= 0
              ? <><h2>{t('today.done')}</h2>{(plan.short || (plan.leftMs <= 0 && work > 0)) && <Button big href="#/session">{t('today.continue')}</Button>}</>
              : <Button big kind="primary" href="#/session">{spent ? t('today.continue') : t('today.start')}</Button>}
          {!locked && <><Bar value={spent / cap} label={t('act.cards')} /><Text small muted num>{t('today.spent', { n: minutes(spent), max: s.settings.cardMinutes })}{work > 0 && plan.leftMs > 0 && ` · ${t('today.left', { n: minutes(Math.min(work, plan.leftMs)) })}`}</Text></>}
        </Stack>
      </Panel>
      {lesson && (
        <Section title={t('common.lesson', { n: lesson.lesson })}>
          <Rows>
            {lesson.texts.map((x) => <Row key={x.id} href={`#/text/${encodeURIComponent(x.id)}`} end={<Text small muted>{t(quiet(x.turns.flatMap((q) => q.sents)) ? 'common.noAudio' : 'act.dialogue')}</Text>}>{x.kind === 'dialogue' ? `${t('lesson.dialogue')} ${x.part}` : t('lesson.reading')}</Row>)}
            {write.fresh.length + write.again.length > 0 && <Row href="#/learn" end={write.fresh.length > 0 && <Text small muted num>{t('today.toWrite', { n: write.fresh.length })}</Text>}>{t('act.learn')}</Row>}
            {spoken && <Row href={`#/shadow/${encodeURIComponent(spoken.id)}`}>{t('act.shadow')}</Row>}
            {!quiet(lesson.words.map((w) => w.id)) && <Row href="#/tones">{t('act.tones')}</Row>}
            {rework > 0 && <Row href="#/rework" end={<Text num>{rework}</Text>}>{t('today.rework')}</Row>}
          </Rows>
        </Section>
      )}
      <Section title={t('today.minutes')}>
        <Rows>{ORDER.filter((a) => ms[a]).map((a) => <Row key={a} end={<Text num>{t('common.minutes', { n: minutes(ms[a]!) })}</Text>}>{t(`act.${a}`)}</Row>)}{!ORDER.some((a) => ms[a]) && <Row><Text muted>{t('common.minutes', { n: 0 })}</Text></Row>}</Rows>
      </Section>
    </Page>
  )
}
