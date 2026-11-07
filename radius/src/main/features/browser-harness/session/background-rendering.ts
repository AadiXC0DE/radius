import type { WebContents } from 'electron'

type RenderingWebContents = WebContents & {
  _acquireBackgroundRendering?: () => number
  _releaseBackgroundRendering?: (lease: number) => boolean
}
const leases = new WeakMap<WebContents, { users: number; restore: () => void }>()

export function hasOtherBackgroundRenderingUsers(wc: WebContents): boolean {
  return (leases.get(wc)?.users ?? 0) > 1
}

/** Shared by controllers of one page; the last release restores its original policy. */
export function acquireBackgroundRendering(wc: WebContents): () => void {
  let entry = leases.get(wc)
  if (!entry) {
    const native = wc as RenderingWebContents
    const wasThrottled = wc.getBackgroundThrottling?.() ?? true
    let token: number | undefined
    try {
      token = native._acquireBackgroundRendering?.()
      // Hidden capture supplies frames without forcing lifecycle visibility.
      if (token === undefined) wc.setBackgroundThrottling(false)
    } catch (error) {
      if (!wc.isDestroyed()) {
        if (token !== undefined) native._releaseBackgroundRendering?.(token)
        if (token === undefined) wc.setBackgroundThrottling(wasThrottled)
      }
      throw error
    }
    entry = { users: 0, restore: () => {
      if (wc.isDestroyed()) return
      if (token !== undefined) native._releaseBackgroundRendering?.(token)
      else wc.setBackgroundThrottling(wasThrottled)
    } }
    leases.set(wc, entry)
  }
  entry.users++
  let released = false
  return () => {
    if (released) return
    released = true
    if (--entry.users !== 0) return
    leases.delete(wc)
    entry.restore()
  }
}
