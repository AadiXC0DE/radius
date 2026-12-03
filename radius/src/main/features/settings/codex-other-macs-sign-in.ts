import { app, shell } from 'electron'

import { getRadiusBrowserBuildMetadata } from '@main/lib/build-metadata'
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
      isPackaged: app.isPackaged,
      releaseChannel: getRadiusBrowserBuildMetadata().releaseChannel,
      getWorkOSAccessToken: getWorkOSAuthAccessToken,
      onStepUpAuthRequired: async (signal) => {
        const res = await signInToWorkOSAuth({}, { surface: 'settings', signal })
        return Boolean(res.success && !res.pendingExternalBrowser)
      },
    })
    signIn = new CodexOtherMacsSignIn({
      openExternal: (url) => shell.openExternal(url),
      onSignedIn: async (signal) => {
        try {
          await cloudSync.syncCodexViaDedicatedGrant({ openExternal: (url) => shell.openExternal(url), signal })
        } catch (error) {
          // Keep personal SSH Other Macs sign-in working even when WorkOS is signed out or cloud is unreachable.
          const explicitCloud = process.env.RADIUS_CLOUD_AGENTS_ENABLED === '1' || Boolean(process.env.RADIUS_CLOUD_AGENTS_URL?.trim())
          if (explicitCloud) throw error
          console.warn('[codex-other-macs-sign-in] best-effort cloud credential sync skipped:', error instanceof Error ? error.message : String(error))
        }
      },
      onSignedOut: async () => {
        try {
          await cloudSync.syncCodexSignOut()
        } catch (error) {
          console.warn('[codex-other-macs-sign-in] best-effort cloud credential sign-out skipped:', error instanceof Error ? error.message : String(error))
        }
      },
    })
  }
  return signIn
}
