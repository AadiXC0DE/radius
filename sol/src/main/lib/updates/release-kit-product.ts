import { releaseKitProduct } from '@sandbox-technologies/release-kit/desktop'

export const solReleaseKitProduct = releaseKitProduct({
  key: 'solbrowser',
  appId: 'solbrowser',
  displayName: 'Radius Browser',
  productName: 'Radius',
  bundleId: 'com.inspector.solbrowser',
  channels: {
    stable: { public: true, requireConfirmation: true },
    nightly: { public: true },
    internal: { public: false },
  },
})
