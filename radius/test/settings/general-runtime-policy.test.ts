import assert from 'node:assert/strict'
import test from 'node:test'
import { KeepAwakePreference, mayInstallAutomatically } from '../../src/main/features/settings/general-runtime-policy'

test('keep awake acquires one lease on AC, releases on battery or when disabled', () => {
  let battery = false
  const calls: unknown[] = []
  const setting = new KeepAwakePreference({ onBattery: () => battery, start: () => { calls.push('start'); return 9 }, stop: id => { calls.push(id) } })
  setting.apply(true); setting.apply(true)
  assert.deepEqual(calls, ['start'])
  battery = true; setting.apply(true); setting.apply(true)
  assert.deepEqual(calls, ['start', 9])
  battery = false; setting.apply(true); setting.apply(false)
  assert.deepEqual(calls, ['start', 9, 'start', 9])
})
test('automatic restart requires opt-in, five idle minutes, no active work and a ready update', () => {
  const ready = { enabled: true, idleSeconds: 300, busy: false, canInstall: true }
  assert.equal(mayInstallAutomatically(ready), true)
  for (const patch of [{ enabled: false }, { idleSeconds: 299 }, { busy: true }, { canInstall: false }]) {
    assert.equal(mayInstallAutomatically({ ...ready, ...patch }), false)
  }
})
