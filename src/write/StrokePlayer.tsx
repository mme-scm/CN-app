import { useEffect, useId, useRef } from 'preact/hooks'
import type { CharData } from '../core/types'
import { pathLength, type Pt } from './match'

/** Extend the centre line a little so that the sweep covers the rounded ends of the outline. */
function sweep(m: Pt[]): string {
  const ext = (a: Pt, b: Pt): Pt => { const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; return [a[0] + ((a[0] - b[0]) / d) * 60, a[1] + ((a[1] - b[1]) / d) * 60] }
  const p = m.length > 1 ? [ext(m[0]!, m[1]!), ...m.slice(1, -1), ext(m[m.length - 1]!, m[m.length - 2]!)] : [...m, ...m]
  return 'M' + p.map((q) => q.map((v) => Math.round(v)).join(' ')).join('L')
}

/**
 * Animated strokes: each outline is revealed by a wide line running along its centre. Driven by the clock instead of CSS,
 * because the motion is the content here and must also run when "Reduce motion" is on.
 * `playing` false shows the finished character; `only` animates a single stroke (the hint).
 */
export function StrokePlayer({ data, only, loop, playing = true, speed = 1, onStroke, onEnd, class: cls }: { data: CharData; only?: number; loop?: boolean; playing?: boolean; speed?: number; onStroke?: (i: number) => void; onEnd?: () => void; class?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9-]/g, '')
  const g = useRef<SVGGElement>(null)
  const cb = useRef({ onStroke, onEnd }); cb.current = { onStroke, onEnd }
  useEffect(() => {
    const lines = [...g.current!.querySelectorAll<SVGPathElement>('[data-i]')]
    const order = only === undefined ? data.strokes.map((_, i) => i) : [only]
    const dur = order.map((i) => (220 + pathLength(data.medians[i]!) * 0.85) / speed), gap = 260 / speed
    const total = dur.reduce((a, b) => a + b + gap, 0)
    const set = (i: number, f: number) => { const l = lines.find((x) => x.dataset.i === String(i))!; l.setAttribute('stroke-dashoffset', String(1 - f)); l.setAttribute('visibility', f > 0 ? 'visible' : 'hidden') }
    if (!playing) { order.forEach((i) => set(i, 1)); return }
    order.forEach((i) => set(i, 0))
    let raf = 0, t0 = performance.now(), last = -1
    const tick = (now: number) => {
      let t = now - t0
      if (t >= total) {
        if (loop) { if (t < total + 700) { raf = requestAnimationFrame(tick); return } t0 = now; t = 0; last = -1 } else { order.forEach((i) => set(i, 1)); cb.current.onEnd?.(); return }
      }
      order.forEach((i, n) => { if (t >= 0 && n !== last && t < dur[n]!) { if (n > last) { last = n; cb.current.onStroke?.(i) } } set(i, Math.max(0, Math.min(1, t / dur[n]!))); t -= dur[n]! + gap })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [data, only, loop, playing, speed])
  return (
    <svg class={`player ${cls ?? ''}`} viewBox="0 0 1024 1024" aria-hidden="true">
      <defs>{data.strokes.map((p, i) => <clipPath key={i} id={`${id}-${i}`}><path d={p} /></clipPath>)}</defs>
      <g ref={g} transform="scale(1,-1) translate(0,-900)">
        {data.strokes.map((_, i) => (only === undefined || only === i) && <path key={i} data-i={i} d={sweep(data.medians[i]!)} clip-path={`url(#${id}-${i})`} stroke-width="230" stroke-linejoin="round" pathLength={1} stroke-dasharray="1 2" stroke-dashoffset="1" visibility="hidden" />)}
      </g>
    </svg>
  )
}
