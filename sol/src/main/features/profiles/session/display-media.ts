import { app, session } from 'electron'

import { getProfileRegistry, type ProfileRegistry } from '@main/features/profiles/registry/profile-registry'

const configuredSessions = new WeakSet<Electron.Session>()

export function registerDisplayMediaForSession(ses: Electron.Session): void {
  if (configuredSessions.has(ses)) return
  configuredSessions.add(ses)

  // Leave getDisplayMedia source selection to the Electron fork's Chromium
  // desktop media picker. Installing a handler here forces Electron's macOS
  // system picker path and skips Chrome's tab/window/screen chooser.
  ses.setDisplayMediaRequestHandler(null)
}

export async function registerDisplayMediaForAllProfiles(
  registry: ProfileRegistry = getProfileRegistry(),
): Promise<void> {
  if (!app.isReady()) {
    await app.whenReady()
  }

  for (const profile of registry.listProfiles()) {
    registerDisplayMediaForSession(session.fromPartition(profile.partition))
  }
}
