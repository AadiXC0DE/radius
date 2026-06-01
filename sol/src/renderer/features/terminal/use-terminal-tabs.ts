import * as React from 'react'

import { DEFAULT_TERMINAL_INSTANCE_ID } from './terminal-constants'
import {
  createDefaultTerminalTabs,
  createTerminalInstanceId,
  getTerminalTabCloseState,
} from './terminal-tabs-state'
import type { TerminalTab } from './terminal-types'

interface UseTerminalTabsOptions {
  onClose: () => void
}

export function useTerminalTabs({
  onClose,
}: UseTerminalTabsOptions) {
  const nextTerminalOrdinalRef = React.useRef(2)
  const [tabs, setTabs] = React.useState<TerminalTab[]>(createDefaultTerminalTabs)
  const [activeInstanceId, setActiveInstanceId] = React.useState(DEFAULT_TERMINAL_INSTANCE_ID)

  const resetTerminalTabs = React.useCallback(() => {
    nextTerminalOrdinalRef.current = 2
    setTabs(createDefaultTerminalTabs())
    setActiveInstanceId(DEFAULT_TERMINAL_INSTANCE_ID)
  }, [])

  const handleNewTerminal = React.useCallback(() => {
    const ordinal = nextTerminalOrdinalRef.current++
    const instanceId = createTerminalInstanceId()
    setTabs((previous) => [...previous, { instanceId, ordinal }])
    setActiveInstanceId(instanceId)
  }, [])

  const closeTerminalTab = React.useCallback((
    tab: TerminalTab,
    stopTerminalInstance: (instanceId: string) => void,
  ) => {
    if (tabs.length <= 1) {
      onClose()
      return
    }

    stopTerminalInstance(tab.instanceId)

    setTabs((previous) => {
      const next = getTerminalTabCloseState(previous, activeInstanceId, tab.instanceId)
      if (next.activeInstanceId !== activeInstanceId) {
        setActiveInstanceId(next.activeInstanceId)
      }
      return next.tabs
    })
  }, [activeInstanceId, onClose, tabs.length])

  return {
    activeInstanceId,
    closeTerminalTab,
    handleNewTerminal,
    resetTerminalTabs,
    setActiveInstanceId,
    setTabs,
    tabs,
  }
}
