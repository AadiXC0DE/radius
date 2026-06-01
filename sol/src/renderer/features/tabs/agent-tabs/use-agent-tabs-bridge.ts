import * as React from 'react'

import { AgentTabsOwnershipStore } from './agent-tabs-ownership-store'
import {
  AgentTabsRendererService,
  type AgentTabsRuntime,
} from './agent-tabs-renderer-service'

export type { AgentTabsRuntime } from './agent-tabs-renderer-service'

export function useAgentTabsBridge(runtime: AgentTabsRuntime): void {
  const runtimeRef = React.useRef(runtime)
  const ownershipRef = React.useRef<AgentTabsOwnershipStore | null>(null)
  const serviceRef = React.useRef<AgentTabsRendererService | null>(null)
  const subscribePopupOpened = runtime.subscribePopupOpened

  runtimeRef.current = runtime

  if (!ownershipRef.current) {
    ownershipRef.current = new AgentTabsOwnershipStore()
  }
  if (!serviceRef.current) {
    serviceRef.current = new AgentTabsRendererService(
      () => runtimeRef.current,
      ownershipRef.current,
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
