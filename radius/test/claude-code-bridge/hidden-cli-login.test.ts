import assert from 'node:assert/strict'
import test from 'node:test'

import { runHiddenCliLogin } from '../../src/main/lib/agent-runtime/hidden-cli-login.ts'
import { CliLoginError } from '../../src/main/lib/agent-runtime/cli-login-diagnostics.ts'
import { buildClaudeLoginFailureReport } from '../../src/main/lib/observability/cli-login-failure-data.ts'

const context = { attemptId: 'attempt-1', phase: 'login-process' as const, durationMs: 0 }

test('hidden login reports failed PTY children without paths or native error text', async () => {
  await assert.rejects(runHiddenCliLogin({
    command: '/nonexistent/private-name/claude', args: [], label: 'Claude',
  }), (error: unknown) => {
    assert.ok(error instanceof CliLoginError)
    const report = buildClaudeLoginFailureReport(error, context)
    // node-pty may start its helper successfully and report exec failure by exit.
    assert.ok(['launch', 'process-exit'].includes(report?.options.tags.failureKind ?? ''))
    assert.ok(error.details.exitCode === undefined || error.details.exitCode !== 0)
    assert.ok(['process-start', 'login-process'].includes(report?.options.tags.phase ?? ''))
    assert.doesNotMatch(JSON.stringify(report), /private-name|nonexistent/)
    return true
  })
})

test('hidden login retains split browser-step and failure evidence while excluding credentials', async () => {
  await assert.rejects(runHiddenCliLogin({
    command: process.execPath,
    args: ['-e', `process.stdout.write('https://claude.com/cai/oauth/'); setTimeout(() => {
      console.log('authorize?state=secret-state&code=secret-code');
      console.error('TLS handshake failed: unknown issuer'); process.exit(7);
    }, 30)`],
    label: 'Claude', timeoutMs: 5000,
  }), (error: unknown) => {
    assert.ok(error instanceof CliLoginError)
    assert.equal(error.details.phase, 'browser-sign-in')
    assert.equal(error.details.browserLinkSeen, true)
    assert.equal(error.details.failureKind, 'certificate')
    assert.equal(error.details.exitCode, 7)
    assert.ok(error.details.outputChars > 0)
    const report = buildClaudeLoginFailureReport(error, context)
    assert.doesNotMatch(JSON.stringify(report), /secret-state|secret-code|https:|handshake/)
    assert.equal(report?.options.extra.attemptId, 'attempt-1')
    return true
  })
})

test('hidden login distinguishes timeout from nonzero exit and successful exit', async () => {
  await assert.rejects(runHiddenCliLogin({
    command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'],
    label: 'Claude', timeoutMs: 100,
  }), (error: unknown) => {
    assert.ok(error instanceof CliLoginError)
    assert.equal(error.details.failureKind, 'timeout')
    assert.equal(error.details.browserLinkSeen, false)
    return true
  })
  await runHiddenCliLogin({command: process.execPath, args: ['-e', 'process.exit(0)'], label: 'Claude'})
})

test('runtime setup failures have bounded reporting and cancellation has no failure event', () => {
  const report = buildClaudeLoginFailureReport(new Error('download failed https://private.example/?secret=value'), {
    ...context, phase: 'runtime-setup',
  })
  assert.equal(report?.options.tags.phase, 'runtime-setup')
  assert.doesNotMatch(JSON.stringify(report), /private.example|secret/)
  assert.equal(buildClaudeLoginFailureReport(Object.assign(new Error('Canceled'), {name: 'AbortError'}), context), null)
})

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
