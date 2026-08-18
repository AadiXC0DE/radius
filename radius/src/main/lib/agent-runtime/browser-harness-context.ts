import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'
import type {
  RadiusAgentHostBrowserHarnessContext,
  RadiusAgentHostBrowserHarnessControlLease,
} from '@shared/agent-runtime/agent-host-contracts'

type BrowserHarnessViewContext = NonNullable<RadiusAgentHostBrowserHarnessContext['browserViewContext']>

function normalizeBrowserViewContext(
  value: unknown,
): BrowserHarnessViewContext | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Partial<BrowserHarnessViewContext>
  if (typeof record.id !== 'string' || typeof record.slotId !== 'string') return undefined
  return {
    id: record.id,
    slotId: record.slotId,
    ...(typeof record.focusedBrowserTabId === 'number' || record.focusedBrowserTabId === null
      ? { focusedBrowserTabId: record.focusedBrowserTabId }
      : {}),
    ...(Array.isArray(record.visibleBrowserTabIds)
      ? { visibleBrowserTabIds: record.visibleBrowserTabIds.filter((id): id is number => typeof id === 'number') }
      : { visibleBrowserTabIds: [] }),
  }
}

export function toRadiusBrowserHarnessContext(
  request: BrowserShellChatStartRequest,
  controlLease?: RadiusAgentHostBrowserHarnessControlLease,
): RadiusAgentHostBrowserHarnessContext {
  const chatRequest = request.request
  return {
    identity: request.context.identity,
    surfaceMode: chatRequest.surfaceMode ?? request.context.surfaceMode,
    currentBrowserTab: chatRequest.currentBrowserTab ?? request.context.currentBrowserTab,
    visibleBrowserTabs: chatRequest.visibleBrowserTabs?.length
      ? chatRequest.visibleBrowserTabs
      : request.context.visibleBrowserTabs,
    browserViewContext: normalizeBrowserViewContext(
      chatRequest.browserViewContext ?? request.context.browserViewContext,
    ),
    openBrowserTabs: chatRequest.openBrowserTabs?.length
      ? chatRequest.openBrowserTabs
      : request.context.openBrowserTabs,
    attachedPages: chatRequest.attachedPages?.length
      ? chatRequest.attachedPages
      : request.context.attachedPages,
    browserUrl: chatRequest.browserUrl ?? request.context.browserUrl,
    ...(controlLease ? { controlLease } : {}),
  }
}
