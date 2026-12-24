import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { backupNow, checkWrite, restore } from '../core/backup'
import { library, syncContent, syncState } from '../core/content'
import { delMeta, getMeta, setMeta } from '../core/db'
import { errorText } from '../core/errors'
import { GitHubError, listTree, readText, toRepo, type Repo } from '../core/github'
import { connecting, go, PENDING, repo, saveRepo } from '../core/store'
import { t, type StringKey } from '../strings'
import { Bar, Button, Cluster, Field, Help, HelpSteps, Notice, Page, Panel, Stack, Text } from '../ui/kit'

/** Last user and repository name (never the token), to save typing when a token is replaced. */
const NAMES = 'repo-names'

type HelpKey = Extract<StringKey, `help.${string}`>
export interface Problem { text: string; help?: HelpKey }
type Phase =
  | { at: 'boot' }
  | { at: 'form'; busy?: boolean; problem?: Problem }
  | { at: 'download' }
  | { at: 'restore'; done: number; total: number }
  | { at: 'stopped'; step: 'download' | 'restore'; error: string }

const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true

function savedNames(): { owner: string; repo: string } {
  try {
    const x = JSON.parse(localStorage.getItem(NAMES) ?? '') as { owner: unknown; repo: unknown }
    if (typeof x.owner === 'string' && typeof x.repo === 'string') return { owner: x.owner, repo: x.repo }
  } catch { /* nothing stored */ }
  return { owner: '', repo: 'CN-materials' }
}

/** The first request can fail in ways that the form can fix; say which. */
async function diagnose(r: Repo, e: unknown): Promise<Problem> {
  if (!(e instanceof GitHubError)) return { text: errorText(e) }
  if (e.status === 401) return { text: errorText(e), help: 'help.setup.auth' }
  if (e.code === 'denied') return { text: errorText(e), help: 'help.setup.denied' }
  if (e.code !== 'notFound') return { text: errorText(e) }
  const reachable = await listTree(r, 'content').then(() => true, () => false)
  return reachable ? { text: t('setup.noMaterial'), help: 'help.setup.noMaterial' } : { text: t('setup.notFound'), help: 'help.setup.notFound' }
}

/** Read and write once, before anything long begins. Returns what is wrong, or null. */
export async function tryRepo(r: Repo): Promise<Problem | null> {
  try { JSON.parse(await readText(r, 'content/manifest.json')); await checkWrite(r); return null } catch (e) { return diagnose(r, e) }
}
export const ProblemNotice = ({ problem }: { problem: Problem }) => <Notice bad><Text>{problem.text}</Text>{problem.help && <Help k={problem.help} />}</Notice>
export const missing = (field: string): Problem => ({ text: t('setup.missing', { field }) })

/** Download everything that is missing. Returns what went wrong, or null. */
async function download(r: Repo): Promise<string | null> {
  while (syncState.value.status === 'busy') await new Promise((ok) => setTimeout(ok, 150)) // started at launch
  await syncContent(r)
  if (syncState.value.status === 'error') return syncState.value.error
  return library.value ? null : t('error.damaged')
}

export function Setup() {
  const [phase, setPhase] = useState<Phase>({ at: 'boot' })
  const [owner, setOwner] = useState(() => savedNames().owner)
  const [name, setName] = useState(() => savedNames().repo)
  const [token, setToken] = useState('')
  const target = useRef<Repo | null>(null)

  const finish = async (r: Repo) => {
    go('today')
    await saveRepo(r)
    await delMeta(PENDING)
    connecting.value = false // the app leaves this screen here
    void backupNow(r)
  }
  const bringBack = async (r: Repo) => {
    setPhase({ at: 'restore', done: 0, total: 0 })
    try { await restore(r, (done, total) => setPhase({ at: 'restore', done, total })) } catch (e) { return setPhase({ at: 'stopped', step: 'restore', error: errorText(e) }) }
    await finish(r)
  }
  const load = async (r: Repo) => {
    target.current = r
    setPhase({ at: 'download' })
    const error = await download(r)
    if (error) return setPhase({ at: 'stopped', step: 'download', error })
    await bringBack(r)
  }

  // At once, not after painting: this screen stays when the material arrives.
  useLayoutEffect(() => { connecting.value = true }, [])
  useEffect(() => {
    void (async () => {
      const r = repo.value ?? (await getMeta<Repo>(PENDING))
      if (!r) return setPhase({ at: 'form' })
      setOwner(r.owner); setName(r.repo); setToken(r.token)
      await load(r)
    })()
  }, [])

  const connect = async (e: Event) => {
    e.preventDefault()
    const r = toRepo(owner, name, token)
    const empty = !owner.trim() ? t('setup.owner') : !name.trim() ? t('setup.repo') : !r.token ? t('setup.token') : null
    if (empty) return setPhase({ at: 'form', problem: missing(empty) })
    setPhase({ at: 'form', busy: true })
    const problem = await tryRepo(r)
    if (problem) return setPhase({ at: 'form', problem })
    try { localStorage.setItem(NAMES, JSON.stringify({ owner: r.owner, repo: r.repo })) } catch { /* only a convenience */ }
    await setMeta(PENDING, r)
    await load(r)
  }
  const edit = async () => { await delMeta(PENDING); setPhase({ at: 'form' }) }
  const later = async () => { await delMeta(PENDING); connecting.value = false }

  return (
    <main class="main">
      {phase.at === 'form' ? (
        <Page narrow title={t('setup.title')}>
          <Help k="help.setup.intro" />
          {!installed() && <Help k="help.setup.install" />}
          <Panel>
            <form noValidate onSubmit={(e) => void connect(e)}>
              <Stack>
                <Field label={t('setup.owner')} value={owner} onInput={setOwner} />
                <Field label={t('setup.repo')} value={name} onInput={setName} />
                <Field label={t('setup.token')} value={token} onInput={setToken} secret />
                <Help k="help.setup.token" />
                {phase.problem && <ProblemNotice problem={phase.problem} />}
                <Cluster>
                  <Button kind="primary" big submit disabled={phase.busy}>{phase.busy ? t('setup.checking') : t('setup.connect')}</Button>
                  {library.value && <Button kind="quiet" disabled={phase.busy} onClick={() => void later()}>{t('setup.later')}</Button>}
                </Cluster>
                {library.value && <Help k="help.setup.later" />}
              </Stack>
            </form>
          </Panel>
          <HelpSteps title={t('setup.createToken')} keys={['help.setup.step1', 'help.setup.step2', 'help.setup.step3', 'help.setup.step4', 'help.setup.step5', 'help.setup.step6', 'help.setup.step7']} />
        </Page>
      ) : phase.at === 'download' ? (
        <Page narrow title={t('setup.download')}><Download /><Help k="help.setup.busy" /></Page>
      ) : phase.at === 'restore' ? (
        <Page narrow title={t('setup.restore')}>
          <Loading label={t('setup.restore')} done={phase.done} total={phase.total} text={t('setup.files', { done: phase.done, total: phase.total })} />
          <Help k="help.setup.busy" />
        </Page>
      ) : phase.at === 'stopped' ? (
        <Stopped phase={phase} onRetry={() => void (phase.step === 'restore' ? bringBack : load)(target.current!)} onEdit={() => void edit()} onSkip={() => void finish(target.current!)} onKeep={() => void bringBack(target.current!)} />
      ) : null}
    </main>
  )
}

function Stopped({ phase, onRetry, onEdit, onSkip, onKeep }: { phase: Extract<Phase, { at: 'stopped' }>; onRetry: () => void; onEdit: () => void; onSkip: () => void; onKeep: () => void }) {
  const restoring = phase.step === 'restore'
  return (
    <Page narrow title={t(restoring ? 'setup.restoreFailed' : 'setup.downloadFailed')}>
      <Notice bad>{phase.error}{phase.error === t('error.appTooOld') && <Help k="help.error.appTooOld" />}</Notice>
      <Help k={restoring ? 'help.setup.restoreFailed' : 'help.setup.downloadFailed'} />
      <Cluster>
        <Button kind="primary" big onClick={onRetry}>{t('common.retry')}</Button>
        <Button kind="quiet" onClick={onEdit}>{t('setup.edit')}</Button>
      </Cluster>
      {restoring && <Panel><Stack><Help k="help.setup.skip" /><Cluster><Button onClick={onSkip}>{t('setup.skip')}</Button></Cluster></Stack></Panel>}
      {!restoring && library.value && <Panel><Stack><Help k="help.setup.keep" /><Cluster><Button onClick={onKeep}>{t('setup.keep')}</Button></Cluster></Stack></Panel>}
    </Page>
  )
}

const mb = (bytes: number) => (bytes / 1e6).toFixed(1)
/** Progress of the running download. */
export function Download() {
  const { done, total } = syncState.value
  return <Loading label={t('setup.download')} done={done} total={total} text={t('setup.mb', { done: mb(done), total: mb(total) })} />
}
/** While nothing is known about the amount, it says that it is checking. */
export function Loading({ label, done, total, text }: { label: string; done: number; total: number; text: string }) {
  return <Stack gap="tight"><Bar value={total ? done / total : 0} label={label} /><Text num muted>{total ? text : t('setup.checking')}</Text></Stack>
}
