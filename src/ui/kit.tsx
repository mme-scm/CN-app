import type { ComponentChildren } from 'preact'
import { play, playing } from '../core/audio'
import { hasClip } from '../core/content'
import { writeError } from '../core/log'
import { settings, strokesOf } from '../core/store'
import type { Tok } from '../core/types'
import { SHOW_HELP, t, type StringKey } from '../strings'
import { settle } from './settle'

/**
 * The shared components. Screens are assembled from these; looks live in styles/theme.css (values) and
 * styles/app.css (rules). No component takes colours, sizes in pixels or style objects.
 */
type Kids = { children?: ComponentChildren }
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/* ---------- icons (24-unit grid) ---------- */
const ICONS = {
  today: 'M4 5h16v15H4zM4 9.5h16M8 3v4M16 3v4M9 15l2 2 4-4',
  book: 'M12 6.5C10 5 7 4.5 3.5 4.5v14C7 18.5 10 19 12 20.5c2-1.5 5-2 8.5-2v-14C17 4.5 14 5 12 6.5zM12 6.5v14',
  practice: 'M4 12h2l2-6 4 13 3-10 2 5h3',
  progress: 'M5 20v-6M12 20V5M19 20v-9',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  sound: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M14.5 5.5L8 12l6.5 6.5',
  next: 'M9.5 5.5L16 12l-6.5 6.5',
  mic: 'M12 4a2.5 2.5 0 0 0-2.5 2.5v5a2.5 2.5 0 0 0 5 0v-5A2.5 2.5 0 0 0 12 4zM6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3.5',
  stop: 'M7 7h10v10H7z',
  play: 'M8 5.5v13l10.5-6.5z',
  redo: 'M19 12a7 7 0 1 1-2.2-5.1M19.5 4v4h-4',
  pen: 'M5 19l1-4L16.5 4.5l3 3L9 18z',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM9.5 12a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  lock: 'M6.5 11h11v9h-11zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  hint: 'M12 4a5.5 5.5 0 0 0-3 10v2.5h6V14a5.5 5.5 0 0 0-3-10zM10 20h4',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  pause: 'M9 6v12M15 6v12',
} as const
export type IconName = keyof typeof ICONS
/** Decorative unless it has a label. */
export function Icon({ name, label }: { name: IconName; label?: string }) {
  return <svg class="icon-svg" viewBox="0 0 24 24" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'}><path d={ICONS[name]} /></svg>
}

/* ---------- layout ---------- */
export function Page({ title, aside, narrow, children }: Kids & { title: string; aside?: ComponentChildren; narrow?: boolean }) {
  return <div class={cx('page', narrow && 'narrow')}><header class="cluster spread"><h1>{title}</h1>{aside}</header>{children}</div>
}
export function Section({ title, aside, children }: Kids & { title?: ComponentChildren; aside?: ComponentChildren }) {
  return <section class="stack tight">{(title || aside) && <header class="cluster spread"><h2>{title}</h2>{aside}</header>}{children}</section>
}
/** `foot` stays at the bottom while the content scrolls. The line for "not saved" is always there, so that nothing moves when it is needed. */
export function FullScreen({ title, onClose, right, foot, children }: Kids & { title?: ComponentChildren; onClose: () => void; right?: ComponentChildren; foot?: ComponentChildren }) {
  return <div class="full"><header class="topbar"><Button kind="quiet" icon="close" label={t('common.close')} onClick={() => { settle(); onClose() }} /><div class="grow">{title}</div>{right}</header><p class="alert" role="alert">{writeError.value && t('app.saveFailed', { error: writeError.value })}</p><div class="body">{children}</div>{foot && <div class="foot">{foot}</div>}</div>
}
export const Panel = ({ children }: Kids) => <div class="panel">{children}</div>
export const Stack = ({ gap, children }: Kids & { gap?: 'tight' | 'loose' }) => <div class={cx('stack', gap)}>{children}</div>
export const Cluster = ({ align, children }: Kids & { align?: 'spread' | 'middle' | 'end' }) => <div class={cx('cluster', align)}>{children}</div>
export const Actions = ({ children }: Kids) => <div class="actions">{children}</div>
export const Rows = ({ children }: Kids) => <div class="rows">{children}</div>
/**
 * A list row: a link with `href`, a button with `onClick`, otherwise plain. `lead` is a first column that lines up
 * from row to row. `end` is part of the row; `aside` holds separate controls next to the link or button.
 * `flush`: for use inside a panel, without its own padding and line.
 */
export function Row({ href, onClick, start, lead, end, aside, expanded, current, flush, children }: Kids & { href?: string; onClick?: () => void; start?: ComponentChildren; lead?: ComponentChildren; end?: ComponentChildren; aside?: ComponentChildren; expanded?: boolean; current?: boolean; flush?: boolean }) {
  const inner = <>{start}{lead && <div class="lead">{lead}</div>}<div class="grow">{children}</div>{end}</>
  const now = current ? 'true' : undefined
  const main = href ? <a class="row" href={href} aria-current={now}>{inner}</a>
    : onClick ? <button type="button" class="row" aria-expanded={expanded} aria-current={now} onClick={onClick}>{inner}</button>
    : <div class={cx('row', flush && 'flush')} aria-current={now}>{inner}</div>
  return aside ? <div class="split">{main}{aside}</div> : main
}
export const Text = ({ muted, small, num, center, children }: Kids & { muted?: boolean; small?: boolean; num?: boolean; center?: boolean }) => <p class={cx(muted && 'muted', small && 'small', num && 'num', center && 'center')}>{children}</p>
/** Optional explanation. Renders nothing when its string is empty or help is switched off. */
export function Help({ k, vars }: { k: Extract<StringKey, `help.${string}`>; vars?: Record<string, string | number> }) {
  const s = SHOW_HELP ? t(k, vars) : ''
  return s ? <p class="help">{s}</p> : null
}
/** Optional numbered instructions behind a title; nothing at all when every step is empty. */
export function HelpSteps({ title, keys }: { title: string; keys: Extract<StringKey, `help.${string}`>[] }) {
  const steps = SHOW_HELP ? keys.filter((k) => t(k)) : []
  return steps.length ? <details class="panel"><summary>{title}</summary><ol class="steps">{steps.map((k) => <li key={k}><Help k={k} /></li>)}</ol></details> : null
}
export const Notice = ({ bad, children }: Kids & { bad?: boolean }) => <div class={cx('notice', bad && 'bad')} role={bad ? 'alert' : 'status'}>{children}</div>
/** `value` from 0 to 1. */
export const Bar = ({ value, label }: { value: number; label: string }) => (
  <svg class="bar" viewBox="0 0 100 1" preserveAspectRatio="none" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}><rect width={Math.max(0, Math.min(1, value)) * 100} height="1" /></svg>
)
/** The last cell of a short row spans the rest. `rowHead`: the first cell of each row names the row. */
export function Table({ head, rows, label, rowHead }: { head?: ComponentChildren[]; rows: ComponentChildren[][]; label?: string; rowHead?: boolean }) {
  const cols = Math.max(head?.length ?? 0, ...rows.map((r) => r.length))
  const span = (r: ComponentChildren[], k: number) => (k === r.length - 1 && r.length < cols ? cols - k : undefined)
  return (
    <div class="tablebox"><table aria-label={label}>
      {head && <thead><tr>{head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>}
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, k) => (rowHead && k === 0 ? <th key={k} scope="row">{c}</th> : <td key={k} colSpan={span(r, k)}>{c}</td>))}</tr>)}</tbody>
    </table></div>
  )
}

/* ---------- controls ---------- */
export interface ButtonProps { kind?: 'primary' | 'good' | 'bad' | 'quiet'; big?: boolean; icon?: IconName; /** accessible name; needed when there is no visible text */ label?: string; pressed?: boolean; disabled?: boolean; submit?: boolean; href?: string; onClick?: (e: MouseEvent) => void }
export function Button({ kind, big, icon, label, pressed, disabled, submit, href, onClick, children }: Kids & ButtonProps) {
  const c = cx('btn', kind, big && 'big', !children && 'icon')
  const inner = <>{icon && <Icon name={icon} />}{children}</>
  if (href) return <a class={c} href={href} aria-label={label}>{inner}</a>
  return <button class={c} type={submit ? 'submit' : 'button'} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>{inner}</button>
}
/** Plays the clip of a word or sentence; renders nothing when there is none. */
export function PlayButton({ id, label = t('common.play'), rate = 1, big }: { id: string; label?: string; rate?: number; big?: boolean }) {
  if (!hasClip(id)) return null
  return <Button icon="sound" big={big} label={label} pressed={playing.value === id} onClick={(e) => { e.stopPropagation(); void play(id, rate) }} />
}
export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: [T, ComponentChildren][]; onChange: (v: T) => void; label: string }) {
  return <div class="seg" role="group" aria-label={label}>{options.map(([v, l]) => <button key={String(v)} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>
}
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <input class="switch" type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)} />
}
export function Stepper({ value, min, max, step, label, format = String, onChange }: { value: number; min: number; max: number; step: number; label: string; format?: (v: number) => string; onChange: (v: number) => void }) {
  const to = (d: number) => onChange(Math.min(max, Math.max(min, Math.round((value + d) / step) * step)))
  return <div class="stepper" role="group" aria-label={label}><Button icon="minus" label={`${label} −`} disabled={value <= min} onClick={() => to(-step)} /><output>{format(value)}</output><Button icon="plus" label={`${label} +`} disabled={value >= max} onClick={() => to(step)} /></div>
}
export function Field({ label, value, onInput, secret, zh }: { label: string; value: string; onInput: (v: string) => void; secret?: boolean; zh?: boolean }) {
  return <label class="field"><span class="small muted">{label}</span><input {...(secret ? { type: 'password' as const } : { type: 'text' as const })} lang={zh ? 'zh-Hant-TW' : undefined} value={value} autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck={false} onInput={(e) => onInput((e.currentTarget as HTMLInputElement).value)} /></label>
}

/* ---------- Chinese ---------- */
const HAN = /([\u02c7\u02ca\u02cb\u02d9\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u{20000}-\u{3ffff}]+)/u
/** Text that may contain Chinese (glosses, grammar): the Chinese parts get their language and font. */
export const Mixed = ({ text }: { text: string }) => <>{text.split(HAN).map((x, i) => (i % 2 ? <span key={i} lang="zh-Hant-TW">{x}</span> : x))}</>

export type ZhSize = 's' | 'm' | 'l' | 'xl'
export function Bpmf({ z }: { z: string }) {
  const mark = z.match(/[ˊˇˋ]/)?.[0]
  return (
    <span class="bpmf" lang="zh-Hant-TW" aria-hidden="true">
      <span class="sym">{z.startsWith('˙') && <span class="dot">˙</span>}{[...z.replace(/[˙ˊˇˋ\s]/g, '')].map((c, i) => <span key={i}>{c}</span>)}</span>
      {mark && <span class="mark">{mark}</span>}
    </span>
  )
}
const CLOSING = /^[，。！？、；：」』）》〉…,.!?;:)]+$/
/** Characters with readings. Defaults follow the global toggles; pass booleans to override. */
export function Zh({ toks, size, zhuyin, pinyin }: { toks: Tok[]; size?: ZhSize; zhuyin?: boolean; pinyin?: boolean }) {
  const zy = zhuyin ?? settings.value.showZhuyin
  const py = pinyin ?? settings.value.showPinyin
  const one = (k: Tok, i: number) => typeof k === 'string'
    ? <span key={i}>{k}</span>
    : <span class="w" key={i}><span class="c">{k[0]}{zy && k[2] && <Bpmf z={k[2]} />}</span>{py && <span class="py">{k[1] || '\u00a0'}</span>}</span>
  // A line never starts with a closing mark: it stays with the character before it.
  const groups: Tok[][] = []
  for (const k of toks) { const g = groups[groups.length - 1]; if (g && typeof k === 'string' && CLOSING.test(k)) g.push(k); else groups.push([k]) }
  return <span class={cx('zhs', size)} lang="zh-Hant-TW">{groups.map((g, i) => (g.length === 1 ? one(g[0]!, i) : <span class="keep" key={i}>{g.map(one)}</span>))}</span>
}
/** One large character drawn from the Ministry of Education outlines; falls back to the system font. */
export function Glyph({ ch, size }: { ch: string; size?: ZhSize }) {
  const d = strokesOf(ch)
  if (!d) return <span class={cx('glyph', size)} lang="zh-Hant-TW">{ch}</span>
  return (
    <svg class={cx('glyph', size)} viewBox="0 0 1024 1024" role="img" aria-label={ch}>
      <g transform="scale(1,-1) translate(0,-900)">{d.strokes.map((p, i) => <path key={i} d={p} />)}</g>
    </svg>
  )
}
export const Glyphs = ({ text, size }: { text: string; size?: ZhSize }) => <span class="glyphs">{[...text].map((c, i) => <Glyph key={i} ch={c} size={size} />)}</span>
