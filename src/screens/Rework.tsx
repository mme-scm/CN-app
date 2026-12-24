import { library } from '../core/content'
import { append } from '../core/log'
import { setAside } from '../core/queue'
import type { CardState } from '../core/state'
import { go, settings, state } from '../core/store'
import { t } from '../strings'
import { Button, Cluster, FullScreen, Help, Page, Panel, PlayButton, Section, Stack, Text, Zh } from '../ui/kit'
import { BigWord, Gloss, WordStudy } from './LessonView'
import { leave } from './TextPlayer'

export function Rework() {
  const words = new Map<string, CardState[]>()
  for (const c of setAside(state.value)) words.set(c.word, [...(words.get(c.word) ?? []), c])
  const n = settings.value.leechLapses
  return (
    <FullScreen onClose={() => leave('practice')}>
      <Page title={t('rework.title')}>
        {words.size === 0 ? <Stack gap="tight"><Text muted>{t('rework.empty')}</Text><Help k="help.rework.empty" vars={{ n }} /></Stack> : <Help k="help.rework.intro" vars={{ n }} />}
        {[...words].map(([id, cards]) => <Item key={id} id={id} cards={cards} />)}
      </Page>
    </FullScreen>
  )
}

function Item({ id, cards }: { id: string; cards: CardState[] }) {
  const w = library.value?.words.get(id)
  const zh = w?.zh ?? id.split('.').pop()!
  return (
    <Section title={<Zh toks={w?.forms[0]?.toks ?? [zh]} zhuyin pinyin />} aside={<PlayButton id={id} label={t('lesson.playWord', { word: zh })} />}>
      <Panel><Stack>
        {w ? <><div><Gloss w={w} /></div><WordStudy w={w} /></> : <><BigWord zh={zh} /><Text muted>{t('rework.unknown')}</Text></>}
        {cards.map((c) => (
          <Stack key={c.id} gap="tight">
            <h3>{t(`skill.${c.skill}`)}</h3>
            <Help k={`help.rework.${c.skill}`} />
            <Cluster>
              {c.skill === 'W' && w && <Button icon="pen" onClick={() => go('learn', id)}>{t('lesson.practiseWriting')}</Button>}
              <Button label={t('rework.backOf', { skill: t(`skill.${c.skill}`), word: zh })} onClick={() => void append({ k: 'leech', word: id, card: c.id, back: true })}>{t('rework.back')}</Button>
            </Cluster>
          </Stack>
        ))}
      </Stack></Panel>
    </Section>
  )
}
