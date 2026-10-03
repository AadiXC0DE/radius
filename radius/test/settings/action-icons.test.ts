import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { BROWSER_SHORTCUTS } from '../../src/shared/shortcuts/contracts'

// Native AppKit owns icon rendering. Compare its explicit map with the real
// shared registry so adding a command cannot silently ship a generic icon.
const source = readFileSync(new URL(
  '../../native/macos-native-browser-shell/src/swift/Sources/RadiusNativeTabs/RadiusNativeActionIcons.swift',
  import.meta.url,
), 'utf8')
const entries = [...source.matchAll(/^\s*"([a-z0-9.-]+)": "([a-z0-9.]+)",$/gm)]
  .map(([, id, symbol]) => [id, symbol] as const)
const icons = new Map(entries)

test('every built-in command has an explicit native icon, with no stale or duplicate IDs', () => {
  assert.equal(entries.length, icons.size)
  assert.deepEqual([...icons.keys()].sort(), BROWSER_SHORTCUTS.map(command => command.id).sort())
  for (const [id, symbol] of icons) {
    assert.ok(!symbol.includes('bolt'), `${id} must not use a lightning bolt`)
    assert.notEqual(symbol, 'command', `${id} must not use the unknown-command fallback`)
    assert.notEqual(symbol, 'link', `${id} must not use the custom URL fallback`)
  }
})

test('icon reuse is limited to numbered profiles', () => {
  const bySymbol = new Map<string, string[]>()
  for (const [id, symbol] of icons) bySymbol.set(symbol, [...(bySymbol.get(symbol) ?? []), id])
  assert.deepEqual([...bySymbol.values()].filter(ids => ids.length > 1).map(ids => ids.sort()).sort(), [
    Array.from({ length: 9 }, (_, i) => `profiles.switch-${i + 1}`),
  ].sort())
})

test('potentially confusable actions have distinct icons, while direction and zoom stay recognizable', () => {
  for (const group of [
    ['tabs.previous', 'tabs.move-left', 'nav.back', 'page.find-prev'],
    ['tabs.next', 'tabs.move-right', 'tabs.select-9', 'nav.forward', 'page.find-next'],
    ['tabs.close', 'app.close-window', 'nav.stop'],
    ['page.find', 'tabs.search', 'address-bar.focus'],
    ['chat.new', 'chat.split-with-page', 'chat.focus-composer', 'help.contact'],
    ['app.open-config', 'app.open-settings', 'dev-tools.toggle'],
    ['tabs.reload', 'tabs.reload-bypass-cache'],
  ]) assert.equal(new Set(group.map(id => icons.get(id))).size, group.length, group.join(', '))
  assert.equal(icons.get('tabs.split-left'), 'rectangle.lefthalf.filled')
  assert.equal(icons.get('tabs.split-right'), 'rectangle.righthalf.filled')
  assert.equal(icons.get('terminal.split-down'), 'rectangle.bottomhalf.filled')
  assert.equal(icons.get('page.zoom-reset'), '1.magnifyingglass')
  assert.notEqual(icons.get('tabs.select-9'), '9.square', 'Cmd+9 selects the last tab, not tab nine')
})
