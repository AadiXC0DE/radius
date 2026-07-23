import {
  normalizeSolAnalyticsProvider,
  normalizeSolSearchProvider,
  type SolProductAnalyticsCapture,
} from '@inspector/contracts'

export function captureProductAnalytics(event: SolProductAnalyticsCapture): void {
  try {
    window.browserShell.productAnalytics?.capture(event)
  } catch {
    // Analytics must never affect product behavior.
  }
}

export function captureMessageSent(properties: {
  provider?: string
  hasAttachments: boolean
  hasMentions: boolean
}): void {
  captureProductAnalytics({
    event: 'sol_message_sent',
    properties: {
      provider: normalizeSolAnalyticsProvider(properties.provider),
      hasAttachments: properties.hasAttachments,
      hasMentions: properties.hasMentions,
    },
  })
}

export function captureBrowserSearchExecuted(properties: {
  entryPoint: 'typed' | 'suggestion'
  providerId?: string
}): void {
  captureProductAnalytics({
    event: 'sol_search_executed',
    properties: {
      kind: 'browser',
      entryPoint: properties.entryPoint,
      provider: normalizeSolSearchProvider(properties.providerId),
    },
  })
}

export function captureAgentSearchExecuted(): void {
  captureProductAnalytics({
    event: 'sol_search_executed',
    properties: {
      kind: 'agent',
      entryPoint: 'agent_tool',
      provider: 'agent',
    },
  })
}
