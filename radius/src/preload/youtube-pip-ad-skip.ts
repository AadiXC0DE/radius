const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com'])
const SKIP_BUTTON_SELECTOR = '.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern'

/** Only offer the site's existing, enabled skip action for the actual PiP video.
 * No ad detection outside YouTube, seeking past ads, or automatic clicking. */
export function installYouTubePipAdSkip(
  view: Window,
  activateElement?: (element: HTMLElement) => boolean,
): () => void {
  // Older forks cannot forward a trusted native click. Do not offer a button
  // which only sends HTMLElement.click(): YouTube rejects untrusted clicks.
  if (!activateElement) return () => {}
  const activate = activateElement
  if (view.top !== view || view.location.protocol !== 'https:'
    || !YOUTUBE_HOSTS.has(view.location.hostname)) return () => {}
  const doc = view.document
  const mediaSession = view.navigator.mediaSession
  if (!mediaSession?.setActionHandler) return () => {}
  const win = view as Window & typeof globalThis
  let registered = false
  let unsupported = false
  let disposed = false
  let suspended = false
  let observing = false
  let pendingButton: HTMLElement | null = null
  let retryTimer: number | undefined

  function availableButton(): HTMLElement | null {
    const video = doc.pictureInPictureElement
    if (!video || video.tagName !== 'VIDEO') return null
    const player = video.closest('.html5-video-player.ad-showing')
    if (!player) return null
    for (const button of player.querySelectorAll<HTMLElement>(SKIP_BUTTON_SELECTOR)) {
      if (!button.isConnected || button.matches(':disabled, [disabled], [aria-disabled="true"]')
        || button.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]')) continue
      const rect = button.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) continue
      // Pointer hit-testing is inherited but can be re-enabled by a child.
      // YouTube's overlay disables hits while its skip button enables them.
      if (view.getComputedStyle(button).pointerEvents === 'none') continue
      let visible = true
      for (let node: Element | null = button; node; node = node.parentElement) {
        const style = view.getComputedStyle(node)
        if (style.display === 'none' || style.visibility === 'hidden'
          || style.visibility === 'collapse' || style.opacity === '0') {
          visible = false
          break
        }
      }
      if (visible) return button
    }
    return null
  }

  function setAvailable(available: boolean): void {
    if (unsupported || registered === available) return
    try {
      mediaSession.setActionHandler('skipad' as MediaSessionAction, available ? skip : null)
      registered = available
    } catch {
      // Older runtimes may not expose skipad. Leave playback actions untouched.
      unsupported = true
      registered = false
    }
  }

  function sync(): void {
    if (disposed || suspended || unsupported) return
    const inPip = Boolean(doc.pictureInPictureElement)
    if (inPip && !observing) {
      observer.observe(doc, {
        childList: true, subtree: true, attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'inert', 'disabled', 'aria-disabled', 'aria-hidden'],
      })
      observing = true
    } else if (!inPip && observing) {
      observer.disconnect()
      observing = false
    }
    const button = availableButton()
    if (button !== pendingButton) pendingButton = null
    setAvailable(Boolean(button && button !== pendingButton))
  }

  function skip(): void {
    // Revalidate at dispatch: ads can end or change after the button was shown.
    if (!registered || disposed) return
    const button = availableButton()
    setAvailable(false)
    if (!button || button === pendingButton) return
    pendingButton = button
    // A slow page response must not turn double clicks into multiple actions.
    // This timer only restores eligibility; it never clicks or seeks.
    view.clearTimeout(retryTimer)
    retryTimer = view.setTimeout(() => {
      retryTimer = undefined
      pendingButton = null
      sync()
    }, 1000)
    activate(button)
  }

  function suspend(): void {
    suspended = true
    observer.disconnect()
    observing = false
    view.clearTimeout(retryTimer)
    retryTimer = undefined
    pendingButton = null
    setAvailable(false)
  }

  function resume(): void {
    suspended = false
    sync()
  }

  const observer = new win.MutationObserver(sync)
  doc.addEventListener('enterpictureinpicture', sync, true)
  doc.addEventListener('leavepictureinpicture', sync, true)
  doc.addEventListener('yt-navigate-finish', sync)
  // CSS opacity transitions do not emit attribute mutations on completion.
  doc.addEventListener('transitionend', sync, true)
  view.addEventListener('resize', sync)
  view.addEventListener('pagehide', suspend)
  view.addEventListener('pageshow', resume)
  sync()
  return () => {
    if (disposed) return
    disposed = true
    suspend()
    doc.removeEventListener('enterpictureinpicture', sync, true)
    doc.removeEventListener('leavepictureinpicture', sync, true)
    doc.removeEventListener('yt-navigate-finish', sync)
    doc.removeEventListener('transitionend', sync, true)
    view.removeEventListener('resize', sync)
    view.removeEventListener('pagehide', suspend)
    view.removeEventListener('pageshow', resume)
  }
}
