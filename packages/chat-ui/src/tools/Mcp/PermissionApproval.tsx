import * as React from 'react'
import { CornerDownLeft } from 'lucide-react'
import { OpenAI } from '@inspector/ui'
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
  return (
    <div
      className="pointer-events-auto my-2 min-w-0 overflow-hidden rounded-[20px] border border-black/10 bg-neutral-100 p-4 pt-5 text-sm font-normal text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-white/[0.12] dark:bg-[#2d2d2d] dark:text-[#dedede]"
      data-permission-approval-card=""
      data-provider={request.provider}
      aria-busy={pending || undefined}
      role="group"
      aria-label={`Tool approval: ${request.summary}`}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        // Shortcuts belong to this prompt. Enter in the composer or on a
        // focused decision button retains that control's normal behavior.
        const decision = event.key === 'Escape' ? 'deny'
          : event.key === 'Enter' && event.target === event.currentTarget ? 'allow_once' : null
        if (!decision) return
        event.preventDefault()
        event.stopPropagation()
        void submit(decision)
      }}
    >
      <div className="mb-2 flex min-w-0 items-center gap-2 text-xs leading-4 text-neutral-500 dark:text-[#a3a3a3]" title={request.details?.reason}>
        <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center rounded-full border border-current"><OpenAI className="size-3" /></span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{mcp.serverName}</span>
      </div>
      <p className="leading-5 [overflow-wrap:anywhere]">{request.summary}</p>
      {mcp.arguments && Object.keys(mcp.arguments).length > 0 ? (
        <dl className="mt-3 max-h-64 space-y-3 overflow-auto" aria-label="MCP tool arguments">
          {Object.entries(mcp.arguments).map(([name, value]) => (
            <div key={name} className="grid grid-cols-[minmax(0,116px)_minmax(0,1fr)] items-start gap-4">
              <dt className="leading-5 text-neutral-500 dark:text-[#a3a3a3] [overflow-wrap:anywhere]">{name}</dt>
              <dd className="min-w-0 whitespace-pre-wrap leading-5 [overflow-wrap:anywhere]">
                {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {error ? <p role="alert" className="pt-3 text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
        {remember ? (
          <button type="button" disabled={disabled} onClick={() => { void submit('allow_always') }} className="inline-flex min-h-7 items-center rounded-full border border-black/10 px-2 text-[13px] transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.025] dark:hover:bg-white/10">
            {remember.label}
          </button>
        ) : null}
        <button type="button" aria-label="Deny" aria-keyshortcuts="Escape" disabled={disabled || !offered.has('deny')} onClick={() => { void submit('deny') }} className="inline-flex h-7 items-center gap-1 rounded-full border border-black/10 px-2 text-[13px] transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.025] dark:hover:bg-white/10">
          Deny <kbd aria-hidden="true" className="rounded-md bg-black/[0.08] px-1.5 font-sans text-xs leading-4 dark:bg-white/[0.1]">Esc</kbd>
        </button>
        <button type="button" aria-label={pending ? 'Sending…' : 'Allow once'} aria-keyshortcuts="Enter" disabled={disabled || !offered.has('allow_once')} onClick={() => { void submit('allow_once') }} className="inline-flex h-7 items-center gap-1 rounded-full bg-neutral-900 px-2 text-[13px] text-white transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#dedede] dark:text-[#303030] dark:hover:bg-white">
          {pending ? 'Sending…' : 'Allow once'}
          <kbd aria-hidden="true" className="flex h-4 items-center rounded-md bg-white/15 px-1.5 dark:bg-black/[0.08]"><CornerDownLeft className="size-3" /></kbd>
        </button>
      </div>
    </div>
  )
}
