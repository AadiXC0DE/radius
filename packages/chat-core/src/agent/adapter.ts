/**
 * Agent Adapter Interface
 * 
 * Defines the contract that all agent adapters must implement.
 * This enables plug-and-play support for different AI agents.
 */

import type { ChatMessageLike } from '@inspector/contracts'
import type {
  AgentEvent,
  AgentAdapterMeta,
  ToolKind,
} from './types'
import { reconcileText } from './reconcile-text'

// ============================================================================
// Adapter Interface
// ============================================================================

/**
 * Interface that all agent adapters must implement
 */
export interface AgentAdapter {
  /**
   * Metadata about this adapter
   */
  readonly meta: AgentAdapterMeta

  /**
   * Check if this adapter can handle a given raw event
   * Used for auto-detection when adapter type is unknown
   */
  canHandle(rawEvent: unknown): boolean

  /**
   * Normalize a raw event to the standard AgentEvent format
   */
  normalizeEvent(rawEvent: unknown): AgentEvent | null

  /**
   * Extract events from message parts
   * Returns the raw events that this adapter can process
   */
  extractRawEvents(messages: ChatMessageLike[]): unknown[]

  /**
   * Get the tool kind from a tool name/key
   */
  getToolKind(toolName: string): ToolKind

  /**
   * Get a human-readable label for a tool
   */
  getToolLabel(toolName: string, kind: ToolKind): string

  /**
   * Resolve the run ID from a raw event
   * Used for grouping events into runs
   */
  resolveRunId(rawEvent: unknown): string

  /**
   * Reconcile text content (handle streaming deltas)
   */
  reconcileText(previous: string, incoming: string): string
}

// ============================================================================
// Base Adapter Class
// ============================================================================

/**
 * Abstract base class with default implementations
 * Extend this to create new adapters with less boilerplate
 */
export abstract class BaseAgentAdapter implements AgentAdapter {
  abstract readonly meta: AgentAdapterMeta
  abstract canHandle(rawEvent: unknown): boolean
  abstract normalizeEvent(rawEvent: unknown): AgentEvent | null
  abstract extractRawEvents(messages: ChatMessageLike[]): unknown[]
  abstract resolveRunId(rawEvent: unknown): string

  /**
   * Fallback tool-kind detection. Concrete adapters typically maintain a
   * lookup table of their own tool names and call `super.getToolKind(toolName)`
   * for anything outside the table. This regex-based default catches common
   * naming conventions so unknown tools still classify reasonably.
   *
   * IMPORTANT: Uses **word-boundary** matching, NOT substring. Substring
   * matching falsely classifies MCP tools whose names contain words like
   * "edit" (e.g. `pencil_get_editor_state` — "editor" → "edit"), which then
   * cascades into:
   *   - the wrong UI label ("Editing" for an MCP tool)
   *   - the processor's `applyToolCallEvent` treating it as an edit tool
   *     (closing the interleaved-explore batch and rendering standalone)
   *   - `isImageProcessingEdit` suppressing its `completed` event so the
   *     spinner is stuck forever.
   */
  getToolKind(toolName: string): ToolKind {
    const lower = toolName.toLowerCase()
    if (/\b(grep|search)\b/.test(lower)) return 'grep'
    if (/\b(read|view)\b/.test(lower)) return 'read'
    if (/\b(edit|modify)\b/.test(lower)) return 'edit'
    if (/\b(write|create)\b/.test(lower)) return 'write'
    if (/\b(ls|list|dir)\b/.test(lower)) return 'ls'
    if (/\b(terminal|exec|run|shell|bash)\b/.test(lower)) return 'terminal'
    if (/\b(browser|web)\b/.test(lower)) return 'browser'
    return 'unknown'
  }

  /**
   * Default tool label generation
   */
  getToolLabel(toolName: string, kind: ToolKind): string {
    const labels: Record<ToolKind, string> = {
      grep: 'Searching',
      read: 'Reading',
      edit: 'Editing',
      write: 'Writing',
      ls: 'Listing',
      terminal: 'Running command',
      browser: 'Browsing',
      search: 'Searching',
      todos: 'Planning',
      subagent: 'Running subagent',
      compaction: 'Compacting context',
      skill: 'Loading skill',
      plan: 'Planning',
      question: 'Asking a question',
      unknown: toolName || 'Running tool',
    }
    return labels[kind]
  }

  /**
   * Default text reconciliation for streaming. Delegates to the shared helper
   * in `agent/reconcile-text.ts` so adapters, processors, and the streaming
   * service all share one implementation.
   */
  reconcileText(previous: string, incoming: string): string {
    return reconcileText(previous, incoming)
  }
}

// ============================================================================
// Adapter Factory Types
// ============================================================================

/**
 * Factory function type for creating adapters
 */
export type AgentAdapterFactory = () => AgentAdapter

/**
 * Options for the adapter registry
 */
export interface AdapterRegistryOptions {
  /** Default adapter to use when none is specified */
  defaultAdapterId?: string
}

