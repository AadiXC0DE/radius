import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import { browserHarnessToolResult, toolText } from '@main/lib/pi/runtime-extension/browser-harness/redaction.ts'
import {
  createBrowserHarnessToolDefinitions,
  createFigmaBrowserToolDefinitions,
} from '@main/lib/pi/runtime-extension/tools/browser-tool-factory.ts'
import type { ToolDefinition, ToolResult, ToolResultContent } from '@main/lib/pi/runtime-extension/types.ts'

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

function executeBrowserHarnessToolWithContext(
  context: SolAgentHostBrowserHarnessContext,
): (method: string, params: Record<string, unknown> | undefined) => Promise<ToolResult> {
  return async (method, params) => {
    const { browserHarnessService } = await import('@main/features/browser-harness/rpc/browser-harness-service.ts')
    return browserHarnessToolResult(await browserHarnessService.handleRpc({
      method,
      params: {
        input: params || {},
        context,
      },
    }))
  }
}

export function createCodexBrowserToolDefinitions(
  context: SolAgentHostBrowserHarnessContext,
): ToolDefinition[] {
  const executor = executeBrowserHarnessToolWithContext(context)
  return [
    ...createBrowserHarnessToolDefinitions(executor),
    ...createFigmaBrowserToolDefinitions(executor),
  ]
}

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

function imageUrlFromToolContent(content: ToolResultContent): string | null {
  if (
    content.type !== 'image' ||
    typeof content.mimeType !== 'string' ||
    typeof content.data !== 'string' ||
    !content.mimeType.startsWith('image/') ||
    !content.data.trim()
  ) {
    return null
  }
  if (/^data:/i.test(content.data)) return content.data
  return `data:${content.mimeType};base64,${content.data}`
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
    items.push({ type: 'inputText', text: toolText(result.details ?? result) })
  }
  return items
}

export async function handleCodexDynamicToolCall(args: {
  params: CodexDynamicToolCallParams
  definitions: readonly ToolDefinition[]
  planMode: boolean
}): Promise<CodexDynamicToolCallResponse> {
  const toolName = typeof args.params.tool === 'string' ? args.params.tool : ''
  const definition = args.definitions.find((candidate) => candidate.name === toolName)
  if (!definition) {
    return {
      success: false,
      contentItems: [{ type: 'inputText', text: `Unsupported Sol browser tool: ${toolName || 'unknown'}` }],
    }
  }

  if (args.planMode) {
    return {
      success: false,
      contentItems: [{ type: 'inputText', text: 'Plan mode: Sol browser harness tools are disabled. Switch to agent mode to operate the browser.' }],
    }
  }

  try {
    const preparedArgs = definition.prepareArguments(args.params.arguments ?? {})
    const result = await definition.execute(
      args.params.callId || `codex-tool-${Date.now()}`,
      preparedArgs,
    )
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
