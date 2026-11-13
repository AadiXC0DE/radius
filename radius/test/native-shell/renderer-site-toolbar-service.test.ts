import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererSiteToolbarService,
  type RendererSiteToolbarHost,
  type RendererSiteToolbarTarget,
} from '../../src/renderer/features/navigation/services/renderer-site-toolbar-service.ts'
import type { SiteMenuShowResponse } from '../../src/shared/site-menu/contracts.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => { resolve = next })
  return { promise, resolve }
}

function target(
  tabId: number,
  overrides: Partial<RendererSiteToolbarTarget> = {},
): RendererSiteToolbarTarget {
  return {
    tabId,
    url: `https://example.test/${tabId}`,
    webContents: null,
    copyLink: async () => {},
    share: async () => {},
    clearCache: async () => {},
    clearCookies: async () => {},
    getAdsBlocked: async () => false,
    setAdsBlocked: async () => {},
    getAutoPipEnabled: async () => false,
    setAutoPipEnabled: async () => {},
    openAdvancedSettings: () => {},
    openThreatProtectionSettings: () => {},
    ...overrides,
  }
}

test('site toolbar snapshots browser state and applies the selected semantic action', async () => {
  const requests: Parameters<RendererSiteToolbarHost['showMenu']>[0][] = []
  const adsValues: boolean[] = []
  const service = new RendererSiteToolbarService({
    getWindowScreenOrigin: () => ({ x: 100, y: 200 }),
    showMenu: async (request) => {
      requests.push(request)
      return { action: 'toggle-ads' }
    },
    showCertificate: async () => ({ shown: true }),
  })
  service.updateTarget(target(7, {
    webContents: {
      security: {
        getThreatProtectionState: async () => ({
          enabled: true,
          rules: [{}, {}],
          allowRules: [{}],
          lookalikeTargets: [{}, {}, {}],
          visitedLookalikeTargets: [{}],
        }),
      },
    },
    getAdsBlocked: async () => false,
    getAutoPipEnabled: async () => true,
    setAdsBlocked: async (blocked) => { adsValues.push(blocked) },
  }))

  assert.equal(await service.openMenu(7, { x: 10, y: 20, width: 24, height: 24 }), true)
  assert.deepEqual(requests, [{
    sourceTabId: 7,
    sourceCellId: null,
    url: 'https://example.test/7',
    host: 'example.test',
    secure: true,
    adsBlocked: false,
    autoPip: true,
    threatProtection: {
      enabled: true,
      threatRuleCount: 2,
      allowRuleCount: 1,
      lookalikeTargetCount: 3,
      visitedLookalikeTargetCount: 1,
    },
    screenX: 110,
    screenY: 248,
  }])
  assert.deepEqual(adsValues, [true])
  assert.deepEqual(service.getSnapshot(), { menuOpen: false, revision: 3, tabId: 7 })
})

test('site toolbar suppresses duplicate opens and ignores a stale menu response', async () => {
  const menu = deferred<SiteMenuShowResponse>()
  let copied = 0
  const service = new RendererSiteToolbarService({
    getWindowScreenOrigin: () => ({ x: 0, y: 0 }),
    showMenu: () => menu.promise,
    showCertificate: async () => ({ shown: true }),
  })
  service.updateTarget(target(7, { copyLink: async () => { copied += 1 } }))

  const first = service.openMenu(7, { x: 10, y: 20, width: 24, height: 24 })
  assert.equal(service.getSnapshot().menuOpen, true)
  assert.equal(
    await service.openMenu(7, { x: 10, y: 20, width: 24, height: 24 }),
    false,
  )
  service.updateTarget(target(8))
  menu.resolve({ action: 'copy-link' })

  assert.equal(await first, false)
  assert.equal(copied, 0)
  assert.deepEqual(service.getSnapshot(), { menuOpen: false, revision: 3, tabId: 8 })
})

test('site shortcut opens the native page actions card without reading permission state', async () => {
  let permissionReads = 0
  const requests: Parameters<RendererSiteToolbarHost['showMenu']>[0][] = []
  const menu = deferred<SiteMenuShowResponse>()
  const service = new RendererSiteToolbarService({
    getWindowScreenOrigin: () => ({ x: 100, y: 200 }),
    showMenu: (request) => { requests.push(request); return menu.promise },
    showCertificate: async () => ({ shown: true }),
  })
  service.updateTarget(target(9, {
    getAdsBlocked: async () => { permissionReads++; return false },
    getAutoPipEnabled: async () => { permissionReads++; return false },
  }))
  assert.equal(await service.openMenuFromShortcut(7), false)
  const first = service.openMenuFromShortcut(9)
  assert.equal(await service.openMenuFromShortcut(9), false)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(requests.length, 1)
  assert.equal(requests[0]?.sourceTabId, 9)
  assert.equal(requests[0]?.presentation, 'page-actions')
  assert.equal(permissionReads, 0)
  assert.equal(requests[0]?.sourceCellId, null)
  menu.resolve({ action: null })
  assert.equal(await first, true)
  assert.equal(service.getSnapshot().menuOpen, false)
})

test('site toolbar routes certificate and settings actions without owning their state', async () => {
  const actions: string[] = []
  const responses: SiteMenuShowResponse[] = [
    { action: 'show-certificate' },
    { action: 'open-advanced-settings' },
    { action: 'open-threat-protection-settings' },
  ]
  const service = new RendererSiteToolbarService({
    getWindowScreenOrigin: () => ({ x: 0, y: 0 }),
    showMenu: async () => responses.shift() ?? { action: null },
    showCertificate: async (url) => {
      actions.push(`certificate:${url}`)
      return { shown: true }
    },
  })
  service.updateTarget(target(7, {
    openAdvancedSettings: () => { actions.push('advanced') },
    openThreatProtectionSettings: () => { actions.push('threat') },
  }))

  for (let index = 0; index < 3; index += 1) {
    assert.equal(await service.openMenu(7, { x: 0, y: 0, width: 24, height: 24 }), true)
  }
  assert.deepEqual(actions, [
    'certificate:https://example.test/7',
    'advanced',
    'threat',
  ])
})
