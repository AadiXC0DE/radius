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

  // The value the composer paints on a brand-new tab's first render.
  const selection = resolveInitialRuntimeSelection(snapshot.declaredChatDefaults, {
    agentExecutionMode: 'project',
  })
  assert.equal(selection.intelligenceLevel, 'high')
})
