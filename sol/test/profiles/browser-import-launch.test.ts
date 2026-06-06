import test from 'node:test'
import assert from 'node:assert/strict'

import {
  runBrowserImportLaunch,
  type BrowserImportLaunchDeps,
} from '../../src/main/features/profiles/import/browser-import-launch.ts'
import { closeBrowserImportSourceWindow } from '../../src/main/features/profiles/import/browser-import-source-window.ts'
import type { BrowserShellProfileRecord } from '../../src/shared/profiles/contracts.ts'

function profile(id: string): BrowserShellProfileRecord {
  return {
    id,
    name: id,
    avatar: '',
    partition: `persist:profile-${id}`,
    createdAtMs: 1,
  }
}

function createDeps(options: {
  profiles: BrowserShellProfileRecord[]
  placeholderProfileId?: string | null
  openedWindowId?: number
}) {
  const events: string[] = []
  let pristineLookupCount = 0
  const deps: BrowserImportLaunchDeps = {
    async runBrowserImportWizard() {
      events.push('run-wizard')
      return options.profiles
    },
    getPristineSyntheticDefaultProfileId() {
      pristineLookupCount += 1
      events.push('get-pristine-default')
      return options.placeholderProfileId ?? 'default'
    },
    setDefaultProfile(profileId) {
      events.push(`set-default:${profileId}`)
    },
    openProfileWindow(profileId) {
      events.push(`open:${profileId}`)
      return { windowId: options.openedWindowId ?? 1 }
    },
    closeSourceWindow(options) {
      events.push(`close-source:${options.importedProfileId}:${options.importedWindowId ?? 'none'}`)
    },
    removePristineSyntheticDefaultProfile(profileId, preferredProfileId) {
      events.push(`remove-pristine:${profileId ?? 'none'}:${preferredProfileId}`)
    },
    refreshApplicationMenu() {
      events.push('refresh-menu')
    },
    refreshSettingsWindow(options) {
      events.push(`refresh-settings:${options.profileId}:${options.section}`)
    },
  }

  return {
    deps,
    events,
    pristineLookupCount: () => pristineLookupCount,
  }
}

test('in-app browser import opens the imported profile and closes the source window without default replacement side effects', async () => {
  const imported = profile('imported-chrome')
  const { deps, events, pristineLookupCount } = createDeps({ profiles: [imported], openedWindowId: 42 })

  const result = await runBrowserImportLaunch({ mode: 'in-app' }, deps)

  assert.deepEqual(result, {
    importedProfileId: imported.id,
    replacedPristineDefault: false,
  })
  assert.equal(pristineLookupCount(), 0)
  assert.deepEqual(events, [
    'run-wizard',
    `open:${imported.id}`,
    `close-source:${imported.id}:42`,
    'refresh-menu',
    `refresh-settings:${imported.id}:profiles`,
  ])
})

test('NUX browser import replaces the pristine default before opening the imported profile', async () => {
  const imported = profile('imported-chrome')
  const { deps, events, pristineLookupCount } = createDeps({
    profiles: [imported],
    placeholderProfileId: 'default',
  })

  const result = await runBrowserImportLaunch({ mode: 'nux' }, deps)

  assert.deepEqual(result, {
    importedProfileId: imported.id,
    replacedPristineDefault: true,
  })
  assert.equal(pristineLookupCount(), 1)
  assert.deepEqual(events, [
    'get-pristine-default',
    'run-wizard',
    `set-default:${imported.id}`,
    `open:${imported.id}`,
    `remove-pristine:default:${imported.id}`,
    'refresh-menu',
    `refresh-settings:${imported.id}:profiles`,
  ])
})

test('browser import launch does not mutate anything when the wizard imports no profiles', async () => {
  const { deps: inAppDeps, events: inAppEvents, pristineLookupCount: inAppLookups } = createDeps({
    profiles: [],
  })
  const { deps: nuxDeps, events: nuxEvents, pristineLookupCount: nuxLookups } = createDeps({
    profiles: [],
    placeholderProfileId: 'default',
  })

  assert.equal(await runBrowserImportLaunch({ mode: 'in-app' }, inAppDeps), null)
  assert.equal(await runBrowserImportLaunch({ mode: 'nux' }, nuxDeps), null)

  assert.equal(inAppLookups(), 0)
  assert.deepEqual(inAppEvents, ['run-wizard'])
  assert.equal(nuxLookups(), 1)
  assert.deepEqual(nuxEvents, ['get-pristine-default', 'run-wizard'])
})

test('browser import source-window cleanup only closes an existing profile source window', () => {
  const events: string[] = []
  const sourceWindow = {
    id: 7,
    isDestroyed: () => false,
    close: () => {
      events.push('close')
    },
  }

  assert.equal(closeBrowserImportSourceWindow({
    sourceWindow,
    importedWindowId: 7,
    getWindowProfileId: () => 'source-profile',
  }), false)
  assert.deepEqual(events, [])

  assert.equal(closeBrowserImportSourceWindow({
    sourceWindow,
    importedWindowId: 42,
    getWindowProfileId: () => null,
  }), false)
  assert.deepEqual(events, [])

  assert.equal(closeBrowserImportSourceWindow({
    sourceWindow,
    importedWindowId: 42,
    getWindowProfileId: () => 'source-profile',
  }), true)
  assert.deepEqual(events, ['close'])
})
