import * as React from 'react'

import { agentTabsOwnershipStore } from './agent-tabs-ownership-store'

export function useAgentClaimedTabIds(): ReadonlySet<number> {
  const version = React.useSyncExternalStore(
    agentTabsOwnershipStore.subscribe,
    agentTabsOwnershipStore.getVersion,
  )

  return React.useMemo(() => {
    void version
    return agentTabsOwnershipStore.claimedTabIds()
  }, [version])
}
