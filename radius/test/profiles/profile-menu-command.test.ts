import assert from 'node:assert/strict'
import test from 'node:test'

import { dispatchNativeProfileMenuResponse } from '../../src/main/features/profiles/profile-menu-command.ts'

function commands(calls: string[]) {
  return {
    openProfileWindow: (profileId: string) => {
      calls.push(`profile:${profileId}`)
      return { opened: true, windowId: 42 }
    },
    openPrivateWindow: async () => {
      calls.push('private')
      return { opened: true, windowId: 43 }
    },
    openSettings: ({ profileId }: { profileId?: string }) => {
      calls.push(`settings:${profileId ?? 'none'}`)
    },
  }
}

test('native profile-menu responses execute through main-process commands', async () => {
  const calls: string[] = []
  const handlers = commands(calls)

  await dispatchNativeProfileMenuResponse(
    { action: 'select-profile', profileId: 'profile-next' },
    'profile-current',
    handlers,
  )
  await dispatchNativeProfileMenuResponse(
    { action: 'open-private-window', profileId: null },
    'profile-current',
    handlers,
  )
  await dispatchNativeProfileMenuResponse(
    { action: 'edit-profiles', profileId: null },
    'profile-current',
    handlers,
  )
  await dispatchNativeProfileMenuResponse(
    { action: 'dismiss', profileId: null },
    'profile-current',
    handlers,
  )

  assert.deepEqual(calls, [
    'profile:profile-next',
    'private',
    'settings:profile-current',
  ])
})

test('Add Space waits for creation and switching, and reports failures', async () => {
  const calls: string[] = []
  await dispatchNativeProfileMenuResponse({ action: 'create-space', profileId: null }, 'work', {
    ...commands(calls), createSpace: async () => { calls.push('created-and-selected') },
  })
  assert.deepEqual(calls, ['created-and-selected'])
  await assert.rejects(dispatchNativeProfileMenuResponse({ action: 'create-space', profileId: null }, 'work', {
    ...commands(calls), createSpace: async () => { throw new Error('Creation failed') },
  }), /Creation failed/)
})
