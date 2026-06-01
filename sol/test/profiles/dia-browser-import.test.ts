import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { discoverBrowserImports } from '../../src/main/features/profiles/import/browser-import-discovery.ts'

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

test('Dia import appends pinned favorites that are absent from Chromium session tabs', () => {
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
      { url: 'https://accounts.google.com/b/0/AddMailService', pinned: true },
      { url: 'https://www.reddit.com/', pinned: true },
      { url: 'https://arxiv.org/abs/2504.13587', pinned: false },
      { url: 'https://www.figma.com/login', pinned: true },
    ])
  })
})
