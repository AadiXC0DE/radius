/** Skip optional setup, never the account requirement. Session epochs prevent
 * a late auth/import result from completing a closed or replayed NUX. */
export function createNuxSkipController(deps: {
  authBusy: () => boolean
  getSession: () => Promise<{ authenticated: boolean; authDisabled?: boolean; expiresAt: number | null }>
  showAuth: () => void
  settleOptionalSetup: () => Promise<void>
  complete: () => Promise<void>
  showError: () => void
}) {
  let generation = 0
  let requested = false
  let pending: Promise<void> | null = null
  const confirmSession = (session: { authenticated: boolean; authDisabled?: boolean; expiresAt: number | null }) => {
    if (session.authDisabled) return true
    if (!session.authenticated) { deps.showAuth(); return false }
    // A transient refresh failure intentionally retains stored credentials and
    // reports authenticated. That is not confirmation that auth can be skipped.
    if (session.expiresAt === null || !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) {
      throw new Error('Account session freshness could not be confirmed')
    }
    return true
  }
  const request = (): Promise<void> => {
    requested = true
    if (pending) return pending
    if (deps.authBusy()) return Promise.resolve()
    const epoch = generation
    const current = () => generation === epoch
    const work = (async () => {
      try {
        const session = await deps.getSession()
        if (!current()) return
        if (!confirmSession(session)) return
        await deps.settleOptionalSetup()
        if (!current()) return
        // Optional work can outlive an account session. Revalidate before the
        // ordinary browser handoff rather than granting access from a stale read.
        const latest = await deps.getSession()
        if (!current()) return
        if (!confirmSession(latest)) return
        await deps.complete()
      } catch {
        if (current()) deps.showError()
      }
    })()
    pending = work
    void work.finally(() => { if (pending === work) pending = null })
    return work
  }
  return {
    request,
    requested: () => requested,
    reset() { generation++; requested = false; pending = null },
  }
}
