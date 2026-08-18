import type { WebContents } from 'electron'

import type { RadiusAgentHostBrowserHarnessControlLease } from '@shared/agent-runtime/agent-host-contracts'

export type BrowserHarnessTurn = {
  requestId: string
  turnId: string
  token: string
  webContents: WebContents
}

const turnsByLeaseKey = new Map<string, BrowserHarnessTurn>()
const turnsByTurnId = new Map<string, BrowserHarnessTurn>()

function turnLeaseKey(lease: Pick<RadiusAgentHostBrowserHarnessControlLease, 'requestId' | 'turnId'>): string {
  return `${lease.requestId}:${lease.turnId}`
}

export function registerBrowserHarnessTurn(
  lease: RadiusAgentHostBrowserHarnessControlLease,
  webContents: WebContents,
): BrowserHarnessTurn {
  const turn: BrowserHarnessTurn = {
    requestId: lease.requestId,
    turnId: lease.turnId,
    token: lease.token,
    webContents,
  }
  turnsByLeaseKey.set(turnLeaseKey(lease), turn)
  turnsByTurnId.set(lease.turnId, turn)
  return turn
}

export function unregisterBrowserHarnessTurn(
  lease: RadiusAgentHostBrowserHarnessControlLease | undefined,
): void {
  if (!lease?.requestId || !lease.turnId) return
  const key = turnLeaseKey(lease)
  const turn = turnsByLeaseKey.get(key)
  if (!turn || turn.token !== lease.token) return
  turnsByLeaseKey.delete(key)
  turnsByTurnId.delete(lease.turnId)
  // Deliberately no target-state cleanup here: the turn lease is authorization
  // only. Target identity is conversation-scoped (AgentBrowserSession) and is
  // disposed on conversation close/delete, idle TTL, or app quit.
}

export function getBrowserHarnessTurn(
  lease: RadiusAgentHostBrowserHarnessControlLease | undefined,
): BrowserHarnessTurn | null {
  if (!lease?.requestId || !lease.turnId || !lease.token) return null
  const turn = turnsByLeaseKey.get(turnLeaseKey(lease))
  if (!turn || turn.token !== lease.token) return null
  if (turn.webContents.isDestroyed()) return null
  return turn
}

export function getBrowserHarnessTurnByTurnId(turnId: string): BrowserHarnessTurn | null {
  const turn = turnsByTurnId.get(turnId)
  if (!turn || turn.webContents.isDestroyed()) return null
  return turn
}

export function getBrowserHarnessTurns(): BrowserHarnessTurn[] {
  return [...turnsByTurnId.values()].filter((turn) => !turn.webContents.isDestroyed())
}
