import assert from 'node:assert/strict'
import test from 'node:test'

import { validateReleaseKitElectronUpdateSetup } from '@sandbox-technologies/release-kit/desktop'

import { radiusReleaseKitProduct } from '../../src/main/lib/updates/release-kit-product.ts'

test('the Radius update product accepts macOS and Windows x64 update setups', () => {
  for (const [platform, arch] of [['darwin', 'arm64'], ['darwin', 'x64'], ['win32', 'x64']] as const) {
    assert.deepEqual(
      validateReleaseKitElectronUpdateSetup({ product: radiusReleaseKitProduct, platform, arch }),
      [],
      `${platform}/${arch}`,
    )
  }
})

test('the Radius update product does not claim feeds the release lanes do not publish', () => {
  assert.notDeepEqual(validateReleaseKitElectronUpdateSetup({ product: radiusReleaseKitProduct, platform: 'win32', arch: 'arm64' }), [])
  assert.notDeepEqual(validateReleaseKitElectronUpdateSetup({ product: radiusReleaseKitProduct, platform: 'linux', arch: 'x64' }), [])
  assert.deepEqual(radiusReleaseKitProduct.appConfig.platforms.win32?.requiredArtifacts, ['installer', 'updater', 'manifest'])
})
