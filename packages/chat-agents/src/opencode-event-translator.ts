export interface OpenCodeRawEvent {
  type: string
  properties?: Record<string, unknown>
}

export interface SyntheticOpenCodeEvent {
  type: 'system' | 'assistant' | 'user' | 'result' | 'tool_call' | 'tool_result' | 'stream_event'
  subtype?: string
  inspector_run_id?: string
  timestamp_ms?: number
  cwd?: string
  model?: string
  delta?: string
  text?: string
  tool_name?: string
  tool_call_id?: string
  tool_args?: Record<string, unknown>
  tool_result?: unknown
  is_error?: boolean
  message?: {
    id?: string
    model?: string
    role?: 'assistant' | 'user'
    content?: Array<Record<string, unknown>>
  }
  duration_ms?: number
  result?: string
  [key: string]: unknown
}

type ToolEmitState = 'started' | 'completed'

interface ToolPart {
  callID?: string
  tool?: string | { name?: string; args?: Record<string, unknown> }
  toolName?: string
  name?: string
  toolInvocationId?: string
  id?: string
  args?: Record<string, unknown>
  input?: Record<string, unknown>
  result?: unknown
  output?: unknown
  isError?: boolean
  state?: {
    status?: string
    input?: Record<string, unknown>
    output?: string
    error?: string
    title?: string
    raw?: string
    attachments?: Array<{ type?: string; mime?: string; url?: string }>
  }
}

interface FilePart {
  type?: string
  id?: string
  path?: string
  file?: string
  operation?: string
  content?: string
  beforeContent?: string
  afterContent?: string
  state?: { status?: string; path?: string; operation?: string; beforeContent?: string; afterContent?: string }
  isError?: boolean
}

interface ToolEmitBookkeeping {
  state: Map<string, ToolEmitState>
  names: Map<string, string>
  paths: Map<string, string>
  streamingContent: Map<string, string>
}

export interface OpenCodeEventTranslator {
  translateMainStreamEvent(raw: OpenCodeRawEvent): SyntheticOpenCodeEvent[]
  translateChildSessionEvent(raw: OpenCodeRawEvent, parentTaskCallId: string): SyntheticOpenCodeEvent[]
  resetTool(callId: string): void
}

export interface OpenCodeEventTranslatorOptions {
  runId: string
  getNow?: () => number
  normalizeTool?: (toolName: string, input: Record<string, unknown>, rawPath?: string) => {
    toolName: string
    toolArgs: Record<string, unknown>
  }
}

export function createOpenCodeEventTranslator({
  runId,
  getNow = () => Date.now(),
  normalizeTool = defaultNormalizeTool,
}: OpenCodeEventTranslatorOptions): OpenCodeEventTranslator {
  const toolBookkeeping: ToolEmitBookkeeping = {
    state: new Map(),
    names: new Map(),
    paths: new Map(),
    streamingContent: new Map(),
  }
  const textDeltaSeenRef = { current: false }
  const emittedChildToolParts = new Set<string>()

  return {
    translateMainStreamEvent(raw) {
      return translateMainStreamEvent(raw, {
        runId,
        getNow,
        normalizeTool,
        toolBookkeeping,
        textDeltaSeenRef,
      })
    },
    translateChildSessionEvent(raw, parentTaskCallId) {
      return translateChildSessionEvent(raw, {
        runId,
        getNow,
        parentTaskCallId,
        emittedChildToolParts,
      })
    },
    resetTool(callId) {
      toolBookkeeping.state.delete(callId)
      toolBookkeeping.names.delete(callId)
      toolBookkeeping.paths.delete(callId)
      toolBookkeeping.streamingContent.delete(callId)
    },
  }
}

function extractDelta(d: unknown): string {
  if (Array.isArray(d)) return d.join('')
  if (typeof d === 'string') return d
  if (d && typeof d === 'object' && typeof (d as { text?: unknown }).text === 'string') {
    return (d as { text: string }).text
  }
  return ''
}

function extractStreamingContent(stateRaw: string): string {
  const match = stateRaw.match(/"(?:content|new_string)"\s*:\s*"((?:\\.|[^"\\])*)/)
  if (!match) return ''
  return match[1]
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
}

function extractPathFromInput(input: Record<string, unknown>, rawPath = ''): string {
  if (rawPath) return rawPath
  const candidates = ['path', 'filePath', 'file_path', 'target_file']
  for (const key of candidates) {
    const v = input[key]
    if (typeof v === 'string' && v) return v
  }
  return ''
}

function extractPathFromRaw(raw?: string): string {
  if (!raw) return ''
  const match = raw.match(/"(?:path|filePath|file_path|target_file)"\s*:\s*"([^"]+)"/)
  return match?.[1] ?? ''
}

function isStreamableEditTool(toolName: string): boolean {
  const lower = toolName.toLowerCase()
  return lower === 'write' || lower === 'edit' || lower === 'patch' ||
    lower === 'str_replace' || lower === 'str_replace_editor' || lower === 'apply_diff'
}

function getToolName(part: ToolPart): string {
  if (typeof part.tool === 'string') return part.tool
  return part.tool?.name || part.toolName || part.name || ''
}

function getToolInput(part: ToolPart): Record<string, unknown> {
  const toolArgs = typeof part.tool === 'object' ? part.tool.args : undefined
  return part.state?.input || toolArgs || part.args || part.input || {}
}

import { inferAndNormalizeTool } from './opencode-tool-normalization'

function defaultNormalizeTool(toolName: string, input: Record<string, unknown>, rawPath?: string) {
  // Promote MCP gateway names like "<gateway>_<server>__<tool>" -> "mcp__<server>__<tool>"
  // before delegating to the shared inference + normalization.
  let normalizedName = toolName
  if (normalizedName.includes('_') && normalizedName.includes('__')) {
    const gatewayMatch = normalizedName.match(/^([^_]+(?:_[^_]+)?)_([^_]+)__(.+)$/)
    if (gatewayMatch) {
      const [, , server, mcpToolName] = gatewayMatch
      normalizedName = `mcp__${server}__${mcpToolName}`
    }
  }
  return inferAndNormalizeTool(normalizedName, input, rawPath ?? '')
}

function buildToolEvents(
  raw: OpenCodeRawEvent,
  ctx: {
    runId: string
    getNow: () => number
    normalizeTool: NonNullable<OpenCodeEventTranslatorOptions['normalizeTool']>
    toolBookkeeping: ToolEmitBookkeeping
  },
): SyntheticOpenCodeEvent[] {
  const props = raw.properties ?? {}
  const part = (props as { part?: ToolPart }).part
  if (!part) return []
  const callId = String(part.callID ?? part.toolInvocationId ?? part.id ?? '')
  const rawToolName = getToolName(part)
  const status = part.state?.status
  const rawInput = getToolInput(part)
  const rawPath = extractPathFromRaw(part.state?.raw)
  const { toolName, toolArgs } = ctx.normalizeTool(rawToolName, rawInput, rawPath)
  const now = ctx.getNow()
  if (!callId || !toolName) return []

  const events: SyntheticOpenCodeEvent[] = []
  const bk = ctx.toolBookkeeping
  const prev = bk.state.get(callId)

  if (prev === 'completed') return []

  if (status === 'pending' || status === 'running') {
    const prevName = bk.names.get(callId)
    const prevPath = bk.paths.get(callId) ?? ''
    const nextPath = extractPathFromInput(toolArgs, rawPath)
    const needsNameUpdate = prevName !== toolName
    const needsPathUpdate = Boolean(nextPath) && nextPath !== prevPath
    const isFirstEmit = !bk.state.has(callId)
    const hasAnyContext = Boolean(nextPath || toolArgs.command || toolName !== 'Tool')
    const shouldEmit = hasAnyContext || status === 'running'
    if ((isFirstEmit || needsNameUpdate || needsPathUpdate) && shouldEmit) {
      bk.state.set(callId, 'started')
      bk.names.set(callId, toolName)
      if (nextPath) bk.paths.set(callId, nextPath)
      events.push({
        type: 'tool_call',
        inspector_run_id: ctx.runId,
        timestamp_ms: now,
        tool_name: toolName,
        tool_call_id: callId,
        tool_args: toolArgs,
      })
    }

    if (isStreamableEditTool(toolName) && typeof part.state?.raw === 'string' && part.state.raw.length > 0) {
      const accumulated = extractStreamingContent(part.state.raw)
      const previousContent = bk.streamingContent.get(callId) ?? ''
      if (accumulated.length > previousContent.length) {
        const delta = accumulated.slice(previousContent.length)
        bk.streamingContent.set(callId, accumulated)
        events.push({
          type: 'tool_call',
          subtype: 'streaming',
          inspector_run_id: ctx.runId,
          timestamp_ms: now,
          tool_name: toolName,
          tool_call_id: callId,
          tool_args: toolArgs,
          delta,
          text: accumulated,
        })
      }
    }

    return events
  }

  if (status === 'completed' || status === 'error') {
    bk.state.set(callId, 'completed')
    bk.streamingContent.delete(callId)
    if (prev !== 'started') {
      events.push({
        type: 'tool_call',
        inspector_run_id: ctx.runId,
        timestamp_ms: now,
        tool_name: toolName,
        tool_call_id: callId,
        tool_args: toolArgs,
      })
    }
    const attachments = part.state?.attachments
    // On error, prefer any concrete failure message the SDK surfaced before the
    // generic fallback — the locator/browser_run layers throw rich causes
    // (e.g. "locator.click strict mode violation …") that must reach the model
    // and the artifact log, not be flattened to "Tool failed".
    const errorResult =
      part.state?.error ??
      part.state?.raw ??
      (typeof part.result === 'string' ? part.result : undefined) ??
      (typeof part.output === 'string' ? part.output : undefined) ??
      'Tool failed'
    let toolResult: unknown = status === 'error' ? errorResult : part.state?.output ?? part.result ?? part.output ?? ''
    if (status !== 'error' && attachments?.length) {
      const content: unknown[] = []
      for (const att of attachments) {
        if (att.url?.startsWith('data:') && att.mime?.startsWith('image/')) {
          const commaIdx = att.url.indexOf(',')
          if (commaIdx !== -1) content.push({ type: 'image', data: att.url.slice(commaIdx + 1), mimeType: att.mime })
        }
      }
      if (typeof toolResult === 'string' && toolResult) content.push({ type: 'text', text: toolResult })
      if (content.length > 0) toolResult = { content }
    }
    events.push({
      type: 'tool_result',
      inspector_run_id: ctx.runId,
      timestamp_ms: now,
      tool_name: toolName,
      tool_call_id: callId,
      tool_args: toolArgs,
      tool_result: toolResult,
      is_error: status === 'error' || part.isError || false,
    })
    return events
  }

  return []
}

function buildFilePartEvents(raw: OpenCodeRawEvent, runId: string, getNow: () => number): SyntheticOpenCodeEvent[] {
  const props = raw.properties ?? {}
  const part = (props as { part?: FilePart }).part
  if (!part || part.type !== 'file') return []
  const fileState = part.state ?? {}
  const filePath = part.path || part.file || fileState.path || ''
  if (!filePath) return []
  const status = fileState.status || (part.content ? 'completed' : 'started')
  if (status !== 'completed' && status !== 'done' && !part.content) {
    return [{
      type: 'tool_call',
      inspector_run_id: runId,
      timestamp_ms: getNow(),
      tool_name: 'Edit',
      tool_call_id: part.id || `file-${getNow()}`,
      tool_args: { path: filePath },
    }]
  }
  const operation = part.operation || fileState.operation || 'edit'
  const toolName = operation === 'write' || operation === 'create' ? 'Write' : 'Edit'
  const oldString = part.beforeContent || fileState.beforeContent || ''
  const newString = part.content || part.afterContent || fileState.afterContent || ''
  const callId = part.id || `file-${getNow()}`
  const now = getNow()
  return [
    {
      type: 'tool_result',
      inspector_run_id: runId,
      timestamp_ms: now,
      tool_call_id: callId,
      tool_name: toolName,
      tool_args: { path: filePath, old_string: oldString, new_string: newString },
      tool_result: {
        success: { path: filePath, content: newString, oldContent: oldString, newContent: newString },
      },
      is_error: false,
    },
  ]
}

function translateMainStreamEvent(
  raw: OpenCodeRawEvent,
  ctx: {
    runId: string
    getNow: () => number
    normalizeTool: NonNullable<OpenCodeEventTranslatorOptions['normalizeTool']>
    toolBookkeeping: ToolEmitBookkeeping
    textDeltaSeenRef: { current: boolean }
  },
): SyntheticOpenCodeEvent[] {
  const props = raw.properties ?? {}
  const now = ctx.getNow()

  if (raw.type === 'message.part.updated' || raw.type === 'message.part.delta') {
    const part = (props as { part?: Record<string, unknown>; delta?: unknown }).part
    const deltaText = extractDelta((props as { delta?: unknown }).delta)
    if (!part) return []

    if (part.type === 'text') {
      if (!deltaText) return []
      ctx.textDeltaSeenRef.current = true
      return [{
        type: 'stream_event',
        subtype: 'text_delta',
        inspector_run_id: ctx.runId,
        timestamp_ms: now,
        delta: deltaText,
        text: deltaText,
        message: {
          id: `stream-${ctx.runId}-${now}`,
          role: 'assistant',
          content: [{ type: 'text', text: deltaText }],
        },
      }]
    }

    if (part.type === 'reasoning' || part.type === 'thinking') {
      if (!deltaText) return []
      ctx.textDeltaSeenRef.current = true
      return [{
        type: 'assistant',
        subtype: 'thinking',
        inspector_run_id: ctx.runId,
        timestamp_ms: now,
        delta: deltaText,
        text: deltaText,
        message: {
          id: `thinking-${ctx.runId}-${now}`,
          role: 'assistant',
          content: [{ type: 'thinking', thinking: deltaText }],
        },
      }]
    }

    if (part.type === 'tool' || part.type === 'tool-invocation' || part.type === 'tool_use') {
      return buildToolEvents(raw, ctx)
    }

    if (part.type === 'tool-result') {
      return [{
        type: 'tool_result',
        inspector_run_id: ctx.runId,
        timestamp_ms: now,
        tool_call_id: String(part.toolInvocationId || part.id || `tool-result-${now}`),
        tool_result: part.result,
        is_error: Boolean(part.isError),
      }]
    }

    if (part.type === 'file') {
      return buildFilePartEvents(raw, ctx.runId, ctx.getNow)
    }
    return []
  }

  if (raw.type === 'message.updated' && !ctx.textDeltaSeenRef.current) {
    const info = (props as { info?: { parts?: Array<Record<string, unknown>>; time?: { completed?: unknown } } }).info
    const completed = Boolean(info?.time?.completed)
    if (!completed) return []
    const events: SyntheticOpenCodeEvent[] = []
    for (const messagePart of info?.parts ?? []) {
      if (messagePart.type === 'text' && typeof messagePart.text === 'string' && messagePart.text) {
        ctx.textDeltaSeenRef.current = true
        events.push({
          type: 'assistant',
          inspector_run_id: ctx.runId,
          timestamp_ms: now,
          delta: messagePart.text,
          text: messagePart.text,
          message: {
            id: `final-${ctx.runId}-${now}`,
            role: 'assistant',
            content: [{ type: 'text', text: messagePart.text }],
          },
        })
      }
    }
    return events
  }

  if (raw.type === 'session.idle') {
    return [{
      type: 'result',
      inspector_run_id: ctx.runId,
      timestamp_ms: now,
      result: 'completed',
      duration_ms: 0,
    }]
  }

  return []
}

interface ChildToolDescription {
  match: (toolName: string) => boolean
  describe: (args: Record<string, unknown>) => string
}

const CHILD_TOOL_DESCRIPTIONS: ChildToolDescription[] = [
  { match: (n) => n === 'grep' || n === 'ripgrep', describe: (args) => {
    const p = (args.pattern ?? args.query ?? '') as string
    return p ? `Grepped "${p}"` : 'Grepped'
  } },
  { match: (n) => n === 'read', describe: (args) => {
    const path = ((args.filePath ?? args.path ?? '') as string).split('/').pop()
    return path ? `Read ${path}` : 'Read file'
  } },
  { match: (n) => n === 'edit' || n === 'str_replace' || n === 'str_replace_editor', describe: (args) => {
    const path = ((args.filePath ?? args.path ?? args.file_path ?? '') as string).split('/').pop()
    return path ? `Edited ${path}` : 'Edited file'
  } },
  { match: (n) => n === 'write', describe: (args) => {
    const path = ((args.filePath ?? args.path ?? args.file_path ?? '') as string).split('/').pop()
    return path ? `Wrote ${path}` : 'Wrote file'
  } },
  { match: (n) => n === 'bash' || n === 'shell' || n === 'terminal', describe: (args) => {
    const cmd = ((args.command ?? '') as string).slice(0, 30)
    return cmd ? `Ran "${cmd}${cmd.length === 30 ? '...' : ''}"` : 'Ran command'
  } },
  { match: (n) => n === 'ls' || n === 'list' || n === 'glob', describe: (args) => {
    const path = (args.pattern ?? args.path ?? args.directory ?? '') as string
    return path ? `Listed ${path}` : 'Listed directory'
  } },
  { match: (n) => n === 'webfetch' || n === 'web_fetch', describe: (args) => {
    const url = (args.url ?? '') as string
    return url ? `Fetched ${url}` : 'Fetched URL'
  } },
]

function describeChildToolActivity(toolName: string, args: Record<string, unknown>): string | null {
  const lower = toolName.toLowerCase()
  for (const entry of CHILD_TOOL_DESCRIPTIONS) {
    if (entry.match(lower)) return entry.describe(args)
  }
  return null
}

function translateChildSessionEvent(
  raw: OpenCodeRawEvent,
  ctx: {
    runId: string
    getNow: () => number
    parentTaskCallId: string
    emittedChildToolParts: Set<string>
  },
): SyntheticOpenCodeEvent[] {
  if (raw.type !== 'message.part.updated' && raw.type !== 'message.part.delta') return []
  const props = raw.properties ?? {}
  const part = (props as { part?: Record<string, unknown>; delta?: unknown }).part
  if (!part) return []
  const deltaText = extractDelta((props as { delta?: unknown }).delta)
  const now = ctx.getNow()

  if (part.type === 'text' && deltaText) {
    return [{
      type: 'tool_call',
      subtype: 'text_delta',
      inspector_run_id: ctx.runId,
      timestamp_ms: now,
      tool_name: 'Task',
      tool_call_id: ctx.parentTaskCallId,
      delta: deltaText,
      text: deltaText,
    }]
  }

  if ((part.type === 'reasoning' || part.type === 'thinking') && deltaText) {
    return [{
      type: 'tool_call',
      subtype: 'thinking_delta',
      inspector_run_id: ctx.runId,
      timestamp_ms: now,
      tool_name: 'Task',
      tool_call_id: ctx.parentTaskCallId,
      delta: deltaText,
      text: deltaText,
    }]
  }

  if (part.type === 'tool') {
    const childPartId = String(part.callID ?? '')
    if (!childPartId || ctx.emittedChildToolParts.has(childPartId)) return []
    const toolName = String(part.tool ?? '')
    if (!toolName) return []
    const input = (part.state as { input?: Record<string, unknown> } | undefined)?.input ?? {}
    const desc = describeChildToolActivity(toolName, input)
    if (!desc) return []
    ctx.emittedChildToolParts.add(childPartId)
    return [{
      type: 'tool_call',
      subtype: 'streaming',
      inspector_run_id: ctx.runId,
      timestamp_ms: now,
      tool_name: 'Task',
      tool_call_id: ctx.parentTaskCallId,
      delta: desc,
      text: desc,
    }]
  }

  return []
}
