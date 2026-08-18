import type { RadiusBrowserBuildMetadata } from '../src/shared/updates/contracts'
import { readReleaseKitBuildMetadata } from '@sandbox-technologies/release-kit/desktop'

export function readRadiusBrowserBuildMetadata(
  packageMetadata: Record<string, unknown>,
  options: { isPackaged: boolean },
): RadiusBrowserBuildMetadata {
  void options
  const releaseKit = packageMetadata.releaseKit && typeof packageMetadata.releaseKit === 'object'
    ? packageMetadata.releaseKit as Record<string, unknown>
    : {}
  const metadata = readReleaseKitBuildMetadata({
    ...packageMetadata,
    releaseKit: {
      ...releaseKit,
      lane: releaseKit.lane ?? packageMetadata.radiusBrowserReleaseLane,
      channel: releaseKit.channel ?? packageMetadata.radiusBrowserReleaseChannel,
      url: releaseKit.url ?? packageMetadata.radiusBrowserReleaseKitUrl,
      updateChecksEnabled: releaseKit.updateChecksEnabled ?? packageMetadata.radiusBrowserUpdateChecksEnabled,
    },
  }, {
    appId: 'radiusbrowser',
    defaultReleaseKitUrl: 'https://release-kit.dev',
    env: {
      ...process.env,
      RELEASE_KIT_LANE: process.env.RELEASE_KIT_LANE ?? process.env.RADIUS_BROWSER_RELEASE_LANE,
      RELEASE_KIT_CHANNEL: process.env.RELEASE_KIT_CHANNEL ?? process.env.RADIUS_BROWSER_RELEASE_CHANNEL,
      RELEASE_KIT_URL: process.env.RELEASE_KIT_URL ?? process.env.RADIUS_BROWSER_RELEASE_KIT_URL,
      RELEASE_KIT_UPDATE_CHECKS_ENABLED: process.env.RELEASE_KIT_UPDATE_CHECKS_ENABLED ?? process.env.RADIUS_BROWSER_UPDATE_CHECKS_ENABLED,
    },
  })
  return metadata
}
