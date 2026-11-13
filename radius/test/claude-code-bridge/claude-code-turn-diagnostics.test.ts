import assert from 'node:assert/strict'
import test from 'node:test'
import type { Options, PreToolUseHookInput } from '@anthropic-ai/claude-agent-sdk'
import { withClaudeTurnDiagnostics } from '../../src/main/lib/claude-code/turn-diagnostics'
import type { TurnRuntimeDiagnostic } from '../../src/main/lib/observability/agent-turn-diagnostics'

test('passive hooks preserve existing hooks and permissions, ignore subagents and tolerate reporter errors', async () => {
  const reports: TurnRuntimeDiagnostic[] = []
  const existing = { hooks: [async () => ({ continue: false })] }
  const options: Options = { hooks: { PreToolUse: [existing] } }
  const instrumented = withClaudeTurnDiagnostics(options, (signal) => { reports.push(signal); throw new Error('reporter unavailable') })
  assert.equal(options.hooks?.PreToolUse?.length, 1)
  assert.equal(instrumented.hooks?.PreToolUse?.[0], existing)
  const hook = instrumented.hooks!.PreToolUse![1].hooks[0]
  const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'a', tool_input: { command: 'sleep 105', timeout: 200000 } } as PreToolUseHookInput
  const args = { signal: new AbortController().signal }
  assert.deepEqual(await hook(input, 'a', args), {})
  assert.equal(reports[0].kind, 'tool.pre-execution')
  assert.deepEqual(await hook({ ...input, agent_id: 'child' }, 'a', args), {})
  assert.equal(reports.length, 1)
  instrumented.stderr!('sensitive stderr')
  assert.equal(reports[1].byteCount, 16)
  assert.doesNotMatch(JSON.stringify(reports[1]), /sensitive/)
})

test('subagent launcher hooks do not create calls with no canonical completion', async () => {
  const reports: TurnRuntimeDiagnostic[] = []
  const instrumented = withClaudeTurnDiagnostics({}, signal => { reports.push(signal) })
  const args = { signal: new AbortController().signal }
  for (const name of ['Agent', 'Task']) {
    for (const event of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'] as const) {
      const hook = instrumented.hooks![event]![0].hooks[0]
      await hook({ hook_event_name: event, tool_name: name, tool_use_id: 'launcher', tool_input: {}, error: 'failed' } as any, 'launcher', args)
    }
  }
  assert.deepEqual(reports, [])
})
