/**
 * OpenCode Agent Adapter
 *
 * Adapter for the OpenCode SDK with Cerebras provider.
 * Normalizes OpenCode events to the standard AgentEvent format.
 * 
 * Supports OpenCode SDK tools with proper payload parsing for rich UI rendering.
 */

import type { ChatMessageLike } from '@inspector/contracts'
import { BaseAgentAdapter } from '@inspector/chat-core'
import type {
  AgentEvent,
  AgentAdapterMeta,
  AgentThinkingEvent,
  AgentAssistantEvent,
  AgentToolCallEvent,
  AgentResultEvent,
  AgentSystemEvent,
  AgentErrorEvent,
  ToolKind,
  ToolProtocol,
  ToolMetadata,
} from '@inspector/chat-core'
import { diffLines } from 'diff'

// ============================================================================
// Types
// ============================================================================

/**
 * OpenCode event format from the SDK
 */
interface OpenCodeEvent {
  // Common fields
  type: 'system' | 'assistant' | 'user' | 'result' | 'tool_call' | 'tool_result' | 'stream_event'
  subtype?: string
  session_id?: string
  uuid?: string
  inspector_run_id?: string
  
  // Timing fields - used for accurate duration calculations (e.g., thinking duration)
  timestamp_ms?: number

  // System event fields
  cwd?: string
  tools?: string[]
  model?: string

  // Assistant/User message fields
  message?: {
    id?: string
    model?: string
    role?: 'assistant' | 'user'
    content?: Array<OpenCodeContentBlock>
    usage?: {
      input_tokens?: number
      output_tokens?: number
    }
  }

  // Tool call fields
  tool_name?: string
  tool_call_id?: string
  tool_args?: Record<string, unknown>
  tool_result?: unknown
  is_error?: boolean

  // Result event fields
  duration_ms?: number
  result?: string

  // Stream delta fields
  delta?: string
  text?: string
  
  // Streaming output for tool calls (accumulated content during streaming)
  streaming_output?: string
}

/**
 * Content blocks in OpenCode messages
 * 
 * Supports interleaved thinking (thinking blocks between tool calls)
 * which is enabled via the interleaved-thinking-2025-05-14 beta header.
 */
type OpenCodeContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
  | { type: 'thinking'; thinking: string }
  | { type: 'reasoning'; reasoning: string } // Alternative format from some providers

// ============================================================================
// OpenCode Tool Types
// ============================================================================

/**
 * OpenCode tools mapped to ToolKind
 */
const OPENCODE_TOOL_NAME_TO_KIND: Record<string, ToolKind> = {
  // File reading
  'read': 'read',
  'read_file': 'read',
  // File writing
  'write': 'write',
  'write_file': 'write',
  // File editing
  'edit': 'edit',
  'edit_file': 'edit',
  'str_replace_editor': 'edit',
  'patch': 'edit',
  // File listing/finding
  'glob': 'ls',
  'list': 'ls',
  'ls': 'ls',
  'list_files': 'ls',
  // Searching
  'grep': 'grep',
  'search': 'grep',
  // Terminal operations
  'bash': 'terminal',
  'shell': 'terminal',
  'shelltoolcall': 'terminal',  // GLM 4.7 shell tool
  'exec': 'terminal',
  'run': 'terminal',
  // Web operations
  'webfetch': 'browser',
  'web_fetch': 'browser',
  'browser': 'browser',
  'web_search': 'search',
  // OpenCode special tools
  'skill': 'skill',
  'question': 'question',
  'todoread': 'todos',
  'todowrite': 'todos',
  'lsp': 'grep',
  // Task/subagent tool
  'task': 'subagent',
  // MCP (Model Context Protocol) tools
  // Note: MCP tools are detected by prefix pattern (mcp_, mcp__, mcp::) in isMcpTool()
  // These are fallback mappings for built-in MCP operations
  'listmcpresources': 'ls',
  'readmcpresource': 'read',
  'callmcptool': 'unknown',
  'fetchmcpresource': 'read',
}

/**
 * Labels for OpenCode tools
 */
const OPENCODE_TOOL_LABELS: Record<string, string> = {
  // File reading
  'read': 'Reading',
  'read_file': 'Reading',
  // File writing
  'write': 'Writing',
  'write_file': 'Writing',
  // File editing
  'edit': 'Editing',
  'edit_file': 'Editing',
  'str_replace_editor': 'Editing',
  'patch': 'Patching',
  // File listing/searching
  'glob': 'Finding files',
  'list': 'Listing',
  'ls': 'Listing',
  'list_files': 'Listing',
  'grep': 'Searching',
  'search': 'Searching',
  // Shell commands
  'bash': 'Running',
  'shell': 'Running',
  'shelltoolcall': 'Running command',  // GLM 4.7 shell tool
  'exec': 'Running',
  'run': 'Running',
  // Web
  'webfetch': 'Fetching',
  'web_fetch': 'Fetching',
  'browser': 'Fetching',
  'web_search': 'Searching web',
  // OpenCode special tools
  'skill': 'Loading skill',
  'question': 'Asking',
  'todoread': 'Reading todos',
  'todowrite': 'Writing todos',
  'lsp': 'LSP query',
  // Task/subagent
  'task': 'Running subagent',
  // MCP (Model Context Protocol) tools
  'listmcpresources': 'Listing MCP resources',
  'readmcpresource': 'Reading MCP resource',
  'callmcptool': 'Calling MCP tool',
  'fetchmcpresource': 'Fetching MCP resource',
}

/**
 * Fallback labels by tool kind
 */
const TOOL_KIND_LABELS: Record<ToolKind, string> = {
  grep: 'Searching',
  read: 'Reading',
  edit: 'Editing',
  write: 'Writing',
  ls: 'Listing',
  terminal: 'Running command',
  browser: 'Fetching',
  search: 'Searching',
  todos: 'Planning',
  subagent: 'Running subagent',
  compaction: 'Compacting context',
  skill: 'Loading skill',
  plan: 'Planning',
  question: 'Asking a question',
  unknown: 'Running tool',
}

// ============================================================================
// Adapter Implementation
// ============================================================================

/**
 * Adapter identifier constant for deterministic detection
 */
export const OPENCODE_ADAPTER_ID = 'opencode' as const

export class OpenCodeAgentAdapter extends BaseAgentAdapter {
  readonly meta: AgentAdapterMeta = {
    id: 'opencode',
    name: 'OpenCode',
    description: 'Adapter for OpenCode SDK with Cerebras provider',
    version: '1.0.0',
  }

  /**
   * Track tool info by call ID for proper result association
   */
  private toolInfoByCallId = new Map<string, { name: string; args: Record<string, unknown> }>()

  /**
   * Check if this adapter can handle a raw event
   * 
   * Detection priority:
   * 1. Explicit __adapter field (100% reliable)
   * 2. OpenCode-specific event structure
   * 3. Session ID with valid type combination
   */
  canHandle(rawEvent: unknown): boolean {
    if (!rawEvent || typeof rawEvent !== 'object') {
      return false
    }

    const evt = rawEvent as Record<string, unknown>

    // PRIORITY 1: Explicit adapter identifier
    if (evt.__adapter === OPENCODE_ADAPTER_ID) {
      return true
    }

    // PRIORITY 2: OpenCode-specific fields
    // Check for OpenCode-specific event types
    const type = evt.type as string | undefined
    if (type === 'tool_call' || type === 'tool_result' || type === 'stream_event') {
      // These are OpenCode-specific event types
      if (evt.tool_name || evt.tool_call_id || evt.delta || evt.text) {
        return true
      }
    }

    // PRIORITY 3: inspector_run_id starting with 'opencode-run-' or containing the pattern
    if (typeof evt.inspector_run_id === 'string' && 
        (evt.inspector_run_id.startsWith('opencode-run-') || evt.inspector_run_id.includes('-'))) {
      // Check if this has OpenCode-specific fields
      if (evt.session_id || type === 'stream_event' || type === 'tool_call' || type === 'tool_result') {
        return true
      }
    }

    return false
  }

  /**
   * Extract raw events from messages
   */
  extractRawEvents(messages: ChatMessageLike[]): OpenCodeEvent[] {
    const events: OpenCodeEvent[] = []

    for (const message of messages) {
      for (const part of message.parts) {
        if (part.type === 'data-normalizedAgentEvent' && 'data' in part) {
          const data = part.data as OpenCodeEvent
          if (this.canHandle(data)) {
            events.push(data)
          }
        } else if (part.type === 'data-agentEvent' && 'data' in part) {
          const data = part.data as OpenCodeEvent
          if (this.canHandle(data)) {
            events.push(data)
          }
        }
      }
    }

    return events
  }

  /**
   * Resolve the run ID from an OpenCode event
   */
  resolveRunId(rawEvent: unknown): string {
    const evt = rawEvent as Record<string, unknown>
    if (typeof evt.inspector_run_id === 'string') {
      return evt.inspector_run_id
    }
    const openCodeEvt = rawEvent as OpenCodeEvent
    return openCodeEvt.session_id ?? 'default'
  }

  /**
   * Normalize an OpenCode event to the standard format
   */
  normalizeEvent(rawEvent: unknown): AgentEvent | null {
    if (!this.canHandle(rawEvent)) return null

    const evt = rawEvent as OpenCodeEvent
    const runId = this.resolveRunId(evt)
    
    // Extract timestamp from event - use timestamp_ms if provided, otherwise use current time
    // This is critical for accurate duration calculations (e.g., thinking duration)
    const timestampMs = evt.timestamp_ms ?? Date.now()

    let result: AgentEvent | null = null
    
    switch (evt.type) {
      case 'system':
        result = this.normalizeSystemEvent(evt, runId)
        break

      case 'assistant':
        result = this.normalizeAssistantEvent(evt, runId)
        break

      case 'user':
        result = this.normalizeUserEvent(evt, runId)
        break

      case 'tool_call':
        result = this.normalizeToolCallEvent(evt, runId)
        break

      case 'tool_result':
        result = this.normalizeToolResultEvent(evt, runId)
        break

      case 'result':
        result = this.normalizeResultEvent(evt, runId)
        break

      case 'stream_event':
        result = this.normalizeStreamEvent(evt, runId)
        break

      default:
        result = {
          type: 'unknown',
          runId,
          originalType: evt.type,
          raw: evt,
        }
    }
    
    // Add timestamp to all normalized events
    if (result) {
      result.timestampMs = timestampMs
    }
    
    return result
  }

  /**
   * Check if a tool name is an MCP tool
   * OpenCode MCP tools can have these formats:
   * - mcp_{serverId}_{toolName} (single underscore)
   * - mcp__{serverId}__{toolName} (double underscore)
   * - CallMcpTool (built-in wrapper)
   * - ListMcpResources, ReadMcpResource, FetchMcpResource (built-in)
   */
  private isMcpTool(toolName: string): boolean {
    const lower = toolName.toLowerCase()
    return lower.startsWith('mcp_') || 
           lower.startsWith('mcp__') ||
           lower === 'callmcptool' ||
           lower === 'listmcpresources' ||
           lower === 'readmcpresource' ||
           lower === 'fetchmcpresource'
  }

  /**
   * Parse MCP tool name into server and tool components
   * Returns null if not an MCP tool
   */
  private parseMcpToolName(toolName: string): { serverId: string; mcpToolName: string } | null {
    if (!this.isMcpTool(toolName)) return null

    const lower = toolName.toLowerCase()
    
    // Handle built-in MCP tools
    if (lower === 'callmcptool') {
      return { serverId: 'MCP', mcpToolName: 'tool_call' }
    }
    if (lower === 'listmcpresources') {
      return { serverId: 'MCP', mcpToolName: 'list_resources' }
    }
    if (lower === 'readmcpresource') {
      return { serverId: 'MCP', mcpToolName: 'read_resource' }
    }
    if (lower === 'fetchmcpresource') {
      return { serverId: 'MCP', mcpToolName: 'fetch_resource' }
    }
    
    // Parse mcp_{serverId}_{toolName} or mcp__{serverId}__{toolName}
    if (toolName.includes('__')) {
      const parts = toolName.split('__')
      if (parts.length >= 3 && parts[0].toLowerCase() === 'mcp') {
        return {
          serverId: parts[1],
          mcpToolName: parts.slice(2).join('_'),
        }
      }
    }
    
    if (toolName.includes('_')) {
      const parts = toolName.split('_')
      if (parts.length >= 3 && parts[0].toLowerCase() === 'mcp') {
        return {
          serverId: parts[1],
          mcpToolName: parts.slice(2).join('_'),
        }
      }
    }
    
    return { serverId: 'mcp', mcpToolName: toolName }
  }

  /**
   * Get tool kind from OpenCode tool name
   * Handles GLM 4.7 naming like "shellToolCall" -> "shell"
   */
  getToolKind(toolName: string): ToolKind {
    // MCP tools are handled specially by the UI's detectToolType
    // Return 'unknown' here so the UI can route them to McpView
    if (this.isMcpTool(toolName)) {
      return 'unknown'
    }
    let lower = toolName.toLowerCase()
    // Strip ToolCall suffix for GLM 4.7 compatibility (e.g., shellToolCall -> shell)
    if (lower.endsWith('toolcall')) {
      lower = lower.replace(/toolcall$/, '')
    }
    return OPENCODE_TOOL_NAME_TO_KIND[lower] ?? super.getToolKind(toolName)
  }

  /**
   * Determine the tool protocol from tool name
   */
  private getToolProtocol(toolName: string): ToolProtocol {
    const lower = toolName.toLowerCase()
    
    // MCP tools (direct or via wrapper)
    if (this.isMcpTool(toolName)) {
      // Built-in MCP wrappers are opencode_wrapper protocol
      if (lower === 'callmcptool' || lower === 'fetchmcpresource' || 
          lower === 'listmcpresources' || lower === 'readmcpresource') {
        return 'opencode_wrapper'
      }
      // Direct MCP calls (mcp_server_tool format)
      return 'mcp'
    }
    
    // Shell/bash tools
    if (lower === 'bash' || lower === 'shell' || lower === 'exec' || lower === 'run') {
      return 'bash'
    }
    
    // Web/browser tools
    if (lower === 'webfetch' || lower === 'web_fetch' || lower === 'browser' || 
        lower === 'web_search' || lower === 'websearch') {
      return 'web'
    }
    
    // All other OpenCode tools are native
    return 'native'
  }

  /**
   * Determine if a tool call is explore-like (should be grouped in interleaved batches)
   * 
   * Explore-like tools are read-only operations that gather information:
   * - Read, grep, search, ls/glob operations
   * - Bash commands that only read (ls, cat, find, etc.)
   * - MCP tools (fetching external data)
   * - Task tools with subagent_type: "Explore"
   */
  private isExploreLikeTool(toolName: string, kind: ToolKind, args?: Record<string, unknown>): boolean {
    const lower = toolName.toLowerCase()
    
    // MCP tools are exploratory (fetching external data)
    if (this.isMcpTool(toolName)) {
      return true
    }
    
    // Read-only tool kinds (`skill` keeps the explore-like batching it had
    // when it was classified as a plain `read`)
    if (kind === 'read' || kind === 'grep' || kind === 'ls' || kind === 'search' || kind === 'skill') {
      return true
    }
    
    // Task tool with Explore subagent type
    if (lower === 'task') {
      const subagentType = args?.subagent_type as string | undefined
      if (subagentType?.toLowerCase() === 'explore') {
        return true
      }
    }
    
    // Bash/shell commands that are explore-like
    // Also handle GLM 4.7's shelltoolcall
    const normalizedLower = lower.endsWith('toolcall') ? lower.replace(/toolcall$/, '') : lower
    if (normalizedLower === 'bash' || normalizedLower === 'shell' || normalizedLower === 'exec' || normalizedLower === 'run') {
      const command = (args?.command ?? '') as string
      // Check for read-only bash patterns
      // Match commands at start OR after && or ; (e.g., "cd /path && ls -la")
      const explorePatterns = [
        /(?:^|&&\s*|;\s*)\s*ls\b/,           // ls commands
        /(?:^|&&\s*|;\s*)\s*find\b/,         // find commands
        /(?:^|&&\s*|;\s*)\s*tree\b/,         // tree commands
        /(?:^|&&\s*|;\s*)\s*cat\b/,          // cat for viewing files
        /(?:^|&&\s*|;\s*)\s*head\b/,         // head for viewing file beginnings
        /(?:^|&&\s*|;\s*)\s*tail\b/,         // tail for viewing file ends
        /(?:^|&&\s*|;\s*)\s*wc\b/,           // word count
        /(?:^|&&\s*|;\s*)\s*file\b/,         // file type detection
        /(?:^|&&\s*|;\s*)\s*stat\b/,         // file statistics
        /(?:^|&&\s*|;\s*)\s*du\b/,           // disk usage
        /(?:^|&&\s*|;\s*)\s*df\b/,           // disk free
        /(?:^|&&\s*|;\s*)\s*grep\b/,         // grep searches
        /(?:^|&&\s*|;\s*)\s*rg\b/,           // ripgrep searches
        /(?:^|&&\s*|;\s*)\s*pwd\b/,          // current directory
      ]
      if (explorePatterns.some(pattern => pattern.test(command))) {
        return true
      }
    }
    
    return false
  }

  /**
   * Build complete tool metadata for a tool call
   */
  private buildToolMetadata(
    toolName: string,
    kind: ToolKind,
    args?: Record<string, unknown>
  ): ToolMetadata {
    const protocol = this.getToolProtocol(toolName)
    const isExploreLike = this.isExploreLikeTool(toolName, kind, args)

    const metadata: ToolMetadata = {
      kind,
      protocol,
      isExploreLike,
      // This adapter emits AgentEvents directly (no canonical projection),
      // so provenance is stamped here instead of backfilled from the event
      // source at the hydration chokepoint.
      provider: 'opencode',
    }
    
    // Add MCP info if this is an MCP tool
    if (protocol === 'mcp' || protocol === 'opencode_wrapper') {
      const lower = toolName.toLowerCase()
      
      // For CallMcpTool wrapper, extract from args
      if (lower === 'callmcptool' && args) {
        const server = args.server as string | undefined
        const name = (args.toolName ?? args.name) as string | undefined
        if (server && name) {
          metadata.mcp = { serverId: server, toolName: name }
        }
      }
      // For FetchMcpResource wrapper
      else if (lower === 'fetchmcpresource' && args) {
        const server = args.server as string | undefined
        const uri = args.uri as string | undefined
        if (server) {
          metadata.mcp = { serverId: server, toolName: uri ?? 'fetch_resource' }
        }
      }
      // For direct MCP tools (mcp_server_tool format)
      else {
        const parsed = this.parseMcpToolName(toolName)
        if (parsed) {
          metadata.mcp = { serverId: parsed.serverId, toolName: parsed.mcpToolName }
        }
      }
    }
    
    // Add command for bash/shell tools
    if (protocol === 'bash' && args) {
      const command = (args.command ?? args.cmd ?? '') as string
      if (command) {
        metadata.command = command
      }
    }
    
    return metadata
  }

  /**
   * Get tool label for OpenCode tools
   * Handles GLM 4.7 naming like "shellToolCall" -> "shell"
   */
  getToolLabel(toolName: string, kind: ToolKind): string {
    let lower = toolName.toLowerCase()
    
    // For MCP tools, generate a descriptive label
    if (this.isMcpTool(toolName)) {
      const parsed = this.parseMcpToolName(toolName)
      if (parsed) {
        // Format: "toolName:serverName" (e.g., "list_teams:vercel")
        return `${parsed.mcpToolName}:${parsed.serverId}`
      }
      return OPENCODE_TOOL_LABELS[lower] ?? 'MCP Tool'
    }
    
    // Strip ToolCall suffix for GLM 4.7 compatibility (e.g., shellToolCall -> shell)
    if (lower.endsWith('toolcall')) {
      lower = lower.replace(/toolcall$/, '')
    }
    
    if (OPENCODE_TOOL_LABELS[lower]) {
      return OPENCODE_TOOL_LABELS[lower]
    }
    return TOOL_KIND_LABELS[kind] ?? toolName ?? 'Running tool'
  }

  /**
   * Format an MCP tool name for UI detection
   * Ensures the tool name follows a pattern that isMcpTool() in helpers.ts can detect
   */
  private formatMcpToolName(toolName: string, args?: Record<string, unknown>): string {
    // If args contain server/name info (like CallMcpTool wrapper), use those
    if (args) {
      const server = args.server as string | undefined
      const name = (args.toolName ?? args.name) as string | undefined
      if (server && name) {
        // Format: mcp__{server}__{name} (double underscore for compatibility)
        return `mcp__${server}__${name}`
      }
    }
    
    // If already in MCP format, return as-is
    if (this.isMcpTool(toolName)) {
      return toolName
    }
    
    return toolName
  }

  // ============================================================================
  // Private Normalization Methods
  // ============================================================================

  private normalizeSystemEvent(
    evt: OpenCodeEvent,
    runId: string
  ): AgentSystemEvent | null {
    // Don't show system init messages in the UI
    if (evt.subtype === 'init') {
      return null
    }

    if (evt.subtype === 'compacting') {
      return {
        type: 'system',
        runId,
        level: 'info',
        message: '[compacting]',
        raw: evt,
      }
    }
    
    return {
      type: 'system',
      runId,
      level: 'info',
      message: `OpenCode session started`,
      raw: evt,
    }
  }

  private normalizeAssistantEvent(
    evt: OpenCodeEvent,
    runId: string
  ): AgentAssistantEvent | AgentToolCallEvent | AgentThinkingEvent | null {
    const content = evt.message?.content

    // Handle thinking subtype
    if (evt.subtype === 'thinking') {
      const thinkingContent = content?.find((b): b is { type: 'thinking'; thinking: string } => b.type === 'thinking')
      if (thinkingContent) {
        return {
          type: 'thinking',
          subtype: 'delta',
          runId,
          text: thinkingContent.thinking,
          raw: evt,
        }
      }
    }

    // Handle delta/streaming text
    if (evt.delta || evt.text) {
      const text = evt.delta ?? evt.text ?? ''
      return {
        type: 'assistant',
        runId,
        text,
        modelCallId: evt.message?.id ?? evt.uuid,
        isFinal: false,
        raw: evt,
      }
    }

    if (!content || content.length === 0) return null

    // Process content blocks
    for (const block of content) {
      if (block.type === 'text') {
        return {
          type: 'assistant',
          runId,
          text: block.text,
          modelCallId: evt.message?.id ?? evt.uuid,
          isFinal: !!evt.message?.usage,
          raw: evt,
        }
      } else if (block.type === 'tool_use') {
        return this.normalizeToolUse(evt, runId, block)
      } else if (block.type === 'thinking') {
        return {
          type: 'thinking',
          subtype: 'delta',
          runId,
          text: block.thinking,
          raw: evt,
        }
      } else if (block.type === 'reasoning') {
        // Handle reasoning blocks (alternative format for interleaved thinking)
        return {
          type: 'thinking',
          subtype: 'delta',
          runId,
          text: (block as { reasoning: string }).reasoning,
          raw: evt,
        }
      }
    }

    return null
  }

  private normalizeUserEvent(
    evt: OpenCodeEvent,
    runId: string
  ): AgentToolCallEvent | AgentErrorEvent | null {
    const content = evt.message?.content
    if (!content || content.length === 0) return null

    for (const block of content) {
      if (block.type === 'tool_result') {
        return this.normalizeToolResult(evt, runId, block)
      }
    }

    return null
  }

  private normalizeToolCallEvent(
    evt: OpenCodeEvent,
    runId: string
  ): AgentToolCallEvent | null {
    let toolName = evt.tool_name ?? 'unknown'
    const callId = evt.tool_call_id ?? `opencode-tool-${Date.now()}`
    const args = evt.tool_args ?? {}
    
    // Check if this is an MCP tool and format the name appropriately
    // This ensures the UI's isMcpTool() can detect it
    if (this.isMcpTool(toolName) || toolName.toLowerCase() === 'callmcptool') {
      toolName = this.formatMcpToolName(toolName, args)
    }
    
    const kind = this.getToolKind(toolName)
    const label = this.getToolLabel(toolName, kind)
    
    // Build structured tool metadata
    const toolMetadata = this.buildToolMetadata(toolName, kind, args)
    
    // Store tool info for result association
    this.toolInfoByCallId.set(callId, { name: toolName, args })

    // Handle streaming subtype - tool is actively generating content
    if (evt.subtype === 'streaming') {
      // For streaming events, include the delta content as streamingOutput
      const streamingOutput = evt.delta ?? evt.text ?? ''
      
      return {
        type: 'tool_call',
        subtype: 'streaming',
        runId,
        callId,
        toolName,
        toolLabel: label,
        args,
        streamingOutput,
        tool: toolMetadata,
        raw: evt,
      }
    }
    
    // Handle label_update subtype - update the tool's label with a better description
    if (evt.subtype === 'label_update') {
      // Get the new description from args
      const newDescription = args?.description as string || label
      
      return {
        type: 'tool_call',
        subtype: 'label_update',
        runId,
        callId,
        toolName,
        toolLabel: newDescription,
        args,
        tool: toolMetadata,
        raw: evt,
      }
    }
    
    // Handle thinking_delta subtype - child session thinking text for Task tools
    if (evt.subtype === 'thinking_delta') {
      const thinkingDelta = evt.delta ?? evt.text ?? ''
      
      return {
        type: 'tool_call',
        subtype: 'thinking_delta',
        runId,
        callId,
        toolName,
        toolLabel: label,
        args,
        thinkingDelta,
        tool: toolMetadata,
        raw: evt,
      }
    }
    
    // Handle text_delta subtype - child session text for Task tools
    if (evt.subtype === 'text_delta') {
      const textDelta = evt.delta ?? evt.text ?? ''
      
      return {
        type: 'tool_call',
        subtype: 'text_delta',
        runId,
        callId,
        toolName,
        toolLabel: label,
        args,
        textDelta,
        tool: toolMetadata,
        raw: evt,
      }
    }

    // Handle pending subtype - synthetic event the runner emits when an
    // OpenCode permission prompt is awaiting user decision. The runner
    // smuggles the `permissionRequest` block in `tool_args` so this
    // normalizer doesn't need to know about the side-channel shape.
    if (evt.subtype === 'pending') {
      const permissionRequest = (args as { permissionRequest?: unknown }).permissionRequest
      const validRequest =
        permissionRequest && typeof permissionRequest === 'object'
          ? (permissionRequest as AgentToolCallEvent['permissionRequest'])
          : undefined
      const { permissionRequest: _strip, ...visibleArgs } = args as Record<string, unknown>
      return {
        type: 'tool_call',
        subtype: 'pending',
        runId,
        callId,
        toolName,
        toolLabel: label,
        args: visibleArgs,
        tool: toolMetadata,
        requiresApproval: validRequest != null,
        permissionRequest: validRequest,
        raw: evt,
      }
    }

    if (evt.subtype === 'cancelled') {
      return {
        type: 'tool_call',
        subtype: 'cancelled',
        runId,
        callId,
        toolName,
        toolLabel: label,
        args,
        tool: toolMetadata,
        raw: evt,
      }
    }

    return {
      type: 'tool_call',
      subtype: 'started',
      runId,
      callId,
      toolName,
      toolLabel: label,
      args,
      tool: toolMetadata,
      raw: evt,
    }
  }

  private normalizeToolResultEvent(
    evt: OpenCodeEvent,
    runId: string
  ): AgentToolCallEvent {
    const callId = evt.tool_call_id ?? `opencode-result-${Date.now()}`
    const toolInfo = this.toolInfoByCallId.get(callId)
    let toolName = evt.tool_name ?? toolInfo?.name ?? 'unknown'
    
    // Get args from the event or stored tool info
    const args = evt.tool_args ?? toolInfo?.args ?? {}
    
    // Check if this is an MCP tool and format the name appropriately
    if (this.isMcpTool(toolName) || toolName.toLowerCase() === 'callmcptool') {
      toolName = this.formatMcpToolName(toolName, args)
    }
    
    const kind = this.getToolKind(toolName)
    const label = this.getToolLabel(toolName, kind)
    
    // Build structured tool metadata
    const toolMetadata = this.buildToolMetadata(toolName, kind, args)

    if (evt.is_error) {
      // Return a completed tool call with error info instead of a standalone error event.
      // This lets the tool view (e.g. EditView) display the error state inline,
      // avoiding a redundant "Provider error" banner in the UI.
      const errorMessage = typeof evt.tool_result === 'string' ? evt.tool_result : 'Tool execution failed'
      return {
        type: 'tool_call',
        subtype: 'completed',
        runId,
        callId,
        toolName,
        toolLabel: label,
        args,
        result: { error: { message: errorMessage } },
        tool: toolMetadata,
        raw: {
          type: evt.type,
          tool_name: evt.tool_name,
          tool_call_id: evt.tool_call_id,
          is_error: evt.is_error,
          tool_result: errorMessage,
        },
      }
    }

    // Structure the result for UI compatibility based on tool kind.
    // Strip the GLM 4.7 `*ToolCall` suffix so e.g. `webfetchtoolcall`
    // routes to the same branch as `webfetch`. Mirrors `getToolKind`.
    const toolNameLowerRaw = toolName.toLowerCase()
    const toolNameLower = toolNameLowerRaw.endsWith('toolcall')
      ? toolNameLowerRaw.replace(/toolcall$/, '')
      : toolNameLowerRaw
    let result: Record<string, unknown>
    const rawResult = evt.tool_result
    const resultStr = typeof rawResult === 'string' ? rawResult : JSON.stringify(rawResult)
    
    if (toolNameLower === 'bash' || toolNameLower === 'shell' || toolNameLower === 'exec' || toolNameLower === 'run') {
      // Shell tools - UI expects { success: { output: '...', exitCode: 0, command: '...' } }
      result = {
        success: {
          output: resultStr,
          stdout: resultStr, // BashLsView looks for stdout
          exitCode: 0,
          command: args.command || args.cmd || '',
        }
      }
    } else if (toolNameLower === 'read' || toolNameLower === 'skill' || toolNameLower === 'todoread') {
      // Read tools - UI expects { success: { content: '...' } }
      result = {
        success: {
          content: resultStr,
        }
      }
    } else if (toolNameLower === 'write' || toolNameLower === 'todowrite') {
      // Write tools - UI expects { success: { path: '...', content: '...' } }
      // For new files, show the content as a diff with all lines added
      const content = (args.content as string) || resultStr
      const filePath = args.path || args.filePath || args.file_path || ''
      
      // Generate a diff showing all lines as additions (new file)
      const diffString = this.generateDiff('', content, filePath as string)
      const linesAdded = content.split('\n').length
      
      result = {
        success: {
          path: filePath,
          content,
          diffString,
          diff: diffString,
          linesAdded,
          linesRemoved: 0,
          newFile: true,
        }
      }
    } else if (toolNameLower === 'edit' || toolNameLower === 'patch' || toolNameLower === 'str_replace_editor') {
      // Edit tools - generate diff from old_string and new_string
      const oldString = (args.old_string as string) || ''
      const newString = (args.new_string as string) || ''
      const filePath = args.path || args.filePath || args.file_path || ''
      
      // Generate a unified diff representation
      const diffString = this.generateDiff(oldString, newString, filePath as string)
      const oldLines = oldString.split('\n').length
      const newLines = newString.split('\n').length
      
      result = {
        success: {
          path: filePath,
          content: resultStr,
          diffString,
          diff: diffString,
          linesAdded: Math.max(0, newLines - oldLines),
          linesRemoved: Math.max(0, oldLines - newLines),
          oldContent: oldString,
          newContent: newString,
        }
      }
    } else if (toolNameLower === 'list' || toolNameLower === 'ls' || toolNameLower === 'glob') {
      // List/glob tools — provide string content for plain renderers and a
      // line-split files array for richer file-tree views.
      const filesArr = Array.isArray(rawResult)
        ? rawResult
        : resultStr.split('\n').filter(Boolean)
      result = {
        success: {
          files: filesArr,
          content: resultStr,
          output: resultStr,
        }
      }
    } else if (toolNameLower === 'grep' || toolNameLower === 'ripgrep' || toolNameLower === 'search') {
      // Search tools
      result = {
        success: {
          matches: rawResult,
          content: resultStr,
          output: resultStr,
          query: (args.pattern ?? args.query ?? '') as string,
        }
      }
    } else if (toolNameLower === 'webfetch' || toolNameLower === 'web_fetch' || toolNameLower === 'browser') {
      // Web fetch tools — include `response` and `body` aliases since
      // chat-ui's WebFetchToolView reads either.
      result = {
        success: {
          content: resultStr,
          response: resultStr,
          body: resultStr,
          url: (args.url ?? '') as string,
        }
      }
    } else if (toolNameLower === 'websearch' || toolNameLower === 'web_search') {
      // Web search tools — chat-ui's WebSearchToolView reads `success.results`
      // as an array. The OpenCode webSearch tool returns a JSON string.
      let parsed: unknown = rawResult
      if (typeof rawResult === 'string') {
        try {
          parsed = JSON.parse(rawResult)
        } catch {
          parsed = rawResult
        }
      }
      const results = Array.isArray(parsed)
        ? parsed
        : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { results?: unknown }).results))
          ? (parsed as { results: unknown[] }).results
          : []
      result = {
        success: {
          results,
          query: (args.query ?? '') as string,
          content: resultStr,
        }
      }
    } else if (toolNameLower === 'lsp') {
      // OpenCode LSP / language-server tool
      result = {
        success: {
          content: resultStr,
        }
      }
    } else if (this.isMcpTool(toolName)) {
      // MCP tools - format result for McpView
      // McpView expects: { success: [...] } with content array or { success: { content: [...] } }
      // Parse the result to match MCP response format
      let mcpContent: unknown[] = []
      
      if (typeof rawResult === 'object' && rawResult !== null) {
        // If result has a content array (standard MCP format)
        if (Array.isArray((rawResult as Record<string, unknown>).content)) {
          mcpContent = (rawResult as { content: unknown[] }).content
        }
        // If result is already an array
        else if (Array.isArray(rawResult)) {
          mcpContent = rawResult
        }
        // Otherwise wrap in a text content block
        else {
          mcpContent = [{ type: 'text', text: resultStr }]
        }
      } else if (typeof rawResult === 'string') {
        mcpContent = [{ type: 'text', text: rawResult }]
      } else {
        mcpContent = [{ type: 'text', text: resultStr }]
      }
      
      result = {
        success: mcpContent,
      }
    } else {
      // Default structure
      result = { success: rawResult }
    }

    return {
      type: 'tool_call',
      subtype: 'completed',
      runId,
      callId,
      toolName,
      toolLabel: label,
      args,
      result,
      tool: toolMetadata,
      raw: {
        type: evt.type,
        tool_name: evt.tool_name,
        tool_call_id: evt.tool_call_id,
        is_error: evt.is_error,
      },
    }
  }

  private normalizeResultEvent(
    evt: OpenCodeEvent,
    runId: string
  ): AgentResultEvent | AgentErrorEvent {
    if (evt.is_error && evt.result) {
      return {
        type: 'error',
        runId,
        message: evt.result,
        raw: evt,
      }
    }
    
    return {
      type: 'result',
      runId,
      exitCode: evt.is_error ? 1 : 0,
      raw: evt,
    }
  }

  private normalizeStreamEvent(
    evt: OpenCodeEvent,
    runId: string
  ): AgentAssistantEvent | null {
    const text = evt.delta ?? evt.text
    if (!text) return null

    return {
      type: 'assistant',
      runId,
      text,
      modelCallId: evt.uuid,
      isFinal: false,
      raw: evt,
    }
  }

  private normalizeToolUse(
    evt: OpenCodeEvent,
    runId: string,
    toolUse: Extract<OpenCodeContentBlock, { type: 'tool_use' }>
  ): AgentToolCallEvent {
    let toolName = toolUse.name
    const args = toolUse.input
    
    // Check if this is an MCP tool and format the name appropriately
    if (this.isMcpTool(toolName) || toolName.toLowerCase() === 'callmcptool') {
      toolName = this.formatMcpToolName(toolName, args)
    }
    
    const kind = this.getToolKind(toolName)
    const label = this.getToolLabel(toolName, kind)
    
    // Build structured tool metadata
    const toolMetadata = this.buildToolMetadata(toolName, kind, args)
    
    // Store tool info for when we receive the result
    this.toolInfoByCallId.set(toolUse.id, {
      name: toolName,
      args,
    })

    return {
      type: 'tool_call',
      subtype: 'started',
      runId,
      callId: toolUse.id,
      toolName,
      toolLabel: label,
      args,
      tool: toolMetadata,
      raw: evt,
    }
  }

  private normalizeToolResult(
    evt: OpenCodeEvent,
    runId: string,
    toolResult: Extract<OpenCodeContentBlock, { type: 'tool_result' }>
  ): AgentToolCallEvent {
    const toolInfo = this.toolInfoByCallId.get(toolResult.tool_use_id)
    let toolName = toolInfo?.name ?? 'unknown'
    const args = toolInfo?.args ?? {}
    
    // Check if this is an MCP tool and format the name appropriately
    if (this.isMcpTool(toolName) || toolName.toLowerCase() === 'callmcptool') {
      toolName = this.formatMcpToolName(toolName, args)
    }
    
    const kind = this.getToolKind(toolName)
    const label = this.getToolLabel(toolName, kind)
    
    // Build structured tool metadata
    const toolMetadata = this.buildToolMetadata(toolName, kind, args)

    if (toolResult.is_error) {
      // Return a completed tool call with error info instead of a standalone error event.
      // This lets the tool view (e.g. EditView) display the error state inline,
      // avoiding a redundant "Provider error" banner in the UI.
      const errorMessage = toolResult.content || 'Tool execution failed'
      return {
        type: 'tool_call',
        subtype: 'completed',
        runId,
        callId: toolResult.tool_use_id,
        toolName,
        toolLabel: label,
        args,
        result: { error: { message: errorMessage } },
        tool: toolMetadata,
        raw: { type: evt.type, tool_name: evt.tool_name, is_error: true, tool_result: errorMessage },
      }
    }

    // Format result based on whether this is an MCP tool
    let result: { success: unknown }
    if (this.isMcpTool(toolName)) {
      // MCP tools - format for McpView
      // Try to parse content as JSON for structured MCP responses
      let mcpContent: unknown[] = []
      try {
        const parsed = JSON.parse(toolResult.content)
        if (Array.isArray(parsed)) {
          mcpContent = parsed
        } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.content)) {
          mcpContent = parsed.content
        } else {
          mcpContent = [{ type: 'text', text: toolResult.content }]
        }
      } catch {
        mcpContent = [{ type: 'text', text: toolResult.content }]
      }
      result = { success: mcpContent }
    } else {
      result = { success: { content: toolResult.content } }
    }

    return {
      type: 'tool_call',
      subtype: 'completed',
      runId,
      callId: toolResult.tool_use_id,
      toolName,
      toolLabel: label,
      args,
      result,
      tool: toolMetadata,
      raw: { type: evt.type, tool_name: evt.tool_name, tool_call_id: toolResult.tool_use_id },
    }
  }
  
  /**
   * Generate a unified diff representation for edit operations.
   * Uses line-by-line diffing to show actual changes with context.
   */
  private generateDiff(oldString: string, newString: string, filePath?: string): string {
    if (!oldString && !newString) {
      return ''
    }
    
    const changes = diffLines(oldString, newString)
    const resultLines: string[] = []
    
    // Add diff header
    const fileName = filePath || 'file'
    resultLines.push(`--- a/${fileName}`)
    resultLines.push(`+++ b/${fileName}`)
    const oldLineCount = oldString ? oldString.split('\n').filter((_, index, arr) => !(index === arr.length - 1 && arr[index] === '')).length : 0
    const newLineCount = newString ? newString.split('\n').filter((_, index, arr) => !(index === arr.length - 1 && arr[index] === '')).length : 0
    // Pierre's patch parser requires a unified-diff hunk header. Without
    // this `@@` line, the parser sees the file headers but produces no hunk
    // rows, so <diffs-container> mounts with only SVG/style nodes and the
    // chat diff appears blank.
    resultLines.push(`@@ -1,${oldLineCount} +1,${newLineCount} @@`)
    
    // Track line numbers
    let oldLineNum = 1
    let newLineNum = 1
    
    for (const change of changes) {
      const lines = change.value.split('\n')
      // Remove trailing empty line from split
      if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop()
      }
      
      for (const line of lines) {
        if (change.added) {
          resultLines.push(`+${line}`)
          newLineNum++
        } else if (change.removed) {
          resultLines.push(`-${line}`)
          oldLineNum++
        } else {
          // Context line (unchanged)
          resultLines.push(` ${line}`)
          oldLineNum++
          newLineNum++
        }
      }
    }
    
    return resultLines.join('\n')
  }
  
  /**
   * Clear tool tracking state (call between sessions if needed)
   */
  clearToolTracking(): void {
    this.toolInfoByCallId.clear()
  }
}

// Export singleton instance for convenience
export const openCodeAdapter = new OpenCodeAgentAdapter()
