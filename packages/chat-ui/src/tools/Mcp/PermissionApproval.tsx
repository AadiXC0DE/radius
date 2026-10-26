import * as React from 'react'
import { ChevronDown, Plug } from 'lucide-react'
import type { AgentPermissionDecisionId, ToolItem } from '@inspector/chat-core'
import {
  composerPromptTitleClassName,
  composerPromptPrimaryButtonClassName,
  composerPromptSecondaryButtonClassName,
  composerPromptSurfaceClassName,
} from '../../components/composerPromptStyles'
import { ComposerPromptHeader } from '../../components/ComposerPromptHeader'
import { useToolHostContext } from '../ToolHostContext'

/** Native MCP confirmation in the same composer-anchored surface as other approvals. */
export function McpPermissionApprovalCard({ item }: { item: ToolItem }) {
  const { onPermissionReply } = useToolHostContext()
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = React.useState(false)
  const detailsId = React.useId()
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
      className={composerPromptSurfaceClassName}
      data-permission-approval-card=""
      data-provider={request.provider}
      aria-busy={pending || undefined}
      role="group"
      aria-label={`Tool approval: ${request.summary}`}
    >
      <ComposerPromptHeader
        icon={<Plug aria-hidden="true" className="size-4" />}
        label="Tool approval"
        dismissLabel="Skip tool request"
        onDismiss={() => { void submit('deny') }}
        disabled={disabled || !offered.has('deny')}
      />
      <div className="px-2 pb-3 pt-2">
        <div className={composerPromptTitleClassName}>{request.summary}</div>
        {reason && reason !== request.summary ? (
          <p className="mt-1 text-xs leading-4 text-neutral-500 dark:text-neutral-400 [overflow-wrap:anywhere]">{reason}</p>
        ) : null}
      </div>
      <div id={detailsId} hidden={!detailsOpen} className="mx-2 mb-2 space-y-2 text-xs text-neutral-500 dark:text-neutral-400">
        <div className="break-words">Server: <span className="font-mono">{mcp.serverName}</span></div>
        {mcp.arguments && Object.keys(mcp.arguments).length > 0 ? (
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-black/[0.025] p-2 font-mono text-xs dark:bg-white/[0.035]" aria-label="MCP tool arguments">
            {JSON.stringify(mcp.arguments, null, 2)}
          </pre>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
        <button
          type="button"
          className="inline-flex h-7 items-center gap-1 rounded-full text-sm text-neutral-500 transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-neutral-400 dark:hover:text-neutral-200"
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          onClick={() => setDetailsOpen(!detailsOpen)}
        >
          Details <ChevronDown aria-hidden="true" className={`size-3 ${detailsOpen ? 'rotate-180' : ''}`} />
        </button>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {remember ? (
            <button type="button" disabled={disabled} onClick={() => { void submit('allow_always') }} className={composerPromptSecondaryButtonClassName}>
              {remember.label}
            </button>
          ) : null}
          <button type="button" disabled={disabled || !offered.has('deny')} onClick={() => { void submit('deny') }} className={composerPromptSecondaryButtonClassName}>
            Skip
          </button>
          <button type="button" disabled={disabled || !offered.has('allow_once')} onClick={() => { void submit('allow_once') }} className={composerPromptPrimaryButtonClassName}>
            {pending ? 'Sending…' : 'Run'}
          </button>
        </div>
      </div>
      {error ? <p role="alert" className="px-2 pt-2 text-sm text-red-600 dark:text-red-400">{error}</p> : null}
    </div>
  )
}
