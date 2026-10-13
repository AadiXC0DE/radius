import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  BrowserShortcutSnapshotEntry,
  BrowserShortcutTriggerEvent,
} from '../../src/shared/shortcuts/contracts.ts'
import {
  RendererBrowserShortcutRegistry,
} from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-registry.ts'
import {
  RendererBrowserShortcutTransport,
  type RendererBrowserShortcutTransportHost,
} from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-transport.ts'
import type {
  WebsiteKeybindingEventDetail,
} from '../../src/renderer/lib/shortcuts/keybindings-state.ts'

function shortcutEntry(
  overrides: Partial<BrowserShortcutSnapshotEntry> = {},
): BrowserShortcutSnapshotEntry {
  return {
    accelerator: 'Command+=',
    category: 'view',
    conflictPolicy: 'radius-first',
    conflicts: [],
    defaultAccelerator: 'Command+=',
    defaultConflictPolicy: 'radius-first',
    defaultDisplay: '⌘=',
    description: 'Zoom in.',
    display: '⌘=',
    id: 'page.zoom-in',
    label: 'Zoom In',
    normalizedAccelerator: 'Command+=',
    normalizedAlternateAccelerators: [],
    register: 'always',
    remappable: true,
    target: 'renderer',
    ...overrides,
  }
}

function transportHarness() {
  let browserShortcutListener: ((event: BrowserShortcutTriggerEvent) => void) | null = null
  let websiteListener: ((detail: WebsiteKeybindingEventDetail) => void) | null = null
  let now = 100
  let subscriptionStarts = 0
  let browserListenerStarts = 0
  let websiteListenerStarts = 0
  const scheduled: Array<{ callback: () => void; delayMs: number }> = []
  const unhandled: BrowserShortcutTriggerEvent[] = []
  const mainFallbacks: string[] = []
  const policies: string[] = []

  const host: RendererBrowserShortcutTransportHost = {
    addWebsiteKeybindingListener: (listener) => {
      websiteListenerStarts += 1
      websiteListener = listener
      return () => { websiteListener = null }
    },
    confirmWebsiteConflict: () => true,
    dispatchUnhandled: (event) => { unhandled.push(event) },
    now: () => now,
    onBrowserShortcut: (listener) => {
      browserListenerStarts += 1
      browserShortcutListener = listener
      return () => { browserShortcutListener = null }
    },
    runBrowserShortcut: async (id) => { mainFallbacks.push(id) },
    schedule: (callback, delayMs) => { scheduled.push({ callback, delayMs }) },
    setKeybindingConflictPolicy: async (id, policy) => {
      policies.push(`${id}:${policy}`)
    },
  }

  return {
    browserListenerStarts: () => browserListenerStarts,
    browserShortcut: (event: BrowserShortcutTriggerEvent) => browserShortcutListener?.(event),
    host,
    mainFallbacks,
    policies,
    scheduled,
    setNow: (value: number) => { now = value },
    startSubscription: () => { subscriptionStarts += 1 },
    subscriptionStarts: () => subscriptionStarts,
    unhandled,
    websiteKeybinding: (detail: WebsiteKeybindingEventDetail) => websiteListener?.(detail),
    websiteListenerStarts: () => websiteListenerStarts,
  }
}

test('shortcut registry resolves application services above React compatibility handlers', () => {
  const registry = new RendererBrowserShortcutRegistry()
  const calls: string[] = []
  const declarativeOwner = {}
  const featureOwner = {}
  const applicationOwner = {}

  registry.register('page.zoom-in', declarativeOwner, () => calls.push('declarative'), 'declarative')
  const releaseFeature = registry.register(
    'page.zoom-in',
    featureOwner,
    () => calls.push('feature'),
    'feature',
  )
  const releaseApplication = registry.register(
    'page.zoom-in',
    applicationOwner,
    () => calls.push('application'),
  )

  registry.get('page.zoom-in')?.()
  releaseApplication()
  registry.get('page.zoom-in')?.()
  releaseFeature()
  registry.get('page.zoom-in')?.()

  assert.deepEqual(calls, ['application', 'feature', 'declarative'])
})

test('shortcut transport starts once, dispatches outside React, and releases listeners', () => {
  const registry = new RendererBrowserShortcutRegistry()
  const harness = transportHarness()
  const calls: string[] = []
  registry.register('page.zoom-in', {}, () => calls.push('zoom'))
  const transport = new RendererBrowserShortcutTransport(registry, harness.host, {
    ensureSubscription: harness.startSubscription,
    findWebsiteEntry: () => null,
  })

  transport.start()
  transport.start()
  assert.equal(harness.subscriptionStarts(), 1)
  assert.equal(harness.browserListenerStarts(), 1)
  assert.equal(harness.websiteListenerStarts(), 1)

  harness.browserShortcut({ id: 'page.zoom-in' })
  harness.browserShortcut({ id: 'tabs.next' })
  assert.deepEqual(calls, ['zoom'])
  assert.deepEqual(harness.unhandled, [{ id: 'tabs.next' }])

  transport.dispose()
  harness.browserShortcut({ id: 'page.zoom-in' })
  assert.deepEqual(calls, ['zoom'])
})

test('website fallback deduplicates a recent main dispatch and preserves main-target routing', () => {
  const registry = new RendererBrowserShortcutRegistry()
  const harness = transportHarness()
  const calls: string[] = []
  registry.register('page.zoom-in', {}, () => calls.push('zoom'))
  let entry = shortcutEntry()
  const transport = new RendererBrowserShortcutTransport(registry, harness.host, {
    ensureSubscription: harness.startSubscription,
    findWebsiteEntry: () => entry,
  })
  transport.start()

  harness.browserShortcut({ id: 'page.zoom-in' })
  harness.setNow(110)
  harness.websiteKeybinding({ accelerator: 'Command+=', defaultPrevented: false })
  assert.equal(harness.scheduled[0]?.delayMs, 50)
  harness.scheduled.shift()?.callback()
  assert.deepEqual(calls, ['zoom'])

  harness.setNow(400)
  harness.websiteKeybinding({ accelerator: 'Command+=', defaultPrevented: false })
  harness.scheduled.shift()?.callback()
  assert.deepEqual(calls, ['zoom', 'zoom'])

  entry = shortcutEntry({
    conflictPolicy: 'website-first',
    id: 'tabs.new',
    target: 'main',
  })
  registry.register('tabs.new', {}, () => calls.push('renderer-new'))
  harness.websiteKeybinding({ accelerator: 'Command+T', defaultPrevented: false })
  assert.deepEqual(harness.mainFallbacks, ['tabs.new'])
  assert.deepEqual(calls, ['zoom', 'zoom'])

  harness.browserShortcut({ id: 'tabs.new' })
  assert.deepEqual(calls, ['zoom', 'zoom', 'renderer-new'])
})
