export const PRODUCT_ANALYTICS_ACTIVE_INTERVAL_MS = 15 * 60 * 1000
export const PRODUCT_ANALYTICS_ACTIVE_IDLE_LIMIT_SECONDS = 5 * 60

type ProductAnalyticsActivityRuntime = {
  capture: () => Promise<boolean>
  getSystemIdleTimeSeconds: () => number
  hasFocusedWindow: () => boolean
  now: () => number
}

export function createProductAnalyticsActivityTracker(runtime: ProductAnalyticsActivityRuntime) {
  let captureInFlight = false
  let lastCapturedAt = Number.NEGATIVE_INFINITY

  return async function captureActiveInterval(): Promise<boolean> {
    const now = runtime.now()
    if (
      captureInFlight ||
      now - lastCapturedAt < PRODUCT_ANALYTICS_ACTIVE_INTERVAL_MS ||
      !runtime.hasFocusedWindow() ||
      runtime.getSystemIdleTimeSeconds() > PRODUCT_ANALYTICS_ACTIVE_IDLE_LIMIT_SECONDS
    ) {
      return false
    }

    captureInFlight = true
    try {
      const captured = await runtime.capture()
      if (captured) lastCapturedAt = now
      return captured
    } finally {
      captureInFlight = false
    }
  }
}
