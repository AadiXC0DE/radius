import { BROWSER_STATE_TIMEOUT_MS } from './browser-harness-constants.ts'

export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: NodeJS.Timeout | undefined
  const timeoutPromise = new Promise<T>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms.`)), timeoutMs)
  })

  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

/**
 * Timeout wrapper for native input dispatch (CDP Input.* events). When the
 * page's main thread is blocked the renderer does not acknowledge the event
 * within the budget, but the event is still queued and lands once the page
 * unblocks — production traces show agents re-clicking after such a timeout
 * and double-acting. Say so in the error instead of a bare "timed out".
 */
export async function withInputTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  try {
    return await withTimeout(promise, timeoutMs, label)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!message.includes('timed out after')) throw error
    throw new Error(
      `${label} timed out after ${timeoutMs}ms: the page did not acknowledge the input (its main thread is busy or frozen). ` +
      'The event may still be delivered when the page unblocks — re-observe (tab.ax.get()) before retrying; do not repeat the click blindly.',
    )
  }
}

export async function statePart<T>(label: string, promise: Promise<T>): Promise<T | { error: string }> {
  try {
    return await withTimeout(promise, BROWSER_STATE_TIMEOUT_MS, label)
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

export function urlMatchesPattern(url: string, pattern: string): boolean {
  if (pattern.startsWith('/') && pattern.endsWith('/') && pattern.length > 2) {
    try {
      return new RegExp(pattern.slice(1, -1)).test(url)
    } catch {
      return url.includes(pattern)
    }
  }
  return url.includes(pattern)
}

export async function sleep(delayMs: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, delayMs)))
}
