import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  permissionLabelForSetting,
  permissionPickMatchesSetting,
} from '../../src/renderer/internal-pages/newtab/helpers/control-options.ts'
import { runtimeGlobalSnapshotFromSettings } from '../../src/renderer/internal-pages/newtab/use-newtab-snapshot.ts'

const repoRoot = join(import.meta.dirname, '../..')

async function readSource(relativePath: string): Promise<string> {
  return readFile(join(repoRoot, relativePath), 'utf8')
}

test('settings exposes one shared permission default from every configurable provider row', async () => {
  const source = await readSource('src/main/features/settings/settings-snapshot-builder.ts')

  assert.match(source, /buildNativePermissionsControl\(options\.permissions\)/)
  assert.match(source, /type: 'set-default-agent-permissions'/)
  assert.doesNotMatch(source, /options\.agentPermissions\?\.\[config\.runtimeProvider\]/)
})

test('new tab keeps one permission override while switching providers', async () => {
  const [source, hostBridgeSource, pageSnapshotSource] = await Promise.all([
    readSource('src/renderer/internal-pages/newtab/NewTab.tsx'),
    readSource('src/renderer/features/tabs/hooks/use-newtab-snapshot-bridge.ts'),
    readSource('src/renderer/internal-pages/newtab/use-newtab-snapshot.ts'),
  ])

  assert.match(source, /useState<PermissionOption \| null>\(null\)/)
  assert.match(source, /permissionPick\s*\?\? permissionLabelForSetting\(global\.permissions\)/)
  assert.match(source, /sendNewtabSetDefaultChatPermissions\(post, permissionModeForLabel\(next\)\)/)
  assert.match(source, /permissionPickMatchesSetting\(permissionPick, global\.permissions\)/)
  assert.doesNotMatch(source, /permissionPickByProvider/)
  assert.match(
    hostBridgeSource,
    /permissions: settingsPreferences\.declaredChatDefaults\.permissions/,
  )
  assert.match(
    pageSnapshotSource,
    /runtimeSnapshot\.permissions = settingsPreferences\.declaredChatDefaults\.permissions/,
  )
})

test('new tab settings snapshot carries the raw shared permission value', () => {
  const snapshot = runtimeGlobalSnapshotFromSettings({
    preferences: {},
    piRuntimeModelOverrides: {},
    agentHarnessRuntimeCatalogs: {},
    agentHarnessModelCatalogs: {},
    declaredChatDefaults: {
      model: 'claude-code/fable-5',
      permissions: 'manual',
    },
    revision: 1,
    hydrated: true,
  })

  assert.equal(snapshot.permissions, 'manual')
  assert.equal(permissionLabelForSetting(snapshot.permissions), 'Ask every time')
})

test('optimistic new tab permissions survive stale snapshots until the setting matches', () => {
  assert.equal(permissionPickMatchesSetting('Auto approve', 'manual'), false)
  assert.equal(permissionPickMatchesSetting('Auto approve', 'auto'), false)
  assert.equal(permissionPickMatchesSetting('Auto approve', 'full'), true)
  assert.equal(permissionPickMatchesSetting(null, 'full'), false)
})

test('new tab permission choices persist through the shared Settings default', async () => {
  const [newtabSource, hostSource, preloadSource, mainSource] = await Promise.all([
    readSource('src/renderer/internal-pages/newtab/NewTab.tsx'),
    readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts'),
    readSource('src/preload/lib/browser-shell.ts'),
    readSource('src/main/index.ts'),
  ])

  assert.match(
    newtabSource,
    /sendNewtabSetDefaultChatPermissions\(post, permissionModeForLabel\(next\)\)/,
  )
  assert.match(hostSource, /window\.browserShell\.setDefaultChatPermissions\(permissionMode\)/)
  assert.match(preloadSource, /browser-shell:settings:set-default-chat-permissions/)
  assert.match(
    mainSource,
    /agentPermissionSettingFromPermissionMode\(permissionMode\)[\s\S]*setNativeDefaultChatPermissions\(setting\)/,
  )
})

test('full-screen and side-chat model switches do not rewrite the shared permission mode', async () => {
  const sources = await Promise.all([
    readSource('src/renderer/internal-pages/chat/main.tsx'),
    readSource('src/renderer/features/chat/components/chat-surface.tsx'),
  ])

  for (const source of sources) {
    assert.doesNotMatch(source, /permissionModeForProviderSwitch/)
    assert.doesNotMatch(source, /permissionModeByProvider/)
  }
})
