import type {
  SDKCustomTool,
  SDKCustomToolContent,
  SDKCustomToolResult,
  SDKJsonValue,
} from '@cursor/sdk'
import {
  imageUrlFromToolContent,
  textFromToolResult,
} from '@main/lib/agent-runtime/browser-dynamic-tools.ts'
import { debugHarnessRuntime, warnHarnessRuntime } from '@main/lib/agent-runtime/harness-debug-log.ts'
import type { ToolDefinition, ToolResult, ToolResultContent } from '@main/lib/pi/runtime-extension/types.ts'

function imageContentFromToolContent(content: ToolResultContent): SDKCustomToolContent | null {
  const imageUrl = imageUrlFromToolContent(content)
  if (!imageUrl) return null
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(imageUrl)
  if (!match) return null
  return {
    type: 'image',
    mimeType: match[1],
    data: match[2],
  }
}

function cursorCustomToolResultFromToolResult(result: ToolResult): SDKCustomToolResult {
  const content: SDKCustomToolContent[] = []
  for (const item of result.content ?? []) {
    if (item.type === 'text' && typeof item.text === 'string') {
      content.push({ type: 'text', text: item.text })
      continue
    }
    const image = imageContentFromToolContent(item)
    if (image) content.push(image)
  }
  if (content.length === 0) {
    content.push({ type: 'text', text: textFromToolResult(result) })
  }
  return {
    content,
    ...(result.isError === true ? { isError: true } : {}),
    ...(result.details && typeof result.details === 'object' && !Array.isArray(result.details)
      ? { structuredContent: result.details as Record<string, SDKJsonValue> }
      : {}),
  }
}

export function cursorCustomToolsFromDefinitions(
  definitions: readonly ToolDefinition[],
  options: { planMode?: boolean } = {},
): Record<string, SDKCustomTool> {
  return Object.fromEntries(definitions.map((definition) => [
    definition.name,
    {
      description: [
        definition.description,
        ...(definition.promptGuidelines ?? []),
      ].join('\n'),
      inputSchema: definition.parameters as Record<string, SDKJsonValue>,
      execute: async (args, context) => {
        debugHarnessRuntime('cursor-agent:tool-execute-start', {
          toolName: definition.name,
          toolCallId: context.toolCallId || null,
          planMode: options.planMode === true,
        })
        if (options.planMode) {
          warnHarnessRuntime('cursor-agent:tool-execute-blocked-plan-mode', {
            toolName: definition.name,
            toolCallId: context.toolCallId || null,
          })
          return {
            content: [{
              type: 'text',
              text: 'Plan mode: Sol browser harness tools are disabled. Switch to agent mode to operate the browser.',
            }],
            isError: true,
          }
        }
        try {
          const preparedArgs = definition.prepareArguments(args ?? {})
          const result = await definition.execute(
            context.toolCallId || `cursor-tool-${Date.now()}`,
            preparedArgs,
          )
          debugHarnessRuntime('cursor-agent:tool-execute-result', {
            toolName: definition.name,
            toolCallId: context.toolCallId || null,
            isError: result.isError === true,
            contentCount: result.content?.length ?? 0,
          })
          return cursorCustomToolResultFromToolResult(result)
        } catch (error) {
          warnHarnessRuntime('cursor-agent:tool-execute-error', {
            toolName: definition.name,
            toolCallId: context.toolCallId || null,
            message: error instanceof Error ? error.message : String(error),
          })
          throw error
        }
      },
    } satisfies SDKCustomTool,
  ]))
}
