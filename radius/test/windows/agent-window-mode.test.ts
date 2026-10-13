import assert from 'node:assert/strict'
import test from 'node:test'
import type { BrowserWindow } from 'electron'
import { showWindowRespectingActivationMode } from '../../src/main/windows/agent-window-mode.ts'

test('hidden integration windows require both explicit test flags and never order a window', () => {
  const keys = ['BSHELL_TEST_BRIDGE', 'BROWSER_SHELL_KEEP_WINDOWS_HIDDEN', 'BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION']
  const before = keys.map(key => process.env[key])
  try {
    for (const testBridge of [false, true]) for (const hidden of [false, true]) for (const suppressed of [false, true]) {
      process.env.BSHELL_TEST_BRIDGE = testBridge ? '1' : '0'
      process.env.BROWSER_SHELL_KEEP_WINDOWS_HIDDEN = hidden ? '1' : '0'
      process.env.BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION = suppressed ? '1' : '0'
      const calls: string[] = []
      showWindowRespectingActivationMode({ isDestroyed: () => false,
        show: () => calls.push('show'), showInactive: () => calls.push('inactive') } as unknown as BrowserWindow)
      assert.deepEqual(calls, testBridge && hidden ? [] : [suppressed ? 'inactive' : 'show'])
    }
  } finally {
    keys.forEach((key, index) => { if (before[index] === undefined) delete process.env[key]; else process.env[key] = before[index] })
  }
})
