/**
 * Shared `useSyncExternalStore`-compatible store factory. Replaces the
 * hand-rolled `Set<listener>` + `getSnapshot` + `emit` boilerplate that
 * the renderer's individual stores (`recentProjectsStore`,
 * `browserShellTabExtrasStore`, `skillsStore`, …) all duplicate.
 *
 * Each call site wraps the returned `ExternalStore<T>` and exposes its
 * own typed mutators that go through `setState`. The factory keeps the
 * cross-cutting bits in one place:
 *
 *   - listener management with the `useSyncExternalStore` contract
 *   - functional-updater support (`(prev) => next`)
 *   - identity-equal short-circuit (skip persist + emit when state ===)
 *   - optional `persist(state)` callback fired after every mutation
 *   - optional `onActivate` lifecycle that runs on the 0 → 1 listener
 *     transition and whose returned cleanup runs on 1 → 0; useful for
 *     subscribing to external change events (e.g. main-process IPC)
 *     only while the store has at least one consumer
 */

export interface ExternalStore<T> {
  /** `useSyncExternalStore`-compatible reader. Always returns the current state. */
  getSnapshot: () => T
  /** `useSyncExternalStore`-compatible subscriber. Returns an unsubscribe fn. */
  subscribe: (listener: () => void) => () => void
  /**
   * Replace state with `next` (or `updater(prev)`). Identity-equal
   * states are dropped on the floor: persist + emit only fire when the
   * state actually changed.
   */
  setState: (updater: T | ((prev: T) => T)) => void
}

export interface CreateExternalStoreOptions<T> {
  /** Initial state. Pass a function to defer the read until factory call. */
  initial: T | (() => T)
  /** Called after every mutation that produced a new state. Best-effort. */
  persist?: (state: T) => void
  /**
   * Called when the listener count goes 0 → 1. The returned cleanup
   * (if any) runs when the count goes 1 → 0. Use this for store
   * lifecycles that should follow the consumer's lifetime — e.g. wiring
   * a main-process change subscription only while at least one React
   * tree is mounted on the store.
   */
  onActivate?: () => void | (() => void)
}

function isLazyInitializer<T>(initial: T | (() => T)): initial is () => T {
  return typeof initial === 'function'
}

export function createExternalStore<T>({
  initial,
  persist,
  onActivate,
}: CreateExternalStoreOptions<T>): ExternalStore<T> {
  let state: T = isLazyInitializer(initial) ? initial() : initial
  const listeners = new Set<() => void>()
  let activateCleanup: (() => void) | void | null = null

  const setState = (updater: T | ((prev: T) => T)): void => {
    const next = typeof updater === 'function'
      ? (updater as (prev: T) => T)(state)
      : updater
    if (next === state) return
    state = next
    persist?.(state)
    for (const listener of listeners) listener()
  }

  const getSnapshot = (): T => state

  const subscribe = (listener: () => void): (() => void) => {
    const wasEmpty = listeners.size === 0
    listeners.add(listener)
    if (wasEmpty && onActivate) {
      activateCleanup = onActivate()
    }
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0 && typeof activateCleanup === 'function') {
        activateCleanup()
        activateCleanup = null
      }
    }
  }

  return { getSnapshot, subscribe, setState }
}
