import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * The settings preferences store seeds synchronously at module evaluation
 * from `browserShell.getSettingsPreferencesSync` so a fresh webContents'
 * first render already resolves composer identity from declared defaults
 * (no hardcoded-fallback flash). The stub must be installed before the
 * module is imported — module-scope evaluation is exactly what's under
 * test, which is why this lives in its own file/process.
 */
test('settings preferences store hydrates synchronously from the boot seed', async () => {
  const payload = {
    radiusChatDefaults: {
      model: 'claude-code/fable-5',
      intelligenceLevel: 'high',
      permissions: 'manual',
    },
  }
  ;(globalThis as { window?: unknown }).window = {
    browserShell: {
      getSettingsPreferences: async () => payload,
      getSettingsPreferencesSync: () => payload,
      onSettingsPreferencesUpdated: () => () => {},
    },
  }

  const { settingsPreferencesStore } = await import(
    '../../src/renderer/features/settings/state/settings-preferences-store.ts'
  )
  const { resolveInitialRuntimeSelection } = await import(
    '../../src/renderer/features/chat/runtime/browser-shell-runtime-selection.ts'
  )

  const snapshot = settingsPreferencesStore.getSnapshot()
  assert.equal(snapshot.hydrated, true)
  assert.equal(snapshot.declaredChatDefaults?.model, 'claude-code/fable-5')
  assert.equal(snapshot.declaredChatDefaults?.intelligenceLevel, 'high')
  assert.equal(snapshot.declaredChatDefaults?.permissions, 'manual')

  // The value the composer paints on a brand-new tab's first render.
  const selection = resolveInitialRuntimeSelection(snapshot.declaredChatDefaults, {
    agentExecutionMode: 'project',
  })
  assert.equal(selection.intelligenceLevel, 'high')
})

test('optimistic permission defaults immediately advance the next-tab seed and reject stale replies', async () => {
  const { settingsPreferencesStore } = await import(
    '../../src/renderer/features/settings/state/settings-preferences-store.ts'
  )
  const { buildNewtabPresentationSeed } = await import(
    '../../src/renderer/features/tabs/runtime/newtab-presentation-seed.ts'
  )
  const profile = {
    id: 'profile:test',
    name: 'Test',
    avatar: '',
    partition: 'persist:test',
    createdAtMs: 1,
    color: 'blue',
  }
  const persistedDefaults = {
    model: 'claude-code/fable-5',
    intelligenceLevel: 'high',
  }

  const before = buildNewtabPresentationSeed(profile, settingsPreferencesStore.getSnapshot())
  const connectedProviderSeed = buildNewtabPresentationSeed(
    profile,
    settingsPreferencesStore.getSnapshot(),
    {
      'claude-code': { connected: false },
      'codex-bridge': { connected: true },
      'cursor': { connected: false },
    } as never,
  )
  assert.equal(connectedProviderSeed.runtime.selection.provider, 'codex-bridge')
  assert.equal(connectedProviderSeed.runtime.selection.model, 'codex-bridge/gpt-5.5')
  assert.notEqual(connectedProviderSeed.generation, before.generation)
  const firstMutation = settingsPreferencesStore.optimisticallySetDefaultChatPermissions('full')
  const afterFirstPick = settingsPreferencesStore.getSnapshot()
  const firstSeed = buildNewtabPresentationSeed(profile, afterFirstPick)
  assert.equal(afterFirstPick.declaredChatDefaults?.permissions, 'full')
  assert.equal(firstSeed.runtime.selection.permissionMode, 'auto-approve')
  assert.notEqual(firstSeed.generation, before.generation)

  const secondMutation = settingsPreferencesStore.optimisticallySetDefaultChatPermissions('bypass')
  settingsPreferencesStore.reconcileDefaultChatPermissions(firstMutation, {
    radiusChatDefaults: { ...persistedDefaults, permissions: 'full' },
  })
  assert.equal(
    settingsPreferencesStore.getSnapshot().declaredChatDefaults?.permissions,
    'bypass',
    'an older persistence reply cannot clobber a newer visible choice',
  )

  settingsPreferencesStore.reconcileDefaultChatPermissions(secondMutation, {
    radiusChatDefaults: { ...persistedDefaults, permissions: 'bypass' },
  })
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults?.permissions, 'bypass')

  const failedMutation = settingsPreferencesStore.optimisticallySetDefaultChatPermissions('auto')
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults?.permissions, 'auto')
  settingsPreferencesStore.rollbackDefaultChatPermissions(failedMutation)
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults?.permissions, 'bypass')
})
