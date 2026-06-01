import type { ToolResult } from '../types.ts'

// Strip large/sensitive payloads (image base64 blobs, clipboard text) from harness tool
// outputs before they are converted into a model-visible string. The canonical observation
// data still travels through `details` so callers that need the full structure get it; the
// `text` rendering and any nested image fields show only metadata.
export function redactedBrowserHarnessValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(redactedBrowserHarnessValue)
  const record = value as Record<string, unknown>
  const output: Record<string, unknown> = {}
  const mimeType =
    typeof record.mimeType === 'string'
      ? record.mimeType
      : typeof record.mime_type === 'string'
        ? record.mime_type
        : ''
  for (const [key, current] of Object.entries(record)) {
    if (key === 'base64' && typeof current === 'string') {
      output.base64 = '[base64 data omitted]'
      continue
    }
    if (key === 'text' && typeof current === 'string' && mimeType) {
      output.text = '[clipboard text omitted ' + current.length + ' chars]'
      continue
    }
    if (
      key === 'text' &&
      typeof current === 'string' &&
      typeof record.charCount === 'number' &&
      !('url' in record) &&
      !('title' in record)
    ) {
      output.text = '[clipboard text omitted ' + current.length + ' chars]'
      continue
    }
    if (record.type === 'image' && key === 'data' && typeof current === 'string') {
      output.data = '[image data omitted]'
      continue
    }
    if (key === 'image' && current && typeof current === 'object') {
      const image = current as Record<string, unknown>
      output.image = {
        mimeType: typeof image.mimeType === 'string' ? image.mimeType : 'image',
        data: typeof image.data === 'string' ? '[image data omitted]' : undefined,
      }
      continue
    }
    if (key === 'data' && typeof current === 'string' && current.length > 512) {
      output.data = '[data omitted]'
      continue
    }
    output[key] = redactedBrowserHarnessValue(current)
  }
  return output
}

export function toolText(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(redactedBrowserHarnessValue(value), null, 2)
  } catch {
    return String(value)
  }
}

export function browserHarnessToolResult(value: unknown): ToolResult {
  const content: ToolResult['content'] = [{ type: 'text', text: toolText(value) }]
  if (value && typeof value === 'object' && 'image' in (value as Record<string, unknown>)) {
    const image = (value as { image?: unknown }).image
    if (image && typeof image === 'object') {
      const record = image as Record<string, unknown>
      if (
        typeof record.mimeType === 'string' &&
        record.mimeType.startsWith('image/') &&
        typeof record.data === 'string' &&
        record.data.trim().length > 0 &&
        record.data !== '[image data omitted]'
      ) {
        content.push({ type: 'image', mimeType: record.mimeType, data: record.data })
      }
    }
  }
  return {
    content,
    details: value,
  }
}
