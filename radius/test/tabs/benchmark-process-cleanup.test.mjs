import assert from 'node:assert/strict'
import test from 'node:test'

import { stopOwnedBenchmarkProcesses } from '../../scripts/lib/benchmark-process-cleanup.mjs'

test('benchmark cleanup follows descendants even after detached children are orphaned', async () => {
  let rows = [
    { pid: 10, ppid: 1, command: 'owned launcher' },
    { pid: 11, ppid: 10, command: 'owned detached electron' },
    { pid: 12, ppid: 11, command: 'owned renderer' },
    { pid: 99, ppid: 1, command: 'user browser' },
  ]
  const signals = []
  await stopOwnedBenchmarkProcesses({
    rootPid: 10,
    readProcesses: () => rows,
    kill: (pid, signal) => {
      signals.push([pid, signal])
      if (signal === 'SIGKILL') rows = rows.filter((row) => row.pid !== pid)
    },
    wait: async () => { rows = rows.filter((row) => row.pid !== 10).map((row) => ({ ...row, ppid: 1 })) },
  })
  assert.deepEqual(signals, [[10, 'SIGTERM'], [11, 'SIGTERM'], [12, 'SIGTERM'], [11, 'SIGKILL'], [12, 'SIGKILL']])
})

test('benchmark cleanup does not signal a reused pid with a different command', async () => {
  let rows = [{ pid: 10, ppid: 1, command: 'owned launcher' }]
  const signals = []
  await stopOwnedBenchmarkProcesses({
    rootPid: 10,
    readProcesses: () => rows,
    kill: (pid, signal) => signals.push([pid, signal]),
    wait: async () => { rows = [{ pid: 10, ppid: 1, command: 'unrelated process' }] },
  })
  assert.deepEqual(signals, [[10, 'SIGTERM']])
})
