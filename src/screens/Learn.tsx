import { useEffect, useMemo, useState } from 'preact/hooks'
import { play } from '../core/audio'
import { library } from '../core/content'
import { append } from '../core/log'
import { toWrite } from '../core/queue'
import { deck, route, settings, state, strokesOf, Timer } from '../core/store'
import type { Word } from '../core/types'
import { t } from '../strings'
import '../styles/session.css'
import { FullScreen, Glyphs, PlayButton, Text, Zh } from '../ui/kit'
import { LearnChar } from '../write/LearnChar'

/** Practise writing outside the schedule: watch, trace, recall. One word (#/learn/<id>), or one after the other (#/learn). */
export function Learn() {
  const one = route.value[1]
  const words = useMemo<Word[]>(() => {
    if (one) { const w = library.value?.words.get(one); return w ? [w] : [] }
    const { fresh, again } = toWrite(state.value, deck.value)
    return [...fresh, ...again].filter((w) => [...w.zh].some(strokesOf))
  }, [one])
  const [at, setAt] = useState(0)
  const word = words[at]
  useEffect(() => { const x = new Timer('learn'); return () => x.stop() }, [])
  const close = () => history.back()
  const done = () => {
    void append({ k: 'drill', act: 'learn', item: word!.id, ok: true })
    if (at === words.length - 1) close(); else setAt(at + 1)
  }
  return (
    <FullScreen onClose={close} title={word && <span class="cluster"><Zh toks={word.forms[0]!.toks} size="s" /><PlayButton id={word.id} /><Text muted>{word.en}</Text></span>}>
      <div class={settings.value.leftHanded ? 'fill left' : 'fill'}>
        {word ? <OneWord key={at} word={word} last={at === words.length - 1} onDone={done} /> : <div class="face"><Text>{t('write.nothing')}</Text></div>}
      </div>
    </FullScreen>
  )
}

function OneWord({ word, last, onDone }: { word: Word; last: boolean; onDone: () => void }) {
  const chars = useMemo(() => [...new Set(word.zh)].filter((c) => strokesOf(c)), [])
  const [i, setI] = useState(0)
  useEffect(() => { if (settings.value.autoplay) void play(word.id) }, [])
  const data = chars[i] ? strokesOf(chars[i]!) : null
  if (!data) return <div class="face"><Glyphs text={word.zh} size="xl" /><Text>{t('write.noData')}</Text></div>
  const end = i === chars.length - 1
  return <LearnChar key={i} data={data} doneLabel={last && end ? t('write.done') : t('common.next')} onDone={() => (end ? onDone() : setI(i + 1))} />
}
