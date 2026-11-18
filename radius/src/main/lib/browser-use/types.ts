// The harness-agnostic browser-use tool contract. Every agent harness (pi, codex,
// claude-code, cursor) consumes tool definitions in this shape and adapts them to its
// native channel: pi `registerTool`, codex app-server `dynamicTools`, the Claude Agent
// SDK's in-process MCP server, and cursor `customTools`. Nothing in this module may
// depend on a specific harness or on Electron main-process modules — the pi runtime
// extension bundles it into a child-process CJS artifact.

export type JsonValue =
  | null
  | string
  | number
  | boolean
  | JsonValue[]
  | { [key: string]: JsonValue }

export type JsonSchema = Record<string, unknown>

export interface ToolContext {
  model?: {
    provider?: string
    id?: string
    baseUrl?: string
  } & Record<string, unknown>
  /** A caller-resolved Responses endpoint for web_search, used as given. */
  hostedSearchTransport?: { url: string; modelId: string; headers: Record<string, string> }
}

export type ToolUpdate = (value: unknown) => void

export interface ToolResultContent {
  type: 'text' | 'image'
  text?: string
  data?: string
  mimeType?: string
}

export interface ToolResult {
  content: ToolResultContent[]
  details?: unknown
  isError?: boolean
}

export interface ToolDefinition {
  name: string
  label: string
  description: string
  promptSnippet?: string
  promptGuidelines?: string[]
  parameters: JsonSchema
  prepareArguments(input: unknown): Record<string, unknown>
  execute(
    toolCallId: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    onUpdate?: ToolUpdate,
    ctx?: ToolContext,
  ): Promise<ToolResult>
}
