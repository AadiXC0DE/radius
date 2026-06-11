import type { AgentTabOwnership } from '@shared/tabs/agent-tabs'
import type { TabGroup, TabGroupMembershipTarget } from '@renderer/features/tabs/groups/tab-groups'

/**
 * What it takes to rebuild the group a claimed tab came from. Claiming the
 * only tab of a group empties it, and empty groups are pruned from both the
 * renderer model and the native strip — so by release time the
 * `previousMembership` groupId may name a group that no longer exists.
 */
export type AgentTabPreviousGroup = Pick<TabGroup, 'name' | 'kind' | 'collapsed' | 'pinned'>

export type AgentTabRecord = {
  ownership: AgentTabOwnership
  previousMembership: TabGroupMembershipTarget
  previousGroup: AgentTabPreviousGroup | null
  previousPinned: boolean
}

export class AgentTabsOwnershipStore {
  private readonly records = new Map<number, AgentTabRecord>()
  private readonly listeners = new Set<() => void>()
  private version = 0

  /**
   * External-store contract for React (useSyncExternalStore): ownership
   * mutations arrive from IPC command handling, outside any render, so
   * consumers that derive UI or persistence state from this store must
   * subscribe rather than read it as an unsynchronized side channel.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Monotonic change counter — the snapshot for useSyncExternalStore. */
  readonly getVersion = (): number => this.version

  get(tabId: number): AgentTabRecord | undefined {
    return this.records.get(tabId)
  }

  set(tabId: number, record: AgentTabRecord): void {
    this.records.set(tabId, record)
    this.notify()
  }

  delete(tabId: number): AgentTabRecord | undefined {
    const record = this.records.get(tabId)
    if (record !== undefined) {
      this.records.delete(tabId)
      this.notify()
    }
    return record
  }

  private notify(): void {
    this.version += 1
    for (const listener of [...this.listeners]) {
      listener()
    }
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
