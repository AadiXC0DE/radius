import { shell } from 'electron'

import { RemoteClaudeSignIn } from '@main/lib/claude-code/remote-sign-in'
import { createCredentialCloudSync } from '@main/lib/cloud-agents/credential-sync'
import { requestClaudeCodeLongLivedToken } from '@main/lib/pi/pi-auth'
import { getWorkOSAuthAccessToken, signInToWorkOSAuth } from '@main/lib/workos-auth'

let signIn: RemoteClaudeSignIn | null = null

/** The app's one sign-in for Claude Code on other Macs (Settings, AI, Other Macs). */
export function claudeOtherMacsSignIn(): RemoteClaudeSignIn {
  if (!signIn) {
    const cloudSync = createCredentialCloudSync({
      getWorkOSAccessToken: getWorkOSAuthAccessToken,
      onStepUpAuthRequired: async (signal) => {
        const res = await signInToWorkOSAuth({}, { surface: 'settings', signal })
        return Boolean(res.success && !res.pendingExternalBrowser)
      },
    })
    signIn = new RemoteClaudeSignIn({
      requestToken: (signal) => requestClaudeCodeLongLivedToken({
        signal,
        openExternal: (url) => shell.openExternal(url),
      }),
      onSignedIn: async (minted, signal) => { await cloudSync.syncClaudeSignIn(minted, { signal }) },
      onSignedOut: async () => { await cloudSync.syncClaudeSignOut() },
    })
  }
  return signIn
}
