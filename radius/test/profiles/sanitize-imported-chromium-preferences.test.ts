import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sanitizeImportedChromiumPreferences } from '../../src/main/features/profiles/import/sanitize-imported-chromium-preferences.ts'

test('import handoff removes internal content-setting patterns and preserves valid settings', () => {
  const profilePath = mkdtempSync(join(tmpdir(), 'radius-imported-preferences-'))
  const preferencesPath = join(profilePath, 'Preferences')
  writeFileSync(preferencesPath, JSON.stringify({
    profile: {
      content_settings: {
        exceptions: {
          notifications: {
            'https://valid.test:443,*': { setting: 1 },
            'chrome://password-manager/,*': { setting: 1 },
          },
          nested: [
            { primary_pattern: 'devtools://devtools/', secondary_pattern: '*', setting: 1 },
            { primary_pattern: 'https://nested.test/*', secondary_pattern: '*', setting: 2 },
          ],
        },
      },
      default_content_setting_values: { notifications: 2 },
    },
  }))

  assert.deepEqual(sanitizeImportedChromiumPreferences(profilePath), { removedCount: 2 })
  const preferences = JSON.parse(readFileSync(preferencesPath, 'utf8'))
  assert.deepEqual(preferences.profile.content_settings.exceptions.notifications, {
    'https://valid.test:443,*': { setting: 1 },
  })
  assert.deepEqual(preferences.profile.content_settings.exceptions.nested, [
    { primary_pattern: 'https://nested.test/*', secondary_pattern: '*', setting: 2 },
  ])
  assert.deepEqual(preferences.profile.default_content_setting_values, { notifications: 2 })
  assert.deepEqual(sanitizeImportedChromiumPreferences(profilePath), { removedCount: 0 })
})
