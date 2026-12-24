import type { FunctionComponent } from 'preact'
import { useEffect } from 'preact/hooks'
import { library } from './core/content'
import { writeError } from './core/log'
import { connecting, repo, route } from './core/store'
import { Dictation } from './screens/Dictation'
import { Learn } from './screens/Learn'
import { Lessons } from './screens/Lessons'
import { LessonView } from './screens/LessonView'
import { Lookalikes } from './screens/Lookalikes'
import { Practice } from './screens/Practice'
import { Progress } from './screens/Progress'
import { Rework } from './screens/Rework'
import { Session } from './screens/Session'
import { SettingsScreen } from './screens/SettingsScreen'
import { Setup } from './screens/Setup'
import { Shadow } from './screens/Shadow'
import { TextPlayer } from './screens/TextPlayer'
import { Today } from './screens/Today'
import { Tones } from './screens/Tones'
import { ZhuyinTrainer } from './screens/ZhuyinTrainer'
import { t } from './strings'
import { Icon, Notice } from './ui/kit'

/** route, icon */
const NAV = [['today', 'today'], ['lessons', 'book'], ['practice', 'practice'], ['progress', 'progress'], ['settings', 'settings']] as const
const SHELL: Record<string, FunctionComponent> = { today: Today, lessons: Lessons, lesson: LessonView, practice: Practice, progress: Progress, settings: SettingsScreen }
const FULL: Record<string, FunctionComponent> = { session: Session, learn: Learn, text: TextPlayer, shadow: Shadow, tones: Tones, zhuyin: ZhuyinTrainer, dictation: Dictation, lookalikes: Lookalikes, rework: Rework }

export function App() {
  const [name = 'today', ...args] = route.value
  const key = [name, ...args].join('/')
  useEffect(() => { document.querySelector('.main')?.scrollTo(0, 0) }, [key])
  if (!library.value || connecting.value) return <Setup />
  const Full = FULL[name]
  if (Full) return <Full key={key} />
  const Screen = SHELL[name] ?? Today
  const current = name === 'lesson' ? 'lessons' : SHELL[name] ? name : 'today'
  return (
    <div class="shell">
      <nav class="rail" aria-label={t('app.nav')}>
        {NAV.map(([id, icon]) => <a key={id} href={`#/${id}`} aria-current={id === current ? 'page' : undefined}><Icon name={icon} />{t(`${id}.title`)}</a>)}
      </nav>
      <main class="main">
        {writeError.value && <Notice bad>{t('app.saveFailed', { error: writeError.value })}</Notice>}
        {!repo.value && current === 'today' && <Notice>{t('app.notConnected')}</Notice>}
        <Screen key={key} />
      </main>
    </div>
  )
}
