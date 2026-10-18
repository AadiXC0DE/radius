import * as React from 'react'
import { LayoutGroup } from 'framer-motion'
import { Maximize2, Minimize2, Plus, X } from 'lucide-react'

import Tooltip from '@renderer/components/native-tooltip'
import { SplitTabIcon } from '@renderer/features/tabs/components/tabs-split-icon'

import { TerminalTabItem } from './terminal-tab-item'
import type {
  TerminalTab,
  TerminalTabDragVisual,
} from './terminal-types'
import type { ProjectSettingsState } from '@shared/project-settings/contracts'

interface TerminalTabsHeaderProps {
  activeInstanceId: string
  canStartTerminal: boolean
  layoutGroupId: string
  isFullscreen?: boolean
  onCloseTerminalTab: (tab: TerminalTab) => void
  onFullscreenTerminal: (instanceId: string) => void
  onMinimizeTerminal: () => void
  onNewTerminal: () => void
  onOpenTerminalInSplit: (instanceId: string) => void
  onRunProjectScript?: (request: { kind: 'run'; scriptId?: string }) => void
  onSelectTerminal: (instanceId: string) => void
  onTabPointerCancel: () => void
  onTabPointerDown: (tab: TerminalTab, event: React.PointerEvent<HTMLDivElement>) => void
  onTabPointerMove: (event: Pick<PointerEvent, 'clientX'>) => void
  onTabPointerUp: () => void
  setTabElementRef: (instanceId: string, element: HTMLDivElement | null) => void
  showFullscreenButton?: boolean
  showMinimizeButton?: boolean
  showSplitButton?: boolean
  tabDragVisual: TerminalTabDragVisual | null
  tabOrderKey: string
  tabs: readonly TerminalTab[]
  title: string
  projectPath?: string | null
}

export function TerminalTabsHeader({
  activeInstanceId,
  canStartTerminal,
  isFullscreen = false,
  layoutGroupId,
  onCloseTerminalTab,
  onFullscreenTerminal,
  onMinimizeTerminal,
  onNewTerminal,
  onOpenTerminalInSplit,
  onRunProjectScript,
  onSelectTerminal,
  onTabPointerCancel,
  onTabPointerDown,
  onTabPointerMove,
  onTabPointerUp,
  setTabElementRef,
  showFullscreenButton = true,
  showMinimizeButton = true,
  showSplitButton = true,
  tabDragVisual,
  tabOrderKey,
  tabs,
  title,
  projectPath,
}: TerminalTabsHeaderProps) {
  const showActions = showFullscreenButton || showSplitButton || showMinimizeButton
  const [projectScripts, setProjectScripts] = React.useState<ProjectSettingsState['scripts'] | null>(null)

  React.useEffect(() => {
    const normalizedProjectPath = projectPath?.trim()
    if (!normalizedProjectPath || !onRunProjectScript) {
      setProjectScripts(null)
      return undefined
    }
    let disposed = false
    let loadRevision = 0
    const load = () => {
      const revision = ++loadRevision
      void window.browserShell.projectSettings.get({ projectPath: normalizedProjectPath }).then((response) => {
        if (!disposed && revision === loadRevision) {
          setProjectScripts(response.success ? response.snapshot.effective.scripts : null)
        }
      }).catch(() => {
        if (!disposed && revision === loadRevision) setProjectScripts(null)
      })
    }
    load()
    const unsubscribe = window.browserShell.projectSettings.onChanged(() => load())
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [onRunProjectScript, projectPath])

  const hasProjectScripts = Boolean(projectScripts?.runScripts.length)

  return (
    <header className="flex h-10 shrink-0 items-center gap-1.5 bg-white px-1.5 dark:bg-neutral-950">
      <div className="flex min-w-0 items-center gap-1.5" role="tablist" aria-label="Project terminals">
        <LayoutGroup id={layoutGroupId}>
          {tabs.map((tab) => (
            <TerminalTabItem
              key={tab.instanceId}
              tab={tab}
              title={title}
              isActive={tab.instanceId === activeInstanceId}
              dragVisual={tabDragVisual}
              tabOrderKey={tabOrderKey}
              onCloseTerminalTab={onCloseTerminalTab}
              onSelectTerminal={onSelectTerminal}
              onTabPointerCancel={onTabPointerCancel}
              onTabPointerDown={onTabPointerDown}
              onTabPointerMove={onTabPointerMove}
              onTabPointerUp={onTabPointerUp}
              setTabElementRef={setTabElementRef}
            />
          ))}
        </LayoutGroup>
      </div>
      <Tooltip title="New terminal">
        <button
          type="button"
          className="flex size-7 shrink-0 items-center justify-center rounded-full text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-40 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
          aria-label="New terminal"
          onClick={onNewTerminal}
          disabled={!canStartTerminal}
        >
          <Plus className="size-4" />
        </button>
      </Tooltip>
      {hasProjectScripts ? (
        <select
          aria-label="Run project script"
          className="h-7 max-w-32 shrink-0 rounded-md border border-neutral-200 bg-white px-2 text-xs text-neutral-600 outline-none hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-900"
          value=""
          onChange={(event) => {
            const value = event.currentTarget.value
            if (value.startsWith('run:')) onRunProjectScript?.({ kind: 'run', scriptId: value.slice(4) })
          }}
        >
          <option value="" disabled>Run…</option>
          {projectScripts?.runScripts.map((script) => (
            <option key={script.id} value={`run:${script.id}`}>{script.name}</option>
          ))}
        </select>
      ) : null}
      {showActions ? (
        <div className="ml-auto flex items-center gap-1">
          {showFullscreenButton ? (
            <Tooltip title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}>
              <button
                type="button"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                onClick={() => onFullscreenTerminal(activeInstanceId)}
              >
                {isFullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
              </button>
            </Tooltip>
          ) : null}
          {showSplitButton ? (
            <Tooltip title="Open in split tab">
              <button
                type="button"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                aria-label="Open in split tab"
                onClick={() => onOpenTerminalInSplit(activeInstanceId)}
              >
                <SplitTabIcon className="size-4" />
              </button>
            </Tooltip>
          ) : null}
          {showMinimizeButton ? (
            <Tooltip title="Minimize terminal">
              <button
                type="button"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                aria-label="Minimize terminal"
                onClick={onMinimizeTerminal}
              >
                <X className="size-4" />
              </button>
            </Tooltip>
          ) : null}
        </div>
      ) : null}
    </header>
  )
}
