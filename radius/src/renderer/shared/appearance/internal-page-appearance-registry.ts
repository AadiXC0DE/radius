import type { AppearanceSnapshot, ResolvedTheme } from '@shared/appearance/contracts'

export type InternalPageAppearanceSurface = {
  id: number
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

type AppearanceSurfaceRegistration = {
  forceTheme?: ResolvedTheme
  surface: InternalPageAppearanceSurface
}

const registrations = new Map<number, AppearanceSurfaceRegistration>()
let latestAppearanceSnapshot: AppearanceSnapshot | null = null

function snapshotForRegistration(
  snapshot: AppearanceSnapshot,
  registration: AppearanceSurfaceRegistration,
): AppearanceSnapshot {
  if (!registration.forceTheme || registration.forceTheme === snapshot.resolvedTheme) {
    return snapshot
  }
  return {
    ...snapshot,
    resolvedTheme: registration.forceTheme,
  }
}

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
  for (const registration of registrations.values()) {
    postAppearanceToInternalPage(
      registration.surface,
      snapshotForRegistration(snapshot, registration),
    )
  }
}

export function postLatestAppearanceToInternalPage(
  surface: InternalPageAppearanceSurface | null,
  forceTheme?: ResolvedTheme,
): void {
  if (!surface || !latestAppearanceSnapshot) return
  postAppearanceToInternalPage(
    surface,
    snapshotForRegistration(latestAppearanceSnapshot, { surface, forceTheme }),
  )
}

export function registerInternalPageAppearanceSurface(
  surface: InternalPageAppearanceSurface | null,
  options: { forceTheme?: ResolvedTheme } = {},
): () => void {
  if (!surface) return () => {}
  const registration = { surface, forceTheme: options.forceTheme }
  registrations.set(surface.id, registration)
  if (latestAppearanceSnapshot) {
    postAppearanceToInternalPage(
      surface,
      snapshotForRegistration(latestAppearanceSnapshot, registration),
    )
  }
  return () => {
    if (registrations.get(surface.id) === registration) registrations.delete(surface.id)
  }
}
