import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import {
  FATAL_SYNC_SIGNALS,
  installFatalSignalGuard,
  setFatalSignalGuardReporter,
  type BlockedFatalSignalRegistration,
} from '../../src/main/lib/observability/fatal-signal-guard.ts'
import {
  buildPiFatalSignalGuardSource,
  PI_FATAL_SIGNAL_GUARD_STDERR_MARKER,
} from '../../src/main/lib/pi/pi-fatal-signal-guard-source.ts'

const execFileAsync = promisify(execFile)

function withGuard(run: (reports: BlockedFatalSignalRegistration[]) => void): void {
  const reports: BlockedFatalSignalRegistration[] = []
  const restore = installFatalSignalGuard()
  try {
    setFatalSignalGuardReporter((registration) => reports.push(registration))
    run(reports)
  } finally {
    restore()
  }
}

test('strips pre-existing fatal-signal listeners at install time', () => {
  const listener = () => {}
  process.on('SIGTRAP', listener)
  assert.equal(process.listenerCount('SIGTRAP'), 1)

  const reports: BlockedFatalSignalRegistration[] = []
  const restore = installFatalSignalGuard()
  try {
    setFatalSignalGuardReporter((registration) => reports.push(registration))
    assert.equal(process.listenerCount('SIGTRAP'), 0)
    const trapReports = reports.filter((report) => report.signal === 'SIGTRAP')
    assert.equal(trapReports.length, 1)
    assert.match(trapReports[0].registrarStack, /pre-existing/)
  } finally {
    restore()
    process.removeAllListeners('SIGTRAP')
  }
})

test('blocks new registrations for every fatal signal across all listener methods', () => {
  withGuard((reports) => {
    for (const signal of FATAL_SYNC_SIGNALS) {
      const returned = process.on(signal, () => {})
      assert.equal(returned, process, 'blocked registration still returns process for chaining')
      assert.equal(process.listenerCount(signal), 0, `${signal} listener must not register`)
    }
    process.once('SIGTRAP', () => {})
    process.prependListener('SIGSEGV', () => {})
    process.prependOnceListener('SIGABRT', () => {})
    process.addListener('SIGSYS', () => {})
    assert.equal(process.listenerCount('SIGTRAP'), 0)
    assert.equal(process.listenerCount('SIGSEGV'), 0)
    assert.equal(process.listenerCount('SIGABRT'), 0)
    assert.equal(process.listenerCount('SIGSYS'), 0)

    assert.equal(reports.length, FATAL_SYNC_SIGNALS.length + 4)
    assert.match(reports[0].registrarStack, /blocked process\.on\('SIGTRAP'\)/)
    assert.match(reports[0].registrarStack, /fatal-signal-guard\.test/)
  })
})

test('non-fatal signals and regular events register normally under the guard', () => {
  withGuard((reports) => {
    const onTerm = () => {}
    const onExit = () => {}
    process.on('SIGTERM', onTerm)
    process.once('exit', onExit)
    try {
      assert.equal(process.listenerCount('SIGTERM') >= 1, true)
      assert.equal(process.listenerCount('exit') >= 1, true)
      assert.equal(reports.length, 0)
    } finally {
      process.removeListener('SIGTERM', onTerm)
      process.removeListener('exit', onExit)
    }
  })
})

test('reports recorded before a reporter is attached are flushed to it', () => {
  const restore = installFatalSignalGuard()
  try {
    process.on('SIGTRAP', () => {})
    const reports: BlockedFatalSignalRegistration[] = []
    setFatalSignalGuardReporter((registration) => reports.push(registration))
    assert.equal(reports.length, 1)
    assert.equal(reports[0].signal, 'SIGTRAP')
  } finally {
    restore()
  }
})

test('generated pi guard blocks fatal-signal listeners in a real node child', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'radius-pi-guard-'))
  const guardPath = path.join(dir, 'pi-fatal-signal-guard.cjs')
  await writeFile(guardPath, buildPiFatalSignalGuardSource(), 'utf8')

  const probe = [
    "process.on('SIGTRAP', () => {})",
    "process.once('SIGABRT', () => {})",
    "process.on('SIGTERM', () => {})",
    "console.log(JSON.stringify({ trap: process.listenerCount('SIGTRAP'), abrt: process.listenerCount('SIGABRT'), term: process.listenerCount('SIGTERM') }))",
  ].join(';')

  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    ['--require', guardPath, '-e', probe],
    { timeout: 30_000 },
  )

  const counts = JSON.parse(stdout.trim()) as { trap: number; abrt: number; term: number }
  assert.equal(counts.trap, 0, 'SIGTRAP listener must be blocked in the child')
  assert.equal(counts.abrt, 0, 'SIGABRT listener must be blocked in the child')
  assert.equal(counts.term, 1, 'SIGTERM listener must still register in the child')

  const markerLines = stderr
    .split('\n')
    .filter((line) => line.startsWith(PI_FATAL_SIGNAL_GUARD_STDERR_MARKER))
  assert.equal(markerLines.length, 2)
  const firstReport = JSON.parse(
    markerLines[0].slice(PI_FATAL_SIGNAL_GUARD_STDERR_MARKER.length).trim(),
  ) as { signal: string; registrarStack: string }
  assert.equal(firstReport.signal, 'SIGTRAP')
  assert.match(firstReport.registrarStack, /blocked process\.on\('SIGTRAP'\)/)
})
