import type { NativeBrowserShellTabsSourceSnapshot } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  browserShellTabExtrasStore,
  type BrowserShellTabExtras,
} from '@renderer/features/tabs/state/tab-extras-store'
import { buildRadiusCoreChatPageUrl } from '@shared/chat/chat-url'
import { withChatPageContextSeed, type ChatPageContextSeed } from '@shared/chat/chat-page-context'
import { rendererChatConversationService } from './host/renderer-chat-conversation-service'
import { rendererProfilesStore } from '@renderer/features/profiles/state/renderer-profiles-store'
import { DEFAULT_CHAT_CHROME_TITLE } from '@renderer/features/tabs/lib/browser-tab-title'

type PageChatSplitTarget = Pick<NativeBrowserShellTabsSourceSnapshot,
  'activeTabId' | 'splitTabWithUrl'> & {
    tabs: readonly { tabId: number; url: string; title?: string; displayTitle?: string | null; favicons?: string[] }[]
  }

/** Create and activate one native split member; never bind a conversation to
 * the source page or repurpose its draft. Materialize the fresh conversation
 * only after native creation succeeds, and bind it only to that new tab. */
export async function openPageChatSplit(
  target: PageChatSplitTarget,
  extras: Pick<typeof browserShellTabExtrasStore, 'getExtras' | 'updateExtras'> = browserShellTabExtrasStore,
  uniqueId: () => string = () => crypto.randomUUID(),
  conversations: Pick<typeof rendererChatConversationService, 'createConversationWithId'> = rendererChatConversationService,
): Promise<number | null> {
  const anchorTabId = target.activeTabId
  const source = target.tabs.find(tab => tab.tabId === anchorTabId)
  if (anchorTabId === null || !source) return null
  const chatId = uniqueId()
  // Capture presentation and project scope before native activation changes.
  const sourceExtras = extras.getExtras(anchorTabId)
  const scope: Partial<BrowserShellTabExtras> = {
    profileId: sourceExtras?.profileId ?? rendererProfilesStore.getSnapshot().currentProfile?.id,
    projectPath: sourceExtras?.projectPath,
    projectLabel: sourceExtras?.projectLabel,
    workspaceKind: sourceExtras?.workspaceKind,
    workspaceId: sourceExtras?.workspaceId,
    sourceProjectPath: sourceExtras?.sourceProjectPath,
    browsingSessionId: sourceExtras?.browsingSessionId,
    persistenceRootPath: sourceExtras?.projectPath ? sourceExtras.persistenceRootPath : undefined,
  }
  const chatPageContext: ChatPageContextSeed | undefined = source.url.trim() ? {
    chatId,
    page: {
      kind: 'browser-tab', path: 'browser-tab',
      id: `tab:${anchorTabId}`, tabId: `tab:${anchorTabId}`,
      url: source.url,
      label: source.displayTitle?.trim() || source.title?.trim() || source.url,
      ...(source.favicons?.[0] ? { favicon: source.favicons[0] } : {}),
    },
  } : undefined
  // The new document needs its card before the native create ACK and the
  // first host snapshot. Tab extras below remain the durable host projection.
  const url = withChatPageContextSeed(buildRadiusCoreChatPageUrl(chatId), chatPageContext)
  const tabId = await target.splitTabWithUrl(url, 'right', { anchorTabId })
  if (tabId === null) throw new Error('The page chat split could not be created.')
  extras.updateExtras(tabId, { ...scope, chatPageContext })
  conversations.createConversationWithId({
    browserTabId: tabId,
    conversationId: chatId,
    profileId: scope.profileId,
    projectPath: scope.projectPath,
    projectLabel: scope.projectLabel,
    browsingSessionId: scope.browsingSessionId,
    persistenceRootPath: scope.persistenceRootPath,
    label: DEFAULT_CHAT_CHROME_TITLE,
  })
  return tabId
}
