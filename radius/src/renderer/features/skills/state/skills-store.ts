/**
 * Persistent in-memory store for the host renderer's skills registry.
 * Skills are user-level capability data shared across every newtab,
 * chat-input slash menu, and future settings UI, so this store lives
 * outside `tabExtrasStore` (per-tab) and `recentProjectsStore` (also
 * persisted, but lives in tabs/state/ for proximity to the consumer it
 * serves).
 *
 * Shape mirrors the other renderer stores via `createExternalStore`
 * (getSnapshot / subscribe / refresh) so React consumers can hook in
 * via `useSyncExternalStore`. The store is hydrated lazily on the
 * first subscriber and stays live by subscribing to
 * `window.browserShell.skills.onChanged()` — the main process emits
 * that event whenever skills-state.json or the skills directories
 * mutate, so the cache never goes stale without polling. The change
 * subscription is automatically torn down when the last consumer
 * unsubscribes (via `createExternalStore`'s `onActivate` lifecycle).
 */

import { createExternalStore } from '@renderer/shared/state/create-external-store'
import type { BrowserShellSkillConfig } from '@shared/skills/contracts'

export type SkillsLoadStatus = 'idle' | 'loading' | 'ready' | 'error'

export type SkillsStoreSnapshot = {
  status: SkillsLoadStatus
  skills: readonly BrowserShellSkillConfig[]
  error?: string
}

const EMPTY_SKILLS: readonly BrowserShellSkillConfig[] = []

const IDLE_SNAPSHOT: SkillsStoreSnapshot = {
  status: 'idle',
  skills: EMPTY_SKILLS,
}

type SkillsApi = NonNullable<typeof window extends { browserShell: infer T } ? T : never>['skills']

function getSkillsApi(): SkillsApi | null {
  if (typeof window === 'undefined') return null
  const api = window.browserShell?.skills
  return api ?? null
}

let inflight: Promise<void> | null = null
let hydrated = false

async function load(): Promise<void> {
  const api = getSkillsApi()
  if (!api?.load) {
    base.setState({ status: 'error', skills: EMPTY_SKILLS, error: 'window.browserShell.skills unavailable' })
    return
  }
  base.setState((prev) => ({ ...prev, status: 'loading' }))
  try {
    const response = await api.load()
    if (response.success) {
      base.setState({ status: 'ready', skills: response.skills ?? EMPTY_SKILLS })
    } else {
      base.setState({ status: 'error', skills: EMPTY_SKILLS, error: response.error })
    }
  } catch (error) {
    base.setState({
      status: 'error',
      skills: EMPTY_SKILLS,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

function refresh(): Promise<void> {
  if (inflight) return inflight
  inflight = load().finally(() => {
    inflight = null
  })
  return inflight
}

const base = createExternalStore<SkillsStoreSnapshot>({
  initial: IDLE_SNAPSHOT,
  onActivate: () => {
    // Hydrate exactly once across the app lifetime; later sub/unsub
    // cycles don't trigger a refetch unless `skills.onChanged` fires.
    if (!hydrated) {
      hydrated = true
      void refresh()
    }
    const api = getSkillsApi()
    return api?.onChanged?.(() => {
      void refresh()
    })
  },
})

export const skillsStore = {
  getSnapshot: base.getSnapshot,
  subscribe: base.subscribe,
  /**
   * Force a re-read from the main process. Awaited by callers that
   * need to see the result; fire-and-forget callers can ignore the
   * promise. Concurrent calls coalesce into a single inflight request.
   */
  refresh,
}
