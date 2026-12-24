import { useLayoutEffect, useState } from 'preact/hooks'
import type { CharData } from '../core/types'
import { t } from '../strings'
import { Actions, Button, Help, Seg } from '../ui/kit'
import { settle } from '../ui/settle'
import type { Miss } from './match'
import { StrokePlayer } from './StrokePlayer'
import { Cell, WritePad } from './WritePad'

type Step = 'watch' | 'trace' | 'recall'

/** Watch, trace, then recall one character. Never graded. */
export function LearnChar({ data, onDone, doneLabel }: { data: CharData; onDone: () => void; doneLabel: string }) {
  const [step, setStep] = useState<Step>('watch')
  const [run, setRun] = useState(0)
  const [n, setN] = useState(1)
  const [miss, setMiss] = useState<Miss | null>(null)
  const [finished, setFinished] = useState(false)
  const [hint, setHint] = useState(0)
  useLayoutEffect(settle, [])
  const go = (s: Step) => { setStep(s); setMiss(null); setFinished(false); setHint(0); setN(1); setRun((r) => r + 1) }
  return (
    <div class="writer">
      <div class="cells"><Seg label={t('write.steps')} value={step} onChange={go} options={[['watch', t('write.watch')], ['trace', t('write.trace')], ['recall', t('write.recall')]]} /></div>
      {step === 'watch'
        ? <Cell label={t('write.watch')}><StrokePlayer key={run} data={data} onStroke={(i) => setN(i + 1)} /></Cell>
        : <WritePad key={run} data={data} mode={step} hintTick={hint} onMiss={setMiss} onDone={() => { setFinished(true); setMiss(null) }} />}
      <div class="padmsg" role="status">{step === 'watch' ? t('write.count', { i: n, n: data.strokes.length }) : miss ? t(`write.${miss}`) : step === 'trace' && !finished ? <Help k="help.write.trace" /> : null}</div>
      <Actions>
        {step === 'watch' && <><Button big icon="redo" onClick={() => go('watch')}>{t('write.again')}</Button><Button big kind="primary" onClick={() => go('trace')}>{t('write.trace')}</Button></>}
        {step !== 'watch' && !finished && <><Button big icon="play" onClick={() => go('watch')}>{t('write.watch')}</Button><Button big icon="hint" onClick={() => setHint(hint + 1)}>{t('write.hint')}</Button></>}
        {step === 'trace' && finished && <><Button big icon="redo" onClick={() => go('trace')}>{t('write.again')}</Button><Button big kind="primary" onClick={() => go('recall')}>{t('write.recall')}</Button></>}
        {step === 'recall' && finished && <><Button big icon="redo" onClick={() => go('recall')}>{t('write.again')}</Button><Button big kind="primary" onClick={onDone}>{doneLabel}</Button></>}
      </Actions>
    </div>
  )
}
