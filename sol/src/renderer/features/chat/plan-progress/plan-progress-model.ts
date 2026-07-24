import type { AgentRunEntry, ToolItem } from '@inspector/chat-core'

export type PlanProgressStatus = 'completed' | 'pending' | 'in_progress' | 'cancelled'

export interface PlanProgressStep {
  id: string
  content: string
  status: PlanProgressStatus
}

export interface ActivePlanProgress {
  key: string
  steps: PlanProgressStep[]
  totalCount: number
  completedCount: number
  currentStepIndex: number
}

export interface PlanProgressState {
  activePlan: ActivePlanProgress | null
  transcriptAgentRuns: AgentRunEntry[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeStatus(value: unknown): PlanProgressStatus {
  switch (value) {
    case 'TODO_STATUS_COMPLETED':
    case 'completed':
      return 'completed'
    case 'TODO_STATUS_IN_PROGRESS':
    case 'inProgress':
    case 'in_progress':
      return 'in_progress'
    case 'TODO_STATUS_CANCELLED':
    case 'cancelled':
      return 'cancelled'
    default:
      return 'pending'
  }
}

function planPayload(item: ToolItem): {
  todos: unknown[]
  totalCount?: unknown
} | null {
  const toolName = item.toolName?.toLowerCase() ?? ''
  const isPlanTool = item.tool?.kind === 'todos'
    || toolName === 'codexplan'
    || toolName === 'todowrite'
    || toolName === 'todoread'
  if (!isPlanTool || !isRecord(item.payload)) return null

  const args = isRecord(item.payload.args) ? item.payload.args : {}
  const result = isRecord(item.payload.result) ? item.payload.result : {}
  const success = isRecord(result.success) ? result.success : {}
  const todos = Array.isArray(success.todos)
    ? success.todos
    : Array.isArray(args.todos)
      ? args.todos
      : null
  if (!todos || todos.length === 0) return null

  return {
    todos,
    totalCount: success.totalCount ?? args.totalCount,
  }
}

export function planProgressFromToolItem(item: ToolItem): ActivePlanProgress | null {
  const payload = planPayload(item)
  if (!payload) return null

  const steps = payload.todos.flatMap<PlanProgressStep>((value, index) => {
    if (!isRecord(value)) return []
    const content = typeof value.content === 'string'
      ? value.content.trim()
      : typeof value.step === 'string'
        ? value.step.trim()
        : ''
    if (!content) return []
    return [{
      id: typeof value.id === 'string' && value.id.trim()
        ? value.id
        : `${item.key}-step-${index}`,
      content,
      status: normalizeStatus(value.status),
    }]
  })
  if (steps.length === 0) return null

  const explicitTotal = Number(payload.totalCount)
  const totalCount = Number.isFinite(explicitTotal) && explicitTotal > 0
    ? Math.max(steps.length, explicitTotal)
    : steps.length
  const completedCount = steps.filter((step) => step.status === 'completed').length
  const inProgressIndex = steps.findIndex((step) => step.status === 'in_progress')
  const nextIncompleteIndex = steps.findIndex((step) => step.status !== 'completed')
  const currentStepIndex = inProgressIndex >= 0
    ? inProgressIndex
    : nextIncompleteIndex >= 0
      ? nextIncompleteIndex
      : steps.length - 1

  return {
    key: item.key,
    steps,
    totalCount,
    completedCount,
    currentStepIndex,
  }
}

function turnGroupIndex(run: AgentRunEntry): number {
  return run.origin === 'agent' ? (run.parentTurnIndex ?? run.turnIndex) : run.turnIndex
}

function latestPlanForActiveTurn(
  agentRuns: AgentRunEntry[],
  activeTurnIndex: number,
  activeTurnId: string | null,
): ActivePlanProgress | null {
  for (let runIndex = agentRuns.length - 1; runIndex >= 0; runIndex -= 1) {
    const run = agentRuns[runIndex]
    const belongsToActiveTurn = activeTurnId
      ? run.turnId === activeTurnId
      : turnGroupIndex(run) === activeTurnIndex
    if (!belongsToActiveTurn) continue
    for (let itemIndex = run.items.length - 1; itemIndex >= 0; itemIndex -= 1) {
      const item = run.items[itemIndex]
      if (item.kind !== 'tool') continue
      const plan = planProgressFromToolItem(item)
      if (plan) return plan
    }
  }

  return null
}

export function derivePlanProgressState(
  agentRuns: AgentRunEntry[],
  activeTurnIndex: number | null,
  activeTurnId: string | null = null,
): PlanProgressState {
  let changed = false
  const transcriptAgentRuns = agentRuns.map((run) => {
    const items = run.items.filter((item) => {
      if (item.kind !== 'tool') return true
      const shouldHide = planProgressFromToolItem(item) !== null
      if (shouldHide) changed = true
      return !shouldHide
    })
    return items.length === run.items.length ? run : { ...run, items }
  })

  return {
    activePlan: activeTurnIndex === null
      ? null
      : latestPlanForActiveTurn(agentRuns, activeTurnIndex, activeTurnId),
    transcriptAgentRuns: changed ? transcriptAgentRuns : agentRuns,
  }
}
