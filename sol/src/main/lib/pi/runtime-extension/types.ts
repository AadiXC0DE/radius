// Minimal types for the Pi runtime extension. The Pi CLI (`@earendil-works/pi-coding-agent`)
// loads this bundle as a CommonJS module and calls the default export with a host object that
// exposes `registerTool`, `setActiveTools`, and `on(event, handler)`. None of those types ship
// from the Pi package, so we describe the bare surface the extension actually touches.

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

export interface PiToolCallEvent {
  toolName?: string
  name?: string
  input?: unknown
}

export interface PiContextEvent {
  messages: PiMessage[]
}

export interface PiBeforeProviderRequestEvent {
  payload: unknown
}

export interface PiPromptSkill {
  name: string
  description: string
  filePath: string
  baseDir?: string
  disableModelInvocation?: boolean
}

export interface PiBeforeAgentStartEvent {
  systemPrompt?: string
  systemPromptOptions?: {
    skills?: PiPromptSkill[]
  }
}

export interface PiMessage {
  role?: string
  customType?: string
  content?: unknown
}

export type PiHandler<T = unknown> = (event: T) => Promise<unknown> | unknown

export interface PiHost {
  registerTool(definition: ToolDefinition): void
  setActiveTools(names: string[]): void
  on(event: string, handler: PiHandler): void
}

export interface BlockedToolResult {
  block: true
  reason: string
}

export interface PiRuntimeOptions {
  chatMode?: 'agent' | 'plan'
  addCoAuthorTrailer?: boolean
  speed?: 'fast' | string
  selectedModel?: {
    provider?: string
    modelId?: string
    runtimeModelId?: string
    supportsPrioritySpeed?: boolean
  }
  purpose?: 'chat' | 'memory-consolidation' | 'title-generation'
  memoryRoot?: string
  browserHarness?: Record<string, unknown> | null
}
