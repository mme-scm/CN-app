import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { t } from '../strings'
import { shapeOf, type Contour } from './pitch'
import '../styles/shadow.css'

/** Drawing units are screen pixels: the drawing follows the size the stylesheet gives it. */
const M = { top: 24, right: 84, bottom: 24, left: 4 }
const LABEL_GAP = 24
const LEAST_SPAN = 5

type Who = 'model' | 'own'

/**
 * Two pitch contours on one time axis. No syllable boundaries are drawn, because none are known; the sentence is
 * printed by the screen instead. Interruptions of the voice stay gaps.
 */
export function Contours({ model, own }: { model: Contour | null; own: Contour | null }) {
  const svg = useRef<SVGSVGElement>(null)
  const [[w, h], setSize] = useState([0, 0])
  useLayoutEffect(() => {
    const seen = new ResizeObserver(([e]) => setSize([e!.contentRect.width, e!.contentRect.height]))
    seen.observe(svg.current!)
    return () => seen.disconnect()
  }, [])
  // On a small screen the chart may lie below the edge when a new recording arrives.
  useEffect(() => { if (own) svg.current!.scrollIntoView({ block: 'nearest' }) }, [own])

  const lines = ([['model', model], ['own', own]] as [Who, Contour | null][]).filter((x): x is [Who, Contour] => !!x[1])
  const st = lines.flatMap(([, c]) => c.parts.flat().map((p) => p.st))
  const high = Math.max(LEAST_SPAN, ...st), low = Math.min(-LEAST_SPAN, ...st)
  const X = (x: number) => M.left + x * (w - M.left - M.right)
  const Y = (v: number) => M.top + ((high - v) / (high - low)) * (h - M.top - M.bottom)
  const path = (c: Contour) => c.parts.map((p) => 'M' + p.map((q) => `${X(q.x).toFixed(1)} ${Y(q.st).toFixed(1)}`).join('L')).join('')

  // Each line is named where it ends. If both end at the same height, the names move apart and keep their order.
  const names = lines.map(([who, c]) => ({ who, y: Y(c.parts.at(-1)!.at(-1)!.st) })).sort((a, b) => a.y - b.y)
  if (names.length === 2) {
    const [a, b] = names as [typeof names[0], typeof names[0]], lack = LABEL_GAP - (b.y - a.y)
    if (lack > 0) { a.y -= lack / 2; b.y += lack / 2 }
  }
  const x0 = w - M.right + 12
  const alt = [t('shadow.chart'), ...lines.map(([who, c]) => t('shadow.line', { who: t(`shadow.${who}`), shapes: c.parts.map((p) => t(`shadow.shape.${shapeOf(p)}`)).join(', ') }))].join('. ')
  return (
    <svg ref={svg} class="contours" viewBox={w ? `0 0 ${w} ${h}` : undefined} role="img" aria-label={alt}>
      {w > 0 && (
        <>
          <path class="axis" d={`M${M.left} ${Y(0)}H${w - M.right}`} />
          <text class="end" x={M.left} y={M.top / 2}>{t('shadow.high')}</text>
          <text class="end" x={M.left} y={h - M.bottom / 2}>{t('shadow.low')}</text>
          {model && <path class="model" d={path(model)} />}
          {own && <path class="own" d={path(own)} />}
          {names.map(({ who, y }) => (
            <g key={who}>
              <path class={who} d={`M${x0} ${y}h20`} />
              <text x={x0 + 28} y={y}>{t(`shadow.${who}`)}</text>
            </g>
          ))}
        </>
      )}
    </svg>
  )
}
