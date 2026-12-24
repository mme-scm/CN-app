import { useEffect, useRef, useState } from 'preact/hooks'
import { backupNow, backupState, restore, toLines } from '../core/backup'
import { library, syncContent, syncState } from '../core/content'
import { errorText } from '../core/errors'
import { toRepo, type Repo } from '../core/github'
import { ankiRevlog } from '../core/export'
import { events } from '../core/log'
import { DEFAULTS, SETTING_SPECS, type SettingSpec } from '../core/settings'
import { connecting, repo, saveRepo, setSetting, settings } from '../core/store'
import type { Lesson } from '../core/types'
import { t } from '../strings'
import { Button, Cluster, Field, Help, Mixed, Notice, Page, Panel, Row, Rows, Section, Stack, Stepper, Switch, Table, Text } from '../ui/kit'
import { Download, Loading, missing, ProblemNotice, tryRepo, type Problem } from './Setup'

export function SettingsScreen() {
  return (
    <Page title={t('settings.title')}>
      {[...new Set(SETTING_SPECS.map((s) => s.group))].map((g) => (
        <Section key={g} title={t(`settingGroup.${g}`)}><Rows>{SETTING_SPECS.filter((s) => s.group === g).map((s) => <Setting key={s.key} spec={s} />)}</Rows></Section>
      ))}
      <Backup />
      <Material />
      <Coverage />
      <Export />
      <Repository />
      <Section title={t('settings.credits')}><Panel><Stack><Text><Mixed text={t('settings.creditStrokes')} /></Text><Text>{t('settings.creditFsrs')}</Text></Stack></Panel></Section>
    </Page>
  )
}

/* ---------- learning settings ---------- */

function Setting({ spec }: { spec: SettingSpec }) {
  const saved = settings.value[spec.key]
  const [draft, setDraft] = useState<number | null>(null)
  // Quick taps on a stepper become one event: each settings event makes the whole history be replayed.
  const waiting = useRef<{ timer: ReturnType<typeof setTimeout>; value: number } | null>(null)
  const commit = () => {
    const w = waiting.current
    if (!w) return
    clearTimeout(w.timer); waiting.current = null
    if (w.value !== settings.value[spec.key]) void setSetting(spec.key, w.value)
    setDraft(null)
  }
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') commit() }
    document.addEventListener('visibilitychange', hide)
    return () => { document.removeEventListener('visibilitychange', hide); commit() }
  }, [])

  const label = t(`setting.${spec.key}`)
  const digits = spec.type === 'number' ? (String(spec.step).split('.')[1] ?? '').length : 0
  const change = (v: number) => {
    const value = Number(v.toFixed(digits))
    if (waiting.current) clearTimeout(waiting.current.timer)
    waiting.current = { value, timer: setTimeout(commit, 500) }
    setDraft(value)
  }
  const reset = () => {
    if (waiting.current) clearTimeout(waiting.current.timer)
    waiting.current = null; setDraft(null)
    void setSetting(spec.key, DEFAULTS[spec.key])
  }
  const value = draft ?? saved
  const control = spec.type === 'number'
    ? <Stepper label={label} value={value as number} min={spec.min} max={spec.max} step={spec.step} format={(v) => t(`unit.${spec.unit ?? 'n'}`, { n: v.toFixed(digits) })} onChange={change} />
    : <Switch label={label} checked={value as boolean} onChange={(v) => void setSetting(spec.key, v)} />
  return (
    <Row end={<Cluster>{value !== DEFAULTS[spec.key] && <Button kind="quiet" label={t('settings.resetOf', { name: label })} onClick={reset}>{t('settings.reset')}</Button>}{control}</Cluster>}>
      <Text>{label}</Text>
      <Help k={`help.setting.${spec.key}`} />
    </Row>
  )
}

/* ---------- backup ---------- */

const moment = (ms: number) => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

function Backup() {
  const b = backupState.value, busy = b.status === 'busy'
  const [run, setRun] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<{ bad?: boolean; text: string } | null>(null)
  // The time of the last backup is known only after a run; with nothing pending, a run writes nothing.
  useEffect(() => { void backupNow(repo.value) }, [])
  const bringBack = async () => {
    if (!repo.value) return
    setResult(null); setRun({ done: 0, total: 0 })
    try {
      const n = await restore(repo.value, (done, total) => setRun({ done, total }))
      setResult({ text: n ? t('settings.restored', { n }) : t('settings.nothingNew') })
    } catch (e) { setResult({ bad: true, text: t('settings.restoreFailed', { error: errorText(e) }) }) }
    setRun(null)
  }
  return (
    <Section title={t('settings.backup')}>
      <Panel>
        <Stack>
          <Cluster>
            <Text num>{b.last ? t('settings.lastBackup', { time: moment(b.last) }) : t('settings.noBackup')}</Text>
            {b.pending > 0 && <Text num muted>{t('settings.pending', { n: b.pending })}</Text>}
          </Cluster>
          <Help k="help.settings.backup" />
          {b.status === 'error' && <Notice bad><Text>{t('settings.backupFailed', { error: b.error ?? '' })}</Text>{b.error === t('error.auth') && <Help k="help.settings.newToken" />}{b.error === t('error.denied') && <Help k="help.setup.denied" />}</Notice>}
          {run && <Loading label={t('settings.restore')} done={run.done} total={run.total} text={t('setup.files', { done: run.done, total: run.total })} />}
          {result && <Notice bad={result.bad}>{result.text}</Notice>}
          <Cluster>
            <Button disabled={busy || !repo.value} onClick={() => void backupNow(repo.value)}>{t(busy ? 'settings.backingUp' : 'settings.backupNow')}</Button>
            <Button disabled={!!run || !repo.value} onClick={() => void bringBack()}>{t('settings.restore')}</Button>
          </Cluster>
        </Stack>
      </Panel>
    </Section>
  )
}

/* ---------- material and audio ---------- */

function Material() {
  const m = library.value!.manifest, s = syncState.value, busy = s.status === 'busy'
  const [result, setResult] = useState<string | null>(null)
  const bytes = [...m.lessons.flatMap((l) => [l.data, l.strokes, l.audioIndex, l.audio]), m.lookalikes].reduce((sum, f) => sum + (f?.bytes ?? 0), 0)
  const check = async () => {
    if (!repo.value) return
    setResult(null)
    const loaded = await syncContent(repo.value)
    if (syncState.value.status !== 'error') setResult(t(loaded || library.value!.manifest.version !== m.version ? 'settings.updated' : 'settings.upToDate'))
  }
  return (
    <Section title={t('settings.material')}>
      <Panel>
        <Stack>
          <Cluster><Text>{t('settings.version', { v: m.version })}</Text><Text num muted>{t('settings.size', { n: (bytes / 1e6).toFixed(1) })}</Text></Cluster>
          {busy && <Download />}
          {s.status === 'error' && <Notice bad>{t('settings.checkFailed', { error: s.error ?? '' })}{s.error === t('error.appTooOld') && <Help k="help.error.appTooOld" />}</Notice>}
          {result && s.status === 'idle' && <Notice>{result}</Notice>}
          <Cluster><Button disabled={busy || !repo.value} onClick={() => void check()}>{t(busy ? 'settings.checking' : 'settings.check')}</Button></Cluster>
        </Stack>
      </Panel>
    </Section>
  )
}

function Coverage() {
  const { lessons, clips } = library.value!
  const several = lessons.some((l) => l.vol !== lessons[0]!.vol)
  const count = (items: { id: string }[]) => t('progress.of', { ok: items.filter((x) => clips.has(x.id)).length, n: items.length })
  const sources = (l: Lesson) => {
    const m = new Map<string, number>()
    for (const x of [...l.words, ...l.sentences]) { const src = clips.get(x.id)?.src; if (src) m.set(src, (m.get(src) ?? 0) + 1) }
    return m.size ? <Cluster>{[...m].sort((a, b) => b[1] - a[1]).map(([src, n]) => <Text key={src} small>{t('settings.sourceCount', { src, n })}</Text>)}</Cluster> : t('progress.zero')
  }
  return (
    <Section title={t('settings.audio')}>
      <Help k="help.settings.audio" />
      <Panel>
        <Table rowHead label={t('settings.audio')} head={[t('settings.lesson'), t('settings.words'), t('settings.sentences'), t('settings.source')]}
          rows={lessons.map((l) => [several ? lessonNumber(l) : l.lesson, count(l.words), count(l.sentences), sources(l)])} />
      </Panel>
    </Section>
  )
}
const lessonNumber = (l: Lesson) => `${l.vol}.${l.lesson}`

/* ---------- export ---------- */

/** Installed on an iPad, a download has no visible place to go, so the share sheet comes first there. */
async function save(name: string, text: string, type: string) {
  const file = new File([text], name, { type })
  const installed = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  if (installed && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }) } catch (e) { if (e instanceof DOMException && e.name === 'AbortError') return }
  }
  const url = URL.createObjectURL(file)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function Export() {
  const all = events.value, reviews = all.some((e) => e.k === 'review')
  const day = new Date().toLocaleDateString('sv-SE') // yyyy-mm-dd
  return (
    <Section title={t('settings.export')}>
      <Panel>
        <Stack>
          <Help k="help.settings.export" />
          <Cluster>
            <Button disabled={!all.length} onClick={() => void save(`mandarin-log-${day}.jsonl`, toLines(events.value), 'application/jsonl')}>{t('settings.exportLog')}</Button>
            <Button disabled={!reviews} onClick={() => void save(`anki-revlog-${day}.csv`, ankiRevlog(events.value).revlog, 'text/csv')}>{t('settings.exportReviews')}</Button>
            <Button disabled={!reviews} onClick={() => void save(`anki-cards-${day}.csv`, ankiRevlog(events.value).cards, 'text/csv')}>{t('settings.exportCards')}</Button>
          </Cluster>
        </Stack>
      </Panel>
    </Section>
  )
}

/* ---------- repository ---------- */

function Repository() {
  const [open, setOpen] = useState<'token' | 'disconnect' | null>(null)
  const [saved, setSaved] = useState(false)
  const r = repo.value
  const disconnect = async () => { setOpen(null); await saveRepo(null); void backupNow(null) }
  return (
    <Section title={t('settings.repository')}>
      <Panel>
        <Stack>
          <Text>{r ? t('settings.repoName', { owner: r.owner, repo: r.repo }) : t('settings.notConnected')}</Text>
          {!r ? <Cluster><Button onClick={() => { connecting.value = true }}>{t('setup.connect')}</Button></Cluster>
            : open === 'token' ? <NewToken repo={r} onSaved={() => { setOpen(null); setSaved(true) }} onCancel={() => setOpen(null)} />
            : <>
              {open === 'disconnect' && <Notice><Text>{t('settings.keeps')}</Text><Help k="help.settings.disconnect" />{backupState.value.pending > 0 && <Text num>{t('settings.pending', { n: backupState.value.pending })}</Text>}</Notice>}
              {saved && !open && <Notice>{t('settings.tokenSaved')}</Notice>}
              <Cluster>
                {open === 'disconnect'
                  ? <><Button kind="bad" onClick={() => void disconnect()}>{t('settings.disconnect')}</Button><Button onClick={() => setOpen(null)}>{t('common.cancel')}</Button></>
                  : <><Button onClick={() => { setSaved(false); setOpen('token') }}>{t('settings.newToken')}</Button><Button onClick={() => { setSaved(false); setOpen('disconnect') }}>{t('settings.disconnect')}</Button></>}
              </Cluster>
            </>}
        </Stack>
      </Panel>
    </Section>
  )
}

/** The token in use stays until the new one has been tried. */
function NewToken({ repo: r, onSaved, onCancel }: { repo: Repo; onSaved: () => void; onCancel: () => void }) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const save = async (e: Event) => {
    e.preventDefault()
    const next = toRepo(r.owner, r.repo, token)
    if (!next.token) return setProblem(missing(t('setup.token')))
    setBusy(true); setProblem(null)
    const wrong = await tryRepo(next)
    setBusy(false)
    if (wrong) return setProblem(wrong)
    await saveRepo(next)
    void backupNow(next); void syncContent(next)
    onSaved()
  }
  return (
    <form noValidate onSubmit={(e) => void save(e)}>
      <Stack>
        <Field label={t('setup.token')} value={token} onInput={setToken} secret />
        {problem && <ProblemNotice problem={problem} />}
        <Cluster><Button kind="primary" submit disabled={busy}>{t(busy ? 'setup.checking' : 'settings.saveToken')}</Button><Button disabled={busy} onClick={onCancel}>{t('common.cancel')}</Button></Cluster>
      </Stack>
    </form>
  )
}
