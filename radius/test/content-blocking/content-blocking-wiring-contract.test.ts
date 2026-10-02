import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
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

const electronRoot = process.env.RADIUS_ELECTRON_SOURCE_ROOT ?? 'electron-dev/src/electron'
const ELECTRON_CONTENT_BLOCKING_SOURCES = {
  browserClient: `${electronRoot}/shell/browser/electron_browser_client.cc`,
  throttle: `${electronRoot}/shell/browser/net/content_blocking_url_loader_throttle.cc`,
  proxyFactory: `${electronRoot}/shell/browser/net/proxying_url_loader_factory.cc`,
  rules: `${electronRoot}/shell/browser/net/content_blocking_rules.cc`,
  baselineFilters: `${electronRoot}/shell/browser/net/content_blocking_baseline_filters.inc`,
  sessionApi: `${electronRoot}/shell/browser/api/electron_api_session.cc`,
} as const

function skipWhenWorkspaceSourcesMissing(paths: readonly string[]): string | false {
  const missingPath = paths.find((path) => !existsSync(resolve(workspaceRoot, path)))
  return missingPath
    ? `Full Electron/Chromium source checkout is not available in this workspace. Missing ${missingPath}.`
    : false
}

test('Electron fork owns the content-blocking request hot path', {
  skip: skipWhenWorkspaceSourcesMissing(Object.values(ELECTRON_CONTENT_BLOCKING_SOURCES)),
}, () => {
  const browserClientSource = readWorkspaceSource(ELECTRON_CONTENT_BLOCKING_SOURCES.browserClient)
  const throttleSource = readWorkspaceSource(ELECTRON_CONTENT_BLOCKING_SOURCES.throttle)
  const proxyFactorySource = readWorkspaceSource(ELECTRON_CONTENT_BLOCKING_SOURCES.proxyFactory)
  const rulesSource = readWorkspaceSource(ELECTRON_CONTENT_BLOCKING_SOURCES.rules)
  const baselineFiltersSource = readWorkspaceSource(ELECTRON_CONTENT_BLOCKING_SOURCES.baselineFilters)
  const sessionApiSource = readWorkspaceSource(ELECTRON_CONTENT_BLOCKING_SOURCES.sessionApi)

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
  assert.match(rulesSource, /ShouldBypassForAuthPage/)
  assert.match(rulesSource, /linear\.app/)
  assert.match(rulesSource, /UrlLooksLikeAuthPage/)
  assert.match(sessionApiSource, /getContentBlockingPrefs/)
  assert.match(sessionApiSource, /setContentBlockingEnabledForURL/)
  assert.match(sessionApiSource, /getContentBlockingDiagnostics/)
  assert.match(sessionApiSource, /InvalidateContentBlockingRendererCaches/)
  assert.match(sessionApiSource, /process->GetBrowserContext\(\) == browser_context/)
  assert.match(rulesSource, /enabledIsDefault/)
})

test('skipped onboarding initializes every session before startup windows', () => {
  const mainSource = readSource('src/main/index.ts')
  const registration = mainSource.indexOf("app.on('session-created'")
  const readiness = mainSource.indexOf('app.whenReady().then')
  assert.ok(registration >= 0 && registration < readiness)
  assert.match(mainSource.slice(registration, readiness), /initializeContentBlockingForSkippedOnboarding/)
  assert.match(mainSource.slice(readiness, readiness + 400), /initializeContentBlockingForSkippedOnboarding\(\s*session\.defaultSession/)
})

test('Radius routes content-blocking UI to Electron fork APIs without request interception', () => {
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

test('Radius site-menu ad toggle uses contentBlocking instead of inert Chromium ads storage', () => {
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

test('Radius settings read and write Electron content-blocking prefs', () => {
  const settingsStoreSource = readSource('src/main/features/settings/settings-preferences-store.ts')
  const settingsRouterSource = readSource('src/main/features/settings/settings-router.ts')
  const settingsSnapshotSource = readSource('src/main/features/settings/settings-snapshot-builder.ts')
  const nativePrivacyRendererSource = readSource(
    'native/macos-settings/src/controllers/render_rows.inc.mm',
  )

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
  assert.match(nativePrivacyRendererSource, /RowWithId\(rows, @"enable-content-blocking"\)/)
  assert.match(nativePrivacyRendererSource, /contentBlockingEnabled/)
  assert.match(
    nativePrivacyRendererSource,
    /addBlockingCheckbox\(blockAdsRow,\s*@"Block ads"[\s\S]*contentBlockingEnabled/,
  )
  assert.match(
    nativePrivacyRendererSource,
    /addBlockingCheckbox\(blockTrackersRow,\s*@"Block trackers"[\s\S]*contentBlockingEnabled/,
  )
  assert.match(
    nativePrivacyRendererSource,
    /addBlockingCheckbox\(cookieRow,\s*@"Block cookie banners"[\s\S]*contentBlockingEnabled/,
  )
  assert.match(
    settingsRouterSource,
    /case 'update-content-blocking-preference':[\s\S]*setContentBlockingPreference\(action\.key, action\.value\)[\s\S]*reloadActiveTabsForContentBlockingProfile\(\)[\s\S]*scheduleMacPresenterRefresh\(\)/,
  )
  assert.doesNotMatch(settingsRouterSource, /action\.key === 'enabled' && action\.value === false/)
})
