import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'

test('failed cold settings read stays unhydrated until authoritative settings arrive', async (context) => {
  let pushPreferences: (value: Record<string, unknown>) => void = () => {}
  const testGlobal = globalThis as { window?: unknown }
  const previousWindow = testGlobal.window
  testGlobal.window = {
    browserShell: {
      getSettingsPreferencesSync: () => null,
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
  const before = settingsPreferencesStore.getSnapshot()
  assert.equal(before.hydrated, false)
  const unsubscribe = settingsPreferencesStore.subscribe(() => {})
  context.after(unsubscribe)
  await setImmediate()

  assert.strictEqual(settingsPreferencesStore.getSnapshot(), before)
  assert.equal(settingsPreferencesStore.getSnapshot().hydrated, false)
  pushPreferences({ radiusChatDefaults: { model: 'codex-bridge/gpt-5.5' } })
  assert.equal(settingsPreferencesStore.getSnapshot().hydrated, true)
  assert.equal(settingsPreferencesStore.getSnapshot().declaredChatDefaults?.model, 'codex-bridge/gpt-5.5')
})
