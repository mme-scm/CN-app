import { library } from '../core/content'
import { append } from '../core/log'
import { lessonKey } from '../core/state'
import { state } from '../core/store'
import type { ManifestLesson } from '../core/types'
import { t } from '../strings'
import { Cluster, Help, Icon, Page, Row, Rows, Section, Stack, Switch, Text, Zh } from '../ui/kit'

/** A word counts as learned when its Read card is expected to last three weeks. */
const LEARNED_DAYS = 21

export function Lessons() {
  const all = library.value!.manifest.lessons
  const vols = [...new Set(all.map((l) => l.vol))].sort((a, b) => a - b)
  const several = vols.length > 1
  return (
    <Page title={t('lessons.title')} aside={<Text small muted>{t('lessons.unlocked')}</Text>}>
      <Help k="help.lessons.unlock" />
      {all.length === 0 && <Text muted>{t('lessons.empty')}</Text>}
      {vols.map((v) => (
        <Section key={v} title={several && t('lessons.volume', { n: v })}>
          <Rows>{all.filter((l) => l.vol === v).sort((a, b) => a.lesson - b.lesson).map((l) => <LessonRow key={l.lesson} l={l} several={several} />)}</Rows>
        </Section>
      ))}
      <Help k="help.lessons.learned" vars={{ n: LEARNED_DAYS }} />
    </Page>
  )
}

function LessonRow({ l, several }: { l: ManifestLesson; several: boolean }) {
  const s = state.value
  const data = library.value!.lessons.find((x) => x.vol === l.vol && x.lesson === l.lesson)
  const words = data?.words ?? []
  const started = words.filter((w) => s.wordDay.has(w.id)).length
  const learned = words.filter((w) => (s.cards.get(`R:${w.id}`)?.mem.stability ?? 0) >= LEARNED_DAYS).length
  const name = t('common.lesson', { n: l.lesson })
  return (
    <Row
      href={`#/lesson/${l.vol}/${l.lesson}`}
      end={<Icon name="next" />}
      aside={<Switch label={several ? `${t('lessons.volume', { n: l.vol })} ${name}` : name} checked={s.unlocked.has(lessonKey(l.vol, l.lesson))} onChange={(on) => void append({ k: 'unlock', vol: l.vol, lesson: l.lesson, on })} />}
    >
      <Stack gap="tight">
        <Text small muted>{name}</Text>
        <Cluster><Zh toks={data?.title.toks ?? [l.title]} /><Text>{l.titleEn}</Text></Cluster>
        <Cluster>
          <Text small muted num>{t('lessons.words', { n: l.words })}</Text>
          {started > 0 && <Text small muted num>{t('lessons.started', { n: started })}</Text>}
          {learned > 0 && <Text small muted num>{t('lessons.learned', { n: learned })}</Text>}
          {!l.complete && <Text small>{t('lessons.incomplete')}</Text>}
        </Cluster>
        {!l.complete && <Help k="help.lessons.incomplete" />}
      </Stack>
    </Row>
  )
}
