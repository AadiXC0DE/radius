import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const native = new URL('../../native/', import.meta.url)
const read = (path) => readFileSync(new URL(path, native), 'utf8')

test('both sidebar previews compile the group-header naming artwork dependency', () => {
  const header = read('macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeGroupHeaderView.swift')
  assert.match(header, /RadiusNativeGroupNameSkeletonView/)
  for (const path of [
    'macos-settings/import-prototype/build-nux-preview.sh',
    '../scripts/dev-import-prototype.sh',
  ]) {
    const build = read(path)
    assert.ok(build.includes('"$browser_sources/RadiusNativeGroupHeaderView.swift"'))
    assert.ok(build.includes('"$browser_sources/RadiusNativeGroupNameSkeletonView.swift"'),
      `${path} must compile the naming artwork alongside the shared group header`)
  }
})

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

test('NUX preview compiles the shared pane favicon contrast dependency', () => {
  const build = read('macos-settings/import-prototype/build-nux-preview.sh')
  const sources = 'macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/'
  const header = read(`${sources}RadiusNativeSplitTitleHeader.swift`)
  const favicon = read(`${sources}RadiusNativePaneFavicon.swift`)

  assert.match(header, /RadiusNativePaneFavicon/)
  assert.match(favicon, /struct RadiusNativePaneFavicon\b/)
  assert.ok(build.includes('"$browser_sources/RadiusNativePaneFavicon.swift"'),
    'Compile the shared favicon helper alongside RadiusNativeSplitTitleHeader.swift')
})

test('NUX preview compiles the shared Space-dot contrast dependency', () => {
  const build = read('macos-settings/import-prototype/build-nux-preview.sh')
  const sources = 'macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/'
  assert.match(read(`${sources}RadiusNativeSpaces.swift`), /RadiusNativeSpaceDotColor/)
  assert.ok(build.includes('"$browser_sources/RadiusNativeSpaceDotColor.swift"'),
    'Compile the shared Space-dot helper alongside RadiusNativeSpaces.swift')
})

test('NUX preview passes each Swift source to swiftc once', () => {
  const build = read('macos-settings/import-prototype/build-nux-preview.sh')
  // Join backslash-continued lines so each swiftc invocation is one string.
  const commands = build.replace(/\\\n/g, ' ').split('\n').filter((line) => /^\s*xcrun swiftc\b/.test(line))
  assert.ok(commands.length > 0, 'Found the swiftc invocations')
  for (const command of commands) {
    const seen = new Set()
    for (const [source] of command.matchAll(/"[^"\s]+\.swift"/g)) {
      assert.ok(!seen.has(source), `${source} is passed to swiftc more than once; swiftc rejects duplicate inputs`)
      seen.add(source)
    }
  }
})

test('the native addon tracks and compiles the tutorial glass view', () => {
  const source = 'RadiusNuxTutorialGlassView.swift'
  const build = read('macos-settings/import-prototype/build-nux-preview.sh')
  const addon = read('macos-settings/binding.gyp')
  assert.ok(build.includes(`"$prototype_root/${source}"`))
  assert.ok(addon.includes(`"import-prototype/${source}"`))
})
