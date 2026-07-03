import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'

import type {
  AgentPermissionDecisionOption,
  AgentPermissionRequest,
} from '@inspector/chat-core'
import type {
  ChatAttachment,
  ChatMessagePart,
  MentionContextDescriptor,
} from '@inspector/contracts'
import type {
  BrowserShellChatEndPayload,
  BrowserShellChatStartRequest,
} from '@shared/chat/contracts'
import type {
  SolAgentHostBrowserHarnessContext,
  SolAgentHostBrowserHarnessControlLease,
  SolAgentHostImage,
} from '@shared/agent-runtime/agent-host-contracts'
import type { PermissionMode, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { claudeCodeSdkModelFromRuntimeModel } from '@shared/claude-code/claude-code-runtime'
import { normalizeChatAttachmentForProvider } from '@main/lib/chat/image-normalization.ts'
import {
  awaitPermissionDecision,
  cancelPermissionsForRequest,
  type PermissionDecisionId,
} from '@main/lib/agent-runtime/permission-router'
import type {
  RuntimeAgentCanonicalEventInput,
  RuntimeAgentTurnSink,
} from '@main/lib/agent-runtime/extensions/types.ts'
import { ClaudeCodeCanonicalEventNormalizer } from './claude-code-canonical-events.ts'
import { createClaudeCodeRuntimeConfiguration } from './runtime-extension.ts'
import { getClaudeCodeSessionStore } from './session-map.ts'
import {
  ClaudeCodeSdkClient,
  type ClaudeCodeUserInputImage,
} from './sdk-client.ts'
import {
  CLAUDE_CODE_BROWSER_MCP_SERVER,
  createClaudeCodeBrowserMcpServer,
  createClaudeCodeBrowserToolDefinitions,
} from './dynamic-tools.ts'
import { resolveClaudeCodeNativeConfigForRequest } from './native-config.ts'

interface RunOptions {
  requestId: string
  chatId: string
  cwd: string
  request: BrowserShellChatStartRequest
  runId?: string
  sink: RuntimeAgentTurnSink
  browserHarnessControlLease?: SolAgentHostBrowserHarnessControlLease
}

interface ActiveClaudeCodeRun {
  requestId: string
  client: ClaudeCodeSdkClient
  autoApprove: boolean
  aborted: boolean
}

const CLAUDE_CODE_PERMISSION_DECISIONS: AgentPermissionDecisionOption[] = [
  { id: 'allow_once', label: 'Allow once' },
  { id: 'allow_always', label: 'Always allow' },
  { id: 'deny', label: 'Deny' },
]

const activeRuns = new Map<string, ActiveClaudeCodeRun>()

function emitCanonicalEvents(
  sink: RuntimeAgentTurnSink,
  events: RuntimeAgentCanonicalEventInput[],
  modelId: string,
): void {
  if (events.length === 0) return
  sink.emitCanonicalEvents?.(events, modelId)
}

type BrowserHarnessViewContext = NonNullable<SolAgentHostBrowserHarnessContext['browserViewContext']>

function normalizeBrowserViewContext(value: unknown): BrowserHarnessViewContext | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Partial<BrowserHarnessViewContext>
  if (typeof record.id !== 'string' || typeof record.slotId !== 'string') return undefined
  return {
    id: record.id,
    slotId: record.slotId,
    ...(typeof record.focusedBrowserTabId === 'number' || record.focusedBrowserTabId === null
      ? { focusedBrowserTabId: record.focusedBrowserTabId }
      : {}),
    ...(Array.isArray(record.visibleBrowserTabIds)
      ? { visibleBrowserTabIds: record.visibleBrowserTabIds.filter((id): id is number => typeof id === 'number') }
      : { visibleBrowserTabIds: [] }),
  }
}

function toBrowserHarnessContext(
  request: BrowserShellChatStartRequest,
  controlLease?: SolAgentHostBrowserHarnessControlLease,
): SolAgentHostBrowserHarnessContext {
  const chatRequest = request.request
  return {
    identity: request.context.identity,
    surfaceMode: chatRequest.surfaceMode ?? request.context.surfaceMode,
    currentBrowserTab: chatRequest.currentBrowserTab ?? request.context.currentBrowserTab,
    visibleBrowserTabs: chatRequest.visibleBrowserTabs?.length
      ? chatRequest.visibleBrowserTabs
      : request.context.visibleBrowserTabs,
    browserViewContext: normalizeBrowserViewContext(
      chatRequest.browserViewContext ?? request.context.browserViewContext,
    ),
    openBrowserTabs: chatRequest.openBrowserTabs?.length
      ? chatRequest.openBrowserTabs
      : request.context.openBrowserTabs,
    attachedPages: chatRequest.attachedPages?.length
      ? chatRequest.attachedPages
      : request.context.attachedPages,
    browserUrl: chatRequest.browserUrl ?? request.context.browserUrl,
    ...(controlLease ? { controlLease } : {}),
  }
}

function textFromParts(parts: unknown): string {
  if (!Array.isArray(parts)) return ''
  return parts
    .filter(
      (part): part is Extract<ChatMessagePart, { type: 'text'; text: string }> =>
        Boolean(part) &&
        typeof part === 'object' &&
        (part as { type?: unknown }).type === 'text' &&
        typeof (part as { text?: unknown }).text === 'string',
    )
    .map((part) => part.text)
    .join('\n')
}

function extractCurrentUserText(request: BrowserShellChatStartRequest): string {
  const messages = request.request.messages ?? []
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role !== 'user') continue
    const text = textFromParts(message.parts).trim()
    if (text) return text
  }
  return ''
}

function collectCurrentTurnAttachments(request: BrowserShellChatStartRequest): ChatAttachment[] {
  const requestWithAttachments = request.request as {
    attachments?: unknown
    imageAttachments?: unknown
  }
  const attachments = Array.isArray(requestWithAttachments.attachments)
    ? requestWithAttachments.attachments.filter((attachment): attachment is ChatAttachment =>
      Boolean(attachment) &&
      typeof attachment === 'object' &&
      typeof (attachment as ChatAttachment).originalName === 'string',
    )
    : []
  const imageAttachments = Array.isArray(requestWithAttachments.imageAttachments)
    ? requestWithAttachments.imageAttachments.filter((attachment): attachment is ChatAttachment =>
      Boolean(attachment) &&
      typeof attachment === 'object' &&
      typeof (attachment as ChatAttachment).originalName === 'string',
    )
    : []

  const seen = new Set<string>()
  const result: ChatAttachment[] = []
  for (const attachment of [...attachments, ...imageAttachments]) {
    const key = attachment.id
      ?? attachment.materializedPath
      ?? attachment.absolutePath
      ?? `${attachment.originalName}:${attachment.size ?? ''}:${attachment.createdAt ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(attachment)
  }
  return result
}

function attachmentPath(attachment: ChatAttachment): string | null {
  const candidate = attachment.materializedPath ?? attachment.absolutePath
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null
}

function mentionPathsFromContexts(
  mentionContexts: readonly MentionContextDescriptor[] | undefined,
): string[] {
  const paths: string[] = []
  for (const mention of mentionContexts ?? []) {
    const path = typeof mention.path === 'string' && mention.path.trim() ? mention.path.trim() : null
    if (path) paths.push(path)
  }
  return paths
}

function imageFromDataUrl(dataUrl: string): ClaudeCodeUserInputImage | null {
  const match = /^data:([^;]+);base64,(.*)$/i.exec(dataUrl)
  if (!match) return null
  return { mimeType: match[1] ?? 'image/png', data: match[2] ?? '' }
}

interface ClaudeCodeTurnInput {
  text: string
  images: ClaudeCodeUserInputImage[]
}

/**
 * Build the initial Claude Code turn: current user text plus image blocks, with
 * file mentions and non-image attachments appended as reference paths the model
 * can open with its Read tool.
 */
async function buildClaudeCodeTurnInput(
  request: BrowserShellChatStartRequest,
): Promise<ClaudeCodeTurnInput> {
  const images: ClaudeCodeUserInputImage[] = []
  const referencePaths = new Set<string>(mentionPathsFromContexts(request.request.mentionContexts))

  for (const attachment of collectCurrentTurnAttachments(request)) {
    const normalized = await normalizeChatAttachmentForProvider(attachment)
    if (normalized?.image) {
      const image = imageFromDataUrl(normalized.image.dataUrl)
      if (image) images.push(image)
      continue
    }
    const path = attachmentPath(attachment)
    if (path) referencePaths.add(path)
  }

  const parts = [extractCurrentUserText(request)]
  if (referencePaths.size > 0) {
    parts.push('', 'Referenced files:')
    for (const path of referencePaths) parts.push(`- ${path} (${basename(path)})`)
  }

  return { text: parts.join('\n').trim(), images }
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
  requestId: string
  runId: string
  modelId: string
  sink: RuntimeAgentTurnSink
  normalizer: ClaudeCodeCanonicalEventNormalizer
  /** The SDK's real `tool_use.id` for this call, so the permission prompt, the
   * approval resolution, and the tool lifecycle all key off one item. */
  toolUseId: string
}): Promise<PermissionDecisionId> {
  // The permissionId only correlates the user's reply via awaitPermissionDecision;
  // the item key (toolId) must be the real tool_use.id so the prompt resolves in
  // place instead of spawning a separate "Running" row.
  const permissionId = `claude-${randomUUID()}`
  const summary = permissionSummary(args.toolName, args.input, args.title)
  const request: AgentPermissionRequest = {
    permissionId,
    requestId: args.requestId,
    provider: 'claude-code',
    summary,
    details: {
      command: typeof args.input.command === 'string' ? args.input.command : undefined,
      files: typeof args.input.file_path === 'string' ? [args.input.file_path] : undefined,
    },
    decisions: CLAUDE_CODE_PERMISSION_DECISIONS,
  }
  emitCanonicalEvents(args.sink, [args.normalizer.permissionRequested({
    toolName: args.toolName,
    input: args.input,
    request,
    toolId: args.toolUseId,
  })], args.modelId)

  const result = await awaitPermissionDecision({
    requestId: args.requestId,
    permissionId,
    decisions: CLAUDE_CODE_PERMISSION_DECISIONS,
  })
  return result.decision
}

function claudeSessionIdFromMessage(message: SDKMessage): string | undefined {
  const sessionId = (message as { session_id?: unknown }).session_id
  return typeof sessionId === 'string' && sessionId.trim() ? sessionId : undefined
}

export async function runClaudeCodeChat(opts: RunOptions): Promise<void> {
  const { requestId, cwd, request, sink } = opts
  const runId = opts.runId ?? `claude-run-${randomUUID()}`
  const normalizer = new ClaudeCodeCanonicalEventNormalizer(runId, true)

  const nativeConfig = await resolveClaudeCodeNativeConfigForRequest(request, { cwd })
  if (!nativeConfig.connected) {
    const message = 'Claude Code is not connected. Run claude login or add an Anthropic API key in Settings > Agents.'
    sink.authFallback(message)
    sink.end({ ok: false, reason: 'error', message })
    return
  }

  const modelId = claudeCodeSdkModelFromRuntimeModel(request.context.runtime.model) ?? 'claude-opus-4-8'
  const planMode = request.context.runtime.chatMode === 'plan'
  const runtimePermissionMode = request.context.runtime.permissionMode
  const autoApprove = runtimePermissionMode === 'auto-approve' || runtimePermissionMode === 'bypass'

  const browserHarness = toBrowserHarnessContext(request, opts.browserHarnessControlLease)
  const toolDefinitions = createClaudeCodeBrowserToolDefinitions(browserHarness)
  const browserMcpServer = await createClaudeCodeBrowserMcpServer({ definitions: toolDefinitions, planMode })
  const browserToolNames = new Set(
    toolDefinitions.map((definition) => `mcp__${CLAUDE_CODE_BROWSER_MCP_SERVER}__${definition.name}`),
  )

  const configuration = createClaudeCodeRuntimeConfiguration({ request, cwd })
  const sessionStore = getClaudeCodeSessionStore()
  const existingSessionId = sessionStore.getClaudeSessionId(request.conversationId)

  const canUseTool = async (
    toolName: string,
    input: Record<string, unknown>,
    options: { title?: string; toolUseID: string },
  ): Promise<{ behavior: 'allow'; updatedInput: Record<string, unknown> } | { behavior: 'deny'; message: string }> => {
    if (browserToolNames.has(toolName) || autoApprove) {
      return { behavior: 'allow', updatedInput: input }
    }
    // toolUseID is the SDK's real tool_use.id — the same id content_block_start and
    // the aggregate assistant use for tool.started/completed. Keying the permission
    // to it lets the approved prompt transition in place (dispelPermissionRequest).
    const decision = await requestSolPermission({
      toolName,
      input,
      title: options.title,
      requestId,
      runId,
      modelId,
      sink,
      normalizer,
      toolUseId: options.toolUseID,
    })
    if (decision === 'deny') {
      return { behavior: 'deny', message: 'The user denied this action.' }
    }
    return { behavior: 'allow', updatedInput: input }
  }

  // Plan wins over bypass: a plan-mode turn must not execute anything.
  const permissionMode: PermissionMode = planMode
    ? 'plan'
    : runtimePermissionMode === 'bypass'
      ? 'bypassPermissions'
      : 'default'
  const client = new ClaudeCodeSdkClient({
    cwd,
    env: nativeConfig.env,
    sdkOptions: {
      ...configuration.options,
      model: modelId,
      permissionMode,
      // Emit fine-grained stream_event messages so assistant text and reasoning
      // render token-by-token instead of one completed block at a time.
      includePartialMessages: true,
      mcpServers: { [CLAUDE_CODE_BROWSER_MCP_SERVER]: browserMcpServer },
      canUseTool: canUseTool as never,
      ...(existingSessionId ? { resume: existingSessionId } : {}),
    },
  })

  const active: ActiveClaudeCodeRun = { requestId, client, autoApprove, aborted: false }
  activeRuns.set(requestId, active)

  let turnFinished = false
  const finish = (payload: BrowserShellChatEndPayload): void => {
    if (turnFinished) return
    turnFinished = true
    sink.end(payload)
  }

  try {
    const input = await buildClaudeCodeTurnInput(request)
    if (!input.text && input.images.length === 0) {
      finish({ ok: false, reason: 'error', message: 'Cannot start an empty Claude Code turn.' })
      return
    }

    const messages = client.start()
    client.sendUserMessage(input.text, input.images)

    for await (const message of messages) {
      const sessionId = claudeSessionIdFromMessage(message)
      if (sessionId) sessionStore.setClaudeSessionId(request.conversationId, sessionId)

      emitCanonicalEvents(sink, normalizer.normalize(message), modelId)

      if (message.type === 'result') {
        const isError = (message as { is_error?: boolean }).is_error === true
        finish({
          ok: !isError,
          ...(isError ? { reason: active.aborted ? 'aborted' : 'error' } : {}),
        })
        break
      }
    }
    if (!turnFinished) {
      finish({ ok: !active.aborted, ...(active.aborted ? { reason: 'aborted' } : {}) })
    }
  } catch (error) {
    if (!active.aborted) {
      const message = error instanceof Error ? error.message : String(error)
      if (/ENOENT|not found/i.test(message)) {
        sink.authFallback('Bundled Claude Code CLI binary was not found. Reinstall or repair Sol.')
      }
      emitCanonicalEvents(sink, [normalizer.turnErrorFromMessage(message)], modelId)
    }
    finish({
      ok: false,
      reason: active.aborted ? 'aborted' : 'error',
      message: active.aborted ? undefined : error instanceof Error ? error.message : String(error),
    })
  } finally {
    activeRuns.delete(requestId)
    client.close()
  }
}

export function abortClaudeCodeRun(requestId: string): void {
  const active = activeRuns.get(requestId)
  if (!active) return
  active.aborted = true
  cancelPermissionsForRequest(requestId)
  void active.client.interrupt().finally(() => {
    active.client.close()
  })
}

export function steerClaudeCodeRun(
  requestId: string,
  message: string,
  images?: SolAgentHostImage[],
): void {
  const active = activeRuns.get(requestId)
  if (!active) return
  const inputImages: ClaudeCodeUserInputImage[] = (images ?? [])
    .filter((image): image is SolAgentHostImage => Boolean(image?.data && image.mimeType))
    .map((image) => ({ mimeType: image.mimeType, data: image.data }))
  active.client.sendUserMessage(message, inputImages)
}
