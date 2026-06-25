import * as React from 'react'

import {
  type TerminalDockTabsEntry,
  updateTerminalDockTabs,
  useTerminalDockTabs,
} from './terminal-dock-store'
import {
  createTerminalInstanceId,
  getTerminalTabCloseState,
} from './terminal-tabs-state'
import type { TerminalTab } from './terminal-types'

interface UseTerminalTabsOptions {
  initialInstanceId?: string
  initialTabsEntry?: TerminalDockTabsEntry | null
  /** scope:conversation:project key — see `buildTerminalDockTabsKey`. */
  tabsKey: string
  onClose: () => void
}

/**
 * Terminal tab list backed by the persistent dock store, so the tab
 * set and active selection survive the dock unmounting on browser-tab
 * switches. Keyed per project, which also covers the old
 * reset-on-project-change effect: a new project reads a fresh default
 * entry.
 */
export function useTerminalTabs({
  initialInstanceId,
  initialTabsEntry,
  tabsKey,
  onClose,
}: UseTerminalTabsOptions) {
  const { tabs, activeInstanceId, nextOrdinal } = useTerminalDockTabs(
    tabsKey,
    initialInstanceId,
    initialTabsEntry,
  )

  const setActiveInstanceId = React.useCallback((action: React.SetStateAction<string>) => {
    updateTerminalDockTabs(tabsKey, (current) => ({
      ...current,
      activeInstanceId: typeof action === 'function' ? action(current.activeInstanceId) : action,
    }), initialInstanceId, initialTabsEntry)
  }, [initialInstanceId, initialTabsEntry, tabsKey])

  const setTabs = React.useCallback((action: React.SetStateAction<TerminalTab[]>) => {
    updateTerminalDockTabs(tabsKey, (current) => ({
      ...current,
      tabs: typeof action === 'function' ? action(current.tabs) : action,
    }), initialInstanceId, initialTabsEntry)
  }, [initialInstanceId, initialTabsEntry, tabsKey])

  const handleNewTerminal = React.useCallback(() => {
    const instanceId = createTerminalInstanceId()
    updateTerminalDockTabs(tabsKey, (current) => ({
      tabs: [...current.tabs, { instanceId, ordinal: current.nextOrdinal }],
      activeInstanceId: instanceId,
      nextOrdinal: current.nextOrdinal + 1,
    }), initialInstanceId, initialTabsEntry)
  }, [initialInstanceId, initialTabsEntry, tabsKey])

  const closeTerminalTab = React.useCallback((
    tab: TerminalTab,
    stopTerminalInstance: (instanceId: string) => void,
  ) => {
    let shouldCloseDock = false
    let terminalToStop: string | null = null
    updateTerminalDockTabs(tabsKey, (current) => {
      const closingTabExists = current.tabs.some((candidate) => candidate.instanceId === tab.instanceId)
      if (!closingTabExists) return current
      const next = getTerminalTabCloseState(current.tabs, current.activeInstanceId, tab.instanceId)
      if (next.shouldHide) {
        shouldCloseDock = true
        return current
      }
      terminalToStop = tab.instanceId
      return {
        ...current,
        tabs: next.tabs,
        activeInstanceId: next.activeInstanceId,
      }
    }, initialInstanceId, initialTabsEntry)
    if (terminalToStop) stopTerminalInstance(terminalToStop)
    if (shouldCloseDock) onClose()
  }, [initialInstanceId, initialTabsEntry, onClose, tabsKey])

  return {
    activeInstanceId,
    closeTerminalTab,
    handleNewTerminal,
    nextOrdinal,
    setActiveInstanceId,
    setTabs,
    tabs,
  }
}
