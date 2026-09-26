import * as React from 'react'

import { rendererAuthSessionStore } from '@renderer/features/auth/renderer-auth-session-store'
import { useChatPanelSurfaceState } from '@renderer/features/chat/context/chat-panel-context'
import { useBrowserShellBenchmarkBridge } from '@renderer/features/tabs/hooks/use-browser-shell-benchmark-bridge'
import { useBrowserTabRuntime } from '@renderer/features/tabs/hooks/use-browser-tab-runtime'

import { useBrowserWindowFramePresentation } from './browser-window-frame-presentation'

const CompatibilityAuthGate = React.lazy(async () => {
  const module = await import('./AuthGate')
  return { default: module.AuthGate }
})

function NativeAuthLoading() {
  return (
    <main className="radius-auth-splash" aria-label="Loading Radius Browser" aria-busy="true">
      <div className="radius-auth-splash__logo" aria-hidden="true" />
    </main>
  )
}

function NativeAuthBoundary({ children }: { children: React.ReactNode }) {
  const auth = React.useSyncExternalStore(
    rendererAuthSessionStore.subscribe,
    rendererAuthSessionStore.getSnapshot,
    rendererAuthSessionStore.getSnapshot,
  )

  React.useEffect(() => {
    rendererAuthSessionStore.start()
  }, [])

  if (auth.session.authenticated) return <>{children}</>
  if (auth.checking) return <NativeAuthLoading />
  return (
    <React.Suspense fallback={<NativeAuthLoading />}>
      <CompatibilityAuthGate>{children}</CompatibilityAuthGate>
    </React.Suspense>
  )
}

/**
 * Service-only renderer host for the AppKit browser window.
 *
 * AppKit owns persistent shell geometry and BrowserWindow now hosts sidechat in
 * a dedicated auxiliary WebContents. This root keeps browser/chat services
 * alive while contributing no visible chrome or content.
 */
function NativeBrowserContentHost() {
  const chatPanel = useChatPanelSurfaceState()
  const { frameStyle, privateBrowsing, windowContext } = useBrowserWindowFramePresentation()
  return (
    <div
      className="native-browser-content-host window-frame"
      data-app-mode={windowContext.mode}
      data-native-browser-content-host=""
      data-native-sidebar-mode="native"
      data-native-sidebar-reason="native-content-root"
      data-native-chat-panel-mode={chatPanel.mode}
      data-native-chat-surface-id={chatPanel.activeBrowserViewId
        ? `sidechat:${chatPanel.activeBrowserViewId}`
        : undefined}
      data-native-chat-conversation-id={chatPanel.activeConversationId ?? undefined}
      data-private-browsing={privateBrowsing ? 'true' : 'false'}
      style={frameStyle}
    >
    </div>
  )
}

function NativeBrowserRuntimeHost({ children }: { children: React.ReactNode }) {
  const { currentProfile, runtime } = useBrowserTabRuntime({
    compatibilityTabPresentation: false,
  })
  useBrowserShellBenchmarkBridge(runtime, {
    enabled: window.browserShell.isTestBridgeEnabled,
    currentProfileId: currentProfile?.id,
  })
  return <>{children}</>
}

export default function NativeBrowserHostApp() {
  return (
    <NativeAuthBoundary>
      <NativeBrowserRuntimeHost>
        <NativeBrowserContentHost />
      </NativeBrowserRuntimeHost>
    </NativeAuthBoundary>
  )
}
