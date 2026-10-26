import * as React from 'react'
import { Waypoints } from 'lucide-react'
import type { AgentPermissionDecisionId, ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

/** Native MCP confirmation in the same composer-anchored surface as other approvals. */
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
  const disabled = pending || !onPermissionReply
  const reason = request.details?.reason
  return (
    <div
      className="pointer-events-auto my-2 min-w-0 overflow-hidden rounded-[20px] border border-neutral-200 bg-white text-sm text-neutral-900 dark:border-white/[0.08] dark:bg-[#1f1f1f] dark:text-[#ececec]"
      data-permission-approval-card=""
      data-provider={request.provider}
      aria-busy={pending || undefined}
      role="group"
      aria-label={`Tool approval: ${request.summary}`}
    >
      <div className="p-4 pb-5">
        <div className="mb-4 flex min-w-0 items-center gap-2 text-neutral-500 dark:text-[#aaa]">
          <Waypoints aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{mcp.serverName}</span>
        </div>
        <p className="font-semibold leading-[1.25] [overflow-wrap:anywhere]">
          {request.summary}{reason && reason !== request.summary ? ` ${reason}` : ''}
        </p>
        {mcp.arguments && Object.keys(mcp.arguments).length > 0 ? (
          <dl className="mt-4 max-h-64 space-y-3 overflow-auto" aria-label="MCP tool arguments">
            {Object.entries(mcp.arguments).map(([name, value]) => (
              <div key={name} className="grid grid-cols-[minmax(0,18%)_minmax(0,1fr)] items-start gap-4">
                <dt className="text-neutral-500 dark:text-[#aaa] [overflow-wrap:anywhere]">
                  {name.replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase())}
                </dt>
                <dd className="min-w-0 whitespace-pre-wrap leading-5 [overflow-wrap:anywhere]">
                  {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      {error ? <p role="alert" className="px-4 pb-3 text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-neutral-200/60 p-3 dark:border-white/[0.04]">
        {remember ? (
          <button type="button" disabled={disabled} onClick={() => { void submit('allow_always') }} className="min-h-8 rounded-[10px] border border-neutral-200 px-3 text-sm transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:hover:bg-white/5">
            {remember.label}
          </button>
        ) : null}
        <button type="button" disabled={disabled || !offered.has('deny')} onClick={() => { void submit('deny') }} className="h-8 rounded-[10px] border border-neutral-200 px-4 text-sm transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:hover:bg-white/5">
          Cancel
        </button>
        <button type="button" disabled={disabled || !offered.has('allow_once')} onClick={() => { void submit('allow_once') }} className="h-8 rounded-[10px] bg-neutral-900 px-4 text-sm font-medium text-white transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#e3e3e3] dark:text-[#171717] dark:hover:bg-white">
          {pending ? 'Sending…' : 'Approve'}
        </button>
      </div>
    </div>
  )
}
