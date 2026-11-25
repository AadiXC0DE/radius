import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { createClaudeSubagentProjection } from '../../../src/main/lib/claude-code/subagent-tracker.ts'

/** Synthetic SDK frames normalized by the production child projection. No
 * provider/model call or authentication is involved in generating this fixture. */
export function claudeSubagentChatFixture() {
  const threadId = 'claude:synthetic:child'
  const projection = createClaudeSubagentProjection(threadId, 'child-run')
  const ingest = (value: Record<string, unknown>) => projection.ingest({ session_id: 'synthetic',
    parent_tool_use_id: 'spawn-child', agent_id: 'child', ...value } as SDKMessage)
  ingest({ type: 'assistant', uuid: 'child-thinking', message: { id: 'child-thinking', content: [
    { type: 'thinking', thinking: 'Checking subagent typography and fetching rows in this seeded local UI fixture.' },
    { type: 'tool_use', id: 'task', name: 'Task', input: { description: 'Public documentation typography review — g j p q y' } },
    { type: 'tool_use', id: 'agent', name: 'Agent', input: { description: 'Inspecting typography and fetching rows — g j p q y', subagent_type: 'general-purpose' } },
    { type: 'tool_use', id: 'fetch', name: 'WebFetch', input: {
      url: 'https://public-documentation-reference.example.org/reference', prompt: 'Read the public heading.' } },
  ] } })
  const summary = { threadId, agentPath: 'child', name: 'Layout review', provider: 'claude-code' as const,
    agentType: 'general-purpose', updatedAt: Date.now() }
  // Snapshot nested interleaved tool items before later native frames mutate
  // the projection; otherwise the active fixture can silently show completion.
  const active = structuredClone({ ...summary, status: 'running' as const, runs: [projection.run(0)] })
  for (const call of ['task', 'agent', 'fetch']) ingest({ type: 'user', uuid: `${call}-done`, message: { content: [
    { type: 'tool_result', tool_use_id: call, content: call === 'fetch'
      ? 'Synthetic public heading. No network was used.' : 'Typography checked: g j p q y.' },
  ] } })
  ingest({ type: 'assistant', uuid: 'child-answer', message: { id: 'child-answer', content: [
    { type: 'text', text: 'The subagent and fetching rows fit the chat. This is a synthetic local fixture, not a live Claude response.' },
  ] } })
  projection.finish('completed')
  return { active, completed: { ...summary, status: 'completed' as const, runs: [projection.run(0)] } }
}
