import { useEffect, useState } from 'preact/hooks'
import { strokesOf } from '../core/store'
import { t } from '../strings'
import { Actions, Button, Glyph } from '../ui/kit'
import type { Miss } from './match'
import { StrokePlayer } from './StrokePlayer'
import { Cell, Ink, WritePad, type InkStroke, type WriteResult } from './WritePad'

export interface WordResult { misses: number; hint: boolean; reveal: boolean; /** she asked for a hint */ asked: boolean; inks: Record<number, InkStroke[]> }

/** A word written from recall, one character after the other. Characters without stroke data are shown and skipped. */
export function WordWriter({ word, onDone }: { word: string; onDone: (r: WordResult) => void }) {
  const chars = [...word]
  const [at, setAt] = useState(() => chars.findIndex((c) => strokesOf(c)))
  const [sum, setSum] = useState<WordResult>({ misses: 0, hint: false, reveal: false, asked: false, inks: {} })
  const [miss, setMiss] = useState<Miss | null>(null)
  const [hint, setHint] = useState(0)
  const [reveal, setReveal] = useState(false)
  const [show, setShow] = useState(false)
  useEffect(() => { if (at < 0) onDone(sum) }, [])
  const data = at >= 0 ? strokesOf(chars[at]!) : null
  if (!data) return null

  const done = (r: WriteResult) => {
    const total = { misses: sum.misses + r.misses, hint: sum.hint || r.hint, reveal: sum.reveal || r.reveal, asked: sum.asked, inks: { ...sum.inks, [at]: r.ink } }
    setSum(total); setMiss(null)
    const next = chars.findIndex((c, i) => i > at && strokesOf(c))
    setTimeout(() => { if (next < 0) onDone(total); else { setAt(next); setHint(0); setReveal(false); setShow(false) } }, 420)
  }
  return (
    <div class="writer">
      <div class="cells" role="img" aria-label={t('write.count', { i: at + 1, n: chars.length })}>
        {chars.length > 1 && chars.map((c, i) => <span key={i} class={`cell ${i === at ? 'now' : ''}`}>{sum.inks[i] ? <Ink ink={sum.inks[i]!} size="s" /> : !strokesOf(c) ? <Glyph ch={c} size="s" /> : null}</span>)}
      </div>
      {show
        ? <Cell label={t('write.watch')}><StrokePlayer data={data} onEnd={() => setTimeout(() => setShow(false), 500)} /></Cell>
        : <WritePad key={`${at}${reveal}`} data={data} mode="recall" reveal={reveal} hintTick={hint} onMiss={setMiss} onDone={done} />}
      <p class="padmsg" role="status">{miss && t(`write.${miss}`)}</p>
      <Actions>
        <Button big icon="hint" disabled={reveal} onClick={() => { setSum({ ...sum, asked: true }); setHint(hint + 1) }}>{t('write.hint')}</Button>
        <Button big icon="eye" onClick={() => { if (show) return setShow(false); setSum({ ...sum, reveal: true }); setReveal(true); setShow(true); setMiss(null) }}>{show ? t('write.trace') : reveal ? t('write.again') : t('write.reveal')}</Button>
      </Actions>
    </div>
  )
}
