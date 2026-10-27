import * as React from 'react'
import { CornerDownLeft } from 'lucide-react'
import { OpenAI } from '@inspector/ui'

type ApprovalResult = void | { ok: true } | { ok: false; error: string }
type ApprovalAction = () => ApprovalResult | Promise<ApprovalResult>

/** Shared permission surface for native harnesses and legacy MCP hosts. */
export function PermissionApprovalPrompt({
  contextLabel, summary, arguments: toolArguments, reason, provider,
  onAllow, onDeny, remember, icon, argumentsLabel = 'Tool details', denyGuidanceLabel,
}: {
  contextLabel: string
  summary: string
  arguments?: Record<string, unknown>
  reason?: string
  provider?: string
  onAllow?: ApprovalAction
  onDeny?: (guidance?: string) => ReturnType<ApprovalAction>
  remember?: { label: string; description?: string; onAllow: ApprovalAction }
  icon?: React.ReactNode
  argumentsLabel?: string
  denyGuidanceLabel?: string
}) {
  const [pending, setPending] = React.useState(false)
  const [guidanceVisible, setGuidanceVisible] = React.useState(false)
  const [guidance, setGuidance] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const submitting = React.useRef(false)
  const submit = async (action: ApprovalAction | undefined) => {
    if (!action || submitting.current) return
    submitting.current = true
    setPending(true)
    setError(null)
    try {
      const response = await action()
      if (response?.ok === false) throw new Error(response.error)
      // Stay disabled until the host resolves this request, avoiding duplicate runs.
    } catch (cause) {
      submitting.current = false
      setPending(false)
      setError(cause instanceof Error ? cause.message : 'Failed to send your response. Please try again.')
    }
  }
  const deny = onDeny ? () => onDeny(guidance.trim() || undefined) : undefined
  return (
    <div
      className="pointer-events-auto my-2 min-w-0 overflow-hidden rounded-[20px] border border-black/10 bg-neutral-100 p-4 pt-5 text-sm font-normal text-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:border-white/[0.12] dark:bg-[#2d2d2d] dark:text-[#dedede]"
      data-permission-approval-card=""
      data-provider={provider}
      aria-busy={pending || undefined}
      role="group"
      aria-label={`Tool approval: ${summary}`}
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        // Shortcuts belong to this prompt. Enter in the composer or on a
        // focused decision button retains that control's normal behavior.
        const action = event.key === 'Escape' ? deny
          : event.key === 'Enter' && event.target === event.currentTarget ? onAllow : undefined
        if (!action) return
        event.preventDefault()
        event.stopPropagation()
        void submit(action)
      }}
    >
      <div className="mb-2 flex min-w-0 items-center gap-2 text-xs leading-4 text-neutral-500 dark:text-[#a3a3a3]" title={reason}>
        <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center rounded-full border border-current">{icon ?? <OpenAI className="size-3" />}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{contextLabel}</span>
      </div>
      <p className="leading-5 [overflow-wrap:anywhere]">{summary}</p>
      {toolArguments && Object.keys(toolArguments).length > 0 ? (
        <dl className="mt-3 max-h-64 space-y-3 overflow-auto" aria-label={argumentsLabel}>
          {Object.entries(toolArguments).map(([name, value]) => (
            <div key={name} className="grid grid-cols-[minmax(0,116px)_minmax(0,1fr)] items-start gap-4">
              <dt className="leading-5 text-neutral-500 dark:text-[#a3a3a3] [overflow-wrap:anywhere]">{name}</dt>
              <dd className="min-w-0 whitespace-pre-wrap leading-5 [overflow-wrap:anywhere]">
                {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {denyGuidanceLabel && guidanceVisible ? (
        <textarea
          aria-label={denyGuidanceLabel}
          placeholder={`${denyGuidanceLabel} (optional)`}
          value={guidance}
          onChange={(event) => setGuidance(event.target.value)}
          disabled={pending}
          rows={2}
          autoFocus
          className="mt-3 w-full resize-y rounded-lg border border-black/10 bg-transparent p-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-current disabled:opacity-50 dark:border-white/10"
        />
      ) : null}
      {error ? <p role="alert" className="pt-3 text-sm text-red-600 dark:text-red-400">{error}</p> : null}
      <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
        {denyGuidanceLabel && !guidanceVisible ? (
          <button type="button" disabled={pending || !onDeny} onClick={() => setGuidanceVisible(true)} className="mr-auto text-xs text-neutral-500 hover:text-neutral-800 focus-visible:outline focus-visible:outline-2 disabled:opacity-50 dark:text-[#a3a3a3] dark:hover:text-white">
            Add note
          </button>
        ) : null}
        {remember ? (
          <button type="button" disabled={pending} title={remember.description} onClick={() => { void submit(remember.onAllow) }} className="inline-flex min-h-7 items-center rounded-full border border-black/10 px-2 text-[13px] transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.025] dark:hover:bg-white/10">
            {remember.label}
          </button>
        ) : null}
        <button type="button" aria-label="Deny" aria-keyshortcuts="Escape" disabled={pending || !onDeny} onClick={() => { void submit(deny) }} className="inline-flex h-7 items-center gap-1 rounded-full border border-black/10 px-2 text-[13px] transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.025] dark:hover:bg-white/10">
          Deny <kbd aria-hidden="true" className="rounded-md bg-black/[0.08] px-1.5 font-sans text-xs leading-4 dark:bg-white/[0.1]">Esc</kbd>
        </button>
        <button type="button" aria-label={pending ? 'Sending…' : 'Allow once'} aria-keyshortcuts="Enter" disabled={pending || !onAllow} onClick={() => { void submit(onAllow) }} className="inline-flex h-7 items-center gap-1 rounded-full bg-neutral-900 px-2 text-[13px] text-white transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-neutral-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#dedede] dark:text-[#303030] dark:hover:bg-white">
          {pending ? 'Sending…' : 'Allow once'}
          <kbd aria-hidden="true" className="flex h-4 items-center rounded-md bg-white/15 px-1.5 dark:bg-black/[0.08]"><CornerDownLeft className="size-3" /></kbd>
        </button>
      </div>
    </div>
  )
}
