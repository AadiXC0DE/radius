import { randomUUID } from 'node:crypto'

import type {
  AgentPermissionDecisionOption,
  AgentPermissionRequest,
} from '@inspector/chat-core'
import {
  awaitPermissionDecision,
  type PermissionDecisionResult,
} from '@main/lib/agent-runtime/permission-router'
import type {
  RuntimeAgentCanonicalEventInput,
  RuntimeAgentTurnSink,
} from '@main/lib/agent-runtime/extensions/types.ts'
import type { ClaudeCodeCanonicalEventNormalizer } from './claude-code-canonical-events.ts'

/**
 * Claude Code permission plumbing: the SDK `canUseTool` handler and the
 * prompt/decision round-trip behind it. Kept out of the session manager so the
 * turn-lifecycle code reads without ~200 lines of prompt mechanics inline.
 */

export const CLAUDE_CODE_PERMISSION_DECISIONS: AgentPermissionDecisionOption[] = [
  { id: 'allow_once', label: 'Allow once' },
  { id: 'allow_always', label: 'Always allow' },
  { id: 'deny', label: 'Deny' },
]

/**
 * A pending permission blocks the CLI's ENTIRE session (every subagent and the
 * main turn), so a subagent's prompt fails closed after this deadline instead
 * of freezing the conversation on a card the user may never notice.
 */
export const SUBAGENT_PERMISSION_TIMEOUT_MS = 2 * 60 * 1000

/** The slice of the attached turn a permission prompt needs. */
export interface ClaudeCodePermissionTurn {
  requestId: string
  runId: string
  modelId: string
  sink: RuntimeAgentTurnSink
  autoApprove: boolean
}

export interface ClaudeCodeCanUseToolDeps {
  /** Sol browser MCP tools are always allowed (they carry their own gating). */
  browserToolNames: ReadonlySet<string>
  /** Read at call time so prompts always track the currently attached turn. */
  getTurn: () => ClaudeCodePermissionTurn | null
  /** Null until the owning session finishes construction. */
  getNormalizer: () => ClaudeCodeCanonicalEventNormalizer | null
  /** Names the asking background agent on subagent prompt cards. */
  getTaskDescription: (agentId: string) => string | undefined
  subagentPermissionTimeoutMs?: number
}

export type ClaudeCodeCanUseToolResult =
  | { behavior: 'allow'; updatedInput: Record<string, unknown> }
  | { behavior: 'deny'; message: string }

export interface ClaudeCodeCanUseToolOptions {
  title?: string
  toolUseID: string
  agentID?: string
  signal?: AbortSignal
}

function emitCanonicalEvents(
  sink: RuntimeAgentTurnSink,
  events: RuntimeAgentCanonicalEventInput[],
  modelId: string,
): void {
  if (events.length === 0) return
  sink.emitCanonicalEvents?.(events, modelId)
}

function permissionSummary(toolName: string, input: Record<string, unknown>, title?: string): string {
  if (title?.trim()) return title.trim()
  if (toolName === 'Bash') {
    const command = typeof input.command === 'string' && input.command.trim() ? input.command.trim() : 'command'
    return `Run ${command}`
  }
  if (toolName === 'Edit' || toolName === 'Write' || toolName === 'NotebookEdit') {
    const path = typeof input.file_path === 'string' ? input.file_path : undefined
    return path ? `Edit ${path}` : 'Edit files'
  }
  return `Allow ${toolName}`
}

async function requestSolPermission(args: {
  toolName: string
  input: Record<string, unknown>
  title?: string
  turn: ClaudeCodePermissionTurn
  normalizer: ClaudeCodeCanonicalEventNormalizer
  /** The SDK's real `tool_use.id` for this call, so the permission prompt, the
   * approval resolution, and the tool lifecycle all key off one item. */
  toolUseId: string
  /** Precomputed card text (subagent prompts carry attribution). */
  summary?: string
}): Promise<PermissionDecisionResult> {
  // The permissionId only correlates the user's reply via awaitPermissionDecision;
  // the item key (toolId) must be the real tool_use.id so the prompt resolves in
  // place instead of spawning a separate "Running" row. (Subagent tool_uses have
  // no row — for those this same event CREATES the pending card row.)
  const permissionId = `claude-${randomUUID()}`
  const summary = args.summary ?? permissionSummary(args.toolName, args.input, args.title)
  const request: AgentPermissionRequest = {
    permissionId,
    requestId: args.turn.requestId,
    provider: 'claude-code',
    summary,
    details: {
      command: typeof args.input.command === 'string' ? args.input.command : undefined,
      files: typeof args.input.file_path === 'string' ? [args.input.file_path] : undefined,
    },
    decisions: CLAUDE_CODE_PERMISSION_DECISIONS,
  }
  emitCanonicalEvents(args.turn.sink, [args.normalizer.permissionRequested({
    toolName: args.toolName,
    input: args.input,
    request,
    toolId: args.toolUseId,
  })], args.turn.modelId)

  return await awaitPermissionDecision({
    requestId: args.turn.requestId,
    permissionId,
    decisions: CLAUDE_CODE_PERMISSION_DECISIONS,
  })
}

/** Deny message for the SDK; carries the user's typed guidance when present. */
function deniedMessage(guidance?: string): string {
  return guidance
    ? `The user denied this action and said: ${guidance}`
    : 'The user denied this action.'
}

/** Build the SDK `canUseTool` handler for one session. */
export function createClaudeCodeCanUseTool(deps: ClaudeCodeCanUseToolDeps) {
  return async (
    toolName: string,
    input: Record<string, unknown>,
    options: ClaudeCodeCanUseToolOptions,
  ): Promise<ClaudeCodeCanUseToolResult> => {
    const debugStarted = process.env.SOL_CLAUDE_CODE_DEBUG ? Date.now() : 0
    if (debugStarted) console.warn(`[claude-code:canUseTool] enter ${toolName} (${options.toolUseID})`)
    try {
      const turn = deps.getTurn()
      const normalizer = deps.getNormalizer()
      if (deps.browserToolNames.has(toolName) || turn?.autoApprove) {
        return { behavior: 'allow', updatedInput: input }
      }
      if (!turn || !normalizer) {
        // A background task asked for permission after its turn ended; there is
        // no live prompt surface, so deny rather than hang the task.
        return { behavior: 'deny', message: 'The user is not available to approve this background action.' }
      }
      if (typeof options.agentID === 'string' && options.agentID) {
        return await promptForSubagent(deps, turn, normalizer, toolName, input, options)
      }
      // The CLI aborts pending permission requests (task stopped, turn
      // interrupted); resolve deny instead of leaving the await stranded.
      const aborted = new Promise<PermissionDecisionResult>((resolve) => {
        options.signal?.addEventListener('abort', () => resolve({ decision: 'deny' }), { once: true })
      })
      const result = await Promise.race([
        requestSolPermission({
          toolName,
          input,
          title: options.title,
          turn,
          normalizer,
          toolUseId: options.toolUseID,
        }),
        aborted,
      ])
      if (result.decision === 'deny') {
        return { behavior: 'deny', message: deniedMessage(result.guidance) }
      }
      return { behavior: 'allow', updatedInput: input }
    } finally {
      if (debugStarted) {
        console.warn(`[claude-code:canUseTool] exit ${toolName} after ${Date.now() - debugStarted}ms`)
      }
    }
  }
}

/**
 * Subagent prompts surface like main-agent prompts — same card, keyed to the
 * subagent's tool_use id (which CREATES the row, since subagent traffic renders
 * no rows of its own) and attributed to the asking agent. Unlike foreground
 * prompts this one is deadline-bound and fails closed: a pending permission
 * parks the CLI's entire session, and later subagent traffic never resolves the
 * card, so both the timeout and the resolution row are Sol's responsibility.
 */
async function promptForSubagent(
  deps: ClaudeCodeCanUseToolDeps,
  turn: ClaudeCodePermissionTurn,
  normalizer: ClaudeCodeCanonicalEventNormalizer,
  toolName: string,
  input: Record<string, unknown>,
  options: ClaudeCodeCanUseToolOptions,
): Promise<ClaudeCodeCanUseToolResult> {
  const description = deps.getTaskDescription(options.agentID ?? '') ?? 'background task'
  const summary = `Background agent “${description}”: ${permissionSummary(toolName, input, options.title)}`
  let timeoutTimer: NodeJS.Timeout | undefined
  // Deliberately not unref'd: this timer is the only thing guaranteed to
  // resolve an unanswered prompt, and it is cleared on decision.
  const timedOut = new Promise<'timeout'>((resolve) => {
    timeoutTimer = setTimeout(
      () => resolve('timeout'),
      deps.subagentPermissionTimeoutMs ?? SUBAGENT_PERMISSION_TIMEOUT_MS,
    )
  })
  const aborted = new Promise<PermissionDecisionResult>((resolve) => {
    options.signal?.addEventListener('abort', () => resolve({ decision: 'deny' }), { once: true })
  })
  let outcome: PermissionDecisionResult | 'timeout'
  try {
    outcome = await Promise.race([
      requestSolPermission({
        toolName,
        input,
        title: options.title,
        turn,
        normalizer,
        toolUseId: options.toolUseID,
        summary,
      }),
      timedOut,
      aborted,
    ])
  } finally {
    if (timeoutTimer) clearTimeout(timeoutTimer)
  }
  // The prompting turn may have ended while the card sat unanswered; the
  // resolution row goes to whichever turn is attached now.
  const resolutionTurn = deps.getTurn()
  if (resolutionTurn) {
    emitCanonicalEvents(resolutionTurn.sink, [normalizer.subagentPermissionResolved({
      toolName,
      toolId: options.toolUseID,
      summary,
      outcome: outcome === 'timeout' ? 'timeout' : outcome.decision === 'deny' ? 'deny' : 'allow',
    })], resolutionTurn.modelId)
  }
  if (outcome === 'timeout') {
    return { behavior: 'deny', message: 'The user did not answer the permission prompt in time; the action was denied.' }
  }
  if (outcome.decision === 'deny') {
    return { behavior: 'deny', message: deniedMessage(outcome.guidance) }
  }
  return { behavior: 'allow', updatedInput: input }
}
