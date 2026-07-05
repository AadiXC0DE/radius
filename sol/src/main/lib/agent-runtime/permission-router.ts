// Pi permission router.
//
// The Pi harness emits a synthetic pending `tool_call` with a
// `permissionRequest` block when it gates a tool. The renderer replies
// via a single IPC channel (`CHAT_PERMISSION_REPLY_CHANNEL`); this module
// owns the waiter map keyed by `permissionId`.
//
// We key on `permissionId` rather than `(requestId, permissionId)`
// because Pi generates globally unique ids. If that changes, thread the
// requestId into the key.

import type {
  AgentPermissionDecisionId,
  AgentPermissionDecisionOption,
} from '@inspector/chat-core'

import type {
  BrowserShellPermissionDecision,
  BrowserShellPermissionReplyPayload,
} from '@shared/chat/contracts'

export type PermissionDecisionId = AgentPermissionDecisionId

export interface PermissionDecisionResult {
  decision: PermissionDecisionId
  guidance?: string
  /**
   * Question-card answers (question text → answer), present only on
   * non-deny decisions for `kind: 'question'` prompts.
   */
  answers?: Record<string, string>
}

export interface RegisteredPermission {
  /** chat-start request id; lets us resolve only on matching replies. */
  requestId: string
  permissionId: string
  /**
   * Decisions advertised to the renderer. The router accepts only
   * these ids when routing replies, defaulting unknown ids to `'deny'`
   * so a stale renderer can't crash a runner.
   */
  decisions: AgentPermissionDecisionOption[]
  /**
   * Resolves with the user's decision when the renderer replies, or
   * with `'deny'` if the run is torn down before the reply lands.
   */
  resolve: (result: PermissionDecisionResult) => void
}

const waiters = new Map<string, RegisteredPermission>()

/**
 * Register a deferred for a permission prompt. Returns a
 * `Promise<PermissionDecisionResult>` that resolves once the renderer
 * replies (or the runner aborts via `cancelPermissionsForRequest`).
 */
export function awaitPermissionDecision(args: {
  requestId: string
  permissionId: string
  decisions: AgentPermissionDecisionOption[]
}): Promise<PermissionDecisionResult> {
  return new Promise((resolve) => {
    waiters.set(args.permissionId, {
      requestId: args.requestId,
      permissionId: args.permissionId,
      decisions: args.decisions,
      resolve,
    })
  })
}

/**
 * Apply an inbound IPC reply from the renderer. Looks up the waiter
 * by `permissionId` and resolves it with a decision the runner's
 * advertised set actually contained. Replies for unknown permission
 * ids are dropped (they're either stale or arrived after a teardown).
 */
export function resolvePermissionReply(payload: BrowserShellPermissionReplyPayload): void {
  const waiter = waiters.get(payload.permissionId)
  if (!waiter) return
  if (waiter.requestId !== payload.requestId) return
  waiters.delete(payload.permissionId)
  const decision = normalizeDecision(payload.decision, waiter.decisions)
  waiter.resolve({
    decision,
    guidance: decision === 'deny' ? payload.guidance?.trim() || undefined : undefined,
    answers: decision === 'deny' ? undefined : payload.answers,
  })
}

/**
 * Resolve every pending permission for a turn with `'deny'`. Called by
 * each runner's abort path so a hung tool doesn't keep its turn alive
 * after the user clicks Stop.
 */
export function cancelPermissionsForRequest(requestId: string): void {
  for (const [permissionId, waiter] of waiters) {
    if (waiter.requestId !== requestId) continue
    waiters.delete(permissionId)
    waiter.resolve({ decision: 'deny' })
  }
}

function normalizeDecision(
  decision: BrowserShellPermissionDecision,
  decisions: AgentPermissionDecisionOption[],
): PermissionDecisionId {
  // The decision shape is identical between the IPC payload and
  // AgentPermissionDecisionId today; normalize through the offered
  // set so an injected unknown id collapses to `'deny'` (safe default).
  const offered = new Set<PermissionDecisionId>(decisions.map((d) => d.id))
  return offered.has(decision) ? decision : 'deny'
}
