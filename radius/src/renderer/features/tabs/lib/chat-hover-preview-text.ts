import type { ChatMessage } from '@inspector/contracts'
import type {
  AgentEventItem,
  AgentRunEntry,
  InterleavedItem,
  ToolItem,
} from '@inspector/chat-core'

const CHAT_HOVER_PREVIEW_TEXT_MAX_LENGTH = 160

type PreviewSource = {
  kind: 'text' | 'tool'
  text: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function normalizeChatHoverPreviewText(value: string | null | undefined): string | null {
  const normalized = value?.replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  if (normalized.length <= CHAT_HOVER_PREVIEW_TEXT_MAX_LENGTH) return normalized
  return `${normalized.slice(0, CHAT_HOVER_PREVIEW_TEXT_MAX_LENGTH - 3).trimEnd()}...`
}

function firstString(values: readonly unknown[]): string | null {
  for (const value of values) {
    if (typeof value !== 'string') continue
    const normalized = normalizeChatHoverPreviewText(value)
    if (normalized) return normalized
  }
  return null
}

function payloadArgs(item: ToolItem): Record<string, unknown> {
  const payload = isRecord(item.payload) ? item.payload : null
  return isRecord(payload?.args) ? payload.args : {}
}

function toolTargetText(item: ToolItem): string | null {
  const args = payloadArgs(item)
  const command = firstString([item.tool?.command, args.command, args.cmd])
  const path = firstString([args.path, args.filePath, args.file_path, args.filename, args.relativePath])
  const query = firstString([args.query, args.pattern, args.search, args.term])
  const url = firstString([item.tool?.browser?.target?.title, item.tool?.browser?.target?.url, args.url])
  const mcp = item.tool?.mcp
    ? normalizeChatHoverPreviewText(`${item.tool.mcp.toolName}:${item.tool.mcp.serverId}`)
    : null

  switch (item.tool?.kind) {
    case 'terminal':
      return command
    case 'browser':
      return url
    case 'grep':
    case 'search':
      return query ?? path
    case 'read':
    case 'edit':
    case 'write':
    case 'ls':
      return path
    default:
      return path ?? query ?? command ?? url ?? mcp
  }
}

function toolPreviewText(item: ToolItem): string | null {
  const label = normalizeChatHoverPreviewText(item.label) ??
    normalizeChatHoverPreviewText(item.toolName) ??
    'Tool call'
  const target = toolTargetText(item)
  if (!target) return label

  const lowerLabel = label.toLowerCase()
  const lowerTarget = target.toLowerCase()
  if (lowerLabel.includes(lowerTarget)) return label
  const toolName = item.toolName?.toLowerCase() ?? ''
  const isTerminalTool = item.tool?.kind === 'terminal' ||
    /(?:bash|shell|exec|command)/.test(toolName)
  if (isTerminalTool && lowerLabel === 'running command') return target
  if (lowerLabel === 'running tool') return target
  return normalizeChatHoverPreviewText(`${label} ${target}`)
}

function messagePreviewSource(
  messages: readonly ChatMessage[],
  role?: ChatMessage['role'],
): PreviewSource | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (role && message.role !== role) continue
    const text = message.parts
      .map((part) => part?.type === 'text' && typeof part.text === 'string' ? part.text : '')
      .join(' ')
    const normalized = normalizeChatHoverPreviewText(text)
    if (normalized) return { kind: 'text', text: normalized }
  }
  return null
}

function previewSourceFromInterleavedItem(item: InterleavedItem): PreviewSource | null {
  switch (item.kind) {
    case 'tool': {
      const text = toolPreviewText(item)
      return text ? { kind: 'tool', text } : null
    }
    case 'thinking-segment':
      return null
  }
}

function previewSourceFromAgentItem(item: AgentEventItem): PreviewSource | null {
  switch (item.kind) {
    case 'assistant': {
      const text = normalizeChatHoverPreviewText(item.text)
      return text ? { kind: 'text', text } : null
    }
    case 'tool': {
      const text = toolPreviewText(item)
      return text ? { kind: 'tool', text } : null
    }
    case 'explore': {
      for (let index = item.items.length - 1; index >= 0; index -= 1) {
        const text = toolPreviewText(item.items[index])
        if (text) return { kind: 'tool', text }
      }
      return null
    }
    case 'interleaved-explore': {
      for (let index = item.items.length - 1; index >= 0; index -= 1) {
        const source = previewSourceFromInterleavedItem(item.items[index])
        if (source) return source
      }
      return null
    }
    case 'thinking': {
      const children = item.children ?? []
      for (let index = children.length - 1; index >= 0; index -= 1) {
        const source = previewSourceFromAgentItem(children[index])
        if (source) return source
      }
      return null
    }
    case 'system':
    case 'error':
    case 'log':
      return null
  }
}

function agentPreviewSource(agentRuns: readonly AgentRunEntry[]): PreviewSource | null {
  for (let runIndex = agentRuns.length - 1; runIndex >= 0; runIndex -= 1) {
    const items = agentRuns[runIndex].items
    for (let itemIndex = items.length - 1; itemIndex >= 0; itemIndex -= 1) {
      const source = previewSourceFromAgentItem(items[itemIndex])
      if (source) return source
    }
  }
  return null
}

export function buildChatHoverPreviewText(options: {
  messages: readonly ChatMessage[]
  agentRuns: readonly AgentRunEntry[]
  isStreaming: boolean
}): string | null {
  const agentSource = agentPreviewSource(options.agentRuns)
  const latestAssistantMessage = messagePreviewSource(options.messages, 'assistant')
  const latestMessage = messagePreviewSource(options.messages)
  const source = options.isStreaming
    ? agentSource ?? latestMessage
    : latestAssistantMessage ?? agentSource ?? latestMessage
  return source?.text ?? null
}
