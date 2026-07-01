import {
  type AgentPermissionRequest,
  type ToolKind,
  type ToolMetadata,
} from '@inspector/chat-core'
import type { RuntimeAgentCanonicalEventInput } from '@main/lib/agent-runtime/extensions/types.ts'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

const CLAUDE_CODE_EVENT_SOURCE = 'claude-code' as const
/** Prefix the in-process Sol browser MCP server prepends to every tool name. */
const BROWSER_MCP_PREFIX = 'mcp__sol_browser__'

type ClaudeContentBlock =
  | { type: 'text'; text?: string }
  | { type: 'thinking'; thinking?: string }
  | { type: 'tool_use'; id?: string; name?: string; input?: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id?: string; content?: unknown; is_error?: boolean }
  | { type: string; [key: string]: unknown }

interface ClaudeAssistantLikeMessage {
  type: string
  uuid?: string
  message?: {
    id?: string
    content?: ClaudeContentBlock[]
    usage?: unknown
  }
  is_error?: boolean
  result?: string
  session_id?: string
}

type ClaudeRaw = Record<string, unknown> & {
  __adapter: typeof CLAUDE_CODE_EVENT_SOURCE
  inspector_run_id: string
}

/** A Claude Agent SDK `stream_event` wrapping a raw Anthropic streaming event. */
interface ClaudeStreamEventMessage {
  type: 'stream_event'
  event?: {
    type: string
    index?: number
    message?: { id?: string }
    content_block?: { type?: string; id?: string; name?: string; input?: Record<string, unknown> }
    delta?: { type?: string; text?: string; thinking?: string; partial_json?: string }
  }
}

/**
 * Map a Claude Code tool name to a Sol tool kind. Mirrors the mapping the
 * `ClaudeCodeAdapter` uses so the canonical events render with the same icons.
 */
const CLAUDE_CODE_TOOL_NAME_TO_KIND: Record<string, ToolKind> = {
  Read: 'read',
  Write: 'write',
  Edit: 'edit',
  Glob: 'ls',
  Grep: 'grep',
  Bash: 'terminal',
  BashOutput: 'terminal',
  KillBash: 'terminal',
  NotebookEdit: 'edit',
  WebFetch: 'browser',
  WebSearch: 'search',
  TodoWrite: 'todos',
  Task: 'terminal',
  Skill: 'read',
  ListMcpResources: 'ls',
  ReadMcpResource: 'read',
}

const CLAUDE_CODE_TOOL_LABELS: Record<string, string> = {
  Read: 'Reading',
  Write: 'Writing',
  Edit: 'Editing',
  Glob: 'Listing files',
  Grep: 'Searching',
  Bash: 'Running command',
  BashOutput: 'Getting output',
  KillBash: 'Killing process',
  NotebookEdit: 'Editing notebook',
  WebFetch: 'Fetching page',
  WebSearch: 'Searching web',
  TodoWrite: 'Updating tasks',
  Task: 'Running subtask',
  Skill: 'Reading skill',
  ListMcpResources: 'Listing resources',
  ReadMcpResource: 'Reading resource',
}

const TOOL_KIND_LABELS: Record<ToolKind, string> = {
  grep: 'Searching',
  read: 'Reading',
  edit: 'Editing',
  write: 'Writing',
  ls: 'Listing',
  terminal: 'Running command',
  browser: 'Fetching',
  search: 'Searching',
  todos: 'Planning',
  unknown: 'Running tool',
}

const EXPLORE_LIKE_KINDS = new Set<ToolKind>(['read', 'ls', 'grep', 'search', 'browser'])

/** Strip the Sol browser MCP prefix so a tool reads as `browser_click`, not the raw MCP id. */
function displayToolName(toolName: string): string {
  return toolName.startsWith(BROWSER_MCP_PREFIX) ? toolName.slice(BROWSER_MCP_PREFIX.length) : toolName
}

function isBrowserTool(toolName: string): boolean {
  if (toolName.startsWith(BROWSER_MCP_PREFIX)) return true
  const lower = toolName.toLowerCase()
  return lower.startsWith('browser_') || lower.includes('browser')
}

function claudeToolKind(toolName: string): ToolKind {
  if (isBrowserTool(toolName)) return 'browser'
  return CLAUDE_CODE_TOOL_NAME_TO_KIND[toolName] ?? 'unknown'
}

function claudeToolLabel(toolName: string, kind: ToolKind, completed: boolean): string {
  const base = CLAUDE_CODE_TOOL_LABELS[toolName] ?? TOOL_KIND_LABELS[kind] ?? displayToolName(toolName) ?? 'Running tool'
  if (!completed) return base
  // Present-progressive → simple past for a completed step, mirroring codex labels.
  return base
    .replace(/^Reading\b/, 'Read')
    .replace(/^Writing\b/, 'Wrote')
    .replace(/^Editing\b/, 'Edited')
    .replace(/^Listing files\b/, 'Listed files')
    .replace(/^Listing\b/, 'Listed')
    .replace(/^Searching web\b/, 'Searched web')
    .replace(/^Searching\b/, 'Searched')
    .replace(/^Running command\b/, 'Ran command')
    .replace(/^Fetching page\b/, 'Fetched page')
    .replace(/^Fetching\b/, 'Fetched')
    .replace(/^Updating tasks\b/, 'Updated tasks')
}

function claudeToolMetadata(toolName: string): ToolMetadata {
  const kind = claudeToolKind(toolName)
  if (isBrowserTool(toolName)) {
    return {
      kind: 'browser',
      protocol: 'web',
      isExploreLike: true,
      browser: { action: displayToolName(toolName) },
    }
  }
  return {
    kind,
    protocol: toolName === 'Bash' || toolName === 'BashOutput' || toolName === 'KillBash' ? 'bash' : 'native',
    isExploreLike: EXPLORE_LIKE_KINDS.has(kind),
  }
}

/**
 * Parse the buffered `input_json_delta.partial_json` fragments accumulated over a
 * streamed `tool_use` block into the tool's arg object. Returns undefined if the
 * buffer is empty or not yet valid JSON (the aggregate assistant message will
 * gap-fill the args in that case).
 */
function parseStreamedToolArgs(json: string | undefined): Record<string, unknown> | undefined {
  if (!json || !json.trim()) return undefined
  try {
    const parsed = JSON.parse(json)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/**
 * True if `incoming` args carry any key whose value differs from what's already
 * stored — i.e. this source revealed something new. Used to suppress redundant
 * same-id `tool.started` updates when a later source repeats already-known args
 * (the aggregate `assistant` and `content_block_stop` both carry the full input).
 */
function argsRevealNew(
  existing: Record<string, unknown> | undefined,
  incoming: Record<string, unknown>,
): boolean {
  return Object.keys(incoming).some(
    (key) => !existing || JSON.stringify(existing[key]) !== JSON.stringify(incoming[key]),
  )
}

/** Flatten a Claude tool_result `content` (string | block[]) into display text. */
function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') return block
        if (block && typeof block === 'object' && (block as { type?: unknown }).type === 'text') {
          return typeof (block as { text?: unknown }).text === 'string' ? (block as { text: string }).text : ''
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

/** Count display lines in a file body, ignoring a single trailing newline. */
function countLines(text: string): number {
  if (!text) return 0
  const normalized = text.endsWith('\n') ? text.slice(0, -1) : text
  return normalized.length === 0 ? 0 : normalized.split('\n').length
}

/**
 * Build the renderer-shaped `result.success` file metadata the interleaved file
 * card needs (`+N -M` counts and the diff disclosure) from the captured tool args
 * — Claude's tool_result text alone lacks path/diff/content. Field names mirror
 * what Codex emits and `SharedInterleavedExploreView` reads (path, newFile,
 * before/afterFullFileContent, linesAdded/linesRemoved). Edit's before/after are
 * the replaced span (best available without re-reading the file), so `+N -M`
 * reflects the edited region.
 */
function fileResultMetadata(toolName: string, args: Record<string, unknown>): Record<string, unknown> | undefined {
  const path =
    typeof args.file_path === 'string'
      ? args.file_path
      : typeof args.notebook_path === 'string'
        ? args.notebook_path
        : undefined
  if (toolName === 'Write') {
    const after = typeof args.content === 'string' ? args.content : ''
    return {
      ...(path ? { path } : {}),
      newFile: true,
      beforeFullFileContent: '',
      afterFullFileContent: after,
      content: after,
      linesAdded: countLines(after),
      linesRemoved: 0,
    }
  }
  if (toolName === 'Edit') {
    const before = typeof args.old_string === 'string' ? args.old_string : ''
    const after = typeof args.new_string === 'string' ? args.new_string : ''
    return {
      ...(path ? { path } : {}),
      beforeFullFileContent: before,
      afterFullFileContent: after,
      linesAdded: countLines(after),
      linesRemoved: countLines(before),
    }
  }
  if (toolName === 'NotebookEdit') {
    const after = typeof args.new_source === 'string' ? args.new_source : ''
    return {
      ...(path ? { path } : {}),
      afterFullFileContent: after,
      linesAdded: countLines(after),
      linesRemoved: 0,
    }
  }
  return undefined
}

function parseToolResultPayload(content: unknown, isError: boolean): { success?: unknown; error?: unknown } {
  const text = toolResultText(content)
  let parsed: unknown = text
  try {
    parsed = JSON.parse(text)
  } catch {
    // Non-JSON tool output stays a plain string.
  }
  if (isError) {
    return { error: { message: text, raw: parsed } }
  }
  return { success: typeof parsed === 'string' ? { text: parsed } : parsed }
}

function toolEvent(args: {
  kind: RuntimeAgentCanonicalEventInput['kind']
  status?: RuntimeAgentCanonicalEventInput['status']
  toolId: string
  toolName: string
  label: string
  args?: Record<string, unknown>
  result?: unknown
  text?: string
  tool: ToolMetadata
  raw: unknown
}): RuntimeAgentCanonicalEventInput {
  return {
    kind: args.kind,
    status: args.status,
    parentId: args.toolId,
    source: CLAUDE_CODE_EVENT_SOURCE,
    payload: {
      toolId: args.toolId,
      toolName: args.toolName,
      label: args.label,
      ...(args.args ? { args: args.args } : {}),
      ...(args.result !== undefined ? { result: args.result } : {}),
      ...(args.text !== undefined ? { text: args.text } : {}),
      tool: args.tool,
      kind: args.tool.kind,
      protocol: args.tool.protocol,
    },
    raw: args.raw,
  }
}

/**
 * Normalizes Claude Agent SDK messages into canonical Sol agent events so the
 * Claude Code harness renders through the same "Pi agent" UI pipeline as Codex.
 * Mirrors {@link CodexCanonicalEventNormalizer}.
 */
export class ClaudeCodeCanonicalEventNormalizer {
  private readonly toolInfoByCallId = new Map<string, { name: string; args: Record<string, unknown> }>()
  private reasoningOpen = false
  /** Streaming (`stream_event`) state: the id of the message currently streaming. */
  private streamMessageId: string | undefined
  /** Block kind per content-block index, learned from `content_block_start`. */
  private readonly streamBlockKindByIndex = new Map<number, string>()
  /** Streaming tool-call state: content-block index → tool_use id. */
  private readonly streamToolIdByIndex = new Map<number, string>()
  /** Buffered `input_json_delta` fragments per tool_use id, parsed on block stop. */
  private readonly streamToolArgsJson = new Map<string, string>()
  /** Tool ids whose `tool.started` already streamed, so the aggregate dedupes. */
  private readonly streamStartedToolIds = new Set<string>()

  /**
   * @param streamText when true the SDK is emitting `stream_event` partial
   *   messages, so assistant text/reasoning stream as deltas and the completed
   *   `assistant` message is used only to finalize (not re-emit) that text.
   */
  constructor(private readonly runId: string, private readonly streamText = false) {}

  normalize(message: SDKMessage): RuntimeAgentCanonicalEventInput[] {
    return this.routeMessage(message)
  }

  private routeMessage(message: SDKMessage): RuntimeAgentCanonicalEventInput[] {
    const evt = message as ClaudeAssistantLikeMessage
    const raw: ClaudeRaw = {
      ...(message as Record<string, unknown>),
      __adapter: CLAUDE_CODE_EVENT_SOURCE,
      inspector_run_id: this.runId,
    }
    switch (evt.type) {
      case 'stream_event':
        return this.normalizeStreamEvent(message as unknown as ClaudeStreamEventMessage, raw)
      case 'assistant':
        return this.normalizeAssistant(evt, raw)
      case 'user':
        return this.normalizeUser(evt, raw)
      case 'result':
        return this.normalizeResult(evt, raw)
      case 'system':
        // Init/session messages are UI noise; session handling stays in the runner.
        return []
      default:
        return []
    }
  }

  /**
   * Map a Claude Agent SDK `stream_event` (a raw Anthropic streaming event) into
   * incremental canonical deltas: `text_delta` → `message.delta`, `thinking_delta`
   * → `reasoning.delta`. The completed `assistant` message still finalizes the
   * text via `message.completed` (same itemId), which replaces the accumulated
   * deltas rather than appending — so nothing double-renders.
   */
  private normalizeStreamEvent(
    message: ClaudeStreamEventMessage,
    raw: ClaudeRaw,
  ): RuntimeAgentCanonicalEventInput[] {
    const event = message.event
    if (!event || typeof event !== 'object') return []

    switch (event.type) {
      case 'message_start': {
        const id = event.message?.id
        this.streamMessageId = typeof id === 'string' && id.trim() ? id : undefined
        // A new assistant message begins; per-message stream tool state resets.
        // (The prior message's aggregate `assistant` was already processed.)
        this.streamBlockKindByIndex.clear()
        this.streamToolIdByIndex.clear()
        this.streamToolArgsJson.clear()
        this.streamStartedToolIds.clear()
        return []
      }
      case 'content_block_start': {
        const block = event.content_block
        const blockType = block?.type ?? 'text'
        if (typeof event.index === 'number') {
          this.streamBlockKindByIndex.set(event.index, blockType)
        }
        // A tool_use block opens the tool card immediately (before args stream in),
        // keyed by the tool_use id so the completed message reconciles onto it.
        if (this.streamText && blockType === 'tool_use' && typeof block?.id === 'string' && block.id.trim()) {
          const toolId = block.id
          const toolName = typeof block.name === 'string' ? block.name : 'tool'
          const initialArgs = (block.input && typeof block.input === 'object' ? block.input : {}) as Record<string, unknown>
          if (typeof event.index === 'number') this.streamToolIdByIndex.set(event.index, toolId)
          this.streamToolArgsJson.set(toolId, '')
          this.toolInfoByCallId.set(toolId, { name: toolName, args: initialArgs })
          // Defer tool.started until args (path/command) are known — emit now only
          // if the block already carries them — so no path-less placeholder flashes.
          if (Object.keys(initialArgs).length) {
            return this.emitToolStarted(toolName, toolId, initialArgs, raw)
          }
        }
        return []
      }
      case 'content_block_stop': {
        // Streaming of this tool's args is done: emit the first `tool.started`
        // (with full args) if the aggregate assistant hasn't already, else a
        // same-id update — via emitToolStarted's dedupe.
        const toolId = typeof event.index === 'number' ? this.streamToolIdByIndex.get(event.index) : undefined
        if (!toolId) return []
        const buffered = this.streamToolArgsJson.get(toolId)
        this.streamToolArgsJson.delete(toolId)
        if (typeof event.index === 'number') this.streamToolIdByIndex.delete(event.index)
        const toolName = this.toolInfoByCallId.get(toolId)?.name ?? 'tool'
        return this.emitToolStarted(toolName, toolId, parseStreamedToolArgs(buffered) ?? {}, raw)
      }
      case 'content_block_delta': {
        const delta = event.delta
        if (!delta) return []
        if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          // Tool args stream as JSON fragments; buffer them (they aren't display
          // output). Parsed and emitted as a same-id started update on block stop.
          const toolId = typeof event.index === 'number' ? this.streamToolIdByIndex.get(event.index) : undefined
          if (toolId) {
            this.streamToolArgsJson.set(toolId, (this.streamToolArgsJson.get(toolId) ?? '') + delta.partial_json)
          }
          return []
        }
        if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
          // Assistant text resumed → any active reasoning block is finished.
          this.reasoningOpen = false
          return [{
            kind: 'message.delta',
            source: CLAUDE_CODE_EVENT_SOURCE,
            parentId: this.streamMessageId,
            payload: { itemId: this.streamMessageId, text: delta.text, role: 'assistant' },
            raw,
          }]
        }
        if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
          const events: RuntimeAgentCanonicalEventInput[] = []
          if (!this.reasoningOpen) {
            this.reasoningOpen = true
            events.push({
              kind: 'reasoning.started',
              status: 'running',
              source: CLAUDE_CODE_EVENT_SOURCE,
              payload: { text: '' },
              raw,
            })
          }
          events.push({
            kind: 'reasoning.delta',
            source: CLAUDE_CODE_EVENT_SOURCE,
            payload: { text: delta.thinking },
            raw,
          })
          return events
        }
        return []
      }
      default:
        // message_delta / message_stop carry no display text.
        return []
    }
  }

  permissionRequested(args: {
    toolName: string
    input: Record<string, unknown>
    request: AgentPermissionRequest
    toolId: string
  }): RuntimeAgentCanonicalEventInput {
    return {
      kind: 'permission.requested',
      status: 'blocked',
      parentId: args.toolId,
      source: CLAUDE_CODE_EVENT_SOURCE,
      payload: {
        permissionId: args.request.permissionId,
        toolId: args.toolId,
        toolName: args.toolName,
        request: args.request,
        tool: claudeToolMetadata(args.toolName),
      },
      raw: {
        __adapter: CLAUDE_CODE_EVENT_SOURCE,
        toolName: args.toolName,
        input: args.input,
        inspector_run_id: this.runId,
      },
    }
  }

  systemNotice(message: string, raw: unknown): RuntimeAgentCanonicalEventInput {
    return {
      kind: 'system.notice',
      source: CLAUDE_CODE_EVENT_SOURCE,
      payload: { level: 'warning', message, display: 'notice' },
      raw,
    }
  }

  turnErrorFromMessage(message: string, raw: unknown = null): RuntimeAgentCanonicalEventInput {
    return {
      kind: 'turn.error',
      status: 'failed',
      source: CLAUDE_CODE_EVENT_SOURCE,
      payload: { message },
      raw: raw ?? {
        __adapter: CLAUDE_CODE_EVENT_SOURCE,
        inspector_run_id: this.runId,
        error: { message },
      },
    }
  }

  /**
   * Build a `tool.started` canonical event keyed by the Claude `tool_use.id`.
   * The canonical `toolName` is the display name (Sol browser MCP prefix stripped)
   * so the interleaved browser UI recognizes it; label/kind/metadata derive from
   * the raw name (they handle the prefix internally).
   */
  private buildToolStarted(
    toolName: string,
    toolId: string,
    args: Record<string, unknown>,
    raw: unknown,
  ): RuntimeAgentCanonicalEventInput {
    const kind = claudeToolKind(toolName)
    return toolEvent({
      kind: 'tool.started',
      status: 'running',
      toolId,
      toolName: displayToolName(toolName),
      label: claudeToolLabel(toolName, kind, false),
      ...(Object.keys(args).length ? { args } : {}),
      tool: claudeToolMetadata(toolName),
      raw,
    })
  }

  /**
   * Emit `tool.started` the first time args are known for this `tool_use.id`, or a
   * same-id update when a later source (aggregate assistant vs `content_block_stop`)
   * reveals new args. Deferring the first emit until args exist avoids flashing a
   * path-less "Editing file" placeholder before the permission prompt appears.
   */
  private emitToolStarted(
    toolName: string,
    toolId: string,
    args: Record<string, unknown>,
    raw: unknown,
  ): RuntimeAgentCanonicalEventInput[] {
    const existing = this.toolInfoByCallId.get(toolId)
    const merged = { ...(existing?.args ?? {}), ...args }
    this.toolInfoByCallId.set(toolId, { name: toolName, args: merged })
    if (!this.streamStartedToolIds.has(toolId)) {
      this.streamStartedToolIds.add(toolId)
      return [this.buildToolStarted(toolName, toolId, merged, raw)]
    }
    return argsRevealNew(existing?.args, args) ? [this.buildToolStarted(toolName, toolId, merged, raw)] : []
  }

  private normalizeAssistant(evt: ClaudeAssistantLikeMessage, raw: ClaudeRaw): RuntimeAgentCanonicalEventInput[] {
    const content = evt.message?.content
    if (!Array.isArray(content) || content.length === 0) return []
    // Must match the id used by the streamed message.delta events so the reducer
    // reconciles them into one item (the completed text then replaces the deltas).
    const itemId = evt.message?.id ?? this.streamMessageId ?? evt.uuid
    const events: RuntimeAgentCanonicalEventInput[] = []

    for (const block of content) {
      if (block.type === 'text') {
        const text = typeof block.text === 'string' ? block.text : ''
        if (!text || text.trim().toLowerCase() === 'none') continue
        events.push({
          kind: 'message.completed',
          source: CLAUDE_CODE_EVENT_SOURCE,
          parentId: itemId,
          payload: { itemId, text, role: 'assistant' },
          raw,
        })
      } else if (block.type === 'thinking') {
        // When partial streaming is on, thinking already arrived as
        // reasoning.delta stream events; re-emitting it here would double it.
        if (this.streamText) continue
        const text = typeof block.thinking === 'string' ? block.thinking : ''
        if (!text) continue
        if (!this.reasoningOpen) {
          this.reasoningOpen = true
          events.push({
            kind: 'reasoning.started',
            status: 'running',
            source: CLAUDE_CODE_EVENT_SOURCE,
            payload: { text: '' },
            raw,
          })
        }
        events.push({
          kind: 'reasoning.delta',
          source: CLAUDE_CODE_EVENT_SOURCE,
          payload: { text },
          raw,
        })
      } else if (block.type === 'tool_use') {
        const toolName = typeof block.name === 'string' ? block.name : 'tool'
        const toolId = typeof block.id === 'string' && block.id.trim() ? block.id : `claude-tool-${Date.now()}`
        const input = (block.input && typeof block.input === 'object' ? block.input : {}) as Record<string, unknown>
        // Emits the first tool.started if the stream path hasn't yet (e.g. the
        // aggregate arrived before content_block_stop), else a gap-fill update.
        events.push(...this.emitToolStarted(toolName, toolId, input, raw))
      }
    }
    return events
  }

  private normalizeUser(evt: ClaudeAssistantLikeMessage, raw: ClaudeRaw): RuntimeAgentCanonicalEventInput[] {
    const content = evt.message?.content
    if (!Array.isArray(content) || content.length === 0) return []
    const events: RuntimeAgentCanonicalEventInput[] = []

    for (const block of content) {
      if (block.type !== 'tool_result') continue
      const toolUseId = typeof block.tool_use_id === 'string' ? block.tool_use_id : ''
      const info = this.toolInfoByCallId.get(toolUseId)
      const toolName = info?.name ?? 'tool'
      const toolId = toolUseId || `claude-tool-${Date.now()}`
      this.toolInfoByCallId.delete(toolUseId)
      const isError = block.is_error === true
      const kind = claudeToolKind(toolName)
      // For file tools, enrich result.success with renderer-shaped metadata built
      // from the captured args so the completed card shows +N -M and a diff panel.
      const resultPayload = parseToolResultPayload(block.content, isError)
      const fileMeta = isError ? undefined : fileResultMetadata(toolName, info?.args ?? {})
      const result = fileMeta
        ? {
            ...resultPayload,
            success: {
              ...(resultPayload.success && typeof resultPayload.success === 'object'
                ? (resultPayload.success as Record<string, unknown>)
                : {}),
              ...fileMeta,
            },
          }
        : resultPayload
      events.push(toolEvent({
        kind: 'tool.completed',
        status: isError ? 'failed' : 'completed',
        toolId,
        toolName: displayToolName(toolName),
        label: claudeToolLabel(toolName, kind, true),
        ...(info?.args ? { args: info.args } : {}),
        result,
        tool: claudeToolMetadata(toolName),
        raw,
      }))
    }
    return events
  }

  private normalizeResult(evt: ClaudeAssistantLikeMessage, raw: ClaudeRaw): RuntimeAgentCanonicalEventInput[] {
    this.reasoningOpen = false
    // A successful result ends the turn; the runner owns turn completion. Only a
    // hard error needs to surface as a turn.error so the UI shows the message.
    if (evt.is_error && typeof evt.result === 'string' && evt.result.trim()) {
      return [this.turnErrorFromMessage(evt.result, raw)]
    }
    return []
  }
}
