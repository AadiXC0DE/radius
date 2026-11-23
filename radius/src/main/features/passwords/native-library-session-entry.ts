/** Main-process window entry only. Authentication and credentials stay native. */
export interface NativeLibrarySessionEntryApi {
  getCredentialLibraryState?: () => unknown
  showCredentialLibrary?: () => boolean
}

export interface NativeLibrarySessionEntryResult {
  handled: boolean
  opened: boolean
  reason?: 'invalid-state' | 'invalid-session' | 'native-window-unavailable' | 'native-open-failed' | 'native-exception'
}

function isDictionary(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A missing session preserves the legacy Profile library. Once a session is
 * present (even malformed), no failure may fall back to that different store.
 * The engine owns its build mode and signing gate; JS never supplies authorization or
 * probes stores. An opened locked window does NOT mean an unlocked library.
 */
export function openNativeLibrarySessionEntry(engine: NativeLibrarySessionEntryApi): NativeLibrarySessionEntryResult {
  try {
    const getState = engine.getCredentialLibraryState
    if (getState === undefined) return { handled: false, opened: false }
    if (typeof getState !== 'function') return { handled: true, opened: false, reason: 'invalid-state' }
    const state = getState.call(engine)
    if (!isDictionary(state)) return { handled: true, opened: false, reason: 'invalid-state' }
    if (!('session' in state)) return { handled: false, opened: false }

    const session = state.session
    const nativeMode = ['testing-only', 'private-vault-review', 'private-vault-acceptance'].includes(state.mode as string)
    if (!nativeMode || state.productionReady !== false || !isDictionary(session)
      || typeof session.state !== 'string'
      || !['locked', 'authenticating', 'unlocked', 'ended', 'unavailable'].includes(session.state)) {
      return { handled: true, opened: false, reason: 'invalid-session' }
    }

    const show = engine.showCredentialLibrary
    if (typeof show !== 'function') return { handled: true, opened: false, reason: 'native-window-unavailable' }
    if (show.call(engine) !== true) return { handled: true, opened: false, reason: 'native-open-failed' }
    return { handled: true, opened: true }
  } catch {
    // Never expose native diagnostics or treat an unknown engine state as legacy.
    return { handled: true, opened: false, reason: 'native-exception' }
  }
}
