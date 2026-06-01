/**
 * Context Management Types
 * 
 * Type definitions for the context window management system that enables
 * long-running conversations without hitting context window limits.
 */

import type { ChatMessageLike } from '@inspector/contracts'

// ============================================================================
// Token Counting Types
// ============================================================================

/**
 * Breakdown of token counts by message part type
 */
export interface TokenCountBreakdown {
  /** Plain text tokens */
  text: number
  /** Tool call tokens (function names, args) */
  toolCalls: number
  /** Tool result tokens */
  toolResults: number
  /** Agent event tokens (thinking, status, etc.) */
  agentEvents: number
  /** Image tokens (estimated for vision encoding) */
  images: number
}

/**
 * Result of counting tokens in a message or conversation
 */
export interface TokenCountResult {
  /** Total token count */
  total: number
  /** Breakdown by part type */
  breakdown: TokenCountBreakdown
}

// ============================================================================
// Context Window State Types
// ============================================================================

/**
 * Status of the context window at a specific point
 */
export interface ContextWindowStatus {
  /** Tokens used so far */
  tokensUsed: number
  /** Total token limit for the model */
  tokenLimit: number
  /** Percentage of context remaining (0-100) */
  percentageRemaining: number
}

/**
 * Full context window state for a conversation
 */
export type ContextWindowState = {
  /** Current token usage */
  tokensUsed: number
  /** Total token limit */
  tokenLimit: number
  /** Percentage remaining (0-100) */
  percentageRemaining: number
  /** Whether this state came from local estimation or provider/runtime telemetry */
  source?: 'estimated' | 'provider'
  /** Last time this state was refreshed */
  updatedAtMs?: number
  /** Provider-reported prompt/input tokens for the most recent update */
  inputTokens?: number
  /** Provider-reported completion/output tokens for the most recent update */
  outputTokens?: number
  /** Provider-reported cache read/write tokens for the most recent update */
  cachedTokens?: number
  /** Number of messages that should be compacted */
  messagesToCompact: number
  /** ID of the last summary bubble, if any */
  lastSummaryBubbleId?: string
  /** ID of the first message to send to the API (after summary) */
  clientShouldStartSendingFromInclusiveBubbleId?: string
}

// ============================================================================
// Conversation Summary Types
// ============================================================================

/**
 * Trigger reasons for summarization
 */
export type SummarizationTrigger = 'automatic' | 'manual' | 'context_limit'

/**
 * Options for generating a conversation summary
 */
export interface SummarizationOptions {
  /** What triggered the summarization */
  trigger: SummarizationTrigger
  /** Current context usage percentage (0-100) */
  contextUsagePercent: number
  /** Total number of messages */
  messageCount: number
  /** Whether this is the first compaction */
  isFirstCompaction: boolean
  /** ID of the first message after the summarized range */
  firstMessageAfterSummaryId?: string
}

/**
 * A summary of truncated conversation history
 */
export type ConversationSummary = {
  /** The summary text */
  summary: string
  /** ID of the last message included in this summary */
  truncationLastBubbleIdInclusive: string
  /** ID of the first message the client should send (after this summary) */
  clientShouldStartSendingFromInclusiveBubbleId: string
  /** Whether this summary includes tool results */
  includesToolResults: boolean
  /** Timestamp when this summary was created */
  createdAt: number
  /** Token count of the summary itself */
  summaryTokenCount?: number
}

// ============================================================================
// Tool Result Truncation Types
// ============================================================================

/**
 * Strategy for truncating tool results
 */
export type TruncationStrategyType = 'arbitrary_summary_plus_tool_result_truncation'

/**
 * Configuration for tool result truncation
 */
export interface TruncationStrategy {
  /** The truncation strategy type */
  type: TruncationStrategyType
  /** Maximum length in characters before truncation */
  maxLength: number
  /** Length threshold above which to add a summary */
  summarizeAbove: number
}

/**
 * Result of truncating a tool result
 */
export interface TruncationResult {
  /** The truncated content */
  content: string
  /** Whether the content was truncated */
  wasTruncated: boolean
  /** Original length in characters */
  originalLength: number
  /** New length in characters */
  truncatedLength: number
  /** Summary of truncated content, if generated */
  summary?: string
}

// ============================================================================
// Image Stripping Types
// ============================================================================

/**
 * Configuration for image stripping
 */
export interface ImageStrippingConfig {
  /** Strip images from messages older than this count */
  stripAfterMessageCount: number
  /** Keep the most recent N images regardless of age */
  keepRecentImages: number
  /** Placeholder text for stripped images */
  placeholderText: string
}

/**
 * Result of stripping images from messages
 */
export interface ImageStrippingResult {
  /** Number of images stripped */
  strippedCount: number
  /** Bytes recovered by stripping */
  bytesRecovered: number
  /** Tokens recovered (estimated) */
  tokensRecovered: number
  /** Messages that were modified */
  modifiedMessageIds: string[]
}

// ============================================================================
// Tool Definition Compression Types
// ============================================================================

/**
 * Configuration for tool definition compression
 */
export interface ToolDefinitionCompressionConfig {
  /** Remove duplicate tool definitions across messages */
  deduplicateTools: boolean
  /** Compress JSON schemas by removing optional fields with defaults */
  compressSchemas: boolean
  /** Reference previous definitions instead of repeating */
  useReferences: boolean
  /** Max tool definitions to include (most recently used) */
  maxToolDefinitions: number
}

/**
 * A tool definition (matching MCP/OpenAI format)
 */
export interface ToolDefinition {
  /** Tool name */
  name: string
  /** Tool description */
  description?: string
  /** JSON schema for parameters */
  parameters?: Record<string, unknown>
  /** Whether this is an MCP tool */
  isMcp?: boolean
  /** MCP server ID if applicable */
  mcpServerId?: string
}

/**
 * Result of compressing tool definitions
 */
export interface CompressedToolSet {
  /** Compressed tool definitions */
  tools: ToolDefinition[]
  /** Mapping from original tool call IDs to compressed references */
  referenceMap: Map<string, string>
  /** Tokens saved by compression */
  tokensSaved: number
  /** Original tool count */
  originalCount: number
  /** Compressed tool count */
  compressedCount: number
}

// ============================================================================
// Context Management Configuration
// ============================================================================

/**
 * Byte-size limits for context management
 */
export interface ByteSizeLimits {
  /** Max bytes for a single message payload */
  maxMessageBytes: number
  /** Max bytes for tool result content */
  maxToolResultBytes: number
  /** Max bytes for the entire conversation history */
  maxConversationBytes: number
}

/**
 * Compaction threshold configuration
 */
export interface CompactionThresholds {
  /** Trigger automatic compaction at this percentage (0-1) */
  autoCompactThreshold: number
  /** Force compaction at this percentage (0-1) */
  forceCompactThreshold: number
  /** Minimum messages before first compaction */
  minMessagesBeforeCompact: number
}

/**
 * Full configuration for context management
 */
export interface ContextManagementConfig {
  /** Token limits per model */
  tokenLimits: Record<string, number>
  /** Byte-size limits */
  byteSizeLimits: ByteSizeLimits
  /** Compaction thresholds */
  compaction: CompactionThresholds
  /** Image stripping config */
  imageStripping: ImageStrippingConfig
  /** Tool definition compression config */
  toolCompression: ToolDefinitionCompressionConfig
}

// ============================================================================
// Extended Message Metadata Types
// ============================================================================

/**
 * Extended metadata fields for context management
 * These extend InspectorMessageMetadata
 */
export interface ContextMessageMetadata {
  /** Context window status when this message was created */
  contextWindowStatusAtCreation?: ContextWindowStatus
  /** Token count for this message */
  tokenCount?: number
  /** Whether images were stripped from this message */
  imagesStripped?: boolean
  /** Original image count before stripping */
  originalImageCount?: number
}

// ============================================================================
// Persistence Types
// ============================================================================

/**
 * Extended chat history data with context management fields
 */
export interface ContextAwareChatHistoryData {
  /** Chat messages */
  messages: ChatMessageLike[]
  /** Handled tool call IDs */
  handledCallIds: string[]
  /** Latest conversation summary */
  latestConversationSummary?: ConversationSummary
  /** Current context window state */
  contextWindowState?: ContextWindowState
  /** Cached compressed tool definitions */
  compressedToolSet?: {
    tools: ToolDefinition[]
    tokensSaved: number
    originalCount: number
    compressedCount: number
  }
  /** Timestamp of last update */
  updatedAt: number
}

// ============================================================================
// Event Types
// ============================================================================

/**
 * Events emitted by the context manager
 */
export type ContextManagerEventType =
  | 'context_warning'      // Context usage is high
  | 'context_critical'     // Context usage is critical
  | 'compaction_started'   // Starting compaction
  | 'compaction_completed' // Compaction finished
  | 'summary_generated'    // New summary created
  | 'images_stripped'      // Images were stripped
  | 'tools_compressed'     // Tool definitions compressed

/**
 * Payload for context manager events
 */
export interface ContextManagerEvent {
  type: ContextManagerEventType
  timestamp: number
  details?: Record<string, unknown>
}

/**
 * Listener for context manager events
 */
export type ContextManagerEventListener = (event: ContextManagerEvent) => void
