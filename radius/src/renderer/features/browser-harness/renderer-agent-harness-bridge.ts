import { openPageChatSplit } from '@renderer/features/chat/open-page-chat-split'
import { rendererChatConversationService } from '@renderer/features/chat/host/renderer-chat-conversation-service'
import { rendererChatRuntimeService } from '@renderer/features/chat/host/renderer-chat-runtime-service'
import { rendererNativeBrowserShellTabsBridgeStore } from '@renderer/features/native-shell/native-browser-shell-tabs-bridge'
import type { NativeBrowserShellTabsSourceSnapshot } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import { visibleTabIds } from '@renderer/features/tabs/lib/tab-slots'
import { isChatPageUrl, parseChatPageUrl, parseSubagentPageUrl } from '@shared/chat/chat-url'
import type { BrowserShellRuntimeSelection } from '@shared/chat/contracts'
import { codexBridgeRuntimeModelId } from '@shared/codex/codex-bridge-runtime'

interface OpenHarnessChatRequest {
  conversationId: string
  browserTabId?: number | null
  mode: 'split' | 'fullscreen'
  seedPrompt?: string
  runtime?: Partial<BrowserShellRuntimeSelection>
}

interface HarnessBridgeDependencies {
  snapshot: () => NativeBrowserShellTabsSourceSnapshot | undefined
  openSplit: (snapshot: NativeBrowserShellTabsSourceSnapshot, conversationId: string) => Promise<number | null>
  conversations: Pick<typeof rendererChatConversationService, 'getSelectedConversationForTab' | 'setPendingSeedForBrowserTab'>
  runtime: Pick<typeof rendererChatRuntimeService, 'setRuntimeSelection' | 'getRuntimeSelection'>
}

/** Eval setup adapter. Tab identity and all mutations remain owned by the
 * production services; this bridge owns no tab registry or control leases. */
export function createRendererAgentHarnessBridge(deps: HarnessBridgeDependencies) {
  return {
    version: 1,
    getSnapshot() {
      const snapshot = deps.snapshot()
      const activeSlot = snapshot?.splitLayout.slots.find(slot => slot.id === snapshot.splitLayout.activeSlotId)
      const visible = new Set(activeSlot ? visibleTabIds(activeSlot.root) : [])
      return {
        ready: snapshot?.ready === true,
        activeTabId: snapshot?.activeTabId ?? null,
        splitLayout: snapshot?.splitLayout ?? null,
        browserTabs: (snapshot?.tabs ?? []).map(tab => ({
          tabId: tab.tabId,
          browserTabId: tab.tabId,
          url: tab.url,
          title: tab.title,
          active: tab.tabId === snapshot?.activeTabId,
          visible: visible.has(tab.tabId),
          isChat: isChatPageUrl(tab.url),
          conversationId: parseChatPageUrl(tab.url),
        })),
      }
    },
    /** Brings a tab to the front, e.g. the task page after its chat opened in a tab of its own. */
    async activateTab(tabId: number) {
      const snapshot = deps.snapshot()
      if (!snapshot?.ready) throw new Error('Radius tab services are not ready.')
      if (!snapshot.tabs.some(tab => tab.tabId === tabId)) throw new Error('The tab no longer exists.')
      await snapshot.setActiveTab(tabId)
      return { ok: true, activeTabId: tabId }
    },
    async openChat(request: OpenHarnessChatRequest) {
      const snapshot = deps.snapshot()
      if (!snapshot?.ready) throw new Error('Radius tab services are not ready.')
      if (!request.conversationId?.trim()) throw new Error('A conversation id is required.')
      if (request.mode !== 'split' && request.mode !== 'fullscreen') throw new Error('Unsupported chat surface.')
      const sourceTabId = request.browserTabId ?? snapshot.activeTabId
      if (!snapshot.tabs.some(tab => tab.tabId === sourceTabId)) throw new Error('The source tab no longer exists.')
      const existing = snapshot.tabs.find(tab => !parseSubagentPageUrl(tab.url) && parseChatPageUrl(tab.url) === request.conversationId)
      const chatTabId = existing?.tabId ?? await deps.openSplit(
        { ...snapshot, activeTabId: sourceTabId }, request.conversationId,
      )
      if (chatTabId === null) throw new Error('Could not create the chat split.')
      // Reuse the same surface for consolidation/follow-up turns. Do not
      // create nested splits or transplant a conversation onto the source tab.
      if (existing) await snapshot.setActiveTab(chatTabId)
      if (request.mode === 'fullscreen') await snapshot.separateTabFromSplit(chatTabId)
      const identity = deps.conversations.getSelectedConversationForTab({ browserTabId: chatTabId })
      if (identity?.conversation.id !== request.conversationId) throw new Error('Chat surface binding did not settle.')
      if (request.runtime) {
        // Runtime selections use provider-qualified ids. Normalize before the
        // catalog resolves the selection, or a raw native id can fall back to
        // the catalog default even with an explicitly pinned credential lane.
        const runtime = request.runtime.provider === 'codex-bridge' && request.runtime.model
          ? { ...request.runtime, model: codexBridgeRuntimeModelId(request.runtime.model) }
          : request.runtime
        deps.runtime.setRuntimeSelection(request.conversationId, runtime)
      }
      const effectiveRuntime = deps.runtime.getRuntimeSelection(request.conversationId)
      const requestedModel = request.runtime?.model
      const expectedModel = requestedModel && effectiveRuntime.provider === 'codex-bridge'
        ? codexBridgeRuntimeModelId(requestedModel)
        : requestedModel
      if (
        (request.runtime?.provider && effectiveRuntime.provider !== request.runtime.provider)
        || (expectedModel && effectiveRuntime.model !== expectedModel)
      ) {
        throw new Error(`Eval runtime selection changed: requested ${request.runtime.provider}/${request.runtime.model}, resolved ${effectiveRuntime.provider}/${effectiveRuntime.model}. Choose a supported model with configured credentials before running the eval.`)
      }
      // The production chat page consumes this seed through its normal send
      // path, including page attachments and turn/control-lease creation.
      if (request.seedPrompt?.trim()) deps.conversations.setPendingSeedForBrowserTab(chatTabId, request.seedPrompt)
      return {
        ok: true,
        browserTabId: chatTabId,
        sourceBrowserTabId: sourceTabId,
        conversationId: identity.conversation.id,
        scopeId: identity.scopeId,
        runtime: { provider: effectiveRuntime.provider, model: effectiveRuntime.model },
        surface: request.mode === 'split' ? 'chat-split' : 'chat-tab',
      }
    },
  }
}

export type RendererAgentHarnessBridge = ReturnType<typeof createRendererAgentHarnessBridge>

declare global {
  interface Window { __radiusAgentHarness?: RendererAgentHarnessBridge }
}

export function installRendererAgentHarnessBridge(): void {
  if (!window.browserShell.isAgentHarnessEnabled || window.__radiusAgentHarness) return
  window.__radiusAgentHarness = createRendererAgentHarnessBridge({
    snapshot: () => rendererNativeBrowserShellTabsBridgeStore.getSnapshot()?.source.getSnapshot(),
    openSplit: (snapshot, conversationId) => openPageChatSplit(snapshot, undefined, () => conversationId),
    conversations: rendererChatConversationService,
    runtime: rendererChatRuntimeService,
  })
}
