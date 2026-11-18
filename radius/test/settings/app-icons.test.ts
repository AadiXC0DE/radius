import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAppIconController } from '../../src/main/features/appearance/app-icon-controller'
import { buildAppIconOptions } from '../../src/main/features/settings/app-icon-snapshot'
import { RadiusConfigFile, preferenceConfigPath, validateRadiusConfiguration } from '../../src/main/features/settings/radius-config-file'
import { APP_ICON_OPTIONS, normalizeAppIconId, type AppIconId } from '../../src/shared/settings/app-icons'

test('default Dock artwork and dev/production icons use Cobalt Enamel', () => {
  const cobalt = readFileSync(new URL('../../assets/app-icons/cobalt.png', import.meta.url))
  for (const path of ['../../assets/app-icons/default.png', '../../resources/build/icons/radius-dev.png', '../../resources/build/icons/radius-prod.png']) {
    assert.deepEqual(readFileSync(new URL(path, import.meta.url)), cobalt, path)
  }
})

test('only the four approved blues are choosable; retired preferences remain readable', () => {
  assert.deepEqual(APP_ICON_OPTIONS.map(option => option.id), ['powder', 'cobalt', 'ink', 'glacier'])
  assert.doesNotThrow(() => validateRadiusConfiguration({ appearance: { app_icon: 'blue-medallion' } }))
  assert.equal(buildAppIconOptions('blue-medallion', path => path).some(option => option.selected), false)
})

test('icon snapshots expose the saved selection when it belongs to the approved set', () => {
  for (const selected of [...APP_ICON_OPTIONS.map(option => option.id), '../unknown']) {
    const options = buildAppIconOptions(selected, path => `/assets/${path}`)
    const approved = APP_ICON_OPTIONS.some(option => option.id === selected)
    assert.equal(options.filter(option => option.selected).length, approved ? 1 : 0)
    assert.equal(options.find(option => option.selected)?.id, approved ? normalizeAppIconId(selected) : undefined)
    for (const option of options) {
      assert.equal(option.imagePath, `/assets/app-icons/${option.id}.png`)
      assert.deepEqual(option.actionPayload, { type: 'update-preference', key: 'appIcon', value: option.id })
    }
  }
})

test('chosen icons persist across config instances and unknown IDs are rejected', t => {
  const folder = mkdtempSync(join(tmpdir(), 'radius-app-icons-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const path = join(folder, 'config.toml')
  const file = new RadiusConfigFile(path, [])
  file.update([{ path: preferenceConfigPath('appIcon'), value: 'glacier' }])
  assert.equal(new RadiusConfigFile(path, []).read().appearance?.app_icon, 'glacier')
  assert.throws(() => validateRadiusConfiguration({ appearance: { app_icon: '../../icon.png' } }), /bundled app icon/)
  file.update([{ path: preferenceConfigPath('appIcon'), value: 'default' }])
  assert.equal(new RadiusConfigFile(path, []).read().appearance?.app_icon, 'default')
})

test('Dock updates deduplicate successful selections and restore Default', () => {
  const applied: AppIconId[] = []
  const select = createAppIconController({
    load: id => ({ id, isEmpty: () => false }),
    apply: image => applied.push(image.id),
  })
  assert.equal(select('cobalt'), true)
  assert.equal(select('cobalt'), true)
  assert.equal(select('default'), true)
  assert.equal(select('invalid'), true)
  assert.deepEqual(applied, ['cobalt', 'default'])
})

test('missing artwork falls back safely and can be retried after it becomes available', () => {
  const applied: AppIconId[] = []
  const missing = new Set<AppIconId>(['ink', 'default'])
  const select = createAppIconController({
    load: id => ({ id, isEmpty: () => missing.has(id) }),
    apply: image => applied.push(image.id),
  })
  assert.equal(select('ink'), false)
  assert.deepEqual(applied, [])
  missing.delete('default')
  assert.equal(select('ink'), false)
  assert.deepEqual(applied, ['default'])
  missing.delete('ink')
  assert.equal(select('ink'), true)
  assert.deepEqual(applied, ['default', 'ink'])
})
