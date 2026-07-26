import type { ToolItem } from '@inspector/chat-core'

export interface PlanDocumentPayload {
  markdown: string
  title: string
}

type PlanPayloadShape = {
  args?: { markdown?: unknown; plan?: unknown }
  result?: { success?: { markdown?: unknown; title?: unknown } }
}

export function extractPlanDocumentPayload(
  item: Pick<ToolItem, 'toolName' | 'label' | 'payload' | 'tool'>,
  payload: unknown = item.payload,
): PlanDocumentPayload | null {
  // Kind-declared plan rows (any harness) or the legacy codexplan name;
  // either way the row is only a document when it actually carries markdown.
  if (item.tool?.kind !== 'plan' && item.toolName?.toLowerCase() !== 'codexplan') return null

  const planPayload = payload as PlanPayloadShape | undefined
  const rawMarkdown = planPayload?.result?.success?.markdown
    ?? planPayload?.args?.markdown
    ?? planPayload?.args?.plan
  const markdown = typeof rawMarkdown === 'string'
    ? rawMarkdown
    : rawMarkdown == null
      ? ''
      : String(rawMarkdown)
  if (!markdown.trim()) return null

  const rawTitle = planPayload?.result?.success?.title
  const title = typeof rawTitle === 'string' && rawTitle.trim()
    ? rawTitle
    : item.label || 'Plan'

  return { markdown, title }
}
