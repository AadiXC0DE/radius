import assert from 'node:assert/strict'
import test from 'node:test'
import { NativeUpdateCommandRouter } from '../../src/main/features/native-shell/native-update-command-router'
import { NATIVE_BROWSER_SHELL_PROTOCOL_VERSION, type NativeBrowserShellCommandResult, type NativeBrowserShellIntent } from '../../src/shared/native-shell/contracts'
import { sanitizeNativeBrowserShellState } from '../../src/shared/native-shell/sanitize'
import { parseNativeBrowserShellIntent } from '../../src/shared/native-shell/intents'
import type { BrowserShellUpdateActionResult } from '../../src/shared/updates/contracts'

function fixture() {
  const state = sanitizeNativeBrowserShellState({ shellId: 'updater-test', revision: 4, nativeRevision: 3, nativeLayoutRevision: 2 })
  const calls: string[] = []
  const replies: NativeBrowserShellCommandResult[] = []
  let open = true
  let failure = false
  let block: Promise<void> | undefined
  const router = new NativeUpdateCommandRouter({
    current: () => open ? state : null,
    run: async action => {
      calls.push(action)
      await block
      if (failure) throw new Error('Network unavailable')
      return { ok: true } as BrowserShellUpdateActionResult
    },
    acknowledge: result => replies.push(result),
  })
  const intent = (patch = {}): Extract<NativeBrowserShellIntent, { action: 'run-app-update' }> => ({
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION, shellId: state.shellId, commandId: 'update-1',
    sourceRevision: 4, sourceNativeRevision: 3, sourceNativeLayoutRevision: 2,
    action: 'run-app-update', updateAction: 'download-update', ...patch,
  })
  return { router, calls, replies, intent, close: () => { open = false }, fail: () => { failure = true }, block: (promise: Promise<void>) => { block = promise } }
}

test('sidebar updater routes both actions in main and acknowledges each only once', async () => {
  const f = fixture()
  await f.router.dispatch(f.intent())
  await f.router.dispatch(f.intent())
  await f.router.dispatch(f.intent({ commandId: 'update-2', updateAction: 'install-update' }))
  assert.deepEqual(f.calls, ['download-update', 'install-update'])
  assert.deepEqual(f.replies.map(reply => reply.status), ['accepted', 'accepted'])
})

test('sidebar updater rejects future/stale-owner intents and reports errors', async () => {
  const f = fixture()
  await f.router.dispatch(f.intent({ sourceRevision: 5 }))
  await f.router.dispatch(f.intent({ commandId: 'wrong-owner', shellId: 'other-shell' }))
  assert.equal(f.calls.length, 0)
  assert.equal(f.replies[0].status, 'rejected')
  f.fail()
  await f.router.dispatch(f.intent({ commandId: 'error' }))
  assert.equal(f.replies.at(-1)?.status, 'failed')
  assert.equal(f.replies.at(-1)?.message, 'Network unavailable')
})

test('closing the native owner prevents late update acknowledgments', async () => {
  const f = fixture()
  let resolve!: () => void
  f.block(new Promise<void>(done => { resolve = done }))
  const result = f.router.dispatch(f.intent())
  f.close()
  resolve()
  await result
  assert.equal(f.replies.length, 0)
})

test('updater intent parser only accepts download and install actions', () => {
  const f = fixture()
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify(f.intent()))?.action, 'run-app-update')
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify(f.intent({ updateAction: 'quit' }))), null)
})
