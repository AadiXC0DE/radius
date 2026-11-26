import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sampleQuitRenderers } from '../../src/main/lib/observability/quit-stack-sample'

test('macOS sampler captures a bounded local artifact from a test-owned process', { skip: process.platform !== 'darwin', timeout: 15_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'quit-sample-test-'))
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  t.after(() => { child.kill(); rmSync(dir, { force: true, recursive: true }) })
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
  const result = await new Promise<Record<string, string | number | boolean>>(resolve => {
    sampleQuitRenderers(dir, [{ rendererPid: child.pid! }], { quitRunId: 'test', quitAttempt: 1 }, (_event, detail) => resolve(detail))
  })
  assert.equal(result.reason, 'captured')
  const file = join(dir, 'quit-renderer-0.sample.txt')
  assert(statSync(file).size < 257 * 1024)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const text = readFileSync(file, 'utf8')
  assert.match(text, /quitRunId/)
  assert.match(text, /Call graph|Analysis of sampling/)
})
