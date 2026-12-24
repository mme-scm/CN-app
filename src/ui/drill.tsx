import type { ComponentChildren } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import type { Tone } from '../core/phonetics'
import { go, Timer } from '../core/store'
import type { Activity } from '../core/types'
import { t } from '../strings'
import '../styles/drills.css'
import { Actions, FullScreen, Text } from './kit'
import { settle } from './settle'

/* What the drills (tones, Zhuyin, dictation, look-alikes) have in common. */

/** Back to where the drill was opened from. */
export const leave = () => { settle(); if (history.length > 1) history.back(); else go('practice') }
const AUTO_NEXT_MS = 900

/** One question: what is asked, how it is answered, and the action row, each in a fixed place. */
export function Drill({ title, i, n, top, stage, answers, hold, onClose = leave, children }: {
  title: string; i: number; n: number; stage: ComponentChildren; answers?: ComponentChildren; children: ComponentChildren
  /** start at the top: what is there keeps its place when more appears, and stays clear of the on-screen keyboard */ top?: boolean
  /** any tap on the stage: she is looking at something, so do not go on by itself */ hold: () => void
  onClose?: () => void
}) {
  return (
    <FullScreen title={title} onClose={onClose} right={<Text num muted>{t('drill.count', { i, n })}</Text>}>
      <div class="drill"><div class={top ? 'stage top' : 'stage'} onClickCapture={hold}>{stage}</div><div>{answers}</div><Actions>{children}</Actions></div>
    </FullScreen>
  )
}
/** Log the active time while `on`. `idleMs`: how long she may go without touching the screen; the usual minute if not given. */
export function useTimer(act: Activity, on: boolean, idleMs?: number) {
  useEffect(() => {
    if (!on) return
    const timer = new Timer(act, idleMs)
    window.addEventListener('keydown', timer.touch, true)
    return () => { window.removeEventListener('keydown', timer.touch, true); timer.stop() }
  }, [on])
}
/** Keyboard control, except while typing in a field. The handler returns true when it used the key. */
export function useKeys(handler: (e: KeyboardEvent) => boolean | void) {
  const f = useRef(handler)
  f.current = handler
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      // Enter and Space on a focused control outside the question belong to that control.
      const at = e.target as Element, own = at instanceof HTMLInputElement || ((e.key === 'Enter' || e.key === ' ') && !!at.closest?.('.topbar button, .page button, a'))
      if (!own && !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && f.current(e)) e.preventDefault()
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [])
}
/** Going on to the next question: by itself after a right answer, unless she does something with it first. */
export function useAdvance(next: () => void) {
  const f = useRef(next), run = useRef(0)
  f.current = next
  const cancel = () => { run.current++ }
  useEffect(() => cancel, [])
  /** `sound`: a clip now playing, which is heard to its end first. */
  const soon = (sound?: Promise<unknown>) => {
    const mine = ++run.current
    void Promise.all([new Promise((done) => setTimeout(done, AUTO_NEXT_MS)), sound]).then(() => { if (mine === run.current) f.current() })
  }
  return { soon, cancel, now: () => { cancel(); f.current() } }
}

/** Contours of the tones: level, rising, dipping, falling; a dot for the neutral tone. */
const CONTOUR: Record<Tone, string> = { 1: 'M4 6h16', 2: 'M6 10.5L18 1.5', 3: 'M5 3l7 6.5L19 3', 4: 'M6 1.5l12 9', 5: 'M12 6h.01' }
export const ToneMark = ({ k }: { k: Tone }) => <svg class={k === 5 ? 'tonemark dot' : 'tonemark'} viewBox="0 0 24 12" aria-hidden="true"><path d={CONTOUR[k]} /></svg>
