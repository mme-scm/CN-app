import { useEffect, useMemo, useState } from 'preact/hooks'
import { library } from '../core/content'
import { route, settings, strokesOf, Timer } from '../core/store'
import { t } from '../strings'
import '../styles/session.css'
import { FullScreen, Glyphs, PlayButton, Text, Zh } from '../ui/kit'
import { LearnChar } from '../write/LearnChar'

/** Practise writing one word outside the schedule: watch, trace, recall. */
export function Learn() {
  const word = library.value?.words.get(route.value[1] ?? '')
  const chars = useMemo(() => [...new Set(word?.zh ?? '')].filter((c) => strokesOf(c)), [word])
  const [i, setI] = useState(0)
  useEffect(() => { const x = new Timer('learn'); return () => x.stop() }, [])
  const close = () => history.back()
  const data = chars[i] ? strokesOf(chars[i]!) : null
  return (
    <FullScreen onClose={close} title={word && <span class="cluster"><Zh toks={word.forms[0]!.toks} size="s" /><PlayButton id={word.id} /><Text muted>{word.en}</Text></span>}>
      <div class={settings.value.leftHanded ? 'fill left' : 'fill'}>
        {data
          ? <LearnChar key={i} data={data} doneLabel={i === chars.length - 1 ? t('write.done') : t('common.next')} onDone={() => (i === chars.length - 1 ? close() : setI(i + 1))} />
          : <div class="face"><Glyphs text={word?.zh ?? ''} size="xl" /><Text>{t('write.noData')}</Text></div>}
      </div>
    </FullScreen>
  )
}
