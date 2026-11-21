import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'

import { CHAT_PAGE } from '@shared/internal-pages/contracts/chat'
import { parseTerminalPopoutPageUrl } from '@shared/internal-pages/urls'
import type { BrowserShellTerminalSnapshot } from '@shared/terminal/contracts'
import {
  applyInternalPagePrivateState,
  applyInternalPageAppearance,
  registerInternalPageThemeBootstrap,
} from '@renderer/lib/internal-pages/theme'
import { installRadiusCoreSurfaceBrowserShellShim } from '@renderer/features/radius-core-surfaces/browser-shell-shim'
import {
  createTerminalDisplayTracker,
  EMPTY_TERMINAL_TAB_DISPLAY,
} from '@renderer/features/terminal/terminal-display-tracker'
import { buildTerminalPageTabsKey } from '@renderer/features/terminal/terminal-session-keys'
import { TerminalViewport } from '@renderer/features/terminal/terminal-viewport'
import { applyTerminalProfileColor } from '@renderer/features/terminal/terminal-theme'
import type { TerminalTab } from '@renderer/features/terminal/terminal-types'
import {
  useConsumeTerminalFocusIntent,
  useTerminalFocusIntent,
} from '@renderer/features/terminal/use-terminal-focus-intent'
import { useTerminalTabs } from '@renderer/features/terminal/use-terminal-tabs'
import { useTerminalPageFocus } from '@renderer/features/terminal/use-terminal-page-focus'
import { useTerminalViews } from '@renderer/features/terminal/use-terminal-views'
import { useContentViewPage } from '@renderer/lib/internal-pages/use-content-view-page'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()
registerInternalPageThemeBootstrap()
installRadiusCoreSurfaceBrowserShellShim()

function applyTerminalProfileState({ colorHex, offTheRecord }: { colorHex?: unknown; offTheRecord?: unknown }) {
  applyTerminalProfileColor(document, colorHex)
  applyInternalPagePrivateState(offTheRecord === true)
}

window.contentViewPage?.onMessage('profiles:updated', (payload) => {
  if (payload && typeof payload === 'object') applyTerminalProfileState(payload)
})

function TerminalPage() {
  const payload = React.useMemo(() => parseTerminalPopoutPageUrl(window.location.href), [])
  const closeBrowserTabRef = React.useRef<() => void>(() => {})
  const commandRunningByInstanceIdRef = React.useRef<Record<string, boolean>>({})
  const postTerminalCommandRunningRef = React.useRef<(running: boolean) => void>(() => {})
  const displayTrackerRef = React.useRef(createTerminalDisplayTracker())
  const postTerminalDisplayRef = React.useRef<() => void>(() => {})
  const {
    cancelTerminalFocus,
    requestTerminalFocus,
    terminalFocusRequestId,
  } = useTerminalFocusIntent()
  useTerminalPageFocus({
    enabled: Boolean(payload),
    requestFocus: requestTerminalFocus,
    cancelFocus: cancelTerminalFocus,
  })

  const initialInstanceId = payload?.terminalInstanceId ?? ''
  const tabsKey = React.useMemo(() => {
    if (!payload) return 'terminal-page:unavailable'
    return buildTerminalPageTabsKey({
      scopeId: payload.scopeId,
      conversationId: payload.conversationId,
      projectPath: payload.projectPath,
      terminalInstanceId: payload.terminalInstanceId,
    })
  }, [payload])
  const {
    activeInstanceId,
    closeTerminalTab,
    handleNewTerminal: createTerminal,
    tabs,
  } = useTerminalTabs({
    initialInstanceId,
    initialTabsEntry: payload?.terminalTabs,
    tabsKey,
    onClose: () => closeBrowserTabRef.current(),
  })
  const handleTerminalSnapshotChange = React.useCallback((
    snapshot: BrowserShellTerminalSnapshot | null,
    instanceId: string,
  ) => {
    if (displayTrackerRef.current.update(instanceId, snapshot)) {
      postTerminalDisplayRef.current()
    }

    const commandRunning = snapshot?.commandRunning === true
    const current = commandRunningByInstanceIdRef.current
    if (current[instanceId] === commandRunning) return

    const next = {
      ...current,
      [instanceId]: commandRunning,
    }
    commandRunningByInstanceIdRef.current = next
    postTerminalCommandRunningRef.current(Object.values(next).some(Boolean))
  }, [])
  const {
    focusTerminalInstance,
    getTerminalContainerRef,
    interruptTerminalInstance,
    pasteIntoTerminalInstance,
    stopTerminalInstance,
  } = useTerminalViews({
    activeInstanceId,
    allowHomeDirectory: payload?.allowHomeDirectory,
    browserTabId: payload?.ownerBrowserTabId ?? undefined,
    conversationId: payload?.conversationId ?? '',
    isOpen: Boolean(payload),
    projectLabel: payload?.projectLabel,
    projectPath: payload?.projectPath,
    automationContext: payload ? {
      groupId: payload.automationGroupId ?? undefined,
      tabId: payload.ownerBrowserTabId ? `tab_${payload.ownerBrowserTabId}` : undefined,
    } : undefined,
    retentionScope: 'radius-core-extension:terminal',
    scopeId: payload?.scopeId ?? '',
    onSnapshotChange: handleTerminalSnapshotChange,
  })
  const focusActiveTerminal = React.useCallback(
    () => focusTerminalInstance(activeInstanceId),
    [activeInstanceId, focusTerminalInstance],
  )
  useConsumeTerminalFocusIntent({
    focus: focusActiveTerminal,
    focusRequestId: terminalFocusRequestId,
    ready: Boolean(payload && activeInstanceId),
  })

  const handleFocusTerminal = React.useCallback(() => {
    requestTerminalFocus()
  }, [requestTerminalFocus])
  const handleNewTerminal = React.useCallback(() => {
    createTerminal()
    requestTerminalFocus()
  }, [createTerminal, requestTerminalFocus])

  const handleCloseTerminalTab = React.useCallback((tab: TerminalTab) => {
    const shouldRefocusTerminal = tab.instanceId === activeInstanceId && tabs.length > 1
    closeTerminalTab(tab, stopTerminalInstance)
    if (shouldRefocusTerminal) requestTerminalFocus()
  }, [activeInstanceId, closeTerminalTab, requestTerminalFocus, stopTerminalInstance, tabs.length])
  const closeActiveTerminalTab = React.useCallback(() => {
    const activeTab = tabs.find((tab) => tab.instanceId === activeInstanceId)
    if (!activeTab) return
    handleCloseTerminalTab(activeTab)
  }, [activeInstanceId, handleCloseTerminalTab, tabs])
  const interruptActiveTerminalCommand = React.useCallback(() => {
    const commandRunningByInstanceId = commandRunningByInstanceIdRef.current
    const targetInstanceId = commandRunningByInstanceId[activeInstanceId] === true
      ? activeInstanceId
      : Object.entries(commandRunningByInstanceId).find(([, running]) => running)?.[0]
    if (!targetInstanceId) return
    interruptTerminalInstance(targetInstanceId)
  }, [activeInstanceId, interruptTerminalInstance])

  const { post } = useContentViewPage(CHAT_PAGE, {
    'theme:changed': (appearance) => {
      applyInternalPageAppearance(appearance)
    },
    'profiles:updated': applyTerminalProfileState,
    'terminal:new-tab': () => {
      handleNewTerminal()
    },
    'terminal:close-tab': () => {
      closeActiveTerminalTab()
    },
    'terminal:focus': () => {
      handleFocusTerminal()
    },
    'terminal:interrupt-command': () => {
      interruptActiveTerminalCommand()
    },
  })
  closeBrowserTabRef.current = () => {
    post('terminal:close-browser-tab', {})
  }
  postTerminalCommandRunningRef.current = (running) => {
    post('terminal:command-running-changed', { running })
  }
  postTerminalDisplayRef.current = () => {
    // A popout terminal tab always owns its tab's identity.
    const display = displayTrackerRef.current.displayFor(activeInstanceId, true)
    if (!displayTrackerRef.current.shouldPublish(display)) return
    post('terminal:display-changed', display)
  }

  React.useEffect(() => {
    // Listeners are installed by useContentViewPage before this effect. A split
    // pane can finish loading after the host's initial appearance publication.
    post('terminal:ready', {})
  }, [post])

  React.useEffect(() => {
    postTerminalDisplayRef.current()
  }, [activeInstanceId])

  React.useEffect(() => {
    post('terminal:command-running-changed', {
      running: Object.values(commandRunningByInstanceIdRef.current).some(Boolean),
    })
    return () => {
      post('terminal:command-running-changed', { running: false })
      post('terminal:display-changed', EMPTY_TERMINAL_TAB_DISPLAY)
    }
  }, [post])

  if (!payload) {
    return (
      <section className="terminal-surface terminal-page flex h-full items-center justify-center text-sm">
        Terminal session unavailable.
      </section>
    )
  }

  const canStartTerminal = Boolean(payload.projectPath?.trim() || payload.allowHomeDirectory)
  return (
    <section
      aria-label="Terminal"
      className="terminal-surface terminal-page flex h-full min-h-0 flex-col overflow-hidden"
      onPointerDownCapture={handleFocusTerminal}
      onFocusCapture={handleFocusTerminal}
    >
      <TerminalViewport
        activeInstanceId={activeInstanceId}
        canStartTerminal={canStartTerminal}
        onFocusTerminal={handleFocusTerminal}
        onPasteText={pasteIntoTerminalInstance}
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
