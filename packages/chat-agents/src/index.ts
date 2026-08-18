/**
 * @inspector/chat-agents
 *
 * Concrete renderer-side agent adapters for Cursor, Claude Code, Codex, and
 * OpenCode. Consumers register only the adapters they need at app startup
 * via `AgentAdapterRegistry.register(...)` or the `registerAllAgents`
 * convenience helper below.
 *
 * Browser-shell hosts that talk to a backend which always emits pre-normalized
 * `data-normalizedAgentEvent` chunks may not need any of these.
 *
 * NOTE: Radius does NOT use this package — its harnesses (claude-code, codex,
 * cursor) normalize in the main process onto canonical Radius events instead.
 * The only live consumer is the vendored electron-dev/browser-shell app,
 * which path-aliases `@inspector/chat-agents` into this workspace directory
 * (see its tsconfig.node.json / electron.vite.config.ts) for its
 * claude/codex/opencode runners and `registerAllAgents`. Don't delete these
 * adapters without migrating browser-shell off them first.
 */

import type { AgentAdapterRegistry } from '@inspector/chat-core'

export { CursorAgentAdapter, cursorAdapter } from './cursor'
export type { CursorAgentEvent } from './cursor'
export { ClaudeCodeAdapter, claudeCodeAdapter, CLAUDE_CODE_ADAPTER_ID } from './claude-code'
export { CodexAgentAdapter, codexAdapter } from './codex'
export { OpenCodeAgentAdapter, openCodeAdapter, OPENCODE_ADAPTER_ID } from './opencode'
export {
  createOpenCodeEventTranslator,
  type OpenCodeEventTranslator,
  type OpenCodeEventTranslatorOptions,
  type OpenCodeRawEvent,
  type SyntheticOpenCodeEvent,
} from './opencode-event-translator'
export {
  inferToolName,
  normalizeToolArgs,
  inferAndNormalizeTool,
} from './opencode-tool-normalization'

import { cursorAdapter } from './cursor'
import { claudeCodeAdapter } from './claude-code'
import { codexAdapter } from './codex'
import { openCodeAdapter } from './opencode'

/** Register all four built-in adapters with the chat-core registry. */
export function registerAllAgents(registry: typeof AgentAdapterRegistry): void {
  registry.register(cursorAdapter)
  registry.register(claudeCodeAdapter)
  registry.register(codexAdapter)
  registry.register(openCodeAdapter)
}
