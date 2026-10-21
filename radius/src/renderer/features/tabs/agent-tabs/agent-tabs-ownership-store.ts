import type { RadiusAgentHostBrowserHarnessControlLease } from '@shared/agent-runtime/agent-host-contracts'
import type { AgentTabControlState, AgentTabOwnership } from '@shared/tabs/agent-tabs'

export type AgentTabRecord = {
  ownership: AgentTabOwnership
  groupTitle?: string
  controlState?: AgentTabControlState
  controlLease?: RadiusAgentHostBrowserHarnessControlLease
}

export class AgentTabsOwnershipStore {
  private readonly records = new Map<number, Map<string, AgentTabRecord>>()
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

  get(tabId: number, ownerId?: string): AgentTabRecord | undefined {
    const owners = this.records.get(tabId)
    if (!owners) return undefined
    if (ownerId) return owners.get(ownerId)
    const records = [...owners.values()]
    if (records.length === 0) return undefined
    const owned = records.find((record) => record.ownership === 'owned')
    const active = records.find((record) => (record.controlState ?? 'active') === 'active')
    return {
      ...(owned ?? records[0]),
      controlState: active ? 'active' : 'stale',
    }
  }

  /** The exact active owner shown by the page controls, never an aggregate record. */
  activeControl(tabId: number): AgentTabRecord | undefined {
    return [...(this.records.get(tabId)?.values() ?? [])].find((record) => (
      (record.controlState ?? 'active') === 'active' && record.controlLease
    ))
  }

  controlId(tabId: number): string | undefined {
    const lease = this.activeControl(tabId)?.controlLease
    return lease ? `${lease.requestId}:${lease.turnId}` : undefined
  }

  set(tabId: number, record: AgentTabRecord, ownerId = 'legacy'): void {
    const owners = this.records.get(tabId) ?? new Map<string, AgentTabRecord>()
    owners.set(ownerId, { ...record, controlState: record.controlState ?? 'active' })
    this.records.set(tabId, owners)
    this.notify()
  }

  delete(tabId: number, ownerId?: string): AgentTabRecord | undefined {
    const owners = this.records.get(tabId)
    if (!owners) return undefined
    const record = ownerId ? owners.get(ownerId) : this.get(tabId)
    if (ownerId) owners.delete(ownerId)
    else owners.clear()
    if (owners.size === 0) this.records.delete(tabId)
    this.notify()
    return record
  }

  prune(liveTabIds: ReadonlySet<number>): void {
    let changed = false
    for (const tabId of this.records.keys()) {
      if (!liveTabIds.has(tabId)) changed = this.records.delete(tabId) || changed
    }
    if (changed) this.notify()
  }

  copyOwners(sourceTabId: number, targetTabId: number): void {
    const source = this.records.get(sourceTabId)
    if (!source) return
    this.records.set(targetTabId, new Map(
      [...source.entries()].map(([ownerId, record]) => [ownerId, { ...record }]),
    ))
    this.notify()
  }

  setOwnerControlState(ownerId: string, state: AgentTabControlState): void {
    let changed = false
    for (const owners of this.records.values()) {
      const record = owners.get(ownerId)
      if (!record || record.controlState === state) continue
      owners.set(ownerId, { ...record, controlState: state })
      changed = true
    }
    if (changed) this.notify()
  }

  deleteOwner(ownerId: string): void {
    let changed = false
    for (const [tabId, owners] of this.records) {
      if (!owners.delete(ownerId)) continue
      if (owners.size === 0) this.records.delete(tabId)
      changed = true
    }
    if (changed) this.notify()
  }

  private notify(): void {
    this.version += 1
    for (const listener of [...this.listeners]) {
      listener()
    }
  }

  ownership(tabId: number): AgentTabOwnership | null {
    return this.get(tabId)?.ownership ?? null
  }

  /** Tab ids of agent-OWNED tabs — excluded from session persistence. */
  ownedTabIds(): Set<number> {
    const owned = new Set<number>()
    for (const [tabId, owners] of this.records) {
      if ([...owners.values()].some((record) => record.ownership === 'owned')) owned.add(tabId)
    }
    return owned
  }

  /** Tab ids currently under agent control. Drives claimed-tab chrome. */
  claimedTabIds(): Set<number> {
    const claimed = new Set<number>()
    for (const [tabId, owners] of this.records) {
      if ([...owners.values()].some((record) => (record.controlState ?? 'active') === 'active')) {
        claimed.add(tabId)
      }
    }
    return claimed
  }
}

/**
 * One store per renderer window. A singleton (rather than per-hook instance)
 * so session persistence can consult agent ownership without inverting the
 * runtime → agent-tabs dependency.
 */
export const agentTabsOwnershipStore = new AgentTabsOwnershipStore()
