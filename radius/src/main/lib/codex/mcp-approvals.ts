import { randomUUID } from 'node:crypto'
import type { AgentPermissionRequest } from '@inspector/chat-core'
import type { RuntimeAgentCanonicalEventInput } from '@main/lib/agent-runtime/extensions/types.ts'
import { awaitPermissionDecision, resolvePermissionReply } from '@main/lib/agent-runtime/permission-router.ts'
import type { CodexCanonicalEventNormalizer } from './codex-canonical-events.ts'

export const CODEX_MCP_ELICITATION_METHOD = 'mcpServer/elicitation/request'

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

interface McpApprovalResponse {
  action: 'accept' | 'decline' | 'cancel'
  _meta?: { persist: 'session' | 'always' }
}

/** MCP confirmations are separate RPC requests, not item/commandExecution approvals. */
export async function handleCodexMcpApprovalRequest(args: {
  params: Record<string, unknown>
  requestId: string
  normalizer: CodexCanonicalEventNormalizer
  emit: (event: RuntimeAgentCanonicalEventInput) => void
  isCancelled: () => boolean
}): Promise<McpApprovalResponse> {
  if (args.isCancelled()) return { action: 'cancel' }
  const { params } = args
  const meta = record(params._meta)
  const schema = record(params.requestedSchema)
  const properties = record(schema?.properties)
  const serverName = typeof params.serverName === 'string' ? params.serverName.trim() : ''
  const message = typeof params.message === 'string' ? params.message.trim() : ''
  // Only a confirmation can use Allow once/Deny. Never accept a form whose required
  // inputs we have not collected, or pretend that an OAuth URL was authorized.
  const isConfirmation = (params.mode === 'form' || params.mode === 'openai/form' || params.mode === 'openaiForm')
    && meta?.codex_approval_kind === 'mcp_tool_call'
    && schema?.type === 'object'
    && properties !== undefined && Object.keys(properties).length === 0
    && (schema.required === undefined || (Array.isArray(schema.required) && schema.required.length === 0))
  if (!serverName || !message || !isConfirmation) {
    args.emit(args.normalizer.systemNotice(
      `The ${serverName || 'MCP'} server requested an authentication or input form that Radius cannot display yet. The request was cancelled.`,
      { method: CODEX_MCP_ELICITATION_METHOD, mode: params.mode, serverName },
    ))
    return { action: 'cancel' }
  }

  // The RPC carries no tool-call id. Give each prompt its own identity instead
  // of guessing between concurrent calls to the same server/tool.
  const permissionId = `codex-mcp-${randomUUID()}`
  // Codex uses a string for one offered scope and an array for multiple scopes.
  const persistence = Array.isArray(meta.persist) ? meta.persist : [meta.persist]
  const remember = persistence.includes('session') ? 'session' : persistence.includes('always') ? 'always' : undefined
  const request: AgentPermissionRequest = {
    permissionId,
    requestId: args.requestId,
    provider: 'codex',
    summary: message,
    defaultToNo: true,
    details: {
      reason: typeof meta.tool_description === 'string' ? meta.tool_description : undefined,
      mcp: { serverName, arguments: record(meta.tool_params) },
    },
    decisions: [
      { id: 'allow_once', label: 'Allow once' },
      ...(remember ? [{ id: 'allow_always' as const, label: remember === 'session' ? 'Allow for this session' : 'Always allow this tool' }] : []),
      { id: 'deny', label: 'Deny' },
    ],
  }
  // Install the waiter first: the renderer can reply synchronously on delivery.
  const pending = awaitPermissionDecision({ requestId: args.requestId, permissionId, decisions: request.decisions })
  try {
    args.emit(args.normalizer.permissionRequested({
      method: CODEX_MCP_ELICITATION_METHOD, params, request, toolId: permissionId,
    }))
  } catch (error) {
    resolvePermissionReply({ requestId: args.requestId, permissionId, decision: 'deny' })
    throw error
  }
  const result = await pending
  if (args.isCancelled() || result.timedOut) return { action: 'cancel' }
  if (result.decision === 'deny') return { action: 'decline' }
  return result.decision === 'allow_always' && remember
    ? { action: 'accept', _meta: { persist: remember } }
    : { action: 'accept' }
}
