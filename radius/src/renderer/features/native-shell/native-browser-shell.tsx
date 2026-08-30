import * as React from 'react'

import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import {
  consumeAddressBarFocusIntent,
  peekAddressBarFocusIntent,
  subscribeAddressBarFocusIntent,
} from '@renderer/features/navigation/lib/address-bar-focus-intent'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import { useAppearance } from '@renderer/shared/hooks/use-appearance'
import { resolveProfileColor } from '@shared/profiles/palette'
import {
  NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH,
  NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT,
  type NativeBrowserShellIntent,
  type NativeBrowserShellState,
} from '@shared/native-shell/contracts'

function createShellId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `native-browser-shell:${crypto.randomUUID()}`
  }
  return `native-browser-shell:${Date.now()}:${Math.random().toString(36).slice(2)}`
}

interface NativeBrowserShellProps {
  onUnavailable: (reason: string) => void
}

export function NativeBrowserShell({ onUnavailable }: NativeBrowserShellProps) {
  const {
    tabs,
    activeTabId,
    activeWebContents,
    addTab,
    removeTab,
    setActiveTab,
    loadAddress,
    goBack,
    goForward,
    reload,
  } = useTabs()
  const currentProfile = useCurrentProfile()
  const { isDark } = useAppearance()
  const shellIdRef = React.useRef(createShellId())
  const viewportRef = React.useRef<ElectronWebContentsViewport | null>(null)
  const legacyViewportRef = React.useRef<ContentViewElement | null>(null)
  const [legacyViewport, setLegacyViewport] = React.useState<ContentViewElement | null>(null)
  const [usesLegacyViewport, setUsesLegacyViewport] = React.useState(false)
  const shownRef = React.useRef(false)
  const unavailableRef = React.useRef(false)

  const setLegacyViewportNode = React.useCallback((node: ContentViewElement | null) => {
    legacyViewportRef.current = node
    setLegacyViewport(node)
  }, [])

  const focusActiveViewport = React.useCallback(() => {
    if (viewportRef.current) {
      viewportRef.current.focus()
      return
    }
    legacyViewportRef.current?.focusGuest?.()
  }, [])

  const reportUnavailable = React.useCallback(
    (reason: string) => {
      if (unavailableRef.current) return
      unavailableRef.current = true
      onUnavailable(reason)
    },
    [onUnavailable],
  )

  const state = React.useMemo<NativeBrowserShellState>(() => {
    const profileColor = resolveProfileColor(currentProfile)
    return {
      shellId: shellIdRef.current,
      profileName: currentProfile?.name || 'Profile',
      accentColor: profileColor.hex,
      dark: isDark,
      activeTabId,
      activeUrl: activeWebContents?.url ?? '',
      canGoBack: activeWebContents?.canGoBack === true,
      canGoForward: activeWebContents?.canGoForward === true,
      loading: activeWebContents?.loading === true,
      tabs: tabs.map((tab) => ({
        tabId: tab.tabId,
        title: getBrowserTabChromeTitle(tab),
        url: tab.url,
        active: tab.tabId === activeTabId,
        pinned: tab.pinned,
        loading: tab.loading,
      })),
    }
  }, [activeTabId, activeWebContents, currentProfile, isDark, tabs])
  const latestStateRef = React.useRef(state)
  latestStateRef.current = state

  const actionsRef = React.useRef({
    activeTabId,
    addTab,
    removeTab,
    setActiveTab,
    loadAddress,
    goBack,
    goForward,
    reload,
  })
  actionsRef.current = {
    activeTabId,
    addTab,
    removeTab,
    setActiveTab,
    loadAddress,
    goBack,
    goForward,
    reload,
  }

  React.useLayoutEffect(() => {
    const namespace = window.webContents
    if (!namespace || typeof namespace.createViewport !== 'function') {
      setUsesLegacyViewport(true)
      return
    }
    let viewport: ElectronWebContentsViewport
    try {
      viewport = namespace.createViewport()
    } catch (error) {
      console.warn(
        '[native-browser-shell] standalone viewport unavailable; using contentview compatibility path',
        error,
      )
      setUsesLegacyViewport(true)
      return
    }
    viewportRef.current = viewport
    viewport.setCornerRadii({ topLeft: 8 })

    const syncBounds = () => {
      viewport.setBounds({
        x: NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH,
        y: NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT,
        width: Math.max(0, window.innerWidth - NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH),
        height: Math.max(0, window.innerHeight - NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT),
      })
    }
    syncBounds()
    window.addEventListener('resize', syncBounds)
    return () => {
      window.removeEventListener('resize', syncBounds)
      viewport.destroy()
      viewportRef.current = null
    }
  }, [reportUnavailable])

  React.useLayoutEffect(() => {
    if (!legacyViewport) return
    legacyViewport.setFirstMouseBehavior?.('focus-and-forward')
    return () => {
      try {
        if (legacyViewport.getBoundWebContentsId?.()) {
          void legacyViewport.unbindWebContents()
        }
      } catch {
        // The custom element may already have torn down its native viewport.
      }
    }
  }, [legacyViewport])

  React.useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      if (!legacyViewport) return
      if (!activeWebContents || activeWebContents.isDestroyed) {
        if (legacyViewport.getBoundWebContentsId?.()) {
          void legacyViewport.unbindWebContents()
        }
        return
      }
      let cancelled = false
      try {
        void legacyViewport.bindWebContents(activeWebContents).catch((error) => {
          if (!cancelled) {
            reportUnavailable(error instanceof Error ? error.message : String(error))
          }
        })
      } catch (error) {
        reportUnavailable(error instanceof Error ? error.message : String(error))
      }
      return () => {
        cancelled = true
      }
    }
    if (!activeWebContents || activeWebContents.isDestroyed) {
      viewport.setVisible(false)
      if (viewport.boundWebContentsId !== null) viewport.unbind()
      return
    }

    let cancelled = false
    viewport.setVisible(true)
    void viewport.bind(activeWebContents)
      .then((result) => {
        if (cancelled || result.success) return
        reportUnavailable(result.error || 'Failed to bind the active browser tab.')
      })
      .catch((error) => {
        if (!cancelled) {
          reportUnavailable(error instanceof Error ? error.message : String(error))
        }
      })
    return () => {
      cancelled = true
    }
  }, [activeWebContents, legacyViewport, reportUnavailable])

  React.useEffect(() => {
    if (unavailableRef.current) return
    const shellId = shellIdRef.current
    const handleIntent = (intent: NativeBrowserShellIntent) => {
      if (intent.shellId !== shellId) return
      const actions = actionsRef.current
      switch (intent.action) {
        case 'activate-tab':
          void actions.setActiveTab(intent.tabId).then(focusActiveViewport)
          break
        case 'close-tab':
          void actions.removeTab(intent.tabId).then(focusActiveViewport)
          break
        case 'new-tab':
          void actions.addTab()
          break
        case 'go-back':
          actions.goBack({ tabId: actions.activeTabId })
          break
        case 'go-forward':
          actions.goForward({ tabId: actions.activeTabId })
          break
        case 'reload':
        case 'stop':
          actions.reload({ tabId: actions.activeTabId })
          break
        case 'navigate':
          void actions
            .loadAddress(intent.value, { tabId: actions.activeTabId })
            .then(focusActiveViewport)
          break
      }
    }

    const unsubscribe = window.browserShell.onNativeBrowserShellIntent(handleIntent)
    let cancelled = false
    void window.browserShell.showNativeBrowserShell(state)
      .then((shown) => {
        if (cancelled) return
        shownRef.current = shown
        if (!shown) {
          reportUnavailable('The native browser shell could not attach to this window.')
          return
        }
        void window.browserShell.updateNativeBrowserShell(latestStateRef.current)
      })
      .catch((error) => {
        if (!cancelled) {
          reportUnavailable(error instanceof Error ? error.message : String(error))
        }
      })

    return () => {
      cancelled = true
      unsubscribe()
      shownRef.current = false
      void window.browserShell.hideNativeBrowserShell(shellId)
    }
    // The initial snapshot is followed by the update effect below. Recreating
    // the native hierarchy for every tab mutation would disrupt AppKit focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusActiveViewport])

  React.useEffect(() => {
    if (unavailableRef.current || !shownRef.current) return
    void window.browserShell.updateNativeBrowserShell(state)
  }, [state])

  React.useEffect(() => {
    const focusAddress = async (requestId?: number) => {
      if (unavailableRef.current || !shownRef.current) return false
      const focused = await window.browserShell.focusNativeBrowserShellAddress(shellIdRef.current)
      if (focused && typeof requestId === 'number') {
        consumeAddressBarFocusIntent(activeTabId, requestId)
      }
      return focused
    }
    const consumePendingFocus = () => {
      const intent = peekAddressBarFocusIntent()
      if (!intent || intent.targetTabId !== activeTabId) return
      void focusAddress(intent.requestId)
    }
    const handleFocusActiveAddressBar = (event: Event) => {
      const targetTabId = (event as CustomEvent<{ targetTabId?: number }>).detail?.targetTabId
      if (typeof targetTabId === 'number' && targetTabId !== activeTabId) return
      void focusAddress()
    }

    const unsubscribe = subscribeAddressBarFocusIntent(consumePendingFocus)
    window.addEventListener('browser-shell:focus-active-address-bar', handleFocusActiveAddressBar)
    consumePendingFocus()
    return () => {
      unsubscribe()
      window.removeEventListener('browser-shell:focus-active-address-bar', handleFocusActiveAddressBar)
    }
  }, [activeTabId])

  if (usesLegacyViewport) {
    return (
      <contentview
        ref={setLegacyViewportNode}
        webcontents-only=""
        firstmousebehavior="focus-and-forward"
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH,
          top: NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT,
          width: `calc(100vw - ${NATIVE_BROWSER_SHELL_SIDEBAR_WIDTH}px)`,
          height: `calc(100vh - ${NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT}px)`,
          display: activeWebContents && !activeWebContents.isDestroyed ? 'block' : 'none',
          borderTopLeftRadius: 8,
        }}
      />
    )
  }

  return <div className="h-full w-full bg-transparent" aria-hidden="true" />
}
