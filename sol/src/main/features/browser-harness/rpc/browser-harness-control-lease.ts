import { randomUUID } from 'node:crypto'

import type { SolAgentHostBrowserHarnessControlLease } from '@shared/agent-runtime/agent-host-contracts'

const CONTROL_LEASE_GRACE_MS = 20_000

type BrowserHarnessControlLeaseRecord = {
  requestId: string
  turnId: string
  token: string
  lastRefreshAt: number
  releasedAt?: number
}

const leasesByKey = new Map<string, BrowserHarnessControlLeaseRecord>()

function leaseKey(lease: Pick<SolAgentHostBrowserHarnessControlLease, 'requestId' | 'turnId'>): string {
  return `${lease.requestId}:${lease.turnId}`
}

function isLeaseRecordExpired(record: BrowserHarnessControlLeaseRecord, now: number): boolean {
  return now - record.lastRefreshAt > CONTROL_LEASE_GRACE_MS
}

function sweepInactiveLeases(now: number): void {
  for (const [key, record] of leasesByKey) {
    if (record.releasedAt !== undefined || isLeaseRecordExpired(record, now)) {
      leasesByKey.delete(key)
    }
  }
}

function getLeaseRecord(
  lease: SolAgentHostBrowserHarnessControlLease | undefined,
): BrowserHarnessControlLeaseRecord | null {
  if (!lease?.requestId || !lease.turnId || !lease.token) return null
  const record = leasesByKey.get(leaseKey(lease))
  if (!record || record.token !== lease.token) return null
  return record
}

export function createBrowserHarnessControlLease(input: {
  requestId: string
  turnId: string
  now?: number
}): SolAgentHostBrowserHarnessControlLease {
  const now = input.now ?? Date.now()
  sweepInactiveLeases(now)
  const lease: SolAgentHostBrowserHarnessControlLease = {
    requestId: input.requestId,
    turnId: input.turnId,
    token: randomUUID(),
  }
  leasesByKey.set(leaseKey(lease), {
    ...lease,
    lastRefreshAt: now,
  })
  return lease
}

export function refreshBrowserHarnessControlLease(
  lease: SolAgentHostBrowserHarnessControlLease | undefined,
  now = Date.now(),
): boolean {
  const record = getLeaseRecord(lease)
  if (!record || record.releasedAt !== undefined) return false
  if (isLeaseRecordExpired(record, now)) {
    leasesByKey.delete(leaseKey(record))
    return false
  }
  record.lastRefreshAt = now
  return true
}

export function releaseBrowserHarnessControlLease(
  lease: SolAgentHostBrowserHarnessControlLease | undefined,
  now = Date.now(),
): void {
  const record = getLeaseRecord(lease)
  if (!record) return
  record.releasedAt = now
  leasesByKey.delete(leaseKey(record))
}

export function isBrowserHarnessControlLeaseActive(
  lease: SolAgentHostBrowserHarnessControlLease | undefined,
  now = Date.now(),
): boolean {
  const record = getLeaseRecord(lease)
  if (!record || record.releasedAt !== undefined) return false
  if (isLeaseRecordExpired(record, now)) {
    leasesByKey.delete(leaseKey(record))
    return false
  }
  return true
}

export function assertBrowserHarnessControlLeaseActive(
  lease: SolAgentHostBrowserHarnessControlLease | undefined,
  method: string,
): void {
  if (isBrowserHarnessControlLeaseActive(lease)) return
  throw new Error(
    `${method} requires an active visible chat connection. Reopen the chat so Inspector can resume the turn before continuing browser actions.`,
  )
}

export function forgetBrowserHarnessControlLeaseForTest(
  lease: SolAgentHostBrowserHarnessControlLease,
): void {
  leasesByKey.delete(leaseKey(lease))
}
