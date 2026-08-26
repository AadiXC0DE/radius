import type { AppearanceSnapshot } from '@shared/appearance/contracts'

export type InternalPageAppearanceSurface = {
  id: number
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

const registrations = new Map<number, InternalPageAppearanceSurface>()
let latestAppearanceSnapshot: AppearanceSnapshot | null = null

export function postAppearanceToInternalPage(
  surface: InternalPageAppearanceSurface | null,
  snapshot: AppearanceSnapshot,
): void {
  if (!surface) return
  surface.internalPages?.postMessage?.('theme:changed', snapshot)
  surface.internalPages?.send?.('theme:changed', snapshot)
  surface.sendToInternalPage?.('theme:changed', snapshot)
}

export function commitAppearanceToRegisteredInternalPages(snapshot: AppearanceSnapshot): void {
  latestAppearanceSnapshot = snapshot
  for (const surface of registrations.values()) {
    postAppearanceToInternalPage(surface, snapshot)
  }
}

export function postLatestAppearanceToInternalPage(
  surface: InternalPageAppearanceSurface | null,
): void {
  if (!surface || !latestAppearanceSnapshot) return
  postAppearanceToInternalPage(surface, latestAppearanceSnapshot)
}

export function registerInternalPageAppearanceSurface(
  surface: InternalPageAppearanceSurface | null,
): () => void {
  if (!surface) return () => {}
  registrations.set(surface.id, surface)
  if (latestAppearanceSnapshot) {
    postAppearanceToInternalPage(surface, latestAppearanceSnapshot)
  }
  return () => {
    if (registrations.get(surface.id) === surface) registrations.delete(surface.id)
  }
}
