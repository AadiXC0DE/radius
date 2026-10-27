import {
  resolveChatLinkNavigationTarget,
  type ChatLinkNavigationTarget,
} from '@shared/chat/link-navigation'
import { flattenLeaves, type TabSlotNode } from './tab-slots'
import { parseCodexSubagentPageUrl } from '@shared/chat/chat-url'

interface ChatLinkTab {
  tabId: number
}

interface ChatLinkTabGroup {
  id: string
  tabIds: readonly number[]
}

interface ChatLinkSplitSlot {
  root: TabSlotNode
}

interface ChatLinkWebContents {
  readonly url?: string
  loadURL: (url: string) => unknown
}

export interface ChatLinkCompanionOwnership {
  tabId: number
  lastRoutedUrl: string
}

export interface ChatLinkNavigationState {
  readonly ownedCompanionBySourceTabId: Map<number, ChatLinkCompanionOwnership>
  readonly pendingOpenBySourceTabId: Map<number, Promise<number | null>>
}

export function createChatLinkNavigationState(): ChatLinkNavigationState {
  return {
    ownedCompanionBySourceTabId: new Map(),
    pendingOpenBySourceTabId: new Map(),
  }
}

export interface OpenChatLinkInTabsDeps<Handle extends ChatLinkWebContents> {
  tabs: readonly ChatLinkTab[]
  tabGroups: readonly ChatLinkTabGroup[]
  splitSlots: readonly ChatLinkSplitSlot[]
  getWebContentsById: (tabId: number) => Handle | null
  addTabToGroupRight: (groupId: string, url: string) => Promise<number | null>
  createTabAfter: (url: string, sourceHandle: Handle) => Promise<number | null>
  switchTab: (tabId: number, options: { focusedCellId: string }) => Promise<unknown>
  splitTabWithTab: (tabId: number, direction: 'right', options: { anchorTabId: number }) => Promise<void>
  splitTabWithUrl: (
    url: string,
    direction: 'right',
    options: { anchorTabId: number },
  ) => Promise<number | null>
  onCompanionNavigationError?: (error: unknown) => void
}

function routedUrlKey(rawUrl: string | undefined, fallbackUrl: string): string {
  const url = rawUrl?.trim() || fallbackUrl
  return resolveChatLinkNavigationTarget(url)?.url ?? url
}

async function performChatLinkOpen<Handle extends ChatLinkWebContents>(
  request: {
    sourceTabId: number
    target: ChatLinkNavigationTarget
  },
  deps: OpenChatLinkInTabsDeps<Handle>,
  state: ChatLinkNavigationState,
): Promise<number | null> {
  const { sourceTabId, target } = request
  const sourceTab = deps.tabs.find((tab) => tab.tabId === sourceTabId) ?? null
  const sourceHandle = deps.getWebContentsById(sourceTabId)
  if (!sourceTab || !sourceHandle) return null

  if (target.kind === 'external-tab') {
    const sourceGroup = deps.tabGroups.find((group) => group.tabIds.includes(sourceTabId)) ?? null
    if (sourceGroup) return deps.addTabToGroupRight(sourceGroup.id, target.url)
    return deps.createTabAfter(target.url, sourceHandle)
  }

  const subagent = parseCodexSubagentPageUrl(target.url)
  if (subagent) {
    // Each child is a durable native tab, never the replaceable file/diff companion.
    // Resolve from live URLs so reload, restored tabs, and user navigation work alike.
    const existing = deps.tabs.find(tab => {
      const route = parseCodexSubagentPageUrl(deps.getWebContentsById(tab.tabId)?.url)
      return route?.conversationId === subagent.conversationId && route.threadId === subagent.threadId
    })
    if (existing) {
      if (existing.tabId === sourceTabId) return existing.tabId
      const sourceSlot = deps.splitSlots.find(slot => flattenLeaves(slot.root).some(leaf => leaf.tabId === sourceTabId))
      const leaf = sourceSlot && flattenLeaves(sourceSlot.root).find(leaf => leaf.tabId === existing.tabId)
      if (leaf) await deps.switchTab(existing.tabId, { focusedCellId: leaf.id })
      else await deps.splitTabWithTab(existing.tabId, 'right', { anchorTabId: sourceTabId })
      return existing.tabId
    }
    return deps.splitTabWithUrl(target.url, 'right', { anchorTabId: sourceTabId })
  }

  const ownedCompanion = state.ownedCompanionBySourceTabId.get(sourceTabId) ?? null
  if (ownedCompanion) {
    const sourceSlot = deps.splitSlots.find((slot) =>
      flattenLeaves(slot.root).some((leaf) => leaf.tabId === sourceTabId)
    ) ?? null
    const companionLeaf = sourceSlot
      ? flattenLeaves(sourceSlot.root).find((leaf) => leaf.tabId === ownedCompanion.tabId) ?? null
      : null
    const companionHandle = companionLeaf
      ? deps.getWebContentsById(companionLeaf.tabId)
      : null
    const companionCurrentUrl = companionHandle?.url?.trim() ?? ''
    // A user navigation repurposes the pane. URL equality is checked against
    // the last completed router-owned navigation before any destructive load.
    const companionStillOwned = companionCurrentUrl.length > 0 &&
      routedUrlKey(companionCurrentUrl, companionCurrentUrl) === ownedCompanion.lastRoutedUrl
    if (companionLeaf && companionHandle && companionStillOwned) {
      await deps.switchTab(companionLeaf.tabId, { focusedCellId: companionLeaf.id })
      try {
        await Promise.resolve(companionHandle.loadURL(target.url))
        state.ownedCompanionBySourceTabId.set(sourceTabId, {
          tabId: companionLeaf.tabId,
          lastRoutedUrl: routedUrlKey(companionHandle.url, target.url),
        })
      } catch (error) {
        state.ownedCompanionBySourceTabId.delete(sourceTabId)
        deps.onCompanionNavigationError?.(error)
        return null
      }
      return companionLeaf.tabId
    }
    state.ownedCompanionBySourceTabId.delete(sourceTabId)
  }

  const companionTabId = await deps.splitTabWithUrl(target.url, 'right', { anchorTabId: sourceTabId })
  if (companionTabId !== null) {
    const companionHandle = deps.getWebContentsById(companionTabId)
    state.ownedCompanionBySourceTabId.set(sourceTabId, {
      tabId: companionTabId,
      lastRoutedUrl: routedUrlKey(companionHandle?.url, target.url),
    })
  }
  return companionTabId
}

export function openChatLinkInTabs<Handle extends ChatLinkWebContents>(
  request: {
    sourceTabId: number
    target: ChatLinkNavigationTarget
  },
  deps: OpenChatLinkInTabsDeps<Handle>,
  state: ChatLinkNavigationState,
): Promise<number | null> {
  // Sequence opens from the same source so a second click observes the split
  // and ownership produced by the first instead of racing another creation.
  const previousOpen = state.pendingOpenBySourceTabId.get(request.sourceTabId) ?? null
  const open = previousOpen
    ? previousOpen.catch(() => null).then(() => performChatLinkOpen(request, deps, state))
    : performChatLinkOpen(request, deps, state)
  state.pendingOpenBySourceTabId.set(request.sourceTabId, open)
  void open.finally(() => {
    if (state.pendingOpenBySourceTabId.get(request.sourceTabId) === open) {
      state.pendingOpenBySourceTabId.delete(request.sourceTabId)
    }
  }).catch(() => {})
  return open
}
