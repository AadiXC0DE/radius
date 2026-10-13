import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('renderer pinned surfaces match the neutral native paint in both appearances', () => {
  const css = readFileSync(new URL('../../src/renderer/shared/styles/browser-shell.css', import.meta.url), 'utf8')
  const native = readFileSync(new URL('../../native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusTabStyle.swift', import.meta.url), 'utf8')
  assert.match(native, /fill: neutral\.withAlpha\(hovered \? 0\.085 : 0\.055\)/)
  assert.match(native, /border: neutral\.withAlpha\(dark \? 0\.14 : 0\.18\)/)
  for (const color of ['0, 0, 0', '255, 255, 255']) {
    assert(css.includes(`--tabs-sidebar-pinned-tile-background: rgba(${color}, 0.055);`))
    assert(css.includes(`--tabs-sidebar-pinned-hover-background: rgba(${color}, 0.085);`))
  }
  assert.match(css, /background: var\(--tabs-sidebar-pinned-hover-background\)/)
  assert.match(css, /\.tabs-sidebar__pinned-tab\[data-active='true'\] \{\s*background: #ffffff;/)
})
