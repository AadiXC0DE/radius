import { shell } from 'electron'

import { createCredentialCloudSync } from '@main/lib/cloud-agents/credential-sync'
import { CodexOtherMacsSignIn } from '@main/lib/codex/other-macs-sign-in'
import { getWorkOSAuthAccessToken, signInToWorkOSAuth } from '@main/lib/workos-auth'

let signIn: CodexOtherMacsSignIn | null = null

/**
 * The app's one sign-in for Codex on other Macs (Settings, AI, Other Macs).
 * Local Other Macs keeps its own independent ChatGPT grant (`radius-other-macs`)
 * so local lending never races the cloud advisory-locked refresher; signing out
 * also cleans up any synced cloud Codex grant.
 */
export function codexOtherMacsSignIn(): CodexOtherMacsSignIn {
  if (!signIn) {
    const cloudSync = createCredentialCloudSync({
      getWorkOSAccessToken: getWorkOSAuthAccessToken,
      onStepUpAuthRequired: async (signal) => {
        const res = await signInToWorkOSAuth({}, { surface: 'settings', signal })
        return Boolean(res.success && !res.pendingExternalBrowser)
      },
    })
    signIn = new CodexOtherMacsSignIn({
      openExternal: (url) => shell.openExternal(url),
      onSignedIn: async (signal) => {
        await cloudSync.syncCodexViaDedicatedGrant({ openExternal: (url) => shell.openExternal(url), signal })
      },
      onSignedOut: async () => { await cloudSync.syncCodexSignOut() },
    })
  }
  return signIn
}
