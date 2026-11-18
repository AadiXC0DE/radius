import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { RendererSiteToolbarService, type RendererSiteToolbarTarget } from '../../src/renderer/features/navigation/services/renderer-site-toolbar-service.ts'
import { siteContentSettingPattern } from '../../src/shared/site-menu/content-setting-pattern.ts'
import type { SiteMenuShowRequest } from '../../src/shared/site-menu/contracts.ts'

const require = createRequire(import.meta.url)
const { transformSync } = createRequire(require.resolve('vite/package.json'))('esbuild')
const paths = [
  'src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  'src/renderer/features/contentview/hooks/use-web-contents-browser-controls.ts',
]

// Execute the actual production callback declarations without mounting the
// browser's entire React/tab runtime. Only the browser APIs are mocked.
function productionControls(path: string, options: {
  url?: string
  contents?: unknown
  blocking?: unknown
}) {
  const source = readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8')
  const start = source.indexOf('  const getAdsBlocked =')
  const end = source.indexOf('  const openAdvancedSettings =', start)
  assert(start > 0 && end > start)
  const code = transformSync(source.slice(start, end), { loader: 'ts', format: 'cjs' }).code
  const useCallback = (callback: unknown) => callback
  return runInNewContext(code + '\n;({ getAdsBlocked, setAdsBlocked, getAutoPipEnabled, setAutoPipEnabled })', {
    React: { useCallback }, useCallback,
    URL,
    window: { browserShell: { contentBlocking: options.blocking } },
    getTargetUrl: () => options.url,
    getTargetWebContents: () => options.contents,
    state: { url: options.url ?? '' },
    typedWebContents: options.contents,
    onNavigate: () => {},
    siteContentSettingPattern,
    console: { error: () => {} },
  }) as Pick<RendererSiteToolbarTarget, 'getAdsBlocked' | 'setAdsBlocked' | 'getAutoPipEnabled' | 'setAutoPipEnabled'>
}

for (const path of paths) {
  test(`production site callbacks preserve unavailable state: ${path}`, async () => {
    const requests: SiteMenuShowRequest[] = []
    const service = new RendererSiteToolbarService({
      getWindowScreenOrigin: () => ({ x: 0, y: 0 }),
      showMenu: async request => { requests.push(request); return { action: null } },
      showCertificate: async () => ({ shown: true }),
    })
    let writes = 0
    const url = 'https://example.test/'
    const controls = productionControls(path, {
      url,
      blocking: { getSiteState: async () => { throw new Error('IPC failure') }, setSiteEnabled: async () => { writes++ } },
      contents: {}, // The production missing-contentSettings path used to return false.
    })
    await assert.rejects(controls.getAdsBlocked(), /IPC failure/)
    await assert.rejects(controls.getAutoPipEnabled(), /unavailable/)
    service.updateTarget({
      tabId: 7, url, webContents: null, ...controls,
      copyLink: async () => {}, share: async () => {}, clearCache: async () => {}, clearCookies: async () => {},
      openAdvancedSettings: () => {}, openThreatProtectionSettings: () => {},
    })
    assert.equal(await service.performPageAction(7, url, 'refresh', 'card', null), true)
    assert.deepEqual(requests.at(-1)?.siteControls, { adsBlocked: null, autoPip: null, developerMode: null })
    assert.equal(await service.performPageAction(7, url, 'toggle-ads', 'card', null), false)
    assert.equal(await service.performPageAction(7, url, 'toggle-auto-pip', 'card', null), false)
    assert.equal(writes, 0)
  })

  test(`production site callbacks distinguish Off from failed reads and writes: ${path}`, async () => {
    const url = 'https://example.test/'
    const controls = productionControls(path, {
      url,
      blocking: { getSiteState: async () => ({ effectiveEnabled: false }), setSiteEnabled: async () => { throw new Error('write failed') } },
      contents: { contentSettings: {
        get: async () => 'block', set: async () => { throw new Error('write failed') },
      } },
    })
    assert.equal(await controls.getAdsBlocked(), false)
    assert.equal(await controls.getAutoPipEnabled(), false)
    await assert.rejects(controls.setAdsBlocked(true), /write failed/)
    await assert.rejects(controls.setAutoPipEnabled(true), /write failed/)
    const broken = productionControls(path, {
      url,
      blocking: { getSiteState: async () => ({}), setSiteEnabled: async () => {} },
      contents: { contentSettings: {
        get: async () => { throw new Error('read failed') }, set: async () => {},
      } },
    })
    await assert.rejects(broken.getAdsBlocked(), /unavailable/)
    await assert.rejects(broken.getAutoPipEnabled(), /read failed/)
    const missing = productionControls(path, { contents: null })
    await assert.rejects(missing.getAdsBlocked(), /unavailable/)
    await assert.rejects(missing.getAutoPipEnabled(), /unavailable/)
  })
}
