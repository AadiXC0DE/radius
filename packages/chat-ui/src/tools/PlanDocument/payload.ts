import type { ToolItem } from '@inspector/chat-core'

export interface PlanDocumentPayload {
  markdown: string
  title: string
}

type PlanPayloadShape = {
  args?: { markdown?: unknown }
  result?: { success?: { markdown?: unknown; title?: unknown } }
}

export function extractPlanDocumentPayload(
  item: Pick<ToolItem, 'toolName' | 'label' | 'payload'>,
  payload: unknown = item.payload,
): PlanDocumentPayload | null {
  if (item.toolName?.toLowerCase() !== 'codexplan') return null

  const planPayload = payload as PlanPayloadShape | undefined
  const rawMarkdown = planPayload?.result?.success?.markdown ?? planPayload?.args?.markdown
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
