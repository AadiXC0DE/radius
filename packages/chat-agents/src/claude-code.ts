/**
 * Claude Code Agent Adapter
 *
 * Adapter for the Claude Code CLI (claude command with --output-format=stream-json).
 * Normalizes Claude Code events to the standard AgentEvent format.
 * 
 * Supports all Claude Code SDK tools with proper payload parsing for rich UI rendering.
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
} from '@inspector/chat-core'
import { diffLines } from 'diff'

// ============================================================================
// Types
// ============================================================================

/**
 * Claude Code event format from --output-format=stream-json
 * Also used by the SDK adapter for structured events
 */
interface ClaudeCodeEvent {
  // Common fields
  type: 'system' | 'assistant' | 'user' | 'result'
  subtype?: string
  session_id?: string
  uuid?: string
  parent_tool_use_id?: string | null
  inspector_run_id?: string

  // System event fields
  cwd?: string
  tools?: string[]
  model?: string
  mcp_servers?: unknown[]
  permissionMode?: string

  // Assistant/User message fields
  message?: {
    id?: string
    model?: string
    type?: string
    role?: 'assistant' | 'user'
    content?: Array<ClaudeCodeContentBlock>
    stop_reason?: string
    usage?: {
      input_tokens?: number
      output_tokens?: number
      cache_read_input_tokens?: number
      cache_creation_input_tokens?: number
    }
  }

  // Result event fields
  is_error?: boolean
  duration_ms?: number
  duration_api_ms?: number
  num_turns?: number
  result?: string
  total_cost_usd?: number
}

/**
 * Content blocks in Claude Code messages
 */
type ClaudeCodeContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
  | { type: 'thinking'; thinking: string }

// ============================================================================
// Claude Code SDK Tool Types (from agent-sdk docs)
// ============================================================================

/**
 * All Claude Code SDK tools mapped to ToolKind
 * 
 * From the Agent SDK reference:
 * - Read: reads files (text, images, PDFs, notebooks)
 * - Write: writes files
 * - Edit: performs string replacements
 * - Glob: fast file pattern matching
 * - Grep: ripgrep-based search
 * - Bash: executes shell commands
 * - BashOutput: retrieves background shell output
 * - KillBash: terminates background shells
 * - NotebookEdit: edits Jupyter notebooks
 * - WebFetch: fetches web content with AI processing
 * - WebSearch: searches the web
 * - TodoWrite: manages task lists
 * - Task: launches subagents
 * - EnterPlanMode: enters planning mode
 * - ExitPlanMode: exits planning mode
 * - ListMcpResources: lists MCP resources
 * - ReadMcpResource: reads MCP resources
 */
const CLAUDE_CODE_TOOL_NAME_TO_KIND: Record<string, ToolKind> = {
  // File operations
  'Read': 'read',
  'Write': 'write',
  'Edit': 'edit',
  'Glob': 'ls',
  'Grep': 'grep',
  
  // Terminal operations
  'Bash': 'terminal',
  'BashOutput': 'terminal',
  'KillBash': 'terminal',
  
  // Notebook editing
  'NotebookEdit': 'edit',
  
  // Web operations
  'WebFetch': 'browser',
  'WebSearch': 'search',
  
  // Task management
  'TodoWrite': 'unknown', // Could be a dedicated kind
  'Task': 'terminal', // Subagent task
  
  // Skill reading
  'Skill': 'read',
  
  // Planning
  'EnterPlanMode': 'unknown',
  'ExitPlanMode': 'unknown',
  
  // MCP operations
  'ListMcpResources': 'ls',
  'ReadMcpResource': 'read',
}

/**
 * Labels for Claude Code tools (more specific than generic tool kinds)
 */
const CLAUDE_CODE_TOOL_LABELS: Record<string, string> = {
  'Read': 'Reading',
  'Write': 'Writing',
  'Edit': 'Editing',
  'Glob': 'Listing files',
  'Grep': 'Searching',
  'Bash': 'Running command',
  'BashOutput': 'Getting output',
  'KillBash': 'Killing process',
  'NotebookEdit': 'Editing notebook',
  'WebFetch': 'Fetching page',
  'WebSearch': 'Searching web',
  'TodoWrite': 'Updating tasks',
  'Task': 'Running subtask',
  'Skill': 'Reading skill',
  'EnterPlanMode': 'Entering plan mode',
  'ExitPlanMode': 'Exiting plan mode',
  'ListMcpResources': 'Listing resources',
  'ReadMcpResource': 'Reading resource',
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
// Tool Result Parsing
// ============================================================================

/**
 * Parse Claude Code tool result content into structured payload
 * Transforms raw result strings into UI-friendly formats
 */
function parseToolResult(
  toolName: string,
  args: Record<string, unknown>,
  resultContent: string,
  isError: boolean
): { args?: Record<string, unknown>; result: { success?: unknown; error?: unknown } } {
  // Try to parse as JSON first (Claude Code often returns JSON)
  let parsedResult: unknown = resultContent
  try {
    parsedResult = JSON.parse(resultContent)
  } catch {
    // Keep as string if not valid JSON
  }

  // If error, return error payload
  if (isError) {
    return {
      args,
      result: {
        error: {
          message: typeof parsedResult === 'string' ? parsedResult : resultContent,
          raw: parsedResult,
        },
      },
    }
  }

  // Transform based on tool type for rich UI rendering
  switch (toolName) {
    case 'Read': {
      const filePath = (args.file_path as string) || ''
      // Parse Read output format: lines with content
      const lines = resultContent.split('\n')
      const totalLines = lines.length
      return {
        args: { path: filePath, ...args },
        result: {
          success: {
            path: filePath,
            content: resultContent,
            totalLines,
            readRange: args.offset || args.limit ? {
              startLine: (args.offset as number) || 1,
              endLine: ((args.offset as number) || 1) + ((args.limit as number) || totalLines) - 1,
            } : undefined,
            meta: {
              isEmpty: !resultContent.trim(),
              exceededLimit: false,
              totalLines,
            },
          },
        },
      }
    }

    case 'Write': {
      const filePath = (args.file_path as string) || ''
      const writtenContent = (args.content as string) || ''
      return {
        args: { path: filePath, ...args },
        result: {
          success: {
            path: filePath,
            message: typeof parsedResult === 'object' && parsedResult !== null
              ? (parsedResult as any).message || 'File written successfully'
              : resultContent,
            bytes_written: typeof parsedResult === 'object' && parsedResult !== null
              ? (parsedResult as any).bytes_written
              : writtenContent.length,
            newFile: true, // We can't know from result alone, assume new
            // Store the written content as afterFullFileContent for undo
            beforeFullFileContent: '', // Write creates new content (no before state)
            afterFullFileContent: writtenContent,
            linesAdded: writtenContent.split('\n').length,
            linesRemoved: 0,
          },
        },
      }
    }

    case 'Edit': {
      const filePath = (args.file_path as string) || ''
      const oldString = (args.old_string as string) || ''
      const newString = (args.new_string as string) || ''
      
      // Generate a diff-like representation
      const diffString = generateSimpleDiff(oldString, newString)
      const linesRemoved = oldString.split('\n').length
      const linesAdded = newString.split('\n').length
      
      return {
        args: { path: filePath, ...args },
        result: {
          success: {
            path: filePath,
            diffString,
            diff: diffString,
            linesAdded: Math.max(0, linesAdded - linesRemoved),
            linesRemoved: Math.max(0, linesRemoved - linesAdded),
            replacements: typeof parsedResult === 'object' && parsedResult !== null
              ? (parsedResult as any).replacements || 1
              : 1,
            newFile: false,
            // Store the edit strings as before/after content for undo
            // For Edit operations, we store just the changed text, not the full file
            // The undo handler will do a substring replacement
            beforeFullFileContent: oldString,
            afterFullFileContent: newString,
          },
        },
      }
    }

    case 'Glob': {
      // Glob returns array of matching file paths
      const matches = Array.isArray(parsedResult)
        ? parsedResult
        : resultContent.split('\n').filter(Boolean)
      
      return {
        args: { pattern: args.pattern, path: args.path, ...args },
        result: {
          success: {
            root: {
              absPath: (args.path as string) || '.',
              childrenFiles: matches.map((m: string) => ({ name: m })),
              childrenDirs: [],
            },
            directoryTreeRoot: {
              absPath: (args.path as string) || '.',
              childrenFiles: matches.map((m: string) => ({ name: m })),
              childrenDirs: [],
            },
            matches,
            count: matches.length,
          },
        },
      }
    }

    case 'Grep': {
      // Parse grep results
      const pattern = (args.pattern as string) || ''
      const searchPath = (args.path as string) || '.'
      
      // Try to parse structured output
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        return {
          args: { pattern, path: searchPath, ...args },
          result: {
            success: {
              workspaceResults: {
                [searchPath]: {
                  content: parsedResult,
                },
              },
            },
          },
        }
      }
      
      // Parse text output (ripgrep format)
      const lines = resultContent.split('\n').filter(Boolean)
      const matches: Array<{ file: string; matches: Array<{ line: string; isContextLine: boolean }> }> = []
      let currentFile: { file: string; matches: Array<{ line: string; isContextLine: boolean }> } | null = null
      
      for (const line of lines) {
        // ripgrep format: file:line:content or file-line-content (context)
        const matchResult = line.match(/^([^:]+):(\d+):(.*)$/)
        const contextResult = line.match(/^([^-]+)-(\d+)-(.*)$/)
        
        if (matchResult) {
          const [, file, , content] = matchResult
          if (!currentFile || currentFile.file !== file) {
            if (currentFile) matches.push(currentFile)
            currentFile = { file, matches: [] }
          }
          currentFile.matches.push({ line: content, isContextLine: false })
        } else if (contextResult) {
          const [, file, , content] = contextResult
          if (!currentFile || currentFile.file !== file) {
            if (currentFile) matches.push(currentFile)
            currentFile = { file, matches: [] }
          }
          currentFile.matches.push({ line: content, isContextLine: true })
        }
      }
      if (currentFile) matches.push(currentFile)
      
      return {
        args: { pattern, path: searchPath, ...args },
        result: {
          success: {
            workspaceResults: {
              [searchPath]: {
                content: { matches },
              },
            },
          },
        },
      }
    }

    case 'Bash': {
      const command = (args.command as string) || ''
      
      // Parse bash output
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        const p = parsedResult as Record<string, unknown>
        return {
          args: { command, ...args },
          result: {
            success: {
              command,
              stdout: (p.output as string) || '',
              stderr: '',
              exitCode: (p.exitCode as number) ?? 0,
              shellId: p.shellId as string | undefined,
            },
          },
        }
      }
      
      // Plain text output
      return {
        args: { command, ...args },
        result: {
          success: {
            command,
            stdout: resultContent,
            stderr: '',
            exitCode: 0,
          },
        },
      }
    }

    case 'BashOutput': {
      const bashId = (args.bash_id as string) || ''
      
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        const p = parsedResult as Record<string, unknown>
        return {
          args: { bash_id: bashId, ...args },
          result: {
            success: {
              stdout: (p.output as string) || '',
              status: p.status as string,
              exitCode: p.exitCode as number | undefined,
            },
          },
        }
      }
      
      return {
        args: { bash_id: bashId, ...args },
        result: {
          success: {
            stdout: resultContent,
            status: 'completed',
          },
        },
      }
    }

    case 'WebFetch': {
      const url = (args.url as string) || ''
      const prompt = (args.prompt as string) || ''
      
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        const p = parsedResult as Record<string, unknown>
        return {
          args: { url, prompt, ...args },
          result: {
            success: {
              url,
              response: (p.response as string) || resultContent,
              final_url: p.final_url as string | undefined,
              status_code: p.status_code as number | undefined,
            },
          },
        }
      }
      
      return {
        args: { url, prompt, ...args },
        result: {
          success: {
            url,
            response: resultContent,
          },
        },
      }
    }

    case 'WebSearch': {
      const searchQuery = (args.query as string) || ''
      
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        const p = parsedResult as Record<string, unknown>
        return {
          args: { query: searchQuery, ...args },
          result: {
            success: {
              query: searchQuery,
              results: (p.results as unknown[]) || [],
              total_results: (p.total_results as number) || 0,
            },
          },
        }
      }
      
      // Parse text results (assume formatted output)
      return {
        args: { query: searchQuery, ...args },
        result: {
          success: {
            query: searchQuery,
            results: [{ title: 'Search Results', url: '', snippet: resultContent }],
            total_results: 1,
          },
        },
      }
    }

    case 'TodoWrite': {
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        return {
          args,
          result: { success: parsedResult },
        }
      }
      
      return {
        args,
        result: {
          success: {
            message: resultContent || 'Tasks updated',
          },
        },
      }
    }

    case 'Task': {
      // Subagent task result
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        return {
          args,
          result: { success: parsedResult },
        }
      }
      
      return {
        args,
        result: {
          success: {
            result: resultContent,
          },
        },
      }
    }

    case 'NotebookEdit': {
      const notebookPath = (args.notebook_path as string) || ''
      
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        return {
          args: { path: notebookPath, ...args },
          result: { success: parsedResult },
        }
      }
      
      return {
        args: { path: notebookPath, ...args },
        result: {
          success: {
            message: resultContent || 'Notebook edited',
            path: notebookPath,
          },
        },
      }
    }

    case 'KillBash': {
      return {
        args,
        result: {
          success: {
            message: resultContent || 'Process terminated',
            shell_id: args.shell_id as string,
          },
        },
      }
    }

    case 'ListMcpResources':
    case 'ReadMcpResource': {
      if (typeof parsedResult === 'object' && parsedResult !== null) {
        return {
          args,
          result: { success: parsedResult },
        }
      }
      
      return {
        args,
        result: {
          success: {
            content: resultContent,
          },
        },
      }
    }

    case 'EnterPlanMode': {
      return {
        args,
        result: {
          success: {
            message: resultContent || 'Entered plan mode',
          },
        },
      }
    }

    case 'ExitPlanMode': {
      return {
        args,
        result: {
          success: {
            message: resultContent || 'Exited plan mode',
            plan: args.plan as string,
          },
        },
      }
    }

    default: {
      // Generic fallback
      return {
        args,
        result: {
          success: typeof parsedResult === 'object' && parsedResult !== null
            ? parsedResult
            : { content: resultContent },
        },
      }
    }
  }
}

/**
 * Generate a proper unified diff representation for Edit tool.
 * Uses line-by-line diffing to only show actual changes, with unchanged
 * lines marked as context (prefixed with space).
 */
function generateSimpleDiff(oldString: string, newString: string): string {
  const changes = diffLines(oldString, newString)
  const resultLines: string[] = []
  
  // Add context header
  resultLines.push('@@ Edit @@')
  
  for (const change of changes) {
    // Split the change value into lines, handling trailing newlines
    const lines = change.value.split('\n')
    // Remove last empty element if the value ended with \n
    if (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop()
    }
    
    for (const line of lines) {
      if (change.added) {
        resultLines.push(`+${line}`)
      } else if (change.removed) {
        resultLines.push(`-${line}`)
      } else {
        // Context line (unchanged)
        resultLines.push(` ${line}`)
      }
    }
  }
  
  return resultLines.join('\n')
}

// ============================================================================
// Adapter Implementation
// ============================================================================

/**
 * Adapter identifier constant for deterministic detection
 * Must match CLAUDE_CODE_ADAPTER_ID from claude-code-sdk-adapter.ts
 */
export const CLAUDE_CODE_ADAPTER_ID = 'claude-code' as const

export class ClaudeCodeAdapter extends BaseAgentAdapter {
  readonly meta: AgentAdapterMeta = {
    id: 'claude-code',
    name: 'Claude Code',
    description: 'Adapter for Anthropic Claude Code CLI and SDK',
    version: '2.0.0',
  }

  /**
   * Track tool info by call ID for proper result association
   */
  private toolInfoByCallId = new Map<string, { name: string; args: Record<string, unknown> }>()

  /**
   * Check if this adapter can handle a raw event
   * 
   * Detection priority (most reliable first):
   * 1. Explicit __adapter field (100% reliable, set by SDK adapter)
   * 2. Claude Code message structure (message.content array)
   * 3. Session ID + valid type combination (legacy fallback)
   * 
   * This multi-layer detection ensures deterministic, repeatable results
   * regardless of event structure variations or SDK changes.
   */
  canHandle(rawEvent: unknown): boolean {
    if (!rawEvent || typeof rawEvent !== 'object') {
      return false
    }

    const evt = rawEvent as Record<string, unknown>

    // PRIORITY 1: Explicit adapter identifier (100% reliable)
    // This is the primary detection method - always check first
    if (evt.__adapter === CLAUDE_CODE_ADAPTER_ID) {
      return true
    }

    // PRIORITY 2: Claude Code message structure
    // Claude Code assistant/user events have message.content as an array
    const message = evt.message as Record<string, unknown> | undefined
    if (message && Array.isArray(message.content)) {
      // Additionally verify it has Claude-specific fields
      const hasValidType = typeof evt.type === 'string' &&
        ['system', 'assistant', 'user', 'result'].includes(evt.type as string)
      if (hasValidType) {
        return true
      }
    }

    // PRIORITY 3: Legacy detection for older events without __adapter
    // Requires session_id (Claude-specific) AND valid type
    const hasValidType = typeof evt.type === 'string' &&
      ['system', 'assistant', 'user', 'result'].includes(evt.type as string)
    
    if (!hasValidType) return false
    
    // For system/result events without message.content, require session_id
    // This distinguishes from Cursor events which may also have inspector_run_id
    const hasSessionId = typeof evt.session_id === 'string'
    
    // Also check for uuid field which is Claude-specific
    const hasUuid = typeof evt.uuid === 'string'
    
    return hasSessionId || hasUuid
  }

  /**
   * Extract raw events from messages
   * 
   * IMPORTANT: We extract from BOTH assistant AND user messages because:
   * - Assistant messages contain: text, tool_use, thinking blocks
   * - User messages contain: tool_result blocks (from Claude API format)
   * 
   * For messages with multiple content blocks (e.g., text + tool_use),
   * we flatten them into separate pseudo-events so each content block can be
   * processed independently.
   */
  extractRawEvents(messages: ChatMessageLike[]): ClaudeCodeEvent[] {
    const events: ClaudeCodeEvent[] = []

    for (const message of messages) {
      // Extract from ALL messages - both assistant AND user messages contain agent events
      // User messages contain tool_result events in Claude's API format
      for (const part of message.parts) {
        if (part.type === 'data-agentEvent' && 'data' in part) {
          const data = part.data as Record<string, unknown>
          if (this.canHandle(data)) {
            const evt = data as unknown as ClaudeCodeEvent
            
            // Check if this is an assistant/user message with multiple content blocks
            const content = evt.message?.content
            if ((evt.type === 'assistant' || evt.type === 'user') && content && content.length > 1) {
              // Flatten: create a separate pseudo-event for each content block
              for (const block of content) {
                const flattenedEvent: ClaudeCodeEvent = {
                  ...evt,
                  message: {
                    ...evt.message,
                    content: [block],
                  },
                }
                events.push(flattenedEvent)
              }
            } else {
              // Single content block or other event type - push as-is
              events.push(evt)
            }
          }
        }
      }
    }

    return events
  }

  /**
   * Resolve the run ID from a Claude Code event
   * Prefer inspector_run_id for grouping events within a turn
   */
  resolveRunId(rawEvent: unknown): string {
    const evt = rawEvent as Record<string, unknown>
    // Use inspector_run_id if available (set by the SDK adapter for each turn)
    if (typeof evt.inspector_run_id === 'string') {
      return evt.inspector_run_id
    }
    // Fall back to session_id
    const claudeEvt = rawEvent as ClaudeCodeEvent
    return claudeEvt.session_id ?? 'default'
  }

  /**
   * Normalize a Claude Code event to the standard format
   *
   * Note: This method returns only ONE event per call, but Claude Code
   * assistant messages can contain multiple content blocks (text + multiple tool uses).
   * We handle this by only processing the first relevant content block and expecting
   * multiple events to be extracted for complex messages.
   */
  normalizeEvent(rawEvent: unknown): AgentEvent | null {
    if (!this.canHandle(rawEvent)) return null

    const evt = rawEvent as ClaudeCodeEvent
    const runId = this.resolveRunId(evt)

    switch (evt.type) {
      case 'system':
        return this.normalizeSystemEvent(evt, runId)

      case 'assistant':
        return this.normalizeAssistantEvent(evt, runId)

      case 'user':
        return this.normalizeUserEvent(evt, runId)

      case 'result':
        return this.normalizeResultEvent(evt, runId)

      default:
        return {
          type: 'unknown',
          runId,
          originalType: evt.type,
          raw: evt,
        }
    }
  }

  /**
   * Get tool kind from Claude Code tool name
   */
  getToolKind(toolName: string): ToolKind {
    return CLAUDE_CODE_TOOL_NAME_TO_KIND[toolName] ?? super.getToolKind(toolName)
  }

  /**
   * Get tool label for Claude Code tools
   * Uses specific tool names first, then falls back to kind-based labels
   */
  getToolLabel(toolName: string, kind: ToolKind): string {
    // First try tool-specific label
    if (toolName && CLAUDE_CODE_TOOL_LABELS[toolName]) {
      return CLAUDE_CODE_TOOL_LABELS[toolName]
    }
    // Fall back to kind-based label
    return TOOL_KIND_LABELS[kind] ?? toolName ?? 'Running tool'
  }

  // ============================================================================
  // Private Normalization Methods
  // ============================================================================

  private normalizeSystemEvent(
    _evt: ClaudeCodeEvent,
    _runId: string
  ): AgentSystemEvent | null {
    // Don't show system init messages in the UI - they're just noise
    // The session info is available in metadata if needed
    return null
  }

  private normalizeAssistantEvent(
    evt: ClaudeCodeEvent,
    runId: string
  ): AgentAssistantEvent | AgentToolCallEvent | AgentThinkingEvent | null {
    const content = evt.message?.content
    if (!content || content.length === 0) return null

    // Find the first content block we can process
    for (const block of content) {
      if (block.type === 'text') {
        // Process text content
        const text = this.extractTextContent(evt)
        if (!text) continue

        // Use message.id as modelCallId for proper text reconciliation
        // This ensures streaming text updates the same item
        const modelCallId = evt.message?.id ?? evt.uuid

        return {
          type: 'assistant',
          runId,
          text,
          modelCallId,
          // Mark as final when we have usage stats (complete message)
          isFinal: !!evt.message?.usage,
          raw: evt,
        }
      } else if (block.type === 'tool_use') {
        // Process tool use
        return this.normalizeToolUse(evt, runId, block)
      } else if (block.type === 'thinking') {
        // Process thinking content (extended thinking feature)
        return {
          type: 'thinking',
          subtype: 'delta',
          runId,
          text: block.thinking,
          raw: evt,
        }
      }
    }

    return null
  }

  private normalizeUserEvent(
    evt: ClaudeCodeEvent,
    runId: string
  ): AgentToolCallEvent | AgentErrorEvent | null {
    const content = evt.message?.content
    if (!content || content.length === 0) return null

    // Find the first tool result
    for (const block of content) {
      if (block.type === 'tool_result') {
        return this.normalizeToolResult(evt, runId, block)
      }
    }

    return null
  }

  private normalizeResultEvent(
    evt: ClaudeCodeEvent,
    runId: string
  ): AgentResultEvent | AgentErrorEvent {
    // If this is an error result with a message, emit an error event
    // so it shows up in the UI with the helpful message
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

  private normalizeToolUse(
    evt: ClaudeCodeEvent,
    runId: string,
    toolUse: Extract<ClaudeCodeContentBlock, { type: 'tool_use' }>
  ): AgentToolCallEvent {
    const toolName = toolUse.name
    const kind = this.getToolKind(toolName)
    const label = this.getToolLabel(toolName, kind)
    
    // Store tool info for when we receive the result
    this.toolInfoByCallId.set(toolUse.id, {
      name: toolName,
      args: toolUse.input,
    })

    return {
      type: 'tool_call',
      subtype: 'started',
      runId,
      callId: toolUse.id,
      toolName,
      toolLabel: label,
      args: toolUse.input,
      raw: evt,
    }
  }

  private normalizeToolResult(
    evt: ClaudeCodeEvent,
    runId: string,
    toolResult: Extract<ClaudeCodeContentBlock, { type: 'tool_result' }>
  ): AgentToolCallEvent | AgentErrorEvent {
    // Look up the tool info from when we saw the tool_use
    const toolInfo = this.toolInfoByCallId.get(toolResult.tool_use_id)
    const toolName = toolInfo?.name ?? 'unknown'
    const toolArgs = toolInfo?.args ?? {}
    const kind = this.getToolKind(toolName)
    const label = this.getToolLabel(toolName, kind)
    
    // Parse the result content into structured payload
    // parseToolResult returns { args, result: { success/error } }
    const parsedPayload = parseToolResult(
      toolName,
      toolArgs,
      toolResult.content || '',
      toolResult.is_error ?? false
    )
    
    // Extract just the result part - args come from the tool_use event
    // This ensures the processor creates: { args: toolArgs, result: { success/error } }
    const resultOnly = parsedPayload.result

    // Create completed tool call event with parsed result
    // The args from parsedPayload may have normalized field names (e.g., file_path -> path)
    // so we use those for better UI compatibility
    return {
      type: 'tool_call',
      subtype: 'completed',
      runId,
      callId: toolResult.tool_use_id,
      toolName,
      toolLabel: label,
      args: parsedPayload.args ?? toolArgs,
      result: resultOnly,
      raw: evt,
    }
  }
  
  /**
   * Clear tool tracking state (call between sessions if needed)
   */
  clearToolTracking(): void {
    this.toolInfoByCallId.clear()
  }

  // ============================================================================
  // Helper Methods
  // ============================================================================

  /**
   * Extract text content from assistant message
   */
  private extractTextContent(evt: ClaudeCodeEvent): string {
    const content = evt.message?.content
    if (!content) return ''

    // Concatenate all text blocks
    return content
      .filter((block): block is Extract<ClaudeCodeContentBlock, { type: 'text' }> =>
        block.type === 'text'
      )
      .map(block => block.text)
      .join('')
  }
}

// Export singleton instance for convenience
export const claudeCodeAdapter = new ClaudeCodeAdapter()
