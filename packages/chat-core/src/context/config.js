/**
 * Context Management Configuration
 *
 * Configurable limits and thresholds for context window management.
 * Includes model-specific token limits and byte-size constraints.
 */
// ============================================================================
// Default Configuration
// ============================================================================
/**
 * Default token limits per model
 */
export const DEFAULT_TOKEN_LIMITS = {
    // Claude models
    'claude-3-5-sonnet': 200_000,
    'claude-3-5-sonnet-20241022': 200_000,
    'claude-3-opus': 200_000,
    'claude-opus-4': 200_000,
    'claude-opus-4-7': 1_000_000,
    'claude-opus-4-8': 1_000_000,
    'anthropic/claude-opus-4-8': 1_000_000,
    'claude-opus-5': 1_000_000,
    'anthropic/claude-opus-5': 1_000_000,
    'claude-code/opus-5': 1_000_000,
    'claude-opus-5-5': 1_000_000,
    'anthropic/claude-opus-5-5': 1_000_000,
    'claude-code/opus-5-5': 1_000_000,
    'claude-sonnet-5-5': 1_000_000,
    'anthropic/claude-sonnet-5-5': 1_000_000,
    'claude-code/sonnet-5-5': 1_000_000,
    'claude-fable-5-1': 1_000_000,
    'anthropic/claude-fable-5-1': 1_000_000,
    'claude-code/fable-5-1': 1_000_000,
    'claude-opus-4-6': 200_000,
    'claude-sonnet-4': 200_000,
    'claude-sonnet-4-6': 200_000,
    // Radius Agent models
    'zai-glm-4.7': 128_000,
    'cerebras-glm-4.7': 128_000,
    // ChatGPT Codex models via Pi
    'gpt-5.6-radius': 272_000,
    'openai-codex/gpt-5.6-radius': 272_000,
    'gpt-5.6-luna': 272_000,
    'openai-codex/gpt-5.6-luna': 272_000,
    'gpt-5.6-terra': 272_000,
    'openai-codex/gpt-5.6-terra': 272_000,
    'gpt-5.5': 272_000,
    'openai-codex/gpt-5.5': 272_000,
    'gpt-5.4': 272_000,
    'openai-codex/gpt-5.4': 272_000,
    'gpt-5.4-mini': 272_000,
    'openai-codex/gpt-5.4-mini': 272_000,
    'gpt-5.3-codex': 272_000,
    'openai-codex/gpt-5.3-codex': 272_000,
    'gpt-5.3-codex-spark': 128_000,
    'openai-codex/gpt-5.3-codex-spark': 128_000,
    'gpt-5.2-codex': 272_000,
    'openai-codex/gpt-5.2-codex': 272_000,
    'gpt-5.2': 272_000,
    'openai-codex/gpt-5.2': 272_000,
    'gpt-5.1-codex-max': 272_000,
    'openai-codex/gpt-5.1-codex-max': 272_000,
    'gpt-5.1': 272_000,
    'openai-codex/gpt-5.1': 272_000,
    'gpt-5.1-codex-mini': 272_000,
    'openai-codex/gpt-5.1-codex-mini': 272_000,
    // Fallback
    'default': 128_000,
};
/**
 * Default byte-size limits
 */
export const DEFAULT_BYTE_SIZE_LIMITS = {
    /** 1MB per message - prevents extremely large individual messages */
    maxMessageBytes: 1_000_000,
    /** 500KB per tool result - truncate large grep/read results */
    maxToolResultBytes: 500_000,
    /** 10MB total conversation - includes all history and summaries */
    maxConversationBytes: 10_000_000,
};
/**
 * Default compaction thresholds
 */
export const DEFAULT_COMPACTION_THRESHOLDS = {
    /** Trigger automatic compaction at 80% context usage */
    autoCompactThreshold: 0.80,
    /** Force compaction at 95% context usage */
    forceCompactThreshold: 0.95,
    /** Need at least 6 messages (3 exchanges) before first compaction */
    minMessagesBeforeCompact: 6,
};
/**
 * Default image stripping configuration
 */
export const DEFAULT_IMAGE_STRIPPING_CONFIG = {
    /** Strip images from messages older than 6 messages back */
    stripAfterMessageCount: 6,
    /** Always keep the 3 most recent images */
    keepRecentImages: 3,
    /** Placeholder for stripped images */
    placeholderText: '[Image removed to save context]',
};
/**
 * Default tool definition compression configuration
 */
export const DEFAULT_TOOL_COMPRESSION_CONFIG = {
    /** Remove duplicate tool definitions */
    deduplicateTools: true,
    /** Compress verbose JSON schemas */
    compressSchemas: true,
    /** Don't use references by default (simpler) */
    useReferences: false,
    /** Keep at most 50 tool definitions */
    maxToolDefinitions: 50,
};
/**
 * Complete default configuration
 */
export const DEFAULT_CONTEXT_MANAGEMENT_CONFIG = {
    tokenLimits: DEFAULT_TOKEN_LIMITS,
    byteSizeLimits: DEFAULT_BYTE_SIZE_LIMITS,
    compaction: DEFAULT_COMPACTION_THRESHOLDS,
    imageStripping: DEFAULT_IMAGE_STRIPPING_CONFIG,
    toolCompression: DEFAULT_TOOL_COMPRESSION_CONFIG,
};
// ============================================================================
// Configuration Utilities
// ============================================================================
/**
 * Get token limit for a specific model
 */
export function getTokenLimitForModel(modelId) {
    if (!modelId)
        return DEFAULT_TOKEN_LIMITS['default'];
    // Try exact match first
    if (DEFAULT_TOKEN_LIMITS[modelId]) {
        return DEFAULT_TOKEN_LIMITS[modelId];
    }
    // Try prefix matching for versioned models
    for (const [key, limit] of Object.entries(DEFAULT_TOKEN_LIMITS)) {
        if (modelId.startsWith(key) || key.startsWith(modelId)) {
            return limit;
        }
    }
    return DEFAULT_TOKEN_LIMITS['default'];
}
/**
 * Calculate the target size for conversation summaries
 * Summaries should be small but preserve essential context
 */
export function getSummaryTargetTokens(tokenLimit) {
    // Target ~1-2% of total context for summaries
    // This leaves most context for actual conversation
    return Math.min(2000, Math.floor(tokenLimit * 0.015));
}
/**
 * Calculate the reserve tokens for system prompt and tool definitions
 */
export function getReservedTokens(tokenLimit) {
    // Reserve ~10% for system prompt, tools, and overhead
    return Math.floor(tokenLimit * 0.10);
}
/**
 * Calculate available tokens for conversation history
 */
export function getAvailableConversationTokens(tokenLimit, currentUsage) {
    const reserved = getReservedTokens(tokenLimit);
    return tokenLimit - reserved - currentUsage;
}
/**
 * Check if compaction should be triggered
 */
export function shouldTriggerCompaction(tokensUsed, tokenLimit, messageCount, config = DEFAULT_COMPACTION_THRESHOLDS) {
    const usageRatio = tokensUsed / tokenLimit;
    // Not enough messages yet
    if (messageCount < config.minMessagesBeforeCompact) {
        return { shouldCompact: false, isForced: false };
    }
    // Force compaction at critical threshold
    if (usageRatio >= config.forceCompactThreshold) {
        return { shouldCompact: true, isForced: true };
    }
    // Suggest compaction at warning threshold
    if (usageRatio >= config.autoCompactThreshold) {
        return { shouldCompact: true, isForced: false };
    }
    return { shouldCompact: false, isForced: false };
}
/**
 * Merge user config with defaults
 */
export function mergeConfig(userConfig) {
    return {
        tokenLimits: {
            ...DEFAULT_TOKEN_LIMITS,
            ...userConfig.tokenLimits,
        },
        byteSizeLimits: {
            ...DEFAULT_BYTE_SIZE_LIMITS,
            ...userConfig.byteSizeLimits,
        },
        compaction: {
            ...DEFAULT_COMPACTION_THRESHOLDS,
            ...userConfig.compaction,
        },
        imageStripping: {
            ...DEFAULT_IMAGE_STRIPPING_CONFIG,
            ...userConfig.imageStripping,
        },
        toolCompression: {
            ...DEFAULT_TOOL_COMPRESSION_CONFIG,
            ...userConfig.toolCompression,
        },
    };
}
// ============================================================================
// Validation Utilities
// ============================================================================
/**
 * Validate byte size is within limits
 */
export function validateByteSize(bytes, limitType, limits = DEFAULT_BYTE_SIZE_LIMITS) {
    const limit = limits[limitType];
    const excess = Math.max(0, bytes - limit);
    return { valid: bytes <= limit, excess };
}
/**
 * Estimate bytes from string content
 */
export function estimateBytes(content) {
    // UTF-8 encoding: most ASCII chars are 1 byte, some unicode chars are 2-4 bytes
    // This is a rough estimate that slightly overestimates to be safe
    return new TextEncoder().encode(content).length;
}
