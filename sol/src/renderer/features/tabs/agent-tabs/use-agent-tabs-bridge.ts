import * as React from 'react'

import { agentTabsOwnershipStore } from './agent-tabs-ownership-store'
import {
  AgentTabsRendererService,
  type AgentTabsRuntime,
} from './agent-tabs-renderer-service'

export type { AgentTabsRuntime } from './agent-tabs-renderer-service'

export function useAgentTabsBridge(runtime: AgentTabsRuntime): void {
  const runtimeRef = React.useRef(runtime)
  const serviceRef = React.useRef<AgentTabsRendererService | null>(null)
  const subscribePopupOpened = runtime.subscribePopupOpened

  // Latest-ref update in an effect, not during render: a discarded render
  // (StrictMode/concurrent) must not leave runtime state that never committed
  // visible to IPC command handling. Commands only arrive after the
  // subscription effect below runs, so post-commit freshness is sufficient.
  React.useEffect(() => {
    runtimeRef.current = runtime
  })

  if (!serviceRef.current) {
    serviceRef.current = new AgentTabsRendererService(
      () => runtimeRef.current,
      agentTabsOwnershipStore,
    )
  }

  React.useEffect(() => {
    const service = serviceRef.current
    if (!service) return undefined
    return window.browserShell.agentTabs.onCommand((command) => service.handleCommand(command))
  }, [])

  React.useEffect(() => {
    const service = serviceRef.current
    if (!service) return undefined
    return subscribePopupOpened((event) => service.handlePopupOpened(event))
  }, [subscribePopupOpened])
}
