import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')
const workspaceRoot = resolve(repoRoot, '..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

function readWorkspaceSource(relativePath: string): string {
  return readFileSync(resolve(workspaceRoot, relativePath), 'utf8')
}

test('Electron fork owns the content-blocking request hot path', () => {
  const browserClientSource = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/electron_browser_client.cc',
  )
  const throttleSource = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/net/content_blocking_url_loader_throttle.cc',
  )
  const proxyFactorySource = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/net/proxying_url_loader_factory.cc',
  )
  const rulesSource = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/net/content_blocking_rules.cc',
  )
  const baselineFiltersSource = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/net/content_blocking_baseline_filters.inc',
  )
  const sessionApiSource = readWorkspaceSource(
    'electron-dev/src/electron/shell/browser/api/electron_api_session.cc',
  )

  assert.match(browserClientSource, /CreateURLLoaderThrottles/)
  assert.match(browserClientSource, /ContentBlockingURLLoaderThrottle/)
  assert.match(throttleSource, /ERR_BLOCKED_BY_CLIENT/)
  assert.match(proxyFactorySource, /content_blocking::ShouldBlockRequest/)
  assert.match(proxyFactorySource, /ERR_BLOCKED_BY_CLIENT/)
  assert.match(rulesSource, /ShouldBlockRequest/)
  assert.match(rulesSource, /RequestDestination::kDocument/)
  assert.match(rulesSource, /electron\.content_blocking\.enabled/)
  assert.match(rulesSource, /electron\.content_blocking\.block_ads/)
  assert.match(rulesSource, /ParseBundledFilterList/)
  assert.match(rulesSource, /sol-baseline/)
  assert.match(baselineFiltersSource, /\|\|doubleclick\.net\^/)
  assert.match(baselineFiltersSource, /\/pagead\//)
  assert.match(rulesSource, /GetDiagnostics/)
  assert.match(sessionApiSource, /getContentBlockingPrefs/)
  assert.match(sessionApiSource, /setContentBlockingEnabledForURL/)
  assert.match(sessionApiSource, /getContentBlockingDiagnostics/)
})

test('Sol routes content-blocking UI to Electron fork APIs without request interception', () => {
  const mainSource = readSource('src/main/index.ts')
  const createProfileSource = readSource(
    'src/main/features/profiles/import/create-or-import-profile.ts',
  )
  const privateBrowsingSource = readSource(
    'src/main/features/private-browsing/private-browsing.ts',
  )
  const preloadSource = readSource('src/preload/lib/browser-shell.ts')
  const contentBlockingSource = readSource('src/main/features/content-blocking/content-blocking.ts')

  assert.match(mainSource, /registerContentBlockingHandlers\(\{/)
  assert.doesNotMatch(createProfileSource, /syncContentBlockingPreferencesForSession/)
  assert.doesNotMatch(privateBrowsingSource, /syncContentBlockingPreferencesForSession/)
  assert.match(preloadSource, /CONTENT_BLOCKING_GET_SITE_STATE_CHANNEL/)
  assert.match(preloadSource, /CONTENT_BLOCKING_SET_SITE_ENABLED_CHANNEL/)
  assert.match(contentBlockingSource, /getContentBlockingStateForURL/)
  assert.match(contentBlockingSource, /setContentBlockingEnabledForURL/)
  assert.match(contentBlockingSource, /setContentBlockingPrefs/)
  assert.match(contentBlockingSource, /enabled: true/)
  assert.match(contentBlockingSource, /blockAds: true/)
  assert.match(contentBlockingSource, /blockTrackers: true/)
  assert.doesNotMatch(contentBlockingSource, /webRequest\.onBeforeRequest/)
  assert.doesNotMatch(contentBlockingSource, /shouldBlockBuiltIn/)
})

test('Sol site-menu ad toggle uses contentBlocking instead of inert Chromium ads storage', () => {
  const contentViewControls = readSource(
    'src/renderer/features/contentview/hooks/use-web-contents-browser-controls.ts',
  )
  const tabsRuntime = readSource(
    'src/renderer/features/tabs/hooks/use-contentview-runtime.ts',
  )

  assert.match(contentViewControls, /contentBlocking\.getSiteState/)
  assert.match(contentViewControls, /contentBlocking\.setSiteEnabled/)
  assert.match(tabsRuntime, /contentBlocking\.getSiteState/)
  assert.match(tabsRuntime, /contentBlocking\.setSiteEnabled/)
  assert.match(contentViewControls, /reload\(\{ ignoreCache: true \}\)/)
  assert.match(tabsRuntime, /reload\(\{ ignoreCache: true \}\)/)
  assert.match(contentViewControls, /effectiveEnabled/)
  assert.match(tabsRuntime, /effectiveEnabled/)
  assert.doesNotMatch(contentViewControls, /contentSettings\.get\('ads'/)
  assert.doesNotMatch(contentViewControls, /contentSettings\.set\('ads'/)
  assert.doesNotMatch(tabsRuntime, /contentSettings\.get\('ads'/)
  assert.doesNotMatch(tabsRuntime, /contentSettings\.set\('ads'/)
})

test('Sol settings read and write Electron content-blocking prefs', () => {
  const settingsStoreSource = readSource('src/main/features/settings/settings-preferences-store.ts')
  const settingsRouterSource = readSource('src/main/features/settings/settings-router.ts')
  const settingsSnapshotSource = readSource('src/main/features/settings/settings-snapshot-builder.ts')

  assert.doesNotMatch(settingsStoreSource, /blockAds/)
  assert.doesNotMatch(settingsStoreSource, /blockTrackers/)
  assert.doesNotMatch(settingsStoreSource, /blockCookieBanners/)
  assert.match(settingsSnapshotSource, /getContentBlockingPrefs/)
  assert.match(settingsSnapshotSource, /update-content-blocking-preference/)
  assert.match(settingsSnapshotSource, /key: 'enabled'/)
  assert.match(settingsSnapshotSource, /key: 'blockAds'/)
  assert.match(settingsSnapshotSource, /key: 'blockTrackers'/)
  assert.match(settingsSnapshotSource, /key: 'blockCookieBanners'/)
  assert.match(settingsRouterSource, /setContentBlockingPrefs/)
  assert.match(settingsRouterSource, /reloadActiveTabsForContentBlockingProfile/)
  assert.match(
    settingsRouterSource,
    /case 'update-content-blocking-preference':[\s\S]*setContentBlockingPreference\(action\.key, action\.value\)[\s\S]*reloadActiveTabsForContentBlockingProfile\(\)[\s\S]*scheduleMacPresenterRefresh\(\)/,
  )
  assert.doesNotMatch(settingsRouterSource, /action\.key === 'enabled' && action\.value === false/)
})
