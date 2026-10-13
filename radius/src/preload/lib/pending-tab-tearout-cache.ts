export interface PendingTabTearOutCache {
  hasPending: () => boolean
  markAvailable: () => void
  markConsumed: () => void
}

/**
 * Keep the renderer-facing tear-out availability check synchronous without
 * making every React render perform synchronous IPC. Main already publishes
 * every post-bootstrap transition through TEAROUT_PENDING_AVAILABLE_EVENT;
 * acknowledged adoption (not merely reading the payload) is the false edge.
 */
export function createPendingTabTearOutCache(
  readInitialValue: () => boolean,
): PendingTabTearOutCache {
  let cachedValue: boolean | null = null
  return {
    hasPending: () => {
      if (cachedValue === null) cachedValue = Boolean(readInitialValue())
      return cachedValue
    },
    markAvailable: () => {
      cachedValue = true
    },
    markConsumed: () => {
      cachedValue = false
    },
  }
}
