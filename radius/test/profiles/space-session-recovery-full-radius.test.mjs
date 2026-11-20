import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import test from 'node:test'

for (const scenario of ["legacy-six-five","missing-associations","independent-window-intent"]) test('full Radius session recovery: ' + scenario, {
  skip: process.env.RADIUS_FULL_SESSION_E2E !== '1' || process.platform !== 'darwin',
  timeout: 240_000,
}, async () => {
  assert(process.env.RADIUS_ELECTRON_EXEC_PATH, 'Pin the exact Electron executable')
  const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/space-session-full-radius-case.mjs', import.meta.url))], {
    env: { ...process.env, RADIUS_FULL_SESSION_EXPECT: 'A', RADIUS_FULL_SESSION_CASE: scenario },
    stdio: 'inherit',
  })
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
  assert.equal(code, 0, 'See the printed artifact directory for native state, renderer projections, protocol log and process exits')
})
