import assert from 'node:assert/strict'
import test from 'node:test'

import { runHiddenCliLogin } from '../../src/main/lib/agent-runtime/hidden-cli-login.ts'

test('hidden CLI login terminates its child process when canceled', async () => {
  const controller = new AbortController()
  const login = runHiddenCliLogin({
    command: process.execPath,
    args: ['-e', 'setInterval(() => {}, 1000)'],
    label: 'Test harness',
    signal: controller.signal,
    timeoutMs: 10_000,
  })

  setTimeout(() => controller.abort(), 50)

  await assert.rejects(
    () => login,
    (error) => error instanceof Error && error.name === 'AbortError',
  )
})
