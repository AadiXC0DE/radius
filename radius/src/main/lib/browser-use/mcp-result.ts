// How a browser-use tool looks over MCP: the description the model reads and
// the content a call returns. Shared by the Claude Code in-process server
// (`radius_browser`) and the outside-agent server (`radius mcp`), so both show
// a model exactly the same text. Harness-agnostic: no Electron imports.

import { toolText } from './redaction.ts'
import type { ToolDefinition, ToolResult, ToolResultContent } from './types.ts'

export type McpToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

export type McpCallToolResult = {
  content: McpToolContent[]
  isError?: boolean
  structuredContent?: Record<string, unknown>
}

/** The tool description an MCP client shows the model: description, then each guideline on its own line. */
export function browserToolMcpDescription(definition: Pick<ToolDefinition, 'description' | 'promptGuidelines'>): string {
  return [
    definition.description,
    ...(definition.promptGuidelines ?? []),
  ].join('\n')
}

function mcpContentFromToolResult(result: ToolResult): McpToolContent[] {
  const items: McpToolContent[] = []
  for (const content of (result.content ?? []) as ToolResultContent[]) {
    if (content.type === 'text' && typeof content.text === 'string') {
      items.push({ type: 'text', text: content.text })
      continue
    }
    if (
      content.type === 'image' &&
      typeof content.data === 'string' &&
      typeof content.mimeType === 'string' &&
      content.mimeType.startsWith('image/')
    ) {
      const data = content.data.replace(/^data:[^,]*,/, '')
      items.push({ type: 'image', data, mimeType: content.mimeType })
    }
  }
  if (items.length === 0) {
    items.push({ type: 'text', text: toolText(result.details ?? result) })
  }
  return items
}

/**
 * Never attach `structuredContent` here. When an MCP result carries it, Claude
 * Code shows the model that structured payload instead of the text content, so
 * a browser_run cell's return value, observation text, and error details all
 * vanished from the model's view (the "workbench isn't echoing return values"
 * symptom). The transcript gets the compact tab identity out of band through
 * `onResult` -> `recordBrowserToolResult` instead.
 */
export function mcpCallToolResultFromToolResult(result: ToolResult): McpCallToolResult {
  return {
    isError: result.isError === true,
    content: mcpContentFromToolResult(result),
  }
}
