import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { normalizeSettingsSection, getNativeToolbarItemIdForSection } from '../../src/shared/settings/registry'

test('Sync has a visible native settings pane and an Account entry point', () => {
  assert.equal(normalizeSettingsSection('sync'), 'sync')
  assert.equal(normalizeSettingsSection('devices'), 'sync')
  assert.equal(getNativeToolbarItemIdForSection('sync'), 'sync')
  const source = readFileSync(new URL('../../src/main/features/settings/settings-snapshot-builder.ts', import.meta.url), 'utf8')
  assert.match(source, /panes\.sync = .*kind: 'sync'.*rows: syncSettingsRows\(\)/)
  assert.match(source, /id: 'sync', label: 'Browser Sync'.*section: 'sync'/)
})

test('sync actions never put recovery material in settings action payloads', () => {
  const source = readFileSync(new URL('../../src/main/features/sync/sync-settings.ts', import.meta.url), 'utf8')
  assert.match(source, /fs\.open\(result\.filePath, 'wx', 0o600\)/)
  assert.match(source, /properties: \['openFile'\]/)
  assert.doesNotMatch(source, /clipboard|console\./)
})
