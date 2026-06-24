import type { AgentEventItem, AgentRunEntry, ToolItem } from '@inspector/chat-core'
import {
  getBrowserHarnessTranscriptTitle,
  isBrowserHarnessToolName,
  redactBrowserHarnessArgs,
  redactBrowserHarnessValue,
} from '@inspector/chat-core/agent/browser-harness'

import type { ChatTranscriptUserEntry } from '../contexts/ChatTranscriptUserEntry'

type CopyTurn = {
  turnIndex: number
  userText: string
  assistantText: string
}

export function buildChatHistoryString(
  userMessageEntries: ChatTranscriptUserEntry[],
  agentRunEntries: AgentRunEntry[],
): string | null {
  if (userMessageEntries.length === 0) return null

  const topLevelUserEntries = userMessageEntries.filter((entry) => entry.delivery !== 'steer')
  if (topLevelUserEntries.length === 0) return null

  const turns: CopyTurn[] = topLevelUserEntries.map((userEntry) => ({
    turnIndex: userEntry.turnIndex,
    userText: userEntry.contentAsHTML ? stripHtmlTags(userEntry.text).trim() : userEntry.text.trim(),
    assistantText: '',
  }))

  for (const userEntry of userMessageEntries) {
    if (userEntry.delivery !== 'steer') continue
    const turn = turns.find((entry) => entry.turnIndex === userEntry.turnIndex)
    if (!turn) continue
    const steeringText = userEntry.contentAsHTML ? stripHtmlTags(userEntry.text).trim() : userEntry.text.trim()
    if (!steeringText) continue
    turn.userText = turn.userText ? `${turn.userText}\n\nUser: ${steeringText}` : steeringText
  }

  for (const agentRun of agentRunEntries) {
    const turn = turns.find((entry) => entry.turnIndex === agentRun.turnIndex)
    if (!turn) continue
    const assistantText = extractAssistantText(agentRun.items)
    if (!assistantText) continue
    turn.assistantText = [turn.assistantText, assistantText].filter(Boolean).join('\n\n')
  }

  turns.sort((a, b) => a.turnIndex - b.turnIndex)

  const formatted = turns
    .map((turn) => {
      const parts: string[] = []
      if (turn.userText) parts.push(`User: ${turn.userText}`)
      if (turn.assistantText) parts.push(`Assistant: ${turn.assistantText}`)
      return parts.join('\n\n')
    })
    .filter(Boolean)
    .join('\n\n---\n\n')

  return formatted || null
}

export function extractAssistantText(items: AgentEventItem[]): string {
  const textParts: string[] = []
  const seenToolIds = new Set<string>()

  for (const item of items) {
    appendAgentItemText(item, textParts, seenToolIds)
  }

  return textParts.join('\n\n')
}

function appendAgentItemText(
  item: AgentEventItem,
  textParts: string[],
  seenToolIds: Set<string>,
): void {
  switch (item.kind) {
    case 'assistant':
      if (item.text?.trim()) textParts.push(item.text.trim())
      break
    case 'tool': {
      const toolInfo = formatToolCall(item, seenToolIds)
      if (toolInfo) textParts.push(toolInfo)
      break
    }
    case 'thinking':
      if (item.text?.trim()) textParts.push(`[Thinking]\n${item.text.trim()}`)
      for (const child of item.children ?? []) {
        appendAgentItemText(child as AgentEventItem, textParts, seenToolIds)
      }
      break
    case 'explore':
      for (const child of item.items) {
        appendAgentItemText(child, textParts, seenToolIds)
      }
      break
    case 'interleaved-explore':
      for (const child of item.items) {
        if (child.kind === 'thinking-segment') {
          if (child.text?.trim()) textParts.push(`[Thinking]\n${child.text.trim()}`)
        } else {
          appendAgentItemText(child, textParts, seenToolIds)
        }
      }
      break
    case 'system':
      if (item.message?.trim()) textParts.push(`[System]\n${item.message.trim()}`)
      break
    case 'error':
      if (item.message?.trim()) textParts.push(`[Error${item.source ? `: ${item.source}` : ''}]\n${item.message.trim()}`)
      break
    case 'log':
      if (item.text?.trim()) textParts.push(`[Log${item.source ? `: ${item.source}` : ''}]\n${item.text.trim()}`)
      break
  }
}

function formatToolCall(item: ToolItem, seenToolIds: Set<string>): string | null {
  const toolName = item.toolName || 'tool'
  const toolId = item.callId || item.key
  if (seenToolIds.has(toolId)) return null
  seenToolIds.add(toolId)

  const payload = isRecord(item.payload) ? item.payload : {}
  const args = isRecord(payload.args) ? payload.args : {}
  const result = isRecord(payload.result) ? payload.result : undefined
  const streamingOutput = typeof payload.streamingOutput === 'string' ? payload.streamingOutput : undefined
  const displayLabel = isBrowserHarnessToolName(toolName)
    ? getBrowserHarnessTranscriptTitle(toolName, item.status, item.payload)
    : item.label
  const label = displayLabel && displayLabel !== toolName ? ` - ${displayLabel}` : ''
  const lines = [`[Tool: ${toolName}${label}]`, `Status: ${item.status}`]
  const code = typeof args.code === 'string' ? args.code : undefined

  if (code) {
    lines.push(`Code:\n${fenced(code, 'js')}`)
  }

  if (Object.keys(args).length > 0) {
    const redactedArgs = redactBrowserHarnessArgs(toolName, args)
    const displayArgs = code
      ? { ...redactedArgs, code: `[shown in Code block: ${code.length} chars]` }
      : redactedArgs
    lines.push(`Args:\n${fenced(safeJson(displayArgs), 'json')}`)
  }

  if (result) {
    lines.push(`Result:\n${fenced(safeJson(redactBrowserHarnessValue(result)), 'json')}`)
  }

  if (streamingOutput?.trim()) {
    lines.push(`Output:\n${fenced(streamingOutput.trim(), 'text')}`)
  }

  return lines.join('\n')
}

function fenced(value: string, language: string): string {
  return `\`\`\`${language}\n${value}\n\`\`\``
}

function safeJson(value: unknown): string {
  const seen = new WeakSet<object>()
  try {
    return JSON.stringify(value, (_key, current) => {
      if (typeof current === 'bigint') return `${current.toString()}n`
      if (typeof current === 'string' && current.length > 50_000) {
        return `${current.slice(0, 50_000)}\n... truncated ${current.length - 50_000} chars`
      }
      if (current && typeof current === 'object') {
        if (seen.has(current)) return '[Circular]'
        seen.add(current)
      }
      return current
    }, 2)
  } catch {
    return String(value ?? '')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function stripHtmlTags(html: string): string {
  if (typeof document !== 'undefined') {
    const temp = document.createElement('div')
    temp.innerHTML = html
    return temp.textContent || temp.innerText || ''
  }
  return html.replace(/<[^>]*>/g, '')
}
