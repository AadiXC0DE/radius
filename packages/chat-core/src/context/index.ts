/**
 * Context Management Module
 * 
 * Central export for context window management functionality.
 * Enables long-running conversations without hitting context limits.
 */

// Types
export * from './types'

// Configuration
export * from './config'

// Services
export { TokenCounterService, estimateTokens, exceedsTokenLimit, truncateToTokenLimit } from './token-counter'
export { 
  createContextWindowManager, 
  getContextWindowManager, 
  resetContextWindowManager,
  ContextWindowManagerImpl,
} from './context-window-manager'
export { ConversationSummarizer } from './conversation-summarizer'
export { ToolResultTruncator, truncateToolResultPart, truncateOldToolResults, DEFAULT_TRUNCATION_STRATEGY } from './tool-result-truncator'
export { ImageStripper } from './image-stripper'
export { ToolDefinitionCompressor } from './tool-definition-compressor'
