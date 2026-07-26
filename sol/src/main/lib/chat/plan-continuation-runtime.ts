import type {
  BrowserShellChatMode,
  BrowserShellChatTurnStartRequest,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import { isCodexBridgeRuntimeModel } from '@shared/codex/codex-bridge-runtime'
import { isClaudeCodeRuntimeModel } from '@shared/claude-code/claude-code-runtime'

export interface PendingPlanContinuationRuntime {
  provider: BrowserShellRuntimeProvider
  chatMode: BrowserShellChatMode
}

export interface ConsumedPlanContinuationRuntime {
  request: BrowserShellChatTurnStartRequest
  continuation?: PendingPlanContinuationRuntime
}

/** Prefer the catalog-minted model identity over independently persisted provider state. */
export function harnessProviderForRuntimeModel(
  model?: string | null,
): BrowserShellRuntimeProvider | undefined {
  if (isClaudeCodeRuntimeModel(model)) return 'claude-code'
  if (isCodexBridgeRuntimeModel(model)) return 'codex-bridge'
  return undefined
}

/**
 * Apply a harness-authored plan continuation to the next turn without trusting
 * the renderer to win a runtime-selection race before its generated send.
 */
export function requestWithPlanContinuationRuntime(
  request: BrowserShellChatTurnStartRequest,
  continuation: PendingPlanContinuationRuntime,
): BrowserShellChatTurnStartRequest {
  const model = request.context.runtime.model?.trim() || request.request.model?.trim()
  const requestProvider = harnessProviderForRuntimeModel(model) ?? request.context.runtime.provider
  if (requestProvider !== continuation.provider) return request
  if (request.context.runtime.chatMode === continuation.chatMode) return request
  return {
    ...request,
    context: {
      ...request.context,
      runtime: {
        ...request.context.runtime,
        chatMode: continuation.chatMode,
      },
    },
  }
}

/** Conversation-scoped, one-shot handoff from a resolved plan to its next turn. */
export class PlanContinuationRuntimeGate {
  private readonly pendingByConversation = new Map<string, PendingPlanContinuationRuntime>()

  record(conversationId: string, continuation: PendingPlanContinuationRuntime): void {
    this.pendingByConversation.set(conversationId, continuation)
  }

  consume(request: BrowserShellChatTurnStartRequest): ConsumedPlanContinuationRuntime {
    const continuation = this.pendingByConversation.get(request.conversationId)
    if (!continuation) return { request }
    // Consume on the next turn even if the user switched harnesses so a stale
    // plan decision can never affect some later return to the original agent.
    this.pendingByConversation.delete(request.conversationId)
    return {
      request: requestWithPlanContinuationRuntime(request, continuation),
      continuation,
    }
  }
}
