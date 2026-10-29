/** Keep the visible start pose when submitting removes project controls or
 * clears a multi-line draft. A bottom-anchored frame otherwise jumps as it
 * shrinks, even while its transform is animating smoothly. */
export function startComposerMotion(input: HTMLElement | null): () => void {
  const frame = input?.closest<HTMLElement>('[data-chat-input-frame]')
  const surface = frame?.closest<HTMLElement>('.internal-chat-surface')
  if (!frame || !surface || document.visibilityState === 'hidden'
    || matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {}

  const style = getComputedStyle(frame)
  const durationToken = style.getPropertyValue('--internal-chat-start-motion-duration').trim()
  const duration = Number.parseFloat(durationToken) * (durationToken.endsWith('ms') ? 1 : 1000)
  if (!Number.isFinite(duration) || duration <= 0) return () => {}
  const easing = style.getPropertyValue('--internal-chat-start-motion-easing').trim()
  const initialTranslation = new DOMMatrix(style.transform).m42
  if (Math.abs(initialTranslation) < 0.01) return () => {}
  let restingTop = frame.getBoundingClientRect().top - initialTranslation
  const previousTransitionProperty = frame.style.transitionProperty
  const logo = surface.querySelector<HTMLElement>('.internal-chat-start-logo')
  const previousLogoTop = logo?.style.top ?? ''
  // The height publisher still updates transcript insets, but must not
  // re-center the exiting logo when the controls or draft disappear.
  if (logo) logo.style.top = getComputedStyle(logo).top
  // WAAPI owns transform while the existing bottom adjustment keeps its pace.
  frame.style.transitionProperty = 'bottom'
  const keyframes = (from: number) => [
    { transform: `translate3d(0, ${from}px, 0)` },
    { transform: 'translate3d(0, 0, 0)' },
  ]
  const animation = frame.animate(keyframes(initialTranslation), {
    duration, easing, fill: 'both',
  })
  animation.id = 'internal-chat-start-composer'
  const effect = animation.effect as KeyframeEffect
  const observer = new ResizeObserver(() => {
    const translation = new DOMMatrix(getComputedStyle(frame).transform).m42
    const nextRestingTop = frame.getBoundingClientRect().top - translation
    const delta = restingTop - nextRestingTop
    const progress = effect.getComputedTiming().progress ?? 0
    if (Math.abs(delta) > 0.01 && progress < 1) {
      // Rebase the start keyframe at the existing eased progress. This
      // absorbs the layout delta without restarting or extending the motion.
      effect.setKeyframes(keyframes((translation + delta) / (1 - progress)))
    }
    restingTop = nextRestingTop
  })
  observer.observe(frame)
  observer.observe(surface)
  void animation.finished.then(() => observer.disconnect(), () => observer.disconnect())
  return () => {
    observer.disconnect()
    animation.cancel()
    frame.style.transitionProperty = previousTransitionProperty
    if (logo) logo.style.top = previousLogoTop
  }
}
