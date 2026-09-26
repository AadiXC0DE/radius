/**
 * `setInterval` replacement whose ticks originate in a dedicated Worker.
 *
 * Chromium throttles main-thread timers in hidden or occluded pages (1 Hz
 * alignment, CPU-budget deferral, and one wake-up per minute once intensive
 * throttling engages). The chat renderer keeps a live turn's browser-control
 * lease alive with a 2 s resume poll; when the user hides or covers the Radius
 * window that poll can pause for tens of seconds and the main process marks the
 * chat disconnected. Worker timers are not subject to page timer throttling, so
 * the tick is produced there and the callback runs on the next message event,
 * which is delivered promptly regardless of throttling.
 *
 * Falls back to `setInterval` when Workers are unavailable.
 */
export function setUnthrottledInterval(callback: () => void, intervalMs: number): () => void {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    const timer = setInterval(callback, intervalMs)
    return () => clearInterval(timer)
  }
  let url: string | null = null
  let worker: Worker | null = null
  try {
    const source = `let timer = setInterval(() => postMessage(0), ${Math.max(1, Math.floor(intervalMs))});`
      + `onmessage = () => { clearInterval(timer); close(); };`
    url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    worker = new Worker(url)
  } catch {
    if (url) URL.revokeObjectURL(url)
    const timer = setInterval(callback, intervalMs)
    return () => clearInterval(timer)
  }
  const activeWorker = worker
  const activeUrl = url
  let stopped = false
  activeWorker.onmessage = () => {
    if (!stopped) callback()
  }
  activeWorker.onerror = () => {
    // A worker failure must not silently stop the poll: fall back to a timer.
    if (stopped) return
    stopped = true
    activeWorker.terminate()
    if (activeUrl) URL.revokeObjectURL(activeUrl)
    const timer = setInterval(callback, intervalMs)
    stop = () => clearInterval(timer)
  }
  let stop = () => {
    if (stopped) return
    stopped = true
    try {
      activeWorker.postMessage('stop')
    } catch {
      // Worker already gone.
    }
    activeWorker.terminate()
    if (activeUrl) URL.revokeObjectURL(activeUrl)
  }
  return () => stop()
}
