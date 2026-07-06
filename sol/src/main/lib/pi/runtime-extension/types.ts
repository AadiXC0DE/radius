// Minimal types for the Pi runtime extension. The Pi CLI (`@earendil-works/pi-coding-agent`)
// loads this bundle as a CommonJS module and calls the default export with a host object that
// exposes `registerTool`, `setActiveTools`, and `on(event, handler)`. None of those types ship
// from the Pi package, so we describe the bare surface the extension actually touches.
//
// The tool contract itself (ToolDefinition and friends) is the harness-agnostic browser-use
// primitive; it lives in `lib/browser-use/types.ts` and is re-exported here because pi is one
// of its consumers. Relative import (not `@main/...`): this file is bundled standalone by
// `scripts/build-pi-runtime-extension.cjs`, which resolves no path aliases.

import type { ToolDefinition } from '../../browser-use/types.ts'

export type {
  JsonValue,
  JsonSchema,
  ToolContext,
  ToolUpdate,
  ToolResultContent,
  ToolResult,
  ToolDefinition,
} from '../../browser-use/types.ts'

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

// A single persisted session entry as exposed to extensions. We only read
// `customType` (present on custom-message entries), so the rest stays opaque.
export interface PiSessionEntry {
  type?: string
  customType?: string
}

// The subset of the Pi extension context the runtime extension reads. Pi passes
// this as the second handler argument; `sessionManager` is read-only.
export interface PiExtensionContext {
  sessionManager?: {
    getBranch?: (fromId?: string) => PiSessionEntry[]
    getEntries?: () => PiSessionEntry[]
  }
}

export type PiHandler<T = unknown> = (
  event: T,
  ctx?: PiExtensionContext,
) => Promise<unknown> | unknown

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
  // Rendered memory-summary developer instructions. The extension injects these
  // once into the conversation as a persistent custom message (see
  // injectMemorySummaryIfAbsent) instead of repeating them on every turn.
  memoryInstructions?: string
  browserHarness?: Record<string, unknown> | null
}
