import * as React from 'react'
import { resolveHarnessBrand, type AgentPermissionDecisionId, type ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from './ToolHostContext'
import { brandMarkFor } from './brandMarks'
import { PermissionApprovalPrompt } from './PermissionApprovalPrompt'

export interface PermissionApprovalCardProps {
  item: ToolItem
}

export function providerDisplayName(provider: string): string {
  if (provider === 'claude-code') return 'Claude'
  if (provider === 'opencode') return 'OpenCode'
  if (provider === 'codex') return 'Codex'
  if (provider === 'cursor') return 'Cursor'
  if (provider === 'pi') return 'Radius'
  return 'Agent'
}

function extractCodeSpans(text: string | undefined): string[] {
  if (!text) return []
  return Array.from(text.matchAll(/`([^`]+)`/g))
    .map((match) => match[1]?.trim())
    .filter((value): value is string => Boolean(value))
}

function looksLikePath(value: string): boolean {
  return value.startsWith('/') || value.startsWith('~/') || /^\w:[\\/]/.test(value)
}

function deriveCommandPreview(args: {
  command?: string
  summary: string
  reason?: string
}): string | undefined {
  if (args.command) return args.command

  const codeSpans = [
    ...extractCodeSpans(args.reason),
    ...extractCodeSpans(args.summary),
  ]
  const commandSpan = codeSpans.find((span) => span.includes(' ') || !looksLikePath(span))
  const pathSpan = codeSpans.find(looksLikePath)
  if (commandSpan && pathSpan && !commandSpan.includes(' ') && commandSpan !== pathSpan) {
    return `${commandSpan} ${pathSpan}`
  }
  return commandSpan ?? pathSpan
}

/** All native permission requests use one card; provider decisions keep their scope. */
export function PermissionApprovalCard({ item }: PermissionApprovalCardProps) {
  const { onPermissionReply, brandForProvider } = useToolHostContext()
  const request = item.permissionRequest
  if (!request) return null
  const details = request.details ?? {}
  const mcp = details.mcp
  const command = deriveCommandPreview({
    command: details.command,
    summary: details.files?.length ? '' : request.summary,
    reason: details.files?.length ? undefined : details.reason,
  })
  const trimmedReason = details.reason?.trim() || undefined
  const promoteReasonToHeader = Boolean(!mcp && trimmedReason && command)
  const headerSummary = promoteReasonToHeader ? trimmedReason! : request.summary
  const toolDetails = mcp ? mcp.arguments : {
    ...(command ? { command } : {}),
    ...(details.cwd ? { cwd: details.cwd } : {}),
    ...(details.files?.length ? { files: details.files.join('\n') } : {}),
    ...(!promoteReasonToHeader && trimmedReason ? { reason: trimmedReason } : {}),
  }
  const action = (decision: AgentPermissionDecisionId) =>
    onPermissionReply && request.decisions.some((option) => option.id === decision)
      ? (guidance?: string) => onPermissionReply({
          permissionId: request.permissionId, requestId: request.requestId, decision,
          ...(decision === 'deny' && request.provider === 'claude-code' && guidance ? { guidance } : {}),
        })
      : undefined
  const remember = request.decisions.find((decision) => decision.id === 'allow_always')
  const rememberAction = action('allow_always')
  const BrandMark = brandMarkFor(resolveHarnessBrand(request.provider, item.toolName, brandForProvider))
  return (
    <PermissionApprovalPrompt
      key={request.permissionId}
      contextLabel={mcp?.serverName ?? providerDisplayName(request.provider)}
      icon={mcp ? undefined : <BrandMark size={14} className="size-3.5" />}
      summary={headerSummary}
      arguments={toolDetails}
      argumentsLabel={mcp ? 'MCP tool arguments' : 'Permission details'}
      reason={trimmedReason}
      provider={request.provider}
      onAllow={action('allow_once')}
      onDeny={action('deny')}
      denyGuidanceLabel={!mcp && request.provider === 'claude-code' ? 'Tell Claude what to do differently' : undefined}
      remember={remember && rememberAction ? { label: remember.label, description: remember.description, onAllow: rememberAction } : undefined}
    />
  )
}
