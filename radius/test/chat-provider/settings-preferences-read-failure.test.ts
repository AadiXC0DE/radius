import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createCodexBridgeModelCatalog } from '../../src/shared/codex/codex-bridge-model-catalog.ts'

test('failed settings refresh preserves boot defaults, catalogs, and the next-tab model', async (context) => {
  const preferences = {
    radiusChatDefaults: {
      model: 'codex-bridge/gpt-5.5',
      intelligenceLevel: 'high',
      permissions: 'manual',
    },
    agentHarnessRuntimeCatalogs: { 'codex-bridge': createCodexBridgeModelCatalog() },
  }
  let pushPreferences: (value: Record<string, unknown>) => void = () => {}
  const testGlobal = globalThis as { window?: unknown }
  const previousWindow = testGlobal.window
  testGlobal.window = {
    browserShell: {
      getSettingsPreferencesSync: () => preferences,
      getSettingsPreferences: async () => { throw new Error('Settings IPC failed') },
      onSettingsPreferencesUpdated: (callback: typeof pushPreferences) => {
        pushPreferences = callback
        return () => {}
      },
    },
  }
  context.after(() => { testGlobal.window = previousWindow })
  const { settingsPreferencesStore } = await import(
    '../../src/renderer/features/settings/state/settings-preferences-store.ts'
  )
  const { resolveInitialRuntimeSelection } = await import(
    '../../src/renderer/features/chat/runtime/browser-shell-runtime-selection.ts'
  )
  const before = settingsPreferencesStore.getSnapshot()
  assert.equal(before.hydrated, true)
  assert.equal(before.declaredChatDefaults?.model, preferences.radiusChatDefaults.model)
  let notifications = 0
  const unsubscribe = settingsPreferencesStore.subscribe(() => { notifications += 1 })
  context.after(unsubscribe)
  await setImmediate()

  assert.strictEqual(settingsPreferencesStore.getSnapshot(), before)
  assert.equal(notifications, 0)
  assert.equal(
    resolveInitialRuntimeSelection(settingsPreferencesStore.getSnapshot().declaredChatDefaults).model,
    preferences.radiusChatDefaults.model,
  )

  pushPreferences({ radiusChatDefaults: { model: 'claude-code/fable-5' } })
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults?.model, 'claude-code/fable-5')
  pushPreferences({})
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults, null)
  assert.equal(settingsPreferencesStore.getSnapshot().hydrated, true)
})

test('a failed pending read cannot erase a newer settings push', async (context) => {
  let rejectRead: (error: Error) => void = () => {}
  const pendingRead = new Promise<Record<string, unknown>>((_resolve, reject) => { rejectRead = reject })
  let pushPreferences: (value: Record<string, unknown>) => void = () => {}
  const testGlobal = globalThis as { window?: unknown }
  const previousWindow = testGlobal.window
  testGlobal.window = {
    browserShell: {
      getSettingsPreferencesSync: () => ({}),
      getSettingsPreferences: () => pendingRead,
      onSettingsPreferencesUpdated: (callback: typeof pushPreferences) => {
        pushPreferences = callback
        return () => {}
      },
    },
  }
  context.after(() => { testGlobal.window = previousWindow })
  const { settingsPreferencesStore } = await import(
    '../../src/renderer/features/settings/state/settings-preferences-store.ts'
  )
  const unsubscribe = settingsPreferencesStore.subscribe(() => {})
  context.after(unsubscribe)
  pushPreferences({ radiusChatDefaults: { model: 'codex-bridge/gpt-5.6-sol' } })
  const latest = settingsPreferencesStore.getSnapshot()
  rejectRead(new Error('Earlier settings request failed'))
  await setImmediate()
  assert.strictEqual(settingsPreferencesStore.getSnapshot(), latest)
})
