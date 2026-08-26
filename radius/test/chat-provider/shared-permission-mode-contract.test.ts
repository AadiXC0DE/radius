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
  const [
    newtabSource,
    internalPageSource,
    hostSource,
    settingsStoreSource,
    preloadSource,
    mainSource,
    settingsRouterSource,
  ] = await Promise.all([
    readSource('src/renderer/internal-pages/newtab/NewTab.tsx'),
    readSource('src/renderer/internal-pages/chat/main.tsx'),
    readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts'),
    readSource('src/renderer/features/settings/state/settings-preferences-store.ts'),
    readSource('src/preload/lib/browser-shell.ts'),
    readSource('src/main/index.ts'),
    readSource('src/main/features/settings/settings-router.ts'),
  ])

  assert.match(
    newtabSource,
    /sendNewtabSetDefaultChatPermissions\(post, permissionModeForLabel\(next\)\)/,
  )
  assert.match(
    hostSource,
    /optimisticallySetDefaultChatPermissions\(permissions\)[\s\S]*applyOptimisticNewtabRuntimePatch\(\{ permissionMode \}\)[\s\S]*setDefaultChatPermissions\(permissionMode\)/,
  )
  assert.match(
    hostSource,
    /applyOptimisticNewtabRuntimePatch[\s\S]*currentNewtabPresentationSeedRef\.current = optimisticPresentationSeed[\s\S]*staleKeeper\.dispose\(\)[\s\S]*ready: false/,
  )
  assert.match(
    internalPageSource,
    /stageNextTabRuntimeDefaults\(runtimePatch\)[\s\S]*type: 'set-default-chat-permissions'/,
  )
  assert.match(
    hostSource,
    /const createActiveTab = React\.useCallback\([\s\S]*currentNewtabPresentationSeedRef\.current/,
  )
  assert.match(
    settingsStoreSource,
    /mutationId < latestDeclaredChatDefaultMutationId[\s\S]*return/,
  )
  assert.match(preloadSource, /browser-shell:settings:set-default-chat-permissions/)
  assert.match(
    mainSource,
    /agentPermissionSettingFromPermissionMode\(permissionMode\)[\s\S]*setNativeDefaultChatPermissions\(setting\)/,
  )
  assert.match(
    settingsRouterSource,
    /function setNativeDefaultChatPermissions\([\s\S]*writeRadiusChatPermissions\(setting\)[\s\S]*broadcastSettingsPreferences\(\)[\s\S]*scheduleMacPresenterRefresh\(\{ harnessAuthMode: 'cached' \}\)/,
  )
  assert.match(
    settingsRouterSource,
    /requestedHarnessAuthMode === 'cached'[\s\S]*macRefreshHarnessAuthMode = requestedHarnessAuthMode/,
  )
})

test('new tab effort choices persist through the shared Settings default and warm seed', async () => {
  const [
    newtabSource,
    internalPageSource,
    commandSource,
    capabilitiesSource,
    hostSource,
    settingsStoreSource,
    preloadSource,
    mainSource,
    settingsRouterSource,
  ] = await Promise.all([
    readSource('src/renderer/internal-pages/newtab/NewTab.tsx'),
    readSource('src/renderer/internal-pages/chat/main.tsx'),
    readSource('src/shared/internal-pages/newtab-commands.ts'),
    readSource('src/shared/radius-core-surfaces/capabilities.json'),
    readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts'),
    readSource('src/renderer/features/settings/state/settings-preferences-store.ts'),
    readSource('src/preload/lib/browser-shell.ts'),
    readSource('src/main/index.ts'),
    readSource('src/main/features/settings/settings-router.ts'),
  ])

  assert.match(newtabSource, /sendNewtabSetDefaultChatEffort\(post, effort\)/)
  assert.match(
    internalPageSource,
    /shouldPersistChatRuntimeDefault\(\s*resolvedChatId,\s*isStartSurface,\s*\)/,
  )
  assert.match(
    internalPageSource,
    /if \(shouldUpdateSharedRuntimeDefaults\) \{[\s\S]*type: 'set-default-chat-effort'[\s\S]*effort: runtimePatch\.intelligenceLevel[\s\S]*if \(!resolvedChatId\) return[\s\S]*type: 'select-runtime'/,
  )
  assert.match(
    internalPageSource,
    /stageNextTabRuntimeDefaults\(runtimePatch\)[\s\S]*type: 'set-default-chat-effort'/,
  )
  assert.match(commandSource, /post\('newtab:set-default-chat-effort', \{ effort \}\)/)
  assert.match(capabilitiesSource, /"newtab:set-default-chat-effort"/)
  assert.match(
    hostSource,
    /optimisticallySetDefaultChatEffort\(effort\)[\s\S]*applyOptimisticNewtabRuntimePatch\(\{ intelligenceLevel: effort \}\)[\s\S]*setDefaultChatEffort\(effort\)/,
  )
  assert.match(
    hostSource,
    /applyOptimisticNewtabRuntimePatch[\s\S]*staleKeeper\.dispose\(\)[\s\S]*ready: false/,
  )
  assert.match(settingsStoreSource, /optimisticallySetDefaultChatEffort/)
  assert.match(preloadSource, /browser-shell:settings:set-default-chat-effort/)
  assert.match(
    mainSource,
    /isPiCodexIntelligenceLevel\(effort\)[\s\S]*setNativeDefaultChatEffort\(effort\)/,
  )
  assert.match(
    settingsRouterSource,
    /function setNativeDefaultChatEffort\([\s\S]*writeRadiusDeclaredChatDefaults\(\{ intelligenceLevel: effort \}\)[\s\S]*broadcastSettingsPreferences\(\)[\s\S]*scheduleMacPresenterRefresh\(\{ harnessAuthMode: 'cached' \}\)/,
  )
})

test('start-surface permission choices update defaults while conversation choices stay scoped', async () => {
  const [hostSurfaceSource, internalPageSource, commandBridgeSource, routingSource, sendHookSource] = await Promise.all([
    readSource('src/renderer/features/chat/components/chat-surface.tsx'),
    readSource('src/renderer/internal-pages/chat/main.tsx'),
    readSource('src/renderer/features/tabs/hooks/chat-command-bridge.ts'),
    readSource('src/renderer/features/tabs/hooks/use-chat-tab-routing.ts'),
    readSource('src/renderer/features/chat/host/hooks/use-chat-send.ts'),
  ])

  assert.doesNotMatch(hostSurfaceSource, /handlePermissionModeChange[\s\S]{0,700}setDefaultChatPermissions/)
  assert.match(
    internalPageSource,
    /if \(shouldUpdateSharedRuntimeDefaults\) \{[\s\S]*type: 'set-default-chat-permissions'[\s\S]*if \(!resolvedChatId\) return[\s\S]*type: 'select-runtime'/,
  )
  assert.match(
    commandBridgeSource,
    /'set-default-chat-permissions': \(command\)[\s\S]*getDeps\(\)\.setDefaultChatPermissions\(command\.permissionMode\)/,
  )
  assert.match(hostSurfaceSource, /beginConversationTurn: hostActions\.beginConversationTurn/)
  assert.match(commandBridgeSource, /beginConversationTurn\([\s\S]*session\.context\.runtime/)
  assert.match(routingSource, /beginConversationTurn\([\s\S]*enqueuePageChatMessage\(context, initialMessage\)/)
  assert.match(sendHookSource, /beginConversationTurn\([\s\S]*await sendMessage/)
  for (const source of [hostSurfaceSource, commandBridgeSource, routingSource, sendHookSource]) {
    assert.doesNotMatch(source, /scopeConversationRuntime/)
  }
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
