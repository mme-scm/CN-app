import { useState } from 'preact/hooks'
import { zhuyinItem } from '../core/drills'
import type { DayStat } from '../core/state'
import { day, settings, state } from '../core/store'
import { DAY, dayLabel, minutes } from '../core/time'
import type { Activity } from '../core/types'
import { t } from '../strings'
import { Bar, Button, Cluster, Help, Mixed, Page, Panel, Row, Rows, Section, Table, Text } from '../ui/kit'

const ACTIVITIES: Activity[] = ['cards', 'learn', 'dialogue', 'shadow', 'tones', 'zhuyin', 'dictation', 'lookalike']
/** Weeks shown before "All weeks". */
const WEEKS = 6
/** A tone pair or symbol is listed only after it came up this often. */
const ENOUGH = 5
/** Below this many cards a percentage would say little, so the count is shown instead. */
const FEW = 20

const monday = (day: number) => day - ((day + 3) % 7) // day 0 was a Thursday
const total = (s: DayStat) => Object.values(s.ms).reduce((sum, x) => sum + (x ?? 0), 0)
function add(days: (DayStat | undefined)[]): DayStat {
  const out: DayStat = { ms: {}, reviews: 0, newWords: 0, firstTry: 0, firstTryOk: 0 }
  for (const d of days) {
    if (!d) continue
    for (const a of ACTIVITIES) if (d.ms[a]) out.ms[a] = (out.ms[a] ?? 0) + d.ms[a]
    out.reviews += d.reviews; out.newWords += d.newWords; out.firstTry += d.firstTry; out.firstTryOk += d.firstTryOk
  }
  return out
}

export function Progress() {
  const s = state.value
  const [all, setAll] = useState(false)
  if (s.days.size === 0) return <Page title={t('progress.title')}><Text muted>{t('progress.empty')}</Text><Help k="help.progress.empty" /></Page>

  const d = day.value, start = monday(d)
  const week = (from: number) => add(Array.from({ length: 7 }, (_, i) => s.days.get(from + i)))
  const thisWeek = week(start)
  const days = Array.from({ length: d - start + 1 }, (_, i) => ({ name: start + i === d ? t('today.title') : dayLabel(start + i), stat: add([s.days.get(start + i)]) }))
  const earlier = Array.from({ length: Math.max(0, (start - monday(Math.min(...s.days.keys()))) / 7) }, (_, i) => start - 7 * (i + 1)).map((m) => ({ name: shortDay(m), stat: week(m) }))
  const recent = add([thisWeek, ...earlier.slice(0, 3).map((w) => w.stat)])
  return (
    <Page title={t('progress.title')}>
      <Section title={t('progress.week')}><Panel><Periods label={t('progress.week')} cols={[...days, { name: t('progress.total'), stat: thisWeek }]} /></Panel></Section>
      {earlier.length > 0 && (
        <Section title={t('progress.weeks')}>
          <Panel><Periods label={t('progress.weeks')} cols={all ? earlier : earlier.slice(0, WEEKS)} /></Panel>
          {!all && earlier.length > WEEKS && <Cluster><Button onClick={() => setAll(true)}>{t('progress.allWeeks')}</Button></Cluster>}
        </Section>
      )}
      {recent.firstTry > 0 && (
        <Section title={t('progress.recall')}>
          <Help k="help.progress.recall" />
          <Panel>
            <Table rowHead label={t('progress.recall')} rows={[
              [t('progress.fourWeeks'), recall(recent), recent.firstTry >= FEW && t('progress.of', { ok: recent.firstTryOk, n: recent.firstTry })],
              [t('progress.target'), t('progress.percent', { n: Math.round(settings.value.retention * 100) }), null],
            ]} />
          </Panel>
        </Section>
      )}
      <MixUps title={t('progress.tones')} data={s.tones} name={tones} />
      <MixUps title={t('progress.zhuyin')} data={s.zhuyin} name={zhuyin} />
    </Page>
  )
}

const shortDay = (day: number) => new Date(day * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const recall = (s: DayStat) => (s.firstTry === 0 ? t('progress.zero') : s.firstTry < FEW ? t('progress.of', { ok: s.firstTryOk, n: s.firstTry }) : t('progress.percent', { n: Math.round((s.firstTryOk / s.firstTry) * 100) }))

/** One column per day or week; rows only for activities that occurred. */
function Periods({ label, cols }: { label: string; cols: { name: string; stat: DayStat }[] }) {
  const line = (name: string, f: (s: DayStat) => string | number) => [name, ...cols.map((c) => { const x = f(c.stat); return Number(x) === 0 ? t('progress.zero') : x })]
  return (
    <Table rowHead label={label} head={['', ...cols.map((c) => c.name)]} rows={[
      line(t('progress.minutes'), (x) => minutes(total(x))),
      ...ACTIVITIES.filter((a) => cols.some((c) => c.stat.ms[a])).map((a) => line(t(`act.${a}`), (x) => minutes(x.ms[a] ?? 0))),
      line(t('progress.reviews'), (x) => x.reviews),
      line(t('progress.newWords'), (x) => x.newWords),
      line(t('progress.firstTry'), recall),
    ]} />
  )
}

/** "2-3" as "2 – 3"; the neutral tone by name. */
const tones = (key: string) => key.split('-').map((x) => (x === '5' ? t('progress.neutral') : x)).join(' – ')

/** A syllable with its Pinyin, a tone mark by the name of the tone. */
function zhuyin(key: string): string {
  const x = zhuyinItem(key)
  if ('tone' in x) return x.tone === 5 ? t('progress.neutralTone') : t('tones.tone', { n: x.tone })
  return x.pinyin ? `${x.z} ${x.pinyin}` : x.z
}

function MixUps({ title, data, name }: { title: string; data: Map<string, { n: number; ok: number }>; name: (key: string) => string }) {
  const worst = [...data].filter(([, x]) => x.n >= ENOUGH && x.ok < x.n).sort(([, a], [, b]) => a.ok / a.n - b.ok / b.n || b.n - a.n).slice(0, 5)
  if (!worst.length) return null
  return (
    <Section title={title}>
      <Help k="help.progress.mixups" vars={{ n: ENOUGH }} />
      <Rows>{worst.map(([k, x]) => <Row key={k} lead={<Text num><Mixed text={name(k)} /></Text>} end={<Text num>{t('progress.of', { ok: x.ok, n: x.n })}</Text>}><Bar value={x.ok / x.n} label={name(k)} /></Row>)}</Rows>
    </Section>
  )
}
