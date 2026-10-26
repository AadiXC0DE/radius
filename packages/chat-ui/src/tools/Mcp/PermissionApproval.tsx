import * as React from 'react'
import type { AgentPermissionDecisionId, ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'
import { McpToolPresentation } from './Presentation'

/** The existing Run/Skip view, backed by the same replies as other approvals. */
export function McpPermissionApprovalCard({ item }: { item: ToolItem }) {
  const { onPermissionReply } = useToolHostContext()
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const submitting = React.useRef(false)
  const request = item.permissionRequest
  const mcp = request?.details?.mcp
  if (!request || !mcp) return null

  const offered = new Set(request.decisions.map((decision) => decision.id))
  const submit = async (decision: AgentPermissionDecisionId) => {
    if (!onPermissionReply || submitting.current || !offered.has(decision)) return
    submitting.current = true
    setPending(true)
    setError(null)
    try {
      const response = await onPermissionReply({
        permissionId: request.permissionId, requestId: request.requestId, decision,
      })
      if (response?.ok === false) throw new Error(response.error)
      // The canonical permission resolution removes this card after the host
      // acknowledges delivery. Stay disabled until then to avoid duplicate runs.
    } catch (cause) {
      submitting.current = false
      setPending(false)
      setError(cause instanceof Error ? cause.message : 'Failed to send your response. Please try again.')
    }
  }
  const remember = request.decisions.find((decision) => decision.id === 'allow_always')
  return <McpToolPresentation
    status="pending"
    displayName={mcp.serverName}
    approvalMode="ask_first"
    approvalDetails={{ summary: request.summary, description: request.details?.reason, arguments: mcp.arguments }}
    approvalPending={pending}
    approvalError={error}
    onApprove={onPermissionReply && offered.has('allow_once') ? () => { void submit('allow_once') } : undefined}
    onSkip={onPermissionReply && offered.has('deny') ? () => { void submit('deny') } : undefined}
    rememberApproval={onPermissionReply && remember ? { label: remember.label, onApprove: () => { void submit('allow_always') } } : undefined}
  />
}
