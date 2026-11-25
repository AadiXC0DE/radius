import assert from 'node:assert/strict'
import test from 'node:test'
import type { ToolItem } from '@inspector/chat-core'
import { claudeSubagentChatFixture } from './fixtures/claude-subagent-chat-events.ts'

test('the packaged child fixture uses the production Claude SDK projection for both tool kinds', () => {
  const { active, completed } = claudeSubagentChatFixture()
  for (const state of [active, completed]) {
    const output = JSON.stringify(state.runs)
    for (const name of ['Task', 'Agent', 'WebFetch']) assert.ok(output.includes(`"toolName":"${name}"`))
    assert.match(output, /interleaved-explore|thinking/)
    assert.equal(state.threadId, 'claude:synthetic:child')
  }
  assert.match(JSON.stringify(completed.runs), /not a live Claude response/)
  assert.doesNotMatch(JSON.stringify(active.runs), /not a live Claude response/)
  const tools = (runs: typeof active.runs): ToolItem[] => runs.flatMap(run => run.items.flatMap<ToolItem>(item =>
    item.kind === 'interleaved-explore' ? item.items.filter((nested): nested is ToolItem => nested.kind === 'tool')
      : item.kind === 'tool' ? [item] : []))
  assert.equal(tools(active.runs).find(item => item.toolName === 'WebFetch')?.status, 'started')
  assert.equal(tools(completed.runs).find(item => item.toolName === 'WebFetch')?.status, 'completed')
})
