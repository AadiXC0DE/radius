import assert from 'node:assert/strict'
import test from 'node:test'
import { invokeRadiusCoreBrowserShellPath } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch'
import { createMockCorona } from '../../src/renderer/features/radius-core-surfaces/corona-mock'
import { isRadiusCoreHostApiPathAllowedForSurface } from '../../src/shared/radius-core-surfaces/capabilities'
import { RADIUS_CORE_SURFACES } from '../../src/shared/radius-core-surfaces/manifest'
import type { BrowserShellWorktreeSetupRequest, BrowserShellWorktreeSetupResponse } from '../../src/shared/worktrees/contracts'

test('only New Tab may read or run setup; worktree management remains unavailable', () => {
  for (const surface of RADIUS_CORE_SURFACES) {
    for (const path of ['worktrees.getSetup', 'worktrees.runSetup']) {
      assert.equal(isRadiusCoreHostApiPathAllowedForSurface(surface.name, path, 'request'), surface.name === 'newtab')
    }
    for (const path of ['worktrees.list', 'worktrees.create', 'worktrees.delete']) {
      assert.equal(isRadiusCoreHostApiPathAllowedForSurface(surface.name, path, 'request'), false)
    }
  }
})

test('setup dispatch preserves workspace identity, automation context, and service failures', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  const input: BrowserShellWorktreeSetupRequest = { workspaceId: 'worktree-1', rootPath: '/worktree',
    automationContext: { groupId: 'group-1', tabId: 'tab-1', windowId: 'window-1' } }
  const snapshot: BrowserShellWorktreeSetupResponse = { success: true, snapshot: {
    workspaceId: 'worktree-1', projectPath: '/worktree', status: 'failed', output: 'Captured setup output',
  } }
  const failure: BrowserShellWorktreeSetupResponse = { success: false, error: 'Worktree is being deleted.' }
  const requests: unknown[] = []
  const worktrees = {
    getSetup: async (request: BrowserShellWorktreeSetupRequest) => { requests.push(request); return snapshot },
    runSetup: async (request: BrowserShellWorktreeSetupRequest) => { requests.push(request); return failure },
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { browserShell: { worktrees } } })
  const scope = { surfaceName: 'newtab' as const, chatConversationId: null }
  assert.deepEqual(await invokeRadiusCoreBrowserShellPath('worktrees.getSetup', [input], scope), snapshot)
  assert.deepEqual(await invokeRadiusCoreBrowserShellPath('worktrees.runSetup', [input], scope), failure)
  assert.deepEqual(requests, [input, input])
  worktrees.runSetup = async () => { throw new Error('Setup runner unavailable') }
  await assert.rejects(invokeRadiusCoreBrowserShellPath('worktrees.runSetup', [input], scope), /Setup runner unavailable/)
})

test('the Corona mock routes setup actions through the same registered paths', async () => {
  const input = { workspaceId: 'worktree-1' }
  const mock = createMockCorona({ handlers: {
    'worktrees.getSetup': request => ({ request, status: 'failed' }),
    'worktrees.runSetup': request => ({ request, status: 'running' }),
  } })
  assert.deepEqual(await mock.worktrees.getSetup(input), { request: input, status: 'failed' })
  assert.deepEqual(await mock.worktrees.runSetup(input), { request: input, status: 'running' })
})
