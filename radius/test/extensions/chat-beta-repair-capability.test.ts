import assert from 'node:assert/strict'
import test from 'node:test'
import { invokeRadiusCoreBrowserShellPath } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch'
import { isRadiusCoreHostApiPathAllowedForSurface } from '../../src/shared/radius-core-surfaces/capabilities'

test('chat beta repair grants only the validated disable action, retaining other surfaces limits', async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const writes: unknown[] = []
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    browserShell: { updateSettingsPreferences: async (patch: unknown) => {
      writes.push(patch)
      return { privateUnrelatedSetting: 'not returned to chat' }
    } },
  } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  const path = 'settings.updatePreferences'
  assert.equal(isRadiusCoreHostApiPathAllowedForSurface('chat', path, 'request'), true)
  for (const surface of ['newtab', 'diffs', 'terminal', 'project-settings'] as const) {
    assert.equal(isRadiusCoreHostApiPathAllowedForSurface(surface, path, 'request'), false)
  }
  const invoke = (args: unknown[]) => invokeRadiusCoreBrowserShellPath(path, args, { surfaceName: 'chat', chatConversationId: 'chat-1' })
  assert.deepEqual(await invoke([{ claudeCodeDisableExperimentalBetas: true }]), {
    claudeCodeDisableExperimentalBetas: true,
  })
  for (const args of [[], [{}], [{ claudeCodeDisableExperimentalBetas: false }],
    [{ theme: 'dark' }], [{ claudeCodeDisableExperimentalBetas: true, theme: 'dark' }],
    [{ claudeCodeDisableExperimentalBetas: true }, {}]]) {
    await assert.rejects(() => invoke(args), /only disable Claude Code/)
  }
  assert.deepEqual(writes, [{ claudeCodeDisableExperimentalBetas: true }])
})
