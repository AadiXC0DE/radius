/**
 * Tool Detection Utilities
 * 
 * Shared utilities for detecting and classifying tool types in agent events.
 * Used by IncrementalAgentProcessor and adapter implementations.
 * 
 * NOTE: Adapters now populate structured ToolMetadata on AgentToolCallEvent.
 * When the `tool` field is present, prefer using it directly instead of these
 * regex-based detection functions. These functions remain for backward compatibility
 * and for cases where raw events haven't been normalized by an adapter.
 */

import type { ToolKind, ToolMetadata, ToolProtocol, AgentToolCallEvent } from './types'
import { INTERLEAVED_ADAPTER_IDS, type InterleavedAdapterId } from './legacy-harness-compat'

// ============================================================================
// Tool Type Patterns
// ============================================================================

export const TOOL_TYPE_PATTERNS: Array<{ pattern: RegExp; type: ToolKind }> = [
  { pattern: /\bgrep\b/i, type: 'grep' },
  { pattern: /\bread\b/i, type: 'read' },
  { pattern: /\bls\b|\blist\b|\bglob\b/i, type: 'ls' },
  { pattern: /\bedit\b/i, type: 'edit' },
  { pattern: /\bwrite\b/i, type: 'write' },
  { pattern: /\brun\b|\bexec\b|\bshell\b|\bterminal\b|\bbash\b|shellToolCall/i, type: 'terminal' },
  { pattern: /\bbrowse\b|\bweb\b|\bfetch\b/i, type: 'browser' },
]

/**
 * Pattern to detect bash commands that are exploration-like
 * These should be grouped into the Explore dropdown instead of showing as terminal
 * Patterns match commands at start OR after && or ; (compound commands like "cd /path && ls -la")
 */
export const BASH_EXPLORE_PATTERNS = [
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
]

// ============================================================================
// Adapter Detection
// ============================================================================

/**
 * @deprecated relocated to `legacy-harness-compat` — harnesses now declare
 * their interleaved mode on the manifest (`runtime.transcript`), stamped
 * onto `turn.started`; the id list serves journaled turns only. Re-exported
 * here so existing imports keep working.
 */
export { INTERLEAVED_ADAPTER_IDS, type InterleavedAdapterId }

/** @deprecated prefer the turn-declared interleaved mode; see INTERLEAVED_ADAPTER_IDS. */
export function isInterleavedAdapter(adapterId?: string): adapterId is InterleavedAdapterId {
  return (INTERLEAVED_ADAPTER_IDS as readonly string[]).includes(adapterId ?? '')
}

// ============================================================================
// Tool Detection Functions
// ============================================================================

/**
 * Detect the type of tool from its label or name
 */
export function detectToolType(label: string, toolName?: string): ToolKind {
  // Check label first
  for (const { pattern, type } of TOOL_TYPE_PATTERNS) {
    if (pattern.test(label)) return type
  }
  // Also check toolName if label didn't match
  if (toolName) {
    for (const { pattern, type } of TOOL_TYPE_PATTERNS) {
      if (pattern.test(toolName)) return type
    }
  }
  return 'unknown'
}

/**
 * Check if a bash/terminal command is an exploration command
 */
export function isBashExploreCommand(payload?: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false
  const p = payload as Record<string, unknown>
  const args = p.args as Record<string, unknown> | undefined
  const result = p.result as Record<string, unknown> | undefined
  const success = result?.success as Record<string, unknown> | undefined
  
  // Get command from either args or result.success
  const command = (success?.command ?? args?.command ?? '') as string
  if (!command) return false
  
  return BASH_EXPLORE_PATTERNS.some(pattern => pattern.test(command))
}

/**
 * Check if a Task tool is an exploration task (Claude Code's subagent exploration)
 */
export function isExploreTask(toolName?: string, payload?: unknown): boolean {
  // Check if it's a Task tool
  if (toolName?.toLowerCase() !== 'task') return false
  
  if (!payload || typeof payload !== 'object') return false
  const p = payload as Record<string, unknown>
  const args = p.args as Record<string, unknown> | undefined
  
  // Check for subagent_type: "Explore"
  const subagentType = args?.subagent_type as string | undefined
  return subagentType?.toLowerCase() === 'explore'
}

/**
 * Check if this is an image processing edit (empty path - AI processing attached image)
 * These should be treated as explore-like events.
 *
 * IMPORTANT: Match the edit tool name precisely. Substring matching like
 * `lowerToolName.includes('edit')` falsely classifies MCP tools whose names
 * happen to contain "edit" (e.g. `pencil_get_editor_state`,
 * `repo_editor_*`) as image edits. When that happens, the processor's
 * `applyToolCallEvent` suppresses their `completed` events (see the
 * `subtype === 'completed' && isImageProcessingEdit(...)` early return)
 * and the UI is stuck on a "Started" spinner forever.
 */
export function isImageProcessingEdit(toolName?: string, label?: string, payload?: unknown): boolean {
  if (isMcpTool(toolName)) return false

  const lowerLabel = label?.toLowerCase() ?? ''
  const lowerToolName = toolName?.toLowerCase() ?? ''

  // Match the edit tool by exact name or word boundary (not substring).
  // `\bedit\b` matches `edit`, `Edit`, `str_replace_editor` (no — `editor`
  // is part of a word), but does NOT match `pencil_get_editor_state`
  // (because in JS regex `_` is a word char so there's no `\b` between `_`
  // and `editor`).
  const isEditByToolName = /\bedit\b/i.test(lowerToolName) ||
    lowerToolName === 'str_replace' ||
    lowerToolName === 'str_replace_editor' ||
    lowerToolName === 'apply_diff' ||
    lowerToolName === 'patch'
  // Label is set by the adapter and is generally curated (e.g. 'Edit',
  // 'Editing'). We accept loose matching here since a non-MCP tool whose
  // adapter-generated label says "edit" is almost certainly an edit tool.
  const isEditByLabel = lowerLabel === 'edit' || lowerLabel === 'editing' || /\bedit\b/i.test(lowerLabel)
  const isEdit = isEditByToolName || isEditByLabel
  if (!isEdit) return false

  // Check if path is empty (indicates image processing, not file edit)
  if (!payload || typeof payload !== 'object') return true
  const p = payload as Record<string, unknown>
  const args = p.args as Record<string, unknown> | undefined
  const result = p.result as { success?: Record<string, unknown>; error?: Record<string, unknown> } | undefined
  const success = result?.success
  const path = (args?.path ??
    args?.filePath ??
    args?.file_path ??
    args?.target_file ??
    success?.path ??
    success?.filePath ??
    success?.file_path ??
    '') as string

  return !path && !Array.isArray(success?.files)
}

/**
 * Check if this is a Radius native MCP tool (visual debug, browser control).
 * These should render as top-level chat items instead of being folded into
 * interleaved explore/thinking traces.
 */
export function isInspectorNativeTool(toolName?: string): boolean {
  if (!toolName) return false
  const lower = toolName.toLowerCase()
  return lower.includes('inspector__screenshot') ||
    lower.includes('inspector__scroll') ||
    lower.includes('inspector__navigate') ||
    lower.includes('inspector__navigate_browser')
}

/**
 * Check if this is an MCP tool (external tool via MCP protocol)
 * MCP tools have names like "mcp__servername__toolname" or "mcp_servername_toolname"
 */
export function isMcpTool(toolName?: string): boolean {
  if (!toolName) return false
  const lower = toolName.toLowerCase()
  // MCP tools can have various naming formats:
  // - mcp__servername__toolname (double underscore, Claude SDK)
  // - mcp_servername_toolname (single underscore)
  // - mcp::servername::toolname (double colon)
  // - ListMcpResources, ReadMcpResource (Claude Code built-in)
  // - CodexMcpTool (Codex built-in)
  // - CallMcpTool, FetchMcpResource (OpenCode built-in)
  return lower.startsWith('mcp__') || 
         lower.startsWith('mcp_') ||
         lower.startsWith('mcp::') ||
         lower === 'listmcpresources' ||
         lower === 'readmcpresource' ||
         lower === 'codexmcptool' ||
         lower === 'callmcptool' ||
         lower === 'fetchmcpresource'
}

/**
 * Check if this is an explore-like tool that should be grouped in interleaved batches.
 * Includes: read, grep, ls, glob, bash explore commands, Claude's explore tasks, image processing, and MCP tools.
 */
export function isExploreLikeTool(toolName?: string, label?: string, payload?: unknown): boolean {
  if (isInspectorNativeTool(toolName)) return false

  const lowerLabel = label?.toLowerCase() ?? ''
  const lowerToolName = toolName?.toLowerCase() ?? ''
  
  // Check for MCP tools - they're exploratory (fetching external data)
  // Exception: Radius navigate tool renders inline, not as an explore event
  if (isMcpTool(toolName) && !/(?:^|__)inspector__navigate_browser$/.test(toolName ?? '')) return true
  
  // Check for explore task (Claude Code's subagent exploration)
  if (isExploreTask(toolName, payload)) return true
  
  // Check for bash explore commands
  if (isBashExploreCommand(payload)) return true
  
  // Check for image processing (edit with empty path - AI processing attached image)
  if (isImageProcessingEdit(toolName, label, payload)) return true
  
  // Check for read tools
  if (lowerLabel.includes('read') || lowerToolName.includes('read')) return true
  
  // Check for grep/search tools
  if (lowerLabel.includes('grep') || lowerLabel.includes('search') || 
      lowerToolName.includes('grep') || lowerToolName.includes('search')) return true
  
  // Check for ls/glob tools
  if (lowerLabel.includes('list') || lowerLabel.includes('ls') || 
      lowerToolName.includes('ls') || lowerToolName.includes('glob')) return true
  
  // Check for skill tools (reading skill definitions)
  if (lowerToolName === 'skill') return true
  
  return false
}

// ============================================================================
// Structured Metadata Helpers
// ============================================================================

/**
 * Get tool metadata from an AgentToolCallEvent, preferring structured metadata
 * when available and falling back to regex-based detection otherwise.
 * 
 * @param event - The tool call event
 * @returns ToolMetadata with kind, protocol, isExploreLike, and optional mcp/command fields
 */
export function getToolMetadata(event: AgentToolCallEvent): ToolMetadata {
  // If structured metadata is present, use it directly
  if (event.tool) {
    return event.tool
  }
  
  // Fall back to regex-based detection for backward compatibility
  const kind = detectToolType(event.toolLabel ?? '', event.toolName)
  const isMcp = isMcpTool(event.toolName)
  
  // Determine protocol from tool characteristics
  let protocol: ToolProtocol = 'native'
  if (isMcp) {
    protocol = 'mcp'
  } else if (kind === 'terminal') {
    protocol = 'bash'
  } else if (kind === 'browser' || kind === 'search') {
    protocol = 'web'
  }
  
  // Determine if explore-like
  const isExplore = isExploreLikeTool(event.toolName, event.toolLabel, { args: event.args, result: event.result })
  
  const metadata: ToolMetadata = {
    kind,
    protocol,
    isExploreLike: isExplore,
  }
  
  // Add MCP info if applicable
  if (isMcp) {
    const parsed = parseMcpToolNameBasic(event.toolName)
    if (parsed) {
      metadata.mcp = parsed
    }
  }
  
  // Add command for terminal tools
  if (kind === 'terminal' && event.args) {
    const command = (event.args.command ?? event.args.cmd ?? '') as string
    if (command) {
      metadata.command = command
    }
  }
  
  return metadata
}

/**
 * Parse MCP tool name into server and tool components (basic version).
 * Kept local so raw Node strip-types tests can import this file without
 * requiring extensionless runtime resolution for another TS module.
 */
function parseMcpToolNameBasic(toolName?: string): { serverId: string; toolName: string } | null {
  if (!toolName || !isMcpTool(toolName)) return null

  const lower = toolName.toLowerCase()

  if (lower === 'callmcptool' || lower === 'codexmcptool') {
    return { serverId: 'MCP', toolName: 'tool_call' }
  }
  if (lower === 'listmcpresources') {
    return { serverId: 'MCP', toolName: 'list_resources' }
  }
  if (lower === 'readmcpresource') {
    return { serverId: 'MCP', toolName: 'read_resource' }
  }
  if (lower === 'fetchmcpresource') {
    return { serverId: 'MCP', toolName: 'fetch_resource' }
  }

  if (toolName.includes('__')) {
    const parts = toolName.split('__').filter(Boolean)
    if (parts.length >= 3 && parts[0].toLowerCase() === 'mcp') {
      return {
        serverId: parts[1],
        toolName: parts.slice(2).join('_'),
      }
    }
  }

  if (lower.startsWith('mcp_')) {
    const parts = toolName.split('_').filter(Boolean)
    if (parts.length >= 3) {
      return {
        serverId: parts[1],
        toolName: parts.slice(2).join('_'),
      }
    }
  }

  return null
}

/**
 * Check if tool metadata indicates an MCP tool
 */
export function isToolMcp(metadata: ToolMetadata): boolean {
  return metadata.protocol === 'mcp' || metadata.protocol === 'opencode_wrapper' || metadata.protocol === 'codex_wrapper'
}

/**
 * Check if tool metadata indicates an explore-like tool
 */
export function isToolExploreLike(metadata: ToolMetadata): boolean {
  return metadata.isExploreLike
}
