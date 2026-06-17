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
import { installSolCoreBrowserShellShim } from '../sol-core-api/browser-shell-shim'
import { TerminalViewport } from '@renderer/features/terminal/terminal-viewport'
import { useTerminalXtermViews } from '@renderer/features/terminal/use-terminal-xterm-views'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()
registerInternalPageThemeBootstrap()
installSolCoreBrowserShellShim()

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

  const activeInstanceId = payload?.terminalInstanceId ?? ''
  const {
    focusTerminalInstance,
    getTerminalContainerRef,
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

  const handleFocusTerminal = React.useCallback(() => {
    if (!activeInstanceId) return
    window.requestAnimationFrame(() => {
      focusTerminalInstance(activeInstanceId)
    })
  }, [activeInstanceId, focusTerminalInstance])

  if (!payload) {
    return (
      <section className="flex h-full items-center justify-center bg-white text-sm text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400">
        Terminal session unavailable.
      </section>
    )
  }

  const canStartTerminal = Boolean(payload.projectPath?.trim() || payload.allowHomeDirectory)
  return (
    <section
      aria-label="Terminal"
      className="flex h-full min-h-0 flex-col overflow-hidden bg-white dark:bg-neutral-950"
      onPointerDownCapture={handleFocusTerminal}
      onFocusCapture={handleFocusTerminal}
    >
      <TerminalViewport
        activeInstanceId={activeInstanceId}
        canStartTerminal={canStartTerminal}
        onFocusTerminal={handleFocusTerminal}
        getTerminalContainerRef={getTerminalContainerRef}
        tabs={[{ instanceId: activeInstanceId, ordinal: 1 }]}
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
