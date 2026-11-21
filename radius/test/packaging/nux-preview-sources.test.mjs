import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const native = new URL('../../native/', import.meta.url)
const read = (path) => readFileSync(new URL(path, native), 'utf8')

test('NUX preview compiles the shared pane-header appearance and motion dependency', () => {
  const build = read('macos-settings/import-prototype/build-nux-preview.sh')
  const picker = read('macos-settings/import-prototype/prepare-nux-picker.py')
  const sources = 'macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/'
  const card = read(`${sources}RadiusNativeBrowserCardChromeView.swift`)
  const appearance = read(`${sources}RadiusNativePaneHeaderAppearance.swift`)

  // The picker copies the production card layer into its generated Swift file.
  // Its dependencies must also be in the standalone preview compilation unit.
  assert.match(picker, /declaration\("RadiusNativeBrowserCardChromeView\.swift"/)
  for (const symbol of ['RadiusNativePaneHeaderAppearance', 'RadiusNativePaneHeaderMotion']) {
    assert.ok(card.includes(symbol), `Production card uses ${symbol}`)
    assert.ok(appearance.includes(symbol), `Shared source defines ${symbol}`)
  }
  assert.ok(build.includes('"$browser_sources/RadiusNativePaneHeaderAppearance.swift"'),
    'Compile the shared pane-header source alongside BrowserPickerHost.generated.swift')
})
