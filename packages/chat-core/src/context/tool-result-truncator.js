/**
 * Tool Result Truncator
 *
 * Truncates large tool outputs (grep results, file reads, etc.)
 * to save context while preserving essential information.
 */
import { estimateTokens } from './token-counter';
import { createLogger } from '@inspector/logger';
const log = createLogger('context-window');
// ============================================================================
// Constants
// ============================================================================
/**
 * Default maximum length for tool results (in characters)
 */
const DEFAULT_MAX_LENGTH = 50000;
/**
 * Length above which to generate a summary
 */
const DEFAULT_SUMMARIZE_ABOVE = 10000;
/**
 * Number of lines to keep at start/end when truncating
 */
const LINES_TO_KEEP = 50;
/**
 * Maximum grep matches to keep
 */
const MAX_GREP_MATCHES = 100;
// ============================================================================
// Truncation Strategies
// ============================================================================
/**
 * Default truncation strategy
 */
export const DEFAULT_TRUNCATION_STRATEGY = {
    type: 'arbitrary_summary_plus_tool_result_truncation',
    maxLength: DEFAULT_MAX_LENGTH,
    summarizeAbove: DEFAULT_SUMMARIZE_ABOVE,
};
// ============================================================================
// Tool-Specific Truncation
// ============================================================================
/**
 * Truncate grep results, keeping first/last matches
 */
function truncateGrepResult(content, maxLength) {
    if (content.length <= maxLength) {
        return {
            content,
            wasTruncated: false,
            originalLength: content.length,
            truncatedLength: content.length,
        };
    }
    const lines = content.split('\n');
    const originalLength = content.length;
    // Count actual match lines (not separators or context)
    const matchLines = lines.filter(line => !line.startsWith('--') && line.trim().length > 0);
    if (matchLines.length <= MAX_GREP_MATCHES) {
        // Just truncate line lengths
        const truncatedLines = lines.map(line => line.length > 500 ? line.slice(0, 500) + '...' : line);
        const truncated = truncatedLines.join('\n');
        return {
            content: truncated,
            wasTruncated: true,
            originalLength,
            truncatedLength: truncated.length,
            summary: `Grep results with ${matchLines.length} matches (lines truncated)`,
        };
    }
    // Keep first and last N matches
    const keepFirst = Math.floor(MAX_GREP_MATCHES * 0.6);
    const keepLast = MAX_GREP_MATCHES - keepFirst;
    const firstPart = matchLines.slice(0, keepFirst).join('\n');
    const lastPart = matchLines.slice(-keepLast).join('\n');
    const omitted = matchLines.length - MAX_GREP_MATCHES;
    const truncated = [
        firstPart,
        `\n... (${omitted} matches omitted) ...\n`,
        lastPart,
    ].join('\n');
    return {
        content: truncated,
        wasTruncated: true,
        originalLength,
        truncatedLength: truncated.length,
        summary: `Grep results: ${matchLines.length} total matches, showing first ${keepFirst} and last ${keepLast}`,
    };
}
/**
 * Truncate file read results, keeping start and indicating truncation
 */
function truncateReadResult(content, maxLength) {
    if (content.length <= maxLength) {
        return {
            content,
            wasTruncated: false,
            originalLength: content.length,
            truncatedLength: content.length,
        };
    }
    const lines = content.split('\n');
    const originalLength = content.length;
    const totalLines = lines.length;
    // Keep first N lines that fit within maxLength
    let charCount = 0;
    let lineCount = 0;
    for (const line of lines) {
        if (charCount + line.length + 1 > maxLength - 100)
            break;
        charCount += line.length + 1;
        lineCount++;
    }
    const truncated = [
        lines.slice(0, lineCount).join('\n'),
        `\n... (file truncated - showing ${lineCount} of ${totalLines} lines, ${originalLength.toLocaleString()} chars total) ...`,
    ].join('\n');
    return {
        content: truncated,
        wasTruncated: true,
        originalLength,
        truncatedLength: truncated.length,
        summary: `File content: ${totalLines} lines, ${originalLength.toLocaleString()} chars (truncated to ${lineCount} lines)`,
    };
}
/**
 * Truncate edit results, preserving the diff summary
 */
function truncateEditResult(content, maxLength) {
    if (content.length <= maxLength) {
        return {
            content,
            wasTruncated: false,
            originalLength: content.length,
            truncatedLength: content.length,
        };
    }
    const originalLength = content.length;
    // Look for diff content markers
    const diffStart = content.indexOf('@@');
    if (diffStart > 0 && diffStart < 500) {
        // Keep the header and first part of diff
        const header = content.slice(0, diffStart);
        const diffContent = content.slice(diffStart);
        const diffLines = diffContent.split('\n');
        // Keep first N lines of diff
        const linesToKeep = Math.min(LINES_TO_KEEP, diffLines.length);
        const keptDiff = diffLines.slice(0, linesToKeep).join('\n');
        const omitted = diffLines.length - linesToKeep;
        const truncated = omitted > 0
            ? `${header}${keptDiff}\n... (${omitted} more diff lines omitted) ...`
            : `${header}${keptDiff}`;
        return {
            content: truncated,
            wasTruncated: true,
            originalLength,
            truncatedLength: truncated.length,
            summary: `Edit diff: ${diffLines.length} lines total, showing first ${linesToKeep}`,
        };
    }
    // Fallback: simple truncation
    const truncated = content.slice(0, maxLength - 50) + '\n... (content truncated) ...';
    return {
        content: truncated,
        wasTruncated: true,
        originalLength,
        truncatedLength: truncated.length,
        summary: `Edit result truncated from ${originalLength.toLocaleString()} to ${truncated.length.toLocaleString()} chars`,
    };
}
/**
 * Truncate LS/directory listing results
 */
function truncateLsResult(content, maxLength) {
    if (content.length <= maxLength) {
        return {
            content,
            wasTruncated: false,
            originalLength: content.length,
            truncatedLength: content.length,
        };
    }
    const lines = content.split('\n');
    const originalLength = content.length;
    // Keep first N lines
    const linesToKeep = Math.min(LINES_TO_KEEP, lines.length);
    const truncated = [
        lines.slice(0, linesToKeep).join('\n'),
        `\n... (${lines.length - linesToKeep} more entries omitted) ...`,
    ].join('\n');
    return {
        content: truncated,
        wasTruncated: true,
        originalLength,
        truncatedLength: truncated.length,
        summary: `Directory listing: ${lines.length} entries, showing first ${linesToKeep}`,
    };
}
/**
 * Generic truncation for unknown tool types
 */
function truncateGeneric(content, maxLength) {
    if (content.length <= maxLength) {
        return {
            content,
            wasTruncated: false,
            originalLength: content.length,
            truncatedLength: content.length,
        };
    }
    const originalLength = content.length;
    const lines = content.split('\n');
    // Try to keep complete lines
    let charCount = 0;
    let lineCount = 0;
    for (const line of lines) {
        if (charCount + line.length + 1 > maxLength - 100)
            break;
        charCount += line.length + 1;
        lineCount++;
    }
    const truncated = lineCount > 0
        ? lines.slice(0, lineCount).join('\n') + `\n... (truncated ${originalLength - charCount} chars) ...`
        : content.slice(0, maxLength - 50) + '\n... (truncated) ...';
    return {
        content: truncated,
        wasTruncated: true,
        originalLength,
        truncatedLength: truncated.length,
        summary: `Content truncated from ${originalLength.toLocaleString()} to ${truncated.length.toLocaleString()} chars`,
    };
}
// ============================================================================
// Tool Result Truncator Service
// ============================================================================
class ToolResultTruncatorImpl {
    strategy;
    constructor(strategy = DEFAULT_TRUNCATION_STRATEGY) {
        this.strategy = strategy;
    }
    /**
     * Truncate tool result based on tool type
     */
    truncate(content, toolName, maxLength) {
        const limit = maxLength ?? this.strategy.maxLength;
        if (content.length <= limit) {
            return {
                content,
                wasTruncated: false,
                originalLength: content.length,
                truncatedLength: content.length,
            };
        }
        // Route to tool-specific truncator
        const lowerToolName = toolName?.toLowerCase() ?? '';
        if (lowerToolName.includes('grep') || lowerToolName.includes('search')) {
            return truncateGrepResult(content, limit);
        }
        if (lowerToolName.includes('read') || lowerToolName.includes('file')) {
            return truncateReadResult(content, limit);
        }
        if (lowerToolName.includes('edit') || lowerToolName.includes('write') || lowerToolName.includes('diff')) {
            return truncateEditResult(content, limit);
        }
        if (lowerToolName.includes('ls') || lowerToolName.includes('list') || lowerToolName.includes('directory')) {
            return truncateLsResult(content, limit);
        }
        return truncateGeneric(content, limit);
    }
    /**
     * Truncate JSON tool result
     */
    truncateJson(json, toolName, maxLength) {
        const content = typeof json === 'string' ? json : JSON.stringify(json, null, 2);
        return this.truncate(content, toolName, maxLength);
    }
    /**
     * Check if content should be truncated
     */
    shouldTruncate(content, maxLength) {
        return content.length > (maxLength ?? this.strategy.maxLength);
    }
    /**
     * Get truncation estimate for content
     */
    estimateTruncation(content) {
        const needsTruncation = content.length > this.strategy.maxLength;
        const estimatedSavings = needsTruncation
            ? content.length - this.strategy.maxLength
            : 0;
        const estimatedTokenSavings = estimateTokens(content) - estimateTokens(content.slice(0, this.strategy.maxLength));
        return {
            needsTruncation,
            estimatedSavings,
            estimatedTokenSavings: Math.max(0, estimatedTokenSavings),
        };
    }
    /**
     * Update truncation strategy
     */
    setStrategy(strategy) {
        this.strategy = { ...this.strategy, ...strategy };
    }
    /**
     * Get current strategy
     */
    getStrategy() {
        return { ...this.strategy };
    }
}
// ============================================================================
// Singleton Export
// ============================================================================
export const ToolResultTruncator = new ToolResultTruncatorImpl();
// Export class for testing
export { ToolResultTruncatorImpl };
// Export tool-specific truncators for testing
export { truncateGrepResult, truncateReadResult, truncateEditResult, truncateLsResult, truncateGeneric, };
// ============================================================================
// Message-Level Truncation Helpers
// ============================================================================
const TOOL_RESULT_PART_TYPES = {
    'data-readResult': 'read',
    'data-grepResult': 'grep',
    'data-lsResult': 'ls',
    'data-shellResult': 'shell',
    'tool-result': 'unknown',
};
/**
 * Truncate a single tool-result part using the ToolResultTruncator singleton.
 * Handles various part shapes (data.content, data.output, data.stdout, result, output).
 * Returns the original part reference unchanged if no truncation was needed.
 */
export function truncateToolResultPart(part, toolType) {
    const p = part;
    const data = p.data;
    let content;
    let contentKey = null;
    let isDataField = false;
    if (data?.content && typeof data.content === 'string') {
        content = data.content;
        contentKey = 'content';
        isDataField = true;
    }
    else if (data?.output && typeof data.output === 'string') {
        content = data.output;
        contentKey = 'output';
        isDataField = true;
    }
    else if (data?.stdout && typeof data.stdout === 'string') {
        content = data.stdout;
        contentKey = 'stdout';
        isDataField = true;
    }
    else if (typeof p.result === 'string') {
        content = p.result;
        contentKey = 'result';
    }
    else if (typeof p.output === 'string') {
        content = p.output;
        contentKey = 'output';
    }
    if (!content || !contentKey) {
        return part;
    }
    if (toolType === 'unknown' && content.length <= 10000) {
        return part;
    }
    const result = ToolResultTruncator.truncate(content, toolType);
    if (!result.wasTruncated) {
        return part;
    }
    const savedKB = ((result.originalLength - result.truncatedLength) / 1024).toFixed(1);
    log.info(`[context-window] Truncated ${toolType} result: ` +
        `${(result.originalLength / 1024).toFixed(1)}KB -> ${(result.truncatedLength / 1024).toFixed(1)}KB ` +
        `(saved ${savedKB}KB)`);
    if (isDataField && data) {
        return {
            ...p,
            data: {
                ...data,
                [contentKey]: result.content,
                truncated: true,
                originalLength: result.originalLength,
            },
        };
    }
    return {
        ...p,
        [contentKey]: result.content,
        truncated: true,
    };
}
/**
 * Walk an array of messages and truncate tool results in older messages.
 * Keeps the most recent `recentMessageCount` messages intact.
 * Only processes assistant messages that contain tool-result parts.
 *
 * Works with any message shape that has `role`, `parts`, and part objects
 * with a `type` field — intentionally typed as `any[]` so it can be used
 * from both the renderer (ChatMessageLike) and main process (plain objects).
 */
export function truncateOldToolResults(messages, recentMessageCount = 4) {
    if (messages.length <= recentMessageCount) {
        return messages;
    }
    const cutoffIndex = messages.length - recentMessageCount;
    let truncatedCount = 0;
    const result = messages.map((message, index) => {
        if (index >= cutoffIndex)
            return message;
        if (message.role !== 'assistant')
            return message;
        const hasToolResults = message.parts?.some((part) => TOOL_RESULT_PART_TYPES[part.type] !== undefined);
        if (!hasToolResults)
            return message;
        let changed = false;
        const truncatedParts = message.parts?.map((part) => {
            const toolType = TOOL_RESULT_PART_TYPES[part.type];
            if (toolType) {
                const truncated = truncateToolResultPart(part, toolType);
                if (truncated !== part)
                    changed = true;
                return truncated;
            }
            return part;
        });
        if (!changed)
            return message;
        truncatedCount++;
        return { ...message, parts: truncatedParts };
    });
    if (truncatedCount > 0) {
        log.info(`[context-window] Truncated tool results in ${truncatedCount} older message(s) ` +
            `(keeping last ${recentMessageCount} messages intact)`);
    }
    return result;
}
