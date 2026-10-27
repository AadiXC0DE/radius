import type { AgentEventItem, AgentRunEntry, ToolItem } from './output-types'

export type CodexSubagentStatus = 'running' | 'completed' | 'interrupted' | 'failed'
export interface CodexSubagentSummary {
  threadId: string
  name: string
  agentPath: string
  status: CodexSubagentStatus
  model?: string
  reasoningEffort?: string
  updatedAt: number
}
export interface CodexSubagentDetail extends CodexSubagentSummary {
  runs: AgentRunEntry[]
  error?: string
}
export interface CodexSubagentsResponse {
  ok: boolean
  agents: CodexSubagentSummary[]
  detail?: CodexSubagentDetail
  error?: string
}
export type ReadCodexSubagents = (request: { conversationId: string; threadId?: string }) => Promise<CodexSubagentsResponse>

export function subagentDisplayName(path: string): string {
  const leaf = path.split('/').filter(Boolean).pop() || 'Subagent'
  const words = leaf.replace(/[_-]+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function codexSubagentActivity(item: ToolItem): (CodexSubagentSummary & { activity: string }) | null {
  if (item.toolName !== 'CodexSubagentActivity') return null
  const args = (item.payload as { args?: Record<string, unknown> } | undefined)?.args
  if (!args || typeof args.agentThreadId !== 'string' || !args.agentThreadId) return null
  const path = typeof args.agentPath === 'string' ? args.agentPath : args.agentThreadId
  const activity = typeof args.activity === 'string' ? args.activity : 'started'
  return {
    threadId: args.agentThreadId, agentPath: path, name: subagentDisplayName(path), activity,
    status: activity === 'completed' ? 'completed' : activity === 'interrupted' ? 'interrupted' : 'running',
    model: typeof args.resolvedModel === 'string' ? args.resolvedModel : undefined,
    reasoningEffort: typeof args.resolvedReasoningEffort === 'string' ? args.resolvedReasoningEffort : undefined,
    updatedAt: item.completedAtMs ?? item.startedAtMs ?? 0,
  }
}

/** Fold receipts across turns; a message to a finished agent does not restart it. */
export function collectCodexSubagents(runs: readonly AgentRunEntry[]): CodexSubagentSummary[] {
  const agents = new Map<string, CodexSubagentSummary>()
  const visit = (item: AgentEventItem) => {
    if (item.kind === 'thinking') { item.children?.forEach(visit); return }
    if (item.kind === 'explore') { item.items.forEach(visit); return }
    if (item.kind === 'interleaved-explore') { item.items.forEach(child => { if (child.kind === 'tool') visit(child) }); return }
    if (item.kind !== 'tool') return
    const next = codexSubagentActivity(item)
    if (!next) return
    const old = agents.get(next.threadId)
    agents.set(next.threadId, { ...old, ...next,
      status: next.activity === 'interacted' && old ? old.status : next.status,
      model: next.model ?? old?.model, reasoningEffort: next.reasoningEffort ?? old?.reasoningEffort,
    })
  }
  runs.forEach(run => run.items.forEach(visit))
  return [...agents.values()]
}
