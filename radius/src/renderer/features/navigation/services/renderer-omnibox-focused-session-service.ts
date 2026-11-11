import {
  rendererOmniboxActivationService,
  type RendererOmniboxActivationRequest,
  type RendererOmniboxActivationService,
} from './renderer-omnibox-activation-service'
import {
  rendererOmniboxSessionLifecycleService,
  type RendererOmniboxSessionBeginResult,
  type RendererOmniboxSessionLifecycleService,
  type RendererOmniboxSessionOwner,
} from './renderer-omnibox-session-lifecycle'

type ActivationService = Pick<
  RendererOmniboxActivationService,
  | 'cancelPending'
  | 'cancelRequest'
  | 'getPendingRequest'
  | 'register'
  | 'requestFocus'
  | 'retryPending'
>

type SessionLifecycle = Pick<
  RendererOmniboxSessionLifecycleService,
  | 'begin'
  | 'currentPromptId'
  | 'finish'
  | 'hide'
  | 'isCurrentPrompt'
  | 'isOpen'
  | 'isOwnedBy'
  | 'matchesTarget'
  | 'releaseOwner'
  | 'setInputSubscription'
>

export interface RendererOmniboxFocusedSessionBinding {
  allowsEmptyTarget?: boolean
  acceptsFocusRequests: boolean
  activate: RendererOmniboxFocusedSessionActivationHandler
  enabled: boolean
  targetTabId: number | null
  webContentsId: number | null
}

export type RendererOmniboxFocusedSessionBeginResult =
  | RendererOmniboxSessionBeginResult
  | { status: 'stale' }

export type RendererOmniboxFocusedSessionPreparation =
  | { status: 'stale' }
  | { status: 'existing'; promptId: string }
  | { status: 'ready'; replacedExisting: boolean }

export interface RendererOmniboxFocusedSessionActivationLease {
  readonly targetTabId: number | null
  readonly webContentsId: number | null
  beginSession: (
    owner: Omit<RendererOmniboxSessionOwner, 'token' | 'tabId' | 'webContentsId'>,
  ) => RendererOmniboxFocusedSessionBeginResult
  isCurrent: () => boolean
  prepareSession: () => RendererOmniboxFocusedSessionPreparation
}

export type RendererOmniboxFocusedSessionActivationHandler = (
  lease: RendererOmniboxFocusedSessionActivationLease,
) => boolean | Promise<boolean>

/**
 * One semantic omnibox host for a browser surface.
 *
 * The host owns activation registration identity and target-change cleanup.
 * UI frameworks may replace its effect callbacks, but cannot become the
 * durable focus-request bus or prompt-lifetime authority.
 */
export class RendererOmniboxFocusedSessionHost {
  readonly sessionToken = {}

  private activation: RendererOmniboxFocusedSessionActivationHandler | null = null
  private activationGeneration = 0
  private targetTabId: number | null = null
  private webContentsId: number | null = null
  private registrationTargetTabId: number | null = null
  private unregisterActivation: (() => void) | null = null
  private disposed = false
  private enabled = false

  constructor(
    private readonly activationService: ActivationService,
    private readonly lifecycle: SessionLifecycle,
    private readonly onDispose: (host: RendererOmniboxFocusedSessionHost) => void = () => {},
  ) {}

  update(binding: RendererOmniboxFocusedSessionBinding): void {
    if (this.disposed) return
    const activationChanged = this.activation !== binding.activate
    this.activation = binding.activate
    const enabled = binding.enabled && (binding.targetTabId !== null || binding.allowsEmptyTarget === true)
    const enabledTargetTabId = enabled ? binding.targetTabId : null
    const enabledWebContentsId = enabledTargetTabId === null ? null : binding.webContentsId
    const requestedRegistrationTargetTabId = binding.acceptsFocusRequests
      ? enabledTargetTabId
      : null
    const identityChanged = this.enabled !== enabled ||
      this.targetTabId !== enabledTargetTabId ||
      this.webContentsId !== enabledWebContentsId
    const registrationChanged =
      this.registrationTargetTabId !== requestedRegistrationTargetTabId

    if (
      this.lifecycle.isOwnedBy(this.sessionToken) &&
      (
        !enabled ||
        !this.lifecycle.matchesTarget(enabledTargetTabId, binding.webContentsId)
      )
    ) {
      this.lifecycle.releaseOwner(
        this.sessionToken,
        !enabled ? 'host-disabled' : 'active-tab-change',
      )
    }

    if (!identityChanged && !registrationChanged) {
      if (activationChanged && this.registrationTargetTabId !== null) {
        void this.activationService.retryPending()
      }
      return
    }
    const previousTargetTabId = this.registrationTargetTabId
    this.invalidateActivation()
    this.enabled = enabled
    this.targetTabId = enabledTargetTabId
    this.webContentsId = enabledWebContentsId
    this.registrationTargetTabId = requestedRegistrationTargetTabId
    if (
      previousTargetTabId !== null &&
      this.activationService.getPendingRequest()?.targetTabId === previousTargetTabId
    ) {
      this.activationService.cancelPending()
    }
    if (enabledTargetTabId === null) return
    this.registerCurrentTarget()
  }

  activateCurrent(): Promise<boolean> {
    const targetTabId = this.targetTabId
    if (this.disposed || !this.enabled) return Promise.resolve(false)
    return this.invokeActivation(
      this.activationGeneration,
      targetTabId,
      this.webContentsId,
    )
  }

  currentPromptId(): string | null {
    return this.lifecycle.isOwnedBy(this.sessionToken)
      ? this.lifecycle.currentPromptId()
      : null
  }

  isSessionOwner(): boolean {
    return this.lifecycle.isOwnedBy(this.sessionToken)
  }

  isCurrentPrompt(promptId: string): boolean {
    return this.isSessionOwner() && this.lifecycle.isCurrentPrompt(promptId)
  }

  matchesSessionTarget(tabId: number | null, webContentsId: number | null): boolean {
    return this.isSessionOwner() && this.lifecycle.matchesTarget(tabId, webContentsId)
  }

  releaseSession(reason: string): boolean {
    return this.lifecycle.releaseOwner(this.sessionToken, reason)
  }

  setInputSubscription(promptId: string, unsubscribe: () => void): boolean {
    if (!this.isSessionOwner()) {
      unsubscribe()
      return false
    }
    return this.lifecycle.setInputSubscription(promptId, unsubscribe)
  }

  finish(promptId: string, restorePageFocus = true): boolean {
    if (!this.isSessionOwner()) return false
    return this.lifecycle.finish(promptId, restorePageFocus)
  }

  dispose(reason = 'host-disposed'): void {
    if (this.disposed) return
    const previousTargetTabId = this.registrationTargetTabId
    this.disposed = true
    this.invalidateActivation()
    this.targetTabId = null
    this.webContentsId = null
    this.registrationTargetTabId = null
    this.activation = null
    if (
      previousTargetTabId !== null &&
      this.activationService.getPendingRequest()?.targetTabId === previousTargetTabId
    ) {
      this.activationService.cancelPending()
    }
    this.lifecycle.releaseOwner(this.sessionToken, reason)
    this.onDispose(this)
  }

  invalidateForCancellation(): void {
    if (this.disposed) return
    this.invalidateActivation()
    this.registerCurrentTarget()
  }

  private invalidateActivation(): void {
    this.activationGeneration += 1
    this.unregisterActivation?.()
    this.unregisterActivation = null
  }

  private registerCurrentTarget(): void {
    const targetTabId = this.registrationTargetTabId
    if (this.disposed || targetTabId === null) return
    const generation = this.activationGeneration
    const webContentsId = this.webContentsId
    this.unregisterActivation = this.activationService.register(
      this.sessionToken,
      targetTabId,
      () => this.invokeActivation(generation, targetTabId, webContentsId),
    )
  }

  private async invokeActivation(
    generation: number,
    targetTabId: number | null,
    webContentsId: number | null,
  ): Promise<boolean> {
    const activate = this.activation
    if (!activate || !this.isActivationCurrent(generation, targetTabId, webContentsId)) {
      return false
    }
    return activate({
      targetTabId,
      webContentsId,
      beginSession: (owner) => {
        if (!this.isActivationCurrent(generation, targetTabId, webContentsId)) {
          return { status: 'stale' }
        }
        return this.lifecycle.begin({
          ...owner,
          tabId: targetTabId,
          token: this.sessionToken,
          webContentsId,
        })
      },
      isCurrent: () => this.isActivationCurrent(generation, targetTabId, webContentsId),
      prepareSession: () => {
        if (!this.isActivationCurrent(generation, targetTabId, webContentsId)) {
          return { status: 'stale' }
        }
        if (!this.lifecycle.isOpen()) {
          return { status: 'ready', replacedExisting: false }
        }
        if (this.matchesSessionTarget(targetTabId, webContentsId)) {
          const promptId = this.currentPromptId()
          return promptId
            ? { status: 'existing', promptId }
            : { status: 'ready', replacedExisting: false }
        }
        void this.lifecycle.hide('owner-changed')
        return { status: 'ready', replacedExisting: true }
      },
    })
  }

  private isActivationCurrent(
    generation: number,
    targetTabId: number | null,
    webContentsId: number | null,
  ): boolean {
    return !this.disposed && this.enabled &&
      generation === this.activationGeneration &&
      targetTabId === this.targetTabId &&
      webContentsId === this.webContentsId
  }
}

/**
 * Renderer-window facade for all semantic omnibox focus requests and active
 * prompt cancellation. Producers do not need to know which UI currently hosts
 * the editor, and cancellation no longer relies on a DOM CustomEvent bus.
 */
export class RendererOmniboxFocusedSessionService {
  private readonly hosts = new Set<RendererOmniboxFocusedSessionHost>()

  constructor(
    private readonly activation: ActivationService,
    private readonly lifecycle: SessionLifecycle,
  ) {}

  createHost(): RendererOmniboxFocusedSessionHost {
    const host = new RendererOmniboxFocusedSessionHost(
      this.activation,
      this.lifecycle,
      (disposedHost) => { this.hosts.delete(disposedHost) },
    )
    this.hosts.add(host)
    return host
  }

  requestFocus(targetTabId: number): RendererOmniboxActivationRequest {
    return this.activation.requestFocus(targetTabId)
  }

  cancelPending(): boolean {
    const cancelled = this.activation.cancelPending()
    if (cancelled) this.invalidateHostsForCancellation()
    return cancelled
  }

  cancelRequest(requestId: number): boolean {
    const cancelled = this.activation.cancelRequest(requestId)
    if (cancelled) this.invalidateHostsForCancellation()
    return cancelled
  }

  cancelActive(reason: string): boolean {
    const cancelledPending = this.cancelPending()
    const hadOpenSession = this.lifecycle.isOpen()
    if (hadOpenSession) void this.lifecycle.hide(reason)
    return cancelledPending || hadOpenSession
  }

  getPendingRequest(): RendererOmniboxActivationRequest | null {
    return this.activation.getPendingRequest()
  }

  private invalidateHostsForCancellation(): void {
    for (const host of this.hosts) host.invalidateForCancellation()
  }
}

export const rendererOmniboxFocusedSessionService =
  new RendererOmniboxFocusedSessionService(
    rendererOmniboxActivationService,
    rendererOmniboxSessionLifecycleService,
  )
