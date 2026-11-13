import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

const root = new URL('../../native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/', import.meta.url)
const source = (name: string) => readFileSync(new URL(`${name}.swift`, root), 'utf8')

test('native shell materials use the shared implementation or the dedicated system agent toolbar', () => {
  const material = source('RadiusNativeGlassEffectView')
  assert.match(material, /if #available\(macOS 26\.0, \*\), preferLiquidGlass/)
  assert.match(material, /NSGlassEffectView\(frame: frame\)/)
  assert.match(material, /glass\.style = \.regular/)
  assert.match(material, /glass\.contentView = NSView/)
  assert.match(material, /usesOpaqueFallback = reduceTransparency \|\| increaseContrast/)
  const directMaterialOwners = readdirSync(root)
    .filter(name => name.endsWith('.swift'))
    .filter(name => /NSVisualEffectView\(/.test(readFileSync(new URL(name, root), 'utf8')))
  assert.deepEqual(directMaterialOwners.sort(), [
    'RadiusNativeAgentControlView.swift',
    'RadiusNativeGlassEffectView.swift',
  ])
  const agentToolbar = source('RadiusNativeAgentControlView')
  assert.match(agentToolbar, /if #available\(macOS 26\.0, \*\)/)
  assert.match(agentToolbar, /glass\.contentView = controls/)
  assert.match(agentToolbar, /material\.material = \.popover/)
  for (const name of ['RadiusNativeWindowBackdrop', 'RadiusNativeOmniboxPanelPaintView', 'RadiusNativeTabHoverCard']) {
    assert.match(source(name), /RadiusNativeGlassEffectView/, `${name} must use the shared material`)
  }
  assert.match(source('RadiusNativeFloatingSidebarBackdrop'), /RadiusNativeWindowBackdropView\(frame: \.zero,[\s\S]*?placement: \.overlay/)
})

test('omnibox glass keeps input separate and uses the shared interaction timing', () => {
  const paint = source('RadiusNativeOmniboxPanelPaintView')
  assert.match(paint, /override func hitTest\(_ point: NSPoint\) -> NSView\? \{ nil \}/)
  assert.match(paint, /theme\.commandPalette \|\| glassView\.usesLiquidGlass/)
  assert.match(paint, /fade\.duration = RadiusNativeOmniboxPanelTheme\.revealDuration/)
  assert.match(source('RadiusNativeOmniboxPanelChrome'), /RadiusNativeMotionConfiguration\.interactionDurationMilliseconds \/ 1_000/)
  assert.match(paint, /guard configured, !reducedMotion, window != nil/)
})

test('sidebar uses the Space look or profile tint without double tinting', () => {
  const backdrop = source('RadiusNativeWindowBackdrop')
  assert.match(backdrop, /tintView\.isHidden = spaceLookView\.look != nil/)
  assert.match(backdrop, /glassView\.setTintColor\(nil\)/)
  assert.match(backdrop, /glassView\.applyEnvironment\(reduceTransparency: reduceTransparency, increaseContrast: increaseContrast\)/)
  assert.doesNotMatch(backdrop, /tintView\.isHidden = glassView\.usesLiquidGlass/)
})
