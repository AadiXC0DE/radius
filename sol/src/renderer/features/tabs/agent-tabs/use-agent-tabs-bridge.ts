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

  runtimeRef.current = runtime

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
