import type { NewtabTabSnapshot } from '@shared/internal-pages/contracts/chat'

export function applyBoundNewtabTabSnapshot(
  current: NewtabTabSnapshot,
  incoming: NewtabTabSnapshot,
): NewtabTabSnapshot {
  if (
    current.browserTabId !== null &&
    incoming.browserTabId !== current.browserTabId
  ) {
    return current
  }
  return incoming
}
