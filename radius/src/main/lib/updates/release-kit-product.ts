import { releaseKitProduct } from '@sandbox-technologies/release-kit/desktop'

export const radiusReleaseKitProduct = releaseKitProduct({
  key: 'radiusbrowser',
  appId: 'radiusbrowser',
  displayName: 'Radius Browser',
  productName: 'Radius',
  bundleId: 'com.inspector.radiusbrowser',
  channels: {
    stable: { public: true, requireConfirmation: true },
    nightly: { public: true },
    internal: { public: false },
  },
})
