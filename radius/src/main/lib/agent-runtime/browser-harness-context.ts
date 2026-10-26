import type { BrowserShellChatStartRequest } from '@shared/chat/contracts'
import { isChatSurfaceUrl } from '@main/features/browser-harness/session/chat-surface-url'
import type {
  RadiusAgentHostBrowserHarnessContext,
  RadiusAgentHostBrowserHarnessControlLease,
} from '@shared/agent-runtime/agent-host-contracts'

type BrowserHarnessViewContext = NonNullable<RadiusAgentHostBrowserHarnessContext['browserViewContext']>

function canonicalTabId(value: string | undefined): string | undefined {
  const match = /^(?:tab[:_])?([1-9]\d*)$/.exec(value?.trim() ?? '')
  return match && Number.isSafeInteger(Number(match[1])) ? match[1] : undefined
}

/** Resolve the submitted page cards, never the chat pane's focus or old transcript. */
function initialBrowserContext(
  request: BrowserShellChatStartRequest,
): Pick<RadiusAgentHostBrowserHarnessContext, 'currentBrowserTab' | 'browserUrl'> {
  const input = request.request
  const mentions = (input.mentionContexts ?? []).filter(mention =>
    mention.kind === 'browser-tab' || mention.kind === 'tab-group' || mention.kind === 'all-tabs',
  )
  const attachments = input.tabAttachments ?? []
  const pages = input.attachedPages ?? request.context.attachedPages ?? []
  const references = [...mentions, ...attachments, ...pages]
  if (!references.length) return {
    currentBrowserTab: input.currentBrowserTab ?? request.context.currentBrowserTab,
    browserUrl: input.browserUrl ?? request.context.browserUrl,
  }

  // A group, multiple tabs, or an unresolved reference does not designate one
  // control target. Keep the attachments as context and require an explicit claim.
  if (mentions.some(mention => mention.kind !== 'browser-tab')
    || attachments.some(attachment => attachment.kind !== 'browser-tab')) return {}
  const ids = references.map(reference => canonicalTabId(reference.tabId))
  const tabId = ids[0]
  if (!tabId || ids.some(id => !id) || new Set(ids).size !== 1) return {}
  const openTabs = input.openBrowserTabs ?? request.context.openBrowserTabs
  const known = openTabs.find(tab => canonicalTabId(tab.tabId) === tabId)
  const reference = references.find(page => page.url?.trim())
  const url = known?.url || reference?.url
  if (!url || isChatSurfaceUrl(url)) return {}
  // Preserve a missing source's identity so the session reports it as unavailable;
  // never silently replace it with whichever page happens to have focus now.
  return {
    currentBrowserTab: known ? { ...known, tabId } : {
      tabId,
      title: reference && 'label' in reference ? reference.label ?? url : url,
      url,
    },
    browserUrl: url,
  }
}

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
    ...initialBrowserContext(request),
    visibleBrowserTabs: chatRequest.visibleBrowserTabs?.length
      ? chatRequest.visibleBrowserTabs
      : request.context.visibleBrowserTabs,
    browserViewContext: normalizeBrowserViewContext(
      chatRequest.browserViewContext ?? request.context.browserViewContext,
    ),
    openBrowserTabs: chatRequest.openBrowserTabs?.length
      ? chatRequest.openBrowserTabs
      : request.context.openBrowserTabs,
    attachedPages: chatRequest.attachedPages ?? request.context.attachedPages,
    ...(controlLease ? { controlLease } : {}),
  }
}
