import type { BrowserShellChatEndPayload } from '@shared/chat/contracts'

/**
 * Pure lifecycle decisions for the surface chat turn runtime, kept out of the
 * React hook so the tricky resurrection/streaming rules can be tested
 * deterministically.
 */

/**
 * The turn the surface should attach to, or null.
 *
 * Prefers the host-pushed hint, then a locally discovered running turn. The
 * ended-turn guard is the load-bearing part: after a stop the host nulls its
 * activeTurnId, so the hint falls back to a stale `discoveredTurnId`; returning
 * null for an already-ended id keeps a stopped turn from re-attaching and
 * reporting itself as streaming again.
 */
export function resolveSurfaceActiveTurnId(
  activeTurnIdHint: string | null | undefined,
  discoveredTurnId: string | null,
  endedTurnId: string | null,
): string | null {
  const candidate = activeTurnIdHint ?? discoveredTurnId ?? null
  return candidate && candidate !== endedTurnId ? candidate : null
}

/** A surface is streaming only while attached to a turn that has not ended. */
export function isSurfaceStreaming(
  activeTurnId: string | null,
  end: BrowserShellChatEndPayload | null,
): boolean {
  return activeTurnId !== null && end === null
}
