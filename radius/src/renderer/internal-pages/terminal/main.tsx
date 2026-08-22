import { initSentryRenderer } from '@renderer/lib/observability/sentry-runtime'
import React from 'react'
import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'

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
import { TerminalTabsHeader } from '@renderer/features/terminal/terminal-tabs-header'
import { TerminalViewport } from '@renderer/features/terminal/terminal-viewport'
import type { TerminalTab } from '@renderer/features/terminal/terminal-types'
import {
  useConsumeTerminalFocusIntent,
  useTerminalFocusIntent,
} from '@renderer/features/terminal/use-terminal-focus-intent'
import { useTerminalTabReorder } from '@renderer/features/terminal/use-terminal-tab-reorder'
import { useTerminalTabs } from '@renderer/features/terminal/use-terminal-tabs'
import { useTerminalXtermViews } from '@renderer/features/terminal/use-terminal-xterm-views'
import { useContentViewPage } from '@renderer/lib/internal-pages/use-content-view-page'
import { SentryErrorBoundary } from '@renderer/lib/observability/SentryErrorBoundary'
import '@renderer/shared/styles/browser-shell.css'

initSentryRenderer()
registerInternalPageThemeBootstrap()
installRadiusCoreSurfaceBrowserShellShim()

function TerminalPage() {
  const payload = React.useMemo(() => parseTerminalPopoutPageUrl(window.location.href), [])
  const closeBrowserTabRef = React.useRef<() => void>(() => {})
  const commandRunningByInstanceIdRef = React.useRef<Record<string, boolean>>({})
  const postTerminalCommandRunningRef = React.useRef<(running: boolean) => void>(() => {})
  const displayTrackerRef = React.useRef(createTerminalDisplayTracker())
  const postTerminalDisplayRef = React.useRef<() => void>(() => {})
  const {
    requestTerminalFocus,
    terminalFocusRequestId,
  } = useTerminalFocusIntent()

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
    setActiveInstanceId,
    setTabs,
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
    runProjectScriptInTerminal,
    stopTerminalInstance,
  } = useTerminalXtermViews({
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
  const handleSelectTerminal = React.useCallback((instanceId: string) => {
    setActiveInstanceId(instanceId)
    requestTerminalFocus()
  }, [requestTerminalFocus, setActiveInstanceId])
  const {
    finishTabReorder,
    handleTerminalTabPointerDown,
    handleTerminalTabPointerMove,
    setTabElementRef,
    tabDragVisual,
    tabOrderKey,
  } = useTerminalTabReorder({
    setActiveInstanceId: handleSelectTerminal,
    setTabs,
    tabs,
  })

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
    'profiles:updated': ({ offTheRecord }) => {
      applyInternalPagePrivateState(offTheRecord === true)
    },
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
        onFullscreenTerminal={() => {}}
        onMinimizeTerminal={() => {}}
        onNewTerminal={handleNewTerminal}
        onOpenTerminalInSplit={() => {}}
        onRunProjectScript={(request) => {
          requestTerminalFocus()
          void runProjectScriptInTerminal(request, activeInstanceId).catch((error: unknown) => {
            console.warn('[terminal] failed to run project script:', error)
          })
        }}
        onSelectTerminal={handleSelectTerminal}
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
        projectPath={payload.projectPath}
      />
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
