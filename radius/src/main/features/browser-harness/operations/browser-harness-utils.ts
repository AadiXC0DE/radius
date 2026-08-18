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
