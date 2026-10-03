import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellApplicationBootstrap,
} from '../../src/renderer/features/native-shell/native-browser-shell-application-bootstrap.ts'
import {
  NativeBrowserShellTabsBridgeStore,
} from '../../src/renderer/features/native-shell/native-browser-shell-tabs-bridge.ts'
import { RendererNativeBrowserShellModeStore } from '../../src/renderer/features/native-shell/native-browser-shell-mode.ts'
import type { NativeBrowserShellTabsSource } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'

test('application bootstrap reconciles policy with source identity outside React', () => {
  const bridge = new NativeBrowserShellTabsBridgeStore()
  const mode = new RendererNativeBrowserShellModeStore()
  mode.configure({
    isStandaloneWindow: false,
    nativeSplitControlPreference: '1',
    platform: 'darwin',
  })
  const updates: NativeBrowserShellTabsSource[] = []
  const zoomUpdates: NativeBrowserShellTabsSource[] = []
  let stops = 0
  let zoomStops = 0
  let browserShortcutUpdates = 0
  let browserShortcutStops = 0
  let tabShortcutUpdates = 0
  let tabShortcutStops = 0
  let productShortcutUpdates = 0
  let productShortcutStops = 0
  const bootstrap = new NativeBrowserShellApplicationBootstrap(bridge, mode, {
    stop: () => { stops += 1 },
    update: (binding) => { updates.push(binding.tabsSource) },
  }, {
    stop: () => { zoomStops += 1 },
    update: (source) => { zoomUpdates.push(source as NativeBrowserShellTabsSource) },
  }, {
    stop: () => { browserShortcutStops += 1 },
    update: () => { browserShortcutUpdates += 1 },
  }, {
    stop: () => { tabShortcutStops += 1 },
    update: () => { tabShortcutUpdates += 1 },
  }, {
    stop: () => { productShortcutStops += 1 },
    update: () => { productShortcutUpdates += 1 },
  })
  const source = {} as NativeBrowserShellTabsSource
  const replacement = {} as NativeBrowserShellTabsSource
  assert.equal(updates.length, 0)
  assert.equal(stops, 1)
  assert.equal(zoomStops, 1)
  assert.equal(browserShortcutStops, 1)
  assert.equal(tabShortcutStops, 1)
  assert.equal(productShortcutStops, 1)

  bridge.publish({ source })
  assert.deepEqual(updates, [source])
  assert.deepEqual(zoomUpdates, [source])
  assert.equal(browserShortcutUpdates, 1)
  assert.equal(tabShortcutUpdates, 1)
  assert.equal(productShortcutUpdates, 1)
  assert.equal(stops, 1)

  bridge.publish({ source: replacement })
  assert.deepEqual(updates, [source, replacement])
  assert.deepEqual(zoomUpdates, [source, replacement])
  assert.equal(browserShortcutUpdates, 2)
  assert.equal(tabShortcutUpdates, 2)
  assert.equal(productShortcutUpdates, 2)

  bridge.clear(replacement)
  assert.equal(stops, 2)
  assert.equal(zoomStops, 2)
  assert.equal(browserShortcutStops, 2)
  assert.equal(tabShortcutStops, 2)
  assert.equal(productShortcutStops, 2)

  bootstrap.dispose()
  assert.equal(stops, 3)
  assert.equal(zoomStops, 3)
  assert.equal(browserShortcutStops, 3)
  assert.equal(tabShortcutStops, 3)
  assert.equal(productShortcutStops, 3)
})

test('application bootstrap stops the controller when native policy becomes unavailable', () => {
  const bridge = new NativeBrowserShellTabsBridgeStore()
  const mode = new RendererNativeBrowserShellModeStore()
  mode.configure({ isStandaloneWindow: false, platform: 'darwin' })
  const source = {} as NativeBrowserShellTabsSource
  bridge.publish({ source })
  let updates = 0
  let stops = 0
  let zoomUpdates = 0
  let zoomStops = 0
  let browserShortcutUpdates = 0
  let browserShortcutStops = 0
  let tabShortcutUpdates = 0
  let tabShortcutStops = 0
  let productShortcutUpdates = 0
  let productShortcutStops = 0
  const bootstrap = new NativeBrowserShellApplicationBootstrap(bridge, mode, {
    stop: () => { stops += 1 },
    update: () => { updates += 1 },
  }, {
    stop: () => { zoomStops += 1 },
    update: () => { zoomUpdates += 1 },
  }, {
    stop: () => { browserShortcutStops += 1 },
    update: () => { browserShortcutUpdates += 1 },
  }, {
    stop: () => { tabShortcutStops += 1 },
    update: () => { tabShortcutUpdates += 1 },
  }, {
    stop: () => { productShortcutStops += 1 },
    update: () => { productShortcutUpdates += 1 },
  })
  assert.equal(updates, 1)
  assert.equal(zoomUpdates, 1)
  assert.equal(browserShortcutUpdates, 1)
  assert.equal(tabShortcutUpdates, 1)
  assert.equal(productShortcutUpdates, 1)
  mode.reportUnavailable('native addon missing')
  assert.equal(stops, 1)
  assert.equal(zoomStops, 1)
  assert.equal(browserShortcutStops, 1)
  assert.equal(tabShortcutStops, 1)
  assert.equal(productShortcutStops, 1)

  bootstrap.dispose()
  assert.equal(stops, 2)
  assert.equal(zoomStops, 2)
  assert.equal(browserShortcutStops, 2)
  assert.equal(tabShortcutStops, 2)
  assert.equal(productShortcutStops, 2)
})
