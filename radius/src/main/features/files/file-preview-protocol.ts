import { session, type Session } from 'electron'

import {
  BROWSER_SHELL_FILE_PREVIEW_SCHEME,
  handleBrowserShellFilePreviewRequest,
} from '@main/lib/files/file-preview-stream'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

const registeredSessions = new WeakSet<Session>()

export async function registerFilePreviewProtocolForSession(browserSession: Session): Promise<void> {
  if (registeredSessions.has(browserSession)) return
  await browserSession.protocol.handle(
    BROWSER_SHELL_FILE_PREVIEW_SCHEME,
    handleBrowserShellFilePreviewRequest,
  )
  registeredSessions.add(browserSession)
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
