import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'

import { parseTerminalPopoutPageUrl } from '@shared/internal-pages/urls'
import {
  applyInternalPagePrivateState,
  applyInternalPageTheme,
  registerInternalPageThemeBootstrap,
} from '@renderer/lib/internal-pages/theme'
import { installSolCoreSurfaceBrowserShellShim } from '@renderer/features/sol-core-surfaces/browser-shell-shim'
import { buildTerminalDockTabsKey } from '@renderer/features/terminal/terminal-session-keys'
import { TerminalTabsHeader } from '@renderer/features/terminal/terminal-tabs-header'
import { TerminalViewport } from '@renderer/features/terminal/terminal-viewport'
import type { TerminalTab } from '@renderer/features/terminal/terminal-types'
import { useTerminalTabReorder } from '@renderer/features/terminal/use-terminal-tab-reorder'
import { useTerminalTabs } from '@renderer/features/terminal/use-terminal-tabs'
import { useTerminalXtermViews } from '@renderer/features/terminal/use-terminal-xterm-views'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()
registerInternalPageThemeBootstrap()
installSolCoreSurfaceBrowserShellShim()

function TerminalPage() {
  const payload = React.useMemo(() => parseTerminalPopoutPageUrl(window.location.href), [])
  React.useEffect(() => {
    const bridge = window.contentViewPage
    if (!bridge) return undefined
    const offTheme = bridge.onMessage('theme:changed', (rawPayload) => {
      const payload = rawPayload as { theme?: unknown }
      if (payload.theme === 'light' || payload.theme === 'dark') {
        applyInternalPageTheme(payload.theme)
      }
    })
    const offProfiles = bridge.onMessage('profiles:updated', (rawPayload) => {
      const payload = rawPayload as { offTheRecord?: unknown }
      applyInternalPagePrivateState(payload.offTheRecord === true)
    })
    return () => {
      offTheme()
      offProfiles()
    }
  }, [])

  const initialInstanceId = payload?.terminalInstanceId ?? ''
  const tabsKey = React.useMemo(() => {
    if (!payload) return 'terminal-page:unavailable'
    return [
      'terminal-page',
      buildTerminalDockTabsKey({
        scopeId: payload.scopeId,
        conversationId: payload.conversationId,
        projectPath: payload.projectPath,
      }),
      payload.terminalInstanceId,
    ].join(':')
  }, [payload])
  const {
    activeInstanceId,
    closeTerminalTab,
    handleNewTerminal,
    setActiveInstanceId,
    setTabs,
    tabs,
  } = useTerminalTabs({
    initialInstanceId,
    tabsKey,
    onClose: () => {},
  })
  const {
    focusTerminalInstance,
    getTerminalContainerRef,
    stopTerminalInstance,
  } = useTerminalXtermViews({
    activeInstanceId,
    allowHomeDirectory: payload?.allowHomeDirectory,
    conversationId: payload?.conversationId ?? '',
    isOpen: Boolean(payload),
    projectLabel: payload?.projectLabel,
    projectPath: payload?.projectPath,
    retentionScope: 'sol-core-extension:terminal',
    scopeId: payload?.scopeId ?? '',
  })
  const {
    finishTabReorder,
    handleTerminalTabPointerDown,
    handleTerminalTabPointerMove,
    setTabElementRef,
    tabDragVisual,
    tabOrderKey,
  } = useTerminalTabReorder({
    setActiveInstanceId,
    setTabs,
    tabs,
  })

  const handleFocusTerminal = React.useCallback(() => {
    if (!activeInstanceId) return
    window.requestAnimationFrame(() => {
      focusTerminalInstance(activeInstanceId)
    })
  }, [activeInstanceId, focusTerminalInstance])

  const handleCloseTerminalTab = React.useCallback((tab: TerminalTab) => {
    closeTerminalTab(tab, stopTerminalInstance)
  }, [closeTerminalTab, stopTerminalInstance])

  if (!payload) {
    return (
      <section className="flex h-full items-center justify-center bg-white text-sm text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400">
        Terminal session unavailable.
      </section>
    )
  }

  const canStartTerminal = Boolean(payload.projectPath?.trim() || payload.allowHomeDirectory)
  const title = payload.projectLabel?.trim() ||
    (payload.projectPath ? payload.projectPath.split('/').filter(Boolean).at(-1) ?? 'Project' : 'Home')
  return (
    <section
      aria-label="Terminal"
      className="flex h-full min-h-0 flex-col overflow-hidden bg-white dark:bg-neutral-950"
      onPointerDownCapture={handleFocusTerminal}
      onFocusCapture={handleFocusTerminal}
    >
      <TerminalTabsHeader
        activeInstanceId={activeInstanceId}
        canStartTerminal={canStartTerminal}
        layoutGroupId={`terminal-page-${payload.scopeId}-${payload.conversationId}-terminal-tabs`}
        onCloseTerminalTab={handleCloseTerminalTab}
        onMinimizeTerminal={() => {}}
        onNewTerminal={handleNewTerminal}
        onOpenTerminalInSplit={() => {}}
        onPopOutTerminal={() => {}}
        onSelectTerminal={setActiveInstanceId}
        onTabPointerCancel={finishTabReorder}
        onTabPointerDown={handleTerminalTabPointerDown}
        onTabPointerMove={handleTerminalTabPointerMove}
        onTabPointerUp={finishTabReorder}
        setTabElementRef={setTabElementRef}
        showFullscreenButton={false}
        showMinimizeButton={false}
        showSplitButton={false}
        tabDragVisual={tabDragVisual}
        tabOrderKey={tabOrderKey}
        tabs={tabs}
        title={title}
      />
      <TerminalViewport
        activeInstanceId={activeInstanceId}
        canStartTerminal={canStartTerminal}
        onFocusTerminal={handleFocusTerminal}
        onTerminalFocusChange={(focused) => {
          window.contentViewPage?.postMessage('terminal:focus-changed', { focused })
        }}
        getTerminalContainerRef={getTerminalContainerRef}
        tabs={tabs}
      />
    </section>
  )
}

const rootElement = document.getElementById('app')
if (!rootElement) throw new Error('Missing terminal app root')
createRoot(rootElement).render(
  <SentryErrorBoundary boundaryName="terminal-internal-page">
    <TerminalPage />
  </SentryErrorBoundary>,
)
