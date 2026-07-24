import type {
  AgentEventItem,
  AgentRunEntry,
  SolReducedPlanProgress,
  ToolItem,
} from '@inspector/chat-core'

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

const PLAN_PROGRESS_STATUS_ALIASES: Readonly<Record<string, PlanProgressStatus>> = {
  TODO_STATUS_COMPLETED: 'completed',
  completed: 'completed',
  TODO_STATUS_IN_PROGRESS: 'in_progress',
  inProgress: 'in_progress',
  in_progress: 'in_progress',
  TODO_STATUS_CANCELLED: 'cancelled',
  cancelled: 'cancelled',
}

const INCREMENTAL_PLAN_MUTATION_TOOL_NAMES = new Set([
  'taskcreate',
  'taskupdate',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeStatus(value: unknown): PlanProgressStatus {
  return typeof value === 'string'
    ? PLAN_PROGRESS_STATUS_ALIASES[value] ?? 'pending'
    : 'pending'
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
  const nextPendingIndex = steps.findIndex((step) => step.status === 'pending')
  const currentStepIndex = inProgressIndex >= 0
    ? inProgressIndex
    : nextPendingIndex >= 0
      ? nextPendingIndex
      : steps.length - 1

  return {
    key: item.key,
    steps,
    totalCount,
    completedCount,
    currentStepIndex,
  }
}

function hasToolResultError(item: ToolItem): boolean {
  if (!isRecord(item.payload)) return false
  const result = isRecord(item.payload.result) ? item.payload.result : null
  return Boolean(result && 'error' in result)
}

function isPlanProgressToolItem(
  item: ToolItem,
  hideIncrementalTaskRows: boolean,
): boolean {
  const toolName = item.toolName?.toLowerCase() ?? ''
  if (planProgressFromToolItem(item) !== null) return true
  return hideIncrementalTaskRows
    && INCREMENTAL_PLAN_MUTATION_TOOL_NAMES.has(toolName)
    && !hasToolResultError(item)
}

function filterPlanProgressItem(
  item: AgentEventItem,
  hideIncrementalTaskRows: boolean,
): AgentEventItem | null {
  if (item.kind === 'tool') {
    return isPlanProgressToolItem(item, hideIncrementalTaskRows) ? null : item
  }
  if (item.kind === 'explore') {
    const items = item.items.filter((nested) =>
      !isPlanProgressToolItem(nested, hideIncrementalTaskRows))
    if (items.length === 0) return null
    return items.length === item.items.length ? item : { ...item, items }
  }
  if (item.kind === 'interleaved-explore') {
    const items = item.items.filter((nested) =>
      nested.kind !== 'tool' || !isPlanProgressToolItem(nested, hideIncrementalTaskRows))
    if (items.length === 0) return null
    return items.length === item.items.length ? item : { ...item, items }
  }
  return item
}

function activePlanFromReducedState(
  plans: SolReducedPlanProgress[],
  activeTurnId: string | null,
): ActivePlanProgress | null {
  if (!activeTurnId) return null
  for (let index = plans.length - 1; index >= 0; index -= 1) {
    const plan = plans[index]
    if (plan.turnId !== activeTurnId) continue
    return {
      key: plan.key,
      steps: plan.steps,
      totalCount: plan.totalCount,
      completedCount: plan.completedCount,
      currentStepIndex: plan.currentStepIndex,
    }
  }
  return null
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
  reducedPlans: SolReducedPlanProgress[] = [],
): PlanProgressState {
  let changed = false
  const reducedPlanTurnIds = new Set(reducedPlans.map((plan) => plan.turnId))
  const transcriptAgentRuns = agentRuns.map((run) => {
    const hideIncrementalTaskRows = Boolean(
      run.turnId && reducedPlanTurnIds.has(run.turnId),
    )
    const items = run.items.flatMap<AgentEventItem>((item) => {
      const filtered = filterPlanProgressItem(item, hideIncrementalTaskRows)
      return filtered ? [filtered] : []
    })
    const runChanged = items.length !== run.items.length
      || items.some((item, index) => item !== run.items[index])
    if (runChanged) changed = true
    return runChanged ? { ...run, items } : run
  })

  const reducedActivePlan = activePlanFromReducedState(reducedPlans, activeTurnId)

  return {
    activePlan: reducedActivePlan ?? (activeTurnIndex === null
      ? null
      : latestPlanForActiveTurn(agentRuns, activeTurnIndex, activeTurnId)),
    transcriptAgentRuns: changed ? transcriptAgentRuns : agentRuns,
  }
}
