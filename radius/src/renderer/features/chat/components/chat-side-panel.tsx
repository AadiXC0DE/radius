import * as React from 'react'
import { Maximize2, SquarePen, X } from 'lucide-react'

import { useChatConversations } from '@renderer/features/chat/context/chat-conversations-context'
import { useChatPanel } from '@renderer/features/chat/context/chat-panel-context'
import { ChatSurface } from '@renderer/features/chat/components/chat-surface'
import { CHAT_SURFACE_CONTENT_FADE_DURATION_MS } from '@renderer/features/chat/components/chat-surface-layout'
import { stopBrowserShellChatSession } from '@renderer/features/chat/host/hooks/use-browser-shell-chat-session'
import {
  ProjectGitDiffDockLayout,
  ProjectGitDiffDockProvider,
} from '@renderer/features/project-git/diff/components/project-git-diff-dock'
import { DEFAULT_CHAT_CHROME_TITLE } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  useActiveBrowserViewContext,
  useTabsFrameActions,
} from '@renderer/features/tabs/context/tabs-context'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'
import {
  WEBSITE_KEYBINDING_EVENT,
  type WebsiteKeybindingEventDetail,
} from '@renderer/lib/shortcuts/keybindings-state'

import { hasActiveChatTurn } from '@renderer/features/chat/transport/active-chat-turns'

import {
  resolveChatSidePanelTargetContext,
  shouldCloseChatPanelForWebsiteKeybinding,
} from './chat-side-panel.helpers'
import { HeaderActionButton } from './header-action-button'

/**
 * Host-level chat panel rendered next to <BrowserFrame> inside
 * `.window-content`. The parent `TwoPaneLayout` owns width and drag
 * persistence; this panel always fills that right-hand shell:
 *   - closed     → not rendered (caller branches earlier)
 *   - fullscreen → flex-1 so it consumes the remaining space (browser pane
 *                  is hidden via display:none in the parent layout)
 *   - docked     → resizable right side panel; browser visible to the left.
 *
 * The actual chat surface is mounted once and persists across mode changes
 * so streaming state and scroll position survive the layout transition.
 *
 * Header chrome mirrors the desktop app's side-chat top row so the docked
 * panel feels consistent with Radius's side chat: same size-8 hit
 * target, rounded-md corners, theme-token colors, and native tooltip on
 * the close button.
 */
export function ChatSidePanel() {
  const { mode, activeBrowserTabId, activeConversation, close } = useChatPanel()
  const activeBrowserViewContext = useActiveBrowserViewContext()
  const { openChatSplit } = useTabsFrameActions()
  const {
    projectsById,
    tabExtrasById,
    clearPendingSeedForBrowserTab,
    createConversationForBrowserView,
  } = useChatConversations()
  useBrowserShortcut('chat.close-side-panel', close)
  const [isNewChatFading, setIsNewChatFading] = React.useState(false)
  const newChatTimerRef = React.useRef<number | null>(null)
  const newChatTransitionRef = React.useRef(false)
  const targetContext = React.useMemo(
    () => resolveChatSidePanelTargetContext({
      activeBrowserTabId,
      activeConversation,
      projectsById,
      tabExtrasById,
    }),
    [activeBrowserTabId, activeConversation, projectsById, tabExtrasById],
  )

  const clearNewChatTimer = React.useCallback(() => {
    if (newChatTimerRef.current !== null) {
      window.clearTimeout(newChatTimerRef.current)
      newChatTimerRef.current = null
    }
    newChatTransitionRef.current = false
  }, [])

  const resetNewChatTransition = React.useCallback(() => {
    clearNewChatTimer()
    setIsNewChatFading(false)
  }, [clearNewChatTimer])

  React.useEffect(() => clearNewChatTimer, [clearNewChatTimer])

  React.useEffect(() => {
    if (mode === 'closed') resetNewChatTransition()
  }, [mode, resetNewChatTransition])

  const handleNewChatClick = React.useCallback(() => {
    if (newChatTransitionRef.current) return

    const freshBrowserViewContext = activeBrowserViewContext ?? activeConversation?.browserViewContext ?? null
    const targetBrowserTabId = freshBrowserViewContext?.focusedBrowserTabId ??
      freshBrowserViewContext?.visibleBrowserTabIds[0] ??
      targetContext.targetBrowserTabId
    if (targetBrowserTabId === null) return
    const targetTabExtras = tabExtrasById[targetBrowserTabId] ?? targetContext.targetTabExtras
    const {
      persistenceRootPath,
      projectLabel,
      projectPath,
    } = targetContext

    if (activeConversation) {
      stopBrowserShellChatSession(
        activeConversation.scopeId,
        activeConversation.conversation.id,
        projectPath,
        { showStoppedNotice: false },
      )
    }

    newChatTransitionRef.current = true
    setIsNewChatFading(true)

    newChatTimerRef.current = window.setTimeout(() => {
      newChatTimerRef.current = null
      clearPendingSeedForBrowserTab(targetBrowserTabId)
      createConversationForBrowserView({
        browserTabId: targetBrowserTabId,
        profileId: targetTabExtras?.profileId,
        projectPath,
        projectLabel,
        browsingSessionId: targetTabExtras?.browsingSessionId,
        persistenceRootPath,
        label: DEFAULT_CHAT_CHROME_TITLE,
      }, freshBrowserViewContext, 'docked')

      const finishTransition = () => {
        newChatTransitionRef.current = false
        setIsNewChatFading(false)
      }
      window.requestAnimationFrame(finishTransition)
    }, CHAT_SURFACE_CONTENT_FADE_DURATION_MS)
  }, [
    activeBrowserViewContext,
    activeConversation,
    clearPendingSeedForBrowserTab,
    createConversationForBrowserView,
    tabExtrasById,
    targetContext,
  ])

  const handleExpandChatClick = React.useCallback(async () => {
    if (!activeConversation) return
    const chatTabId = await openChatSplit({
      browserTabId: activeConversation.browserTabId,
      chatId: activeConversation.conversation.id,
      direction: 'right',
    })
    if (chatTabId !== null) close()
  }, [activeConversation, close, openChatSplit])

  const activeConversationIdRef = React.useRef<string | null>(null)
  activeConversationIdRef.current = activeConversation?.conversation.id ?? null

  React.useEffect(() => {
    if (mode === 'closed') return
    window.browserShell.setChatPanelEscapeShortcutActive(true)

    const closeForEscape = (defaultPrevented: boolean) => {
      if (defaultPrevented) return
      close()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape'
        || event.defaultPrevented
        || event.metaKey
        || event.ctrlKey
        || event.altKey
        || event.shiftKey
      ) {
        return
      }

      event.preventDefault()
      closeForEscape(false)
    }

    const handleWebsiteKeybinding = (event: Event) => {
      const detail = (event as CustomEvent<WebsiteKeybindingEventDetail>).detail
      if (!detail) return
      const shouldClose = shouldCloseChatPanelForWebsiteKeybinding({
        accelerator: detail.accelerator,
        defaultPrevented: Boolean(detail.defaultPrevented),
        conversationTurnActive: hasActiveChatTurn(activeConversationIdRef.current),
      })
      if (!shouldClose) return
      closeForEscape(false)
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener(WEBSITE_KEYBINDING_EVENT, handleWebsiteKeybinding)
    return () => {
      window.browserShell.setChatPanelEscapeShortcutActive(false)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener(WEBSITE_KEYBINDING_EVENT, handleWebsiteKeybinding)
    }
  }, [close, mode])

  if (mode === 'closed') {
    return null
  }

  const isDocked = mode === 'docked'
  const sideChatSurfaceId = activeConversation?.browserViewContext
    ? `sidechat:${activeConversation.browserViewContext.id}`
    : undefined
  const chatSurface = (
    <ChatSurface
      presentation="fullscreen"
      fadeOutContent={isNewChatFading}
      showBranchControls={false}
      surfaceId={sideChatSurfaceId}
    />
  )

  return (
    <div
      data-browser-shell-chat-panel
      className="browser-shell-chat-panel relative flex h-full flex-col overflow-hidden"
      style={{
        width: '100%',
        flex: isDocked ? '0 0 auto' : '1 1 0%',
        minWidth: 0,
        background: 'var(--pane-bg-solid, var(--window-c-bg-base, #fff))',
      }}
    >
      {isDocked ? (
        <div
          className="w-full shrink-0 border-b transition-all duration-200 ease-in-out"
          style={{
            borderColor: 'var(--pane-bg-solid, var(--window-c-bg-base, #fff))',
            background: 'var(--theme-surface-chrome)',
          }}
        >
          <div className="flex h-[37px] items-center gap-1 pl-2 pr-1">
            <HeaderActionButton
              title="New chat"
              icon={<SquarePen className="size-[18px]" />}
              onClick={handleNewChatClick}
            />
            <div className="flex-1" />
            <HeaderActionButton
              title="Expand chat"
              icon={<Maximize2 className="size-[18px]" />}
              onClick={() => { void handleExpandChatClick() }}
            />
            <HeaderActionButton
              title="Close chat"
              icon={<X className="size-[18px]" />}
              onClick={close}
            />
          </div>
        </div>
      ) : (
        <div className="pointer-events-none absolute right-2 top-2 z-20">
          <div className="pointer-events-auto">
            <HeaderActionButton
              title="Close chat"
              icon={<X className="size-[18px]" />}
              onClick={close}
            />
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-hidden">
        {!isDocked && activeConversation ? (
          <ProjectGitDiffDockProvider
            browserTabId={activeConversation.browserTabId}
            enabled={Boolean(targetContext.diffProjectPath)}
            projectPath={targetContext.diffProjectPath}
            projectLabel={targetContext.diffProjectLabel}
            surface="side-panel"
          >
            <ProjectGitDiffDockLayout>
              {chatSurface}
            </ProjectGitDiffDockLayout>
          </ProjectGitDiffDockProvider>
        ) : (
          chatSurface
        )}
      </div>
    </div>
  )
}
