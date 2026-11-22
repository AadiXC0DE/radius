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

test('NUX preview lists each Swift source once', () => {
  const build = read('macos-settings/import-prototype/build-nux-preview.sh')
  const seen = new Set()
  for (const [source] of build.matchAll(/"\$[a-z_]+\/[A-Za-z0-9_.]+\.swift"/g)) {
    // The generated picker host is written once by prepare-nux-picker.py and compiled once.
    if (source.includes('BrowserPickerHost.generated.swift')) continue
    assert.ok(!seen.has(source), `${source} is listed more than once; swiftc rejects duplicate inputs`)
    seen.add(source)
  }
})
