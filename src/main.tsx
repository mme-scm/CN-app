import { render } from 'preact'
import { App } from './app'
import { autoBackup, loadRestoredIds } from './core/backup'
import { loadLibrary, syncContent } from './core/content'
import { loadLog } from './core/log'
import { loadRepo, repo, startClock, startRouter } from './core/store'
import { t } from './strings'
import './styles/app.css'

async function start() {
  startRouter()
  await Promise.all([loadLog(), loadLibrary(), loadRepo(), loadRestoredIds()])
  startClock()
  render(<App />, document.getElementById('app')!)
  autoBackup(() => repo.value)
  if (repo.value) void syncContent(repo.value)
  void navigator.storage?.persist?.()
  if (import.meta.env.PROD && 'serviceWorker' in navigator) void offline()
}
/** The app works without it; only offline start and updates need it, and the next launch tries again. */
async function offline() {
  try {
    const reg = await navigator.serviceWorker.register('./sw.js')
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void reg.update().catch(() => {}) })
  } catch (e) { console.warn(e) }
}
void start().catch((e: unknown) => { document.getElementById('app')!.textContent = t('app.startFailed', { error: e instanceof Error ? e.message : String(e) }) })
