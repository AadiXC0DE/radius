import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererAppearanceStore,
  type RendererAppearanceHost,
} from '../../src/renderer/shared/appearance/renderer-appearance-store.ts'

function host(overrides: Partial<RendererAppearanceHost> = {}): RendererAppearanceHost {
  return {
    getSettingsPreferences: async () => ({
      appearanceSnapshot: {
        preference: 'system',
        resolvedTheme: 'light',
        revision: 1,
      },
    }),
    getSettingsPreferencesSync: () => ({
      appearanceSnapshot: {
        preference: 'system',
        resolvedTheme: 'light',
        revision: 1,
      },
    }),
    onSettingsPreferencesUpdated: () => () => {},
    prefersDark: () => false,
    reportUpdateFailure: () => {},
    updateSettingsPreferences: async () => ({
      appearanceSnapshot: {
        preference: 'dark',
        resolvedTheme: 'dark',
        revision: 2,
      },
    }),
    ...overrides,
  }
}

test('appearance store seeds synchronously and rejects stale revisions', () => {
  let listener: ((preferences: Record<string, unknown>) => void) | null = null
  const source = new RendererAppearanceStore(host({
    onSettingsPreferencesUpdated: (nextListener) => {
      listener = nextListener
      return () => {}
    },
  }))
  const unsubscribe = source.subscribe(() => {})

  listener?.({
    appearanceSnapshot: {
      preference: 'dark',
      resolvedTheme: 'dark',
      revision: 4,
    },
  })
  listener?.({
    appearanceSnapshot: {
      preference: 'light',
      resolvedTheme: 'light',
      revision: 3,
    },
  })

  assert.deepEqual(source.getSnapshot(), {
    preference: 'dark',
    resolvedTheme: 'dark',
    revision: 4,
  })
  unsubscribe()
})

test('appearance store shares one host subscription across consumers', () => {
  let subscribeCount = 0
  let unsubscribeCount = 0
  const source = new RendererAppearanceStore(host({
    onSettingsPreferencesUpdated: () => {
      subscribeCount += 1
      return () => { unsubscribeCount += 1 }
    },
  }))

  const first = source.subscribe(() => {})
  const second = source.subscribe(() => {})
  assert.equal(subscribeCount, 1)
  first()
  assert.equal(unsubscribeCount, 0)
  second()
  assert.equal(unsubscribeCount, 1)
})

test('appearance store routes preference changes through main-process authority', async () => {
  const updates: Record<string, unknown>[] = []
  const source = new RendererAppearanceStore(host({
    updateSettingsPreferences: async (value) => {
      updates.push(value)
      return {
        appearanceSnapshot: {
          preference: 'dark',
          resolvedTheme: 'dark',
          revision: 2,
        },
      }
    },
  }))

  await source.setThemePreference('dark')

  assert.deepEqual(updates, [{ themePreference: 'dark' }])
  assert.equal(source.getSnapshot().resolvedTheme, 'dark')
})
