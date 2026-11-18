import {
  createRadiusBrowserToolDefinitions,
  imageUrlFromToolContent,
  textFromToolResult,
} from '@main/lib/browser-use/definitions.ts'
import { browserTranscriptDetails } from '@main/lib/browser-use/presentation-details.ts'
import type { ToolDefinition, ToolResult } from '@main/lib/browser-use/types.ts'

export interface CodexDynamicToolSpec {
  type: 'function'
  name: string
  description: string
  inputSchema: unknown
}

export interface CodexDynamicToolCallParams {
  threadId?: string
  turnId?: string
  callId?: string
  namespace?: string | null
  tool?: string
  arguments?: unknown
}

export interface CodexDynamicToolCallResponse {
  contentItems: Array<
    | { type: 'inputText'; text: string }
    | { type: 'inputImage'; imageUrl: string }
  >
  success: boolean
}

export interface CodexDynamicToolResultMetadata {
  callId: string
  toolName: string
  details?: unknown
}

// Transcript details for a browser tool result: page identity for rendering
// plus the runtime verification ledger / action trace for the eval judges.
// The model-visible `contentItems` stay the redacted text rendering.
export const codexBrowserPresentationDetails = browserTranscriptDetails

export const createCodexBrowserToolDefinitions = createRadiusBrowserToolDefinitions

export function codexDynamicToolsFromDefinitions(
  definitions: readonly ToolDefinition[],
): CodexDynamicToolSpec[] {
  return definitions.map((definition) => ({
    type: 'function',
    name: definition.name,
    description: [
      definition.description,
      ...(definition.promptGuidelines ?? []),
    ].join('\n'),
    inputSchema: definition.parameters,
  }))
}

function codexContentItemsFromToolResult(result: ToolResult): CodexDynamicToolCallResponse['contentItems'] {
  const items: CodexDynamicToolCallResponse['contentItems'] = []
  for (const content of result.content ?? []) {
    if (content.type === 'text' && typeof content.text === 'string') {
      items.push({ type: 'inputText', text: content.text })
      continue
    }
    const imageUrl = imageUrlFromToolContent(content)
    if (imageUrl) items.push({ type: 'inputImage', imageUrl })
  }
  if (items.length === 0) {
    items.push({ type: 'inputText', text: textFromToolResult(result) })
  }
  return items
}

export async function handleCodexDynamicToolCall(args: {
  params: CodexDynamicToolCallParams
  definitions: readonly ToolDefinition[]
  planMode: boolean
  /** Read-only tools that stay callable in plan mode (web search). */
  planModeAllowedTools?: ReadonlySet<string>
  /** Aborted when the run stops, so an in-flight tool call does not outlive it. */
  signal?: AbortSignal
  onResult?: (metadata: CodexDynamicToolResultMetadata) => void
}): Promise<CodexDynamicToolCallResponse> {
  const toolName = typeof args.params.tool === 'string' ? args.params.tool : ''
  const definition = args.definitions.find((candidate) => candidate.name === toolName)
  if (!definition) {
    return {
      success: false,
      contentItems: [{ type: 'inputText', text: `Unsupported Radius browser tool: ${toolName || 'unknown'}` }],
    }
  }

  if (args.planMode && !args.planModeAllowedTools?.has(toolName)) {
    return {
      success: false,
      contentItems: [{ type: 'inputText', text: 'Plan mode: Radius browser harness tools are disabled. Switch to agent mode to operate the browser.' }],
    }
  }

  try {
    const preparedArgs = definition.prepareArguments(args.params.arguments ?? {})
    const result = await definition.execute(
      args.params.callId || `codex-tool-${Date.now()}`,
      preparedArgs,
      args.signal,
    )
    if (args.params.callId) {
      args.onResult?.({
        callId: args.params.callId,
        toolName,
        details: codexBrowserPresentationDetails(result.details),
      })
    }
    return {
      success: result.isError !== true,
      contentItems: codexContentItemsFromToolResult(result),
    }
  } catch (error) {
    return {
      success: false,
      contentItems: [{
        type: 'inputText',
        text: error instanceof Error ? error.message : String(error),
      }],
    }
  }
}
