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
    enterDuringTurn: 'steer',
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
  assert.equal(snapshot.enterDuringTurn, 'steer')
  assert.equal(snapshot.declaredChatDefaults?.model, 'claude-code/fable-5')
  assert.equal(snapshot.declaredChatDefaults?.intelligenceLevel, 'high')
  assert.equal(snapshot.declaredChatDefaults?.permissions, 'manual')

  // The value the composer paints on a brand-new tab's first render.
  const selection = resolveInitialRuntimeSelection(snapshot.declaredChatDefaults, {
    agentExecutionMode: 'project',
  })
  assert.equal(selection.intelligenceLevel, 'high')
})

test('a tab creation seed outranks a stale synchronous settings snapshot until the host snapshot arrives', async () => {
  const {
    initialNewtabGlobalSnapshotFromSources,
    shouldApplyLocalSettingsRuntimeSnapshot,
  } = await import('../../src/renderer/internal-pages/newtab/use-newtab-snapshot.ts')
  const { settingsPreferencesSnapshotFromPreferences } = await import(
    '../../src/renderer/features/settings/state/settings-preferences-store.ts'
  )
  const { createNewtabPresentationSeed } = await import(
    '../../src/shared/internal-pages/newtab-presentation-seed.ts'
  )

  const staleSettings = settingsPreferencesSnapshotFromPreferences({
    enterDuringTurn: 'steer',
    radiusChatDefaults: {
      model: 'codex-bridge/gpt-5.4',
      intelligenceLevel: 'high',
      permissions: 'auto',
    },
  })
  const seededSelection = {
    ...staleSettings.declaredChatDefaults,
  }
  const presentationSeed = createNewtabPresentationSeed({
    profile: {
      id: 'profile:permission-race',
      colorId: 'blue',
      colorHex: '#0a84ff',
      offTheRecord: false,
    },
    runtime: {
      selection: {
        provider: 'codex-bridge',
        model: 'codex-bridge/gpt-5.4',
        intelligenceLevel: 'high',
        speed: 'standard',
        agentExecutionMode: 'project',
        permissionMode: 'auto-approve',
        chatMode: 'agent',
      },
      modelLabel: 'GPT-5.4',
      intelligenceLabel: 'High',
      intelligenceBars: 3,
      intelligenceTotalBars: 4,
      showIntelligence: true,
      showSpeed: true,
    },
  })

  assert.equal(seededSelection.permissions, 'auto')
  assert.equal(initialNewtabGlobalSnapshotFromSources(staleSettings, presentationSeed).enterDuringTurn, 'steer')
  assert.equal(
    initialNewtabGlobalSnapshotFromSources(staleSettings, presentationSeed)
      .defaultRuntimeSelection.permissionMode,
    'auto-approve',
  )
  assert.equal(shouldApplyLocalSettingsRuntimeSnapshot(true, true, false), false)
  assert.equal(shouldApplyLocalSettingsRuntimeSnapshot(true, false, false), true)
  assert.equal(shouldApplyLocalSettingsRuntimeSnapshot(true, false, true), false)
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
  const buildSeed = (agentAuthStatuses?: Parameters<typeof buildNewtabPresentationSeed>[2]) =>
    buildNewtabPresentationSeed(
      profile,
      settingsPreferencesStore.getSnapshot(),
      agentAuthStatuses,
    )
  const persistedDefaults = {
    model: 'claude-code/fable-5',
    intelligenceLevel: 'high',
  }

  const before = buildSeed()
  const connectedProviderSeed = buildSeed({
    'claude-code': { connected: false },
    'codex-bridge': { connected: true },
    'cursor': { connected: false },
  } as never)
  assert.equal(connectedProviderSeed.runtime.selection.provider, 'codex-bridge')
  assert.equal(connectedProviderSeed.runtime.selection.model, 'codex-bridge/gpt-6.1-sol')
  assert.equal(connectedProviderSeed.runtime.intelligenceBars, 3)
  assert.equal(connectedProviderSeed.runtime.intelligenceTotalBars, 6)
  assert.equal(connectedProviderSeed.runtime.showSpeed, true)
  assert.equal(before.runtime.showSpeed, false)
  assert.notEqual(connectedProviderSeed.generation, before.generation)
  const firstMutation = settingsPreferencesStore.optimisticallySetDefaultChatPermissions('full')
  const afterFirstPick = settingsPreferencesStore.getSnapshot()
  const firstSeed = buildSeed()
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

test('optimistic effort defaults immediately advance the next-tab seed and reject stale replies', async () => {
  const { settingsPreferencesStore } = await import(
    '../../src/renderer/features/settings/state/settings-preferences-store.ts'
  )
  const { resolveInitialRuntimeSelection } = await import(
    '../../src/renderer/features/chat/runtime/browser-shell-runtime-selection.ts'
  )
  const { createNewtabPresentationSeed } = await import(
    '../../src/shared/internal-pages/newtab-presentation-seed.ts'
  )
  const buildSeed = () => {
    const selection = resolveInitialRuntimeSelection(
      settingsPreferencesStore.getSnapshot().declaredChatDefaults,
      { agentExecutionMode: 'project' },
    )
    return createNewtabPresentationSeed({
      profile: {
        id: 'profile:effort-test',
        colorId: 'blue',
        colorHex: '#0a84ff',
        offTheRecord: false,
      },
      runtime: {
        selection,
        modelLabel: selection.model,
        intelligenceLabel: selection.intelligenceLevel,
        intelligenceBars: 3,
        intelligenceTotalBars: 4,
        showIntelligence: true,
        showSpeed: true,
      },
    })
  }
  const before = buildSeed()
  const firstMutation = settingsPreferencesStore.optimisticallySetDefaultChatEffort('low')
  const afterFirstPick = settingsPreferencesStore.getSnapshot()
  const firstSeed = buildSeed()
  assert.equal(afterFirstPick.declaredChatDefaults?.intelligenceLevel, 'low')
  assert.equal(firstSeed.runtime.selection.intelligenceLevel, 'low')
  assert.notEqual(firstSeed.generation, before.generation)

  const secondMutation = settingsPreferencesStore.optimisticallySetDefaultChatEffort('xhigh')
  settingsPreferencesStore.reconcileDefaultChatEffort(firstMutation, {
    radiusChatDefaults: { intelligenceLevel: 'low', permissions: 'bypass' },
  })
  assert.equal(
    settingsPreferencesStore.getSnapshot().declaredChatDefaults?.intelligenceLevel,
    'xhigh',
    'an older persistence reply cannot clobber a newer visible effort',
  )

  settingsPreferencesStore.reconcileDefaultChatEffort(secondMutation, {
    radiusChatDefaults: { intelligenceLevel: 'xhigh', permissions: 'bypass' },
  })
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults?.intelligenceLevel, 'xhigh')

  const failedMutation = settingsPreferencesStore.optimisticallySetDefaultChatEffort('medium')
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults?.intelligenceLevel, 'medium')
  const newerPermissionMutation = settingsPreferencesStore.optimisticallySetDefaultChatPermissions('full')
  settingsPreferencesStore.rollbackDefaultChatEffort(failedMutation)
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults?.intelligenceLevel, 'xhigh')
  assert.equal(
    settingsPreferencesStore.getSnapshot().declaredChatDefaults?.permissions,
    'full',
    'rolling back an effort write preserves a newer permission mutation',
  )
  settingsPreferencesStore.rollbackDefaultChatPermissions(newerPermissionMutation)
})

test('the presentation seed supplies the discovered model label before the host catalog arrives', async () => {
  const {
    applyRuntimeProviderModelsFromSettingsPreferences,
    applyRuntimeProviderPresentationSeed,
    modelsForRuntimeModel,
    runtimeModelGroupsForModel,
  } = await import(
    '../../src/renderer/features/chat/runtime/browser-shell-runtime-provider-data.ts'
  )
  const { createNewtabPresentationSeed } = await import(
    '../../src/shared/internal-pages/newtab-presentation-seed.ts'
  )

  applyRuntimeProviderModelsFromSettingsPreferences({})
  const modelId = 'codex-bridge/gpt-5.6-sol'
  assert.equal(
    modelsForRuntimeModel(modelId).find((model) => model.id === modelId)?.label,
    'GPT-5.6 Sol',
  )

  applyRuntimeProviderPresentationSeed(createNewtabPresentationSeed({
    profile: {
      id: 'profile:azure-label',
      colorId: 'blue',
      colorHex: '#0a84ff',
      offTheRecord: false,
    },
    runtime: {
      selection: {
        provider: 'codex-bridge',
        model: modelId,
        credentialSource: 'codex-config',
        intelligenceLevel: 'medium',
        speed: 'standard',
        agentExecutionMode: 'project',
        permissionMode: 'bypass',
        chatMode: 'agent',
      },
      modelLabel: 'GPT-5.6-Sol (Azure)',
      intelligenceLabel: 'Medium',
      intelligenceBars: 2,
      intelligenceTotalBars: 4,
      showIntelligence: true,
      showSpeed: true,
    },
  }))

  assert.equal(
    modelsForRuntimeModel(modelId).find((model) => model.id === modelId)?.label,
    'GPT-5.6 Sol (Azure)',
  )
  assert.equal(
    runtimeModelGroupsForModel(modelId, 'codex-bridge')
      .find((group) => group.provider === 'codex-bridge')
      ?.options.find((model) => model.id === modelId)?.label,
    'GPT-5.6 Sol (Azure)',
  )
})


test('bootstrap model aliases retain seeded effort and speed until the host catalog replaces them', async () => {
  const data = await import('../../src/renderer/features/chat/runtime/browser-shell-runtime-provider-data.ts')
  const { createNewtabPresentationSeed } = await import('../../src/shared/internal-pages/newtab-presentation-seed.ts')
  const model = 'claude-code/fable'
  const seed = createNewtabPresentationSeed({
    profile: { id: 'alias', colorId: 'blue', colorHex: '#0a84ff', offTheRecord: false },
    runtime: {
      selection: { provider: 'claude-code', model, credentialSource: 'claude-native-config',
        intelligenceLevel: 'high', speed: 'standard', agentExecutionMode: 'project', permissionMode: 'bypass', chatMode: 'agent' },
      modelLabel: 'Fable 5.1', intelligenceLabel: 'High', intelligenceBars: 3, intelligenceTotalBars: 5,
      showIntelligence: true, showSpeed: false,
    },
  })
  try {
    data.applyRuntimeProviderModelsFromSettingsPreferences({})
    data.applyRuntimeProviderPresentationSeed(seed)
    assert.equal(data.shouldShowIntelligenceControlForRuntimeModel(model), true)
    assert.ok(data.intelligenceOptionsForRuntimeModel(model).some(option => option.id === 'high'))
    assert.equal(data.speedOptionsForRuntimeModel(model).some(option => option.id === 'fast'), false)
    // An unchanged label must not suppress an updated presentation seed.
    data.applyRuntimeProviderPresentationSeed({ ...seed, runtime: { ...seed.runtime, showIntelligence: false, showSpeed: true } })
    assert.equal(data.shouldShowIntelligenceControlForRuntimeModel(model), false)
    assert.equal(data.speedOptionsForRuntimeModel(model).some(option => option.id === 'fast'), true)
    data.applyRuntimeProviderModelsFromSettingsPreferences({})
    assert.equal(data.speedOptionsForRuntimeModel(model).some(option => option.id === 'fast'), false,
      'authoritative catalog replacement must retire the temporary seed')
  } finally { data.applyRuntimeProviderModelsFromSettingsPreferences({}) }
})
