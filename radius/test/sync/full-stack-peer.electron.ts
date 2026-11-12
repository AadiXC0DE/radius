/** One real sync service per Electron process, with test identity/built-in loaders only. */
import { app, session, dialog, screen } from 'electron'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { browserSync as service } from '../../src/main/features/sync/sync-service'
import type { SyncCategory } from '../../src/main/features/sync/sync-service'
import { handleSyncSettingsAction, syncSettingsRows, syncSettingsState } from '../../src/main/features/sync/sync-settings'
import { getProfileRegistry } from '../../src/main/features/profiles/registry/profile-registry'
import { createProfile } from '../../src/main/features/profiles/import/create-or-import-profile'
import { getRadiusConfig } from '../../src/main/features/settings/radius-config'
import { requireSyncBookmarkSession } from '../../src/main/features/sync/sync-bookmarks'
import type { SyncBookmark } from '../../src/main/features/sync/sync-bookmarks'
import type { BrowserShellPersistedTabEntry } from '../../src/shared/tabs/tab-session'
import { readSyncMap } from '../../src/main/features/sync/sync-model'
import { writeTabSessionProfileSnapshot, readTabSessionWindows } from '../../src/main/features/tabs/tab-session-store'
import { SETTINGS_NATIVE_TOOLBAR_ITEMS } from '../../src/shared/settings/registry'

const directory = process.env.SYNC_TEST_DATA!
assert(directory && process.env.RADIUS_HOME)
mkdirSync(directory, { recursive: true })
app.setPath('userData', directory)
app.dock?.hide()
const ready = app.whenReady().then(async () => {
  assert.equal(process.versions.electron, process.env.RADIUS_SYNC_EXPECT_ELECTRON_VERSION)
  service.start()
  await service.recovery('create') // Serialized startup barrier, no enrollment.
})
process.on('message', async message => {
  const { id, command, args } = message as { id: number; command: string; args: {
    file: string; confirm: boolean; action: Parameters<typeof handleSyncSettingsAction>[0];
    profileId: string; remoteId: string; deviceId: string; name: string; user: string; token: string;
    mode: 'create' | 'join'; category: SyncCategory; enabled: boolean;
    values: Record<string, unknown>; nodes: SyncBookmark[]; tabs: BrowserShellPersistedTabEntry[];
  } }
  try {
    await ready
    const registry = getProfileRegistry()
    const native = () => { const p = registry.getProfile(args.profileId); assert(p); return requireSyncBookmarkSession(session.fromPartition(p.partition)) }
    let result: unknown
    if (command === 'ready') result = { pid: process.pid, electron: process.versions.electron, chrome: process.versions.chrome, userData: app.getPath('userData') }
    else if (command === 'createProfile') result = createProfile({ name: args.name })
    else if (command === 'settingsAction') {
      // Only OS chooser/confirmation interaction is scripted. Recovery-file
      // validation, exclusive creation, enrollment and consent handlers are real.
      dialog.showMessageBox = async () => ({ response: args.confirm ? 1 : 0, checkboxChecked: false })
      dialog.showSaveDialog = async () => ({ canceled: !args.file, filePath: args.file })
      dialog.showOpenDialog = async () => ({ canceled: !args.file, filePaths: args.file ? [args.file] : [] })
      await handleSyncSettingsAction(args.action)
    }
    else if (command === 'rows') result = syncSettingsRows()
    else if (command === 'preview') {
      const display = screen.getAllDisplays().find(d => String(d.id) === process.env.CODEX_VIRTUAL_DISPLAY_ID)
      assert(display, 'A leased virtual display is required')
      const { x, y, width, height } = display.bounds
      assert(width >= 700 && height >= 700)
      process.env.BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION = '1'
      process.env.BROWSER_SHELL_INITIAL_WINDOW_BOUNDS = `${x},${y},${width},${height}`
      const addon = createRequire(__filename)(process.env.SYNC_TEST_SETTINGS_ADDON!)
      const snapshot = { selectedPaneId: 'sync', selectedToolbarItemId: 'sync', toolbarItems: SETTINGS_NATIVE_TOOLBAR_ITEMS,
        appearance: 'light', resolvedAppearance: 'light', metadata: {}, panes: { sync: {
          id: 'sync', label: 'Sync', title: 'Encrypted Sync', toolbarLabel: 'Sync', toolbarIcon: 'arrow.triangle.2.circlepath', kind: 'sync', sync: syncSettingsState(), rows: syncSettingsRows(),
        } } }
      try {
        assert(addon.showSettingsWindow(JSON.stringify(snapshot), { onAction: () => {} }))
        await delay(750)
        const capture = spawnSync('/usr/sbin/screencapture', ['-x', '-R', `${x},${y},${width},${height}`, args.file], { encoding: 'utf8' })
        assert.equal(capture.status, 0, capture.stderr)
      } finally { addon.closeSettingsWindow() }
      result = { enabled: service.status().enabled, profileCount: registry.listProfiles().length, file: args.file }
    }
    else if (command === 'recovery') result = await service.recovery('create')
    else if (command === 'enroll') {
      const recovery = JSON.parse(readFileSync(args.file, 'utf8'))
      await service.enroll(args.mode, await service.recovery('join', recovery))
    } else if (command === 'publish') await service.publishProfile(args.profileId)
    else if (command === 'download') await service.downloadProfile(args.remoteId)
    else if (command === 'link') await service.linkProfile(args.profileId, args.remoteId)
    else if (command === 'unlink') await service.unlinkProfile(args.profileId)
    else if (command === 'category') await service.setCategory(args.category, args.enabled)
    else if (command === 'sync') await service.syncNow()
    else if (command === 'pause') await service.pause()
    else if (command === 'resume') await service.resume()
    else if (command === 'revoke') await service.revoke(args.deviceId)
    else if (command === 'preferences') getRadiusConfig().update(Object.entries(args.values).map(([key, value]) => ({ path: ['profiles', args.profileId, key], value: value === null ? undefined : value })))
    else if (command === 'bookmarks') {
      const ses = native(); const before = await ses.syncBookmarks()
      result = args.nodes ? await ses.syncBookmarks({ expected: before, nodes: args.nodes }) : before
    } else if (command === 'tabs') {
      const now = Date.now()
      assert(writeTabSessionProfileSnapshot(args.profileId, { version: 3, lastActiveWindowId: 'test-window', windows: [{ id: 'test-window', updatedAt: now, activeTabId: args.tabs[0]?.id ?? null, tabs: args.tabs, groups: [] }] }), JSON.stringify(readTabSessionWindows(args.profileId)))
      result = readTabSessionWindows(args.profileId)
    } else if (command === 'account') {
      process.env.SYNC_TEST_USER = args.user; process.env.SYNC_TEST_TOKEN = args.token
      service.accountChanged(); await service.recovery('create')
    } else if (command === 'status') result = {
      ...service.status(), profiles: registry.listProfiles(),
      documents: Object.fromEntries(Object.entries(service.status().state?.engine.documents ?? {}).map(([key, doc]) => [key, readSyncMap(doc.map)])),
      configPath: join(process.env.RADIUS_HOME!, 'config.toml'),
    }
    else throw new Error(`Unknown fixture command ${command}`)
    process.send?.({ id, result })
  } catch (error) { process.send?.({ id, error: error instanceof Error ? error.stack : String(error) }) }
})
process.on('SIGTERM', () => { service.stop(); app.quit() })
