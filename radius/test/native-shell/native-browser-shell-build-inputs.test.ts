import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('native shell addon inputs exist after removing the Favorites hint', () => {
  const root = new URL('../../native/macos-native-browser-shell/', import.meta.url)
  const binding = JSON.parse(readFileSync(new URL('binding.gyp', root), 'utf8'))
  const inputs: string[] = binding.targets[0].actions[0].inputs
  for (const input of inputs) {
    assert.ok(existsSync(fileURLToPath(new URL(input, root))), `Missing addon input: ${input}`)
  }
  assert.ok(!inputs.some(input => input.endsWith('RadiusNativeFavoritesHint.swift')))
  for (const name of ['RadiusNativePageCorners', 'RadiusNativeSidebarPageActions',
    'RadiusNativeSidebarActionButton', 'RadiusNativeBrowserViewportProjection',
    'RadiusNativeGlassEffectView', 'RadiusNativeFloatingSidebarBackdrop',
    'RadiusNativeOmniboxPanelPaintView', 'RadiusNativeTabHoverSelection', 'RadiusNativeBrowserCardContentClip',
    'RadiusNativeUpdateControl', 'RadiusNativeSpaceCreation', 'RadiusNativeSpaceSwipe']) {
    assert.ok(inputs.some(input => input.endsWith(`${name}.swift`)), `${name} must invalidate the native addon`)
  }
})
