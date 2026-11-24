import assert from 'node:assert/strict'
import test from 'node:test'

import {
  nextThemePreferenceForToggle,
  normalizeThemePreference,
  resolveAppearanceSnapshotForMode,
  resolveEffectiveTheme,
} from '../../src/renderer/shared/hooks/use-appearance.ts'
import {
  commitAppearanceToRegisteredInternalPages,
  registerInternalPageAppearanceSurface,
} from '../../src/renderer/shared/appearance/internal-page-appearance-registry.ts'

test('appearance preference resolves system, explicit themes, and shortcut toggles', () => {
  assert.equal(normalizeThemePreference('light'), 'light')
  assert.equal(normalizeThemePreference('dark'), 'dark')
  assert.equal(normalizeThemePreference('system'), 'system')
  assert.equal(normalizeThemePreference('purple'), 'system')
  assert.equal(normalizeThemePreference(null), 'system')

  assert.equal(resolveEffectiveTheme('system', true), 'dark')
  assert.equal(resolveEffectiveTheme('system', false), 'light')
  assert.equal(resolveEffectiveTheme('dark', false), 'dark')
  assert.equal(resolveEffectiveTheme('light', true), 'light')
  const globalLight = {
    preference: 'light' as const,
    resolvedTheme: 'light' as const,
    revision: 1,
  }
  assert.deepEqual(resolveAppearanceSnapshotForMode(globalLight, 'standard'), globalLight)
  assert.deepEqual(resolveAppearanceSnapshotForMode(globalLight, 'private'), {
    ...globalLight,
    resolvedTheme: 'dark',
  })

  assert.equal(nextThemePreferenceForToggle('dark'), 'light')
  assert.equal(nextThemePreferenceForToggle('light'), 'dark')
})

test('registered internal pages receive the appearance commit synchronously', () => {
  const messages: unknown[] = []
  const surface = {
    id: 42,
    sendToInternalPage(channel: string, payload?: unknown) {
      if (channel === 'theme:changed') messages.push(payload)
    },
  }
  const unregister = registerInternalPageAppearanceSurface(surface)
  commitAppearanceToRegisteredInternalPages({
    preference: 'light',
    resolvedTheme: 'light',
    revision: 1,
  })
  assert.deepEqual(messages, [{
    preference: 'light',
    resolvedTheme: 'light',
    revision: 1,
  }])
  unregister()
  commitAppearanceToRegisteredInternalPages({
    preference: 'dark',
    resolvedTheme: 'dark',
    revision: 2,
  })
  assert.equal(messages.length, 1)
})
