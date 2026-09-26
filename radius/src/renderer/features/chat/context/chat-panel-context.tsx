import * as React from 'react'

import {
  useBrowserShellChatHost,
} from '../host/browser-shell-chat-host'
import { rendererChatShellService } from '../host/renderer-chat-shell-service'

// Layout modes for the host-level chat surface. The chat surface lives in
// the renderer (App.tsx tree) so it can survive contentview navigation and
// transition between fullscreen (covers the browser pane) and docked (sits
// to the right of the browser pane) without unmounting React state.
export type ChatPanelMode = 'closed' | 'fullscreen' | 'docked'

export function ChatPanelProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}

export function useChatPanel() {
  const host = useBrowserShellChatHost()
  return {
    activeBrowserTabId: host.activeBrowserTabId,
    activeBrowserViewId: host.activeBrowserViewContext?.id ?? null,
    modeByBrowserViewId: host.modeByBrowserViewId,
    modeByBrowserTabId: host.modeByBrowserTabId,
    pendingSeedByBrowserTabId: host.pendingSeedByBrowserTabId,
    mode: host.mode,
    pendingSeed: host.pendingSeed,
    activeConversation: host.activeConversation,
    setActiveBrowserTabId: host.setActiveBrowserTabId,
    openFullscreen: host.openFullscreen,
    openDocked: host.openDocked,
    dockToSide: host.dockToSide,
    expandToFullscreen: host.expandToFullscreen,
    close: host.close,
    clearPendingSeed: host.clearPendingSeed,
  }
}

export function useChatPanelSurfaceState() {
  const panelState = React.useSyncExternalStore(
    rendererChatShellService.subscribe,
    rendererChatShellService.getSnapshot,
    rendererChatShellService.getSnapshot,
  )
  const close = rendererChatShellService.close
  return React.useMemo(
    () => ({
      activeBrowserTabId: panelState.activeBrowserTabId,
      activeBrowserViewId: panelState.activeBrowserViewId,
      activeConversationId: panelState.activeConversationId,
      mode: panelState.mode,
      close,
    }),
    [
      close,
      panelState.activeBrowserTabId,
      panelState.activeBrowserViewId,
      panelState.activeConversationId,
      panelState.mode,
    ],
  )
}
