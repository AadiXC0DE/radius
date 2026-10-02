import {
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '@renderer/features/tabs/lib/benchmark-diagnostics'
import type {
  OmnibarOverlayInputEvent,
  OmnibarOverlayShowRequest,
  OmnibarOverlayShowResponse,
} from '@shared/omnibar-overlay/contracts'

export interface RendererOmniboxInteractionHost {
  now: () => number
  recordDuration: (name: string, startedAtMs: number, data?: Record<string, unknown>) => void
  recordEvent: (name: string, data?: Record<string, unknown>) => void
  reportError: (message: string, detail: unknown) => void
}

export interface RendererOmniboxInteractionOptions {
  startedAtMs: number
  promptId: string
  webContentsId: number | null
  canUseStreamingSession: boolean
  showRequest: OmnibarOverlayShowRequest
  isPromptCurrent: (promptId: string) => boolean
  subscribeInput: (listener: (event: OmnibarOverlayInputEvent) => void) => () => void
  bindInputSubscription: (promptId: string, unsubscribe: () => void) => boolean
  showOverlay: (request: OmnibarOverlayShowRequest) => Promise<OmnibarOverlayShowResponse>
  startInitialWork: () => void
  onInput: (event: OmnibarOverlayInputEvent) => void
  onResponse: (response: OmnibarOverlayShowResponse) => void | Promise<void>
  finishPrompt: (promptId: string, restorePageFocus?: boolean) => void
}

/**
 * Owns the transport lifetime of one native omnibox interaction.
 *
 * Presentation and input policy are injected as typed ports while the service
 * guarantees subscription-before-show ordering, stale-response fencing, and
 * exactly one owner-scoped finish attempt. This is the boundary Swift can call
 * directly once the remaining input policy leaves AddressBar.
 */
export class RendererOmniboxInteractionService {
  constructor(private readonly host: RendererOmniboxInteractionHost) {}

  async run(options: RendererOmniboxInteractionOptions): Promise<boolean> {
    const {
      promptId,
      webContentsId,
      showRequest,
    } = options
    let restorePageFocus = false
    try {
      if (!options.isPromptCurrent(promptId)) return true
      const unsubscribeInput = options.subscribeInput((event) => {
        if (event.promptId !== promptId || !options.isPromptCurrent(promptId)) return
        options.onInput(event)
      })
      if (!options.bindInputSubscription(promptId, unsubscribeInput)) return true
      if (!options.isPromptCurrent(promptId)) return true

      const overlayShowStartedAtMs = this.host.now()
      this.host.recordEvent('addressBar.nativeOmnibar.showCall', {
        accentColor: showRequest.accentColor ?? null,
        canUseStreamingOmniboxSession: options.canUseStreamingSession,
        initialSuggestionsCount: showRequest.suggestions?.length ?? 0,
        initialValueLength: showRequest.initialValue.length,
        promptId,
        webContentsId,
      })
      const overlayResponse = options.showOverlay(showRequest)
      this.host.recordDuration(
        'addressBar.nativeOmnibar.showCallReturned',
        overlayShowStartedAtMs,
        { promptId, webContentsId },
      )
      options.startInitialWork()
      const response = await overlayResponse
      restorePageFocus = response.action !== 'fallback' && response.restorePageFocus !== false &&
        !(response.action === 'submit' && ['radius-action', 'radius-command'].includes(response.selectedSuggestion?.type ?? ''))

      if (!options.isPromptCurrent(promptId)) return true
      this.host.recordDuration('addressBar.nativeOmnibar.overlayResponse', overlayShowStartedAtMs, {
        action: response.action,
        promptId,
        selectedSuggestionType: response.selectedSuggestion?.type ?? null,
        valueLength: response.value?.length ?? 0,
        webContentsId,
      })
      if (response.action === 'fallback') return false
      await options.onResponse(response)
      return true
    } catch (error) {
      restorePageFocus = false
      this.host.recordDuration('addressBar.nativeOmnibar.failed', options.startedAtMs, {
        error: error instanceof Error ? error.message : String(error),
        promptId,
        webContentsId,
      })
      this.host.reportError('[address-bar] native omnibar overlay failed', error)
      return false
    } finally {
      this.host.recordDuration('addressBar.nativeOmnibar.total', options.startedAtMs, {
        promptId,
        webContentsId,
      })
      options.finishPrompt(promptId, restorePageFocus)
    }
  }
}

export const rendererOmniboxInteractionService = new RendererOmniboxInteractionService({
  now: () => window.performance.now(),
  recordDuration: recordBenchmarkDuration,
  recordEvent: recordBenchmarkEvent,
  reportError: (message, detail) => { console.error(message, detail) },
})
