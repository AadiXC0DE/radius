import type {
  TabHoverCardActionEvent,
  TabHoverCardController,
  TabHoverCardPayload,
  TabHoverCardShowAnchorRect,
} from '@renderer/features/tabs/runtime/tab-hover-card-controller'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import { isBookmarkableUrl } from '@renderer/features/bookmarks/lib/url'
import {
  canChatWithTab,
  dispatchTabHoverCardAction,
  isTabBookmarked,
  shouldDirectSplitOpenNewTab,
  SPLIT_MENU_HOVER_DELAY_MS,
  type HoverCardBookmarksHost,
} from '@renderer/features/tabs/lib/tab-hover-card-actions'
import {
  buildTabHoverCardPreviewItems,
  getTabHoverCardDisplayHost,
} from '@renderer/features/tabs/lib/tab-hover-card-preview-items'
import type { BrowserShellBrowserViewContext } from '@shared/chat/contracts'
import type { NativeBrowserShellIntent } from '@shared/native-shell/contracts'
import type { NativeBrowserShellTabsSourceSnapshot } from './native-browser-shell-tabs-source'
import type { NativeBrowserShellSplitMenuService } from './native-browser-shell-split-menu-service'

type HoverTabIntent = Extract<NativeBrowserShellIntent, { action: 'hover-tab' }>
type HoverCardTab = NativeBrowserShellTabsSourceSnapshot['tabs'][number]
type HoverCardActionPayload = Pick<
  TabHoverCardPayload,
  | 'onActionButton'
  | 'pinned'
  | 'resolveBookmarkFilled'
  | 'showBookmarkAction'
  | 'showChatAction'
>

export type NativeBrowserShellHoverCardActions = Pick<
  NativeBrowserShellTabsSourceSnapshot,
  | 'activeTabId'
  | 'getWebContentsById'
  | 'setActiveTab'
  | 'setTabPinned'
  | 'splitTabWithNewTab'
  | 'splitTabWithTab'
  | 'tabSlots'
  | 'tabs'
> & {
  openDocked: (
    seedPrompt?: string,
    browserTabId?: number | null,
    browserViewContext?: BrowserShellBrowserViewContext | null,
  ) => void
}

export type NativeBrowserShellHoverCardPresenter = Pick<
  TabHoverCardController,
  'hide' | 'requestShowAtRect' | 'scheduleHide'
> & {
  dispose: () => void
  start: () => void
}

export interface NativeBrowserShellHoverCardScheduler {
  clearTimer: (timer: ReturnType<typeof setTimeout>) => void
  reportError: (error: unknown) => void
  setTimer: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof setTimeout>
}

function createWindowNativeBrowserShellHoverCardScheduler(): NativeBrowserShellHoverCardScheduler {
  return {
    clearTimer: (timer) => clearTimeout(timer),
    reportError: (error) => console.error('[native-browser-shell] hover-card action failed', error),
    setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
  }
}

/**
 * Framework-independent hover-card coordinator for the native sidebar.
 *
 * It derives presentation from the latest Electron-backed tab projection and
 * forwards transient hover lifecycle to the existing native panel presenter.
 * It never owns or mutates committed tab, split, group, or selection state.
 */
export class NativeBrowserShellHoverCardService {
  private hoveredTabId: number | null = null
  private splitMenuTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly getActions: () => NativeBrowserShellHoverCardActions,
    private readonly presenter: NativeBrowserShellHoverCardPresenter,
    private readonly splitMenu: Pick<NativeBrowserShellSplitMenuService, 'dispose' | 'openAt'>,
    private readonly scheduler: NativeBrowserShellHoverCardScheduler =
      createWindowNativeBrowserShellHoverCardScheduler(),
  ) {}

  start(): void {
    this.presenter.start()
  }

  hover(intent: HoverTabIntent): void {
    const actions = this.getActions()
    const tab = actions.tabs.find((candidate) => candidate.tabId === intent.tabId)
    if (!tab) return
    this.hoveredTabId = tab.tabId

    const slot = actions.tabSlots.find((candidate) =>
      candidate.leaves.some((leaf) => leaf.tabId === intent.tabId),
    )
    const previewTabs = slot && slot.leaves.length > 1
      ? slot.leaves.flatMap((leaf) => {
          const candidate = actions.tabs.find((entry) => entry.tabId === leaf.tabId)
          return candidate ? [candidate] : []
        })
      : [tab]
    const stacked = previewTabs.length > 1

    this.presenter.requestShowAtRect(intent.anchorRect, {
      tabId: tab.tabId,
      title: getBrowserTabChromeTitle(tab),
      url: tab.url || '',
      displayHost: stacked ? undefined : getTabHoverCardDisplayHost(tab),
      favicon: tab.favicons[0],
      items: buildTabHoverCardPreviewItems(previewTabs, { includeDefaultRows: true }),
      placement: 'right',
      presentationTarget: 'native-shell-sidebar',
      ...this.getActionPayload(tab),
    })
  }

  leave(intent: Extract<NativeBrowserShellIntent, { action: 'leave-tab' }>): void {
    if (this.hoveredTabId !== intent.tabId) return
    this.hoveredTabId = null
    this.presenter.scheduleHide()
  }

  hide(): void {
    this.hoveredTabId = null
    this.clearSplitMenuTimer()
    this.presenter.hide()
  }

  dispose(): void {
    this.hoveredTabId = null
    this.clearSplitMenuTimer()
    this.presenter.dispose()
  }

  runAction(
    tabId: number,
    buttonId: 'comment' | 'split',
    anchorRect: TabHoverCardShowAnchorRect,
  ): void {
    const actions = this.getActions()
    const tab = actions.tabs.find((candidate) => candidate.tabId === tabId)
    if (!tab) return
    const event: TabHoverCardActionEvent = {
      action: 'click',
      anchorRect,
      anchorCoordinateSpace: 'view',
      buttonId,
      splitMenuPlacement: 'left',
      tabId,
    }
    this.handleActionButton(event)
  }

  private getActionPayload(tab: HoverCardTab): HoverCardActionPayload {
    const showBookmarkAction = isBookmarkableUrl(tab.url)
    return {
      onActionButton: this.handleActionButton,
      pinned: tab.pinned === true,
      showChatAction: canChatWithTab(tab),
      showBookmarkAction,
      resolveBookmarkFilled: showBookmarkAction
        ? () => isTabBookmarked(
            this.getActions().getWebContentsById(tab.tabId) as HoverCardBookmarksHost | null,
            tab,
          )
        : () => false,
    }
  }

  private readonly handleActionButton = (event: TabHoverCardActionEvent): void => {
    void dispatchTabHoverCardAction(event, {
      clearSplitMenuTimer: this.clearSplitMenuTimer,
      getTabs: () => this.getActions().tabs,
      getTabSlots: () => this.getActions().tabSlots,
      getWebContentsById: (tabId) => (
        this.getActions().getWebContentsById(tabId) as HoverCardBookmarksHost | null
      ),
      hideOpenSplitMenu: () => this.splitMenu.dispose(),
      openDocked: (...args) => this.getActions().openDocked(...args),
      scheduleSplitMenu: this.scheduleSplitMenu,
      setActiveTab: (tabId) => this.getActions().setActiveTab(tabId),
      setTabPinned: (tabId, pinned) => this.getActions().setTabPinned(tabId, pinned),
      splitSourceWithActiveTab: this.splitSourceWithActiveTab,
      splitSourceWithNewTab: this.splitSourceWithNewTab,
    }).catch(this.scheduler.reportError)
  }

  private readonly clearSplitMenuTimer = (): void => {
    if (this.splitMenuTimer === null) return
    this.scheduler.clearTimer(this.splitMenuTimer)
    this.splitMenuTimer = null
  }

  private readonly scheduleSplitMenu = (event: TabHoverCardActionEvent): void => {
    this.clearSplitMenuTimer()
    this.splitMenuTimer = this.scheduler.setTimer(() => {
      this.splitMenuTimer = null
      void this.splitMenu.openAt({
        anchorRect: event.anchorRect,
        coordinateSpace: event.anchorCoordinateSpace,
        includeCommands: false,
        placement: event.splitMenuPlacement,
        tabId: event.tabId,
      })
    }, SPLIT_MENU_HOVER_DELAY_MS)
  }

  private readonly splitSourceWithNewTab = async (sourceTabId: number): Promise<void> => {
    const actions = this.getActions()
    await actions.setActiveTab(sourceTabId)
    await actions.splitTabWithNewTab('right')
  }

  private readonly splitSourceWithActiveTab = async (sourceTabId: number): Promise<void> => {
    const actions = this.getActions()
    if (shouldDirectSplitOpenNewTab(sourceTabId, actions.tabSlots, actions.activeTabId)) {
      await this.splitSourceWithNewTab(sourceTabId)
      return
    }
    await actions.splitTabWithTab(sourceTabId, 'right')
  }
}
