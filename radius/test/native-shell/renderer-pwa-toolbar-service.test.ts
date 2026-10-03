import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererPwaToolbarRegistry,
  RendererPwaToolbarService,
  type RendererPwaToolbarHost,
  type RendererPwaInstallabilityResult,
} from '../../src/renderer/features/pwa/renderer-pwa-toolbar-service.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

async function flushAsyncWork(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

function createFixture() {
  const confirmCalls: unknown[] = []
  const getInstallabilityCalls: string[] = []
  const openCalls: unknown[] = []
  const installCalls: string[] = []
  const listeners = new Set<(event: Event) => void>()
  const waitCalls: number[] = []
  let startListeningCalls = 0
  let stopListeningCalls = 0
  let installability = Promise.resolve<RendererPwaInstallabilityResult>({
    installable: true,
    manifest: { name: 'Radius Test App', startUrl: 'https://example.com/app' },
  })
  let installabilityQueue: Array<Promise<RendererPwaInstallabilityResult>> = []
  let decision = Promise.resolve({ install: true, openAfterInstall: false })
  const webContents = {
    id: 11,
    isDestroyed: false,
    addEventListener: (_type: string, listener: (event: Event) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: Event) => void) => listeners.delete(listener),
    pwa: {
      startListening: () => { startListeningCalls += 1 },
      stopListening: () => { stopListeningCalls += 1 },
    },
    pwaGetInstallability: () => {
      getInstallabilityCalls.push('get')
      return installabilityQueue.shift() ?? installability
    },
    pwaInstallCurrentPage: async () => {
      installCalls.push('install')
      return { appId: 'app-1', name: 'Radius Test App', startUrl: 'https://example.com/app' }
    },
  }
  const host: RendererPwaToolbarHost = {
    confirmInstall: async (request) => {
      confirmCalls.push(request)
      return decision
    },
    openAppWindow: async (request) => {
      openCalls.push(request)
      return { opened: true }
    },
    reportError: () => {},
    wait: async (milliseconds) => { waitCalls.push(milliseconds) },
  }
  return {
    confirmCalls,
    getInstallabilityCalls,
    host,
    installCalls,
    openCalls,
    getStartListeningCalls: () => startListeningCalls,
    getStopListeningCalls: () => stopListeningCalls,
    setDecision: (value: Promise<{ install: boolean; openAfterInstall: boolean }>) => {
      decision = value
    },
    notifyRegistry: () => {
      for (const listener of listeners) listener(new Event('pwa-installed-web-apps-changed'))
    },
    setInstallability: (value: Promise<RendererPwaInstallabilityResult>) => {
      installability = value
    },
    setInstallabilitySequence: (values: RendererPwaInstallabilityResult[]) => {
      installabilityQueue = values.map((value) => Promise.resolve(value))
    },
    waitCalls,
    webContents,
  }
}

test('projects Chromium installability for the current HTTP target', async () => {
  const fixture = createFixture()
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await Promise.resolve()
  await Promise.resolve()

  assert.deepEqual(service.getSnapshot(), {
    appName: 'Radius Test App',
    checking: false,
    enabled: true,
    installing: false,
    revision: 2,
    tabId: 11,
    visible: true,
  })
})

test('suppresses an already-installed app and fences stale installability', async () => {
  const fixture = createFixture()
  fixture.setInstallability(Promise.resolve({ installable: false, reason: 'already-installed' }))
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await Promise.resolve()
  assert.equal(service.getSnapshot().visible, false)

  const pending = deferred<{ installable: boolean; manifest: { name: string } }>()
  fixture.setInstallability(pending.promise)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 12,
    url: 'https://example.com/old',
    webContents: fixture.webContents as never,
  })
  service.updateTarget(null)
  pending.resolve({ installable: true, manifest: { name: 'Stale' } })
  await Promise.resolve()
  await Promise.resolve()
  assert.equal(service.getSnapshot().visible, false)
  assert.equal(service.getSnapshot().tabId, null)
})

test('never checks or exposes installability for private browsing', async () => {
  const fixture = createFixture()
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: true,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await flushAsyncWork()

  assert.equal(fixture.getInstallabilityCalls.length, 0)
  assert.equal(fixture.getStartListeningCalls(), 0)
  assert.equal(service.getSnapshot().visible, false)
})

test('waits for a newly registered service worker before exposing install', async () => {
  const fixture = createFixture()
  fixture.setInstallabilitySequence([
    { installable: false, reason: 'missing-service-worker' },
    {
      installable: true,
      manifest: { name: 'Ready App', startUrl: 'https://example.com/app' },
    },
  ])
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await flushAsyncWork()

  assert.deepEqual(fixture.waitCalls, [250])
  assert.equal(fixture.getInstallabilityCalls.length, 2)
  assert.equal(service.getSnapshot().appName, 'Ready App')
  assert.equal(service.getSnapshot().visible, true)
})

test('waits for transient manifest discovery before exposing install', async () => {
  const fixture = createFixture()
  fixture.setInstallabilitySequence([
    { installable: false, reason: 'no-valid-manifest' },
    { installable: false, reason: 'missing-icon' },
    { installable: false, reason: 'not-installable' },
    {
      installable: true,
      manifest: { name: 'Settled App', startUrl: 'https://example.com/app' },
    },
  ])
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await flushAsyncWork()

  assert.deepEqual(fixture.waitCalls, [250, 250, 250])
  assert.equal(fixture.getInstallabilityCalls.length, 4)
  assert.equal(service.getSnapshot().appName, 'Settled App')
  assert.equal(service.getSnapshot().visible, true)
})

test('registry changes refresh the current target and release native listening', async () => {
  const fixture = createFixture()
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await flushAsyncWork()
  assert.equal(service.getSnapshot().visible, true)
  assert.equal(fixture.getStartListeningCalls(), 1)

  fixture.setInstallability(Promise.resolve({ installable: false, reason: 'already-installed' }))
  fixture.notifyRegistry()
  await flushAsyncWork()
  assert.equal(service.getSnapshot().visible, false)

  service.releaseTarget()
  assert.equal(fixture.getStopListeningCalls(), 1)
})

test('treats cancellation as handled without installing', async () => {
  const fixture = createFixture()
  fixture.setDecision(Promise.resolve({ install: false, openAfterInstall: false }))
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await Promise.resolve()
  await Promise.resolve()

  assert.equal(await service.install(11), true)
  assert.equal(fixture.confirmCalls.length, 1)
  assert.deepEqual(fixture.installCalls, [])
  assert.equal(service.getSnapshot().enabled, true)
})

test('installs once, optionally opens the app window, and rejects duplicate commands', async () => {
  const fixture = createFixture()
  fixture.setDecision(Promise.resolve({ install: true, openAfterInstall: true }))
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await Promise.resolve()
  await Promise.resolve()

  const pendingDecision = deferred<{ install: boolean; openAfterInstall: boolean }>()
  fixture.setDecision(pendingDecision.promise)
  const installing = service.install(11)
  assert.equal(service.getSnapshot().installing, true)
  assert.equal(await service.install(11), false)
  pendingDecision.resolve({ install: true, openAfterInstall: true })
  assert.equal(await installing, true)
  assert.deepEqual(fixture.installCalls, ['install'])
  assert.equal(fixture.openCalls.length, 1)
  assert.equal(service.getSnapshot().visible, false)
})

test('navigation during confirmation fences the old target before installation', async () => {
  const fixture = createFixture()
  const service = new RendererPwaToolbarService(fixture.host)
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 11,
    url: 'https://example.com/app',
    webContents: fixture.webContents as never,
  })
  await flushAsyncWork()

  const pendingDecision = deferred<{ install: boolean; openAfterInstall: boolean }>()
  fixture.setDecision(pendingDecision.promise)
  const installing = service.install(11)
  fixture.setInstallability(Promise.resolve({
    installable: true,
    manifest: { name: 'Next App', startUrl: 'https://example.com/next' },
  }))
  service.updateTarget({
    loading: false,
    privateBrowsing: false,
    tabId: 12,
    url: 'https://example.com/next',
    webContents: fixture.webContents as never,
  })
  pendingDecision.resolve({ install: true, openAfterInstall: false })

  assert.equal(await installing, false)
  assert.deepEqual(fixture.installCalls, [])
  await flushAsyncWork()
  assert.equal(service.getSnapshot().tabId, 12)
  assert.equal(service.getSnapshot().appName, 'Next App')
})

test('registry preserves installability for inactive split panes and installs by exact tab', async () => {
  const left = createFixture()
  const right = createFixture()
  right.setInstallability(Promise.resolve({
    installable: true,
    manifest: { name: 'Right App', startUrl: 'https://right.example/app' },
  }))
  const fixtures = [left, right]
  const registry = new RendererPwaToolbarRegistry(() => (
    new RendererPwaToolbarService(fixtures.shift()!.host)
  ))

  registry.updateTargets([
    {
      loading: false,
      privateBrowsing: false,
      tabId: 11,
      url: 'https://left.example/app',
      webContents: left.webContents as never,
    },
    {
      loading: false,
      privateBrowsing: false,
      tabId: 12,
      url: 'https://right.example/app',
      webContents: right.webContents as never,
    },
  ], 12)
  await flushAsyncWork()

  assert.equal(registry.getSnapshot().tabId, 12)
  assert.equal(registry.getSnapshot().appName, 'Right App')
  assert.equal(registry.getSnapshotForTab(11).visible, true)
  assert.equal(registry.getSnapshotForTab(11).appName, 'Radius Test App')

  assert.equal(await registry.install(11), true)
  assert.deepEqual(left.installCalls, ['install'])
  assert.deepEqual(right.installCalls, [])

  registry.updateTargets([
    {
      loading: false,
      privateBrowsing: false,
      tabId: 12,
      url: 'https://right.example/app',
      webContents: right.webContents as never,
    },
  ], 12)
  assert.equal(left.getStopListeningCalls(), 1)
  assert.equal(registry.getSnapshotForTab(11).visible, false)
})
