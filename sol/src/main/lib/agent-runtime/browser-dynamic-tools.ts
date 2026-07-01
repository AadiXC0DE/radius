import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'
import { browserHarnessToolResult, toolText } from '@main/lib/pi/runtime-extension/browser-harness/redaction.ts'
import {
  createBrowserHarnessToolDefinitions,
  createFigmaBrowserToolDefinitions,
} from '@main/lib/pi/runtime-extension/tools/browser-tool-factory.ts'
import type { ToolDefinition, ToolResult, ToolResultContent } from '@main/lib/pi/runtime-extension/types.ts'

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

export function createSolBrowserToolDefinitions(
  context: SolAgentHostBrowserHarnessContext,
): ToolDefinition[] {
  const executor = executeBrowserHarnessToolWithContext(context)
  return [
    ...createBrowserHarnessToolDefinitions(executor),
    ...createFigmaBrowserToolDefinitions(executor),
  ]
}

export function imageUrlFromToolContent(content: ToolResultContent): string | null {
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

export function textFromToolResult(result: ToolResult): string {
  const text = (result.content ?? [])
    .filter((content): content is ToolResultContent & { type: 'text'; text: string } =>
      content.type === 'text' && typeof content.text === 'string',
    )
    .map((content) => content.text)
    .join('\n')
    .trim()
  return text || toolText(result.details ?? result)
}
