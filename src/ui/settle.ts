/** Length of the pause, longer than the gap between the taps of a double tap. */
const SETTLE_MS = 300
let until = 0
/**
 * Call when a tap puts something new under the finger: clicks are ignored for a moment, so that the second tap of a
 * double tap does not answer the next card or press a button that has just appeared. Writing is not affected.
 */
export const settle = () => { until = performance.now() + SETTLE_MS }
if (typeof document !== 'undefined') document.addEventListener('click', (e) => { if (performance.now() < until) { e.stopPropagation(); e.preventDefault() } }, true)
