import type { SolBrowserBuildMetadata } from '../src/shared/updates/contracts'
import { readReleaseKitBuildMetadata } from '@sandbox-technologies/release-kit/desktop'

export function readSolBrowserBuildMetadata(
  packageMetadata: Record<string, unknown>,
  options: { isPackaged: boolean },
): SolBrowserBuildMetadata {
  void options
  const releaseKit = packageMetadata.releaseKit && typeof packageMetadata.releaseKit === 'object'
    ? packageMetadata.releaseKit as Record<string, unknown>
    : {}
  const metadata = readReleaseKitBuildMetadata({
    ...packageMetadata,
    releaseKit: {
      ...releaseKit,
      lane: releaseKit.lane ?? packageMetadata.solbrowserReleaseLane,
      channel: releaseKit.channel ?? packageMetadata.solbrowserReleaseChannel,
      url: releaseKit.url ?? packageMetadata.solbrowserReleaseKitUrl,
      updateChecksEnabled: releaseKit.updateChecksEnabled ?? packageMetadata.solbrowserUpdateChecksEnabled,
    },
  }, {
    appId: 'solbrowser',
    defaultReleaseKitUrl: 'https://release-kit.dev',
    env: {
      ...process.env,
      RELEASE_KIT_LANE: process.env.RELEASE_KIT_LANE ?? process.env.SOL_BROWSER_RELEASE_LANE,
      RELEASE_KIT_CHANNEL: process.env.RELEASE_KIT_CHANNEL ?? process.env.SOL_BROWSER_RELEASE_CHANNEL,
      RELEASE_KIT_URL: process.env.RELEASE_KIT_URL ?? process.env.SOL_BROWSER_RELEASE_KIT_URL,
      RELEASE_KIT_UPDATE_CHECKS_ENABLED: process.env.RELEASE_KIT_UPDATE_CHECKS_ENABLED ?? process.env.SOL_BROWSER_UPDATE_CHECKS_ENABLED,
    },
  })
  return metadata
}
