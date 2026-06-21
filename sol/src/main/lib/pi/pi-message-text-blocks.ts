export type PiContentBlock =
  | { type: 'text'; text?: string }
  | { type: 'thinking'; thinking?: string }
  | { type: 'toolCall'; id?: string; name?: string; arguments?: Record<string, unknown> }
  | Record<string, unknown>

export type PiMessage = {
  role?: string
  content?: PiContentBlock[]
  responseId?: string
  timestamp?: number
  model?: string
  stopReason?: string
  errorMessage?: string
  diagnostics?: Array<{
    type?: string
    error?: { message?: string }
    details?: Record<string, unknown>
  }>
}

export type PiTextBlock = {
  key: string
  rawText: string
}

export type PiTextBlockRunState = {
  assistantTextContentIndicesByMessageKey?: Map<string, Set<number>>
}

export function extractPiMessageText(message: PiMessage | undefined): string {
  if (!message?.content?.length) return ''
  return message.content
    .map((part) => (part.type === 'text' && typeof part.text === 'string' ? part.text : ''))
    .join('')
}

export function extractPiMessageTextAtContentIndex(
  message: PiMessage | undefined,
  contentIndex: number | undefined,
): string {
  if (contentIndex === undefined) return extractPiMessageText(message)
  const part = message?.content?.[contentIndex]
  return part?.type === 'text' && typeof part.text === 'string' ? part.text : ''
}

export function getPiMessageKey(message: PiMessage | undefined): string {
  if (message?.responseId) return message.responseId
  if (message?.timestamp || message?.model) return `${message.timestamp ?? 'no-time'}:${message.model ?? 'no-model'}`
  return 'assistant'
}

function getContentIndex(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

export function getPiAssistantMessageEventContentIndex(
  event: Record<string, unknown> | undefined,
): number | undefined {
  return getContentIndex(event?.contentIndex)
}

export function getPiMessageBlockKey(
  message: PiMessage | undefined,
  contentIndex: number | undefined,
): string {
  const messageKey = getPiMessageKey(message)
  return contentIndex === undefined ? messageKey : `${messageKey}:content:${contentIndex}`
}

export function rememberPiTextContentIndex(
  run: PiTextBlockRunState,
  message: PiMessage | undefined,
  contentIndex: number | undefined,
): void {
  if (contentIndex === undefined) return
  const messageKey = getPiMessageKey(message)
  const contentIndicesByMessageKey = run.assistantTextContentIndicesByMessageKey ?? new Map<string, Set<number>>()
  run.assistantTextContentIndicesByMessageKey = contentIndicesByMessageKey
  const contentIndices = contentIndicesByMessageKey.get(messageKey) ?? new Set<number>()
  contentIndices.add(contentIndex)
  contentIndicesByMessageKey.set(messageKey, contentIndices)
}

function getRememberedPiTextContentIndices(
  run: PiTextBlockRunState,
  message: PiMessage | undefined,
): number[] {
  const messageKey = getPiMessageKey(message)
  return [...(run.assistantTextContentIndicesByMessageKey?.get(messageKey) ?? [])].sort((a, b) => a - b)
}

function getPiTextContentIndices(message: PiMessage | undefined): number[] {
  if (!message?.content?.length) return []
  const indices: number[] = []
  for (const [index, part] of message.content.entries()) {
    if (part.type === 'text' && typeof part.text === 'string' && part.text) {
      indices.push(index)
    }
  }
  return indices
}

export function getFinalPiAssistantTextBlocks(
  run: PiTextBlockRunState,
  message: PiMessage | undefined,
): PiTextBlock[] {
  const rememberedContentIndices = getRememberedPiTextContentIndices(run, message)
  if (rememberedContentIndices.length === 0) {
    return [{ key: getPiMessageKey(message), rawText: extractPiMessageText(message) }]
  }

  const messageTextIndices = getPiTextContentIndices(message)
  const contentIndices = messageTextIndices.length ? messageTextIndices : rememberedContentIndices
  return contentIndices.map((contentIndex) => ({
    key: getPiMessageBlockKey(message, contentIndex),
    rawText: extractPiMessageTextAtContentIndex(message, contentIndex),
  }))
}
