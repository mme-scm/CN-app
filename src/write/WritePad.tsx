import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { settings } from '../core/store'
import type { CharData } from '../core/types'
import { t } from '../strings'
import '../styles/write.css'
import type { ZhSize } from '../ui/kit'
import { matchStroke, type Miss, type Pt } from './match'
import { StrokePlayer } from './StrokePlayer'

export interface WriteResult { misses: number; hint: boolean; reveal: boolean; ink: InkStroke[] }
export interface InkStroke { pts: Pt[]; w: number[] }

/** Set once the Pencil has touched any pad in this launch: from then on fingers and palms are ignored. */
let penSeen = false

/** The colours of a canvas do not follow the theme by themselves. */
function useRepaint(paint: () => void) {
  const f = useRef(paint); f.current = paint
  useEffect(() => { const m = matchMedia('(prefers-color-scheme: dark)'), g = () => f.current(); m.addEventListener('change', g); return () => m.removeEventListener('change', g) }, [])
}

interface Props {
  data: CharData
  /** recall: empty cell. trace: the model is visible underneath. */
  mode: 'recall' | 'trace'
  onDone: (r: WriteResult) => void
  /** why a stroke was refused; null once a stroke is accepted */
  onMiss?: (why: Miss | null) => void
  /** Changing these numbers triggers the action (hint for the next stroke / give up and trace). */
  hintTick?: number
  reveal?: boolean
}


export function WritePad({ data, mode, onDone, onMiss, hintTick = 0, reveal = false }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const st = useRef({ ink: [] as InkStroke[], misses: 0, onStroke: 0, hint: false, reveal, done: false, /** counted before the Pencil came: perhaps only the hand */ byTouch: 0, hintByTouch: false })
  const [index, setIndex] = useState(0)
  const [hintFor, setHintFor] = useState(-1)
  const cb = useRef({ onDone, onMiss }); cb.current = { onDone, onMiss }
  /** side of the canvas in device pixels; the cell itself is sized by CSS */
  const [px, setPx] = useState(0)
  if (reveal) st.current.reveal = true

  useEffect(() => { if (hintTick > 0 && !st.current.done) { st.current.hint = true; setHintFor(index) } }, [hintTick])

  /* ---------- drawing ---------- */
  useLayoutEffect(() => {
    const c = canvas.current!
    const fit = () => setPx(Math.round(c.clientWidth * Math.min(3, window.devicePixelRatio || 1)))
    fit()
    const ro = new ResizeObserver(fit); ro.observe(c)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => { const c = canvas.current!; c.width = c.height = px; redraw() }, [px])

  const ctx = () => canvas.current!.getContext('2d', { desynchronized: true })!
  const k = px / 1024
  const color = () => getComputedStyle(canvas.current!).color
  function redraw() {
    const g = ctx()
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, g.canvas.width, g.canvas.height)
    g.fillStyle = g.strokeStyle = color()
    for (const s of st.current.ink) drawInk(g, s, k)
  }

  useRepaint(redraw)

  useEffect(() => {
    const c = canvas.current!
    const ink = getComputedStyle(c), min = Number(ink.getPropertyValue('--ink-min')) || 16, range = Number(ink.getPropertyValue('--ink-range')) || 26
    let id = -1, live: InkStroke | null = null, lastT = 0, box = c.getBoundingClientRect(), isTouch = false, g = ctx()

    const point = (e: PointerEvent) => {
      if (e.timeStamp <= lastT && live!.pts.length) return
      lastT = e.timeStamp
      const x = ((e.clientX - box.left) / box.width) * 1024, y = ((e.clientY - box.top) / box.height) * 1024
      const w = min + range * (e.pointerType === 'pen' ? Math.min(1, e.pressure * 1.4) : 0.55)
      const s = live!, n = s.pts.length, prev = s.pts[n - 1]
      const width = n ? s.w[n - 1]! * 0.7 + w * 0.3 : w
      s.pts.push([x, 900 - y]); s.w.push(width)
      // Straight pieces, drawn at once: at 120–240 samples a second they look round, and nothing lags behind the tip.
      g.lineWidth = width * k; g.beginPath()
      if (prev) g.moveTo(prev[0] * k, (900 - prev[1]) * k); else g.moveTo(x * k, y * k)
      g.lineTo(x * k + (prev ? 0 : 0.01), y * k); g.stroke()
    }
    const down = (e: PointerEvent) => {
      if (st.current.done || (e.pointerType === 'mouse' && e.button !== 0)) return
      const pen = e.pointerType === 'pen', touch = e.pointerType === 'touch'
      if (touch && (penSeen || !settings.value.fingerDraw || e.width > 60 || e.height > 60)) return
      if (live) { if (pen && isTouch) cancel(); else return } // the hand came down before the tip
      if (pen && !penSeen) { penSeen = true; forgive() }
      e.preventDefault()
      id = e.pointerId; isTouch = touch; live = { pts: [], w: [] }; lastT = 0
      box = c.getBoundingClientRect(); g = ctx(); g.strokeStyle = color(); g.lineCap = g.lineJoin = 'round'
      try { c.setPointerCapture(id) } catch { /* pointer already gone */ }
      point(e)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id || !live) return
      const all = e.getCoalescedEvents?.() ?? []
      if (all.length) for (const x of all) point(x); else point(e)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id || !live) return
      const s = live; live = null; id = -1
      judge(s, isTouch)
    }
    const cancel = () => { live = null; id = -1; redraw() }
    const cancelled = (e: PointerEvent) => { if (e.pointerId === id) cancel() }
    const block = (e: Event) => { if (e.cancelable) e.preventDefault() }

    c.addEventListener('pointerdown', down); c.addEventListener('pointermove', move)
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', cancelled)
    c.addEventListener('touchstart', block, { passive: false }); c.addEventListener('touchmove', block, { passive: false })
    return () => {
      c.removeEventListener('pointerdown', down); c.removeEventListener('pointermove', move)
      c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', cancelled)
      c.removeEventListener('touchstart', block); c.removeEventListener('touchmove', block)
    }
  }, [px, data])

  /* ---------- grading ---------- */
  /** The Pencil is here, so what touched the pad before was the hand: its misses do not count. */
  function forgive() {
    const x = st.current
    if (!x.byTouch) return
    x.misses -= x.byTouch; x.byTouch = x.onStroke = 0
    if (x.hintByTouch) { x.hint = x.hintByTouch = false; setHintFor(-1) }
    cb.current.onMiss?.(null)
  }
  function judge(s: InkStroke, touch: boolean) {
    const x = st.current, i = x.ink.length
    const v = matchStroke(s.pts, data, i, x.ink.map((q) => q.pts), settings.value.strokeTolerance)
    if (v.ok) {
      x.ink.push(s); x.onStroke = 0; setHintFor(-1); redraw(); setIndex(x.ink.length)
      // Two neighbours written the wrong way round: both are on the pad, so the stroke stays and only the miss counts.
      if (v.late) x.misses++
      cb.current.onMiss?.(v.late ? 'order' : null)
      if (x.ink.length === data.strokes.length) { x.done = true; cb.current.onDone({ misses: x.misses, hint: x.hint, reveal: x.reveal, ink: x.ink }) }
      return
    }
    x.misses++; x.onStroke++; if (touch) x.byTouch++
    cb.current.onMiss?.(v.why)
    fade(s)
    if (x.onStroke >= settings.value.hintAfter) { if (touch && !x.hint) x.hintByTouch = true; x.hint = true; setHintFor(i) }
  }
  function fade(s: InkStroke) {
    const bad = getComputedStyle(canvas.current!).getPropertyValue('--color-bad').trim()
    const t0 = performance.now(), n = st.current.ink.length
    const frame = (t: number) => {
      if (!canvas.current || st.current.ink.length !== n) return
      const a = 1 - (t - t0) / 350
      redraw()
      if (a > 0) { const g = ctx(); g.save(); g.globalAlpha = a; g.fillStyle = g.strokeStyle = bad; drawInk(g, s, k); g.restore(); requestAnimationFrame(frame) }
    }
    frame(t0)
  }

  const guide = mode === 'trace' || reveal
  return (
    <Cell testId="writepad">
      {guide && <svg class="under" viewBox="0 0 1024 1024" aria-hidden="true"><g transform="scale(1,-1) translate(0,-900)">{data.strokes.map((p, i) => <path key={i} d={p} class={i === index ? 'now' : ''} />)}</g>
        {index < data.medians.length && <circle cx={data.medians[index]![0]![0]} cy={900 - data.medians[index]![0]![1]} r="20" class="start" />}</svg>}
      {hintFor === index && hintFor >= 0 && <StrokePlayer data={data} only={index} loop class="hint" />}
      <canvas ref={canvas} aria-label={t('write.area')} role="img" />
    </Cell>
  )
}

/** Square practice cell with guide lines; as large as the space allows. */
export function Cell({ children, label, testId }: { children?: ComponentChildren; label?: string; testId?: string }) {
  return <div class="padbox"><div class="pad" data-testid={testId} role={label ? 'img' : undefined} aria-label={label}><Grid />{children}</div></div>
}
function Grid() {
  return <svg class="grid" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M50 0V100M0 50H100M0 0L100 100M100 0L0 100" vector-effect="non-scaling-stroke" /></svg>
}

/** Smooth stroke of varying width; used once a stroke is finished. */
export function drawInk(g: CanvasRenderingContext2D, s: InkStroke, k: number) {
  g.lineCap = g.lineJoin = 'round'
  const P = s.pts.map(([x, y]) => [x * k, (900 - y) * k] as Pt)
  if (P.length === 1) { g.beginPath(); g.arc(P[0]![0], P[0]![1], (s.w[0]! * k) / 2, 0, 7); g.fill(); return }
  let from: Pt = P[0]!
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1]!, b = P[i]!, end = i === P.length - 1
    const mid: Pt = end ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    g.lineWidth = ((s.w[i - 1]! + s.w[i]!) / 2) * k
    g.beginPath(); g.moveTo(from[0], from[1]); g.quadraticCurveTo(a[0], a[1], mid[0], mid[1]); g.stroke()
    from = mid
  }
}

/** Her finished character, small. */
export function Ink({ ink, size }: { ink: InkStroke[]; size?: ZhSize }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const paint = () => {
    const c = ref.current!, n = c.width = c.height = c.clientWidth * Math.min(3, window.devicePixelRatio || 1)
    const g = c.getContext('2d')!; g.strokeStyle = g.fillStyle = getComputedStyle(c).color
    for (const s of ink) drawInk(g, s, n / 1024)
  }
  useLayoutEffect(paint, [ink, size]); useRepaint(paint)
  return <canvas ref={ref} class={`glyph ${size ?? ''}`} role="img" aria-label={t('write.own')} />
}
