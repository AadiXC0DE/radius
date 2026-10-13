import type { NativeBrowserShellAnchorRect } from '@shared/native-shell/contracts'
import type { PendingPermissionPrompt } from './renderer-permission-prompt-session'

export interface RendererPermissionPromptRegistration {
  tabId: number
  cellId: string | null
  pending: PendingPermissionPrompt | null
  presentAtAnchor: (
    promptId: string,
    anchorRect: NativeBrowserShellAnchorRect,
    source?: { tabId: number; cellId: string | null },
  ) => Promise<boolean>
  cancelPending: () => void
}

export interface RendererPermissionPromptToolbarSnapshot {
  cellId: string | null
  host: string | null
  kind: PendingPermissionPrompt['kind'] | null
  promptId: string | null
  revision: number
  tabId: number | null
}

type RegisteredPrompt = RendererPermissionPromptRegistration & { sequence: number }

function snapshotsEqual(
  left: RendererPermissionPromptToolbarSnapshot,
  right: RendererPermissionPromptToolbarSnapshot,
): boolean {
  return left.cellId === right.cellId &&
    left.tabId === right.tabId &&
    left.promptId === right.promptId &&
    left.kind === right.kind &&
    left.host === right.host
}

/**
 * Window-level projection between Chromium permission-prompt sessions and
 * AppKit chrome. It stores no permission decision: the Chromium request
 * callback remains authoritative while AppKit supplies the anchor.
 */
export class RendererPermissionPromptToolbarService {
  private readonly registrations = new Map<object, RegisteredPrompt>()
  private targetTabId: number | null = null
  private nextSequence = 0
  private activeRegistration: RegisteredPrompt | null = null
  private inFlightKey: string | null = null
  private readonly listeners = new Set<() => void>()
  private snapshot: RendererPermissionPromptToolbarSnapshot = {
    cellId: null,
    host: null,
    kind: null,
    promptId: null,
    revision: 0,
    tabId: null,
  }

  readonly getSnapshot = (): RendererPermissionPromptToolbarSnapshot => this.snapshot

  readonly getPrompt = (
    tabId: number,
    cellId: string | null,
  ): Omit<RendererPermissionPromptToolbarSnapshot, 'revision'> | null => {
    const registration = this.resolveRegistration(tabId, cellId)
    const pending = registration?.pending
    return registration && pending
      ? {
          cellId: registration.cellId,
          host: pending.host,
          kind: pending.kind,
          promptId: pending.id,
          tabId: registration.tabId,
        }
      : null
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  update(owner: object, registration: RendererPermissionPromptRegistration): void {
    const current = this.registrations.get(owner)
    if (
      current?.tabId === registration.tabId &&
      current.cellId === registration.cellId &&
      current.pending === registration.pending &&
      current.presentAtAnchor === registration.presentAtAnchor &&
      current.cancelPending === registration.cancelPending
    ) return
    this.registrations.set(owner, {
      ...registration,
      sequence: ++this.nextSequence,
    })
    this.reconcile(true)
  }

  release(owner: object): void {
    const removed = this.registrations.get(owner)
    if (!removed || !this.registrations.delete(owner)) return
    if (this.activeRegistration === removed) removed.cancelPending()
    this.reconcile(true)
  }

  updateTarget(tabId: number | null): void {
    if (this.targetTabId === tabId) return
    this.targetTabId = tabId
    this.reconcile()
  }

  releaseTarget(): void {
    this.targetTabId = null
    this.inFlightKey = null
    this.activeRegistration = null
    this.publish()
  }

  async openPopover(
    tabId: number,
    promptId: string,
    anchorRect: NativeBrowserShellAnchorRect,
    cellId: string | null = null,
  ): Promise<boolean> {
    const registration = this.resolveRegistration(tabId, cellId)
    const pending = registration?.pending
    const key = `${cellId ?? 'single'}:${tabId}:${promptId}`
    if (
      !registration ||
      registration.tabId !== tabId ||
      pending?.id !== promptId ||
      this.inFlightKey !== null
    ) return false

    this.inFlightKey = key
    try {
      return await registration.presentAtAnchor(promptId, anchorRect, { tabId, cellId })
    } finally {
      if (this.inFlightKey === key) this.inFlightKey = null
    }
  }

  private resolveRegistration(tabId: number, cellId: string | null): RegisteredPrompt | null {
    const candidates = [...this.registrations.values()].filter((registration) => (
      registration.tabId === tabId && registration.cellId === cellId
    ))
    return candidates.reduce<RegisteredPrompt | null>(
      (latest, candidate) => !latest || candidate.sequence > latest.sequence ? candidate : latest,
      null,
    )
  }

  private reconcile(forcePublish = false): void {
    this.activeRegistration = this.targetTabId === null
      ? null
      : [...this.registrations.values()]
          .filter((registration) => registration.tabId === this.targetTabId)
          .reduce<RegisteredPrompt | null>(
            (latest, candidate) => (
              !latest || candidate.sequence > latest.sequence ? candidate : latest
            ),
            null,
          )
    this.publish(forcePublish)
  }

  private publish(force = false): void {
    const pending = this.activeRegistration?.pending ?? null
    const candidate = {
      cellId: pending ? this.activeRegistration?.cellId ?? null : null,
      host: pending?.host ?? null,
      kind: pending?.kind ?? null,
      promptId: pending?.id ?? null,
      revision: this.snapshot.revision,
      tabId: pending ? this.activeRegistration?.tabId ?? null : null,
    }
    if (!force && snapshotsEqual(this.snapshot, candidate)) return
    this.snapshot = { ...candidate, revision: this.snapshot.revision + 1 }
    for (const listener of this.listeners) listener()
  }
}

export const rendererPermissionPromptToolbarService =
  new RendererPermissionPromptToolbarService()
