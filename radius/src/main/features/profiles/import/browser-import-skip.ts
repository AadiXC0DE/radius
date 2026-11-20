import { randomUUID } from 'node:crypto'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

export class BrowserImportSkipped extends Error {
  constructor() { super('Optional browser import was cancelled.') }
}

/** Skip cancels further interaction, not a write already executing. Check only
 * at safe boundaries; the wizard still owns and drains its private staging. */
export function createBrowserImportSkip(
  signal: AbortSignal | undefined,
  cancelNative: (ownerId: string) => Promise<boolean>,
) {
  const ownerId = signal ? randomUUID() : undefined
  let draining: Promise<boolean> | undefined
  let drainError: unknown
  let published: BrowserShellProfileRecord[] = []
  // Do not defer the native request: it must stop a synchronous AppKit modal
  // before this callback can return to the wizard's awaiting caller.
  const abort = () => {
    if (!ownerId || draining) return
    try {
      draining = cancelNative(ownerId).catch(error => { drainError = error; return false })
    } catch (error) { drainError = error; draining = Promise.resolve(false) }
  }
  signal?.addEventListener('abort', abort, { once: true })
  return {
    ownerId,
    requested: () => signal?.aborted === true,
    checkpoint() { if (signal?.aborted) throw new BrowserImportSkipped() },
    published: () => published,
    markPublished(profiles: BrowserShellProfileRecord[]) { published = profiles },
    async finish() {
      try {
        await draining
        if (drainError) throw drainError
      } finally { signal?.removeEventListener('abort', abort) }
    },
  }
}

export type BrowserImportSkip = ReturnType<typeof createBrowserImportSkip>
