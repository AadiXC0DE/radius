import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function fixture() {
  const calls: string[] = []
  const sessions = new Map<string, { protocol: { handle: () => void } }>()
  let failNext = false
  const fromPartition = (partition: string) => {
    if (!sessions.has(partition)) sessions.set(partition, { protocol: { handle: () => {
      calls.push(partition)
      if (failNext) { failNext = false; throw new Error('Registration failed') }
    } } })
    return sessions.get(partition)!
  }
  const exports = {} as typeof import('../../src/main/features/files/file-preview-protocol')
  const code = ts.transpileModule(readFileSync(new URL(
    '../../src/main/features/files/file-preview-protocol.ts', import.meta.url,
  ), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  runInNewContext(code, { exports, require: (name: string) => {
    if (name === 'electron') return { session: { fromPartition } }
    if (name === '@main/lib/chat/chat-visualization-protocol') return { registerVisualizationProtocolForSession: () => {} }
    assert.equal(name, '@main/lib/files/file-preview-stream')
    return { BROWSER_SHELL_FILE_PREVIEW_SCHEME: 'radius-file-preview', handleBrowserShellFilePreviewRequest: () => {} }
  } })
  return { calls, sessions, api: exports, fromPartition, fail: () => { failNext = true } }
}

test('concurrent profile preparation registers the file-preview protocol once per session', async () => {
  const f = fixture()
  const session = f.fromPartition('work') as unknown as Electron.Session
  const first = f.api.registerFilePreviewProtocolForSession(session)
  const second = f.api.registerFilePreviewProtocolForSession(session)
  assert.equal(first, second, 'all callers await the same pending registration')
  assert.deepEqual(f.calls, [], 'pending identity is published before calling Electron')
  await Promise.all([first, second])
  await f.api.registerFilePreviewProtocolForSession(session)
  assert.deepEqual(f.calls, ['work'])
  await f.api.registerFilePreviewProtocolForSession(f.fromPartition('personal') as unknown as Electron.Session)
  assert.deepEqual(f.calls, ['work', 'personal'])
})

test('a failed registration reaches all callers and remains retryable', async () => {
  const f = fixture()
  f.fail()
  const session = f.fromPartition('work') as unknown as Electron.Session
  const first = f.api.registerFilePreviewProtocolForSession(session)
  const second = f.api.registerFilePreviewProtocolForSession(session)
  await Promise.all([assert.rejects(first, /Registration failed/), assert.rejects(second, /Registration failed/)])
  await f.api.registerFilePreviewProtocolForSession(session)
  assert.deepEqual(f.calls, ['work', 'work'])
})
