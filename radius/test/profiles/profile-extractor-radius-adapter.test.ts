import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type {
  BrowserDiscoveryResult,
  ExtractableBrowser,
  ExtractedProfileCandidate,
  ExtractedTabsSnapshot,
} from '@inspector/profile-extractor'
import {
  toRadiusDiscoverBrowserImportsResult,
  toRadiusImportedTabsSnapshot,
  toRadiusImportBrowserProfileInput,
} from '../../src/main/features/profiles/import/lib/profile-extractor-radius-adapter.ts'

function profileCandidate(
  browser: ExtractableBrowser,
  overrides: Partial<ExtractedProfileCandidate> = {},
): ExtractedProfileCandidate {
  return {
    id: `${browser}:/Users/example/${browser}/Default`,
    browser,
    browserName: browser === 'chrome' ? 'Google Chrome' : browser[0].toUpperCase() + browser.slice(1),
    profileName: 'Default',
    profilePath: `/Users/example/${browser}/Default`,
    supportedSurfaces: ['tabs', 'tabGroups', 'liveTabs', 'diaPinnedTabs'],
    availability: [
      { surface: 'tabs', available: true },
      { surface: 'tabGroups', available: true, warning: 'Groups may require source-specific metadata.' },
      { surface: 'passwords', available: true, requiresUserConsent: true },
      { surface: 'liveTabs', available: true, requiresUserConsent: true },
    ],
    warnings: [],
    ...overrides,
  }
}

function writeChromiumFaviconDb(profilePath: string, pageUrl: string, imageHex: string): void {
  mkdirSync(profilePath, { recursive: true })
  execFileSync('sqlite3', [join(profilePath, 'Favicons'), `
    CREATE TABLE icon_mapping (page_url LONGVARCHAR, icon_id INTEGER);
    CREATE TABLE favicons (id INTEGER PRIMARY KEY, url LONGVARCHAR);
    CREATE TABLE favicon_bitmaps (icon_id INTEGER, width INTEGER, image_data BLOB);
    INSERT INTO icon_mapping VALUES ('${pageUrl}', 1);
    INSERT INTO favicons VALUES (1, '${pageUrl}favicon.ico');
    INSERT INTO favicon_bitmaps VALUES (1, 32, X'${imageHex}');
  `])
}

test('profile extractor adapter maps packaged browser discovery into Radius contracts', () => {
  const discovery: BrowserDiscoveryResult = {
    profiles: (['arc', 'dia', 'chrome', 'safari'] as const).map((browser) =>
      profileCandidate(browser, {
        warnings: [{
          code: `${browser}_note`,
          message: `${browser} warning`,
          browser,
          recoverable: true,
        }],
      })
    ),
    warnings: [{ code: 'top_level', message: 'Discovery warning', recoverable: true }],
  }

  const radiusDiscovery = toRadiusDiscoverBrowserImportsResult(discovery)

  assert.deepEqual(radiusDiscovery.profiles.map((profile) => profile.browser), [
    'arc',
    'dia',
    'chrome',
    'safari',
  ])
  assert.deepEqual(radiusDiscovery.profiles[0]?.supportedSurfaces, ['tabs', 'tabGroups'])
  assert.deepEqual(radiusDiscovery.profiles[0]?.availability, [
    { surface: 'tabs', available: true },
    { surface: 'tabGroups', available: true, warning: 'Groups may require source-specific metadata.' },
    { surface: 'passwords', available: true, requiresUserConsent: true },
  ])
  assert.deepEqual(radiusDiscovery.profiles.map((profile) => profile.warnings), [
    ['arc_note: arc warning'],
    ['dia_note: dia warning'],
    ['chrome_note: chrome warning'],
    ['safari_note: safari warning'],
  ])
  assert.deepEqual(radiusDiscovery.warnings, ['top_level: Discovery warning'])
})

test('profile extractor adapter preserves source window and active identity', () => {
  const packageSnapshot: ExtractedTabsSnapshot = {
    version: 1,
    tabs: [
      {
        url: 'https://left.example/',
        title: 'Left',
        sourceId: 'left-source',
        groupId: 'research',
        pinned: true,
        windowId: 'window-1',
        active: true,
      },
      {
        url: 'https://right.example/',
        title: 'Right',
        windowId: 'window-1',
      },
    ],
    groups: [{
      id: 'research',
      name: 'Research',
      collapsed: false,
      createdAt: 123,
      pinned: true,
      tabIndexes: [0],
    }],
    splits: [{
      id: 'split-1',
      axis: 'horizontal',
      tabIndexes: [0, 1],
      sizes: [0.4, 0.6],
      activeTabIndex: 0,
    }],
    activeTabIndex: 0,
  }

  const radiusSnapshot = toRadiusImportedTabsSnapshot(packageSnapshot)

  assert.deepEqual(radiusSnapshot, {
    version: 1,
    tabs: [
      {
        url: 'https://left.example/',
        title: 'Left',
        sourceId: 'left-source',
        groupId: 'research',
        pinned: true,
        windowId: 'window-1',
        active: true,
      },
      {
        url: 'https://right.example/',
        title: 'Right',
        windowId: 'window-1',
      },
    ],
    groups: [{
      id: 'research',
      name: 'Research',
      collapsed: false,
      createdAt: 123,
      pinned: true,
      tabIndexes: [0],
    }],
    splits: [{
      id: 'split-1',
      axis: 'horizontal',
      tabIndexes: [0, 1],
      sizes: [0.4, 0.6],
      activeTabIndex: 0,
    }],
    activeTabIndex: 0,
  })

  packageSnapshot.groups[0]?.tabIndexes.push(99)
  if (packageSnapshot.splits?.[0]?.sizes) packageSnapshot.splits[0].sizes[0] = 0.1

  assert.deepEqual(radiusSnapshot?.groups[0]?.tabIndexes, [0])
  assert.deepEqual(radiusSnapshot?.splits?.[0]?.sizes, [0.4, 0.6])
})

test('profile extractor adapter seeds imported tab favicons from source caches', () => {
  const home = mkdtempSync(join(tmpdir(), 'profile-extractor-radius-adapter-favicons-'))
  const chromeProfilePath = join(home, 'Chrome', 'Default')
  writeChromiumFaviconDb(chromeProfilePath, 'https://left.example/', '89504E47')

  const chromeProfile = profileCandidate('chrome', {
    profilePath: chromeProfilePath,
    pendingTabsSnapshot: {
      version: 1,
      tabs: [
        { url: 'https://left.example/#section', title: 'Left' },
        { url: 'https://missing.example/', title: 'Missing' },
      ],
      groups: [],
      activeTabIndex: 0,
    },
  })

  const arcUserDataPath = join(home, 'Arc', 'User Data')
  const arcProfilePath = join(arcUserDataPath, 'Default')
  const arcSidebarCachePath = join(dirname(arcUserDataPath), 'SidebarItemsFaviconCache')
  const arcItemId = 'arc-sidebar-item'
  mkdirSync(arcProfilePath, { recursive: true })
  mkdirSync(arcSidebarCachePath, { recursive: true })
  writeFileSync(
    join(arcSidebarCachePath, createHash('md5').update(arcItemId).digest('hex')),
    Buffer.from([1, 2, 3]),
  )

  const arcProfile = profileCandidate('arc', {
    profilePath: arcProfilePath,
    userDataPath: arcUserDataPath,
    pendingTabsSnapshot: {
      version: 1,
      tabs: [{ url: 'https://arc.example/', title: 'Arc', sourceId: arcItemId }],
      groups: [],
      activeTabIndex: 0,
    },
  })

  const discovery = toRadiusDiscoverBrowserImportsResult({
    profiles: [chromeProfile, arcProfile],
    warnings: [],
  })

  assert.deepEqual(discovery.profiles[0]?.pendingImportedTabsSnapshot?.tabs.map((tab) => tab.favicons), [
    ['data:image/png;base64,iVBORw=='],
    undefined,
  ])
  assert.deepEqual(discovery.profiles[1]?.pendingImportedTabsSnapshot?.tabs[0]?.favicons, [
    'data:image/png;base64,AQID',
  ])
})

test('profile extractor adapter maps selected package profiles to Radius import inputs', () => {
  const arcProfile = profileCandidate('arc', {
    profileName: 'Quentin',
    userDataPath: '/Users/example/Arc/User Data',
    workspaceId: 'workspace-1',
    workspaceName: 'Quentin',
    pendingTabsSnapshot: {
      version: 1,
      tabs: [{ url: 'https://arc.example/' }],
      groups: [],
      activeTabIndex: 0,
    },
  })
  const safariProfile = profileCandidate('safari', {
    profilePath: '/Users/example/Library/Safari',
  })

  assert.deepEqual(toRadiusImportBrowserProfileInput(arcProfile, { tabs: true, tabGroups: true }), {
    sourceBrowser: 'arc',
    sourceProfilePath: '/Users/example/arc/Default',
    sourceUserDataPath: '/Users/example/Arc/User Data',
    sourceProfileName: 'Quentin',
    sourceWorkspaceId: 'workspace-1',
    sourceWorkspaceName: 'Quentin',
    importOptions: { tabs: true, tabGroups: true },
    pendingImportedTabsSnapshot: {
      version: 1,
      tabs: [{ url: 'https://arc.example/' }],
      groups: [],
      activeTabIndex: 0,
    },
  })

  assert.deepEqual(toRadiusImportBrowserProfileInput(safariProfile, {
    safariArchivePath: '/tmp/Safari Export.zip',
    importOptions: { passwords: true },
  }), {
    sourceBrowser: 'safari',
    sourceProfilePath: '/tmp/Safari Export.zip',
    sourceUserDataPath: '/Users/example/Library/Safari',
    sourceProfileName: 'Default',
    importOptions: { passwords: true },
  })
})
