import type { AppearanceSnapshot } from '@shared/appearance/contracts'
import { rendererProfilesStore } from '@renderer/features/profiles/state/renderer-profiles-store'
import { commitAppearanceToRegisteredInternalPages } from './internal-page-appearance-registry'
import {
  rendererAppearanceStore,
  resolveAppearanceSnapshotForMode,
} from './renderer-appearance-store'

interface AppearanceSnapshotSource {
  getSnapshot: () => AppearanceSnapshot
  subscribe: (listener: () => void) => () => void
}

interface ProfileSnapshotSource {
  getSnapshot: () => {
    currentProfile: { offTheRecord?: boolean } | null
  }
  subscribe: (listener: () => void) => () => void
}

export type RendererAppearanceCommit = (
  snapshot: AppearanceSnapshot,
  switching: boolean,
) => void

function snapshotsEqual(left: AppearanceSnapshot, right: AppearanceSnapshot): boolean {
  return left.preference === right.preference
    && left.resolvedTheme === right.resolvedTheme
    && left.revision === right.revision
}

export function applyRendererDocumentAppearance(
  snapshot: AppearanceSnapshot,
  switching: boolean,
): void {
  const root = document.documentElement
  if (switching) root.setAttribute('data-theme-switching', 'true')
  root.classList.toggle('dark', snapshot.resolvedTheme === 'dark')
  root.setAttribute('data-theme', snapshot.resolvedTheme)
  root.setAttribute('data-theme-preference', snapshot.preference)
  root.setAttribute('data-appearance-revision', String(snapshot.revision))
  if (!switching) return
  const revision = snapshot.revision
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (root.getAttribute('data-appearance-revision') === String(revision)) {
        root.removeAttribute('data-theme-switching')
      }
    })
  })
}

/**
 * Window-lifetime appearance owner for host renderer documents and detached
 * internal pages. React hooks consume the same stores but do not own these
 * side effects or their subscription lifetime.
 */
export class RendererAppearanceApplicationService {
  private started = false
  private appliedSnapshot: AppearanceSnapshot | null = null
  private unsubscribers: Array<() => void> = []

  constructor(
    private readonly appearance: AppearanceSnapshotSource = rendererAppearanceStore,
    private readonly profiles: ProfileSnapshotSource = rendererProfilesStore,
    private readonly commit: RendererAppearanceCommit = (snapshot, switching) => {
      applyRendererDocumentAppearance(snapshot, switching)
      commitAppearanceToRegisteredInternalPages(snapshot)
    },
  ) {}

  readonly getSnapshot = (): AppearanceSnapshot => {
    return this.resolveSnapshot()
  }

  start(): boolean {
    if (this.started) return false
    this.started = true
    this.unsubscribers = [
      this.appearance.subscribe(this.reconcile),
      this.profiles.subscribe(this.reconcile),
    ]
    this.reconcile()
    return true
  }

  dispose(): boolean {
    if (!this.started) return false
    this.started = false
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe()
    return true
  }

  private readonly reconcile = (): void => {
    const next = this.resolveSnapshot()
    const current = this.appliedSnapshot
    if (current && snapshotsEqual(current, next)) return
    const switching = current !== null && current.resolvedTheme !== next.resolvedTheme
    this.appliedSnapshot = next
    this.commit(next, switching)
  }

  private resolveSnapshot(): AppearanceSnapshot {
    const mode = this.profiles.getSnapshot().currentProfile?.offTheRecord === true
      ? 'private'
      : 'standard'
    return resolveAppearanceSnapshotForMode(this.appearance.getSnapshot(), mode)
  }
}

export const rendererAppearanceApplicationService =
  new RendererAppearanceApplicationService()

export function initializeWindowRendererAppearanceApplication(): void {
  rendererAppearanceApplicationService.start()
}
