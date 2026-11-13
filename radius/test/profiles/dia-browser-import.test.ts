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

type AnyBuffer = Buffer<ArrayBufferLike>

function int32(value: number): AnyBuffer {
  const buffer = Buffer.alloc(4)
  buffer.writeInt32LE(value)
  return buffer
}

function alignPickleValue(value: AnyBuffer): AnyBuffer {
  const paddingLength = (4 - (value.length % 4)) % 4
  return paddingLength === 0 ? value : Buffer.concat([value, Buffer.alloc(paddingLength)])
}

function pickleString(value: string): AnyBuffer {
  const encoded = Buffer.from(value, 'utf8')
  return alignPickleValue(Buffer.concat([int32(encoded.length), encoded]))
}

function pickleString16(value: string): AnyBuffer {
  const encoded = Buffer.from(value, 'utf16le')
  return alignPickleValue(Buffer.concat([int32(value.length), encoded]))
}

function pickle(parts: AnyBuffer[]): AnyBuffer {
  const payload = Buffer.concat(parts)
  const header = Buffer.alloc(4)
  header.writeUInt32LE(payload.length)
  return Buffer.concat([header, payload])
}

function command(id: number, payload: AnyBuffer = Buffer.alloc(0)): AnyBuffer {
  const header = Buffer.alloc(3)
  header.writeUInt16LE(payload.length + 1, 0)
  header[2] = id
  return Buffer.concat([header, payload])
}

function session(commands: AnyBuffer[]): AnyBuffer {
  const header = Buffer.alloc(8)
  header.write('SNSS', 0, 'ascii')
  header.writeInt32LE(3, 4)
  return Buffer.concat([header, ...commands])
}

function idAndIndex(id: number, index: number): AnyBuffer {
  return Buffer.concat([int32(id), int32(index)])
}

function setTabWindow(windowId: number, tabId: number): AnyBuffer {
  return Buffer.concat([int32(windowId), int32(tabId)])
}

function updateTabNavigation(tabId: number, index: number, url: string, title: string): AnyBuffer {
  return pickle([
    int32(tabId),
    int32(index),
    pickleString(url),
    pickleString16(title),
    pickleString(''),
    int32(0),
  ])
}

function browserSessionForTabs(tabs: Array<{ id: number; url: string; title: string }>): AnyBuffer {
  const windowId = 1
  return session([
    ...tabs.flatMap((tab, index) => [
      command(0, setTabWindow(windowId, tab.id)),
      command(2, idAndIndex(tab.id, index)),
      command(6, updateTabNavigation(tab.id, 0, tab.url, tab.title)),
      command(7, idAndIndex(tab.id, 0)),
    ]),
    command(8, idAndIndex(windowId, 0)),
    command(20, int32(windowId)),
  ])
}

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

test('Dia import overlays flushed favorites onto Chromium session tabs as pinned tabs', () => {
  withTempHome((home) => {
    const userDataPath = join(home, 'Library', 'Application Support', 'Dia', 'User Data')
    const profilePath = join(userDataPath, 'Default')
    const sessionsPath = join(profilePath, 'Sessions')
    mkdirSync(sessionsPath, { recursive: true })
    writeFileSync(join(userDataPath, 'Local State'), JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: 'Quentin' },
        },
      },
    }))
    writeFileSync(join(sessionsPath, 'Session_10'), browserSessionForTabs([
      { id: 101, url: 'https://www.figma.com/login', title: 'Login | Figma' },
      { id: 102, url: 'https://accounts.google.com/b/0/AddMailService', title: 'Google Accounts' },
      { id: 103, url: 'https://www.reddit.com/', title: 'Reddit' },
      { id: 104, url: 'https://arxiv.org/abs/2504.13587', title: 'RAG Without the Lag' },
    ]))
    writeFileSync(join(home, 'Library', 'Application Support', 'Dia', 'StorableProfileContainers.json'), JSON.stringify({
      version: 3,
      containers: [{
        id: {
          profileID: 'Profile 1',
          container: { favorites: {} },
        },
        tabs: [
          {
            id: 'figma-pin',
            contents: [{
              variant: {
                webContent: {
                  _0: {
                    url: 'https://www.figma.com/login',
                    title: 'Login | Figma',
                  },
                },
              },
            }],
          },
          {
            id: 'google-pin',
            contents: [{
              variant: {
                webContent: {
                  _0: {
                    url: 'https://accounts.google.com/b/0/AddMailService',
                    title: 'Google Accounts',
                  },
                },
              },
            }],
          },
          {
            id: 'reddit-pin',
            url: 'https://www.reddit.com/',
            title: 'Reddit',
          },
        ],
      }],
    }))

    const profile = discoverBrowserImports().profiles.find((entry) => entry.browser === 'dia')

    assert.equal(profile?.profileName, 'Quentin')
    assert.deepEqual(profile?.pendingImportedTabsSnapshot?.tabs.map((tab) => ({
      url: tab.url,
      pinned: tab.pinned === true,
    })), [
      { url: 'https://www.figma.com/login', pinned: true },
      { url: 'https://accounts.google.com/b/0/AddMailService', pinned: true },
      { url: 'https://www.reddit.com/', pinned: true },
      { url: 'https://arxiv.org/abs/2504.13587', pinned: false },
    ])
  })
})

test('Dia import preserves sidebar order including favorites absent from Chromium sessions', () => {
  withTempHome((home) => {
    const userDataPath = join(home, 'Library', 'Application Support', 'Dia', 'User Data')
    const profilePath = join(userDataPath, 'Default')
    const sessionsPath = join(profilePath, 'Sessions')
    mkdirSync(sessionsPath, { recursive: true })
    writeFileSync(join(userDataPath, 'Local State'), JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: 'Quentin' },
        },
      },
    }))
    writeFileSync(join(sessionsPath, 'Session_10'), browserSessionForTabs([
      { id: 102, url: 'https://accounts.google.com/b/0/AddMailService', title: 'Google Accounts' },
      { id: 103, url: 'https://www.reddit.com/', title: 'Reddit' },
      { id: 104, url: 'https://arxiv.org/abs/2504.13587', title: 'RAG Without the Lag' },
    ]))
    writeFileSync(join(home, 'Library', 'Application Support', 'Dia', 'StorableProfileContainers.json'), JSON.stringify({
      version: 3,
      containers: [{
        id: {
          profileID: 'Profile 1',
          container: { favorites: {} },
        },
        tabs: [
          {
            id: 'figma-pin',
            contents: [{
              variant: {
                webContent: {
                  _0: {
                    url: 'https://www.figma.com/login',
                    title: 'Login | Figma',
                  },
                },
              },
            }],
          },
          {
            id: 'google-pin',
            url: 'https://accounts.google.com/b/0/AddMailService',
            title: 'Google Accounts',
          },
          {
            id: 'reddit-pin',
            url: 'https://www.reddit.com/',
            title: 'Reddit',
          },
        ],
      }],
    }))

    const profile = discoverBrowserImports().profiles.find((entry) => entry.browser === 'dia')

    assert.deepEqual(profile?.pendingImportedTabsSnapshot?.tabs.map((tab) => ({
      url: tab.url,
      pinned: tab.pinned === true,
    })), [
      { url: 'https://www.figma.com/login', pinned: true },
      { url: 'https://accounts.google.com/b/0/AddMailService', pinned: true },
      { url: 'https://www.reddit.com/', pinned: true },
      { url: 'https://arxiv.org/abs/2504.13587', pinned: false },
    ])
  })
})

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

test('Dia live pinned-tab fallback matches original labels after duplicate names are disambiguated', async () => {
  const profile: DiscoveredBrowserImportProfile = {
    id: 'dia:profile-2',
    browser: 'dia',
    browserName: 'Dia',
    profileName: 'Michael 2',
    sourceProfileName: 'Michael',
    profilePath: '/tmp/nonexistent/Profile 2',
    userDataPath: '/tmp/nonexistent',
    supportedSurfaces: ['tabs'],
    availability: [],
    warnings: [],
  }

  const result = await refreshDiaPinnedTabsForSelectedProfiles([profile], {
    prepareSafeStoragePassword: async () => '',
    readEncryptedPinnedTabsSnapshot: async () => null,
    readLivePinnedTabsSnapshot: async () => ({
      version: 1,
      tabs: [{ url: 'https://live-only.test/', title: 'Live only', pinned: true }],
      groups: [],
      activeTabIndex: null,
    }),
    readFrontWindowTitle: async () => 'Michael',
  })

  assert.deepEqual(result.profiles[0]?.pendingImportedTabsSnapshot?.tabs, [
    { url: 'https://live-only.test/', title: 'Live only', pinned: true },
  ])
})

test('Dia live pinned-tab fallback does not guess between duplicate-name profiles', async () => {
  const profiles: DiscoveredBrowserImportProfile[] = ['Default', 'Profile 2'].map((directoryName, index) => ({
    id: `dia:${directoryName}`,
    browser: 'dia',
    browserName: 'Dia',
    profileName: index === 0 ? 'Michael' : 'Michael 2',
    sourceProfileName: 'Michael',
    profilePath: `/tmp/nonexistent/${directoryName}`,
    userDataPath: '/tmp/nonexistent',
    supportedSurfaces: ['tabs'],
    availability: [],
    warnings: [],
  }))

  const result = await refreshDiaPinnedTabsForSelectedProfiles(profiles, {
    prepareSafeStoragePassword: async () => '',
    readEncryptedPinnedTabsSnapshot: async () => null,
    readLivePinnedTabsSnapshot: async () => ({
      version: 1,
      tabs: [{ url: 'https://live-only.test/', title: 'Live only', pinned: true }],
      groups: [],
      activeTabIndex: null,
    }),
    readFrontWindowTitle: async () => 'Michael',
  })

  assert.equal(result.profiles[0]?.pendingImportedTabsSnapshot, undefined)
  assert.equal(result.profiles[1]?.pendingImportedTabsSnapshot, undefined)
  assert.deepEqual(result.warnings, [
    'Dia live tabs could not be matched to a unique selected profile. Other selected data can still be imported.',
  ])
})

test('Dia live pinned-tab fallback does not use session overlap to guess between duplicate titles', async () => {
  const profiles: DiscoveredBrowserImportProfile[] = [
    {
      id: 'dia:Default',
      browser: 'dia',
      browserName: 'Dia',
      profileName: 'Michael',
      sourceProfileName: 'Michael',
      profilePath: '/tmp/nonexistent/Default',
      userDataPath: '/tmp/nonexistent',
      supportedSurfaces: ['tabs'],
      availability: [],
      warnings: [],
    },
    {
      id: 'dia:Profile 2',
      browser: 'dia',
      browserName: 'Dia',
      profileName: 'Michael 2',
      sourceProfileName: 'Michael',
      profilePath: '/tmp/nonexistent/Profile 2',
      userDataPath: '/tmp/nonexistent',
      pendingImportedTabsSnapshot: {
        version: 1,
        tabs: [{ url: 'https://matching-session.test/', title: 'Session tab' }],
        groups: [],
        activeTabIndex: 0,
      },
      supportedSurfaces: ['tabs'],
      availability: [],
      warnings: [],
    },
  ]

  const result = await refreshDiaPinnedTabsForSelectedProfiles(profiles, {
    prepareSafeStoragePassword: async () => '',
    readEncryptedPinnedTabsSnapshot: async () => null,
    readLivePinnedTabsSnapshot: async () => ({
      version: 1,
      tabs: [{ url: 'https://matching-session.test/', title: 'Live pinned tab', pinned: true }],
      groups: [],
      activeTabIndex: null,
    }),
    readFrontWindowTitle: async () => 'Michael',
  })

  assert.equal(result.profiles[0]?.pendingImportedTabsSnapshot, undefined)
  assert.deepEqual(result.profiles[1]?.pendingImportedTabsSnapshot?.tabs, [
    { url: 'https://matching-session.test/', title: 'Session tab' },
  ])
  assert.deepEqual(result.warnings, [
    'Dia live tabs could not be matched to a unique selected profile. Other selected data can still be imported.',
  ])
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
    readLivePinnedTabsSnapshot: async () => null,
    readFrontWindowTitle: async () => null,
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

test('Dia encrypted tab refresh yields to the event loop while profile data is read', async () => {
  const home = mkdtempSync(join(tmpdir(), 'dia-encrypted-tab-responsive-'))
  const userDataPath = join(home, 'User Data')
  const profilePath = join(userDataPath, 'Default')
  mkdirSync(profilePath, { recursive: true })
  writeFileSync(join(profilePath, 'tabs.db'), Buffer.alloc(0))

  const profile: DiscoveredBrowserImportProfile = {
    id: 'dia:responsive',
    browser: 'dia',
    browserName: 'Dia',
    profileName: 'Responsive',
    profilePath,
    userDataPath,
    supportedSurfaces: ['tabs'],
    availability: [],
    warnings: [],
  }
  let timerFired = false
  const refreshPromise = refreshDiaPinnedTabsForSelectedProfiles([profile], {
    prepareSafeStoragePassword: async () => 'synthetic-safe-storage-password',
    readEncryptedPinnedTabsSnapshot: async () => {
      await new Promise((resolve) => setTimeout(resolve, 25))
      return null
    },
    readLivePinnedTabsSnapshot: async () => null,
    readFrontWindowTitle: async () => null,
  })
  setTimeout(() => {
    timerFired = true
  }, 0)

  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(timerFired, true)
  await refreshPromise
})
