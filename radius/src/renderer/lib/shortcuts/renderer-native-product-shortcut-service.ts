import type { RendererChatShellSnapshot } from '@renderer/features/chat/host/renderer-chat-shell-service'
import { rendererChatShellService } from '@renderer/features/chat/host/renderer-chat-shell-service'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import { buildSidebarGroupSectionMap } from '@renderer/features/tabs/lib/sidebar-sections'
import type { ActiveGuestFocusMode } from '@renderer/features/tabs/lib/active-guest-focus'
import { dispatchNewtabAttachProject } from '@renderer/features/tabs/internal-pages/newtab-events'
import {
  rendererProjectCommandService,
  type RendererProjectCommandPort,
} from '@renderer/features/tabs/runtime/renderer-project-command-service'
import {
  rendererTabContentRuntimeService,
} from '@renderer/features/tabs/runtime/renderer-tab-content-runtime-service'
import { parseChatPageUrl } from '@shared/chat/chat-url'
import { isNewtabUrl } from '@shared/internal-pages/urls'
import { openTerminalSplitDown } from '@renderer/features/terminal/open-terminal-split-down'
import { openPageChatSplit } from '@renderer/features/chat/open-page-chat-split'
import { rendererSiteToolbarService } from '@renderer/features/navigation/services/renderer-site-toolbar-service'
import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import {
  rendererBrowserShortcutRegistry,
  type RendererBrowserShortcutRegistry,
} from './renderer-browser-shortcut-registry'

const OWNED_SHORTCUTS = [
  'worktrees.new',
  'chat.attach-project',
  'chat.focus-composer',
  'chat.split-with-page',
  'terminal.split-down',
] as const satisfies readonly BrowserShortcutId[]

type OwnedShortcut = (typeof OWNED_SHORTCUTS)[number]

export interface RendererNativeProductShortcutRuntime {
  focusActiveTabSurfaceFromShortcut: (focusMode: ActiveGuestFocusMode) => boolean
}

export interface RendererNativeProductShortcutHost {
  dispatchAttachProject: (browserTabId: number) => void
  getProjectsById: () => RendererChatShellSnapshot['projectsById']
  reportFailure: (operation: BrowserShortcutId, error: unknown) => void
}

/**
 * Native-mode owner for project and internal-page keyboard policy.
 *
 * These commands previously lived only in TabsContextProvider. The service
 * resolves the latest authoritative tab snapshot at invocation time and then
 * delegates product mutations to the existing framework-independent command
 * services. It does not retain tab order, group membership, or selection.
 */
export class RendererNativeProductShortcutService {
  private readonly owner = {}
  private source: Pick<NativeBrowserShellTabsSource, 'getSnapshot'> | null = null
  private releases: Array<() => void> = []

  constructor(
    private readonly registry: Pick<RendererBrowserShortcutRegistry, 'register'>,
    private readonly runtime: RendererNativeProductShortcutRuntime,
    private readonly projects: Pick<
      RendererProjectCommandPort,
      'createWorktreeFromProjectSection'
    >,
    private readonly host: RendererNativeProductShortcutHost,
    private readonly openPageChat: typeof openPageChatSplit = openPageChatSplit,
    private readonly openSiteSettings: (tabId: number) => Promise<unknown> =
      (tabId) => rendererSiteToolbarService.openMenuFromShortcut(tabId),
  ) {}

  update(source: Pick<NativeBrowserShellTabsSource, 'getSnapshot'>): void {
    this.source = source
    if (this.releases.length > 0) return
    this.releases = OWNED_SHORTCUTS.map((id) => (
      this.registry.register(id, this.owner, () => this.execute(id))
    ))
  }

  stop(): void {
    this.source = null
    for (const release of this.releases.splice(0)) release()
  }

  private execute(id: OwnedShortcut): void {
    const snapshot = this.source?.getSnapshot()
    if (!snapshot) return
    const activeTabId = snapshot.activeTabId
    const activeTab = activeTabId === null
      ? null
      : snapshot.tabs.find((tab) => tab.tabId === activeTabId) ?? null

    switch (id) {
      case 'chat.split-with-page':
        this.runAsync(id, this.openPageChat(snapshot))
        return
      case 'terminal.split-down':
        this.runAsync(id, openTerminalSplitDown(snapshot, {
          readProject: projectId => this.host.getProjectsById()[projectId],
        }))
        return
      case 'worktrees.new': {
        if (!activeTab) return
        const activeGroup = snapshot.tabGroups.find((group) => (
          group.tabIds.includes(activeTab.tabId)
        ))
        if (!activeGroup) return
        const projectSection = buildSidebarGroupSectionMap({
          groups: snapshot.tabGroups,
          projectsById: this.host.getProjectsById(),
        }).get(activeGroup.id)
        if (!projectSection) return
        this.runAsync(id, this.projects.createWorktreeFromProjectSection(projectSection))
        return
      }
      case 'chat.attach-project':
        if (!activeTab || !isNewtabUrl(activeTab.url)) return
        this.host.dispatchAttachProject(activeTab.tabId)
        return
      case 'chat.focus-composer':
        if (!activeTab) return
        if (!isNewtabUrl(activeTab.url) && parseChatPageUrl(activeTab.url) === null) {
          this.runAsync(id, this.openSiteSettings(activeTab.tabId))
          return
        }
        this.runtime.focusActiveTabSurfaceFromShortcut('chat-composer')
    }
  }

  private runAsync(id: BrowserShortcutId, operation: Promise<unknown>): void {
    void operation.catch((error) => this.host.reportFailure(id, error))
  }
}

export const rendererNativeProductShortcutService =
  new RendererNativeProductShortcutService(
    rendererBrowserShortcutRegistry,
    rendererTabContentRuntimeService,
    rendererProjectCommandService,
    {
      dispatchAttachProject: (browserTabId) => {
        dispatchNewtabAttachProject({ browserTabId })
      },
      getProjectsById: () => rendererChatShellService.getSnapshot().projectsById,
      reportFailure: (operation, error) => {
        console.error(`[browser-shortcuts] ${operation} failed`, error)
      },
    },
  )
