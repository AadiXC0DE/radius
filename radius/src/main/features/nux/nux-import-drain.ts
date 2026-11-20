/** Optional Skip owns a cancellation signal, not import publication ownership.
 * A run settles only after its executor and cleanup have finished. */
export function createNuxImportDrain() {
  let active: { controller: AbortController; settled: Promise<void> } | null = null
  let requested: Promise<void> | null = null
  const cancel = () => {
    const run = active
    if (!run) return
    if (!requested) {
      const pending = run.settled.then(() => { if (requested === pending) requested = null })
      void pending.catch(() => {})
      requested = pending
    }
    // Native modal waits can block an async auth continuation. Abort directly
    // from the input callback; authentication still gates the later handoff.
    run.controller.abort()
  }
  return {
    begin() {
      if (active) throw new Error('An optional import is already draining')
      const controller = new AbortController()
      let resolve!: () => void
      let reject!: (error: unknown) => void
      const settled = new Promise<void>((yes, no) => { resolve = yes; reject = no })
      // A run can fail without a Skip listener. Preserve that rejection for an
      // existing waiter without creating an unhandled background rejection.
      void settled.catch(() => {})
      const run = { controller, settled }
      active = run
      requested = null
      let finished = false
      let failed = false
      let failure: unknown
      return {
        signal: controller.signal,
        fail(error: unknown) { failed = true; failure = error },
        finish() {
          if (finished) return
          finished = true
          if (active === run) active = null
          if (failed) reject(failure)
          else resolve()
        },
      }
    },
    cancel,
    skip(): Promise<void> { cancel(); return requested ?? Promise.resolve() },
  }
}
