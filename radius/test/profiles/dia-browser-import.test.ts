import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { DiscoveredBrowserImportProfile } from '../../src/shared/profiles/contracts.ts'
import {
  discoverBrowserImports,
  refreshDiaPinnedTabsForSelectedProfiles,
} from '../../src/main/features/profiles/import/browser-import-discovery.ts'

function withTempHome(run: (home: string) => void): void {
  const originalHome = process.env.HOME
  const home = mkdtempSync(join(tmpdir(), 'dia-browser-import-'))
  process.env.HOME = home
  try {
    run(home)
  } finally {
    if (originalHome === undefined) {
      delete process.env.HOME
    } else {
      process.env.HOME = originalHome
    }
  }
}

test('Dia import preserves distinct profile labels when Local State repeats names', () => {
  withTempHome((home) => {
    const userDataPath = join(home, 'Library', 'Application Support', 'Dia', 'User Data')
    const profileNames = {
      Default: 'Michael',
      'Profile 1': 'example.test',
      'Profile 2': 'Michael',
      'Profile 3': 'example.test',
      'Profile 4': 'tryinspector.com',
      'Profile 5': 'tryinspector.com',
      'Profile 6': 'example.test',
    }
    for (const directoryName of Object.keys(profileNames)) {
      mkdirSync(join(userDataPath, directoryName), { recursive: true })
    }
    writeFileSync(join(userDataPath, 'Local State'), JSON.stringify({
      profile: {
        last_used: 'Profile 2',
        info_cache: Object.fromEntries(
          Object.entries(profileNames).map(([directoryName, name]) => [directoryName, { name }]),
        ),
      },
    }))

    const diaProfiles = discoverBrowserImports().profiles.filter((entry) => entry.browser === 'dia')
    const namesByDirectory = new Map(
      diaProfiles.map((profile) => [profile.profilePath.split('/').at(-1), profile.profileName]),
    )

    assert.deepEqual(Object.fromEntries(namesByDirectory), {
      'Profile 2': 'Michael 2',
      Default: 'Michael',
      'Profile 1': 'example.test',
      'Profile 3': 'example.test 2',
      'Profile 4': 'tryinspector.com',
      'Profile 5': 'tryinspector.com 2',
      'Profile 6': 'example.test 3',
    })
    assert.equal(
      diaProfiles.find((profile) => profile.profilePath.endsWith('/Profile 2'))?.sourceProfileName,
      'Michael',
    )
  })
})

test('Dia pinned tabs without a readable encrypted store keep the session snapshot', async () => {
  const sessionSnapshot = {
    version: 1 as const,
    tabs: [{ url: 'https://session.test/', title: 'Session tab' }],
    groups: [],
    activeTabIndex: 0,
  }
  const profile: DiscoveredBrowserImportProfile = {
    id: 'dia:profile-2',
    browser: 'dia',
    browserName: 'Dia',
    profileName: 'Michael',
    profilePath: '/tmp/nonexistent/Profile 2',
    userDataPath: '/tmp/nonexistent',
    pendingImportedTabsSnapshot: sessionSnapshot,
    supportedSurfaces: ['tabs'],
    availability: [],
    warnings: [],
  }

  const result = await refreshDiaPinnedTabsForSelectedProfiles([profile], {
    prepareSafeStoragePassword: async () => '',
    readEncryptedPinnedTabsSnapshot: async () => null,
  })

  assert.equal(result.profiles[0], profile)
  assert.deepEqual(result.warnings, [])
})

test('Dia encrypted tab access retries after a failed Safe Storage attempt', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dia-encrypted-tab-retry-'))
  const userDataPath = join(home, 'User Data')
  const profilePath = join(userDataPath, 'Default')
  mkdirSync(profilePath, { recursive: true })
  writeFileSync(join(profilePath, 'tabs.db'), Buffer.alloc(0))

  const profile: DiscoveredBrowserImportProfile = {
    id: 'dia:default',
    browser: 'dia',
    browserName: 'Dia',
    profileName: 'Quentin',
    profilePath,
    userDataPath,
    supportedSurfaces: ['tabs', 'tabGroups', 'bookmarks', 'history', 'cookies', 'passwords'],
    availability: [],
    warnings: [],
  }
  const encryptedSnapshot = {
    version: 1 as const,
    tabs: [{ url: 'https://retry.test/', title: 'Retry succeeded', pinned: true }],
    groups: [],
    activeTabIndex: null,
  }
  let safeStorageAttempts = 0
  let encryptedReadAttempts = 0
  const dependencies = {
    prepareSafeStoragePassword: async () => {
      safeStorageAttempts += 1
      if (safeStorageAttempts === 1) throw new Error('synthetic access denial')
      return 'synthetic-safe-storage-password'
    },
    readEncryptedPinnedTabsSnapshot: async () => {
      encryptedReadAttempts += 1
      return encryptedSnapshot
    },
  }

  const firstAttempt = await refreshDiaPinnedTabsForSelectedProfiles([profile], dependencies)
  assert.equal(safeStorageAttempts, 1)
  assert.equal(encryptedReadAttempts, 0)
  assert.equal(firstAttempt.profiles[0], profile)
  assert.equal(firstAttempt.warnings.length, 1)
  assert.match(firstAttempt.warnings[0] ?? '', /Other selected data can still be imported/)

  const secondAttempt = await refreshDiaPinnedTabsForSelectedProfiles([profile], dependencies)
  assert.equal(safeStorageAttempts, 2)
  assert.equal(encryptedReadAttempts, 1)
  assert.deepEqual(secondAttempt.warnings, [])
  assert.deepEqual(secondAttempt.profiles[0]?.pendingImportedTabsSnapshot, encryptedSnapshot)
})

test('discovery scans only the requested sources', () => {
  withTempHome((home) => {
    const support = join(home, 'Library', 'Application Support')
    for (const root of ['Dia/User Data', 'Google/Chrome', 'Arc/User Data']) {
      mkdirSync(join(support, root, 'Default'), { recursive: true })
      writeFileSync(join(support, root, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Person' } } } }))
    }
    const browsers = (requested?: string[]) => [...new Set(
      discoverBrowserImports(requested ? { browsers: requested } : undefined).profiles.map((profile) => profile.browser),
    )].sort()

    assert.deepEqual(browsers(), ['arc', 'chrome', 'dia'])
    assert.deepEqual(browsers(['dia']), ['dia'])
    assert.deepEqual(browsers(['chrome', 'arc', 'edge']), ['arc', 'chrome'])
    assert.deepEqual(browsers(['edge']), [])
    assert.deepEqual(browsers([]), [])
  })
})
