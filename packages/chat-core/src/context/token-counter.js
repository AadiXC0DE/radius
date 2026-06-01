/**
 * Token Counter Service
 *
 * Estimates token counts for messages and conversation history.
 * Uses a heuristic-based approach (~4 characters per token) that's
 * fast and accurate enough for context management decisions.
 */
// ============================================================================
// Constants
// ============================================================================
/**
 * Average characters per token for estimation
 * This is a common heuristic for GPT-style tokenizers
 * Claude uses a similar ratio
 */
const CHARS_PER_TOKEN = 4;
/**
 * Estimated tokens for a base64-encoded image
 * Vision models typically use ~85 tokens per 512x512 tile
 * For a typical screenshot, estimate ~1000-2000 tokens
 */
const TOKENS_PER_IMAGE = 1500;
/**
 * Overhead tokens for message structure (role, separators, etc.)
 */
const MESSAGE_OVERHEAD_TOKENS = 10;
/**
 * Overhead tokens per tool call (function name, structure)
 */
const TOOL_CALL_OVERHEAD_TOKENS = 20;
// ============================================================================
// Token Counter Service
// ============================================================================
class TokenCounterServiceImpl {
    cache = new Map();
    /**
     * Count tokens in a text string
     */
    countTextTokens(text) {
        if (!text)
            return 0;
        return Math.ceil(text.length / CHARS_PER_TOKEN);
    }
    /**
     * Count tokens in JSON content
     */
    countJsonTokens(json) {
        if (json === null || json === undefined)
            return 0;
        try {
            const str = typeof json === 'string' ? json : JSON.stringify(json);
            return this.countTextTokens(str);
        }
        catch {
            return 0;
        }
    }
    /**
     * Count tokens for a single message
     */
    countMessageTokens(message) {
        // Check cache first
        const cacheKey = message.id;
        const cached = this.cache.get(cacheKey);
        if (cached)
            return cached;
        const breakdown = {
            text: 0,
            toolCalls: 0,
            toolResults: 0,
            agentEvents: 0,
            images: 0,
        };
        // Process message parts
        for (const part of message.parts ?? []) {
            if (!part || !part.type)
                continue;
            switch (part.type) {
                case 'text': {
                    const textPart = part;
                    breakdown.text += this.countTextTokens(textPart.text ?? '');
                    break;
                }
                case 'tool-invocation':
                case 'tool-call': {
                    // Tool calls have function name and arguments
                    const toolPart = part;
                    breakdown.toolCalls += TOOL_CALL_OVERHEAD_TOKENS;
                    breakdown.toolCalls += this.countTextTokens(toolPart.toolName ?? '');
                    breakdown.toolCalls += this.countJsonTokens(toolPart.args);
                    break;
                }
                case 'tool-result': {
                    // Tool results can be large
                    const resultPart = part;
                    breakdown.toolResults += this.countJsonTokens(resultPart.result);
                    break;
                }
                case 'image':
                case 'file': {
                    // Images consume significant context
                    breakdown.images += TOKENS_PER_IMAGE;
                    break;
                }
                default: {
                    // Handle data parts (agent events, thinking, status, etc.)
                    if (part.type.startsWith('data-')) {
                        const dataPart = part;
                        breakdown.agentEvents += this.countJsonTokens(dataPart.data);
                    }
                    break;
                }
            }
        }
        // Add overhead for message structure
        const total = breakdown.text +
            breakdown.toolCalls +
            breakdown.toolResults +
            breakdown.agentEvents +
            breakdown.images +
            MESSAGE_OVERHEAD_TOKENS;
        const result = { total, breakdown };
        // Cache the result
        this.cache.set(cacheKey, result);
        return result;
    }
    /**
     * Count tokens for an entire conversation
     */
    countConversationTokens(messages) {
        const aggregate = {
            text: 0,
            toolCalls: 0,
            toolResults: 0,
            agentEvents: 0,
            images: 0,
        };
        let total = 0;
        for (const message of messages) {
            const result = this.countMessageTokens(message);
            total += result.total;
            aggregate.text += result.breakdown.text;
            aggregate.toolCalls += result.breakdown.toolCalls;
            aggregate.toolResults += result.breakdown.toolResults;
            aggregate.agentEvents += result.breakdown.agentEvents;
            aggregate.images += result.breakdown.images;
        }
        return { total, breakdown: aggregate };
    }
    /**
     * Estimate tokens for tool definitions
     */
    countToolDefinitionTokens(definitions) {
        let total = 0;
        for (const def of definitions) {
            total += TOOL_CALL_OVERHEAD_TOKENS;
            total += this.countTextTokens(def.name);
            total += this.countTextTokens(def.description ?? '');
            total += this.countJsonTokens(def.parameters ?? {});
        }
        return total;
    }
    /**
     * Estimate tokens for a system prompt
     */
    countSystemPromptTokens(prompt) {
        return this.countTextTokens(prompt) + MESSAGE_OVERHEAD_TOKENS;
    }
    /**
     * Get cached token count for a message if available
     */
    getCachedCount(messageId) {
        return this.cache.get(messageId);
    }
    /**
     * Invalidate cache for a message (call when message is modified)
     */
    invalidateCache(messageId) {
        this.cache.delete(messageId);
    }
    /**
     * Clear entire cache
     */
    clearCache() {
        this.cache.clear();
    }
    /**
     * Get estimated tokens for a string preview
     * Useful for showing "~X tokens" in UI
     */
    estimateTokensDisplay(tokens) {
        if (tokens < 1000) {
            return `~${tokens} tokens`;
        }
        else if (tokens < 1000000) {
            return `~${(tokens / 1000).toFixed(1)}K tokens`;
        }
        else {
            return `~${(tokens / 1000000).toFixed(2)}M tokens`;
        }
    }
    /**
     * Calculate percentage of context used
     */
    getContextUsagePercent(tokensUsed, tokenLimit) {
        if (tokenLimit <= 0)
            return 100;
        return Math.min(100, (tokensUsed / tokenLimit) * 100);
    }
    /**
     * Get remaining context as a percentage
     */
    getContextRemainingPercent(tokensUsed, tokenLimit) {
        return Math.max(0, 100 - this.getContextUsagePercent(tokensUsed, tokenLimit));
    }
}
// ============================================================================
// Singleton Export
// ============================================================================
export const TokenCounterService = new TokenCounterServiceImpl();
// Export class for testing
export { TokenCounterServiceImpl };
// ============================================================================
// Utility Functions
// ============================================================================
/**
 * Quick token estimate for a string
 */
export function estimateTokens(text) {
    return Math.ceil((text?.length ?? 0) / CHARS_PER_TOKEN);
}
/**
 * Check if content exceeds a token limit
 */
export function exceedsTokenLimit(content, limit) {
    return estimateTokens(content) > limit;
}
/**
 * Truncate text to approximately fit within a token limit
 */
export function truncateToTokenLimit(text, maxTokens) {
    const maxChars = maxTokens * CHARS_PER_TOKEN;
    if (text.length <= maxChars)
        return text;
    return text.slice(0, maxChars - 3) + '...';
}
