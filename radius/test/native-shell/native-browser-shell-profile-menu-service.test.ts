import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellProfileMenuService,
  type NativeBrowserShellProfileMenuHost,
} from '../../src/renderer/features/native-shell/native-browser-shell-profile-menu-service.ts'
import {
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  type NativeBrowserShellIntent,
} from '../../src/shared/native-shell/contracts.ts'

function openIntent(): Extract<NativeBrowserShellIntent, { action: 'open-profile-menu' }> {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: 'profile-menu-command',
    sourceRevision: 1,
    sourceNativeRevision: 2,
    sourceNativeLayoutRevision: 3,
    shellId: 'native-session-test',
    action: 'open-profile-menu',
    anchorRect: { x: 12.4, y: 20.6, width: 28, height: 30 },
  }
}

function makeHost(
  result: Awaited<ReturnType<NativeBrowserShellProfileMenuHost['show']>>,
  calls: string[],
): NativeBrowserShellProfileMenuHost {
  return {
    getWindowScreenOrigin: () => ({ x: 100, y: 200 }),
    show: async (request) => {
      calls.push(`show:${request.presentationTarget}:${request.screenX}:${request.screenY}`)
      return result
    },
  }
}

test('profile menu service converts its native anchor and delegates selection to main', async () => {
  const calls: string[] = []
  const service = new NativeBrowserShellProfileMenuService(
    makeHost({ action: 'select-profile', profileId: 'profile-next' }, calls),
  )

  await service.open(openIntent())

  assert.deepEqual(calls, [
    'show:native-shell-profile-control:112:255',
  ])
})

test('profile menu service does not dispatch returned native actions in the renderer', async () => {
  const privateCalls: string[] = []
  await new NativeBrowserShellProfileMenuService(
    makeHost({ action: 'open-private-window' }, privateCalls),
  ).open(openIntent())
  assert.deepEqual(privateCalls, [
    'show:native-shell-profile-control:112:255',
  ])

  const settingsCalls: string[] = []
  await new NativeBrowserShellProfileMenuService(
    makeHost({ action: 'edit-profiles' }, settingsCalls),
  ).open(openIntent())
  assert.deepEqual(settingsCalls, [
    'show:native-shell-profile-control:112:255',
  ])
})
