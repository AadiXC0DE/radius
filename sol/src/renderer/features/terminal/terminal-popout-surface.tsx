import * as React from 'react'
import '@xterm/xterm/css/xterm.css'

import type { TerminalPopoutPageUrlPayload } from '@shared/internal-pages/urls'
import type { BrowserShellTerminalSnapshot } from '@shared/terminal/contracts'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'
import { deriveTerminalTabDisplayMetadataForPayload } from '@renderer/features/tabs/lib/terminal-tab-display-title'

import { TerminalViewport } from './terminal-viewport'
import { useTerminalXtermViews } from './use-terminal-xterm-views'

interface TerminalPopoutSurfaceProps {
  browserTabId: number
  payload: TerminalPopoutPageUrlPayload
}

export function TerminalPopoutSurface({
  browserTabId,
  payload,
}: TerminalPopoutSurfaceProps) {
  const activeInstanceId = payload.terminalInstanceId
  const { setTabDisplayMetadata } = useTabs()
  const [terminalSnapshot, setTerminalSnapshot] = React.useState<BrowserShellTerminalSnapshot | null>(null)
  const handleSnapshotChange = React.useCallback((
    snapshot: BrowserShellTerminalSnapshot | null,
    instanceId: string,
  ) => {
    if (instanceId === activeInstanceId) setTerminalSnapshot(snapshot)
  }, [activeInstanceId])
  const {
    focusTerminalInstance,
    getTerminalContainerRef,
  } = useTerminalXtermViews({
    activeInstanceId,
    allowHomeDirectory: payload.allowHomeDirectory,
    browserTabId,
    conversationId: payload.conversationId,
    isOpen: true,
    onSnapshotChange: handleSnapshotChange,
    projectLabel: payload.projectLabel,
    projectPath: payload.projectPath,
    retentionScope: `popout:${browserTabId}`,
    scopeId: payload.scopeId,
  })

  React.useEffect(() => {
    setTabDisplayMetadata(
      browserTabId,
      deriveTerminalTabDisplayMetadataForPayload(payload, {
        cwd: terminalSnapshot?.cwd,
        sessionProjectPath: terminalSnapshot?.projectPath,
      }),
    )
  }, [browserTabId, payload, setTabDisplayMetadata, terminalSnapshot?.cwd, terminalSnapshot?.projectPath])

  const handleFocusTerminal = React.useCallback(() => {
    window.requestAnimationFrame(() => {
      focusTerminalInstance(activeInstanceId)
    })
  }, [activeInstanceId, focusTerminalInstance])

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
