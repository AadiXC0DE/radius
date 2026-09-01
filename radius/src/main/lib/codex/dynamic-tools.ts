import {
  createRadiusBrowserToolDefinitions,
  imageUrlFromToolContent,
  textFromToolResult,
} from '@main/lib/browser-use/definitions.ts'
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

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function browserTargetPresentation(value: unknown): Record<string, unknown> | null {
  const record = recordValue(value)
  if (!record) return null
  const output: Record<string, unknown> = {}
  for (const key of ['tabId', 'id', 'webContentsId', 'targetId', 'browserTabId', 'url', 'title', 'favicon', 'host', 'label']) {
    const candidate = record[key]
    if (typeof candidate === 'string' || typeof candidate === 'number' || candidate === null) {
      output[key] = candidate
    }
  }
  return Object.keys(output).length > 0 ? output : null
}

/**
 * Keep only the small page-identity subset needed by the transcript. Browser
 * results can contain full DOMs, screenshots, and action traces, so copying all
 * `ToolResult.details` into canonical chat history would duplicate a very large
 * payload merely to render a title and favicon.
 */
export function codexBrowserPresentationDetails(value: unknown): Record<string, unknown> | undefined {
  const details = recordValue(value)
  if (!details) return undefined
  const output: Record<string, unknown> = {}

  for (const key of ['tab', 'target', 'claimed']) {
    const target = browserTargetPresentation(details[key])
    if (target) output[key] = target
  }

  const observation = recordValue(details.observation)
  if (observation) {
    const observationOutput: Record<string, unknown> = {}
    const tab = browserTargetPresentation(observation.tab)
    if (tab) observationOutput.tab = tab
    for (const key of ['url', 'title', 'favicon']) {
      if (typeof observation[key] === 'string') observationOutput[key] = observation[key]
    }
    if (Object.keys(observationOutput).length > 0) output.observation = observationOutput
  }

  const opened = Array.isArray(details.opened)
    ? details.opened.flatMap((entry) => {
        const target = browserTargetPresentation(entry)
        return target ? [target] : []
      })
    : browserTargetPresentation(details.opened)
  if (Array.isArray(opened) ? opened.length > 0 : opened) output.opened = opened

  const targetDelta = recordValue(details.targetDelta)
  if (targetDelta) {
    const compactDelta: Record<string, unknown> = {}
    for (const key of ['opened', 'closed', 'changed']) {
      if (!Array.isArray(targetDelta[key])) continue
      const targets = targetDelta[key].flatMap((entry) => {
        const target = browserTargetPresentation(entry)
        return target ? [target] : []
      })
      if (targets.length > 0) compactDelta[key] = targets
    }
    if (Object.keys(compactDelta).length > 0) output.targetDelta = compactDelta
  }

  return Object.keys(output).length > 0 ? output : undefined
}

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

  if (args.planMode) {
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
