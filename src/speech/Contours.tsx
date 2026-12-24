import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { t } from '../strings'
import { shapeOf, type Contour } from './pitch'
import '../styles/shadow.css'

const LEAST_SPAN = 5

type Who = 'model' | 'own'
const NAMED: Who[] = ['model', 'own']

/** Drawing units are screen pixels: the drawing follows the size the stylesheet gives it, the theme and the text size. */
function measure(svg: SVGSVGElement, w: number, h: number) {
  const css = getComputedStyle(svg), theme = (name: string) => parseFloat(css.getPropertyValue(name)) || 0
  const size = (sel: string) => parseFloat(getComputedStyle(svg.querySelector(sel)!).fontSize)
  const key = theme('--chart-key'), keyGap = theme('--chart-key-gap'), nameGap = theme('--chart-name-gap'), row = theme('--chart-row')
  const longest = Math.max(...[...svg.querySelectorAll<SVGTextElement>('.probe')].map((x) => x.getComputedTextLength()))
  /** `edge`: right end of the lines; `pad`: strip above and below them, for the words there. */
  return { w, h, key, keyGap, nameGap, edge: w - nameGap - key - keyGap - longest, pad: row * size('.end'), rowHeight: row * size('.probe') }
}

/**
 * Two pitch contours on one time axis. No syllable boundaries are drawn, because none are known; the sentence is
 * printed by the screen instead. Interruptions of the voice stay gaps.
 */
export function Contours({ model, own }: { model: Contour | null; own: Contour | null }) {
  const svg = useRef<SVGSVGElement>(null)
  const [m, setMeasured] = useState<ReturnType<typeof measure> | null>(null)
  useLayoutEffect(() => {
    const seen = new ResizeObserver(([e]) => setMeasured(measure(svg.current!, e!.contentRect.width, e!.contentRect.height)))
    seen.observe(svg.current!)
    return () => seen.disconnect()
  }, [])
  // On a small screen the chart may lie below the edge when a new recording arrives.
  useEffect(() => { if (own) svg.current!.scrollIntoView({ block: 'nearest' }) }, [own])

  const lines = ([['model', model], ['own', own]] as [Who, Contour | null][]).filter((x): x is [Who, Contour] => !!x[1])
  const st = lines.flatMap(([, c]) => c.parts.flat().map((p) => p.st))
  const high = Math.max(LEAST_SPAN, ...st), low = Math.min(-LEAST_SPAN, ...st)
  const X = (x: number) => x * m!.edge
  const Y = (v: number) => m!.pad + ((high - v) / (high - low)) * (m!.h - 2 * m!.pad)
  const path = (c: Contour) => c.parts.map((p) => 'M' + p.map((q) => `${X(q.x).toFixed(1)} ${Y(q.st).toFixed(1)}`).join('L')).join('')

  // Each line is named where it ends. If both end at the same height, the names move apart and keep their order.
  const names = !m ? [] : lines.map(([who, c]) => ({ who, y: Y(c.parts.at(-1)!.at(-1)!.st) })).sort((a, b) => a.y - b.y)
  if (names.length === 2) {
    const [a, b] = names as [typeof names[0], typeof names[0]], lack = m!.rowHeight - (b.y - a.y)
    if (lack > 0) { a.y -= lack / 2; b.y += lack / 2 }
  }
  const alt = [t('shadow.chart'), ...lines.map(([who, c]) => t('shadow.line', { who: t(`shadow.${who}`), shapes: c.parts.map((p) => t(`shadow.shape.${shapeOf(p)}`)).join(', ') }))].join('. ')
  return (
    <svg ref={svg} class="contours" viewBox={m ? `0 0 ${m.w} ${m.h}` : undefined} role="img" aria-label={alt}>
      {NAMED.map((who) => <text key={who} class="probe">{t(`shadow.${who}`)}</text>)}
      <text class="end" y={m ? m.pad / 2 : 0}>{t('shadow.high')}</text>
      <text class="end" y={m ? m.h - m.pad / 2 : 0}>{t('shadow.low')}</text>
      {m && (
        <>
          <path class="axis" d={`M0 ${Y(0)}H${m.edge}`} />
          {model && <path class="model" d={path(model)} />}
          {own && <path class="own" d={path(own)} />}
          {names.map(({ who, y }) => (
            <g key={who}>
              <path class={who} d={`M${m.edge + m.nameGap} ${y}h${m.key}`} />
              <text x={m.edge + m.nameGap + m.key + m.keyGap} y={y}>{t(`shadow.${who}`)}</text>
            </g>
          ))}
        </>
      )}
    </svg>
  )
}
