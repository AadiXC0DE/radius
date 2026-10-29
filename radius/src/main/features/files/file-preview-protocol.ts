import { session, type Session } from 'electron'
import { registerVisualizationProtocolForSession } from '@main/lib/chat/chat-visualization-protocol'

import {
  BROWSER_SHELL_FILE_PREVIEW_SCHEME,
  handleBrowserShellFilePreviewRequest,
} from '@main/lib/files/file-preview-stream'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

const sessionRegistrations = new WeakMap<Session, Promise<void>>()

export function registerFilePreviewProtocolForSession(browserSession: Session): Promise<void> {
  registerVisualizationProtocolForSession(browserSession)
  const existing = sessionRegistrations.get(browserSession)
  if (existing) return existing
  // Profile creation starts built-in preparation eagerly, then its IPC route
  // awaits the same preparation. Publish the pending operation before calling
  // Electron so those callers cannot both register one session's protocol.
  const registration = Promise.resolve().then(() => browserSession.protocol.handle(
    BROWSER_SHELL_FILE_PREVIEW_SCHEME,
    handleBrowserShellFilePreviewRequest,
  )).then(() => {}, (error: unknown) => {
    sessionRegistrations.delete(browserSession)
    throw error
  })
  sessionRegistrations.set(browserSession, registration)
  return registration
}

export function registerFilePreviewProtocolForProfile(
  profile: BrowserShellProfileRecord,
): Promise<void> {
  return registerFilePreviewProtocolForSession(session.fromPartition(profile.partition))
}

export async function registerFilePreviewProtocolForProfiles(
  profiles: readonly BrowserShellProfileRecord[],
): Promise<void> {
  await Promise.all(profiles.map(registerFilePreviewProtocolForProfile))
}
