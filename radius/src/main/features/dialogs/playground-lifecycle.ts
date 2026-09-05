// Some native bridges do not invoke their callback when explicitly hidden.
// Settle cancellation here as well, and remove the listener on every exit path.
export async function withPreviewCancellation<T>(
  signal: AbortSignal,
  hide: () => unknown,
  show: () => Promise<T>,
): Promise<T | { action: 'cancel' }> {
  if (signal.aborted) return { action: 'cancel' }
  let cancel = () => {}
  const cancelled = new Promise<{ action: 'cancel' }>((resolve) => {
    cancel = () => {
      try {
        hide()
      } catch {
        // A closing native window may have already torn down the overlay.
      } finally {
        resolve({ action: 'cancel' })
      }
    }
    signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    return await Promise.race([show(), cancelled])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
