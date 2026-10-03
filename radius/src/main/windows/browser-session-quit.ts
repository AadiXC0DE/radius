/** Drain existing renderer-to-native persistence before quit destroys windows.
 * The supplied flush owns its acknowledgement timeout; no session is recreated
 * here, and one failed window must not prevent the others from being flushed.
 */
export async function flushBrowserSessionsBeforeQuit<T>(
  windows: readonly T[],
  ports: {
    eligible: (window: T) => boolean
    flush: (window: T) => Promise<boolean>
    failed: (window: T, error?: unknown) => void
  },
): Promise<void> {
  await Promise.all(windows.filter(ports.eligible).map(async (window) => {
    try {
      if (!await ports.flush(window)) ports.failed(window)
    } catch (error) {
      ports.failed(window, error)
    }
  }))
}
