import { hasClip, library } from '../core/content'
import { setAside } from '../core/queue'
import { lessonKey, today } from '../core/state'
import { state } from '../core/store'
import { minutes, tzOffset } from '../core/time'
import type { Activity } from '../core/types'
import { t } from '../strings'
import { Button, Cluster, Help, Icon, Page, Row, Rows, Section, Stack, Text } from '../ui/kit'
import { TextRows } from './LessonView'

/** Route, activity, and what it needs recordings of. */
const DRILLS: { to: string; act: Exclude<Activity, 'cards' | 'learn' | 'dialogue'>; audio?: 'words' | 'sentences' }[] = [
  { to: 'shadow', act: 'shadow', audio: 'sentences' },
  { to: 'tones', act: 'tones', audio: 'words' },
  { to: 'zhuyin', act: 'zhuyin' },
  { to: 'dictation', act: 'dictation', audio: 'words' },
  { to: 'lookalikes', act: 'lookalike' },
]

export function Practice() {
  const s = state.value, now = Date.now()
  const ms = s.days.get(today(s, now, tzOffset(now)))?.ms ?? {}
  const open = library.value!.lessons.filter((l) => s.unlocked.has(lessonKey(l.vol, l.lesson)))
  const several = library.value!.lessons.some((l) => l.vol !== library.value!.lessons[0]!.vol)
  const spent = (a: Activity) => !!ms[a] && <Text small muted num>{t('practice.today', { n: minutes(ms[a]) })}</Text>
  const silent = (kind: 'words' | 'sentences') => !open.some((l) => l[kind].some((x) => hasClip(x.id)))
  const texts = open.filter((l) => l.texts.length > 0)
  return (
    <Page title={t('practice.title')}>
      {open.length === 0 && <Cluster><Button kind="primary" href="#/lessons">{t('today.unlock')}</Button></Cluster>}
      <Section title={t('practice.drills')}>
        <Rows>
          {DRILLS.map((x) => (
            <Row key={x.to} href={`#/${x.to}`} end={<>{spent(x.act)}<Icon name="next" /></>}>
              <h3>{t(`act.${x.act}`)}</h3>
              <Help k={`help.practice.${x.act}`} />
              {x.audio && open.length > 0 && silent(x.audio) && <><Text small>{t('common.noAudio')}</Text><Help k="help.practice.noAudio" /></>}
            </Row>
          ))}
          {setAside(s).length > 0 && <Row href="#/rework" end={<Icon name="next" />}><h3>{t('rework.title')}</h3><Help k="help.practice.rework" /></Row>}
        </Rows>
      </Section>
      {texts.length > 0 && (
        <Section title={t('practice.texts')} aside={spent('dialogue')}>
          <Help k="help.practice.dialogue" />
          <Stack>
            {texts.map((l) => (
              <Stack key={lessonKey(l.vol, l.lesson)} gap="tight">
                <h3><Cluster>{several && <span>{t('lessons.volume', { n: l.vol })}</span>}<span>{t('common.lesson', { n: l.lesson })}</span></Cluster></h3>
                <TextRows lesson={l} />
              </Stack>
            ))}
          </Stack>
        </Section>
      )}
    </Page>
  )
}
