import test from 'node:test'
import assert from 'node:assert/strict'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { ClaudeTaskRuns } from '../../src/main/lib/claude-code/task-runs.ts'
import { ClaudeCodeCanonicalEventNormalizer } from '../../src/main/lib/claude-code/claude-code-canonical-events.ts'

const frame = (subtype: string, run_id?: string, extra = {}) => ({ type: 'system', subtype, task_id: 'child',
  run_id, task_type: 'local_agent', subagent_type: 'general-purpose', description: 'Review', ...extra }) as unknown as SDKMessage

test('new runs clear terminal state while late starts, progress, completion and snapshots are rejected', () => {
  const runs = new ClaudeTaskRuns()
  assert.deepEqual(runs.accept(frame('task_started', '001')), { accepted: true, restarted: [] })
  runs.accept(frame('task_notification', '001'))
  assert.deepEqual(runs.accept(frame('task_started', '002')), { accepted: true, restarted: ['child'] })
  for (const subtype of ['task_started', 'task_progress', 'task_updated', 'task_notification']) {
    assert.equal(runs.accept(frame(subtype, '001')).accepted, false)
  }
  assert.equal(runs.accept({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'child', run_id: '001' }] } as SDKMessage).accepted, false)
  assert.equal(runs.accept(frame('task_progress', '002')).accepted, true)
  assert.equal(runs.accept(frame('task_progress')).accepted, true, 'legacy runtimes without run ids remain supported')
})

test('normalizer accepts a resumed Agent and completes its new tool row once', () => {
  const n = new ClaudeCodeCanonicalEventNormalizer('parent')
  n.normalize(frame('task_started', '001', { tool_use_id: 'first' }))
  n.normalize(frame('task_notification', '001', { status: 'completed', tool_use_id: 'first' }))
  assert.equal(n.normalize(frame('task_started', '002', { tool_use_id: 'second' }))[0]?.payload?.toolId, 'second')
  assert.deepEqual(n.normalize(frame('task_notification', '001', { status: 'completed', tool_use_id: 'first' })), [])
  assert.equal(n.normalize(frame('task_notification', '002', { status: 'completed', tool_use_id: 'second' }))[0]?.payload?.toolId, 'second')
})
