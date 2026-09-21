import { z } from 'zod'

import type {
  McpSdkServerConfigWithInstance,
  SdkMcpToolDefinition,
} from '@anthropic-ai/claude-agent-sdk'
import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import { browserHarnessToolResult, toolText } from '@main/lib/browser-use/redaction.ts'
import { browserTranscriptDetails } from '@main/lib/browser-use/presentation-details.ts'
import {
  createBrowserHarnessToolDefinitions,
  createFigmaBrowserToolDefinitions,
} from '@main/lib/browser-use/tool-factory.ts'
import type {
  JsonSchema,
  ToolDefinition,
  ToolResult,
  ToolResultContent,
} from '@main/lib/browser-use/types.ts'

/** MCP server name; the Claude tools are exposed as `mcp__radius_browser__<tool>`. */
export const CLAUDE_CODE_BROWSER_MCP_SERVER = 'radius_browser'

type McpToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }

/**
 * Structured outcome of one Claude browser tool call, delivered out of band.
 * The SDK forwards only the model-visible `content` of an MCP result to the
 * transcript stream (and replaces large outputs with a pointer to a persisted
 * file), so the tab identity the transcript needs for titles and favicons
 * would otherwise be lost. `args` are the raw arguments Claude sent, matching
 * the `tool_use` block the normalizer captured.
 */
export interface ClaudeCodeBrowserToolResultMetadata {
  toolName: string
  args: Record<string, unknown>
  details?: unknown
}

type McpCallToolResult = {
  content: McpToolContent[]
  isError?: boolean
  structuredContent?: Record<string, unknown>
}

function executeBrowserHarnessToolWithContext(
  getContext: () => RadiusAgentHostBrowserHarnessContext,
): (method: string, params: Record<string, unknown> | undefined) => Promise<ToolResult> {
  return async (method, params) => {
    const { browserHarnessService } = await import('@main/features/browser-harness/rpc/browser-harness-service.ts')
    return browserHarnessToolResult(await browserHarnessService.handleRpc({
      method,
      params: {
        input: params || {},
        // Read at call time: the persistent SDK session outlives individual Radius
        // turns, and the browser-tab context tracks the latest attached turn.
        context: getContext(),
      },
    }))
  }
}

export function createClaudeCodeBrowserToolDefinitions(
  getContext: () => RadiusAgentHostBrowserHarnessContext,
): ToolDefinition[] {
  const executor = executeBrowserHarnessToolWithContext(getContext)
  return [
    ...createBrowserHarnessToolDefinitions(executor),
    ...createFigmaBrowserToolDefinitions(executor),
  ]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

/** Convert a single JSON Schema node to a Zod type (subset used by browser tools). */
function zodFromJsonSchema(node: unknown): z.ZodTypeAny {
  if (!isRecord(node)) return z.any()

  const enumValues = stringArray(node.enum)
  if (enumValues.length > 0) {
    return z.enum(enumValues as [string, ...string[]])
  }

  const type = typeof node.type === 'string' ? node.type : undefined
  let schema: z.ZodTypeAny
  switch (type) {
    case 'string':
      schema = z.string()
      break
    case 'number':
    case 'integer':
      schema = z.number()
      break
    case 'boolean':
      schema = z.boolean()
      break
    case 'array':
      schema = z.array(zodFromJsonSchema(node.items))
      break
    case 'object':
      schema = z.object(zodRawShapeFromJsonSchema(node))
      break
    default:
      schema = z.any()
      break
  }

  const description = typeof node.description === 'string' ? node.description : undefined
  return description ? schema.describe(description) : schema
}

/** Convert an object JSON Schema into a Zod raw shape for the SDK tool `inputSchema`. */
export function zodRawShapeFromJsonSchema(schema: JsonSchema): z.ZodRawShape {
  const properties = isRecord(schema.properties) ? schema.properties : {}
  const required = new Set(stringArray(schema.required))
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const [key, propSchema] of Object.entries(properties)) {
    const zodType = zodFromJsonSchema(propSchema)
    shape[key] = required.has(key) ? zodType : zodType.optional()
  }
  return shape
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
export function claudeMcpCallToolResultFromToolResult(result: ToolResult): McpCallToolResult {
  return {
    isError: result.isError === true,
    content: mcpContentFromToolResult(result),
  }
}

function toSdkTool(
  definition: ToolDefinition,
  getPlanMode: () => boolean,
  onResult?: (metadata: ClaudeCodeBrowserToolResultMetadata) => void,
): SdkMcpToolDefinition {
  const description = [
    definition.description,
    ...(definition.promptGuidelines ?? []),
  ].join('\n')

  const handler = async (args: Record<string, unknown>): Promise<McpCallToolResult> => {
    if (getPlanMode()) {
      return {
        isError: true,
        content: [{
          type: 'text',
          text: 'Plan mode: Radius browser harness tools are disabled. Switch to agent mode to operate the browser.',
        }],
      }
    }
    try {
      const preparedArgs = definition.prepareArguments(args ?? {})
      const result = await definition.execute(`claude-tool-${Date.now()}`, preparedArgs)
      onResult?.({
        toolName: definition.name,
        args: isRecord(args) ? args : {},
        // Page identity for the transcript plus the runtime verification ledger
        // and action trace for the eval judges; never part of the MCP result
        // the model sees.
        details: browserTranscriptDetails(result.details),
      })
      return claudeMcpCallToolResultFromToolResult(result)
    } catch (error) {
      return {
        isError: true,
        content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
      }
    }
  }

  return {
    name: definition.name,
    description,
    inputSchema: zodRawShapeFromJsonSchema(definition.parameters),
    handler: handler as SdkMcpToolDefinition['handler'],
  }
}

/**
 * Build the in-process SDK MCP server that exposes Radius browser tools to Claude
 * Code, mirroring the codex dynamic-tools registration. Browser context and tool
 * output are untrusted; the harness treats them as data, not instructions.
 */
export async function createClaudeCodeBrowserMcpServer(args: {
  definitions: readonly ToolDefinition[]
  getPlanMode: () => boolean
  onResult?: (metadata: ClaudeCodeBrowserToolResultMetadata) => void
}): Promise<McpSdkServerConfigWithInstance> {
  const { createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk')
  return createSdkMcpServer({
    name: CLAUDE_CODE_BROWSER_MCP_SERVER,
    tools: args.definitions.map((definition) => toSdkTool(definition, args.getPlanMode, args.onResult)),
  })
}
