import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { discoverBrowserImports } from '../../src/main/features/profiles/import/browser-import-discovery.ts'

// Browser import reads macOS browser data folders (and Dia is macOS-only);
// on other platforms discovery looks elsewhere, so these run on macOS only.
const macOnly = { skip: process.platform !== 'darwin' ? 'browser import discovery reads macOS paths' : false }

// Runs the real discovery against a synthetic home directory. Nothing reads the
// user's real browsers: HOME points at a fresh temp folder for each test.
function withTempHome(run: (home: string) => void): void {
  const originalHome = process.env.HOME
  const home = mkdtempSync(join(tmpdir(), 'browser-import-order-'))
  process.env.HOME = home
  try {
    run(home)
  } finally {
    if (originalHome === undefined) delete process.env.HOME
    else process.env.HOME = originalHome
  }
}

function chromiumUserData(
  home: string,
  segments: string[],
  profiles: Record<string, Record<string, string>>,
  lastUsed?: string,
): void {
  const userData = join(home, 'Library', 'Application Support', ...segments)
  for (const directory of Object.keys(profiles)) {
    mkdirSync(join(userData, directory), { recursive: true })
    writeFileSync(join(userData, directory, 'Preferences'), '{}')
  }
  writeFileSync(join(userData, 'Local State'), JSON.stringify({
    profile: { info_cache: profiles, ...(lastUsed ? { last_used: lastUsed } : {}) },
  }))
}

test('discovery lists browsers in the fixed Dia, Chrome, Brave priority whatever order they were found in', macOnly, () => {
  withTempHome((home) => {
    chromiumUserData(home, ['BraveSoftware', 'Brave-Browser'], { Default: { name: 'Brave Person' } })
    chromiumUserData(home, ['Google', 'Chrome'], { Default: { name: 'Chrome Person' } })
    chromiumUserData(home, ['Dia', 'User Data'], { Default: { name: 'Dia Person' } })

    const result = discoverBrowserImports({ browsers: ['brave', 'chrome', 'dia'], skipSurfaceProbes: true })

    assert.deepEqual(result.profiles.map((profile) => profile.browser), ['dia', 'chrome', 'brave'])
  })
})

test('Chrome lists Default first, then other profiles by name in natural numeric order', macOnly, () => {
  withTempHome((home) => {
    // last_used does not reorder the discovered list: the NUX import dialog
    // promotes the last-used Chrome profile itself (preferredChromeImportProfile).
    chromiumUserData(home, ['Google', 'Chrome'], {
      Default: { name: 'Personal' },
      'Profile 10': { name: 'Profile 10' },
      'Profile 2': { name: 'Profile 2' },
      'Profile 3': { name: 'Profile 3' },
    }, 'Profile 3')

    const names = discoverBrowserImports({ browsers: ['chrome'], skipSurfaceProbes: true })
      .profiles.map((profile) => profile.profileName)

    assert.deepEqual(names, ['Personal', 'Profile 2', 'Profile 3', 'Profile 10'])
  })
})

test('Chrome without a last-used profile lists Default first', macOnly, () => {
  withTempHome((home) => {
    chromiumUserData(home, ['Google', 'Chrome'], {
      'Profile 1': { name: 'Second' },
      Default: { name: 'First' },
    })

    const names = discoverBrowserImports({ browsers: ['chrome'], skipSurfaceProbes: true })
      .profiles.map((profile) => profile.profileName)

    assert.deepEqual(names, ['First', 'Second'])
  })
})

test('a Chrome profile named after its account domain shows the account first name and domain', macOnly, () => {
  withTempHome((home) => {
    chromiumUserData(home, ['Google', 'Chrome'], {
      Default: { name: 'example.com', gaia_name: 'Quentin Smith', user_name: 'quentin@example.com' },
      'Profile 1': { name: 'other.org', gaia_name: 'Ada Lovelace', user_name: 'ada@example.com' },
      'Profile 2': { gaia_name: 'Grace Hopper' },
      'Profile 3': {},
    })

    const names = Object.fromEntries(discoverBrowserImports({ browsers: ['chrome'], skipSurfaceProbes: true })
      .profiles.map((profile) => [basename(profile.profilePath), profile.profileName]))

    assert.deepEqual(names, {
      // Name matches the account domain: first name plus domain.
      Default: 'Quentin (example.com)',
      // Name is a different domain: keep the name the user gave the profile.
      'Profile 1': 'other.org',
      // No profile name: fall back to the account's full name.
      'Profile 2': 'Grace Hopper',
      // Nothing at all: fall back to the profile directory.
      'Profile 3': 'Profile 3',
    })
  })
})
