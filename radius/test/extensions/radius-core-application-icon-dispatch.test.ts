import assert from 'node:assert/strict'
import test from 'node:test'

import { invokeRadiusCoreBrowserShellPath } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch'
import type { ChatApplicationIconRequest } from '../../src/shared/chat/application-icons'
import { isRadiusCoreHostApiPathAllowedForSurface } from '../../src/shared/radius-core-surfaces/capabilities'

const path = 'agent.resolveApplicationIcon'

function installFakeWindow(resolveChatApplicationIcon: (request: ChatApplicationIconRequest) => Promise<string | null>): () => void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { browserShell: { resolveChatApplicationIcon } },
  })
  return () => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('application icon dispatch forwards only app identity to the native resolver without a bound turn', async () => {
  const requests: ChatApplicationIconRequest[] = []
  const icon = 'data:image/png;base64,cHJldmlldw=='
  const restore = installFakeWindow(async (request) => {
    requests.push(request)
    return icon
  })
  try {
    assert.equal(await invokeRadiusCoreBrowserShellPath(path, [{
      applicationId: 'com.apple.Preview',
      applicationName: 'Preview',
      path: '/unrelated/file',
      code: 'untrusted tool code',
    }], { surfaceName: 'chat', chatConversationId: null }), icon)
    assert.deepEqual(requests, [{ applicationId: 'com.apple.Preview', applicationName: 'Preview' }])
  } finally {
    restore()
  }
})

test('application icon dispatch handles missing or malformed identity without native work', async () => {
  let calls = 0
  const restore = installFakeWindow(async () => { calls += 1; return null })
  try {
    for (const args of [[], [null], [{}], [{ applicationId: 42, applicationName: {} }]]) {
      assert.equal(await invokeRadiusCoreBrowserShellPath(path, args), null)
    }
    assert.equal(calls, 0)
  } finally {
    restore()
  }
})

test('application icon dispatch preserves null icons and propagates resolver failure', async () => {
  const restore = installFakeWindow(async ({ applicationName }) => {
    if (applicationName === 'broken') throw new Error('Icon lookup failed')
    return null
  })
  try {
    assert.equal(await invokeRadiusCoreBrowserShellPath(path, [{ applicationName: 'missing' }]), null)
    await assert.rejects(invokeRadiusCoreBrowserShellPath(path, [{ applicationName: 'broken' }]), /Icon lookup failed/)
  } finally {
    restore()
  }
})

test('application icon requests are allowlisted only for chat-capable surfaces', () => {
  for (const surface of ['chat', 'newtab'] as const) {
    assert.equal(isRadiusCoreHostApiPathAllowedForSurface(surface, path, 'request'), true)
  }
  for (const surface of ['terminal', 'diffs', 'files', 'project-settings'] as const) {
    assert.equal(isRadiusCoreHostApiPathAllowedForSurface(surface, path, 'request'), false)
  }
  assert.equal(isRadiusCoreHostApiPathAllowedForSurface('chat', path, 'subscription'), false)
})
