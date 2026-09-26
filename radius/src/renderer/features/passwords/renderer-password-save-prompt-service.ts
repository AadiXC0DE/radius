import {
  BROWSER_PASSWORD_SAVE_REQUEST_EVENT,
  type BrowserPasswordSavePromptRequest,
  type PasswordSaveDecision,
} from './password-save-prompt-request'
import type {
  PasswordSavePromptDecision,
  PasswordSavePromptHideRequest,
  PasswordSavePromptRect,
  PasswordSavePromptShowRequest,
} from '@shared/password-save-prompt/contracts'

export interface RendererPasswordSavePromptHost {
  hide: (request: PasswordSavePromptHideRequest) => Promise<boolean>
  isNativeAvailable: () => Promise<boolean>
  resolveAppearance: () => 'light' | 'dark'
  resolveOverlayRect: () => PasswordSavePromptRect
  show: (request: PasswordSavePromptShowRequest) => Promise<PasswordSavePromptDecision>
}

type ActivePasswordSavePrompt = {
  generation: number
  request: BrowserPasswordSavePromptRequest
  onDestroyed: () => void
}

export function passwordSavePromptHostFromOrigin(origin: string): string {
  try {
    const url = new URL(origin)
    return url.host || origin
  } catch {
    return origin
  }
}

export function passwordSaveDecisionFromNative(
  decision: PasswordSavePromptDecision,
): PasswordSaveDecision {
  return decision === 'save' || decision === 'never' ? decision : 'decline'
}

export class RendererPasswordSavePromptService {
  private active: ActivePasswordSavePrompt | null = null
  private generation = 0
  private started = false

  constructor(private readonly host: RendererPasswordSavePromptHost) {}

  start(): void {
    if (this.started) return
    this.started = true
    window.addEventListener(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, this.handleRequestEvent)
  }

  stop(): void {
    if (!this.started) return
    this.started = false
    window.removeEventListener(BROWSER_PASSWORD_SAVE_REQUEST_EVENT, this.handleRequestEvent)
    this.settleActive('decline', true)
  }

  private readonly handleRequestEvent = (event: Event): void => {
    const request = (event as CustomEvent<BrowserPasswordSavePromptRequest>).detail
    if (!request?.webContents || typeof request.resolve !== 'function') return
    void this.present(request)
  }

  private async present(request: BrowserPasswordSavePromptRequest): Promise<void> {
    this.settleActive('decline', true)
    const generation = ++this.generation
    const onDestroyed = () => {
      if (this.active?.generation !== generation) return
      this.settleActive('decline', true)
    }
    this.active = { generation, request, onDestroyed }
    request.webContents.addEventListener('destroyed', onDestroyed)

    let nativeAvailable = false
    try {
      nativeAvailable = await this.host.isNativeAvailable()
    } catch {
      nativeAvailable = false
    }
    if (this.active?.generation !== generation) return
    if (!nativeAvailable) {
      this.settleActive('decline', false)
      return
    }

    let decision: PasswordSavePromptDecision = 'dismiss'
    try {
      decision = await this.host.show({
        promptId: request.id,
        origin: request.origin,
        host: passwordSavePromptHostFromOrigin(request.origin),
        username: request.username,
        isUpdate: request.isUpdate,
        overlayRect: this.host.resolveOverlayRect(),
        appearance: this.host.resolveAppearance(),
      })
    } catch {
      decision = 'dismiss'
    }
    if (this.active?.generation !== generation) return
    this.settleActive(passwordSaveDecisionFromNative(decision), false)
  }

  private settleActive(decision: PasswordSaveDecision, hide: boolean): void {
    const active = this.active
    if (!active) return
    this.active = null
    this.generation += 1
    active.request.webContents.removeEventListener('destroyed', active.onDestroyed)
    if (hide) void this.host.hide({ promptId: active.request.id })
    active.request.resolve(decision)
  }
}

export function createWindowRendererPasswordSavePromptService(): RendererPasswordSavePromptService {
  return new RendererPasswordSavePromptService({
    hide: (request) => window.browserShell.passwordSavePrompt.hide(request),
    isNativeAvailable: () => window.browserShell.passwordSavePrompt.isNativeAvailable(),
    resolveAppearance: () => {
      const root = document.documentElement
      return root.classList.contains('dark') || root.dataset.theme === 'dark'
        ? 'dark'
        : 'light'
    },
    resolveOverlayRect: () => ({
      x: 0,
      y: 0,
      width: Math.max(1, Math.round(window.innerWidth)),
      height: Math.max(1, Math.round(window.innerHeight)),
    }),
    show: (request) => window.browserShell.passwordSavePrompt.show(request),
  })
}

export const rendererPasswordSavePromptService =
  createWindowRendererPasswordSavePromptService()
