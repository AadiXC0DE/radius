export const CONTENT_VIEW_INTERNAL_PAGE_CHANNEL = '__electron_contentview_internal_page__'

export interface InternalPageMessageEnvelope {
  kind: 'message'
  channel: string
  args?: unknown
  page?: Record<string, unknown>
}

function toRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function toStringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function toInternalPageMessageEnvelope(payload: unknown): InternalPageMessageEnvelope | null {
  const candidate = Array.isArray(payload) && payload.length === 1 ? payload[0] : payload
  const record = toRecord(candidate)
  const kind = toStringValue(record.kind)
  if (kind !== 'message') return null
  const channel = toStringValue(record.channel)
  const page = toRecord(record.page)
  return channel ? {
    kind,
    channel,
    args: record.args,
    ...(Object.keys(page).length > 0 ? { page } : {}),
  } : null
}

export function normalizeInternalPageMessage(
  channel: string,
  payload: unknown,
): { channel: string; payload: unknown } | null {
  if (channel === CONTENT_VIEW_INTERNAL_PAGE_CHANNEL) {
    const envelope = toInternalPageMessageEnvelope(payload)
    return envelope ? { channel: envelope.channel, payload: envelope.args } : null
  }

  return channel ? { channel, payload } : null
}
