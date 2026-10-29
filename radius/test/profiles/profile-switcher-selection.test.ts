import assert from 'node:assert/strict'
import test from 'node:test'
import { selectProfileFromSwitcher } from '../../src/renderer/features/profiles/lib/select-profile-from-switcher'

test('profile switcher keeps regular windows in their Space and opens from private windows', async () => {
  for (const [profile, expected] of [
    [{ offTheRecord: false }, 'switch'], [{ offTheRecord: true }, 'open'], [null, 'open'],
  ] as const) {
    const calls: string[] = []
    await selectProfileFromSwitcher(profile, 'work', {
      switchProfile: async id => { calls.push(`switch:${id}`) },
      openProfileWindow: async id => { calls.push(`open:${id}`) },
    })
    assert.deepEqual(calls, [`${expected}:work`])
  }
})

test('a failed regular Space switch is not retried as a separate window', async () => {
  await assert.rejects(selectProfileFromSwitcher({}, 'work', {
    switchProfile: async () => { throw new Error('switch vetoed') },
    openProfileWindow: async () => { assert.fail('Must not bypass a failed Space switch') },
  }), /switch vetoed/)
})
