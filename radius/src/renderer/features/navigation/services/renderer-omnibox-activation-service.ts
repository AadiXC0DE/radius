export interface RendererOmniboxActivationRequest {
  requestId: number
  targetTabId: number
}

export type RendererOmniboxActivationHandler = () => boolean | Promise<boolean>
export type RendererOmniboxActivationOwner = object

type ActivationRegistration = {
  activate: RendererOmniboxActivationHandler
  sequence: number
  targetTabId: number
}

/**
 * Renderer-window owner for semantic omnibox activation.
 *
 * AppKit, keyboard shortcuts, and tab creation all publish the same durable
 * per-tab request. The newest registered session host for that tab consumes it
 * once only after native focus was actually secured. Today AddressBar supplies
 * that host; moving the session implementation out of React does not require
 * changing any command producer.
 */
export class RendererOmniboxActivationService {
  private nextRequestId = 1
  private nextRegistrationSequence = 1
  private pendingRequest: RendererOmniboxActivationRequest | null = null
  private currentRequestId: number | null = null
  private readonly registrations = new Map<
    RendererOmniboxActivationOwner,
    ActivationRegistration
  >()
  private readonly inFlightRequestIds = new Set<number>()

  requestFocus(targetTabId: number): RendererOmniboxActivationRequest {
    const request = {
      requestId: this.nextRequestId++,
      targetTabId,
    }
    this.currentRequestId = request.requestId
    this.pendingRequest = request
    void this.attempt(request)
    return request
  }

  register(
    owner: RendererOmniboxActivationOwner,
    targetTabId: number,
    activate: RendererOmniboxActivationHandler,
  ): () => void {
    this.registrations.set(owner, {
      activate,
      sequence: this.nextRegistrationSequence++,
      targetTabId,
    })
    void this.attemptPending()
    return () => {
      this.registrations.delete(owner)
    }
  }

  cancelPending(): boolean {
    const requestId = this.currentRequestId
    if (requestId === null) return false
    return this.cancelRequest(requestId)
  }

  cancelRequest(requestId: number): boolean {
    if (this.currentRequestId !== requestId) return false
    const hadRequest = this.pendingRequest?.requestId === requestId ||
      this.inFlightRequestIds.has(requestId)
    if (this.pendingRequest?.requestId === requestId) {
      this.pendingRequest = null
    }
    this.currentRequestId = null
    return hadRequest
  }

  getPendingRequest(): RendererOmniboxActivationRequest | null {
    return this.pendingRequest
  }

  retryPending(): Promise<boolean> {
    return this.attemptPending()
  }

  private async attemptPending(): Promise<boolean> {
    const request = this.pendingRequest
    return request ? this.attempt(request) : false
  }

  private async attempt(request: RendererOmniboxActivationRequest): Promise<boolean> {
    if (
      this.pendingRequest?.requestId !== request.requestId ||
      this.inFlightRequestIds.has(request.requestId)
    ) return false

    const registration = this.latestRegistration(request.targetTabId)
    if (!registration) return false

    this.pendingRequest = null
    this.inFlightRequestIds.add(request.requestId)
    let focused = false
    try {
      focused = await registration.activate()
    } catch (error) {
      console.warn('[omnibox] activation request failed', error)
    } finally {
      this.inFlightRequestIds.delete(request.requestId)
    }

    if (this.currentRequestId !== request.requestId) return focused
    if (focused) {
      this.currentRequestId = null
    } else {
      this.pendingRequest = request
    }
    return focused
  }

  private latestRegistration(targetTabId: number): ActivationRegistration | null {
    let latest: ActivationRegistration | null = null
    for (const registration of this.registrations.values()) {
      if (registration.targetTabId !== targetTabId) continue
      if (!latest || registration.sequence > latest.sequence) latest = registration
    }
    return latest
  }
}

export const rendererOmniboxActivationService = new RendererOmniboxActivationService()
