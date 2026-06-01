export type BrowserRunActionTraceMode = 'off' | 'metadata' | 'evidence'

export type BrowserRunActionTraceEntry = {
  action: string
  source: string
  ok?: boolean
  target?: string
  elementHtml?: string
  node_id?: string
  x?: number
  y?: number
  button?: string
  clickCount?: number
  charCount?: number
  value?: string
  option?: string
  key?: string
  modifiers?: string[]
  valueCharCount?: number
  optionValueCharCount?: number
  deltaX?: number
  deltaY?: number
  pointCount?: number
  mode?: string
  url?: string
  title?: string
  observation?: Record<string, unknown>
  screenshot?: Record<string, unknown>
  image?: Record<string, unknown>
  evidenceError?: string
}

export type BrowserRunActionTraceRecorder = (entry: BrowserRunActionTraceEntry) => void | Promise<void>

export function descriptorTargetSummary(descriptor: unknown): string | undefined {
  if (!descriptor || typeof descriptor !== 'object') return undefined
  const record = descriptor as Record<string, unknown>
  const kind = typeof record.kind === 'string' ? record.kind : 'locator'
  const parts = [kind]
  if (typeof record.value === 'string' && record.value) parts.push(JSON.stringify(record.value.slice(0, 160)))
  if (typeof record.name === 'string' && record.name) parts.push(`name=${JSON.stringify(record.name.slice(0, 160))}`)
  if (record.namePattern && typeof record.namePattern === 'object') {
    const pattern = record.namePattern as Record<string, unknown>
    if (typeof pattern.source === 'string') parts.push(`name~/${pattern.source.slice(0, 120)}/`)
  }
  if (typeof record.index === 'number') parts.push(`nth=${record.index}`)
  if (Array.isArray(record.frameSelectors) && record.frameSelectors.length > 0) {
    parts.push(`frames=${record.frameSelectors.length}`)
  }
  return parts.join(' ')
}

export function safeStringLength(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  return String(value).length
}
