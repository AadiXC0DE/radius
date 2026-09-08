import assert from 'node:assert/strict'
import test from 'node:test'

import { CodexCanonicalEventNormalizer } from '../../src/main/lib/codex/codex-canonical-events.ts'

for (const type of ['commandExecution', 'command_execution']) {
  test(`${type} emits a running row before a silent command finishes`, () => {
    const normalizer = new CodexCanonicalEventNormalizer('command-start-test')
    const item = { id: 'sleep-call', type, status: 'inProgress', command: 'sleep 5', cwd: '/tmp' }
    const started = normalizer.normalize({ method: 'item/started', params: { item } })

    assert.equal(started.length, 1)
    assert.equal(started[0].kind, 'tool.started')
    assert.equal(started[0].status, 'running')
    assert.equal(started[0].payload.toolId, item.id)
    assert.match(String(started[0].payload.label), /^Running /)
    assert.deepEqual(started[0].payload.args, { command: 'sleep 5', cwd: '/tmp' })
    assert.deepEqual(started[0].payload.tool, {
      kind: 'terminal', protocol: 'bash', isExploreLike: false, command: 'sleep 5',
    })
    assert.equal(started[0].payload.result, undefined)

    const completed = normalizer.normalize({
      method: 'item/completed',
      params: { item: { ...item, status: 'completed', exitCode: 0, aggregatedOutput: '' } },
    })
    assert.equal(completed.length, 1)
    assert.equal(completed[0].kind, 'tool.completed')
    assert.equal(completed[0].status, 'completed')
    assert.equal(completed[0].payload.toolId, started[0].payload.toolId)
    assert.deepEqual(completed[0].payload.result, {
      success: { command: 'sleep 5', stdout: '', stderr: '', exitCode: 0 },
    })
  })
}

test('command output keeps its started identity and classification through failure', () => {
  const normalizer = new CodexCanonicalEventNormalizer('command-output-test')
  const item = { id: 'search-call', type: 'commandExecution', command: 'rg needle src', cwd: '/tmp' }
  const started = normalizer.normalize({ method: 'item/started', params: { item } })
  const output = normalizer.normalize({
    method: 'item/commandExecution/outputDelta',
    params: { itemId: item.id, delta: 'search output' },
  })
  const completed = normalizer.normalize({
    method: 'item/completed',
    params: { item: { ...item, status: 'failed', exitCode: 2, aggregatedOutput: 'search output', stderr: 'failed' } },
  })

  assert.deepEqual([...started, ...output, ...completed].map((event) => event.kind), [
    'tool.started', 'tool.output.delta', 'tool.completed',
  ])
  for (const event of [...started, ...output, ...completed]) {
    assert.equal(event.payload.toolId, item.id)
    assert.deepEqual(event.payload.tool, {
      kind: 'grep', protocol: 'bash', isExploreLike: true, command: item.command,
    })
  }
  assert.equal(output[0].payload.text, 'search output')
  assert.equal(completed[0].status, 'failed')
  assert.deepEqual(completed[0].payload.result, {
    success: { command: item.command, stdout: 'search output', stderr: 'failed', exitCode: 2 },
  })
})

test('shell-wrapped search labels keep the complete query through every event', () => {
  const normalizer = new CodexCanonicalEventNormalizer('wrapped-search')
  const item = {
    id: 'wrapped-call', type: 'commandExecution',
    command: String.raw`/bin/zsh -lc "rg -n \"two words\" src"`,
  }
  const events = [
    ...normalizer.normalize({ method: 'item/started', params: { item } }),
    ...normalizer.normalize({ method: 'item/commandExecution/outputDelta', params: { itemId: item.id, delta: 'match' } }),
    ...normalizer.normalize({ method: 'item/completed', params: { item: { ...item, status: 'completed', exitCode: 0 } } }),
  ]
  for (const event of events) {
    assert.equal(event.payload.toolId, item.id)
    assert.match(String(event.payload.label), /two words/)
  }
})

for (const command of ['grep -r needle src', 'grep -nr needle src', 'rg -nr replacement needle src']) {
  test(`recursive grep and ripgrep replacement retain query labels: ${command}`, () => {
    const normalizer = new CodexCanonicalEventNormalizer('recursive-search')
    const item = { id: 'recursive-call', type: 'commandExecution', command }
    const events = [
      ...normalizer.normalize({ method: 'item/started', params: { item } }),
      ...normalizer.normalize({ method: 'item/commandExecution/outputDelta', params: { itemId: item.id, delta: 'needle' } }),
      ...normalizer.normalize({ method: 'item/completed', params: { item: { ...item, status: 'completed', exitCode: 0 } } }),
    ]
    assert.deepEqual(events.map(event => event.kind), ['tool.started', 'tool.output.delta', 'tool.completed'])
    assert.deepEqual(events.map(event => event.payload.label), ['Searching for needle', 'Searching for needle', 'Searched for "needle"'])
    for (const event of events) assert.equal(event.payload.toolId, item.id)
  })
}
