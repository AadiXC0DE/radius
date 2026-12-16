import { releaseKitProduct } from '@sandbox-technologies/release-kit/desktop'
// Relative: build/radius-build-metadata.ts loads this file outside the app's path aliases.
import { WRECKING_BALL_UPDATE_CHANNEL } from '../../../shared/updates/channels.ts'

export const radiusReleaseKitProduct = releaseKitProduct({
  key: 'radiusbrowser',
  appId: 'radiusbrowser',
  displayName: 'Radius Browser',
  productName: 'Radius',
  bundleId: 'com.inspector.radiusbrowser',
  channels: {
    stable: { public: true, requireConfirmation: true },
    nightly: { public: true },
    [WRECKING_BALL_UPDATE_CHANNEL]: { public: true },
    internal: { public: false },
  },
  platforms: {
    // The SDK's macOS defaults, spelled out because passing platforms replaces them.
    darwin: { arches: ['arm64', 'x64'], requiredArtifacts: ['installer', 'updater', 'manifest', 'blockmap'] },
    // NSIS installer + latest.yml from the Windows release lane (docs/windows-release-lane.md).
    win32: { arches: ['x64'], requiredArtifacts: ['installer', 'updater', 'manifest'] },
  },
})
