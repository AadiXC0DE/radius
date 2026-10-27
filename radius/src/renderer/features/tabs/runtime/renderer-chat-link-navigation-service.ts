import type { ChatLinkNavigationTarget } from '@shared/chat/link-navigation'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  createChatLinkNavigationState,
  openChatLinkInTabs,
  type ChatLinkNavigationState,
} from '@renderer/features/tabs/lib/chat-link-navigation'
import type { WebContentsHandle } from './tab-manager'

type ChatLinkNavigationSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot'>

export interface RendererChatLinkNavigationBinding {
  source: ChatLinkNavigationSource
  createTabAfter: (
    url: string,
    sourceHandle: WebContentsHandle,
  ) => Promise<number | null>
  onCompanionNavigationError?: (error: unknown) => void
}

/**
 * Window-lifetime owner of chat-link companion routing.
 *
 * The service keeps only transient ownership/serialization state. Every open
 * re-reads Electron's current tab, group, and split snapshot before deciding
 * which authoritative tab transaction to run.
 */
export class RendererChatLinkNavigationService {
  private owner: object | null = null
  private binding: RendererChatLinkNavigationBinding | null = null
  private state: ChatLinkNavigationState = createChatLinkNavigationState()

  bind(owner: object, binding: RendererChatLinkNavigationBinding): void {
    if (this.owner !== owner || this.binding?.source !== binding.source) {
      this.state = createChatLinkNavigationState()
    }
    this.owner = owner
    this.binding = binding
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.owner = null
    this.binding = null
    this.state = createChatLinkNavigationState()
    return true
  }

  readonly openChatLink = (
    request: {
      sourceTabId: number
      target: ChatLinkNavigationTarget
    },
  ): Promise<number | null> => {
    const binding = this.binding
    if (!binding) return Promise.resolve(null)

    return openChatLinkInTabs(request, {
      get tabs() {
        return binding.source.getSnapshot().tabs
      },
      get tabGroups() {
        return binding.source.getSnapshot().tabGroups
      },
      get splitSlots() {
        return binding.source.getSnapshot().splitLayout.slots
      },
      getWebContentsById: (tabId) => (
        binding.source.getSnapshot().getWebContentsById(tabId)
      ),
      addTabToGroupRight: (groupId, url) => (
        binding.source.getSnapshot().addTabToGroupRight(groupId, url)
      ),
      createTabAfter: binding.createTabAfter,
      switchTab: (tabId, options) => (
        binding.source.getSnapshot().setActiveTab(tabId, options)
      ),
      splitTabWithTab: (tabId, direction, options) => (
        binding.source.getSnapshot().splitTabWithTab(tabId, direction, options)
      ),
      splitTabWithUrl: (url, direction, options) => (
        binding.source.getSnapshot().splitTabWithUrl(url, direction, options)
      ),
      onCompanionNavigationError: binding.onCompanionNavigationError,
    }, this.state)
  }
}

export const rendererChatLinkNavigationService =
  new RendererChatLinkNavigationService()
