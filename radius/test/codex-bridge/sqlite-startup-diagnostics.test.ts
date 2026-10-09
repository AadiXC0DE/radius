import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, open, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CodexSqliteStartupDiagnostics,
  parseProcessTable,
  parseSqliteOpenFiles,
  processOwner,
} from '../../src/main/lib/codex/sqlite-startup-diagnostics.ts'
import { selectSqliteStartupDiagnostics } from '../../src/shared/chat/sqlite-startup-diagnostics.ts'

test('open-file parsing retains SQLite descriptors without parsing whitespace-delimited paths', () => {
  const rows = parseSqliteOpenFiles('p12\nfcwd\nn/Users/private name\nf7\nn/Users/private name/.codex/state_5.sqlite\nf8\nn/Users/private name/.codex/auth.json\np13\nf9\nn/tmp/logs_2.sqlite-wal\nn/tmp/password.sqlite\n')
  assert.deepEqual(rows, [{ pid: 12, path: '/Users/private name/.codex/state_5.sqlite' }, { pid: 13, path: '/tmp/logs_2.sqlite-wal' }])
})

test('owner classification follows parents and does not mistake a borrowed Radius binary for Radius', () => {
  const processes = parseProcessTable([
    '10 1 /Applications/Radius.app/Contents/MacOS/Radius',
    '11 10 /some/node worker',
    '12 11 /some/codex',
    '20 1 /Applications/Codex.app/Contents/MacOS/Codex',
    '21 20 /some/codex',
    '30 1 /Applications/ChatGPT.app/Contents/Resources/codex',
    '40 0 /Applications/Terminal.app/Contents/MacOS/Terminal',
    '41 40 /Users/private/.radius/agent-runtimes/codex/0.159.2/bin/codex',
    '50 51 /some/codex', '51 50 /some/codex',
  ].join('\n'))
  assert.equal(processOwner(12, processes, 99), 'radius')
  assert.equal(processOwner(21, processes, 99), 'codex-desktop')
  assert.equal(processOwner(30, processes, 99), 'chatgpt')
  assert.equal(processOwner(41, processes, 99), 'other')
  assert.equal(processOwner(98, processes, 99), 'unknown')
  assert.equal(processOwner(99, processes, 99), 'radius')
  assert.equal(processOwner(50, processes, 99), 'other', 'ancestry cycles are bounded')
})

test('worker diagnostic selection bounds arrays and drops arbitrary content recursively', () => {
  const safe = selectSqliteStartupDiagnostics({ childPid: 1, hostPid: 2, path: '/Users/private', snapshots: Array(10).fill({
    stage: 'failure', atMs: 10, durationMs: 20, status: 'collected', rootSource: 'codex-home-fallback', rootKind: 'directory',
    freeBytes: Infinity, rootMode: 0o7777, processScan: 'ok', matchingProcessCount: 100,
    password: 'sensitive', files: [
      { file: 'state_5.sqlite', kind: 'file', bytes: 20, mode: 0o600, path: '/Users/private' },
      { file: 'auth.json', kind: 'file', bytes: 200 },
      { file: 'logs_2.sqlite', kind: 'password=sensitive' },
    ], processes: Array(30).fill({ pid: 3, parentPid: 4, owner: 'radius', currentChild: false,
      command: 'secret argument', files: ['state_5.sqlite', '/Users/private/state_5.sqlite', 'auth.json'],
    }),
  }) })
  assert.ok(safe)
  assert.equal(safe.snapshots.length, 2)
  const snapshot = safe.snapshots[0]
  assert.equal(snapshot.processes?.length, 12)
  assert.equal(snapshot.freeBytes, undefined)
  assert.equal(snapshot.rootMode, undefined)
  assert.equal(snapshot.matchingProcessCount, 100)
  assert.deepEqual(snapshot.files, [{ file: 'state_5.sqlite', kind: 'file', bytes: 20, mode: 0o600 }])
  assert.deepEqual(snapshot.processes?.[0].files, ['state_5.sqlite'])
  assert.doesNotMatch(JSON.stringify(safe), /private|sensitive|secret|password|auth|command/)
  assert.equal(selectSqliteStartupDiagnostics({ childPid: -1, hostPid: 2, snapshots: [] }), undefined)
})

test('automatic failure capture records open handles and bad database paths without file contents', { skip: process.platform !== 'darwin', timeout: 8000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-private-sqlite-'))
  const handle = await open(join(root, 'state_5.sqlite'), 'w')
  await handle.write('private database content')
  await mkdir(join(root, 'logs_2.sqlite'))
  const capture = new CodexSqliteStartupDiagnostics(process.pid, { CODEX_SQLITE_HOME: root })
  try {
    const result = await capture.failure()
    const snapshot = result.snapshots[0]
    assert.equal(snapshot.status, 'collected')
    assert.equal(snapshot.rootSource, 'child-open-file')
    assert.equal(snapshot.rootKind, 'directory')
    // A busy machine may exceed the directory-wide lsof deadline; the child
    // descriptor and filesystem evidence must survive that partial result.
    assert.ok(['ok', 'unavailable'].includes(snapshot.processScan ?? ''))
    assert.equal(snapshot.files?.find((file) => file.file === 'logs_2.sqlite')?.kind, 'directory')
    assert.equal(snapshot.processes?.find((proc) => proc.pid === process.pid)?.currentChild, true)
    assert.ok(snapshot.processes?.find((proc) => proc.pid === process.pid)?.files.includes('state_5.sqlite'))
    assert.deepEqual(selectSqliteStartupDiagnostics(result), result)
    assert.doesNotMatch(JSON.stringify(result), /private|database content|\/Users\/|\/var\//)
  } finally { capture.stop(); await handle.close(); await rm(root, { recursive: true, force: true }) }
})

for (const directoryScanAvailable of [true, false]) {
  test(`child evidence survives a ${directoryScanAvailable ? 'complete' : 'timed-out'} directory scan`, { skip: process.platform !== 'darwin' }, async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'radius-sqlite-partial-')))
    const capture = new CodexSqliteStartupDiagnostics(100, { CODEX_SQLITE_HOME: root }, root, async (command, args) => {
      if (command === '/bin/ps') return '100 1 /some/codex\n200 1 /some/other\n'
      if (args.includes('-p')) return `p100\nn${root}/state_5.sqlite\n`
      assert.ok(args.includes('+d'))
      return directoryScanAvailable ? `p100\nn${root}/state_5.sqlite\np200\nn${root}/logs_2.sqlite\n` : null
    })
    try {
      const snapshot = (await capture.failure()).snapshots[0]
      assert.equal(snapshot.status, 'collected')
      assert.equal(snapshot.rootSource, 'child-open-file')
      assert.equal(snapshot.processScan, directoryScanAvailable ? 'ok' : 'unavailable')
      assert.equal(snapshot.matchingProcessCount, directoryScanAvailable ? 2 : 1)
      assert.deepEqual(snapshot.processes?.[0], {
        pid: 100, parentPid: 1, owner: 'unknown', currentChild: true, files: ['state_5.sqlite'],
      })
    } finally { capture.stop(); await rm(root, { recursive: true, force: true }) }
  })
}

test('fast initialization cancels the delayed startup snapshot', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'radius-sqlite-fast-'))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const capture = new CodexSqliteStartupDiagnostics(2147483647, { CODEX_HOME: root })
  capture.initialized()
  t.mock.timers.tick(3000)
  t.mock.timers.reset()
  try {
    const result = await capture.failure()
    assert.deepEqual(result.snapshots.map((snapshot) => snapshot.stage), ['failure'])
  } finally { capture.stop(); await rm(root, { recursive: true, force: true }) }
})

test('a stuck diagnostic probe cannot block terminal failure reporting', { timeout: 4000 }, async () => {
  const capture = new CodexSqliteStartupDiagnostics(2147483647, {})
  // Model an OS filesystem call that never settles. Exercise the production
  // deadline, independently of execFile's shorter subprocess timeout.
  Reflect.set(capture, 'collect', () => new Promise(() => {}))
  const started = Date.now()
  try {
    const result = await capture.failure()
    assert.equal(result.snapshots[0].status, process.platform === 'darwin' ? 'timeout' : 'unsupported')
    assert.ok(Date.now() - started < 3000)
  } finally { capture.stop() }
})
