import type { AgentTabOwnership } from '@shared/tabs/agent-tabs'
import type { TabGroupMembershipTarget } from '@renderer/features/tabs/groups/tab-groups'

export type AgentTabRecord = {
  ownership: AgentTabOwnership
  previousMembership: TabGroupMembershipTarget
  previousPinned: boolean
}

export class AgentTabsOwnershipStore {
  private readonly records = new Map<number, AgentTabRecord>()

  get(tabId: number): AgentTabRecord | undefined {
    return this.records.get(tabId)
  }

  set(tabId: number, record: AgentTabRecord): void {
    this.records.set(tabId, record)
  }

  delete(tabId: number): AgentTabRecord | undefined {
    const record = this.records.get(tabId)
    this.records.delete(tabId)
    return record
  }

  ownership(tabId: number): AgentTabOwnership | null {
    return this.records.get(tabId)?.ownership ?? null
  }

  /** Tab ids of agent-OWNED tabs — excluded from session persistence. */
  ownedTabIds(): Set<number> {
    const owned = new Set<number>()
    for (const [tabId, record] of this.records) {
      if (record.ownership === 'owned') owned.add(tabId)
    }
    return owned
  }
}

/**
 * One store per renderer window. A singleton (rather than per-hook instance)
 * so session persistence can consult agent ownership without inverting the
 * runtime → agent-tabs dependency.
 */
export const agentTabsOwnershipStore = new AgentTabsOwnershipStore()
